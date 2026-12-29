// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// freeze：校验源包 → 按本机映射解析席位 → 建 council 目录。只返回数据或抛 CouncilError，打印归 CLI。
import fs from 'node:fs';
import { assertActiveSeat } from './providers.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CONTRACT, DATA_SCHEMA } from './contract.mjs';
import { assertSigner } from './identity.mjs';
import { CouncilError } from './error.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { sha256Bytes, validatePacket, checkRoutes, loadLocalRoster, readJson, writeJson, nowStamp, dropRoot, routeClassOf } from './validate.mjs';
import { loadLocalLines } from './providers.mjs';

// 默认映射文件与 CLI（council.mjs）同目录，不跟着 lib/ 走。
const DEFAULT_ROSTER_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'roster.local.json');

// drop 目录名 = council-drop-<12 位十六进制>。不用 recursive：撞名就换一个，不能悄悄用上别人的目录。
// drop 根目录可能还不存在（第一次用、或设了新的 COUNCIL_DROP_ROOT）：先建，建不出来就说人话。
function ensureDropRoot() {
  const root = dropRoot();
  try {
    fs.mkdirSync(root, { recursive: true });
  } catch (e) {
    throw new CouncilError('E_DROP_ROOT',
      `drop 根目录建不出来：${root}（${e.code ?? e.message}）\n下一步：设 COUNCIL_DROP_ROOT 指到一个可写目录（例如 C:/Users/Public/council-drop），或确认磁盘存在。`,
      { root, reason: e.code ?? null });
  }
}

function makeDropDir() {
  for (let i = 0; i < 100; i++) {
    const name = `council-drop-${crypto.randomBytes(6).toString('hex')}`;
    try {
      fs.mkdirSync(path.join(dropRoot(), name));
      return name;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw new Error('drop 目录名连续撞名 100 次');
}

// 已存在的目录只有一种情况能接着用：上次 freeze 因缺映射中止（missing 非空），且是同一个包。
function checkExisting(councilDir, packetSha256) {
  const name = path.basename(councilDir);
  const refuse = (why, detail = {}) => new CouncilError('E_EXISTS', `「${name}」已存在，不能重新 freeze：${why}`, { dir: councilDir, ...detail });
  const file = path.join(councilDir, 'roster.json');
  if (!fs.existsSync(file)) throw refuse('里面没有 roster.json，不是 freeze 留下的现场');
  let old;
  try {
    old = readJson(file);
  } catch (e) {
    throw refuse('里面的 roster.json 读不出合法 JSON', { reason: e.code });
  }
  const shaped = old !== null && typeof old === 'object' && !Array.isArray(old)
    && Array.isArray(old.missing) && typeof old.packet_sha256 === 'string';
  if (!shaped) throw refuse('里面的 roster.json 不是 freeze 写的形状');
  if (old.missing.length === 0) throw refuse('这一场已经冻结成功过');
  if (old.packet_sha256 !== packetSha256) throw refuse('它是别的包内容留下的缺映射现场（packet_sha256 不同），不能续跑');
}

export function freeze(packetPath, { rosterFile, by } = {}) {
  // 库允许旧调用方省略身份。显式提供时与 CLI、看板共用签收名单。
  const signer = by == null ? null : assertSigner(by, { action: '冻结' });
  // 读包和校验都排在任何写盘之前：包不合法时磁盘上不留东西。
  const src = path.resolve(packetPath);
  let bytes;
  try {
    bytes = fs.readFileSync(src);
  } catch (e) {
    throw new CouncilError('E_PACKET_READ', `源包${e.code === 'ENOENT' ? '不存在' : '读不到'}：${path.basename(src)}`, { file: src, reason: e.code });
  }
  // 哈希与副本都从同一份 bytes 出来：读两次之间源包被换，就会出现「副本是 A、哈希是 B」（R2G-1-7）
  const packetSha256 = sha256Bytes(bytes);
  const packet = validatePacket(parseFrontmatter(bytes.toString('utf8')).front);
  checkRoutes(packet);

  const mapFile = rosterFile ?? DEFAULT_ROSTER_FILE;
  const local = loadLocalRoster(mapFile);
  // 线路类别：内置表 + providers.local.json 里使用者自己声明的 _routePrefixes
  const lines = loadLocalLines();
  const routeExtra = lines._routePrefixes ?? {};
  for (const item of [...packet.seats, ...packet.backup]) assertActiveSeat(item.provider_model, item, lines);

  // 包里写的 provider_model 是对侧 id；这台机器上能用哪个，以本机映射按 model_key + 包里声明的 route 解析出来的为准（契约 v1.1）。
  const seats = {};
  const thought = {};
  const missing = [];
  const remapped = [];
  for (const s of packet.seats) {
    const entry = Object.hasOwn(local, s.model_key) ? local[s.model_key] : undefined;
    const hit = entry?.[s.route];
    // 没有 model_key，或者声明了本地没配的线路类别，都算缺映射
    if (hit === undefined) {
      missing.push(s.seat);
      continue;
    }
    // 声明 relay 却解析到直连模型（或反之）= 声明与实际线路不符，整场拒收（审查 R5）
    assertActiveSeat(hit, s, lines);
    const cls = routeClassOf(hit, routeExtra);
    if (cls !== s.route) {
      throw new CouncilError('E_ROUTE_UNKNOWN', `席「${s.seat}」声明 ${s.route}，但本地映射解析到 ${hit}（线路类别 ${cls ?? '未知'}）`, { seat: s.seat, route: s.route, provider_model: hit, actual: cls });
    }
    seats[s.seat] = { model_key: s.model_key, provider_model: hit, route: s.route, standing: s.standing };
    thought[s.seat] = entry.thoughtLevel;
    if (hit !== s.provider_model) remapped.push(s.seat);
  }

  // 替补（v1.7）：按 model_key + 被替补席声明的那条 route 解析，规则与席位一致；解析不到整场不跑。
  const backup = [];
  for (const b of packet.backup) {
    const seatRoute = packet.seats.find((s) => s.seat === b.for).route;
    const entryB = Object.hasOwn(local, b.model_key) ? local[b.model_key] : undefined;
    const hitB = entryB?.[seatRoute];
    if (hitB === undefined) {
      missing.push(`backup:${b.for}`);
      continue;
    }
    assertActiveSeat(hitB, b, lines);
    const clsB = routeClassOf(hitB, routeExtra);
    if (clsB !== seatRoute) {
      throw new CouncilError('E_ROUTE_UNKNOWN', `替补席（替 ${b.for}）声明 ${seatRoute}，但本地映射解析到 ${hitB}（线路类别 ${clsB ?? '未知'}）`, { for: b.for, route: seatRoute, provider_model: hitB, actual: clsB });
    }
    backup.push({ for: b.for, model_key: b.model_key, provider_model: hitB, route: seatRoute });
    if (hitB !== b.provider_model) remapped.push(`backup:${b.for}`);
  }

  const councilDir = path.join(path.dirname(src), packet.id.startsWith('council-') ? packet.id : `council-${packet.id}`);
  if (fs.existsSync(councilDir)) checkExisting(councilDir, packetSha256);
  fs.mkdirSync(councilDir, { recursive: true });
  // 冻结副本必须是原字节：选票靠它的 sha256 认包，重新序列化就变了。
  fs.writeFileSync(path.join(councilDir, 'packet.md'), bytes);
  writeJson(path.join(councilDir, 'roster.json'), { packet_sha256: packetSha256, resolved_at: nowStamp(), seats, missing, ...(backup.length ? { backup } : {}) });

  // 缺映射：只留 packet.md + roster.json 当现场（续跑靠它认包），不建席目录、不写 host.json。
  if (missing.length) {
    // 两种缺法分开说：有这个模型但没有这条线，跟压根没有这个模型，修法不一样
    const lack = new Set(missing);
    const lacked = packet.seats.filter((s) => lack.has(s.seat));
    const lackedBackup = packet.backup.filter((b) => lack.has(`backup:${b.for}`));
    const listed = [
      ...lacked.map((s) => `${s.seat}（${s.model_key}${Object.hasOwn(local, s.model_key) ? `，本地没有 ${s.route} 这条线` : ''}）`),
      ...lackedBackup.map((b) => `替补:${b.for}（${b.model_key}，本地没有 ${packet.seats.find((x) => x.seat === b.for).route} 这条线）`),
    ];
    throw new CouncilError(
      'E_ROSTER_MISSING',
      `本机映射里解析不到 ${listed.length} 项：${listed.join('、')}。在 ${path.basename(mapFile)} 里补上后，对同一个包重跑 freeze`,
      { missing, model_keys: [...lacked.map((s) => s.model_key), ...lackedBackup.map((b) => b.model_key)] },
    );
  }

  for (const s of packet.seats) {
    const dir = path.join(councilDir, 'round1', s.seat);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'packet.md'), bytes);
  }
  fs.mkdirSync(path.join(councilDir, 'raw'), { recursive: true });
  fs.mkdirSync(path.join(councilDir, 'votes'), { recursive: true });
  ensureDropRoot();
  const drop = makeDropDir();
  // isolation：本场席位怎么跑、宿主能不能限路径。默认「宿主席位 + 未声明路径限制」——
  // 不声明就不假装有；本机档要跑宿主席位，必须先把 isolation.path_restriction 声明成 true（或改用 --mode direct）。
  writeJson(path.join(councilDir, 'host.json'), {
    schema: DATA_SCHEMA, drop, outputs: {}, agents_dir: '.zcode/agents', thought, candidates_sha256: {},
    isolation: { mode: 'host', path_restriction: false },
  });

  // 保持 roster 和 host 的原有字段契约，缺映射的中间现场不记成功。
  writeJson(path.join(councilDir, 'freeze.json'), {
    by: signer, at: nowStamp(), packet_sha256: packetSha256, unverified_identity: true,
  });

  return {
    councilDir,
    packetSha256,
    seats: packet.seats.map((s) => s.seat),
    missing,
    remapped,
    overSoftLimit: packet.seats.length > CONTRACT.softSeatLimit,
  };
}
