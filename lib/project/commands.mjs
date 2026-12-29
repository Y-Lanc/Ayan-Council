// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 项目层写命令与汇总（2.0 M1）：new / link / task / milestone / deliver / propose / signoff / certify / status。
// 每个写命令一个次序：参数校验 → 项目锁内加载 → 前置条件（判据不成立就拒，此前一样没写）
//   → 先记事件 → 再写对象 → 同步 status。退出码由 council.mjs 统一定：E_USAGE = 1，其余拒收 = 2，未预期 = 3。
// 依据：《1A验收标准》v1 + v1.1 修正 + v1.2 增补（R01–R44）。几处比标准字面更严的地方都写在 README「从严处」里。
import fs from 'node:fs';
import path from 'node:path';
import { sha256File, writeJson, nowStamp } from '../validate.mjs';
import { DATA_SCHEMA } from '../contract.mjs';
import { CouncilError } from '../error.mjs';
import { validateProjectObject, pathWithin, RE, PRIVACY_VALUES, TASK_STATUSES, OUTCOME_STATUSES } from './schema.mjs';
import { appendLog, parseLines, verifyLogChain } from './logchain.mjs';
import { verifyProject, verifyCouncilRef, TOOL_VERSION_SELF } from './verify.mjs';
import { buildCert, verifyCert } from './cert.mjs';
import { retally } from './retally.mjs';
import {
  deriveFromLog, evProjectCreate, evDecisionLink, evTaskAdd, evTaskStatus, evMilestoneAdd, evMilestonePropose, evMilestoneSignoff, ID_RE, oneText, oneLine,
} from './events.mjs';
import { ADOPT_KINDS, evAdopt, evCertRevoke } from './events.mjs';
import {
  KINDS, LOG_HEADER, fail, usage, actorOf, personOf, checkId, loadProject, withProjectLock, writeTextAtomic,
  appendEvent, writeObject, nextId, requireObject, syncStatus, isText, undoWrite,
} from './store.mjs';
import { IMPLEMENTERS } from '../mailbox.mjs';
import { belongsToTask, ordinaryNumber, registerFile } from './delivery.mjs';
import { loadRegistry, nextId as nextSignoffId, withRegistryLock } from '../signoff.mjs';

const p2 = (n) => String(n).padStart(2, '0');
const posix = (p) => String(p ?? '').split(path.sep).join('/');
// 带时区的本机时间，精确到秒：证书的 created_at 与文件名共用（文件名里把冒号换成连字符，Windows 不许冒号）
function isoNow(date = new Date()) {
  const off = -date.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}T${p2(date.getHours())}:${p2(date.getMinutes())}:${p2(date.getSeconds())}${sign}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}
const readJsonOr = (file, code, message) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return fail(code, `${message}（${path.basename(file)}：${String(e.message).slice(0, 80)}）`); }
};

// 实现方名单：与信箱回执同一份（mailbox.mjs）。可用 COUNCIL_IMPLEMENTERS=<名字;名字> 追加。比对不分大小写（只差大小写的名字不算另一个人）。
export function isImplementer(name) {
  const n = String(name ?? '').trim().toLowerCase();
  const extra = String(process.env.COUNCIL_IMPLEMENTERS ?? '').split(/[;；]/).map((s) => s.trim()).filter(Boolean);
  return IMPLEMENTERS.some((x) => x.toLowerCase() === n) || extra.some((x) => x.toLowerCase() === n);
}

// 决策人（R47）：唯一可以自签的角色——自签必须带 self_sign_reason 留痕。项目层只在这里写这个名字，测试从这里 import。
export const DECISION_MAKER = '裁定员';

// ---------- new ----------
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;   // 这些名字在 Windows 上建不出目录，别等人踩

export function createProject({ parent, id, title, goal, privacy, actor }) {
  if (typeof id !== 'string' || !RE.projectId.test(id) || WINDOWS_RESERVED.test(id)) {
    if (id === undefined) usage('用法：project new <项目id> --root <父目录> --goal "<一句话目标>" --privacy <官方|中转|本机> [--title <标题>] [--by <人>]');
    fail('E_PROJECT_ID', `项目 id ${JSON.stringify(id)} 不合法：要匹配 ^[a-z0-9][a-z0-9-]{2,62}$，且不能是系统保留名（con / prn / aux / nul / com1…）`, { id });
  }
  const g = String(goal ?? '').trim();
  if (!isText(g, 1, 400)) usage('--goal 必填（1–400 字）：一句话说清这个项目要做成什么。例：--goal "把单场会商扩成项目全生命周期"');
  const t = String(title ?? id).trim();
  if (!isText(t, 1, 120)) usage(`--title 要是 1–120 字（不给就用 id）：${JSON.stringify(title)}`);
  if (privacy === undefined) usage(`--privacy 必填：${PRIVACY_VALUES.join(' / ')}（拿不准就按更严的那档）`);
  if (!PRIVACY_VALUES.includes(privacy)) fail('E_SCHEMA_TYPE', `--privacy 只能是 ${PRIVACY_VALUES.join(' / ')}，收到 ${JSON.stringify(privacy)}`, { privacy });
  const parentAbs = path.resolve(parent ?? '.');
  let pst = null;
  try { pst = fs.statSync(parentAbs); } catch { /* 下面统一报 */ }
  if (!pst?.isDirectory()) usage(`--root 要指向一个已存在的目录（项目建在它下面）：${parentAbs}`);
  const dir = path.join(parentAbs, id);
  if (fs.existsSync(dir)) fail('E_EXISTS', `项目目录已存在：${dir}（一个 id 一个目录，不覆盖）`, { dir });
  const project = { id, title: t, goal: g, privacy, status: 'planning', created: nowStamp(), layer_schema: 1 };
  const { failures } = validateProjectObject('project', project, 'project.json');
  if (failures.length) throw new Error(`内部错误：new 生成的 project.json 没过 schema：${JSON.stringify(failures)}`);
  try { fs.mkdirSync(dir); }   // 非递归：已存在会抛 EEXIST（并发时上面查过，这里再拦一道）
  catch (e) { fail('E_EXISTS', `项目目录建不出来（已存在或没权限）：${dir}（${e.code ?? e.message}）`, { dir }); }
  let event = null;
  try {
    for (const d of ['decisions', 'tasks', 'milestones', 'deliverables', 'certificates']) fs.mkdirSync(path.join(dir, d));
    writeJson(path.join(dir, 'project.json'), project);
    const genesis = appendLog(LOG_HEADER, { at: project.created, kind: 'project', actor, summary: evProjectCreate(id) });
    writeTextAtomic(path.join(dir, 'project-log.md'), genesis.text);
    event = genesis.sha;
  } catch (e) {
    // 建到一半失败：只清掉我们刚建的这个目录（mkdir 成功才进得来），不留半成品
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 清不掉就留着，照实报原错 */ }
    throw e;
  }
  return { dir, project, event };
}

// ---------- link ----------
const SIX = {
  packet_sha256: 'packet.md', conclusion_sha256: 'conclusion.json', tally_sha256: 'tally.json',
  evidence_snapshot_sha256: 'evidence-snapshot/index.json', host_sha256: 'host.json', roster_sha256: 'roster.json',
};
const SIX_KEYS = Object.keys(SIX);

// outcome 抄结论（conclusion.json），不重解释。一条决策只对应一个结论：
//   指了 --candidate → 那个候选的结果；没指 → 唯一通过的候选；没人通过 → 全场同一种结果才算数；否则要人指明，不替人挑。
function outcomeOf(councilAbs, candidate) {
  const c = readJsonOr(path.join(councilAbs, 'conclusion.json'), 'E_HASH_MISMATCH', '场次 conclusion.json 不是合法 JSON');
  const sets = Object.fromEntries(OUTCOME_STATUSES.map((s) => [s, Array.isArray(c?.[s]) ? c[s].map(String) : null]));
  if (OUTCOME_STATUSES.some((s) => sets[s] === null)) fail('E_HASH_MISMATCH', '场次 conclusion.json 缺 passed / failed / unresolved / abstained 结论栏', {});
  if (candidate !== undefined) {
    for (const s of OUTCOME_STATUSES) {
      if (sets[s].includes(candidate)) return s === 'passed' ? { status: 'passed', winner: candidate } : { status: s };
    }
    fail('E_UNKNOWN_CANDIDATE', `--candidate ${candidate}：这场结论里没有这个候选`, { have: OUTCOME_STATUSES.flatMap((s) => sets[s]) });
  }
  if (sets.passed.length === 1) return { status: 'passed', winner: sets.passed[0] };
  const all = OUTCOME_STATUSES.flatMap((s) => sets[s]);
  if (!all.length) usage('这场结论里一个候选都没有（还没计票？先 council tally），没法挂成决策');
  if (sets.passed.length > 1) usage(`这场有 ${sets.passed.length} 个候选通过（${sets.passed.join(' ')}）：一条决策只对应一个结论，请用 --candidate <K##> 指明这条决策是哪个`);
  const kinds = OUTCOME_STATUSES.filter((s) => sets[s].length);
  if (kinds.length > 1) usage(`这场结论是混合的（${kinds.map((s) => `${s} ${sets[s].join(' ')}`).join('；')}），没有唯一结论：请用 --candidate <K##> 指明`);
  return { status: kinds[0] };
}

function buildDecision(councilAbs, { id, councilPath, specVersion, toolVersion, candidate }) {
  const hashes = {};
  for (const [k, rel] of Object.entries(SIX)) {
    const abs = path.join(councilAbs, rel);
    let st = null;
    try { st = fs.lstatSync(abs); } catch { /* 缺失 */ }
    if (!st || st.isSymbolicLink() || !st.isFile()) fail('E_RAW_MISSING', `场次缺 ${rel}：材料不全的场次不能当决策节点引用（先跑完 seat → tally）`, { file: rel });
    hashes[k] = sha256File(abs);
  }
  const host = readJsonOr(path.join(councilAbs, 'host.json'), 'E_HASH_MISMATCH', '场次 host.json 不是合法 JSON');
  if (Number.isInteger(host?.schema) && host.schema > DATA_SCHEMA) fail('E_SCHEMA_NEWER', `这场是更新版本的工具写的（数据格式 v${host.schema}，当前工具只认到 v${DATA_SCHEMA}）：先升级工具`, { council_schema: host.schema });
  const dec = {
    id, council_path: councilPath, ...hashes,
    tool_version: toolVersion, spec_version: String(specVersion),
    outcome: outcomeOf(councilAbs, candidate),
    superseded_by: null,
    created: nowStamp(),
  };
  const { failures } = validateProjectObject('decision', dec, `decisions/${id}.json`);
  if (failures.length) throw new Error(`内部错误：link 生成的决策没过 schema：${JSON.stringify(failures)}`);
  return dec;
}

export function linkDecision({ projectDir, id, councilPath, specVersion, toolVersion, candidate, supersedes, actor }) {
  checkId('decision', String(id));
  if (councilPath === undefined || councilPath === '') usage('用法：project link <D##> <场次目录> --root <项目目录> --spec-version <vX.Y> [--tool-version <X.Y.Z>] [--candidate <K##>] [--supersedes <D##>] [--by <人>]');
  if (specVersion === undefined) usage('link 必须带 --spec-version <vX.Y>：这场会商是按哪一版规格跑的（重推口径靠它，1.x 的场次文件里没记，工具推不出来）。例：--spec-version v1.14');
  if (!RE.specVersion.test(String(specVersion))) fail('E_SCHEMA_TYPE', `--spec-version 要形如 v1.14，收到 ${JSON.stringify(specVersion)}`, { specVersion });
  const tv = toolVersion === undefined ? TOOL_VERSION_SELF : String(toolVersion);
  if (!RE.toolSemver.test(tv)) fail('E_SCHEMA_TYPE', `--tool-version 要形如 X.Y.Z（这场会商是哪个版本的工具跑的；不传 = 当前版本 ${TOOL_VERSION_SELF}），收到 ${JSON.stringify(toolVersion)}`, { toolVersion });
  if (supersedes !== undefined) checkId('decision', String(supersedes));
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    if (store.objects.decision[id] || fs.existsSync(path.join(rootAbs, 'decisions', `${id}.json`))) fail('E_EXISTS', `决策 ${id} 已经存在：一条决策一场会商；要推翻旧的，用 --supersedes ${id} 挂一条新的`, { id });
    if (id === supersedes) fail('E_SUPERSEDE_CYCLE', `--supersedes 不能指向自己（${id}）：推翻关系必须单向`, { id });
    let old = null;
    if (supersedes !== undefined) {
      old = store.objects.decision[supersedes];
      if (!old || old.id !== supersedes) fail('E_SUPERSEDE_GONE', `--supersedes ${supersedes}：项目 ${store.project.id} 没有这条决策`, { supersedes });
      if (old.superseded_by) fail('E_SUPERSEDE_DUP', `${supersedes} 已经被 ${old.superseded_by} 取代：一条旧决策只能被一条新决策取代（R10）`, { supersedes, by: old.superseded_by });
    }
    // 场次目录按当前工作目录解析（相对路径与 shell 同口径）；写进决策时转成「相对项目根」的 posix 相对路径（R04）
    const given = path.resolve(String(councilPath));
    let st = null;
    try { st = fs.lstatSync(given); } catch { /* 下面报 */ }
    if (!st) fail('E_NO_COUNCIL', `不是场次目录：${councilPath}（不存在）`, { councilPath });
    if (st.isSymbolicLink() || !st.isDirectory()) fail('E_NO_COUNCIL', `不是场次目录：${councilPath}（是${st.isSymbolicLink() ? '符号链接' : '文件'}，要真实目录）`, { councilPath });
    const rel = path.relative(rootAbs, given).split(path.sep).join('/');
    const w = pathWithin(rootAbs, rel);
    if (!w.ok) fail('E_PATH_OUTSIDE_ROOT', `场次目录不在允许根内（${w.reason}）。声明更远的根用环境变量 COUNCIL_PROJECT_ROOTS=<目录>`, { council_path: rel });
    const dec = buildDecision(w.abs, { id, councilPath: rel, specVersion, toolVersion: tv, candidate });
    // 活体检查与 verify 同一套（候选 ↔ host、票与原文在位、快照三层、同版本就重推）：挂不上的场次 = verify 会红的场次
    const failures = [];
    const ref = verifyCouncilRef(w.abs, dec, failures);
    if (failures.length) fail(failures[0].code, `这场会商过不了活体检查，不能挂成决策节点：${failures.map((f) => `[${f.code}] ${f.path}（${f.actual}）`).join('；')}`, { count: failures.length });
    // 版本不同不重推、不拉红（与 R40 同口径）；超时也不拉红（R46）；但真去推一遍，对不上就明说，不许静默
    let retallyNote = 'ok';
    if (ref.skipped) {
      const rt = retally(w.abs);
      if (rt.retally !== 'ok') retallyNote = `unsupported(version)：登记版本 ${tv} 与本工具不同，不计失败；按本工具算法重推的结果是「${rt.retally}」——${rt.retally === 'mismatch' ? '票或票表可能被改过，建议核对' : '重推没跑完'}`;
    }
    if (ref.timeout) retallyNote = 'timeout';   // 复核 M2-5/M2-8（两票一致）：同版本重推超时不得说成「一致」——挂接放行，但要说清没算完
    const statusBefore = store.project.status;
    const logBefore = store.logText;
    appendEvent(store, 'decision', evDecisionLink(dec, supersedes), actor);
    writeObject(store, 'decision', dec);
    if (old) writeObject(store, 'decision', { ...old, superseded_by: id });
    // 写后复核：六件套在「算哈希」与「落盘」之间被改过，就不认这次挂接（退回日志与文件）
    const again = buildDecision(w.abs, { id, councilPath: rel, specVersion, toolVersion: tv, candidate });
    if (SIX_KEYS.some((k) => again[k] !== dec[k])) {
      const left = undoWrite(store, { logText: logBefore, objectFiles: [path.join(rootAbs, 'decisions', `${id}.json`)] });
      if (old) writeObject(store, 'decision', old);
      fail('E_HASH_MISMATCH', `场次文件在挂接过程中变了：这次没有挂上${left.length ? `（没能完全退回：${left.join('、')}，请人工核对）` : ''}。等场次稳定后重试`, {});
    }
    const status = syncStatus(store);
    return { decision: dec, supersedes: supersedes ?? null, council: given, statusBefore, status, retally: retallyNote, retallySkipped: Boolean(ref.skipped), retallyTimeout: Boolean(ref.timeout) };
  });
}

// ---------- task ----------
function parseIdList(raw, kind, what) {
  if (raw === undefined) return [];
  const out = [];
  for (const x of String(raw).split(/[,，;；]/)) {
    const id = x.trim();
    if (!id) continue;
    if (!ID_RE[kind].test(id)) fail('E_FILENAME_BAD', `${what} 里有不合法的编号 ${JSON.stringify(id)}`, { expected: `形如 ${KINDS[kind].example}` });
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function addTask({ projectDir, title, under, acceptance, owner, dependsOn, actor }) {
  if (under === undefined) usage('task add 必须带 --under <D##>：任务必须挂在一条真实决策下（R13 禁止孤儿任务）。例：project task add "标题" --under D01 --acceptance "…"');
  checkId('decision', String(under));
  const t = oneText(title);
  if (!isText(t, 1, 200)) usage('task add 要给任务标题（1–200 字，放在 add 后面）：project task add "<标题>" --under D01 --acceptance "…"');
  if (acceptance === undefined) usage('task add 必须带 --acceptance：可执行的验收命令（node council.mjs …）或内容哈希（sha256:<64hex>）——不收「做好了」（R15）');
  const o = String(owner ?? actor).trim();
  if (!isText(o, 1, 40)) usage(`--owner 要是 1–40 字（不给就记建任务的人）：${JSON.stringify(owner)}`);
  const deps = parseIdList(dependsOn, 'task', '--depends-on');
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    const dec = store.objects.decision[under];
    if (!dec || dec.id !== under) fail('E_ORPHAN_TASK', `--under ${under}：项目 ${store.project.id} 没有这条决策（R13 禁止孤儿任务）`, { under });
    for (const d of deps) if (!store.objects.task[d]) fail('E_DEPENDENCY_MISSING', `--depends-on ${d}：这个任务还不存在（依赖只能指向已建的任务）`, { missing: d });
    const task = {
      id: nextId(store, 'task'), title: t, parent_decision: under, status: 'todo',
      acceptance: String(acceptance).trim(), owner: o,
      ...(deps.length ? { depends_on: deps } : {}),
    };
    // 格式交给 schema 判（R15 只有一种口径）；把失败翻成带下一步的拒收
    const { failures } = validateProjectObject('task', task, `tasks/${task.id}.json`);
    if (failures.some((f) => f.code === 'E_ACCEPTANCE_FORMAT')) fail('E_ACCEPTANCE_FORMAT', `--acceptance 不合格（R15：验收必须可执行或可核）：收到 ${JSON.stringify(acceptance)}`, { acceptance });
    if (failures.length) throw new Error(`内部错误：task add 生成的任务没过 schema：${JSON.stringify(failures)}`);
    appendEvent(store, 'task', evTaskAdd(task), actor);
    writeObject(store, 'task', task);
    syncStatus(store);
    return { task };
  });
}

export function setTaskStatus({ projectDir, id, to, actor }) {
  checkId('task', String(id));
  if (!TASK_STATUSES.includes(to)) usage(`任务状态只能是 ${TASK_STATUSES.join(' / ')}：project task status ${id ?? '<T##>'} done`);
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    const cur = requireObject(store, 'task', id);
    if (cur.status === to) return { task: cur, changed: false, from: cur.status };   // 已是目标状态：不记事件（没发生改动）
    const task = { ...cur, status: to };
    appendEvent(store, 'task', evTaskStatus(id, to, cur.status), actor);
    writeObject(store, 'task', task);
    return { task, changed: true, from: cur.status };
  });
}

// ---------- milestone ----------
export function addMilestone({ projectDir, id, title, decision, tasks, acceptance, actor }) {
  checkId('milestone', String(id));
  if (decision === undefined) usage('milestone add 必须带 --decision <D##>：这个里程碑完成的是哪条决策');
  checkId('decision', String(decision));
  const list = parseIdList(tasks, 'task', '--tasks');
  if (!list.length) usage('milestone add 必须带 --tasks <T01,T02,…>（至少一个任务）');
  const a = String(acceptance ?? '').trim();
  if (!isText(a, 1, 400)) usage('milestone add 必须带 --acceptance "<怎样算完成>"（1–400 字）');
  const t = String(title ?? `里程碑 ${id}`).trim();
  if (!isText(t, 1, 200)) usage(`--title 要是 1–200 字：${JSON.stringify(title)}`);
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    if (store.objects.milestone[id] || fs.existsSync(path.join(rootAbs, 'milestones', `${id}.json`))) fail('E_EXISTS', `里程碑 ${id} 已经存在`, { id });
    if (!store.objects.decision[decision]) fail('E_DECISION_MISSING', `--decision ${decision}：项目 ${store.project.id} 没有这条决策`, { decision });
    for (const tid of list) {
      const task = requireObject(store, 'task', tid);
      if (task.parent_decision !== decision) fail('E_MILESTONE_MIX', `任务 ${tid} 挂在 ${task.parent_decision} 下，不是 ${decision}：一个里程碑只挂一条决策下的任务（R17）`, { task: tid });
    }
    const ms = { id, title: t, decision, tasks: list, acceptance: a };
    appendEvent(store, 'milestone', evMilestoneAdd(ms), actor);
    writeObject(store, 'milestone', ms);
    return { milestone: ms };
  });
}

// ---------- deliver ----------
export function addDeliverable({ projectDir, id, file, task, version, actor }) {
  if (id !== undefined) checkId('deliverable', String(id));
  if (task === undefined) usage('deliver 必须带 --task <T##>：这个交付物是哪个任务产出的');
  checkId('task', String(task));
  if (version === undefined) usage('deliver 必须带 --dl-version <X.Y.Z>：签收绑「版本 + 内容哈希」两样（R19）');
  if (!RE.semver.test(String(version))) fail('E_SCHEMA_TYPE', `--dl-version 要形如 X.Y.Z，收到 ${JSON.stringify(version)}`, { version });
  if (file === undefined) usage('用法：project deliver [<DL##>] <文件> --task <T##> --dl-version <X.Y.Z> [--root <项目目录>] [--by <人>]');
  const abs = path.resolve(String(file));
  let st = null;
  try { st = fs.lstatSync(abs); } catch { /* 下面报 */ }
  if (!st) fail('E_DELIVERABLE_MISSING', `交付物文件不存在：${file}`, { file });
  if (st.isSymbolicLink()) fail('E_PATH_OUTSIDE_ROOT', `交付物必须是实体文件（不接受符号链接）：${file}`, { file });
  if (!st.isFile()) fail('E_DELIVERABLE_MISSING', `交付物必须是一个文件（目录请先打包成单文件再登记）：${file}`, { file });
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    requireObject(store, 'task', task);
    const rel = path.relative(rootAbs, abs).split(path.sep).join('/');
    // 交付物放在项目目录里面 = 往七类入口之外塞东西（R02），登记时就说清，别等 verify 才红
    if (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('../')) fail('E_ENTRY_UNKNOWN', `交付物不能放在项目目录里面（项目目录只许七类入口，R02）：${rel}。放到项目目录之外、允许根之内的位置再登记`, { path: rel });
    const w = pathWithin(rootAbs, rel);
    if (!w.ok) fail('E_PATH_OUTSIDE_ROOT', `交付物不在允许根内（${w.reason}）。声明更远的根用环境变量 COUNCIL_PROJECT_ROOTS=<目录>`, { path: rel });
    if (belongsToTask(abs)) fail('E_NEED_FINAL_APPROVAL', '任务产物只能按已验收的原候选移交，不能直接用 project deliver 登记');
    if (st.nlink !== 1) fail('E_PATH_OUTSIDE_ROOT', '交付物有多个硬链接，请先核对文件归属');
    const newId = ordinaryNumber(store, id);
    if (store.objects.deliverable[newId] || fs.existsSync(path.join(rootAbs, 'deliverables', `${newId}.json`))) fail('E_EXISTS', `交付物 ${newId} 已经存在：同一份文件的新版本要登记成新的编号`, { id: newId });
    const dl = { id: newId, path: rel, content_sha256: sha256File(abs), version: String(version), task };
    return registerFile(store, dl, abs, st, actor);
  });
}

// ---------- 签收（走现有签收簿）----------
// 登记簿默认放项目目录的上一层（与 1.x 的 .council/signoffs.json 同形）；共享用的登记簿用 --registry 指过去。
import { registryFileFor, milestoneEntries, isRevoker } from './readonly.mjs';   // M3：只读件迁 readonly.mjs
function readRegistry(file) {
  try { return loadRegistry(file); }
  catch (e) { return fail('E_SIGNOFF', `签收簿读不出来：${file}（${String(e.message).slice(0, 100)}）`); }
}

// 「签收要绑的东西」在当前状态下的值：决策文件、里程碑任务产出的每个交付物（编号/路径/版本/内容哈希）、日志头与条数
function boundOf(store, ms) {
  const deliverables = Object.values(store.objects.deliverable)
    .filter((d) => ms.tasks.includes(d.task))
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
    .map((d) => ({ id: d.id, path: d.path, version: d.version, content_sha256: d.content_sha256 }));
  return {
    decision: ms.decision,
    decision_file_sha256: sha256File(path.join(store.rootAbs, 'decisions', `${ms.decision}.json`)),
    deliverables,
    log_head_sha256: store.logState.head_sha256,
    log_length: store.logState.length,
  };
}
// 两份绑定值差在哪（人读的几条）；空数组 = 完全一致
function diffBound(a, b) {
  const out = [];
  if (a.decision !== b.decision) out.push(`决策 ${a.decision} → ${b.decision}`);
  if (a.decision_file_sha256 !== b.decision_file_sha256) out.push(`决策文件 ${a.decision} 的内容变了`);
  // 逐字段全量比对（id / 版本 / 路径 / 完整内容哈希），不截断；重复条目也算不一致
  const key = (d) => `${d?.id}|${d?.version}|${d?.path}|${d?.content_sha256}`;
  const label = (d) => `${d?.id}（${d?.version}，${d?.path}，sha ${String(d?.content_sha256).slice(0, 12)}…）`;
  const A = a.deliverables ?? [], B = b.deliverables ?? [];
  if (new Set(A.map(key)).size !== A.length || new Set(B.map(key)).size !== B.length) out.push('交付物清单里有重复条目');
  for (const d of A) if (!B.some((x) => key(x) === key(d))) out.push(`交付物 ${label(d)} 的登记或内容变了`);
  for (const d of B) if (!A.some((x) => key(x) === key(d))) out.push(`多了交付物 ${label(d)}`);
  if (a.log_head_sha256 !== b.log_head_sha256 || a.log_length !== b.log_length) out.push(`日志从 ${a.log_length} 条变成 ${b.log_length} 条（这之后又记了事件）`);
  return out;
}

// 签收的前置条件（发起和签收两边都查）：任务全 done/dropped、至少一个交付物且内容没漂、决策没被取代、全量校验绿
function checkMilestoneReady(store, ms, code) {
  const why = [];
  const dec = store.objects.decision[ms.decision];
  if (!dec) why.push(`决策 ${ms.decision} 不存在`);
  else if (dec.superseded_by) why.push(`决策 ${dec.id} 已被 ${dec.superseded_by} 取代（被取代的决策不能签收、不能签发证书）`);
  for (const tid of ms.tasks ?? []) {
    const task = store.objects.task[tid];
    if (!task) why.push(`任务 ${tid} 不存在`);
    else if (task.status !== 'done' && task.status !== 'dropped') why.push(`任务 ${tid} 还是 ${task.status}（要 done；不做的置 dropped）`);
  }
  const dls = Object.values(store.objects.deliverable).filter((d) => (ms.tasks ?? []).includes(d.task));
  if (!dls.length) why.push('里程碑的任务下还没有登记任何交付物（project deliver）');
  for (const d of dls) {
    const w = pathWithin(store.rootAbs, d.path);
    if (!w.ok || !fs.existsSync(w.abs)) why.push(`交付物 ${d.id} 的文件不在了：${d.path}`);
    else if (sha256File(w.abs) !== d.content_sha256) why.push(`交付物 ${d.id} 的内容与登记不符（改稿必须重新登记，R18/R27）：${d.path}`);
  }
  if (why.length) fail(code, `里程碑 ${ms.id} 还不能签收：\n  - ${why.join('\n  - ')}`, { reasons: why });
  // R50：已撤销的证书从「签收前置全绿」里豁免——撤销是证书状态、不是过程失败；
  // 不豁免会锁死「撤销 → 重新 propose → signoff → certify」的流程（verify 本身仍红、verify-cert 单张仍红）。
  const v = verifyProject(store.rootAbs);
  const blocking = (v.failures ?? []).filter((f) => f.code !== 'E_CERT_REVOKED');
  if (!v.ok && blocking.length) fail(code, `项目全量校验没过（${blocking.length} 条）：先跑 \`project verify --root <项目目录>\` 修到全绿`, { failures: blocking.slice(0, 8) });
}

const optNote = (note) => (isText(String(note ?? ''), 1, 400) ? { note: String(note).trim() } : {});

export function proposeMilestone({ projectDir, milestone, registry, note, by, actor }) {
  checkId('milestone', String(milestone ?? ''));
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    const ms = requireObject(store, 'milestone', milestone);
    checkMilestoneReady(store, ms, 'E_MILESTONE_NOT_READY');
    const regFile = registryFileFor(rootAbs, registry);
    return withRegistryLock(regFile, () => {
      const reg = readRegistry(regFile);
      const pendings = milestoneEntries(reg.entries, store.project.id, milestone, rootAbs, parseLines(store.logText).entries).filter(e => e.status === 'pending');
      // 发起之后项目没变的那条：不重复造，提示直接签它
      const fresh = pendings.find((e) => e.bound && diffBound(e.bound, boundOf(store, ms)).length === 0);
      if (fresh) fail('E_SIGNOFF', `里程碑 ${milestone} 已有一条待签的发起（${fresh.id}，${fresh.proposed_by} ${fresh.proposed_at}），项目自那以后没变：直接让签收人签它（project milestone signoff ${milestone} --by <签收人>）`, { id: fresh.id });
      // 其余待签的都过期了（项目变过）：标 stale，别让签收人误签一条旧账
      for (const e of pendings) { e.status = 'stale'; e.stale_at = nowStamp(); e.stale_reason = '发起之后项目有变动，已重新发起'; }
      const entryId = nextSignoffId(reg);
      const ev = appendEvent(store, 'milestone', evMilestonePropose(milestone, entryId), actor);
      const bound = boundOf(store, ms);   // 含「发起」事件在内的日志头
      const versions = bound.deliverables.map((d) => d.version).join('+');
      const msAbs = path.join(rootAbs, 'milestones', `${milestone}.json`);
      const entry = {
        id: entryId, kind: 'milestone-signoff', status: 'pending',
        project: store.project.id, project_dir: rootAbs, milestone,
        doc: posix(path.relative(path.dirname(regFile), msAbs)),
        version_from: versions, version_to: versions,
        summary: `里程碑 ${milestone} 签收：${ms.title}`,
        sha256_at_propose: bound.decision_file_sha256,
        proposed_at: nowStamp(), proposed_by: by ?? actor,
        bound, event_sha256: ev.sha,
        ...optNote(note),
      };
      reg.entries.push(entry);
      writeJson(regFile, reg);
      return { entry, registry: regFile };
    });
  });
}

export function signoffMilestone({ projectDir, milestone, registry, by, note, witness, selfSignReason }) {
  checkId('milestone', String(milestone ?? ''));
  const signer = personOf(by, 'signoff 必须带 --by <签收人>');
  const wit = String(witness ?? '').trim() ? personOf(witness, '--witness') : null;
  const reason = selfSignReason === undefined ? null : oneLine(selfSignReason);
  // 复核 M2C-11：原因的规范化必须与日志行用同一个函数（oneLine 连 U+0085/U+2028 一起压掉），
  // 否则登记簿/证书存原值、日志行被规范化，certify 的逐字比对会把合法自签拒掉。长度封顶防超大日志行。
  // R47：自签是决策人的唯一例外，且必须留痕。次序（复核 M2-2/M2-6 两票一致 + M2C-5 复核确认）：
  //   ① 非决策人带 --self-sign-reason → E_SIGNOFF（连空原因/超长原因一起按身份拒，不给 exit 1 的岔路）；
  //   ② 实现方名单无条件优先于自签例外（「决策人」同时被列进实现方名单时，实现方拒签赢）；
  //   ③ 决策人自签必须带非空且不超长的原因（否则用法错）。
  const selfSign = signer === DECISION_MAKER;
  if (!selfSign && selfSignReason !== undefined) fail('E_SIGNOFF', `--self-sign-reason 只有决策人（${DECISION_MAKER}）能用：${signer} 不是决策人`, { by: signer });
  if (isImplementer(signer)) fail('E_SIGNOFF', `「${signer}」是实现方，不能签收自己负责的里程碑——没有「手填已完成」的开关。请标准侧或决策人来签：project milestone signoff ${milestone} --by <签收人>`, { by: signer });
  if (selfSign && !reason) usage(`决策人（${DECISION_MAKER}）自签必须带非空 --self-sign-reason "<为什么自己签>"：自签要留痕（R47），不许悄悄自己拍`);
  if (selfSign && reason.length > 200) usage('--self-sign-reason 要是 200 字以内的一句话（超长会撑坏日志条目）');
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    const ms = requireObject(store, 'milestone', milestone);
    checkMilestoneReady(store, ms, 'E_MILESTONE_NOT_READY');
    const regFile = registryFileFor(rootAbs, registry);
    return withRegistryLock(regFile, () => {
      const reg = readRegistry(regFile);
      const mine = milestoneEntries(reg.entries, store.project.id, milestone, rootAbs, parseLines(store.logText).entries);
      const pending = mine.filter((e) => e.status === 'pending');
      if (!pending.length) {
        const signed = mine.filter((e) => e.status === 'accepted').at(-1);
        fail('E_SIGNOFF_MISSING', signed
          ? `里程碑 ${milestone} 没有待签的发起（最近一次已签：${signed.id} ${signed.decided_by} ${signed.decided_at}）。签过之后项目又有变动的，先重新发起：project milestone propose ${milestone}`
          : `里程碑 ${milestone} 还没发起签收：先 project milestone propose ${milestone} --registry <签收簿>`, { registry: regFile });
      }
      const e = pending[pending.length - 1];
      // 职责分离不靠名单也成立：发起人和签收人不能是同一个（自己发起自己签 = 手填已完成）；决策人自签是唯一例外（R47，已留痕）
      if (signer === e.proposed_by && !selfSign) fail('E_SIGNOFF', `发起签收的人（${e.proposed_by}）和签收人（${signer}）是同一个：自己发起自己签等于「手填已完成」。由另一位来签（标准侧或决策人）`, { entry: e.id });
      const now = boundOf(store, ms);
      const diff = diffBound(e.bound ?? {}, now);
      if (diff.length) fail('E_SIGNOFF_STALE', `这条发起（${e.id}）之后项目变过。签收必须绑签收人看过的那一版，不能签：\n  - ${diff.join('\n  - ')}\n重新发起再签：project milestone propose ${milestone}`, { entry: e.id });
      const ev = appendEvent(store, 'milestone', evMilestoneSignoff(milestone, { by: signer, entry: e.id, witness: wit ?? undefined, selfSigned: selfSign, reason: reason ?? undefined }), signer);
      Object.assign(e, {
        // R49（v1.4）：签收时刻以日志事件为准——登记簿的 decided_at 是事件的派生（同一时刻采一次），不是独立证据
        status: 'accepted', decided_at: ev.at, decided_by: signer,
        ...(wit ? { witness: wit } : {}),
        ...(selfSign ? { self_signed: true, self_sign_reason: reason } : {}),
        signoff_event_sha256: ev.sha,   // 签收事件自己的 sha：出证时要回到项目日志里找到它（登记簿只是记录，凭据在哈希链上）
        accepted_log_head_sha256: ev.head_sha256, accepted_log_length: ev.length,
        ...optNote(note),
      });
      writeJson(regFile, reg);
      return { entry: e, registry: regFile };
    });
  });
}

// ---------- certify ----------
// 与 pipeline.mjs 的 sameModelSeats 同口径：只比模型名本体（前缀是供应商/线路，不参与比较）
const modelBase = (m) => String(m ?? '').split('/').pop().trim().toLowerCase();

// audit 是证书必填项（「审核记录摘要，原样抄，不重写」）。没有独立审核的决策不配出完成证书——与 1.x 出终稿的门禁同口径。
function reviewAuditOf(rootAbs, dec) {
  const w = pathWithin(rootAbs, dec.council_path);
  if (!w.ok) fail('E_DECISION_MISSING', `决策 ${dec.id} 的场次目录不在允许根内（${w.reason}）`, {});
  const metaFile = path.join(w.abs, 'review.json');
  const recDir = path.join(w.abs, 'reviews');
  if (!fs.existsSync(metaFile) || !fs.existsSync(recDir)) fail('E_NOT_REVIEWED', `决策 ${dec.id} 的会商场次没有独立审核记录：完成证书的 audit 是必填项，不许空着出证。先 \`council review --dir <场次> --model <与作答席不同的模型>\``);
  const review = readJsonOr(metaFile, 'E_CERT_BAD', '场次 review.json 不是合法 JSON');
  const records = fs.readdirSync(recDir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => readJsonOr(path.join(recDir, f), 'E_CERT_BAD', `场次 reviews/${f} 不是合法 JSON`));
  const roster = readJsonOr(path.join(w.abs, 'roster.json'), 'E_HASH_MISMATCH', '场次 roster.json 不是合法 JSON');
  // 审核记录与席位表都得是齐全的：模型名为空的「审核」说明不了它独立于谁；读不到作答席模型就没法判独立（审查 C-6）
  const seatModels = Object.values(roster?.seats ?? {}).map((s) => s?.provider_model).filter((m) => typeof m === 'string' && m.trim());
  if (!seatModels.length) fail('E_REVIEW_FAIL', `决策 ${dec.id} 的场次 roster 里读不到作答席模型：没法判断审核是否独立，不出证`);
  const usable = records.filter((r) => r && typeof r.model === 'string' && r.model.trim());
  const bound = usable.filter((r) => r.conclusion_sha256 === dec.conclusion_sha256 && r.tally_sha256 === dec.tally_sha256);
  if (!bound.length) fail('E_REVIEW_FAIL', `决策 ${dec.id} 的审核记录都对不上当前这份结论/票表（开审之后结论变过，或旧记录没带绑定哈希）：重新 \`council review\` 一次`);
  const independent = bound.filter((r) => !seatModels.some((m) => modelBase(m) === modelBase(r.model)));
  if (!independent.length) fail('E_REVIEW_SAME_MODEL', `决策 ${dec.id} 只有同模型复核（审核席与作答席是同一个模型）：同模型不能单独放行，换一个不同模型的审核席重审`);
  if (!independent.some((r) => r.verdict === 'pass')) fail('E_REVIEW_FAIL', `决策 ${dec.id} 的独立审核没有 pass（${independent.map((r) => `${r.reviewer}=${r.verdict}`).join('、')}）：先处置审核提的问题（issue --close …），再重审`);
  return { review, records };
}

export function issueCert({ projectDir, milestone, deliverableId, registry }) {
  if (milestone === undefined || deliverableId === undefined) usage('certify 必须指明签哪个里程碑的哪个交付物：project certify --milestone <M##> --deliverable <DL##> [--registry <签收簿>] [--root <项目目录>]');
  checkId('milestone', String(milestone));
  checkId('deliverable', String(deliverableId));
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    const ms = requireObject(store, 'milestone', milestone);
    const dl = requireObject(store, 'deliverable', deliverableId);
    const dec = store.objects.decision[ms.decision];
    if (!dec) fail('E_DECISION_MISSING', `里程碑 ${ms.id} 指向的决策 ${ms.decision} 不存在`, {});
    if (!(ms.tasks ?? []).includes(dl.task)) fail('E_CERT_BAD', `交付物 ${dl.id} 挂在任务 ${dl.task} 上，不在里程碑 ${ms.id} 的 tasks 里：证书只能签里程碑内任务产出的交付物`, {});
    if (dec.superseded_by) fail('E_CERT_BAD', `决策 ${dec.id} 已被 ${dec.superseded_by} 取代：不许按旧决策签发证书（R16-5）`, {});
    // 上一次出证若在「写 status」之后崩溃，会留下没有证书的 delivered：这里先按现状对齐，否则下面的全量校验会一直红、重跑也过不去
    syncStatus(store);
    // R50：已撤销的证书豁免——撤销是状态不是过程失败，不豁免则「撤销 → 重新出证」永久锁死（verify 本身仍红）
    const v = verifyProject(rootAbs);
    const blocking = (v.failures ?? []).filter((f) => f.code !== 'E_CERT_REVOKED');
    if (!v.ok && blocking.length) fail('E_CERT_BAD', `项目全量校验没过（${blocking.length} 条），不能出证书：先跑 \`project verify --root <项目目录>\` 修到全绿`, { failures: blocking.slice(0, 8) });
    // 没有针对当前这一版的「已签」记录就不出证（没有手填已完成的开关）
    const regFile = registryFileFor(rootAbs, registry);
    const reg = readRegistry(regFile);
    const mine = milestoneEntries(reg.entries, store.project.id, ms.id, rootAbs, parseLines(store.logText).entries);
    const signed = mine.filter((e) => e.status === 'accepted').at(-1);
    if (!signed) {
      const pend = mine.filter((e) => e.status === 'pending').at(-1);
      fail('E_SIGNOFF_MISSING', pend
        ? `里程碑 ${ms.id} 的签收（${pend.id}）还没签：等签收人跑 project milestone signoff ${ms.id} --by <签收人>`
        : `里程碑 ${ms.id} 没有签收记录：先 project milestone propose ${ms.id}，再由签收人 signoff`, { registry: regFile });
    }
    // 签收时点的绑定 = 发起时绑的决策/交付物 + **签收那一刻**的日志头（签收事件之后的那条链头）。
    // 不能拿发起时的日志头去比：签收事件本身就会让日志多一条。
    if (!signed.bound || !signed.accepted_log_head_sha256 || !Number.isInteger(signed.accepted_log_length)) {
      fail('E_SIGNOFF_STALE', `签收记录 ${signed.id} 不完整（缺签收时点的绑定）：重新发起、重签之后再 certify`, {});
    }
    const acceptedBound = { ...signed.bound, log_head_sha256: signed.accepted_log_head_sha256, log_length: signed.accepted_log_length };
    const now = boundOf(store, ms);
    const diff = diffBound(acceptedBound, now);
    if (diff.length) {
      fail('E_SIGNOFF_STALE', `签收（${signed.id}）之后项目变过，这张签收不覆盖现在的内容，不能出证：\n  - ${diff.join('\n  - ')}\n重新发起、重签之后再 certify`, {});
    }
    // 登记簿只是记录，凭据在日志：这条 accepted 必须对应项目日志里真实存在的那条签收事件（按事件 sha 找，摘要逐字对得上）。
    // 只改登记簿伪造的「已签」在这里露馅——日志里没有那条事件，就没有签收。
    {
      const ev = parseLines(store.logText).entries.find((x) => x.sha === signed.signoff_event_sha256);
      const want = evMilestoneSignoff(ms.id, { by: signed.decided_by, entry: signed.id, witness: signed.witness, selfSigned: signed.self_signed === true, reason: signed.self_sign_reason });
      if (!ev || ev.kind !== 'milestone' || ev.summary !== want) {
        fail('E_SIGNOFF_STALE', `签收记录 ${signed.id} 在项目日志里找不到对应的签收事件（登记簿与日志对不上：登记簿被手改过，或签收那一步没走完）。下一步：重新 \`project milestone propose ${ms.id}\`，让签收人重签`, {});
      }
    }
    const audit = reviewAuditOf(rootAbs, dec);
    // 证书的 manifest 含 project.json：先把 status 写成「证书落盘之后」的推导值，再组证书（否则证书一出生就对不上）
    const before = store.project;
    const rollback = () => { if (store.project !== before) { store.project = before; writeJson(path.join(rootAbs, 'project.json'), before); } };
    syncStatus(store, { extraCert: true });
    const createdAt = isoNow();
    let cert;
    try {
      cert = buildCert(rootAbs, {
        milestone: ms.id, deliverableId: dl.id,
        signer: {
          by: signed.decided_by, at: signed.decided_at,
          ...(signed.witness ? { witness: signed.witness } : {}),
          ...(signed.self_signed === true ? { selfSigned: true, selfSignReason: signed.self_sign_reason } : {}),
        },
        audit, toolVersion: TOOL_VERSION_SELF, specVersion: dec.spec_version, createdAt,
      });
    } catch (e) {
      rollback();
      if (e instanceof CouncilError) throw e;
      fail('E_CERT_BAD', `证书组装失败：${String(e.message).slice(0, 200)}`);
    }
    const { failures } = validateProjectObject('cert', cert, 'certificates/cert-….json');
    if (failures.length) { rollback(); throw new Error(`内部错误：certify 生成的证书没过 schema：${JSON.stringify(failures)}`); }
    const file = path.join(rootAbs, 'certificates', `cert-${createdAt.replace(/:/g, '-')}.json`);
    if (fs.existsSync(file)) { rollback(); fail('E_EXISTS', `同一秒内已经出过一张证书：${path.basename(file)}（等一秒再出）`, {}); }
    try { writeJson(file, cert); }
    catch (e) { rollback(); throw e; }
    // 不变量：出证成功 ⇒ 项目校验绿 + 证书本身过 verify-cert。两个都跑；哪个不过都撤回并如实报告（复核 M2C-4 建议）。
    // 复核本身抛异常也算不过；撤回撤不干净要照实说残留了什么（审查 C-9）。
    let after;
    let afterCert;
    try { after = verifyProject(rootAbs); }
    catch (e) { after = { ok: false, failures: [{ code: 'E_CERT_BAD', path: 'certificates', expected: '可校验', actual: String(e.message).slice(0, 120) }] }; }
    try { afterCert = verifyCert(cert, { root: rootAbs }); }
    catch (e) { afterCert = { ok: false, failures: [{ code: 'E_CERT_BAD', path: 'certificates', expected: '可校验', actual: String(e.message).slice(0, 120) }] }; }
    // R50：写后复核对「旧证已撤销」豁免——撤销是状态不是本次出证的失败；不豁免则撤销后重新出证会被自己的复核撤回（死循环）
    const afterBlocking = (after.failures ?? []).filter((f) => f.code !== 'E_CERT_REVOKED');
    if ((!after.ok && afterBlocking.length) || !afterCert.ok) {
      let gone = true;
      try { fs.rmSync(file, { force: true }); } catch { gone = false; }
      let restored = true;
      try { if (store.project !== before) { store.project = before; writeJson(path.join(rootAbs, 'project.json'), before); } } catch { restored = false; }
      const state = `${gone ? '证书已撤回' : '**证书没能撤掉，请人工删除**'}；${restored ? 'status 已还原' : '**status 没能还原，请人工核对 project.json**'}`;
      const all = [...(after.ok ? [] : after.failures), ...(afterCert.ok ? [] : afterCert.failures)];
      fail('E_CERT_BAD', `证书写入后复核没过（不该发生）。${state}。校验失败：${all.slice(0, 5).map((f) => `[${f.code}] ${f.path}`).join('；')}`, {});
    }
    // 出证不追加日志事件：证书绑的是签收时点的日志头，记事件会让证书立刻过期（status 的变化由 certificates/ 目录本身推导）
    return { file, cert, signer: signed };
  });
}

// ---------- certify revoke（R50，v1.4 裁定：撤销不叫作废、不删文件、证书本体一字节不动）----------
// 权限：只有决策人或标准侧（实现方、发起人都不行，跟签收同一条线）；COUNCIL_REVOKERS 可追加。
// 证据：日志记 cert-revoke 事件（进哈希链）；证书旁写 sidecar <证书名>.revoked.json（人读副本）；
// verify / verify-cert / status 读 sidecar + 日志双向对上才算数（手删 sidecar 或手改 revoked 都会露馅）。
export { REVOKERS, isRevoker } from './kinds.mjs';   // R50：权限判断在 kinds.mjs（三方共用，无环）

export function revokeCert({ projectDir, certFile, by, reason }) {
  const who = personOf(by, 'certify revoke 必须带 --by <决策人|标准侧>');
  const why = oneLine(reason ?? '');
  if (!why) usage('certify revoke 必须带 --reason "<为什么撤销>"：撤销要留痕，不许悄悄撤');
  if (why.length > 200) usage('--reason 要是 200 字以内的一句话（超长会撑坏日志条目）');
  if (!isRevoker(who)) fail('E_SIGNOFF', `「${who}」不能撤销证书：只有决策人或标准侧能撤（实现方、发起人都不行，跟签收同一条线）`);
  const name = String(certFile ?? '').trim();
  // R51（标准侧 v1.5 收窄）：只收证书文件名；里程碑编号一律不收（同一里程碑撤销重出后有多张证，按里程碑撤有歧义）
  if (/^M\d{2,}$/.test(name)) usage('certify revoke 只收证书文件名（certificates/ 下的 <名字>.json），不收里程碑编号（R51）：同一里程碑撤销重出后会有多张证，按里程碑撤有歧义');
  if (!name.endsWith('.json') || name.endsWith('.revoked.json') || name.includes('/') || name.includes('\\') || name.includes('..')) {
    fail('E_CERT_BAD', `证书文件名不合法：${JSON.stringify(name)}（只认 certificates/ 下的 <名字>.json）`);
  }
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    const certPath = path.join(rootAbs, 'certificates', name);
    if (!fs.existsSync(certPath)) fail('E_CERT_BAD', `证书不存在：certificates/${name}`);
    const sidecar = `${certPath.replace(/\.json$/, '')}.revoked.json`;
    // ——幂等与重建（R50 设计点①；复核 M3E #6 全部收口）——
    // 事实以日志为准：先取该证书的合规撤销事件（语义校验同 verify）。
    const revList = deriveFromLog(fs.readFileSync(path.join(rootAbs, 'project-log.md'), 'utf8')).revocations?.get(name) ?? [];
    const valid = revList.filter((r) => isRevoker(r.by) && r.actor === r.by && String(r.reason ?? '').trim().length >= 1 && String(r.reason ?? '').length <= 200);
    if (valid.length > 1) fail('E_CERT_BAD', `同一证书已有 ${valid.length} 条合规撤销事件（重复/冲突撤销）：先人工核对日志，别再加事件`, {});
    let prev = null;
    let sidecarBad = false;
    if (fs.existsSync(sidecar)) {
      try {
        prev = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
        if (!prev?.revoked || typeof prev.revoked !== 'object') sidecarBad = true;   // 存在但不完整
      } catch { sidecarBad = true; }   // 存在但读不出
    }
    // 坏 sidecar 一律拒（复核 M3F #6）：来历不明的坏文件不许被「缺失重建」静默覆盖，也不许带着它追加事件
    if (sidecarBad) fail('E_CERT_BAD', `sidecar 存在但读不出或不完整（${path.basename(sidecar)}）：先人工核对后删掉它，再重跑 certify revoke（会按日志事实重建或撤销）`, {});
    if (valid.length === 1) {
      const ev0 = valid[0];
      // 日志已有撤销事实：sidecar 必须与它逐字段一致才算「已是撤销状态」
      if (prev?.revoked) {
        const same = prev.revoked.by === ev0.by && prev.revoked.at === ev0.at && String(prev.revoked.reason ?? '') === String(ev0.reason ?? '');
        if (!same) fail('E_CERT_BAD', `sidecar 与日志事件不一致（sidecar: ${prev.revoked.by} ${prev.revoked.at}「${prev.revoked.reason}」／日志: ${ev0.by} ${ev0.at}「${ev0.reason}」）：手删 ${path.basename(sidecar)} 后重跑（会按日志重建，不再追加事件）`, {});
        return { already: true, sidecar: path.basename(sidecar), revoked: prev.revoked };
      }
      // sidecar 缺失（被删）：按日志重建，**不追加第二条事件**（重跑即修复）
      writeJson(sidecar, { revoked: { by: ev0.by, at: ev0.at, reason: ev0.reason }, cert_sha256_at_revoke: sha256File(certPath) });
      return { already: false, rebuilt: true, sidecar: path.basename(sidecar), event: ev0.sha, revoked: { by: ev0.by, at: ev0.at, reason: ev0.reason } };
    }
    if (prev?.revoked) fail('E_CERT_BAD', `sidecar 存在但日志里没有合规的 cert-revoke 事件（对不上）：手删 ${path.basename(sidecar)} 后再撤销`, {});
    // 全新撤销：日志事件先进链（证据在这；sidecar 只是人读副本）
    const ev = appendEvent(store, 'cert-revoke', evCertRevoke(name, { by: who, reason: why }), who);
    const payload = { revoked: { by: who, at: ev.at, reason: why }, cert_sha256_at_revoke: sha256File(certPath) };
    try { writeJson(sidecar, payload); }
    catch (e) { fail('E_CERT_BAD', `撤销事件已进链，但 sidecar 写不出来：${String(e.message).slice(0, 120)}（verify 会因 sidecar 缺失报红——重跑 certify revoke 会按日志重建 sidecar）`); }
    return { already: false, sidecar: path.basename(sidecar), event: ev.sha, revoked: payload.revoked };
  });
}

// ---------- adopt（R48）----------
// 给手搭对象一条迁移路：扫四类对象，**缺创建事件的**各补一条 adopt 事件（带对象指纹 + adopted=true；
// 任务带补记时的 status、决策带 superseded_by）。已有创建事件（或之前补过）的不动 → 幂等；
// --dry-run 只列不写。补记的对象 verify 会放行，但显式列出来——不许静默通过。
export function adoptProject({ projectDir, actor, dryRun = false }) {
  const a = actorOf(actor);
  return withProjectLock(projectDir, (rootAbs) => {
    const store = loadProject(rootAbs);
    const evMaps = { decision: store.events.decisions, task: store.events.tasks, milestone: store.events.milestones, deliverable: store.events.deliverables };
    // 复核 M2C-7（Claude 三票）：先全量核对再写——文件名与 obj.id 不一致（verify 会判 E_FILENAME_BAD）一律拒，
    // 不许边补边写（否则每次 adopt 都追加事件、还会顶掉别的对象的指纹记录）。
    const adopted = [];
    for (const kind of ADOPT_KINDS) {
      for (const [fileId, obj] of Object.entries(store.objects[kind])) {
        // 复核 M2C 增量确认：JSON null 的对象文件在这里会 TypeError 崩成 exit 3——按拒收处理（fail-closed，一字未写）
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) fail('E_FILENAME_BAD', `${KINDS[kind].dir}/${fileId}.json 不是一个 JSON 对象：先修好这个文件再 adopt`, { file: `${fileId}.json` });
        if (obj.id !== fileId) fail('E_FILENAME_BAD', `${KINDS[kind].dir}/${fileId}.json 里的 id 是 ${JSON.stringify(obj.id)}：文件名与 id 不一致（verify 会判红）。先修好这个文件再 adopt`, { file: `${fileId}.json`, id: obj.id });
        const rec = evMaps[kind].get(fileId);
        if (rec && rec.obj) continue;   // 已有创建事件（或之前补过）的不动
        adopted.push({ kind, id: fileId });
      }
    }
    if (!dryRun) {
      for (const { kind, id } of adopted) appendEvent(store, 'adopt', evAdopt(kind, store.objects[kind][id]), a);
      // 复核 M2C-6：补记会把 planning 的手搭项目变「active」，status 必须跟着落盘，否则补记完还是红
      if (adopted.length) syncStatus(store);
    }
    return { adopted, dryRun: Boolean(dryRun) };
  });
}

// ---------- status（只读）----------
const contentState = (rootAbs, d) => {
  const w = pathWithin(rootAbs, String(d.path ?? ''));
  if (!w.ok) return '路径越界';
  if (!fs.existsSync(w.abs)) return '文件缺失';
  try { return sha256File(w.abs) === d.content_sha256 ? '一致' : '内容已变（改稿要重新登记）'; }
  catch { return '读不了'; }
};

export { projectStatus } from './readonly.mjs';   // M3：只读聚合层迁 readonly.mjs（台面只 import 那边）
