// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 项目档案层的读写底座（2.0 M1）：所有写命令共用——加载、带锁的「先记事件、再写对象」、status 同步。
// 三条规矩：
//   1) 日志链断了就拒绝写入（在断链上追加 = 给假账续页）；
//   2) 一次写操作从头到尾持有项目锁（放在系统临时目录，不往项目目录里塞锁文件——R02 只许七类入口）；
//   3) status 不许手填：每次写完按 verify 同一个 deriveStatus 重算，文件里的值始终等于推导值（R06）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { sha256File, writeJson, nowStamp } from '../validate.mjs';
import { CouncilError } from '../error.mjs';
import { hintFor } from '../hints.mjs';
import { validateProjectObject } from './schema.mjs';
import { verifyLogChain, appendLog } from './logchain.mjs';
import { deriveFromLog, ID_RE, oneLine } from './events.mjs';
import { withRegistryLock } from '../signoff.mjs';
import { deriveStatus } from './verify.mjs';
import { KINDS, LOG_HEADER } from './kinds.mjs';   // M3：常量抽 kinds.mjs（readonly 只 import 它）
export { KINDS, LOG_HEADER };

// 带下一步的拒收：消息里已经写了「下一步」时 main() 不会再追加一句（council.mjs 的约定）
export function fail(code, message, detail) {
  const msg = String(message).includes('下一步') ? message : `${message}。下一步：${hintFor(code)?.next ?? ''}`;
  throw new CouncilError(code, msg, detail);
}
const isText = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
export const usage = (message) => { throw new CouncilError('E_USAGE', message); };

// --by：记进日志条目的 actor，必须是不含空白的单个词（条目格式是 `- <时间> <kind> <actor> <摘要>`，actor 一栏不能带空格）
export function actorOf(by) {
  const raw = by ?? process.env.COUNCIL_ACTOR ?? 'unknown';
  const a = String(raw).trim();
  if (!a || /\s/.test(a) || a.length > 40) usage(`--by 要是不含空白的名字（≤40 字）——它会原样写进日志条目：${JSON.stringify(by)}`);
  return a;
}
// 同一个口径的「必须显式给」的人名（签收人 / 见证人）：不给就别默认
export function personOf(value, what) {
  const a = String(value ?? '').trim();
  if (!a || /\s/.test(a) || a.length > 40) usage(`${what} 要是不含空白的名字（≤40 字）：${JSON.stringify(value)}`);
  return a;
}

// 编号形状：D## / T## / M## / DL##（至少两位数字）
export function checkId(kind, id) {
  const k = KINDS[kind];
  if (typeof id !== 'string' || !ID_RE[kind].test(id)) fail('E_FILENAME_BAD', `${JSON.stringify(id)} 不是合法编号`, { kind, expected: `形如 ${k.example}` });
  return id;
}

// 入口结构与 verify 同口径（修复确认 D-2）：verify 会判红的入口——七类之外的东西、符号链接、编号下不是普通文件、
// 编号不合规——写命令一律不往里写。否则写命令会在一个已经红着的项目上继续堆改动。
const TOP_ENTRIES = new Set(['project.json', 'decisions', 'tasks', 'milestones', 'deliverables', 'certificates', 'project-log.md']);
const lstatSafe = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const entryKind = (st) => (st.isSymbolicLink() ? '符号链接' : st.isDirectory() ? '目录' : st.isFile() ? '文件' : '其他');
function assertStructure(rootAbs) {
  for (const ent of fs.readdirSync(rootAbs, { withFileTypes: true })) {
    if (!TOP_ENTRIES.has(ent.name)) fail('E_ENTRY_UNKNOWN', `项目目录里有七类入口之外的东西：${ent.name}（verify 会判红，写命令不往里写）。清掉或挪走后再试`);
    if (ent.isSymbolicLink()) fail('E_PATH_OUTSIDE_ROOT', `${ent.name} 是符号链接：项目入口必须是实体（verify 会判红，写命令不往里写）`);
  }
  for (const name of ['project.json', 'project-log.md']) {
    const st = lstatSafe(path.join(rootAbs, name));
    if (st && !st.isFile()) fail('E_SCHEMA_MISSING', `${name} 必须是普通文件（现在是${entryKind(st)}），拒绝写入`);
  }
  for (const [kind, k] of [...Object.entries(KINDS), ['certificates', { dir: 'certificates', label: '证书', fileRe: /\.json$/, example: 'cert-<时间>.json' }]]) {
    const st = lstatSafe(path.join(rootAbs, k.dir));
    if (!st) continue;
    if (!st.isDirectory()) fail('E_ENTRY_UNKNOWN', `${k.dir} 必须是目录（现在是${entryKind(st)}），拒绝写入`);
    for (const f of fs.readdirSync(path.join(rootAbs, k.dir))) {
      if (!k.fileRe.test(f)) fail('E_FILENAME_BAD', `${k.dir}/${f}：文件名不合规（${k.label}只认 ${k.example} 这样的名字；verify 会判红，写命令不往里写）`);
      const fst = lstatSafe(path.join(rootAbs, k.dir, f));
      if (!fst || !fst.isFile()) fail('E_ENTRY_UNKNOWN', `${k.dir}/${f} 必须是普通文件（现在是${fst ? entryKind(fst) : '读不到'}），拒绝写入`);
    }
  }
}

// 读项目：project.json、日志链、四类对象。任何一样不对都拒收（写命令不往看不懂的项目里写）。
export function loadProject(projectDir) {
  const rootAbs = path.resolve(projectDir);
  const pjFile = path.join(rootAbs, 'project.json');
  let project;
  try { project = JSON.parse(fs.readFileSync(pjFile, 'utf8')); }
  catch { fail('E_SCHEMA_MISSING', `${rootAbs} 不是项目目录（读不到 project.json）。下一步：先 \`project new <id> --goal … --privacy …\` 建项目，或用 --root 指到项目目录`); }
  if (project === null || typeof project !== 'object' || Array.isArray(project)) fail('E_SCHEMA_MISSING', 'project.json 顶层不是一个对象：先修好再写');
  if (project.id !== path.basename(rootAbs)) fail('E_PROJECT_ID', `project.json 的 id（${project.id}）与目录名（${path.basename(rootAbs)}）不一致`, {});
  assertStructure(rootAbs);
  const logFile = path.join(rootAbs, 'project-log.md');
  let logText;
  try { logText = fs.readFileSync(logFile, 'utf8'); }
  catch { fail('E_LOG_CHAIN', '读不到 project-log.md：项目目录不完整，拒绝写入'); }
  const logState = verifyLogChain(logText);
  if (!logState.ok) fail('E_LOG_CHAIN', `日志链已断，拒绝写入：${logState.failures.map((f) => `${f.path}：${f.actual}`).join('；')}`);
  const store = { rootAbs, logFile, project, logText, logState, events: deriveFromLog(logText), objects: { decision: {}, task: {}, milestone: {}, deliverable: {} } };
  for (const [kind, k] of Object.entries(KINDS)) {
    const d = path.join(rootAbs, k.dir);
    let dst = null;
    try { dst = fs.lstatSync(d); } catch { /* 没有这个目录：还没建过这类对象 */ }
    if (!dst) continue;
    // 与 verify 同口径：符号链接一律不碰（写命令不往链接里写），否则 verify 判红的目录这里照样能写
    if (dst.isSymbolicLink()) fail('E_PATH_OUTSIDE_ROOT', `${k.dir} 是符号链接：写命令不往链接里写。先换回实体目录，并跑 project verify 看它为什么红`);
    if (!dst.isDirectory()) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith('.json')) continue;
      const fp = path.join(d, f);
      let fst = null;
      try { fst = fs.lstatSync(fp); } catch { continue; }
      if (fst.isSymbolicLink()) fail('E_PATH_OUTSIDE_ROOT', `${k.dir}/${f} 是符号链接：写命令不碰链接。先换回实体文件，并跑 project verify 看它为什么红`);
      if (!fst.isFile()) continue;
      let obj;
      try { obj = JSON.parse(fs.readFileSync(fp, 'utf8')); }
      catch { fail('E_SCHEMA_MISSING', `${k.dir}/${f} 不是合法 JSON：先修好再写（项目里的对象只认完整文件）`); }
      store.objects[kind][f.replace(/\.json$/, '')] = obj;
    }
  }
  return store;
}

// 写完复核发现输入变了（文件在「检查」与「落盘」之间被改/被换）：把日志与刚写的对象退回原样。
// 锁内执行；退完这个 store 就作废，调用方直接报错退出。返回没清掉的东西（空数组 = 退干净了）。
export function undoWrite(store, { logText, objectFiles = [] }) {
  const left = [];
  try { writeTextAtomic(store.logFile, logText); } catch { left.push('project-log.md 没能还原'); }
  for (const f of objectFiles) {
    try { fs.rmSync(f, { force: true }); } catch { left.push(path.basename(f)); }
  }
  return left;
}

// 项目锁：复用签收簿那把经过复核的锁实现（随机 token、只删自己的、僵尸锁按 rename 抢占）。
// 锁文件放系统临时目录，按项目目录的 realpath 取名——同一个项目不管经 junction 还是真实路径进来，都是同一把锁。
const lockAnchorOf = (rootAbs) => {
  let real = rootAbs;
  try { real = fs.realpathSync.native(rootAbs); } catch { /* 目录不在了：按原路径算，锁照常能建 */ }
  const key = process.platform === 'win32' ? real.toLowerCase() : real;
  return path.join(os.tmpdir(), `council-project-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)}.anchor`);
};
export function withProjectLock(projectDir, fn) {
  const rootAbs = path.resolve(projectDir);
  return withRegistryLock(lockAnchorOf(rootAbs), () => fn(rootAbs), { localOwner: true });
}

// 原子写文本（临时文件 + rename）：日志是哈希链，写一半断电也不能留下半行
export function writeTextAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

// 追加一条事件。调用方必须已经在项目锁内。返回这条事件的 sha、at 与追加后的链头。
export function appendEvent(store, kind, summary, actor, write = writeTextAtomic) {
  const text = fs.readFileSync(store.logFile, 'utf8');   // 锁内重读：别用加载时的旧文本续链
  // 重读到的这份也要是完好的一条链（加载到现在之间有人动过日志就不续）
  const pre = verifyLogChain(text);
  if (!pre.ok) fail('E_LOG_CHAIN', `日志链已断，拒绝追加：${pre.failures.map((f) => `${f.path}：${f.actual}`).join('；')}`);
  // R49（v1.4）：时刻只采一次——事件的 at 就是唯一来源，调用方（登记簿 decided_at 等）从返回值取，不各自取样
  const at = nowStamp();
  let appended;
  try { appended = appendLog(text, { at, kind, actor, summary: oneLine(summary) }); }
  catch (e) { fail('E_LOG_CHAIN', `日志链已断，拒绝追加：${String(e.message).slice(0, 160)}`); }
  write(store.logFile, appended.text);
  store.logText = appended.text;
  store.logState = verifyLogChain(appended.text);
  store.events = deriveFromLog(appended.text);
  return { sha: appended.sha, at, head_sha256: store.logState.head_sha256, length: store.logState.length };
}

// 写对象：先过 schema 再落盘——命令写出来的对象如果自己都过不了 verify，那是程序的错，按未预期错误抛（退出码 3）
export function writeObject(store, kind, obj, write = writeJson) {
  const k = KINDS[kind];
  const fileRel = `${k.dir}/${obj.id}.json`;
  const { failures } = validateProjectObject(kind, obj, fileRel);
  if (failures.length) throw new Error(`内部错误：命令生成的对象没过 schema（${fileRel}）：${JSON.stringify(failures)}`);
  const file = path.join(store.rootAbs, fileRel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  write(file, obj);
  store.objects[kind][obj.id] = obj;
  return fileRel;
}

// 下一个可用编号：取现有最大号 + 1（目录里不合规格的文件名也算，别撞名；它们本身由 verify 另报 E_FILENAME_BAD）
export function nextId(store, kind) {
  const k = KINDS[kind];
  let max = 0;
  const take = (id) => { const m = new RegExp(`^${k.prefix}(\\d+)$`).exec(id); if (m) max = Math.max(max, Number(m[1])); };
  for (const id of Object.keys(store.objects[kind])) take(id);
  const dir = path.join(store.rootAbs, k.dir);
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) take(f.replace(/\.json$/, ''));
  return k.prefix + String(max + 1).padStart(2, '0');
}

// 对象在本项目里吗（文件在 + id 对得上）。不在就报「对象不存在」。
export function requireObject(store, kind, id) {
  const obj = store.objects[kind][id];
  if (!obj || obj.id !== id) fail('E_OBJECT_MISSING', `项目 ${store.project.id} 里没有${KINDS[kind].label} ${id}`, { id, have: Object.keys(store.objects[kind]) });
  return obj;
}

// status 推导（与 verify 同一个函数）。extraCert：certify 用——证书的 manifest 含 project.json，
// 所以要先把 status 写成「证书落盘之后」的推导值，再组证书；否则证书一出生就对不上 project.json。
export function syncStatus(store, { extraCert = false } = {}) {
  const has = (kind) => Object.keys(store.objects[kind]).length > 0;
  let d = deriveStatus(store.rootAbs, { hasDecision: has('decision'), hasDeliverable: has('deliverable'), logText: store.logText });
  if (extraCert && d === 'active') d = 'delivered';
  if (store.project.status !== d) {
    store.project = { ...store.project, status: d };
    writeJson(path.join(store.rootAbs, 'project.json'), store.project);
  }
  return d;
}

export { isText, sha256File };
