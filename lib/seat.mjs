// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 开席（宿主适配层）：把席位提示词写成宿主认得的席位定义文件，另写一份给调度会话的提示词；会后清理。
// 这一层不做校验和计票；席位看到什么、怎么答全在 prompts.mjs。
import fs from 'node:fs';
import { assertActiveSeat } from './providers.mjs';
import { isDeepStrictEqual } from 'node:util';
import { closureState, stageClosure } from './evidence.mjs';
import os from 'node:os';
import { assertSigner } from './identity.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RE } from './contract.mjs';
import {
  nowStamp, assert, loadCouncil, loadCandidates, readJson, writeJson, sha256File, needsResponse, validateBallot, dropRoot, snapshotEvidence, loadSnapshotResolver,
} from './validate.mjs';
import { CouncilError } from './error.mjs';
import { buildSeatPrompt, buildDispatchPrompt } from './prompts.mjs';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const given = (v) => v !== undefined && v !== null;
const seatName = (id, key, seat) => `cs-${id}-${key}-${seat}`;

// 质证轮要看的「别人」，由脚本从 raw/ 读出来注入提示词——席位本身仍然读不到任何文件。
// 顺序按 (包 id, 席名) 的哈希排，与席名顺序无关；标签只用甲乙丙丁，席位认不出谁是谁。
const PEER_LABELS = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
export function gatherPeers(dir, packet, self) {
  const h = (n) => crypto.createHash('sha256').update(`${packet.id}|${n}`).digest('hex');
  const ordered = packet.seats.filter((s) => s.seat !== self)
    .slice().sort((a, b) => (h(a.seat) < h(b.seat) ? -1 : 1));
  const out = [];
  ordered.forEach((s, i) => {
    const f = path.join(dir, 'raw', `${s.seat}.r1.txt`);
    if (!fs.existsSync(f)) return;
    const text = fs.readFileSync(f, 'utf8').trim();
    if (!text) return;
    out.push({ label: PEER_LABELS[i] ?? `#${i + 1}`, text });
  });
  return out;
}

// round 没给 = 投票轮；给了就必须是 1..rounds 的整数（字符串不收，免得 "2" 和 2 两套写法）。
function resolveRound(round, rounds) {
  const r = given(round) ? round : rounds;
  assert(Number.isInteger(r) && r >= 1 && r <= rounds, 'E_USAGE', `round 必须是 1 到 ${rounds} 的整数`, { got: r ?? null });
  return r;
}

// agents 目录：调用方给了用它，否则用 host.json 记的（默认 .zcode/agents）；相对路径都按当前工作目录算。
function resolveAgentsDir(host, agentsDir) {
  const rel = isText(agentsDir) ? agentsDir : isText(host?.agents_dir) ? host.agents_dir : '.zcode/agents';
  return path.resolve(process.cwd(), rel);
}

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// 定义文件全文：frontmatter 恰好五个键；正文原样接在第二个 --- 后面（body 自带换行，不再加工）。
// thought 为 null = 这条线不吃档位（如 gpt-6.2-sol 只认 enabled/disabled），整行不写：写错了宿主会直接拒绝起席。
function definitionText({ name, seat, id, round, respond, model, thought, body }) {
  return '---\n'
    + `name: ${name}\n`
    + `description: "会商台席位 ${seat}（${id} 第 ${round} 轮${respond ? ' 回应轮' : ''}）。只写不读；由 council.mjs 生成，勿手改。"\n`
    + `model: ${model}\n`
    + (thought ? `thoughtLevel: ${thought}\n` : '')
    + 'tools: [Write]\n'
    + '---\n'
    + body;
}

// 回应轮的素材：外席已收的咨询票。要开得成，至少得有一条「不可以 + 可复现证据」。
function gatherAdvisories(C, R) {
  const { dir, packet, roster, packetSha256 } = C;
  const candidateIds = loadCandidates(dir).candidates.map((c) => c.candidate_id);
  const snap = loadSnapshotResolver(dir);   // 与 tally 同一口径：证据判定读快照（R4-5）
  const out = [];
  let k = 0;
  for (const s of packet.seats) {
    if (s.standing) continue;
    // 编号跟 tally 同一套：没交票的外席也占一个号，常驻席回应里的 A 编号才对得上。
    k++;
    const file = path.join(dir, 'votes', `${s.seat}.json`);
    if (!fs.existsSync(file)) continue;
    const ballot = validateBallot(readJson(file), {
      seat: s.seat, providerModel: roster.seats[s.seat].provider_model, round: R,
      packetSha256, candidateIds, standing: false,
    });
    const v = ballot.votes[0];
    out.push({
      advisory_id: `A${String(k).padStart(2, '0')}`, seat: s.seat, candidate_id: v.candidate_id,
      stance: v.recommend ? '可以' : '不可以', claim: v.reason, evidence: v.evidence,
      must_respond: needsResponse(v, ballot, dir, snap),
    });
  }
  assert(out.some((a) => a.must_respond), 'E_ADVISORY_RESPONSE', '没有需要回应的咨询票');
  return out;
}

// → { generated: [{ seat, name, file, out, changed }], dispatchFile }
// mode：host = 宿主自定义子代理（默认；能不能限路径由宿主决定，写在 host.json 的 isolation 里）
//       direct = 脚本直调模型、脚本落盘（模型没有文件系统；调用方负责 invoke，见 council.mjs）
export function openSeats(councilDir, { round, seat, agentsDir, respond, mode = 'host' } = {}) {
  const C = loadCouncil(councilDir);
  const { dir, packet, roster, host } = C;
  const R = resolveRound(round, packet.rounds);
  const resp = Boolean(respond);
  assert(['host', 'direct'].includes(mode), 'E_USAGE', `seat 模式只能是 host / direct：${mode}`, { mode });
  // 回应轮排在投票轮之后，所以只能挂在投票轮那一轮的号上。
  assert(!resp || R === packet.rounds, 'E_USAGE', `回应轮只能在投票轮（第 ${packet.rounds} 轮）之后开，现在给的是第 ${R} 轮`, { round: R });
  assert(isPlainObject(host), 'E_NO_COUNCIL', 'host.json 形状不对（这场没有 freeze 完）');

  // 隔离声明（U14）：一席一目录 + 独立 cwd 的前半我们能做（每席一个随机目录），
  // 后半「路径限制」是宿主能力，工具替不了。本机档最需要强隔离：
  // 宿主没声明支持路径限制时，默认模式（host）直接拒开，要跑就用 --mode direct（模型根本碰不到文件系统）。
  // **闸门只读用户自己写的那个声明值**：direct 运行不修改它（否则「先 direct 再 host」就能把宿主席位洗成已限路径，R3-1）。
  const declared = host.isolation ?? { mode: 'host', path_restriction: false };
  if (mode === 'host' && packet.privacy === '本机' && declared.path_restriction !== true) {
    throw new CouncilError('E_ISOLATION',
      '本机场次要一席一目录 + 路径限制，但 host.json 没有声明宿主支持路径限制（isolation.path_restriction）。' +
      '两条路：① 宿主确实支持，就在 host.json 里写 "isolation": {"mode":"host","path_restriction":true}；' +
      '② 用 `--mode direct`：脚本直调模型、脚本落盘，模型没有文件系统。');
  }
  const key = resp ? `r${R}-resp` : `r${R}`;
  const isVoteRound = !resp && R === packet.rounds;

  // 本轮该开的席位（roster 的键序 = packet 席位顺序）；给了 seat 就只开它一个。
  const openable = Object.keys(roster.seats).filter((n) => !resp || roster.seats[n].standing);
  let targets = openable;
  if (given(seat)) {
    assert(Object.hasOwn(roster.seats, seat), 'E_SEAT_UNKNOWN', `席「${String(seat)}」不在 roster 里`, { seat });
    assert(openable.includes(seat), 'E_ADVISORY_RESPONSE', `回应轮只有常驻席要开：「${seat}」是外席`, { seat });
    targets = [seat];
  }
  for (const name of targets) {
    const original = packet.seats.find(s => s.seat === name);
    assertActiveSeat(original.provider_model, original);
    assertActiveSeat(roster.seats[name].provider_model, roster.seats[name]);
  }

  let candidates = null;
  let advisories = null;
  if (isVoteRound) {
    candidates = loadCandidates(dir);
    // 候选快照只认第一次：已记过就必须与当前一致，否则拒收。
    // 否则「改候选 → 重开一席」能把旧票洗成对新候选有效（审查 R4）。
    const recorded = isPlainObject(host.candidates_sha256) ? host.candidates_sha256 : {};
    const now = sha256File(path.join(dir, 'candidates.json'));
    if (recorded[`r${R}`] !== undefined) {
      assert(recorded[`r${R}`] === now, 'E_CANDIDATES', '候选表在本场开席之后被改过：旧票不能重新解释，必须作废重投', { recorded: recorded[`r${R}`], now });
    } else {
      host.candidates_sha256 = { ...recorded, [`r${R}`]: now };
    }
  }
  if (resp) advisories = gatherAdvisories(C, R);

  const drop = isText(host.drop) ? path.join(dropRoot(), host.drop) : '';
  // drop 目录被系统清理掉（临时目录会定期清）时重建即可：
  // 「真没 freeze 完」的场次在 loadCouncil 就因为 packet/roster 缺失或 sha 不符被拒收了。
  if (isText(host.drop) && !isDirectory(drop)) {
    try { fs.mkdirSync(drop, { recursive: true }); } catch { /* 建不出来就按原来的错误报，不静默 */ }
  }
  assert(isDirectory(drop), 'E_NO_COUNCIL', `drop 目录不存在：${host.drop ?? ''}（这场没有 freeze 完）`, { drop: host.drop ?? null });
  const agents = resolveAgentsDir(host, agentsDir);

  // 输出文件名与席位无关；重跑沿用已记的那一个，定义文件才不变、changed 才如实为 false。
  host.outputs = isPlainObject(host.outputs) ? host.outputs : {};
  host.outputs[key] = isPlainObject(host.outputs[key]) ? host.outputs[key] : {};
  const used = new Set(Object.values(host.outputs).flatMap((m) => (isPlainObject(m) ? Object.values(m) : [])));
  // 一席一目录：每个席位的输出放在 drop 下一个随机名子目录里（目录名随机，席位猜不到邻席）。
  // 旧版记的扁平文件名（<key>-xxxx.out）仍然认，重跑不会换路径。
  const form = new RegExp(`^(${key}-[0-9a-f]{10}\\.out|[0-9a-f]{10}/${key}-[0-9a-f]{10}\\.out)$`);
  const newOut = () => {
    let out;
    do out = `${crypto.randomBytes(5).toString('hex')}/${key}-${crypto.randomBytes(5).toString('hex')}.out`; while (used.has(out));
    return out;
  };

  // 先把每个席位的内容都算好再落盘：中途拒收时不会留下有定义、没记账的半个席位。
  const plan = targets.map((s) => {
    const info = roster.seats[s];
    const name = seatName(packet.id, key, s);
    assert(RE.agentName.test(name), 'E_USAGE', `席位类型名不合法：${name}`, { name });
    let out = host.outputs[key][s];
    if (typeof out !== 'string' || !form.test(out)) {
      out = newOut();
      used.add(out);
    }
    host.outputs[key][s] = out;
    const outPath = path.join(drop, out);
    // 中转席位拿到的提示词里有输出路径。路径落在用户目录下就等于把用户名送出去（审查 R5）。
    // 判据是 home 包含，不是用户名包含：两边都归一小写再比（Windows 路径大小写不敏感，
    // 否则 `c:\users\…` 这种小写形态能绕过去），并带上 path.sep 边界（否则同前缀的兄弟目录
    // 如 `<home>-public`、`<home>4` 会被误拒）。
    if (info.route === 'relay') {
      const h = os.homedir().toLowerCase();
      const p = outPath.toLowerCase();
      const insideHome = p === h || p.startsWith(h + path.sep);
      assert(!insideHome, 'E_PRIVACY_PATH',
        `中转席位「${s}」的输出路径在本机用户目录下，会带用户名进提示词：设 COUNCIL_DROP_ROOT 指到一个不含用户名的可写目录（如 C:/Users/Public/council-drop）`,
        { seat: s, drop: host.drop });
    }
    // 质证轮（rounds=3 的第 2 轮）：把别人的第 1 轮立场匿名注入；席位仍然只写不读。
    const cross = (!resp && R === 2 && packet.rounds === 3);
    const peers = cross ? gatherPeers(dir, packet, s) : null;
    const own = cross ? (() => { const f = path.join(dir, 'raw', `${s}.r1.txt`); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() || null : null; })() : null;
    const body = buildSeatPrompt({
      packet, packetText: C.packetText, packetSha256: C.packetSha256,
      seat: { seat: s, provider_model: info.provider_model, route: info.route, standing: info.standing },
      round: R, candidates, advisories, peers, own, outPath, respond: resp,
      direct: mode === 'direct',   // direct：提示词里不提路径、不提写文件（R3-8）
    });
    return {
      seat: s, name, out, outPath, body,
      file: path.join(agents, `${name}.md`),
      text: definitionText({
        name, seat: s, id: packet.id, round: R, respond: resp, body,
        model: info.provider_model,
        thought: isText(host.thought?.[s]) ? host.thought[s] : null,
      }),
    };
  });

  // 证据快照（U18）：每轮开席都拍一份，「最早那一版」才有效；同一轮重开不覆盖
  snapshotEvidence(dir, key);

  // 一席一目录：输出目录在这里建好——宿主的 Write 工具不会替你建父目录，不建就是「席位写不进去」。
  for (const p of plan) fs.mkdirSync(path.dirname(p.outPath), { recursive: true });

  // direct 模式：模型碰不到文件系统，调用方拿 plan 里的 body 去直调，再把回复写到 outPath。
  // 不写席位定义、不写调度词——这些只有宿主席位才需要。
  // 只记「这一轮这一席是 direct 跑的」；**不动** path_restriction 声明（那是宿主能力，只能由人声明，R3-1）。
  // runs 按席合并，不能整轮覆盖：逐席补跑会把先前别的席的记录抹掉（R3-17）。
  if (mode === 'direct') {
    const runs = isPlainObject(host.isolation?.runs) ? host.isolation.runs : {};
    host.isolation = {
      mode: 'direct',
      path_restriction: declared.path_restriction === true,   // 原样保留声明值
      runs: { ...runs, [key]: { ...(isPlainObject(runs[key]) ? runs[key] : {}), ...Object.fromEntries(targets.map((s) => [s, 'direct'])) } },
      note: '本轮由脚本直调、脚本落盘：模型没有文件系统',
    };
    writeJson(path.join(dir, 'host.json'), host);
    return { direct: true, round: R, isVoteRound, plan: plan.map((p) => ({ seat: p.seat, outPath: p.outPath, body: p.body })), dispatchFile: null };
  }
  if (mode === 'host') {
    const runs = isPlainObject(host.isolation?.runs) ? host.isolation.runs : {};
    host.isolation = {
      mode: 'host',
      path_restriction: declared.path_restriction === true,
      runs: { ...runs, [key]: { ...(isPlainObject(runs[key]) ? runs[key] : {}), ...Object.fromEntries(targets.map((s) => [s, 'host'])) } },
    };
  }

  fs.mkdirSync(agents, { recursive: true });
  host.seat_dirs = isPlainObject(host.seat_dirs) ? host.seat_dirs : {};
  const generated = plan.map((p) => {
    host.seat_dirs[p.name] = agents;
    const bytes = Buffer.from(p.text, 'utf8');
    let changed = false;
    if (fs.existsSync(p.file)) {
      if (!fs.readFileSync(p.file).equals(bytes)) {
        fs.writeFileSync(p.file, bytes);
        changed = true;
      }
    } else {
      fs.writeFileSync(p.file, bytes);
    }
    return { seat: p.seat, name: p.name, file: p.file, out: p.outPath, changed };
  });

  // 调度会话一次要把本轮该开的席位全触发，所以只重开了一席时也列全。
  const dispatchFile = path.join(dir, `dispatch-${key}.md`);
  fs.writeFileSync(dispatchFile, buildDispatchPrompt({
    id: packet.id, round: R, respond: resp,
    agents: openable.map((s) => ({ seat: s, name: seatName(packet.id, key, s) })),
  }), 'utf8');
  writeJson(path.join(dir, 'host.json'), host);
  return { generated, dispatchFile };
}

// 只认「文件一开头就是 frontmatter，且其中有整行恰好是 name: <name>」的文件；别的一个字节不碰。
function frontmatterHasName(text, name) {
  const lines = text.split('\n');
  if (lines[0].trimEnd() !== '---') return false;
  const want = `name: ${name}`;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');   // 自家文件被工具转成 CRLF 也还认得
    if (line === '---') return false;
    if (line === want) return true;
  }
  return false;
}

// 只遍历本场允许的席名，不把历史中的路径或目录里的任意文件当作输入。
export const seatArchive = '席位定义归档';
function regular(file) {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  return st?.isFile() && st.nlink === 1;
}

export function dismissalHistory(dir) {
  const log = path.join(dir, 'dismissed.json');
  if (!fs.lstatSync(log, { throwIfNoEntry: false })) return [];
  assert(regular(log), 'E_FINAL', '散席记录必须是独立文件', {});
  const old = readJson(log);
  const history = old?.history ?? [old];
  assert(Array.isArray(history) && history.every(item => Array.isArray(item?.removed)),
    'E_FINAL', '既有散席历史无效，停止清席', {});
  if (old.history) {
    const { history: _, ...current } = old;
    assert(history.length && isDeepStrictEqual(current, history.at(-1)), 'E_FINAL', '散席记录与历史末项不同', {});
  }
  return history;
}

// 即使传入目录经过链接或大小写别名，也不允许把两份归档当作宿主原件。
function checkSource(dir, agents) {
  const source = fs.realpathSync.native(agents);
  for (const sub of ['final', 'dismissed-archive']) {
    const root = path.join(dir, sub);
    if (!fs.existsSync(root)) continue;
    const rel = path.relative(fs.realpathSync.native(root), source);
    assert(path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep),
      'E_FINAL', '不能把归档目录当成席位目录', {});
  }
}

export function listSeatFiles(councilDir, { round, agentsDir, skipped = [], archived = null } = {}) {
  const { packet, roster, host } = loadCouncil(councilDir);
  const rounds = given(round) ? [resolveRound(round, packet.rounds)]
    : Array.from({ length: packet.rounds }, (_, i) => i + 1);
  const names = [];
  for (const r of rounds) {
    for (const key of ['r' + r, 'r' + r + '-resp']) {
      for (const s of Object.keys(roster.seats)) names.push(seatName(packet.id, key, s));
    }
  }
  if (!given(round)) {
    const review = path.join(councilDir, 'review.json');
    const seats = fs.existsSync(review) ? readJson(review).seats : [];
    for (const [i, seat] of seats.entries()) {
      const name = 'cs-' + packet.id + '-review-' + (i + 1);
      if (seat.agentType === name && !host.isolation?.runs?.['review-' + (i + 1)]) names.push(name);
    }
  }
  const files = [];
  for (const name of names) {
    const agents = resolveAgentsDir(host, agentsDir ?? host.seat_dirs?.[name]);
    const file = path.join(agents, name + '.md');
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat) {
      checkSource(councilDir, agents);
      if (regular(file) && frontmatterHasName(fs.readFileSync(file, 'utf8'), name)) {
        files.push({ name, file });
        continue;
      }
      skipped.push(name);
    }
    if (!archived) continue;
    assert(!stat || !Object.hasOwn(host.seat_dirs ?? {}, name), 'E_FINAL', '已开席定义的类型或名称有变', { name });
    const row = archived.get(name);
    if (!row && !Object.hasOwn(host.seat_dirs ?? {}, name)) continue;
    assert(row && /^[a-f0-9]{64}$/.test(row.sha256) && row.archived === 'dismissed-archive/' + row.sha256 + '.md',
      'E_FINAL', '缺少本场席位定义或有效的清席记录', { name });
    const backup = path.join(councilDir, row.archived);
    assert(fs.lstatSync(path.dirname(backup), { throwIfNoEntry: false })?.isDirectory() &&
      regular(backup) && sha256File(backup) === row.sha256 && frontmatterHasName(fs.readFileSync(backup, 'utf8'), name),
      'E_FINAL', '清席备份缺失或变动，保留原终稿', { name });
    files.push({ name, file: backup });
  }
  return files;
}

// 重建前先读完并检查全部输入。提前清掉的轮次从最近一次有效备份恢复。
export function prepareSeatArchive(dir) {
  const { packet } = loadCouncil(dir);
  assert(!fs.existsSync(path.join(dir, 'dismissed-pending.json')), 'E_FINAL', '散席尚未完成，保留原终稿', {});
  const archived = new Map();
  for (const record of dismissalHistory(dir)) {
    for (const row of record.removed) if (row?.name) archived.set(row.name, row);
  }
  const entries = listSeatFiles(dir, { archived });
  const dispatch = ['dispatch-review'];
  for (let r = 1; r <= packet.rounds; r++) dispatch.push('dispatch-r' + r, 'dispatch-r' + r + '-resp');
  for (const name of dispatch) {
    const file = path.join(dir, name + '.md');
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) continue;
    assert(regular(file), 'E_FINAL', '调度词必须是独立文件', { name });
    entries.push({ name, file });
  }
  return entries.map(({ name, file }) => ({ name, bytes: fs.readFileSync(file) }));
}

export function archiveSeats(entries, finalDir) {
  if (entries.length) fs.mkdirSync(path.join(finalDir, seatArchive), { recursive: true });
  return entries.map(({ name, bytes }) => {
    const rel = seatArchive + '/' + name + '.md';
    fs.writeFileSync(path.join(finalDir, rel), bytes, { flag: 'wx' });
    return rel;
  });
}

function finalSeats(dir) {
  const index = path.join(dir, 'final.json');
  const root = path.join(dir, 'final');
  // 允许终稿前撤席，但终稿只剩一半时不能退回无终稿模式。
  if (!fs.existsSync(index) && !fs.existsSync(root)) return null;
  const manifest = path.join(root, 'manifest.json');
  assert(fs.existsSync(index) && fs.existsSync(manifest) && readJson(index).manifest_sha256 === sha256File(manifest),
    'E_FINAL', '终稿清单缺失或变动，停止清席', {});
  const rows = readJson(manifest).files;
  assert(Array.isArray(rows), 'E_FINAL', '终稿文件清单无效', {});
  return new Map(rows.map(row => [row.path, row.sha256]));
}

export function cleanSeats(councilDir, { round, agentsDir, by, note } = {}) {
  const signer = assertSigner(by, { action: '清理席位' });
  const dir = path.resolve(councilDir);
  const skipped = [];
  const files = listSeatFiles(dir, { round, agentsDir, skipped });
  const listed = finalSeats(dir);
  if (listed) assert(!skipped.some(name => listed.has(seatArchive + '/' + name + '.md')),
    'E_FINAL', '已归档席位的名称或类型发生变化，停止清席', {});
  const log = path.join(dir, 'dismissed.json');
  const history = dismissalHistory(dir);
  const chain = listed ? closureState(dir, history) : null;
  if (listed) {
    const { packet } = loadCouncil(dir);
    const present = new Set(files.map(row => row.name));
    const previous = new Map();
    for (const record of history) {
      for (const row of record.removed) if (row?.name) previous.set(row.name, row);
    }
    for (const [rel, sha] of listed) {
      const prefix = seatArchive + '/cs-' + packet.id + '-';
      if (!rel.startsWith(prefix) || !rel.endsWith('.md')) continue;
      const name = rel.slice(seatArchive.length + 1, -3);
      if (given(round) && !name.startsWith('cs-' + packet.id + '-r' + round + '-')) continue;
      if (present.has(name)) continue;
      const old = previous.get(name);
      const backup = path.join(dir, 'dismissed-archive', sha + '.md');
      const knownRemoval = /^[a-f0-9]{64}$/.test(sha) && old?.sha256 === sha &&
        old.archived === 'dismissed-archive/' + sha + '.md' &&
        fs.lstatSync(path.dirname(backup), { throwIfNoEntry: false })?.isDirectory() &&
        regular(backup) && sha256File(backup) === sha;
      assert(knownRemoval, 'E_FINAL', '席位源件缺失且无匹配的清席备份，停止清席', { name });
    }
  }

  // 整批校验通过后再备份，备份全部验证后才开始删除。
  const removed = files.map(({ name, file }) => {
    const sha256 = sha256File(file);
    if (listed) {
      const rel = seatArchive + '/' + name + '.md';
      const saved = path.join(dir, 'final', rel);
      assert(listed.get(rel) === sha256 && regular(saved) && sha256File(saved) === sha256,
        'E_FINAL', '席位定义与终稿归档不一致，停止清席', { name });
    }
    return { name, sha256, archived: 'dismissed-archive/' + sha256 + '.md' };
  });
  const folder = path.join(dir, 'dismissed-archive');
  if (files.length) {
    fs.mkdirSync(folder, { recursive: true });
    assert(fs.lstatSync(folder).isDirectory(), 'E_FINAL', '散席归档目录不能是链接', {});
  }
  for (const [i, row] of removed.entries()) {
    const dest = path.join(dir, row.archived);
    if (!fs.existsSync(dest)) fs.copyFileSync(files[i].file, dest, fs.constants.COPYFILE_EXCL);
    assert(regular(dest) && sha256File(dest) === row.sha256,
      'E_FINAL', '散席备份校验失败，停止清席', { name: row.name });
  }
  const record = {
    at: nowStamp(), by: signer, note: isText(note) ? note.trim() : '清理席位',
    removed, skipped, agents_dir: agentsDir ?? null,
  };
  // 写入预备记录后再动原件。中断时保留计划与备份，不能误报完成。
  const pending = path.join(dir, 'dismissed-pending.json');
  assert(!fs.existsSync(pending), 'E_FINAL', '上次清席中断，请先核对散席记录与备份', {});
  const complete = stageClosure(chain, record);
  fs.writeFileSync(pending, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
  for (const [i, { file, name }] of files.entries()) {
    assert(fs.lstatSync(file).isFile() && sha256File(file) === removed[i].sha256,
      'E_FINAL', '删除前席位定义又有变化，停止清席', { name });
    fs.unlinkSync(file);
  }
  writeJson(log, { ...record, history: [...history, record] });
  complete?.();
  fs.unlinkSync(pending);
  return record;
}
