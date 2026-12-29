// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 项目层 verify（M0 核心，R16 复核 + v1.1 修正 + R38–R43 重推 + M1 事件重算）：全量校验 + 退出码 + --json 契约。
// 依据：签收员《1A验收标准-v1》+ v1.1 修正 + v1.2 增补（R38–R44）+ R16 复核（2026-11-28，Claude 线）。
// 退出码：0 全过且至少验 1 项 / 1 用法错（命令层） / 2 业务失败（含空项目） / 3 环境（命令层）。
// 绑定口径：决策节点六件套（packet/conclusion/tally/evidence_snapshot/host/roster）+ tool/spec 版本；
//   votes/、raw/ 只查在位（M1 重推绑 votes 内容；raw 绑内容 M2 再议——v1.2 订正：raw 不在计算链上）。
// 事件口径（M1）：对象只能由 project 命令建改，每条命令先记事件再写对象；verify 按事件重算任务状态（R14），
//   并核「事件 ↔ 对象」两头都在（E_LOG_EVENT）——日志链断了就不重算（推不出来的东西不拿去比对）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256File, sha256Text } from '../validate.mjs';
import { validateProjectObject, pathWithin } from './schema.mjs';
import { verifyLogChain, parseLines } from './logchain.mjs';
import { deriveFromLog, objectHash, parseSignoffSummary } from './events.mjs';import { retally } from './retally.mjs';
import { isRevoker } from './kinds.mjs';   // R50：撤销权限（放 kinds 避免 verify→readonly 成环）
import { stableStringify, checkCertSignerAgainstLog } from './cert.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TOOL_VERSION_SELF = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'package.json'), 'utf8')).version;
const ENTRY_WHITELIST = new Set(['project.json', 'decisions', 'tasks', 'milestones', 'deliverables', 'certificates', 'project-log.md']);
const ID_RE = { decisions: /^D\d{2,}\.json$/, tasks: /^T\d{2,}\.json$/, milestones: /^M\d{2,}\.json$/, deliverables: /^DL\d{2,}\.json$/ };
const SEAT_RE = /^[a-z][a-z0-9-]*$/;
const EVENT_GONE_NEXT = '对象被删了，或记完事件就崩溃了：用对应的 project 命令重建（会另记事件）；项目里的对象只能由命令增改，不许手删';

const readJsonSafe = (file) => {
  try { return { obj: JSON.parse(fs.readFileSync(file, 'utf8')), ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
};

// 单个场次目录的「活体检查」：六件套 sha + 原文在位 + 证据快照三层 + 重推（R38–R43）。
// 返回 { skipped, timeout, off, computed }：重推被跳过（版本不同 / --no-retally）或超时（R46）时带回，
// 调用方汇总显式列出（R40 / R46 / E-1），不许静默。
// 导出给 project link：挂接时跑同一套检查，挂得上的场次才可能是 verify 能过的（两边不许各写一份）。
export function verifyCouncilRef(councilAbs, dec, failures, { noRetally = false } = {}) {
  const rel = (p) => path.join(path.basename(councilAbs), p);
  // 场次内的相对路径都要过一次白名单（R16-10：index 的键/席名来自 JSON，不能直接拼路径——哈希预言机）
  const safeJoin = (parts) => {
    const r = pathWithin(councilAbs, parts.map((p) => String(p).replace(/\\/g, '/')).join('/'));
    return r.ok ? r.abs : null;
  };
  const need = ['packet.md', 'roster.json', 'host.json', 'conclusion.json', 'tally.json', path.join('evidence-snapshot', 'index.json')];
  const shaMap = {
    'packet.md': dec.packet_sha256,
    'roster.json': dec.roster_sha256,
    'conclusion.json': dec.conclusion_sha256,
    'tally.json': dec.tally_sha256,
    'host.json': dec.host_sha256,
    [path.join('evidence-snapshot', 'index.json')]: dec.evidence_snapshot_sha256,
  };
  for (const f of need) {
    const abs = safeJoin([f]);
    if (!abs || !fs.existsSync(abs)) {
      failures.push({ code: 'E_RAW_MISSING', path: rel(f), expected: '文件存在', actual: abs ? '缺失' : '路径非法', next: '恢复该文件；没有完整材料的场次不能当决策节点引用' });
      continue;
    }
    const want = shaMap[f];
    if (!want) continue;
    const got = sha256File(abs);
    if (got !== want) {
      failures.push({ code: 'E_HASH_MISMATCH', path: rel(f), expected: `sha256=${want.slice(0, 16)}…`, actual: `sha256=${got.slice(0, 16)}…`, next: '场次文件在挂接后被改过：恢复原样或重新挂接（不许手改 sha 凑数）' });
    }
  }
  // R33：登记的候选清单必须被核——host.json.candidates_sha256[rN] ↔ candidates.json 实际 sha。
  try {
    const host = JSON.parse(fs.readFileSync(path.join(councilAbs, 'host.json'), 'utf8'));
    for (const [rKey, want] of Object.entries(host.candidates_sha256 ?? {})) {
      const candsFile = path.join(councilAbs, 'candidates.json');
      if (!fs.existsSync(candsFile)) {
        failures.push({ code: 'E_CANDIDATES_MISMATCH', path: rel('candidates.json'), expected: `r=${rKey} 有候选清单`, actual: '缺失', next: '候选清单是票指向的东西：恢复 candidates.json' });
        continue;
      }
      const got = sha256File(candsFile);
      if (got !== want) failures.push({ code: 'E_CANDIDATES_MISMATCH', path: rel('candidates.json'), expected: `sha256=${String(want).slice(0, 16)}…（host.json ${rKey} 登记）`, actual: `sha256=${got.slice(0, 16)}…`, next: 'candidates.json 被改过：各席看到的不是同一份候选，恢复原样或重新挂接' });
    }
  } catch (e) {
    failures.push({ code: 'E_HASH_MISMATCH', path: rel('host.json'), expected: 'JSON 可解析', actual: e.message.slice(0, 80), next: 'host.json 坏了（sha 层若已报则以此为准）' });
  }
  // roster 驱动的在位性检查（R16-7：parse 失败单独报；R16-9：轮次从票内 round 推）
  let roster = null;
  try { roster = JSON.parse(fs.readFileSync(path.join(councilAbs, 'roster.json'), 'utf8')); } catch (e) {
    failures.push({ code: 'E_HASH_MISMATCH', path: rel('roster.json'), expected: 'JSON 可解析', actual: e.message.slice(0, 80), next: 'roster.json 坏了' });
  }
  if (roster && roster.seats && typeof roster.seats === 'object') {
    const voteRounds = new Map();
    for (const name of Object.keys(roster.seats)) {
      if (typeof name !== 'string' || !SEAT_RE.test(name)) {
        failures.push({ code: 'E_RAW_MISSING', path: rel(path.join('raw', String(name))), expected: '席名合法（小写字母开头）', actual: String(name).slice(0, 40), next: 'roster 里的席名不能当路径用：修正 roster 或重新挂接' });
        continue;
      }
      if (!roster.seats[name] || typeof roster.seats[name] !== 'object') {
        failures.push({ code: 'E_HASH_MISMATCH', path: rel('roster.json'), expected: `席位 ${name} 的信息`, actual: '缺失或不是对象', next: 'roster.json 结构坏了：恢复' });
        continue;
      }
      if (!roster.seats[name].standing) continue;
      const votesAbs = safeJoin(['votes', `${name}.json`]);
      if (!votesAbs || !fs.existsSync(votesAbs)) {
        failures.push({ code: 'E_RAW_MISSING', path: rel(path.join('votes', `${name}.json`)), expected: '常驻席选票在位', actual: '缺失', next: '恢复 votes/<席>.json；没有票的场次复核不了结论' });
        continue;
      }
      try {
        const r = JSON.parse(fs.readFileSync(votesAbs, 'utf8')).round;
        if (Number.isInteger(r) && r > (voteRounds.get(name) ?? 0)) voteRounds.set(name, r);
      } catch { /* votes 内容校验是 M1 的重推，这里只用在位性与轮次 */ }
      if (voteRounds.get(name)) {
        const n = voteRounds.get(name);
        const has = [1, ...Array.from({ length: 19 }, (_, i) => i + 2)].some((k) => {
          const a1 = safeJoin(['raw', `${name}.r${n}.txt`]);
          const a2 = k > 1 ? safeJoin(['raw', `${name}.r${n}.a${k}.txt`]) : null;
          return (a1 && fs.existsSync(a1)) || (a2 && fs.existsSync(a2));
        });
        if (!has) failures.push({ code: 'E_RAW_MISSING', path: rel(path.join('raw', `${name}.r${n}.txt`)), expected: '投票轮原文（任一尝试）在位', actual: '缺失', next: '恢复 raw/ 下该席该轮的原文；票必须能从原文重推' });
      }
      const blind = safeJoin(['raw', `${name}.r1.txt`]);
      if (!blind || !fs.existsSync(blind)) failures.push({ code: 'E_RAW_MISSING', path: rel(path.join('raw', `${name}.r1.txt`)), expected: '盲答轮原文在位', actual: '缺失', next: '恢复 raw/<席>.r1.txt；删原文等于删第 1 轮立场' });
    }
  }
  // 证据快照三层：① index 已验；② files 逐副本重算；③ hashOnly 重算当前源文件（反例 6）
  const idxFile = path.join(councilAbs, 'evidence-snapshot', 'index.json');
  if (fs.existsSync(idxFile)) {
    let idx = null;
    try { idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')); } catch (e) {
      failures.push({ code: 'E_HASH_MISMATCH', path: rel(path.join('evidence-snapshot', 'index.json')), expected: 'JSON 可解析', actual: e.message.slice(0, 80), next: 'index.json 坏了（sha 层若已报则以此为准）' });
    }
    if (idx) for (const r of idx.rounds ?? []) {
      if (!r || typeof r.key !== 'string' || !/^[\w-]+$/.test(r.key)) {
        failures.push({ code: 'E_SNAPSHOT_COPY', path: rel('evidence-snapshot/index.json'), expected: '轮次 key 形如 r1/r2-resp/backfill', actual: String(r?.key ?? r).slice(0, 40), next: '轮次 key 只许字母数字下划线连字符：修 index 或重新补拍' });
        continue;
      }
      for (const [relFile, want] of Object.entries(r.files ?? {})) {
        const abs = safeJoin(['evidence-snapshot', r.key, relFile]);
        if (!abs) { failures.push({ code: 'E_PATH_OUTSIDE_ROOT', path: rel(path.join('evidence-snapshot', r.key, relFile)), expected: '快照内相对路径', actual: '越界或非法', next: 'index 的键不许越出快照目录' }); continue; }
        if (!fs.existsSync(abs)) { failures.push({ code: 'E_SNAPSHOT_COPY', path: rel(path.join('evidence-snapshot', r.key, relFile)), expected: `sha256=${String(want).slice(0, 16)}…`, actual: '副本缺失', next: '恢复快照副本，或重新补拍并重新挂接决策' }); continue; }
        const got = sha256File(abs);
        if (got !== want) failures.push({ code: 'E_SNAPSHOT_COPY', path: rel(path.join('evidence-snapshot', r.key, relFile)), expected: `sha256=${String(want).slice(0, 16)}…`, actual: `sha256=${got.slice(0, 16)}…`, next: '快照副本被改过（index.json 的哈希不会变）：恢复副本或重新补拍' });
      }
      for (const [relFile, rec] of Object.entries(r.hashOnly ?? {})) {
        const abs = safeJoin([relFile]);
        if (!abs) { failures.push({ code: 'E_PATH_OUTSIDE_ROOT', path: rel(relFile), expected: '会场内相对路径', actual: '越界或非法', next: 'hashOnly 的键不许越出场次目录（哈希预言机，R16-10）' }); continue; }
        if (!fs.existsSync(abs)) { failures.push({ code: 'E_SNAPSHOT_COPY', path: rel(relFile), expected: `sha256=${String(rec.sha256).slice(0, 16)}…`, actual: '源文件缺失', next: '补回该文件（大文件只记哈希不拷副本，校验按当前文件哈希）' }); continue; }
        const got = sha256File(abs);
        if (got !== rec.sha256) failures.push({ code: 'E_SNAPSHOT_COPY', path: rel(relFile), expected: `sha256=${String(rec.sha256).slice(0, 16)}…`, actual: `sha256=${got.slice(0, 16)}…`, next: '投票之后被改过的大文件：改回原样或重新补拍并重新挂接' });
      }
    }
  }
  // R38–R43：只读重推（默认开）。R46：超时不产生失败条目（算力和环境的问题，不是证据错了），由调用方显式列出；
  // R40：版本不同不重推、不拉红，但显式记「未重推」。computed：这次重推真的算完了（一致或不一致都算）——verify 据此计入 checked。
  const skipped = [];
  let timeout = false;
  let off = false;
  let computed = false;
  if (noRetally) {
    off = true;   // --no-retally：显式声明本次不重推（不许静默）
  } else if (dec.tool_version !== TOOL_VERSION_SELF) {
    skipped.push({ decision: dec.id, reason: 'unsupported(version)', tool_version: dec.tool_version });
  } else {
    const rt = retally(councilAbs);
    if (rt.retally === 'mismatch') {
      computed = true;
      for (const m of rt.mismatches) failures.push({ code: 'E_TALLY_MISMATCH', path: rel(path.join('votes', String(m.candidate_id ?? ''))), expected: String(m.expected ?? '').slice(0, 40), actual: String(m.actual ?? '').slice(0, 40), next: '重推票表与 tally.json 不一致（R43）：票或票表被改过，恢复原样' });
    } else if (rt.retally === 'error') {
      computed = true;
      failures.push({ code: 'E_TALLY_MISMATCH', path: rel('votes/'), expected: '可重推', actual: rt.detail ?? 'error', next: '重推失败按失败处理，不许静默给绿' });
    } else if (rt.retally === 'timeout') {
      timeout = true;   // R46：不拉红；人类输出第一行与 JSON 都要能看出这一项没算完
    } else {
      computed = true;
    }
  }
  return { skipped: skipped.length ? skipped : null, timeout, off, computed };
}

// status 由事件推导（R06）：archived 只认日志 archive 事件；delivered=有证书；active=有决策/交付物；planning=空。
// 导出给写命令：每次写完按同一规则重算 project.json 的 status（文件里的值必须始终等于推导值，否则 verify 报 E_STATUS_MISMATCH）。
// logText 可选：调用方已经读过日志就把文本传进来，别再读第二遍。证书只认**普通文件**（名为 x.json 的目录不算证书）。
export function deriveStatus(projectDir, { hasDecision, hasDeliverable, logText } = {}) {
  const logFile = path.join(projectDir, 'project-log.md');
  if (logText === undefined) {
    try { logText = fs.readFileSync(logFile, 'utf8'); } catch { logText = null; }
  }
  // 归档事件按「链校验同一个切法」找（parseLines 会 trim 行）：两处口径一致，才不会出现「链认、状态推导不认」
  // 归档事件按「链校验同一个切法」找（parseLines 会 trim 行）：两处口径一致，才不会出现「链认、状态推导不认」。
  // 链格式坏了（parseLines ok:false，没有 entries）→ 推不出归档，照常往下走——E_LOG_CHAIN 由 verifyProject 报，这里不许崩（M2F-12 踩出）。
  if (typeof logText === 'string') {
    const parsedLog = parseLines(logText);
    if (parsedLog.ok && parsedLog.entries.some((e) => e.kind === 'archive')) return 'archived';
  }
  const certDir = path.join(projectDir, 'certificates');
  let hasCert = false;
  try { hasCert = fs.readdirSync(certDir, { withFileTypes: true }).some((e) => e.isFile() && e.name.endsWith('.json')); } catch { /* 没有证书目录 */ }
  if (hasCert) return 'delivered';
  if (hasDecision || hasDeliverable) return 'active';
  return 'planning';
}

// 入口条目类型检查（R16-12/13）：目录必须真是目录、文件不许是符号链接；required=false 时缺失不报（最小项目）
// 导出给命令层：写命令读入口走同一个检查（lstat + 拒绝符号链接），别各写一份。
export function checkEntry(rootAbs, name, failures, { required = false } = {}) {
  const abs = path.join(rootAbs, name);
  let st;
  try { st = fs.lstatSync(abs); } catch (e) {
    if (e.code === 'ENOENT' && !required) return null;
    failures.push({ code: 'E_SCHEMA_MISSING', path: name, expected: '可读', actual: e.code ?? e.message, next: '确认条目存在且有权限' });
    return null;
  }
  if (st.isSymbolicLink()) { failures.push({ code: 'E_PATH_OUTSIDE_ROOT', path: name, expected: '项目内实体条目（不许符号链接）', actual: '符号链接', next: '删掉链接，放实体文件/目录（防绕过允许根）' }); return null; }
  return st;
}

// 主校验。返回 { ok, checked, failures, derived, retallySkipped, retally, retallyTimeout, retallyOff, unchecked, unfinished, adopted, selfSigned, certificates }。
export function verifyProject(projectDir, { noRetally = false } = {}) {
  const failures = [];
  const retallySkipped = [];
  const retallyTimeout = [];
  const unchecked = [];
  const adoptedList = [];
  const selfSignedList = [];
  const certInfos = [];
  let retallyOff = false;
  let checked = 0;
  const rootAbs = path.resolve(projectDir);
  const emptyProbe = path.join(rootAbs, 'project.json');
  if (!fs.existsSync(emptyProbe)) {
    return { ok: false, checked: 0, failures: [{ code: 'E_NOTHING_TO_VERIFY', path: rootAbs, expected: '至少 1 条决策节点与 project.json', actual: '目录为空', next: '先建项目并挂接至少一条真实会商决策' }], derived: null, retallySkipped: [], retally: 'ok', retallyTimeout: [], retallyOff: false, unchecked: [], unfinished: 0, adopted: [], selfSigned: [], certificates: [] };
  }

  // R02：入口白名单 + 类型（R16-12）
  let ents;
  try { ents = fs.readdirSync(rootAbs, { withFileTypes: true }); } catch (e) {
    return { ok: false, checked: 0, failures: [{ code: 'E_NOTHING_TO_VERIFY', path: rootAbs, expected: '项目目录可读', actual: e.code ?? e.message, next: '确认 --root 指向项目目录' }], derived: null, retallySkipped: [], retally: 'ok', retallyTimeout: [], retallyOff: false, unchecked: [], unfinished: 0, adopted: [], selfSigned: [], certificates: [] };
  }
  for (const e of ents) {
    if (!ENTRY_WHITELIST.has(e.name)) {
      failures.push({ code: 'E_ENTRY_UNKNOWN', path: e.name, expected: '七类入口之外不允许', actual: e.isDirectory() ? '目录' : '文件', next: '删掉或挪走；随手记放 project-log.md' });
    }
  }

  // project.json
  let project = null;
  {
    const st = checkEntry(rootAbs, 'project.json', failures, { required: true });
    const r = st && st.isFile() ? readJsonSafe(emptyProbe) : { ok: false, error: st ? '不是普通文件' : '缺失' };
    if (st && !st.isFile()) failures.push({ code: 'E_SCHEMA_TYPE', path: 'project.json', expected: '普通文件', actual: '目录或其他', next: 'project.json 必须是文件' });
    if (!r.ok) {
      failures.push({ code: 'E_SCHEMA_MISSING', path: 'project.json', expected: '可解析的 JSON 对象', actual: r.error, next: '修复 JSON 语法' });
    } else {
      project = r.obj;
      checked += 1;
      // 顶层不是对象（null / 数组 / 数字）：schema 会报，这里别再去读它的字段（否则抛未预期异常，退出码变 3）
      if (project === null || typeof project !== 'object' || Array.isArray(project)) project = null;
      // M3-18：项目数据格式比工具新（layer_schema > 1）→ E_SCHEMA_NEWER 拒读语义（不按半读的数据继续，提示升级工具）
      if (project && Number.isInteger(project.layer_schema) && project.layer_schema > 1) {
        failures.push({ code: 'E_SCHEMA_NEWER', path: 'project.json:layer_schema', expected: '1（当前工具只认到 1A）', actual: `layer_schema=${project.layer_schema}`, next: '先备份，再用已核对的新版本读取新格式。' });
      }
      const { failures: pf } = validateProjectObject('project', r.obj, 'project.json');
      failures.push(...pf);
      const dirName = path.basename(rootAbs);
      if (project && project.id !== dirName) failures.push({ code: 'E_PROJECT_ID', path: 'project.json:id', expected: dirName, actual: project.id, next: 'id 必须等于项目目录名（R01）' });
      const logSt = checkEntry(rootAbs, 'project-log.md', failures, { required: true });
      if (logSt && logSt.isFile()) checked += 1;
    }
  }

  // 决策节点
  const decisions = {};
  const seenIds = { decisions: new Set(), tasks: new Set(), milestones: new Set(), deliverables: new Set() };
  const decDir = path.join(rootAbs, 'decisions');
  const decSt = checkEntry(rootAbs, 'decisions', failures, { required: true });
  if (decSt && !decSt.isDirectory()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: 'decisions', expected: '目录', actual: '文件或其他', next: 'decisions 必须是目录' });
  else if (decSt) {
    for (const f of fs.readdirSync(decDir)) {
      if (!ID_RE.decisions.test(f)) { failures.push({ code: 'E_FILENAME_BAD', path: path.join('decisions', f), expected: 'D##.json', actual: f, next: '改成 D##.json 编号名' }); continue; }
      const st = checkEntry(decDir, f, failures);
      if (st && !st.isFile()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: path.join('decisions', f), expected: '普通文件', actual: '目录或其他', next: '对象编号下只许放普通的 .json 文件' });
      if (!st || !st.isFile()) continue;
      const r = readJsonSafe(path.join(decDir, f));
      if (!r.ok) { failures.push({ code: 'E_SCHEMA_MISSING', path: path.join('decisions', f), expected: 'JSON 对象', actual: r.error, next: '修复 JSON 语法' }); continue; }
      checked += 1;
      const { obj: dec, failures: df } = validateProjectObject('decision', r.obj, path.join('decisions', f));
      failures.push(...df);
      const id = f.replace(/\.json$/, '');
      if (dec.id !== id) failures.push({ code: 'E_FILENAME_BAD', path: path.join('decisions', f), expected: `id=${id}`, actual: dec.id, next: '文件名与 id 一致' });
      if (seenIds.decisions.has(dec.id)) failures.push({ code: 'E_FILENAME_BAD', path: path.join('decisions', f), expected: 'id 唯一', actual: `重复 ${dec.id}`, next: '一个 id 一个文件（R16-14）' });
      seenIds.decisions.add(dec.id);
      decisions[id] = dec;
      if (!df.length) {
        const w = pathWithin(rootAbs, dec.council_path);
        if (!w.ok) failures.push({ code: 'E_PATH_OUTSIDE_ROOT', path: `${path.join('decisions', f)}:council_path`, expected: '解析后在允许根内', actual: w.reason, next: '路径写相对项目根的相对路径；允许根=项目目录及其上两层，或 COUNCIL_PROJECT_ROOTS' });
        else {
          const ref = verifyCouncilRef(w.abs, dec, failures, { noRetally });
          if (ref?.skipped) { retallySkipped.push(...ref.skipped); unchecked.push({ decision: dec.id, item: 'retally', reason: 'unsupported(version)' }); }
          if (ref?.timeout) { retallyTimeout.push(dec.id); unchecked.push({ decision: dec.id, item: 'retally', reason: 'timeout' }); }
          if (ref?.off) { retallyOff = true; unchecked.push({ decision: dec.id, item: 'retally', reason: 'skipped' }); }
          if (ref?.computed) checked += 1;   // R46：超时/未重推的不计入 checked（R46-3）
        }
      }
    }
  } else {
    failures.push({ code: 'E_SCHEMA_MISSING', path: 'decisions/', expected: 'decisions/ 目录存在', actual: '缺失', next: '建 decisions/ 目录（空目录允许，但零决策过不了 R28）' });
  }

  // superseded_by 图：R08–R11
  const pointed = {};
  for (const [id, dec] of Object.entries(decisions)) {
    if (dec.superseded_by !== null && dec.superseded_by !== undefined) {
      if (!decisions[dec.superseded_by]) failures.push({ code: 'E_SUPERSEDE_GONE', path: `${path.join('decisions', id)}.json:superseded_by`, expected: `存在 ${dec.superseded_by}`, actual: '不存在', next: '指向本项目内存在的决策，或置 null' });
      checked += 1;
      pointed[dec.superseded_by] = pointed[dec.superseded_by] ?? [];
      pointed[dec.superseded_by].push(id);
    }
  }
  for (const [sup, from] of Object.entries(pointed)) {
    if (from.length > 1) failures.push({ code: 'E_SUPERSEDE_DUP', path: sup, expected: '最多一条 superseded_by 指向', actual: from.join('、'), next: 'superseded_by 是一对一：多余的改回 null' });
    if (!fs.existsSync(path.join(rootAbs, 'decisions', `${sup}.json`))) failures.push({ code: 'E_SUPERSEDE_GONE', path: path.join('decisions', `${sup}.json`), expected: '被取代的决策文件存在', actual: '缺失', next: '被取代的旧决策不许删（R11）' });
    else if (!decisions[sup]) failures.push({ code: 'E_SUPERSEDE_GONE', path: path.join('decisions', `${sup}.json`), expected: '文件与 id 对得上', actual: 'id 与文件名不符导致解析失败', next: '先修命名问题再核链' });
  }
  {
    const state = new Map();
    const visit = (id, stack) => {
      if (state.get(id) === 'doing') {
        const start = stack.indexOf(id);
        failures.push({ code: 'E_SUPERSEDE_CYCLE', path: stack.slice(start).concat(id).join('→'), expected: 'superseded_by 无环', actual: '成环', next: '把环上某条的 superseded_by 置回 null' });
        return;
      }
      if (state.get(id) === 'done') return;
      state.set(id, 'doing');
      const nxt = decisions[id]?.superseded_by;
      if (nxt && decisions[nxt]) visit(nxt, [...stack, id]);
      state.set(id, 'done');
    };
    for (const id of Object.keys(decisions)) visit(id, []);
  }

  // 任务
  const tasks = {};
  const taskDir = path.join(rootAbs, 'tasks');
  const taskSt = checkEntry(rootAbs, 'tasks', failures);
  if (taskSt && !taskSt.isDirectory()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: 'tasks', expected: '目录', actual: '文件或其他', next: 'tasks 必须是目录' });
  else if (taskSt) {
    for (const f of fs.readdirSync(taskDir)) {
      if (!ID_RE.tasks.test(f)) { failures.push({ code: 'E_FILENAME_BAD', path: path.join('tasks', f), expected: 'T##.json', actual: f, next: '改成 T##.json 编号名' }); continue; }
      const st = checkEntry(taskDir, f, failures);
      if (st && !st.isFile()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: path.join('tasks', f), expected: '普通文件', actual: '目录或其他', next: '对象编号下只许放普通的 .json 文件' });
      if (!st || !st.isFile()) continue;
      const r = readJsonSafe(path.join(taskDir, f));
      if (!r.ok) { failures.push({ code: 'E_SCHEMA_MISSING', path: path.join('tasks', f), expected: 'JSON 对象', actual: r.error, next: '修复 JSON 语法' }); continue; }
      checked += 1;
      const { obj: t, failures: tf } = validateProjectObject('task', r.obj, path.join('tasks', f));
      failures.push(...tf);
      const id = f.replace(/\.json$/, '');
      if (t.id !== id) failures.push({ code: 'E_FILENAME_BAD', path: path.join('tasks', f), expected: `id=${id}`, actual: t.id, next: '文件名与 id 一致' });
      if (seenIds.tasks.has(t.id)) failures.push({ code: 'E_FILENAME_BAD', path: path.join('tasks', f), expected: 'id 唯一', actual: `重复 ${t.id}`, next: '一个 id 一个文件' });
      seenIds.tasks.add(t.id);
      tasks[id] = t;
      if (!decisions[t.parent_decision]) failures.push({ code: 'E_ORPHAN_TASK', path: `${path.join('tasks', f)}:parent_decision`, expected: `存在 ${t.parent_decision}`, actual: '不存在', next: '每个任务必须挂在本项目一条真实决策下（R13）' });
    }
  }
  for (const [id, t] of Object.entries(tasks)) {
    for (const dep of Array.isArray(t.depends_on) ? t.depends_on : []) {
      if (!tasks[dep]) failures.push({ code: 'E_DEPENDENCY_MISSING', path: `${path.join('tasks', id)}.json:depends_on`, expected: `存在 ${dep}`, actual: '不存在', next: '改正 id 或先创建被依赖任务' });
    }
  }
  {
    const state = new Map();
    const visit = (id, stack) => {
      if (state.get(id) === 'doing') { failures.push({ code: 'E_DEPENDENCY_CYCLE', path: stack.slice(stack.indexOf(id)).concat(id).join('→'), expected: '依赖无环', actual: '成环', next: '把环上某条的 depends_on 摘掉（R16）' }); return; }
      if (state.get(id) === 'done') return;
      state.set(id, 'doing');
      for (const dep of Array.isArray(tasks[id]?.depends_on) ? tasks[id].depends_on : []) if (tasks[dep]) visit(dep, [...stack, id]);
      state.set(id, 'done');
    };
    for (const id of Object.keys(tasks)) visit(id, []);
  }

  // 里程碑
  const milestones = {};
  const msDir = path.join(rootAbs, 'milestones');
  const msSt = checkEntry(rootAbs, 'milestones', failures);
  if (msSt && !msSt.isDirectory()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: 'milestones', expected: '目录', actual: '文件或其他', next: 'milestones 必须是目录' });
  else if (msSt) {
    for (const f of fs.readdirSync(msDir)) {
      if (!ID_RE.milestones.test(f)) { failures.push({ code: 'E_FILENAME_BAD', path: path.join('milestones', f), expected: 'M##.json', actual: f, next: '改成 M##.json 编号名' }); continue; }
      const st = checkEntry(msDir, f, failures);
      if (st && !st.isFile()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: path.join('milestones', f), expected: '普通文件', actual: '目录或其他', next: '对象编号下只许放普通的 .json 文件' });
      if (!st || !st.isFile()) continue;
      const r = readJsonSafe(path.join(msDir, f));
      if (!r.ok) { failures.push({ code: 'E_SCHEMA_MISSING', path: path.join('milestones', f), expected: 'JSON 对象', actual: r.error, next: '修复 JSON 语法' }); continue; }
      checked += 1;
      const { obj: ms, failures: mf } = validateProjectObject('milestone', r.obj, path.join('milestones', f));
      failures.push(...mf);
      const id = f.replace(/\.json$/, '');
      if (ms.id !== id) failures.push({ code: 'E_FILENAME_BAD', path: path.join('milestones', f), expected: `id=${id}`, actual: ms.id, next: '文件名与 id 一致（R16-14）' });
      if (seenIds.milestones.has(ms.id)) failures.push({ code: 'E_FILENAME_BAD', path: path.join('milestones', f), expected: 'id 唯一', actual: `重复 ${ms.id}`, next: '一个 id 一个文件' });
      seenIds.milestones.add(ms.id);
      milestones[ms.id] = ms;
      if (ms.decision && !decisions[ms.decision]) failures.push({ code: 'E_DECISION_MISSING', path: `${path.join('milestones', f)}:decision`, expected: `存在 ${ms.decision}`, actual: '不存在', next: '指向本项目内存在的决策（R17）' });
      const parents = new Set();
      for (const tid of ms.tasks ?? []) {
        if (!tasks[tid]) failures.push({ code: 'E_DECISION_MISSING', path: `${path.join('milestones', f)}:tasks`, expected: `存在 ${tid}`, actual: '不存在', next: '里程碑只引用本项目存在的任务' });
        else parents.add(tasks[tid].parent_decision);
      }
      if (parents.size > 1) failures.push({ code: 'E_MILESTONE_MIX', path: `${path.join('milestones', f)}:tasks`, expected: '同属一个 parent_decision', actual: [...parents].join('、'), next: '一个里程碑只挂一条决策下的任务（R17）' });
    }
  }

  // 交付物
  const delivs = {};
  const dlDir = path.join(rootAbs, 'deliverables');
  const dlSt = checkEntry(rootAbs, 'deliverables', failures);
  if (dlSt && !dlSt.isDirectory()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: 'deliverables', expected: '目录', actual: '文件或其他', next: 'deliverables 必须是目录' });
  else if (dlSt) {
    for (const f of fs.readdirSync(dlDir)) {
      if (!ID_RE.deliverables.test(f)) { failures.push({ code: 'E_FILENAME_BAD', path: path.join('deliverables', f), expected: 'DL##.json', actual: f, next: '改成 DL##.json 编号名' }); continue; }
      const st = checkEntry(dlDir, f, failures);
      if (st && !st.isFile()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: path.join('deliverables', f), expected: '普通文件', actual: '目录或其他', next: '对象编号下只许放普通的 .json 文件' });
      if (!st || !st.isFile()) continue;
      const r = readJsonSafe(path.join(dlDir, f));
      if (!r.ok) { failures.push({ code: 'E_SCHEMA_MISSING', path: path.join('deliverables', f), expected: 'JSON 对象', actual: r.error, next: '修复 JSON 语法' }); continue; }
      checked += 1;
      const { obj: d, failures: df } = validateProjectObject('deliverable', r.obj, path.join('deliverables', f));
      failures.push(...df);
      const id = f.replace(/\.json$/, '');
      if (d.id !== id) failures.push({ code: 'E_FILENAME_BAD', path: path.join('deliverables', f), expected: `id=${id}`, actual: d.id, next: '文件名与 id 一致（R16-14）' });
      if (seenIds.deliverables.has(d.id)) failures.push({ code: 'E_FILENAME_BAD', path: path.join('deliverables', f), expected: 'id 唯一', actual: `重复 ${d.id}`, next: '一个 id 一个文件——重复会让证书只核到最后一份' });
      seenIds.deliverables.add(d.id);
      delivs[d.id] = d;
      if (!d.task || !tasks[d.task]) failures.push({ code: 'E_DECISION_MISSING', path: `${path.join('deliverables', f)}:task`, expected: `存在 ${d.task}`, actual: '不存在', next: '交付物挂在任务上' });
      if (typeof d.path === 'string') {
        const w = pathWithin(rootAbs, d.path);
        if (!w.ok) failures.push({ code: 'E_PATH_OUTSIDE_ROOT', path: `${path.join('deliverables', f)}:path`, expected: '解析后在允许根内', actual: w.reason, next: '路径写相对项目根的相对路径' });
        else {
          let dst = null;
          try { dst = fs.lstatSync(w.abs); } catch { /* 缺失在下一行报 */ }
          if (!dst) failures.push({ code: 'E_DELIVERABLE_MISSING', path: d.path, expected: '文件存在', actual: '缺失', next: '把文件放回登记位置或修正 path（R18）' });
          else if (dst.isSymbolicLink()) failures.push({ code: 'E_PATH_OUTSIDE_ROOT', path: d.path, expected: '实体文件（不许符号链接）', actual: '符号链接', next: '登记实体文件，防绕过允许根' });
          else if (!dst.isFile()) failures.push({ code: 'E_DELIVERABLE_MISSING', path: d.path, expected: '普通文件', actual: '目录或其他', next: '交付物必须是一个文件' });
          else {
            const got = sha256File(w.abs);
            if (got !== d.content_sha256) failures.push({ code: 'E_DELIVERABLE_DRIFT', path: d.path, expected: `sha256=${d.content_sha256.slice(0, 16)}…`, actual: `sha256=${got.slice(0, 16)}…`, next: '改稿必须重新验收与签收（R18/反例13）' });
          }
        }
      }
    }
  }

  // 日志链（R23）。日志只读一次：链校验、事件重算、status 推导都用同一份文本（审查 A-9：读两次之间文件被换，会出现「链是旧的、重算是新的」）
  const logFile = path.join(rootAbs, 'project-log.md');
  let logState = { ok: true, head_sha256: null, length: 0 };
  let logText = null;
  {
    const st = checkEntry(rootAbs, 'project-log.md', failures, { required: true });
    if (st && st.isFile()) {
      try { logText = fs.readFileSync(logFile, 'utf8'); } catch (e) { failures.push({ code: 'E_LOG_CHAIN', path: 'project-log.md', expected: '可读', actual: e.code ?? e.message, next: '确认文件存在且有权限' }); }
      if (logText !== null) {
        logState = verifyLogChain(logText);
        checked += 1;
        failures.push(...logState.failures);
      }
    } else if (st) {
      failures.push({ code: 'E_ENTRY_UNKNOWN', path: 'project-log.md', expected: '普通文件', actual: '目录或其他', next: 'project-log.md 必须是文件' });
    }
  }

  // 事件 ↔ 对象（M1）。只在日志链完好时做：链断了，事件就不可信，推出来的东西不拿去比对（链断本身已经报了）。
  //   两头都核：① 事件说有的对象必须在（对象被删 / 记了事件之后崩溃）；② 对象必须有可认的创建事件，且内容指纹对得上
  //   （手拷一份改个号、手改任何一个字段都过不了——只有任务的 status、决策的 superseded_by 允许由后续事件改，各自另有核对）。
  //   R14：任务 status 必须等于「日志最后一条状态事件」推出来的值。
  if (logState.ok && logText !== null) {
    const ev = deriveFromLog(logText);
    const EVENT_NOT_FROM_CMD = '对象只能由 project 命令创建：手写的文件过不了，删掉后用对应命令重建（link / task add / milestone add / deliver）';
    const HAND_EDITED = '对象文件被手改过：改回原样，或按规矩走命令（任务状态用 `project task status`；改稿用新编号 `project deliver`；其余字段不许改）';
    for (const [id] of ev.tasks) {
      if (tasks[id]) { checked += 1; continue; }
      failures.push({ code: 'E_LOG_EVENT', path: `tasks/${id}.json`, expected: '日志记过这条任务（事件在）', actual: '文件不存在', next: EVENT_GONE_NEXT });
    }
    for (const [id] of ev.decisions) {
      if (decisions[id]) { checked += 1; continue; }
      failures.push({ code: 'E_LOG_EVENT', path: `decisions/${id}.json`, expected: '日志记过这次挂接（事件在）', actual: '文件不存在', next: '被取代的旧决策不许删（R11）；确实是记事件后崩溃的，重新 `project link` 一次（会另记事件）' });
    }
    for (const [id] of ev.milestones) {
      if (milestones[id]) { checked += 1; continue; }
      failures.push({ code: 'E_LOG_EVENT', path: `milestones/${id}.json`, expected: '日志记过这个里程碑（事件在）', actual: '文件不存在', next: EVENT_GONE_NEXT });
    }
    for (const [id] of ev.deliverables) {
      if (delivs[id]) { checked += 1; continue; }
      failures.push({ code: 'E_LOG_EVENT', path: `deliverables/${id}.json`, expected: '日志记过这次登记（事件在）', actual: '文件不存在', next: EVENT_GONE_NEXT });
    }
    for (const id of ev.signoffRefs) {
      if (milestones[id]) continue;
      failures.push({ code: 'E_LOG_EVENT', path: `milestones/${id}.json`, expected: '日志里的发起/签收事件指向一个存在的里程碑', actual: '文件不存在', next: EVENT_GONE_NEXT });
    }
    const bind = (kind, map, evMap, dir, code, what) => {
      for (const [id, obj] of Object.entries(map)) {
        const d = evMap.get(id);
        if (!d || !d.obj) {   // 复核 M2C-10：只有 status 事件的任务（记录存在但没有指纹）也算没有创建事件，提示 adopt
          failures.push({ code, path: `${dir}/${id}.json`, expected: `日志里有这条${what}的创建事件`, actual: '没有任何创建事件', next: kind === 'task' ? 'status 只能由事件改（R14）：任务要由 `project task add` 建（会记事件）；手搭的旧项目跑 `project adopt` 迁移' : `${EVENT_NOT_FROM_CMD}；手搭的旧项目跑 \`project adopt\` 迁移` });
          continue;
        }
        const want = objectHash(kind, obj);
        if (d.obj !== want) {
          failures.push({ code, path: `${dir}/${id}.json`, expected: `创建时的内容指纹 ${String(d.obj ?? '').slice(0, 16)}…`, actual: `现在 ${want.slice(0, 16)}…`, next: HAND_EDITED });
          continue;
        }
        checked += 1;
      }
    };
    bind('task', tasks, ev.tasks, 'tasks', 'E_TASK_STATUS', '任务');
    bind('decision', decisions, ev.decisions, 'decisions', 'E_LOG_EVENT', '决策');
    bind('milestone', milestones, ev.milestones, 'milestones', 'E_LOG_EVENT', '里程碑');
    bind('deliverable', delivs, ev.deliverables, 'deliverables', 'E_LOG_EVENT', '交付物');
    // R14：任务 status = 日志最后一条事件推出来的值（add 定为 todo，adopt 带补记时的 status，status 事件逐条叠加）；
    // 状态事件的 from 也必须接得上。只要有创建事件（obj 指纹在），文件里的值就必须等于推导值——有没有 status 事件都一样。
    for (const [id, d] of ev.tasks) {
      const t = tasks[id];
      if (!t || !d.obj) continue;   // 复核 M2C-10：undefined（只有 status 事件）与 null（坏指纹）都不参与比对
      if (d.badFrom) { failures.push({ code: 'E_TASK_STATUS', path: `tasks/${id}.json`, expected: '状态事件的 from 接得上上一条事件', actual: '对不上账', next: '日志里的状态事件链条断了：只有命令写的事件才接得上，核对是不是手写的' }); continue; }
      if (d.status === t.status) continue;
      failures.push({ code: 'E_TASK_STATUS', path: `tasks/${id}.json:status`, expected: d.status, actual: t.status, next: 'status 只能由事件改（R14）：用 `project task status <T##> <状态>` 改（会记事件）；手改 JSON 不算' });
    }
    // 决策的 superseded_by 只能来自后来那条 link 事件的 supersedes（adopt 补记的带 superseded_by，同一张表核对）
    for (const [id, dec] of Object.entries(decisions)) {
      const want = ev.supersededBy.get(id) ?? null;
      if ((dec.superseded_by ?? null) === want) continue;
      failures.push({ code: 'E_LOG_EVENT', path: `decisions/${id}.json:superseded_by`, expected: want ?? 'null（日志里没有哪条新决策取代它）', actual: String(dec.superseded_by), next: 'superseded_by 只能由 `project link <新D##> … --supersedes <旧D##>` 写：手改的对不上日志' });
    }
    // R48：补记的对象列出来（放行，但不许静默——验的人要看得见哪些不是命令建的）
    for (const [kind, evMap] of [['decision', ev.decisions], ['task', ev.tasks], ['milestone', ev.milestones], ['deliverable', ev.deliverables]]) {
      for (const [id, d] of evMap) if (d.adopted) adoptedList.push({ kind, id });
    }
    // R47：自签的签收列出来（登记簿只是记录，凭据在日志——这里按事件摘要逐条读）
    for (const e of parseLines(logText).entries) {
      if (e.kind !== 'milestone') continue;
      const p = parseSignoffSummary(e.summary);
      if (p?.selfSigned) selfSignedList.push({ milestone: p.milestone, entry: p.entry, by: p.by, reason: p.reason ?? '' });
    }
  }

  // 证书
  const certDir = path.join(rootAbs, 'certificates');
  const certSt = checkEntry(rootAbs, 'certificates', failures);
  // R50：撤销事实以日志 cert-revoke 事件为准（sidecar 只是人读副本）
  const revocations = logState.ok && logText !== null ? deriveFromLog(logText).revocations : new Map();
  if (certSt && !certSt.isDirectory()) failures.push({ code: 'E_ENTRY_UNKNOWN', path: 'certificates', expected: '目录', actual: '文件或其他', next: 'certificates 必须是目录' });
  else if (certSt) {
    for (const f of fs.readdirSync(certDir)) {
      if (f.endsWith('.revoked.json')) continue;   // R50 sidecar：合法附件，不是证书本身
      if (!f.endsWith('.json')) { failures.push({ code: 'E_ENTRY_UNKNOWN', path: path.join('certificates', f), expected: 'cert-<ISO8601>.json', actual: f, next: '证书目录里只放 .json 证书' }); continue; }
      const st = checkEntry(certDir, f, failures);
      if (!st || !st.isFile()) continue;
      const certHadFailures = failures.length;   // 取样点在一切证书检查之前：这张证书只要红过，「追加不影响」那行就不许打
      const r = readJsonSafe(path.join(certDir, f));
      // R50：sidecar ↔ 日志事件双向核对，命中即红并说明谁/何时/为什么
      const sidecarFile = path.join(certDir, `${f.replace(/\.json$/, '')}.revoked.json`);
      const revListAll = revocations.get(f) ?? [];
      // 事件语义校验（复核 M3-3）：by 必须有权撤、actor 必须等于 by、原因 1–200 字——不合规的事件不能作为撤销依据
      let revLog = null;
      for (const r of revListAll) {
        if (!isRevoker(r.by) || r.actor !== r.by || !(String(r.reason ?? '').trim().length >= 1 && String(r.reason ?? '').length <= 200)) {
          failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', f), expected: '合规的 cert-revoke 事件（by 有权撤、actor=by、原因 1–200 字）', actual: `by=${r.by} actor=${r.actor} 原因长度=${String(r.reason ?? '').length}`, next: '这条撤销事件不合规、不作撤销依据：重跑 project certify revoke 记合规事件' });
        } else if (revLog === null) revLog = r;   // 首条合规事件作为撤销依据（重复/冲突在下面另报）
      }
      const validCount = revListAll.filter((r) => isRevoker(r.by) && r.actor === r.by && (String(r.reason ?? '').trim().length >= 1 && String(r.reason ?? '').length <= 200)).length;
      if (validCount > 1) failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', f), expected: '同一证书恰好一条 cert-revoke 事件', actual: `${validCount} 条合规撤销事件（重复/冲突撤销）`, next: '以日志首条合规事件为准；多余撤销事件的来历要人工核对' });
      let revSidecar = null;
      if (fs.existsSync(sidecarFile)) {
        const sc = readJsonSafe(sidecarFile);
        if (sc.ok && sc.obj?.revoked && typeof sc.obj.revoked === 'object') revSidecar = sc.obj.revoked;
        else failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', `${f}.revoked.json`), expected: '撤销 sidecar（含 revoked 对象）', actual: '读不出来或结构不对', next: '重跑 project certify revoke 重建（或从日志核对后手写修复）' });
      }
      if (revLog || revSidecar) {
        if (revLog && revSidecar) {
          // 内容也必须一致：sidecar 只是副本，手改 by/at/reason 要露馅（只核「都有」等于给伪造留门）
          const same = revSidecar.by === revLog.by && revSidecar.at === revLog.at && String(revSidecar.reason ?? '') === String(revLog.reason ?? '');
          if (!same) failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', `${f}.revoked.json`), expected: `与日志事件一致（${revLog.by} ${revLog.at}「${revLog.reason}」）`, actual: `sidecar 写的是 ${revSidecar.by} ${revSidecar.at}「${revSidecar.reason}」（内容被改过）`, next: 'sidecar 与日志对不上：手删 sidecar 后重跑 project certify revoke（幂等重建）' });
          else failures.push({ code: 'E_CERT_REVOKED', path: path.join('certificates', f), expected: '有效证书', actual: `已撤销：${revSidecar.by} ${revSidecar.at}「${revSidecar.reason}」`, next: '被撤销的证书不再有效：里程碑重新 propose → signoff → certify 出新证' });
        } else if (revSidecar && !revLog) {
          failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', f), expected: '日志里有对应的 cert-revoke 事件（撤销事实以日志为准）', actual: '只有 sidecar、日志没有事件（对不上）', next: '手删 sidecar，或走 project certify revoke 重新记（别只写 sidecar）' });
        } else {
          failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', f), expected: `撤销 sidecar（日志有 cert-revoke 事件 ${String(revLog.sha ?? '').slice(0, 12)}…）`, actual: 'sidecar 被删', next: '重跑 project certify revoke 重建 sidecar（幂等）' });
        }
      }
      certInfos.push(r.ok ? { file: f, milestone: r.obj?.milestone ?? null, log_appended: null, signed_at_drift_seconds: null, revoked: revSidecar ?? (revLog ? { by: revLog.by, at: revLog.at, reason: revLog.reason } : null) } : { file: f, milestone: null, log_appended: null, signed_at_drift_seconds: null, revoked: revSidecar });
      // 只读页以已经过权限和日志校验的事件为准，不能把缺失的撤销副本当成有效证明。
      if (revLog) certInfos.at(-1).recorded_revocation = { by:revLog.by, at:revLog.at, reason:revLog.reason };
      if (!r.ok) { failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', f), expected: 'JSON 对象', actual: r.error, next: '修复 JSON 或重出证书' }); continue; }
      checked += 1;
      const cert = r.obj;
      const { failures: cf } = validateProjectObject('cert', cert, path.join('certificates', f));
      failures.push(...cf);
      if (cf.length) continue;
      const copy = { ...cert };
      delete copy.self_sha256;
      const self = sha256Text(stableStringify(copy));
      if (self !== cert.self_sha256) failures.push({ code: 'E_CERT_BAD', path: `${path.join('certificates', f)}:self_sha256`, expected: self.slice(0, 16) + '…', actual: String(cert.self_sha256).slice(0, 16) + '…', next: '证书内容与 self_sha256 不自洽：用 project certify 重出，别手编' });
      // R27 绑定：登记必须存在且三样全对（id/version/content_sha256）
      const dl = delivs[cert.deliverable?.id ?? ''];
      if (!dl) failures.push({ code: 'E_DELIVERABLE_MISSING', path: `${path.join('certificates', f)}:deliverable`, expected: `登记 ${cert.deliverable?.id}`, actual: '缺失', next: '证书引用的交付物登记必须存在（R16-3）' });
      else {
        if (dl.version !== cert.deliverable.version || dl.content_sha256 !== cert.deliverable.content_sha256 || dl.path !== cert.deliverable.path) {
          failures.push({ code: 'E_DELIVERABLE_DRIFT', path: path.join('certificates', f), expected: `${cert.deliverable.version} ${cert.deliverable.path}`, actual: `${dl.version} ${dl.path}`, next: '签发时绑定与登记不符：改稿必须重签（R27）' });
        }
      }
      if (cert.milestone && !fs.existsSync(path.join(rootAbs, 'milestones', `${cert.milestone}.json`))) failures.push({ code: 'E_DECISION_MISSING', path: `${path.join('certificates', f)}:milestone`, expected: `存在 ${cert.milestone}`, actual: '不存在', next: '证书指向本项目存在的里程碑' });
      // R16-4：outcome / tool_version / spec_version 与决策文件比对（证书不许和决策各说各话）
      const decF = path.join(rootAbs, 'decisions', `${cert.decision?.id ?? ''}.json`);
      if (fs.existsSync(decF)) {
        const dec = JSON.parse(fs.readFileSync(decF, 'utf8'));
        if (JSON.stringify(dec.outcome ?? null) !== JSON.stringify(cert.decision?.outcome ?? null)) failures.push({ code: 'E_CERT_BAD', path: `${path.join('certificates', f)}:decision.outcome`, expected: JSON.stringify(dec.outcome ?? null).slice(0, 60), actual: JSON.stringify(cert.decision?.outcome ?? null).slice(0, 60), next: '证书的 outcome 必须原样来自决策文件' });
        if (dec.tool_version !== cert.decision?.tool_version) failures.push({ code: 'E_CERT_BAD', path: `${path.join('certificates', f)}:decision.tool_version`, expected: dec.tool_version, actual: cert.decision?.tool_version, next: '与决策文件比对不一致' });
        if (dec.spec_version !== cert.decision?.spec_version) failures.push({ code: 'E_CERT_BAD', path: `${path.join('certificates', f)}:decision.spec_version`, expected: dec.spec_version, actual: cert.decision?.spec_version, next: '与决策文件比对不一致' });
        // 复核 M2C-4（Claude 三票）：出证后决策被新决策取代 = 证书对应结论被推翻——不许只报「追加不影响」
        if (dec.superseded_by) failures.push({ code: 'E_CERT_BAD', path: `${path.join('certificates', f)}:decision`, expected: '证书所指的决策未被取代', actual: `已被 ${dec.superseded_by} 取代`, next: '结论已被推翻：这张证书对应旧决策，作废或重出' });
      }
      // R45：证书按「前缀」绑定日志——只要求第 cert.log.length 条的 sha 等于证书里的 head。
      // 出证后追加新事件不算红（K 条记进 log_appended，输出里显式列）；删尾（条数不够）或改史（第 N 条对不上）→ E_LOG_CHAIN。
      const info = certInfos.at(-1);
      if (cert.log && logState.ok) {
        const entries = parseLines(logText).entries;   // 链已验过 ok，这里只取每条的 sha
        const n = Number(cert.log.length);
        const headOk = Number.isInteger(n) && n >= 1 && n <= entries.length && entries[n - 1].sha === cert.log.head_sha256;
        if (!headOk) {
          failures.push({ code: 'E_LOG_CHAIN', path: `${path.join('certificates', f)}:log`, expected: `第 ${n} 条的 sha=${String(cert.log.head_sha256).slice(0, 12)}…`, actual: n >= 1 && n <= entries.length ? `第 ${n} 条的 sha=${entries[n - 1].sha.slice(0, 12)}…（共 ${entries.length} 条）` : `日志只有 ${entries.length} 条（出证时 ${n} 条，被截短了）`, next: '出证之后日志被截短或改动（追加不算）：恢复出证时的那一段，或重出证书' });
        } else {
          info.log_appended = entries.length - n;
        }
        // 签收人/自签声明 ↔ 日志核对（复核 M2C-1/M2C-2，与 verifyCert 同一份实现）：
        // 核对范围不由证书自己的 log.length 决定（缩短它划掉签收事件的伪造在整份日志比对里露馅），
        // 匹配事件的 selfSigned 必须与证书声明双向一致。head 不符时也跑（两命令失败集合一致，复核 M2C-8）。
        const signerCheck = logState.ok ? checkCertSignerAgainstLog(entries ?? parseLines(logText).entries, cert, failures, path.join('certificates', f)) : null;
        // R49（v1.4）：签收时刻以日志事件为准——证书/登记簿是派生缓存，不一致不拉红，差异显性到输出
        info.signed_at_drift_seconds = signerCheck ? (signerCheck.driftSeconds ?? null) : null;
      }
      if (failures.length === certHadFailures) info.clean = true;   // 这张证书没有任何失败：「追加不影响本证书」才许打印
    }
  }

  // R50 孤儿检测（复核 M3-4）：撤销事件 / sidecar 指向不存在的证书文件 → 红不静默
  {
    const sidecarFiles = fs.existsSync(certDir) ? fs.readdirSync(certDir).filter((x) => x.endsWith('.revoked.json')) : [];
    const seenCerts = new Set(certInfos.map((c) => c.file));
    for (const [certFile, list] of revocations) {
      if (!seenCerts.has(certFile)) failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', certFile), expected: '被撤销的证书文件存在', actual: `不存在（日志有 ${Array.isArray(list) ? list.length : '?'} 条对它的撤销）`, next: '恢复该证书文件，或人工核对日志里的 cert-revoke 事件' });
    }
    for (const sc of sidecarFiles) {
      const base = sc.replace(/\.revoked\.json$/, '.json');
      if (!seenCerts.has(base)) failures.push({ code: 'E_CERT_BAD', path: path.join('certificates', sc), expected: '对应的证书文件存在', actual: '证书不存在（孤儿 sidecar）', next: '恢复证书文件，或删掉这个 sidecar' });
    }
  }

  // R06：status 推导比对
  let derived = null;
  if (project) {
    derived = deriveStatus(rootAbs, { hasDecision: Object.keys(decisions).length > 0, hasDeliverable: Object.keys(delivs).length > 0, logText });   // 复用上面读过的那一份（别读第二遍）
    if (project.status !== derived) failures.push({ code: 'E_STATUS_MISMATCH', path: 'project.json:status', expected: derived, actual: project.status, next: 'status 由事件推导不许手填：改成 derived 值（R06）' });
  }

  // R28：空项目
  if (checked === 0 || Object.keys(decisions).length === 0) {
    failures.push({ code: 'E_NOTHING_TO_VERIFY', path: rootAbs, expected: '至少 1 条决策节点', actual: `${Object.keys(decisions).length} 条`, next: '先挂接一场真实会商决策再跑 verify（空目录 exit 0 是假绿）' });
  }

  // 顶层 retally：几种「没算完」里取最严重的一个（skipped > timeout > unsupported(version) > ok）
  const retally = retallyOff ? 'skipped' : retallyTimeout.length ? 'timeout' : retallySkipped.length ? 'unsupported(version)' : 'ok';
  return { ok: failures.length === 0 && checked > 0, checked, failures, derived, retallySkipped, retally, retallyTimeout, retallyOff, unchecked, unfinished: unchecked.length, adopted: adoptedList, selfSigned: selfSignedList, certificates: certInfos };
}
