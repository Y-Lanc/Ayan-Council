// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 手写断言与校验器。不引 zod：规格要求校验器自己也要被负例测到，黑盒库做不到。
import fs from 'node:fs';
import { excludedModel } from './seat-policy.mjs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONTRACT, DATA_SCHEMA, RE, ROUTE_CLASS } from './contract.mjs';
import { CouncilError, assert } from './error.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { loadLocalLines } from './providers.mjs';

export { CouncilError, assert };

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';

// 字段恰好是 keys（外加 optional）：多了、少了都拒收。
export function exactKeys(obj, keys, code, what, optional = []) {
  assert(isPlainObject(obj), code, `${what} 必须是对象`);
  const allowed = new Set([...keys, ...optional]);
  for (const k of Object.keys(obj)) assert(allowed.has(k), code, `${what} 多了字段：${k}`, { key: k });
  for (const k of keys) assert(Object.hasOwn(obj, k), code, `${what} 缺字段：${k}`, { key: k });
}

// 席位输出文件的根目录：默认系统临时目录；发中转席位时用 COUNCIL_DROP_ROOT 指到不带用户名的位置。
export function dropRoot() {
  return process.env.COUNCIL_DROP_ROOT || os.tmpdir();
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

// 对「已经读进内存的字节」算哈希：哈希与解析用同一份，杜绝读两次之间文件被换（R2G-1-7）
export function sha256Bytes(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function readJson(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    throw new CouncilError('E_PACKET_READ', `读不到文件：${path.basename(file)}`, { file: path.basename(file) });
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new CouncilError('E_PARSE', `${path.basename(file)} 不是合法 JSON：${e.message}`, { file: path.basename(file) });
  }
}

// 先写临时文件再原子改名：半截 JSON 不算数，并发下也不会出现「读到一个写了一半的文件」（R2G-3-3 的底座）
export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

// 本地时间带时区偏移：YYYY-MM-DDTHH:MM+HH:MM
export function nowStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const off = -date.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

// ---------- packet ----------
export function validatePacket(front) {
  exactKeys(front, CONTRACT.packet.keys, 'E_PACKET_FIELD', 'packet frontmatter', CONTRACT.packet.optional);
  const V = (cond, message, detail) => assert(cond, 'E_PACKET_VALUE', `packet：${message}`, detail);
  const F = (cond, message, detail) => assert(cond, 'E_PACKET_FIELD', `packet：${message}`, detail);

  V(typeof front.id === 'string' && RE.id.test(front.id), 'id 只能是小写字母、数字、连字符', { got: front.id });
  V(CONTRACT.modes.includes(front.mode), 'mode 只能是 proposal / evaluate / solve', { got: front.mode });
  V(CONTRACT.privacies.includes(front.privacy), 'privacy 必填，只能是 官方 / 中转 / 本机', { got: front.privacy });
  V(isText(front.question), 'question 不能为空');
  V(Number.isInteger(front.rounds) && front.rounds >= 1 && front.rounds <= 3, 'rounds 必须是 1–3 的整数', { got: front.rounds });
  V(typeof front.threshold === 'string' && RE.threshold.test(front.threshold), 'threshold 要写成 "n/d"', { got: front.threshold });
  V(typeof front.created === 'string' && RE.created.test(front.created), 'created 要写成 YYYY-MM-DDTHH:MM+08:00', { got: front.created });
  V(Array.isArray(front.seats) && front.seats.length >= 1, 'seats 至少一席');
  if (front.backup !== undefined) V(Array.isArray(front.backup), 'backup 必须是数组');

  const seen = new Set();
  let standing = 0;
  const seats = front.seats.map((s, i) => {
    const what = `seats[${i}]`;
    exactKeys(s, CONTRACT.seatKeys, 'E_PACKET_FIELD', what);
    const S = (cond, message, detail) => assert(cond, 'E_PACKET_VALUE', `${what}：${message}`, detail);
    S(typeof s.seat === 'string' && RE.seat.test(s.seat), 'seat 名只能是小写字母开头', { got: s.seat });
    S(!RE.reservedName.test(s.seat), 'seat 不能用 Windows 保留设备名（con / prn / aux / nul / com1-9 / lpt1-9）：raw 和 votes 的文件会写不出来', { got: s.seat });
    S(!seen.has(s.seat), `席名重复：${s.seat}`);
    seen.add(s.seat);
    S(typeof s.model_key === 'string' && RE.modelKey.test(s.model_key), 'model_key 要写成 厂商/模型', { got: s.model_key });
    S(isText(s.provider_model), 'provider_model 不能为空');
    S(CONTRACT.routes.includes(s.route), 'route 只能是 direct / relay / local', { got: s.route });
    S(typeof s.standing === 'boolean', 'standing 必须是 true / false');
    if (s.standing) standing++;
    return { seat: s.seat, model_key: s.model_key, provider_model: s.provider_model.trim(), route: s.route, standing: s.standing };
  });
  V(standing >= 1, '至少要有一席 standing: true，否则没人能表决');

  const t = RE.threshold.exec(front.threshold);
  const num = Number(t[1]);
  const den = Number(t[2]);
  V(den === standing, `threshold 的分母要等于常驻席数（现在常驻 ${standing} 席，写的是 /${den}）`);
  V(num >= 1 && num <= den, 'threshold 的分子要在 1 到分母之间');
  // 门槛必须是严格多数（规格 2.3：常驻四家 3/4 通过、2-2 平票交决策人）。
  // 否则 2/4 + 两票赞两票反会先命中「达门槛」，把规格里的平票口径整个绕掉（R2G-1-2）。
  V(num * 2 > den, `threshold 必须是严格多数（分子×2 要大于分母，规格 2.3 的 3/4 属此类）：现在 ${num}/${den}`);

  // v1.7：替补必须带跨侧稳定名 model_key，各侧用自己的映射解析；provider_model 只供人看
  const backup = (front.backup ?? []).map((b, i) => {
    const what = `backup[${i}]`;
    exactKeys(b, CONTRACT.backupKeys, 'E_PACKET_FIELD', what, CONTRACT.backupOptional);
    const B = (cond, message, detail) => assert(cond, 'E_PACKET_VALUE', `${what}：${message}`, detail);
    B(seen.has(b.for), 'for 必须是已有席名', { got: b.for });
    B(typeof b.model_key === 'string' && RE.modelKey.test(b.model_key), 'model_key 必填，且要写成 厂商/模型', { got: b.model_key });
    if (b.provider_model !== undefined) B(isText(b.provider_model), 'provider_model 写了就不能为空');
    return { for: b.for, model_key: b.model_key, ...(b.provider_model !== undefined ? { provider_model: b.provider_model.trim() } : {}) };
  });

  return {
    id: front.id, mode: front.mode, privacy: front.privacy, question: front.question.trim(),
    rounds: front.rounds, threshold: { num, den, text: front.threshold }, created: front.created,
    seats, standing, backup,
  };
}

// 规格 4.1.1：privacy × route 表 + 同场只许一种非 local 的 route。不合 = 整场拒收。
export function checkRoutes(packet) {
  const allowed = CONTRACT.allowedRoutes[packet.privacy];
  for (const s of packet.seats) {
    assert(allowed.includes(s.route), 'E_ROUTE_PRIVACY', `privacy=${packet.privacy} 不允许席「${s.seat}」走 ${s.route}`, { seat: s.seat, route: s.route, privacy: packet.privacy });
  }
  // v1.6：删掉「同场只许一种 route」——它会把「两直连两中转」的常驻四家整场拒收（审查 R1）
}

// ---------- 本机 roster 映射 ----------
// { "<model_key>": { direct?: "<本地 id>", relay?: "<本地 id>", local?: "<本地 id>", thoughtLevel?: "…" | null } }
// 包里声明的 route 决定走哪条线：席位实际跑的线就是声明的那一类，route 靠构造不是空话。
// thoughtLevel: null = 这条线不吃档位（如 gpt-6.2-sol 只认 enabled/disabled），生成席位定义时不写 thoughtLevel。
// 按 provider 前缀判线路类别；不认识的返回 null（宁可拒收，也不猜）。
// extra 来自 providers.local.json 的 _routePrefixes：{ direct: ["acme/"], relay: ["proxy."], local: ["ollama/"] }。
// 内置表只是「常见厂商」的便利默认，不是白名单：不认识的前缀由使用者自己声明，声明优先。
export function routeClassOf(providerModel, extra = {}) {
  return excludedModel(providerModel) ? null : recordedRouteClass(providerModel, extra);
}

// Old snapshots used this prefix. Classifying a stored record cannot re-enable it.
function recordedRouteClass(providerModel, extra) {
  for (const cls of CONTRACT.routes) {
    const mine = Array.isArray(extra?.[cls]) ? extra[cls] : [];
    const prefixes = [...mine, ...(ROUTE_CLASS[cls] ?? []), ...(cls === 'direct' ? ['ark-plan/'] : [])];
    if (prefixes.some((p) => providerModel.startsWith(p))) return cls;
  }
  return null;
}

export function loadLocalRoster(file) {
  // 缺文件是最常见的第一次上手问题：说清「下一步做什么」，别只报 ENOENT。
  if (file && !fs.existsSync(file)) {
    throw new CouncilError('E_ROSTER_MISSING', `没有本机映射文件：${path.basename(file)}
下一步：把 roster.example.json 复制成 ${path.basename(file)}，把议题包里的 model_key 一条条填上本机可用的线（direct / relay / local）。`, { file: path.basename(file) });
  }
  const raw = readJson(file);
  const R = (cond, message, detail) => assert(cond, 'E_ROSTER_FIELD', `本机 roster：${message}`, detail);
  R(isPlainObject(raw), '顶层必须是 { "厂商/模型": { direct|relay|local: "本地 id", thoughtLevel? } }');
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    // 下划线开头的键当注释用（example 模板里就是这么写的），不当 model_key 校验。
    // 不这样做，README 的「复制模板 → freeze」第一步会因为 _readme 被拒——发布前自检抓到的。
    if (key.startsWith('_')) continue;
    R(RE.modelKey.test(key), '键要写成 厂商/模型', { key });
    exactKeys(val, [], 'E_ROSTER_FIELD', `本机 roster 的 ${key}`, [...CONTRACT.routes, 'thoughtLevel']);
    const lines = CONTRACT.routes.filter((r) => val[r] !== undefined);
    R(lines.length >= 1, `${key} 至少要有一条线（direct / relay / local）`);
    for (const r of lines) R(isText(val[r]), `${key} 的 ${r} 不能为空`);
    if (val.thoughtLevel !== undefined && val.thoughtLevel !== null) R(isText(val.thoughtLevel), `${key} 的 thoughtLevel 只能是字符串或 null`);
    out[key] = {
      ...Object.fromEntries(lines.map((r) => [r, val[r].trim()])),
      thoughtLevel: val.thoughtLevel === null ? null : (val.thoughtLevel?.trim() ?? 'high'),
    };
  }
  return out;
}

// ---------- roster.json ----------
export function validateRoster(roster) {
  exactKeys(roster, CONTRACT.rosterKeys, 'E_ROSTER_FIELD', 'roster.json', CONTRACT.rosterOptional);
  const R = (cond, message, detail) => assert(cond, 'E_ROSTER_FIELD', `roster.json：${message}`, detail);
  R(typeof roster.packet_sha256 === 'string' && RE.sha256.test(roster.packet_sha256), 'packet_sha256 要是 64 位十六进制');
  R(isText(roster.resolved_at), 'resolved_at 不能为空');
  R(isPlainObject(roster.seats), 'seats 必须是对象');
  R(Array.isArray(roster.missing), 'missing 必须是数组');
  for (const [name, s] of Object.entries(roster.seats)) {
    exactKeys(s, CONTRACT.rosterSeatKeys, 'E_ROSTER_FIELD', `roster.json 的 seats.${name}`);
    R(RE.seat.test(name), '席名不合法', { seat: name });
    R(typeof s.model_key === 'string' && RE.modelKey.test(s.model_key), `${name} 的 model_key 不合法`);
    R(isText(s.provider_model), `${name} 的 provider_model 不能为空`);
    R(CONTRACT.routes.includes(s.route), `${name} 的 route 不合法`);
    R(typeof s.standing === 'boolean', `${name} 的 standing 必须是布尔`);
  }
  // backup 可选（v1.7）：有就逐条查形状，没有就是这场没登记替补
  if (roster.backup !== undefined) {
    R(Array.isArray(roster.backup), 'backup 必须是数组');
    for (const [i, b] of roster.backup.entries()) {
      exactKeys(b, CONTRACT.rosterBackupKeys, 'E_ROSTER_FIELD', `roster.json 的 backup[${i}]`);
      R(RE.seat.test(b.for), 'backup.for 要是席名', { got: b.for });
      R(typeof b.model_key === 'string' && RE.modelKey.test(b.model_key), 'backup.model_key 不合法', { got: b.model_key });
      R(isText(b.provider_model), 'backup.provider_model 不能为空');
      R(CONTRACT.routes.includes(b.route), 'backup.route 不合法', { got: b.route });
    }
  }
  return roster;
}

// ---------- 取 JSON ----------
// 括号配对扫描，取第一个完整对象；容忍代码围栏和前后废话。
export function extractJson(text) {
  const s = String(text).replace(/^\uFEFF/, '');
  const start = s.indexOf('{');
  assert(start >= 0, 'E_PARSE', '原文里没有 JSON 对象');
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        const cand = s.slice(start, i + 1);
        try {
          const obj = JSON.parse(cand);
          assert(isPlainObject(obj), 'E_PARSE', '取出来的不是 JSON 对象');
          return obj;
        } catch (e) {
          if (e instanceof CouncilError) throw e;
          throw new CouncilError('E_PARSE', `JSON 解析失败：${e.message}`, { excerpt: cand.slice(0, 200) });
        }
      }
    }
  }
  throw new CouncilError('E_PARSE', 'JSON 对象没有闭合');
}

// ---------- 证据 ----------
// 原生中转复测修订（2026-12-29）。排除触发器心跳、请求记录和额度台账。
// 证据快照（U18，标准侧 M12 定的口径）：
//   每轮开席都拍一份「此刻会场目录里的文件」，存 evidence-snapshot/<轮>/；
//   tally 一律读**最早**一版含该文件的快照——第 1 轮引用过的东西，后面被改也翻不了案。
export const SNAPSHOT_DIR = 'evidence-snapshot';
const SNAPSHOT_SKIP_TOP = new Set(['.trigger', 'raw', 'votes', 'responses', 'round1', 'final', 'reviews', 'sheets', 'closure', 'dismissed-archive', SNAPSHOT_DIR]);
const SNAPSHOT_SKIP_FILE = new Set(['host.json', 'wizard.json', 'dismissed.json', 'dismissed-pending.json', 'tally.json', 'conclusion.json', 'conclusion.md', 'conclusion.svg',
  'issues.json', 'review.json', 'final.json', 'sealed.json', 'substitutions.json']);

// 返回 { files: [rel…], skipped: { rel: 原因 } }。
// U22：符号链接也收——但只收「指向会场目录内」的链接；指向外面的记 skipped（不把包外内容拷进证据快照）
function listEvidenceFiles(dir) {
  const rootReal = (() => { try { return fs.realpathSync(path.resolve(dir)); } catch { return path.resolve(dir); } })();
  const files = [];
  const skipped = {};
  // 判环用「当前遍历栈」（ancestors）：junction 指回正在遍历的上级目录才是环；
  // 同一目录被两条路径指到（docs 与 linked→docs）不算环，两条都收（内容重复但无害）。
  const walk = (abs, rel, depth = 0, ancestors = new Set()) => {
    if (depth > 8) { skipped[rel || '.'] = '目录太深（>8 层），跳过'; return; }
    let realDir = abs;
    try { realDir = fs.realpathSync(abs); } catch { /* 用原路径 */ }
    if (ancestors.has(realDir)) {
      skipped[rel || '.'] = '目录成环（指回正在遍历的上级目录），跳过';
      return;
    }
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(realDir);
    let ents;
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (!rel) {
        if (e.isDirectory() && SNAPSHOT_SKIP_TOP.has(e.name)) continue;
        if (e.isFile() && SNAPSHOT_SKIP_FILE.has(e.name)) continue;
        if (e.isFile() && /^dispatch-.*\.md$/.test(e.name)) continue;
      }
      const p = path.join(abs, e.name);
      if (e.isDirectory()) { walk(p, r, depth + 1, nextAncestors); continue; }
      if (e.isFile()) { files.push(r); continue; }
      if (e.isSymbolicLink()) {
        let real = null;
        try { real = fs.realpathSync(p); } catch { skipped[r] = '符号链接打不开（目标不存在）'; continue; }
        if (!(real === rootReal || real.startsWith(rootReal + path.sep))) { skipped[r] = '符号链接指向会场目录之外，不收'; continue; }
        let realSt;
        try { realSt = fs.statSync(real); } catch { skipped[r] = '符号链接目标已失效'; continue; }
        if (realSt.isDirectory()) { walk(real, r, depth + 1, nextAncestors); continue; }   // 指向目录：递归收（R5-2；带环检测）
        if (!realSt.isFile()) { skipped[r] = '符号链接目标类型不支持'; continue; }
        files.push(r);   // 指向会场内的文件链接：照常拷内容进快照
      }
    }
  };
  walk(path.resolve(dir), '');
  return { files: files.sort(), skipped };
}

// 每轮开席时拍一次；同一轮已经拍过就不重拍（最早那份才有效）
// 单文件上限：超过就只记哈希不拷副本（U23）；可用 COUNCIL_SNAPSHOT_MAX_BYTES 调
const SNAPSHOT_MAX_BYTES = Number(process.env.COUNCIL_SNAPSHOT_MAX_BYTES ?? 2 * 1024 * 1024);
export function snapshotEvidence(dir, key) {
  assert(/^[\w-]+$/.test(String(key)), 'E_EVIDENCE_SNAPSHOT', '快照轮次名不合法：' + key);
  const root = path.join(path.resolve(dir), SNAPSHOT_DIR);
  const idxFile = path.join(root, 'index.json');
  const index = fs.existsSync(idxFile) ? readJson(idxFile) : { rounds: [] };
  if (!Array.isArray(index.rounds)) index.rounds = [];
  if (index.rounds.some((r) => r && r.key === key)) return { written: false, key };
  // 这一轮已经收过票/原文 → 说明快照是在收票之后才拍的（正常不会发生，除非快照被删过）→ 标 late（R4-3）
  const roundNo = /^r(\d+)$/.exec(key)?.[1];
  const votesDir = path.join(path.resolve(dir), 'votes');
  const rawDir = path.join(path.resolve(dir), 'raw');
  const hasVotes = fs.existsSync(votesDir) && fs.readdirSync(votesDir).some((f) => f.endsWith('.json'));
  const hasRoundRaw = Boolean(roundNo) && fs.existsSync(rawDir)
    && fs.readdirSync(rawDir).some((f) => new RegExp('^.+\\.r' + roundNo + '(\\.a\\d+)?\\.txt$').test(f));
  const late = Boolean(roundNo) && (hasVotes || hasRoundRaw);
  const files = {};
  const hashOnly = {};
  const listed = listEvidenceFiles(dir);
  const skipped = { ...listed.skipped };
  for (const rel of listed.files) {
    const src = path.join(path.resolve(dir), rel);
    let st;
    try { st = fs.statSync(src); } catch { skipped[rel] = '读不到（链接目标已失效）'; continue; }
    if (st.size > SNAPSHOT_MAX_BYTES) {
      // U23：大文件不拷副本，只记哈希；tally 时校验当前文件哈希——一致就等于「和投票时一模一样」，改了就拒
      hashOnly[rel] = { bytes: st.size, sha256: sha256File(src) };
      continue;
    }
    const dst = path.join(root, key, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    files[rel] = sha256File(dst);   // 对副本算：源文件在两次读之间被改也不会让索引与副本不一致（R4F-4）
  }
  index.rounds.push({ key, at: nowStamp(), files, ...(Object.keys(hashOnly).length ? { hashOnly } : {}), ...(Object.keys(skipped).length ? { skipped } : {}), ...(late ? { late: true } : {}) });
  writeJson(idxFile, index);
  return { written: true, key, count: Object.keys(files).length, late, skipped: Object.keys(skipped).length };
}

// 迁移用：老场次没快照时，由 `council upgrade` 显式补拍一份（标 backfilled，tally 会照实记）
export function backfillEvidenceSnapshot(dir) {
  const root = path.join(path.resolve(dir), SNAPSHOT_DIR);
  const idxFile = path.join(root, 'index.json');
  if (fs.existsSync(idxFile)) return { written: false };
  const r = snapshotEvidence(dir, 'backfill');
  if (r.written) {
    const index = readJson(idxFile);
    const last = index.rounds[index.rounds.length - 1];
    last.backfilled = true;
    last.late = false;
    writeJson(idxFile, index);
  }
  return r;
}

// tally 用：按 index 的追加顺序（= 拍摄的时间序）找「最早含这个文件的快照」。
// 快照内容按 index 里记的 sha256 校验：缺文件、被改过、或该轮是收票后才补拍的，一律报错，不静默回退（R4-1/R4-3）。
export function loadSnapshotResolver(dir) {
  const root = path.join(path.resolve(dir), SNAPSHOT_DIR);
  const idxFile = path.join(root, 'index.json');
  assert(fs.existsSync(idxFile), 'E_EVIDENCE_SNAPSHOT',
    '这场没有证据快照（evidence-snapshot/index.json）：无法复核结论。旧场次先跑 council upgrade --dir <场次> 补拍，新场次重新 seat 一次即可生成');
  const index = readJson(idxFile);
  const rounds = (Array.isArray(index.rounds) ? index.rounds : [])
    .filter((r) => r && typeof r.key === 'string' && /^[\w-]+$/.test(r.key) && r.files && typeof r.files === 'object');
  assert(rounds.length, 'E_EVIDENCE_SNAPSHOT', '证据快照索引是空的：先 seat 开一次席（每轮开席都会拍）');
  // 回应轮（r<N>-resp）的快照按定义在收票之后才拍，**不参与投票证据判定**（R4F-1）
  const voteRounds = rounds.filter((r) => !/-resp$/.test(r.key));
  const lateRounds = voteRounds.filter((r) => r.late === true && !r.backfilled).map((r) => r.key);
  const skippedOf = (rel) => {
    for (const r of rounds) {
      if (!r.skipped) continue;
      if (Object.hasOwn(r.skipped, rel)) return { from: r.key, reason: r.skipped[rel] };
      // 被拒的可能是「某个目录链接」，而票引用的是它下面的文件：按段前缀命中
      const parts = rel.split('/');
      for (let i = parts.length - 1; i > 0; i--) {
        const prefix = parts.slice(0, i).join('/');
        if (Object.hasOwn(r.skipped, prefix)) return { from: r.key, reason: `${r.skipped[prefix]}（引用了它下面的 ${rel}）` };
      }
    }
    return null;
  };
  return {
    rounds: rounds.map((r) => r.key),
    skippedOf,
    backfilled: rounds.some((r) => r.backfilled),
    lateRounds,
    // rel 必须是「相对会场目录的 posix 路径」（调用方用 path.relative 规范化过）
    get: (rel) => {
      for (const r of voteRounds) {
        // U23：大文件只记了哈希 —— 当前文件哈希一致就算「和投票时一样」；不一致则无法复核
        if (r.hashOnly && Object.hasOwn(r.hashOnly, rel)) {
          const rec = r.hashOnly[rel];
          let now = null;
          try { now = sha256File(path.join(path.resolve(dir), rel)); } catch { /* 文件不在了 */ }
          if (now === rec.sha256) {
            try {
              return { text: fs.readFileSync(path.join(path.resolve(dir), rel), 'utf8'), from: r.key, hashOnly: true };
            } catch {
              return { text: null, from: r.key, error: '大文件哈希一致，但读取时已经不可访问（刚好被删/改权限）' };
            }
          }
          return {
            text: null, from: r.key,
            error: now === null
              ? '这个大文件没存副本，投票时的文件现在不在或读不到：无法复核（补回原文件即可）'
              : '这个大文件没存副本，而且投票之后被改过：无法按投票时的样子复核',
          };
        }
        if (!Object.hasOwn(r.files, rel)) continue;
        const p = path.join(root, r.key, rel);
        let buf;
        try { buf = fs.readFileSync(p); } catch {
          throw new CouncilError('E_EVIDENCE_SNAPSHOT', '证据快照缺文件：evidence-snapshot/' + r.key + '/' + rel + '（索引里登记过，实际不见了）。这份快照被删过，无法复核');
        }
        if (sha256Bytes(buf) !== r.files[rel]) {
          throw new CouncilError('E_EVIDENCE_SNAPSHOT', '证据快照被改过：evidence-snapshot/' + r.key + '/' + rel + ' 与索引里记的 sha256 不符');
        }
        return { text: buf.toString('utf8'), from: r.key, late: r.late === true };
      }
      return null;   // 所有快照里都没有：说明投票时它就不存在 → 该条证据无效（作废，不报场次错）
    },
  };
}

// item 已过了形状校验。返回 { ok, problem?, abs?, line? }。
// snap（可选，tally 传入）= loadSnapshotResolver 的结果：判定一律用快照，不读现文件。
export function checkEvidence(item, councilDir, snap = null) {
  // councilDir = 会场目录（freeze 之后议题包就在这个目录里，证据的相对路径按它算）
  if (/[\u0000-\u001f]/.test(item.ref)) return { ok: false, problem: '引用里不能有换行等控制字符' };
  if (item.kind === 'url') {
    return RE.url.test(item.ref.trim()) ? { ok: true } : { ok: false, problem: 'url 格式不对（要 http(s):// 开头）' };
  }
  const m = /^(.*?)(?::(\d+))?$/.exec(item.ref.trim());
  const rel = m[1];
  const line = m[2] === undefined ? null : Number(m[2]);
  if (!rel) return { ok: false, problem: '缺文件路径' };
  if (path.isAbsolute(rel) || /^[A-Za-z]:[\\/]/.test(rel)) return { ok: false, problem: '必须用相对议题包目录的路径' };
  const root = path.resolve(councilDir);
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return { ok: false, problem: '路径超出议题包目录' };
  let text;
  if (snap) {
    // 规范化成「相对会场目录的 posix 路径」：./notes.md、a/../notes.md 都归一到 notes.md（R4-4）
    const relNorm = path.relative(root, abs).split(path.sep).join('/');
    const hit = snap.get(relNorm);
    if (!hit) {
      const sk = snap.skippedOf ? snap.skippedOf(relNorm) : null;
      if (sk) return { ok: false, problem: `这个文件没有进证据快照：${sk.reason}（${sk.from}）` };
      return { ok: false, problem: '证据快照里没有这个文件（投票时它不存在）' };
    }
    if (hit.late) return { ok: false, problem: '证据快照是在收票之后补拍的（' + hit.from + '），不能作为依据' };
    if (hit.error) return { ok: false, problem: hit.error };
    text = hit.text;
  } else {
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      return { ok: false, problem: '文件不存在' };
    }
  }
  if (line !== null) {
    const lines = text.split(/\r?\n/);
    // 文件末尾的换行不算一行：否则「最后一行 +1」会被误判成可解析
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const total = lines.length;
    if (line < 1 || line > total) return { ok: false, problem: `行号越界（共 ${total} 行）`, abs };
  }
  return { ok: true, abs, line };
}

// 一票是否有效。无效 = 作废（计入分母，不计入赞成）。
export function voteValidity(vote, ballot, councilDir, snap = null) {
  const problems = [];
  if (!Array.isArray(vote.evidence) || vote.evidence.length === 0) problems.push('缺 evidence');
  else {
    const checked = vote.evidence.map((e) => ({ e, v: checkEvidence(e, councilDir, snap) }));
    if (!checked.some((c) => c.v.ok)) {
      const why = checked.map((c) => c.v.problem).filter(Boolean)[0] ?? '格式不对';
      problems.push(`证据没有一条解析得到（${why}）`);   // 把第一条原因带上，别只报「解析不到」
    } else if (!checked.some((c) => c.v.ok && c.e.kind === 'file' && c.v.line !== null)) {
      // U20（规格下一版 §4.2 的加严，裁定员 2026-11-25 拍板先落地）：光给文件名不算依据，至少要落到行
      problems.push('证据里没有一条带行号的 file 证据（至少一条 file 证据要写到行，如 packet.md:12）');
    }
  }
  if (!isText(vote.reason)) problems.push('缺 reason');
  if (!isText(vote.falsifier)) problems.push('缺 falsifier');
  if (vote.recommend === true && ballot.unresolved_fatal_objection === true) problems.push('有未决致命异议的赞成票无效');
  return { valid: problems.length === 0, problems };
}

// 外席咨询票是不是「不可以 + 可复现证据」→ 是的话常驻席必须回应一句。
export function needsResponse(vote, ballot, councilDir, snap = null) {
  return vote.recommend === false
    && voteValidity(vote, ballot, councilDir, snap).valid
    && vote.evidence.some((e) => e.kind === 'file' && checkEvidence(e, councilDir, snap).ok);
}

// ---------- 选票 ----------
// ctx = { seat, providerModel, round, packetSha256, candidateIds, standing }
export function validateBallot(obj, ctx) {
  exactKeys(obj, CONTRACT.ballotKeys, 'E_BALLOT_FIELD', '选票');
  const V = (cond, message, detail) => assert(cond, 'E_BALLOT_VALUE', `选票（${ctx.seat}）：${message}`, detail);
  V(typeof obj.seat === 'string' && obj.seat.trim() === ctx.seat, `seat 必须是「${ctx.seat}」`, { got: obj.seat });
  V(typeof obj.provider_model === 'string' && obj.provider_model.trim() === ctx.providerModel, `provider_model 必须是「${ctx.providerModel}」`, { got: obj.provider_model });
  V(Number.isInteger(obj.round) && obj.round === ctx.round, `round 必须是 ${ctx.round}`, { got: obj.round });
  assert(
    typeof obj.packet_sha256 === 'string' && obj.packet_sha256.trim().toLowerCase() === ctx.packetSha256,
    'E_SHA_MISMATCH', `选票（${ctx.seat}）：packet_sha256 与冻结包不符`,
    { expected: ctx.packetSha256, got: obj.packet_sha256 },
  );
  V(Array.isArray(obj.votes) && obj.votes.length >= 1, 'votes 不能为空');

  const ids = new Set(ctx.candidateIds);
  const seen = new Set();
  const yes = new Set();
  const votes = obj.votes.map((v, i) => {
    const what = `votes[${i}]`;
    exactKeys(v, CONTRACT.voteKeys, 'E_BALLOT_FIELD', `选票（${ctx.seat}）的 ${what}`, CONTRACT.voteOptional);
    const W = (cond, message, detail) => assert(cond, 'E_BALLOT_VALUE', `${what}：${message}`, detail);
    W(typeof v.candidate_id === 'string', 'candidate_id 必须是字符串');
    assert(ids.has(v.candidate_id), 'E_UNKNOWN_CANDIDATE', `candidate 不存在：${v.candidate_id}`, { candidate_id: v.candidate_id });
    W(!seen.has(v.candidate_id), `同一张选票里 candidate_id 重复：${v.candidate_id}`);
    seen.add(v.candidate_id);
    W(typeof v.recommend === 'boolean', 'recommend 必须是 true / false');
    W(typeof v.reason === 'string' && typeof v.falsifier === 'string', 'reason 和 falsifier 必须是字符串（可以是空的，空的按作废算）');
    if (v.evidence !== undefined) W(Array.isArray(v.evidence), 'evidence 必须是数组');
    const evidence = (v.evidence ?? []).map((e, j) => {
      exactKeys(e, CONTRACT.evidenceKeys, 'E_BALLOT_FIELD', `${what}.evidence[${j}]`);
      W(CONTRACT.evidenceKinds.includes(e.kind) && isText(e.ref), 'evidence 条目要写成 { kind: file|url, ref: … }');
      return { kind: e.kind, ref: e.ref.trim() };
    });
    if (v.recommend) yes.add(v.candidate_id);
    return { candidate_id: v.candidate_id, recommend: v.recommend, reason: v.reason, falsifier: v.falsifier, evidence };
  });

  V(typeof obj.preferred === 'string', 'preferred 必须是字符串');
  V(obj.preferred === 'NONE' || yes.has(obj.preferred), 'preferred 必须是自己投了赞成的一条，或 NONE', { got: obj.preferred });
  V(typeof obj.unresolved_fatal_objection === 'boolean', 'unresolved_fatal_objection 必须是 true / false');
  if (!ctx.standing) assert(votes.length === 1, 'E_BALLOT_COUNT', `外席「${ctx.seat}」每家只提一个意见，现在有 ${votes.length} 条`);

  return {
    seat: obj.seat.trim(), provider_model: obj.provider_model.trim(), round: obj.round,
    packet_sha256: obj.packet_sha256.trim().toLowerCase(),
    votes, preferred: obj.preferred.trim(), unresolved_fatal_objection: obj.unresolved_fatal_objection,
  };
}

// ---------- 载入一场会商 ----------
// 重算 sha256；与冻结时不符 = 包被改过 → 整场拒收。
// 本地时间戳（给人看的）：'2026-11-25 00:53'。**不要用 toISOString**——那是 UTC，
// 东八区会把 00:53 显示成 16:53，看板上「更新」时间与心跳都会错 8 小时（doctor 抓到的）。
export function localStamp(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function loadCouncil(councilDir, { offlineDemo = false } = {}) {
  const dir = path.resolve(councilDir);
  for (const f of ['packet.md', 'roster.json']) {
    assert(fs.existsSync(path.join(dir, f)), 'E_NO_COUNCIL', `不是 council 目录（缺 ${f}）：${path.basename(dir)}`);
  }
  // 只读一次：哈希与解析吃同一份字节，读两次之间包被换就会出现「哈希是 A、解析是 B」（R2G-1-7）
  const packetBuf = fs.readFileSync(path.join(dir, 'packet.md'));
  const packetSha256 = sha256Bytes(packetBuf);
  const roster = validateRoster(readJson(path.join(dir, 'roster.json')));
  assert(roster.packet_sha256 === packetSha256, 'E_SHA_MISMATCH', 'packet.md 与冻结时的 sha256 不符：包被改过，所有票拒收', { expected: roster.packet_sha256, actual: packetSha256 });
  assert(roster.missing.length === 0, 'E_ROSTER_MISSING', 'roster 里还有没解析到的席位', { missing: roster.missing });
  const packetText = packetBuf.toString('utf8');
  const packet = validatePacket(parseFrontmatter(packetText).front);
  checkRoutes(packet);
  const names = packet.seats.map((s) => s.seat);
  assert(JSON.stringify(Object.keys(roster.seats)) === JSON.stringify(names), 'E_ROSTER_FIELD', 'roster 的席位与 packet 不一致', { roster: Object.keys(roster.seats), packet: names });
  // freeze 只保护 packet.md 的字节；roster.json 没有哈希链。这里把 freeze 时的线路复验再跑一遍：
  // 手改 roster.json 把 provider_model 换成别的线路、route 还写着 local，这种「声明与实际线不符」的场次不再放行（R2G-1-3）。
  // An offline task may use the two packaged historical example prefixes
  // or built-in routes. It must never need the operator's provider file.
  const routeExtra = offlineDemo ? { direct: ['vendor-a/'], relay: ['vendor-b/'] } :
    loadLocalLines()._routePrefixes ?? {};
  for (const s of packet.seats) {
    const r = roster.seats[s.seat];
    assert(r.model_key === s.model_key && r.route === s.route && r.standing === s.standing, 'E_ROSTER_FIELD', `roster 里「${s.seat}」与 packet 不一致`);
    const cls = recordedRouteClass(r.provider_model, routeExtra);
    assert(cls === s.route, 'E_ROUTE_UNKNOWN',
      `席「${s.seat}」声明 ${s.route}，但 roster 解析到 ${r.provider_model}（线路类别 ${cls ?? '未知'}）：与 freeze 时的线路复验口径一致，拒收`,
      { seat: s.seat, route: s.route, provider_model: r.provider_model, actual: cls });
  }
  assert(fs.existsSync(path.join(dir, 'host.json')), 'E_NO_COUNCIL', '缺 host.json（这场没有 freeze 完）');
  const host = readJson(path.join(dir, 'host.json'));
  const schema = Number.isInteger(host?.schema) ? host.schema : 0;   // 0 = 1.21.0 之前写的旧场次
  assert(schema <= DATA_SCHEMA, 'E_SCHEMA_NEWER',
    `这场是更新版本写的（数据格式 v${schema}），当前工具只认到 v${DATA_SCHEMA}：硬读会读出一份似是而非的结论，直接拒收`,
    { council_schema: schema, tool_schema: DATA_SCHEMA });
  return { dir, packet, packetText, packetSha256, roster, host };
}

export function loadCandidates(councilDir) {
  const file = path.join(councilDir, 'candidates.json');
  assert(fs.existsSync(file), 'E_CANDIDATES', '缺 candidates.json：主席归并出候选（K01…）之后才能进投票轮');
  const raw = readJson(file);
  exactKeys(raw, CONTRACT.candidatesKeys, 'E_CANDIDATES', 'candidates.json', CONTRACT.candidatesOptional);
  const C = (cond, message, detail) => assert(cond, 'E_CANDIDATES', `candidates.json：${message}`, detail);
  C(Array.isArray(raw.candidates) && raw.candidates.length >= 1 && raw.candidates.length <= CONTRACT.maxCandidates, `候选要 1–${CONTRACT.maxCandidates} 条`);
  if (raw.note !== undefined) C(typeof raw.note === 'string', 'note 必须是字符串');
  const seen = new Set();
  const candidates = raw.candidates.map((c, i) => {
    exactKeys(c, CONTRACT.candidateKeys, 'E_CANDIDATES', `candidates[${i}]`);
    C(typeof c.candidate_id === 'string' && RE.candidate.test(c.candidate_id), 'candidate_id 形如 K01', { got: c.candidate_id });
    C(!seen.has(c.candidate_id), `candidate_id 重复：${c.candidate_id}`);
    seen.add(c.candidate_id);
    C(isText(c.title), 'title 不能为空');
    C(isText(c.summary), 'summary 不能为空');
    return { candidate_id: c.candidate_id, title: c.title.trim(), summary: c.summary.trim() };
  });
  return { candidates, ...(typeof raw.note === 'string' && raw.note.trim() ? { note: raw.note } : {}) };
}
