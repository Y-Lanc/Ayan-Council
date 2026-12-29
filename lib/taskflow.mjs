// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 1B 派活层核心：任务卡校验 / 工作目录 / 状态机 + 人工批准 / 验收命令执行 / 产物回收。
// 1B 四件事补齐：L1 journal 哈希链（verifyJournal）/ D6 两次失败锁死（failed-locked + unlock）
//   / C3 日累计预算台账（work/.budget-daily.json）/ L2 人读报告（work/<卡号>/report.md）。
// 依据：签收员《1B验收项草案-v6》+ 裁定员 2026-11-30/12-01 的裁定。
// 硬边界：
//   · 一卡一目录 work/<卡号>/（沙箱，留证不删）；交人工的东西只放 handoff/work/<卡号>/
//   · 不写 reports/（那是 2.1 mode:work 的）；人读报告固定写 work/<卡号>/report.md
//   · A1/A2 复核甲、复核乙交叉复核，A3 仅 验收人 最终验收。发卡、派活与验收职责分离。
//   · journal 只追加（哈希链），链头 journal_head 记在卡文件上；日累计 ¥20 上限记在 work/.budget-daily.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { loadLocalLines, callModel, checkTaskTransport } from './providers.mjs';
import { confirmedTarget } from './task-route.mjs';
import { renderTaskReport } from './task-report.mjs';
import { markSending, needsReview, registerReply, reconcile, unresolvedResponse, addFailure } from './task-live.mjs';
import { assert } from './error.mjs';
import { commandPlan, runCommand } from './task-commands.mjs';
// 1B-S1 同构（签收员 2026-12-02 必改）：三道上限只有 work.mjs 一处来源，这里不写字面量——
// 谁改松上限，两边一起变，H21 的边界用例会红。
import { CAP_TOKENS, CAP_CNY, DAY_CAP_CNY } from './work.mjs';

import { dailyTotal } from './task-cost.mjs';
import { approvedPlan, deliveryPlan, finalInput, reviewedProject, saveDecision } from './task-final.mjs';
import { buildCandidate, candidatePath, candidateReview, verifiedCandidate } from './task-candidate.mjs';
import { executionMode, prepareRequest, classifyReply, demoReply } from './task-execution.mjs';
import { readyOutput, outputDigest } from './task-output.mjs';
import { bindProjectCard, withCurrentSource, withDeliverySource } from './task-source.mjs';
import { inspectApproved, publishApproved, readPublished, insidePublishedProject } from './task-archive.mjs';
import { checkDraft, checkSeat, materialCopies, readMaterial } from './task-input.mjs';
import { checkedPath, digest as sha, isText, relativeParts, taskId } from './task-paths.mjs';
import { readReceipt, verifyReceipt, auditArchives, snapshotFiles } from './task-receipt.mjs';
import { withTaskWrite as mutate, replaceText, lockInfo } from './task-write.mjs';
import { commitLocal, resumeLocal, archivePlan, requireEmptyOut, ledgerFingerprint, recoveryInfo } from './task-transaction.mjs';
export { recoveryInfo };
export { lockInfo };

// A normal model seat cannot borrow the reviewer's identity. The user
// delegated the two intermediate checks on 2026-12-26, retaining final release.
const reviewers = Object.freeze(['复核甲', '复核乙']);
const isReviewer = by => reviewers.includes(by);
export const APPROVERS = Object.freeze({ has: isReviewer, [Symbol.iterator]: () => reviewers.values() });
const MUTATE = Symbol('checked transition');
const sameAuthor = (name, by) => name === by ||
  (by === '复核甲' && /^(?:核卡员|review-a|review-lead)$/i.test(name)) ||
  (by === '复核乙' && /^(?:签收员|review-b)$/i.test(name));
// A suggestion for the next person only. Approval still requires the
// original terminal checks at the time the transition is made.
export function reviewPair(card) {
  const first = card.approved_by ?? (sameAuthor(card.created_by, reviewers[0]) ? reviewers[1] : reviewers[0]);
  return { first, second: reviewers.find(name => name !== first), final: '验收人' };
}

export const STATES = ['draft', 'approved', 'dispatched', 'collected', 'verified', 'applied', 'rejected', 'failed', 'failed-locked']; // failed-locked 是 1B-D6 的锁死终态，不进 NEXT，唯一出口是 unlock
const NEXT = {
  draft: ['approved', 'failed'],
  approved: ['dispatched', 'failed'],
  dispatched: ['collected', 'rejected', 'failed'],
  collected: ['verified', 'rejected', 'failed'],
  verified: ['applied', 'rejected', 'failed'],
  applied: [],
  rejected: [],
  failed: ['draft'],
  // 有意不收 failed-locked：锁死态不给状态机出路，人工 unlock 是唯一出口（1B-D6）
};
// 当天全部卡 max_cny 累计上限 = DAY_CAP_CNY（来自 work.mjs；单卡 ≤ CAP_CNY 仍由卡校验把着）
const ZERO_SHA = '0'.repeat(64); // journal 链首条的 prev：全 0 的 64 位十六进制
const workDir = (root, id) => checkedPath(root, 'work/' + taskId(id), { kind: 'dir', missing: true });
const fileIn = (root, id, name) => checkedPath(workDir(root, id), name, { missing: true });
const cardFile = (root, id) => fileIn(root, id, 'card.json');
const journalFile = (root, id) => fileIn(root, id, 'journal.jsonl');
const budgetFile = root => checkedPath(root, 'work/.budget-daily.json', { missing: true });
const stateHash = ({ journal_head, ...state }) => sha(JSON.stringify(state));

function writeCardAtomic(cf, card) {
  replaceText(cf, JSON.stringify(card, null, 2));
}

function readCardFile(file) {
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { assert(false, 'E_CARD_INVALID', '任务卡无法读取或格式损坏，请保留原件并核对记录'); }
  assert(value && typeof value === 'object' && !Array.isArray(value), 'E_CARD_INVALID', '任务卡内容不完整');
  return value;
}

function readJournal(root, id, { allowPartial = true } = {}) {
  // 5.4 终审 P1-3：末行半写（异常半写现场）读的时候忽略——读挂了会把每张卡所有操作永久卡死；
  // 中间行坏 = 真损坏，直接 E 码拒（链不可信）。
  const jf = journalFile(root, id);
  if (!fs.existsSync(jf)) return [];
  const lines = fs.readFileSync(jf, 'utf8').split('\n').filter(Boolean);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    try { out.push(JSON.parse(lines[i])); } catch {
      if (!allowPartial) assert(false, 'E_STATE', '日志尚未写完，暂不更新报告');
      if (i === lines.length - 1) break; // 只有末行坏：半写，读侧忽略（append 时才截断留证）
      assert(false, 'E_CARD_INVALID', `journal 第 ${i + 1} 行不是合法 JSON（且不在末尾）：${jf}`);
    }
  }
  return out;
}

// ---------- 卡校验 ----------
export function validateTaskCard(card, { baseDir = '.' } = {}) {
  checkDraft(card, baseDir, CAP_TOKENS, CAP_CNY);
  return withCurrentSource(baseDir, card, () => card);
}

export function loadTaskCard(file, { baseDir, selection } = {}) {
  // 材料基准只有 root 一个口径：必须由调用方传，不设默认值（2026-12-01 签收员裁定）
  assert(isText(baseDir), 'E_CARD_INVALID', 'loadTaskCard 必须显式给 baseDir（项目根，材料基准确认只有一个口径）');
  const abs = path.resolve(file);
  let j;
  try { j = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { assert(false, 'E_CARD_INVALID', `任务卡读不出或不是 JSON：${file}`); }
  if (selection) {
    const bound = bindProjectCard(baseDir, j, selection);
    return checkDraft(bound, baseDir, CAP_TOKENS, CAP_CNY);
  }
  if (j?.journal_head && isText(j.id) && abs === cardFile(baseDir, j.id)) {
    const v = verifyJournal(baseDir, j.id);
    assert(v.ok && j.status === 'draft', 'E_CARD_INVALID', '只能重新读取完整草稿，已流转卡请用 task show');
    const { approvals, journal_head, ...draft } = j;
    return validateTaskCard(draft, { baseDir });
  }
  return validateTaskCard(j, { baseDir });
}

// ---------- 工作目录与 journal 哈希链（1B-L1：删行 / 改行必须能查出来） ----------
// 链口径（定死，可重算）：
//   · 第 n 条的 prev = 第 n-1 条的 sha；首条 prev = 全 0 的 64 位十六进制（ZERO_SHA）。
//   · 拼串对象不含 sha：键序固定 at → kind → 其余字段（按本文件各调用点字面量顺序）→ prev 放最后；
//     sha = sha256(prev + JSON.stringify(拼串对象))。JSON.stringify 对字符串键保插入序，逐条重算稳定。
//   · 落盘行在拼串对象之后补 sha 字段（行内键序 …prev, sha）；校验时剥掉 sha 按原键序重串即可对上。
function prepareRecord(root, id, entry) {
  // Mutations of published cards already hold the work-root lock. Creation
  // runs in its own unpublished directory until the first record is complete.
  const jf = journalFile(root, id);
  const lines = fs.existsSync(jf) ? fs.readFileSync(jf, 'utf8').split('\n').filter(Boolean) : [];
  const parsed = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } });
  // 中间行坏 = 真损坏：拒，链不能从垃圾续（5.4 终审 P1-3）
  for (let i = 0; i < parsed.length - 1; i++) {
    if (parsed[i] === null) assert(false, 'E_CARD_INVALID', `journal 第 ${i + 1} 行损坏（不在末尾），链不可续：${jf}`);
  }
  if (parsed.length > 0 && parsed[parsed.length - 1] === null) {
    // 末行半写：留证（.bad-时间戳 副本）后原子截掉（tmp+rename，5.4 复核 P1-A——原地重写中断会把活链变前缀），链从最后一条完整行续
    fs.copyFileSync(jf, `${jf}.bad-${Date.now()}-${crypto.randomUUID()}`, fs.constants.COPYFILE_EXCL);
    const keep = lines.slice(0, -1);
    replaceText(jf, keep.length > 0 ? keep.join('\n') + '\n' : '');
    parsed.pop();
  }
  const tail = parsed[parsed.length - 1];
  // 5.4 终审 P2-3：尾行缺 prev/sha 直接拒，不许静默从 ZERO_SHA 续出一条自洽的断链
  if (tail) assert(isText(tail.prev) && isText(tail.sha), 'E_CARD_INVALID', `journal 尾行缺 prev/sha，链不能从它续：${jf}`);
  // 5.4 复核 P1-A：续链前先锚核——截断/清空后的「从头续链 + 无条件重锚 head」会把丢条目伪装成自洽，
  // 与篡改不可区分。规则：tail 为空时卡上 head 必须没值（createWork 首条窗口）；tail 存在时
  // head 必须 ∈ {tail.sha（正），tail.prev（已知的一条滞后）}，否则拒，人工先看 .bad- 证据。
  const cf = cardFile(root, id);
  let head = null;
  if (fs.existsSync(cf)) head = readCardFile(cf).journal_head ?? null;
  if (!tail) {
    assert(!head, 'E_CARD_INVALID', `journal 一条完整行都没有、但卡上 journal_head 有值（${head}）——链被清过，拒续；先查 ${jf}.bad-* 证据`);
  } else if (head !== null && head !== tail.sha && head !== tail.prev) {
    assert(false, 'E_CARD_INVALID', `卡上 journal_head 与 journal 尾部对不上（head=${String(head).slice(0, 8)}…，tail=${tail.sha.slice(0, 8)}…）——链锚不上，拒续；先人工核对 ${jf}`);
  }
  const prev = tail ? tail.sha : ZERO_SHA;
  const { kind, ...rest } = entry; // 强制 kind 排第二位，调用方字面量键序不影响口径
  const rec = { at: new Date().toISOString(), kind, ...rest, prev };
  rec.sha = sha(prev + JSON.stringify(rec));
  return rec;
}

// 逐条重算哈希链 + 比对卡上 journal_head。ok:false 时 reason 是一句中文，指到第几条。
export function verifyJournal(root, id, mode) {
  const cf = cardFile(root, id);
  assert(fs.existsSync(cf), 'E_CARD_INVALID', `没有这张卡：${workDir(root, id)}`);
  const card = readCardFile(cf);
  const jf = journalFile(root, id);
  const lines = fs.existsSync(jf) ? fs.readFileSync(jf, 'utf8').split('\n').filter(Boolean) : [];
  const entries = [];
  for (let i = 0; i < lines.length; i++) {
    try { entries.push(JSON.parse(lines[i])); } catch {
      if (mode === MUTATE && i === lines.length - 1) break;
      // 末行半写单独点名（与中间行真损坏区分）；审计口径都是挂，但处置不同：半写等下次追加自愈，中间行要人工
      return { ok: false, reason: i === lines.length - 1 ? '末行是半行（疑似写入中断，非篡改；下次追加截断自愈）' : `第 ${i + 1} 行不是合法 JSON` };
    }
  }
  return verifyEntries(id, card, entries, mode);
}

// The caller owns the exact card and parsed entries that it will use.
function verifyEntries(id, card, entries, mode) {
  let prev = ZERO_SHA;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!isText(e?.prev) || !isText(e?.sha)) return { ok: false, reason: `第 ${i + 1} 条缺 prev 或 sha 字段` };
    if (e.prev !== prev) return { ok: false, reason: `第 ${i + 1} 条 prev 与上一条对不上（删行 / 断链）` };
    const body = { ...e };
    delete body.sha;
    if (sha(prev + JSON.stringify(body)) !== e.sha) return { ok: false, reason: `第 ${i + 1} 条链对不上` };
    prev = e.sha;
  }
  if (entries.length === 0) return { ok: false, reason: 'journal 为空，无法核对创建记录' };
  if (card.journal_head !== prev && !(mode === MUTATE && entries.length >= 2 && card.journal_head === entries.at(-2).sha)) {
    // 5.4 终审 P2-1：head 恰好差一条 = 疑似「journal 已追加、卡半写没跟上」，不是篡改；再追加一次自愈
    if (!card.journal_head) return { ok: false, reason: '卡上 journal_head 缺失（疑似首条写入中断，createWork 窗口；非篡改）' };
    if (entries.length >= 2 && card.journal_head === entries[entries.length - 2].sha) {
      return { ok: false, reason: 'journal 与卡 head 差一条（疑似卡半写滞后，只有卡内容与日志一致才能继续写入）' };
    }
    return { ok: false, reason: '尾 sha 与卡上 journal_head 不符' };
  }
  // 5.4 复核 P2-B：状态迁移必须条条上链——approvals 与 journal 的 transition 条数恒等（unlock 也成对）
  if (!Array.isArray(card.approvals)) return { ok: false, reason: '缺少批准记录，历史卡只读' };
  const trans = entries.filter((e) => e.kind === 'transition').length;
  if (trans !== (card.approvals ?? []).length) {
    // 两边不一致时留作人工复查，不补造历史。
    return { ok: false, reason: `状态迁移 ${trans} 条、卡上 approvals ${(card.approvals ?? []).length} 条（等式不平：有迁移没上链或缺卡记录；保留现场并核对完整记录）` };
  }
  if (card.id !== id) return { ok: false, reason: '卡号与工作目录不符' };
  const anchor = [...entries].reverse().find(e => e.snapshot);
  if (!entries[0]?.snapshot || !anchor) return { ok: false, reason: '历史卡没有内容摘要，只能查看。新任务请另建草稿' };
  if (anchor.snapshot !== stateHash(card)) return { ok: false, reason: '任务卡内容、状态或批准记录与日志不符' };
  return { ok: true, reason: '' };
}

function readChecked(root, id, { checkCopies = true } = {}) {
  const { card } = readWork(root, id);
  // Preserve the actionable drift error even if a material field on the card changed.
  if (checkCopies && Array.isArray(card.materials) && card.materials.every(m => m && isText(m.path))) materialCopies(workDir(root, id), card);
  const proof = verifyJournal(root, id, MUTATE);
  assert(proof.ok, 'E_CARD_INVALID', proof.reason);
  return card;
}

export function createWork(root, card) {
  checkDraft(card, path.resolve(root), CAP_TOKENS, CAP_CNY);
  return withCurrentSource(root, card, () => createCheckedWork(root, card));
}

function createCheckedWork(root, card) {
  const dir = workDir(root, card.id);
  const duplicate = () => assert(false, 'E_CARD_INVALID', '工作目录已存在：' + dir + '（换 id，不覆盖）');
  if (fs.existsSync(dir)) duplicate();
  const parent = path.dirname(dir);
  fs.mkdirSync(parent, { recursive: true });
  const temp = fs.mkdtempSync(path.join(parent, '.new-'));
  try {
    const staging = workDir(temp, card.id);
    fs.mkdirSync(path.join(staging, 'out'), { recursive: true });
    const copies = path.join(staging, 'readonly-materials');
    fs.mkdirSync(copies);
    for (const m of card.materials) {
      const dst = path.join(copies, ...relativeParts(m.path));
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, readMaterial(root, m), { flag: 'wx', mode: 0o444 });
      fs.chmodSync(dst, 0o444);
    }
    materialCopies(staging, card);
    const stored = { ...card, approvals: [] };
    const created = prepareRecord(temp, card.id, { kind: 'created', by: card.created_by,
      note: '', snapshot: stateHash(stored), revision_sha256: sha(JSON.stringify(card)) });
    replaceText(journalFile(temp, card.id), JSON.stringify(created) + '\n');
    stored.journal_head = created.sha;
    writeCardAtomic(cardFile(temp, card.id), stored);
    writeReport(temp, card.id);
    checkedPath(staging, 'report.md');
    try { fs.renameSync(staging, dir); }
    catch (e) { if (fs.existsSync(dir)) duplicate(); throw e; }
  } finally {
    fs.rmSync(temp, { force: true, recursive: true, maxRetries: 3 });
  }
  return { dir, cardFile: cardFile(root, card.id), journalFile: journalFile(root, card.id) };
}

// ---------- 日累计预算台账（1B-C3 后半） ----------
// <root>/work/.budget-daily.json：{ day: 'YYYY-MM-DD', cards: { <卡号>: <max_cny> } }。
// day 用本地日期（不是 UTC，避免晚上跨天错位）；跨天自动重置；原子写。
const localDay = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
// 真实日历回环（签收员 2026-12-02 裁定）：YYYY-MM-DD 拆开按本地时间建 Date，年 / 月 / 日三项读回来要等于原值（含闰年）。
// 只看形状会把 2026-02-30 这种手抄错的日期当成「昨天」，走进跨天重置把当天的账清零。
const isRealDay = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
};
function readBudget(root, today) {
  const f = budgetFile(root);
  // 5.4 终审 P1-1 + 复核 P1-B：fail-closed 要堵两条路——解析失败 AND 形状不对（合法 JSON 照样能坑闸）
  if (!fs.existsSync(f)) return { day: today, cards: {} };
  let j = null;
  try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {
    assert(false, 'E_BUDGET_OVER_CAP', `日累计台账存在但读不出（损坏）：${f}——请核对完整账目再派，勿丢弃当日记录`);
  }
  // day 的四条路（签收员 2026-12-02 18:09 §三.1）：不是真实日期 → 拒；未来日期 → 拒；合法过去日期 → 跨天重置；今天 → 往下走。
  // 形状残缺一律拒（静默清零等于白送额度）。拒 = 这里 assert 抛错，台账一个字节不动。
  if (j && typeof j.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.day)) {
    assert(isRealDay(j.day), 'E_BUDGET_OVER_CAP', `日累计台账的 day 不是真实日期（${j.day}）：${f}——请核对完整账目再派，勿丢弃当日记录`);
    assert(j.day <= today, 'E_BUDGET_OVER_CAP', `日累计台账的 day 是未来日期（${j.day} 晚于今天 ${today}）：${f}——请核对完整账目再派，勿丢弃当日记录`);
    if (j.day !== today) return { day: today, cards: {}, rolled: true };
  }
  const bad = () => assert(false, 'E_BUDGET_OVER_CAP', `日累计台账形状不对（day/cards 不是约定结构）：${f}——请核对完整账目再派，勿丢弃当日记录`);
  if (!j || !isText(j.day) || !/^\d{4}-\d{2}-\d{2}$/.test(j.day) || !j.cards || typeof j.cards !== 'object' || Array.isArray(j.cards)) bad();
  for (const [k, v] of Object.entries(j.cards)) {
    if (!/^[A-Za-z0-9._-]+$/.test(k) || typeof v !== 'number' || !Number.isFinite(v) || v < 0) bad();
  }
  const sum = dailyTotal(Object.values(j.cards));
  assert(sum.withinCap, 'E_BUDGET_OVER_CAP',
    `台账本身已超日上限（累计 ¥${sum.text} > ¥${DAY_CAP_CNY}）：${f}——有人绕过闸写的账，先人工盘再派`);
  return { day: j.day, cards: j.cards };
}

export function recoverWork(root, id, { by, expected } = {}) {
  assert(isReviewer(by), 'E_NEED_APPROVAL', '只能由中间复核人确认本地恢复');
  return mutate(root, id, () => {
    const resume = () => resumeLocal(root, id, expected, verifyJournal);
    const completed = recoveryInfo(root, id)?.kind === 'delivery' ?
      insidePublishedProject(root, readCardFile(cardFile(root, id)), resume) : resume();
    writeReport(root, id);
    return { id, completed, status: readWork(root, id).card.status };
  }, { recover: true });
}

function requestPlan(root, id, card, mode) {
  if (mode === 'manual') return null;
  const copies = materialCopies(workDir(root, id), card);
  if (mode === 'demo') return prepareRequest(card, copies);
  assert(mode === 'live' && card.source?.kind === 'project-task-v1', 'E_STATE', '实际执行必须关联有效项目任务');
  const lines = loadLocalLines();
  const plan = prepareRequest(card, copies, lines);
  confirmedTarget(plan, lines);
  return plan;
}

export function previewDispatch(root, id) {
  assert(!recoveryInfo(root, id) && !lockInfo(root), 'E_STATE', '本地记录正写入或尚未恢复，请稍后再预览');
  const card = readChecked(root, id);
  const mode = executionMode(card);
  checkSeat(card.seat, { offline: mode === 'demo' });
  return withCurrentSource(root, card, () => {
    const plan = requestPlan(root, id, card, mode);
    assert(readWork(root, id).card.journal_head === card.journal_head, 'E_STATE', '卡片已变化，请重新预览');
    return { id, mode, head: card.journal_head, plan, card };
  });
}

function dispatchSummary(card, reused) {
  const a = card.attempts.at(-1);
  return { id: card.id, attempt_id: a.id, mode: a.mode, phase: a.phase, status: card.status, synthetic: a.synthetic, reused };
}

// Match a repeated click only to the same approval and the same revision.
// A retry always has a new approved_head, even when the text is identical.
export async function executeWork(root, id, { by, mode, expectedHead, planSha256, note = '' } = {}) {
  const prepared = mutate(root, id, () => {
    const card = readChecked(root, id);
    assert(['demo', 'live'].includes(mode) && mode === executionMode(card), 'E_STATE', '必须明确选择与本卡一致的派发方式');
    assert(isText(expectedHead) && isText(planSha256), 'E_STATE', '先核对当前卡片和请求预览');
    assert(card.status === 'approved' || card.current_attempt_id, 'E_STATE', '本卡还没有获得批准');
    assert(isReviewer(by) && by === card.approved_by, 'E_NEED_APPROVAL', '派活人必须是本次批卡人');
    assert(card.approved_request_sha256 === planSha256, 'E_STATE', '请重新核对已批准的请求摘要');
    if (card.current_attempt_id) {
      const a = card.attempts.at(-1);
      assert(a.id === card.current_attempt_id && !a.archived && a.by === by && a.mode === mode &&
        a.request_sha256 === planSha256 && (expectedHead === a.approved_head || expectedHead === card.journal_head),
        'E_STATE', '这次操作与已有尝试不符，不会重复派发');
      const dir = workDir(root, id);
      if (!a.output_sha256) requireEmptyOut(dir);
      else assert(currentOutput(dir, card, a) === a.output_sha256, 'E_RESULT_SHAPE', '生成的回件内容已变化');
      return dispatchSummary(card, true);
    }
    assert(card.journal_head === expectedHead, 'E_STATE', '确认过程中卡片已变化，请重新核对');
    const ticket = advance(root, id, 'dispatched', { by, note, expectedHead, planSha256 }, MUTATE);
    if (mode === 'live') return ticket;
    return dispatchSummary(readChecked(root, id), false);
  });
  if (!prepared.plan) return prepared;
  const { plan, attemptId } = prepared;
  let result;
  try {
    const response = await callModel({ taskPlan: plan });
    result = classifyReply(plan, response);
  } catch { result = unresolvedResponse(); }
  // Retry only a busy local lock, never an external call or a partial commit.
  for (let wait = 0; ; wait++) {
    let entered = false;
    try {
      return mutate(root, id, () => {
        entered = true;
        return finishResponse(root, id, attemptId, result, 'system');
      });
    } catch (e) {
      if (entered || e.code !== 'E_STATE' || wait >= 120 || recoveryInfo(root, id)) throw e;
      await delay(25);
    }
  }
}

function currentOutput(dir, card, attempt) {
  if (attempt.phase === 'failed' || attempt.phase === 'unresolved') {
    return sha(JSON.stringify(snapshotFiles(checkedPath(dir, 'out', { kind: 'dir' }))));
  }
  return readReceipt(dir, card).sha256;
}

function finishResponse(root, id, attemptId, result, by) {
  const before = sha(fs.readFileSync(cardFile(root, id)));
  const card = readChecked(root, id, { checkCopies: false });
  const { reply, event } = registerReply(card, attemptId, result, by, new Date().toISOString());
  const record = prepareRecord(root, id, { ...event, snapshot: stateHash(card) });
  commitLocal(root, id, card, record, verifyJournal, { before, reply });
  writeReport(root, id);
  return dispatchSummary(card, false);
}

export function settleAttempt(root, id, details = {}) {
  assert(isReviewer(details.by), 'E_NEED_APPROVAL', '须由中间复核人核对发出状态和用量');
  return mutate(root, id, () => {
    const card = readChecked(root, id, { checkCopies: false });
    const result = reconcile(card, details);
    return finishResponse(root, id, details.attemptId, result, details.by);
  });
}

// Scan physical task directories under the same lock as the reservation.
// listWorks is a display helper and deliberately skips damaged cards.
function todayReservations(root, id, current, day) {
  const dir = checkedPath(root, 'work', { kind: 'dir' });
  const rows = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const key = entry.name;
    if (key.startsWith('.') || entry.isFile()) continue;
    try {
      assert(entry.isDirectory() && !entry.isSymbolicLink(), 'E_STATE', '无效任务目录');
      let item = current, entries;
      if (key === id) {
        // readChecked already checked this card inside the current write lock.
        entries = readJournal(root, id);
      } else {
        const folder = checkedPath(dir, key, { kind: 'dir' });
        if (!['card.json', 'journal.jsonl'].some(f => fs.lstatSync(path.join(folder, f), { throwIfNoEntry: false }))) continue;
        taskId(key);
        item = readCardFile(checkedPath(folder, 'card.json'));
        const file = checkedPath(folder, 'journal.jsonl');
        entries = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
        assert(verifyEntries(key, item, entries).ok, 'E_STATE', '任务记录异常');
      }
      const sent = entries.filter(e => e.kind === 'transition' && e.to === 'dispatched');
      const attempts = item.attempts ?? [];
      assert(sent.length === attempts.length, 'E_STATE', '派发次数不符');
      let live;
      for (const [index, e] of sent.entries()) {
        const a = attempts[index];
        // Before the demo mode was added only the attempt stored the mode.
        // Only an absent field can identify that older manual format.
        const recorded = Object.hasOwn(e, 'mode') ? e.mode : 'manual';
        assert(a.id === e.attempt_id && a.at === e.at && a.mode === recorded &&
          isRealDay(a.day) && a.day <= day && ['demo', 'manual', 'live'].includes(a.mode), 'E_STATE', '派发记录不符');
        if (a.mode === 'demo' || a.day !== day) continue;
        const amount = a.budget.max_cny;
        assert(Number.isFinite(amount) && amount > 0 && amount === item.budget.max_cny,
          'E_STATE', '派发预留与卡片不一致');
        if (a.mode === 'live') {
          if (live) {
            const retained = previousRow(live);
            assert(!rows.has(retained), 'E_STATE', '重复的实际尝试号');
            rows.set(retained, amount);
          }
          live = a;
        }
        rows.set(key, amount);
      }
    } catch {
      assert(false, 'E_BUDGET_OVER_CAP', '无法核对当天累计，请先检查工作目录下的卡片和派发日志：' + key);
    }
  }
  return rows;
}

// A leading dot cannot be used in a card id. Preserve every earlier live
// attempt separately, even if no invoice or answer has arrived yet.
function previousRow(attempt) {
  assert(attempt?.mode === 'live' && /^[a-f0-9-]{36}$/.test(attempt.id), 'E_BUDGET_OVER_CAP', '找不到上次实际派发的预留');
  return '.prior-' + attempt.id;
}

function reserveBudget(root, id, card, at, how) {
  const was = ledgerFingerprint(root);
  const { rolled = false, ...ledger } = readBudget(root, localDay(new Date(at)));
  const records = todayReservations(root, id, card, ledger.day);
  const mismatch = '当天累计与派发记录不符，请对照卡号、预留和日期，找回完整账目后再派';
  // A same-day replacement must have its own prior attempt. An unrelated or
  // orphaned row is never permission to offset a new card's reservation.
  assert(!Object.hasOwn(ledger.cards, id) || records.has(id), 'E_BUDGET_OVER_CAP', mismatch);
  const amounts = new Map(Object.entries(ledger.cards));
  for (const [key, amount] of records) {
    assert(rolled || amounts.get(key) === amount, 'E_BUDGET_OVER_CAP', mismatch);
    // v6 resets an older daily file. An older backup cannot erase evidence
    // of today's actual attempts from the independent upper-limit check.
    amounts.set(key, amount);
    if (rolled) ledger.cards[key] = amount;
  }
  if (how === 'live' && records.has(id)) {
    const prior = previousRow(card.attempts.at(-1));
    assert(!amounts.has(prior), 'E_BUDGET_OVER_CAP', mismatch);
    amounts.set(prior, records.get(id));
    ledger.cards[prior] = records.get(id);
  }
  amounts.delete(id);
  const mc = card.budget.max_cny;
  const proposed = dailyTotal([...amounts.values(), mc]);
  assert(proposed.withinCap, 'E_BUDGET_OVER_CAP',
    '当天累计 ¥' + dailyTotal(amounts.values()).text + ' + 本卡 ¥' + mc + ' > ¥' + DAY_CAP_CNY + '，拒派（同一卡手工重派按替换计）');
  ledger.cards[id] = mc;
  return { was, next: ledger };
}

export function previewCandidate(root, id) {
  assert(!recoveryInfo(root, id) && !lockInfo(root), 'E_STATE', '本地记录未完成，请先核对 task show');
  const card = readChecked(root, id);
  assert(['verified', 'applied'].includes(card.status) && card.candidate, 'E_STATE', '本卡没有可供复核的候选文件');
  return withCurrentSource(root, card, () => {
    const item = candidateReview(workDir(root, id), card);
    assert(verifyJournal(root, id).ok && readWork(root, id).card.journal_head === item.head &&
      !recoveryInfo(root, id) && !lockInfo(root), 'E_STATE', '复核时卡片已变化，请重新查看');
    return item;
  });
}

// Count only already-authorized, unfinished deliveries. A read-only preview
// does not reserve a number. Recompute this under the work and project locks.
function reservedDeliveries(root, card) {
  const dir = checkedPath(root, 'work', { kind: 'dir' });
  const keys = new Set();
  for (const child of fs.readdirSync(dir, { withFileTypes: true })) {
    const id = child.name;
    if (id === card.id || id.startsWith('.') || child.isFile()) continue;
    assert(child.isDirectory() && !child.isSymbolicLink(), 'E_STATE', '任务目录异常，无法核对待交付编号');
    const location = checkedPath(dir, id, { kind: 'dir' });
    if (!fs.lstatSync(path.join(location, 'card.json'), { throwIfNoEntry: false })) continue;
    const old = readCardFile(checkedPath(location, 'card.json'));
    if (old.source?.project !== card.source.project || old.final?.decision !== 'accept' || old.delivery) continue;
    assert(verifyJournal(root, id).ok, 'E_STATE', '另有待交付记录不完整，先核对 ' + id);
    const key = approvedPlan(old).target.id;
    assert(!keys.has(key), 'E_STATE', '已有两张卡占用同一交付编号，请先核对原记录');
    keys.add(key);
  }
  return keys;
}

export function previewDelivery(root, id, { version } = {}) {
  assert(!lockInfo(root) && !recoveryInfo(root, id), 'E_STATE', '本地写入未结束，先查看任务状态');
  const card = readChecked(root, id);
  reviewedProject(card);
  return withCurrentSource(root, card, dir => {
    const proposal = deliveryPlan(root, dir, card, version, reservedDeliveries(root, card));
    assert(verifyJournal(root, id).ok && readWork(root, id).card.journal_head === card.journal_head &&
      !lockInfo(root) && !recoveryInfo(root, id), 'E_STATE', '预览期间任务已变动，请核对后重新查看');
    return proposal;
  });
}

// Persist only a decision here. An interrupted commit may finish this record,
// never publish a handoff, sign a milestone, run a command or call a model.
export function decideDelivery(root, id, details = {}) {
  return mutate(root, id, () => {
    const before = sha(fs.readFileSync(cardFile(root, id)));
    const card = readChecked(root, id, { checkCopies: details.decision !== 'return' });
    assert(verifyJournal(root, id).ok, 'E_STATE', '最终确认需要完整的任务日志');
    finalInput(card, details);
    const save = proposal => {
      const event = saveDecision(card, details, proposal);
      const record = prepareRecord(root, id, { ...event, snapshot: stateHash(card) });
      commitLocal(root, id, card, record, verifyJournal, { before });
      writeReport(root, id);
      return card.final;
    };
    if (details.decision === 'return') return save(null);
    return withCurrentSource(root, card, dir =>
      save(deliveryPlan(root, dir, card, details.version, reservedDeliveries(root, card))));
  });
}

// The only authorization for publication is the exact recorded final
// decision. The work lock is taken before the project lock on every path.
function authorizedCard(root, id) {
  const card = readChecked(root, id);
  assert(verifyJournal(root, id).ok, 'E_STATE', '交付要求完整的任务日志');
  approvedPlan(card);
  const entries = readJournal(root, id);
  const log = entries.filter(e => e.kind === 'final');
  const prior = log[0];
  const { delivery, ...authorized } = card;
  assert(log.length === 1 && prior.decision === 'accept' && prior.by === '验收人' &&
    prior.prev === card.final.head && prior.decision_sha256 === sha(JSON.stringify(card.final)) &&
    prior.snapshot === stateHash(authorized), 'E_NEED_FINAL_APPROVAL', '没有匹配的最终放行日志');
  const delivered = entries.filter(e => e.kind === 'delivery');
  if (delivery) {
    assert(delivered.length === 1 && delivered[0].prev === prior.sha &&
      delivered[0].delivery_sha256 === delivery.sha256 && card.journal_head === delivered[0].sha,
      'E_STATE', '交付回执与任务日志不符');
  } else assert(!delivered.length && card.journal_head === prior.sha, 'E_STATE', '已有未核对的交付记录');
  return card;
}

export function deliveryReceipt(root, id) {
  assert(!lockInfo(root) && !recoveryInfo(root, id), 'E_STATE', '本地记录未完成，请先核对 task show');
  const card = authorizedCard(root, id);
  assert(card.delivery, 'E_STATE', '尚未完成交付登记，请核对 task show');
  return readPublished(root, card);
}

export function archiveDelivery(root, id) {
  return mutate(root, id, () => {
    const before = sha(fs.readFileSync(cardFile(root, id)));
    const card = authorizedCard(root, id);
    if (card.delivery) return { reused: true, receipt: readPublished(root, card) };
    return withDeliverySource(root, card, projectDir => {
      card.delivery = publishApproved(root, card, projectDir);
      const record = prepareRecord(root, id, {
        kind: 'delivery', by: 'system', attempt_id: card.current_attempt_id,
        delivery_sha256: card.delivery.sha256, event_sha256: card.delivery.event_sha256,
        decision_sha256: card.delivery.decision_sha256, snapshot: stateHash(card),
      });
      commitLocal(root, id, card, record, verifyJournal, { before });
      writeReport(root, id);
      return { reused: false, receipt: card.delivery };
    });
  });
}

export function transition(root, id, to, { by, note = '', expectedHead, planSha256, candidateSha256 } = {}) {
  return mutate(root, id, () => {
    if (expectedHead !== undefined) assert(readWork(root, id).card.journal_head === expectedHead,
      'E_STATE', '确认过程中卡片已变化，请重新核对');
    return advance(root, id, to, { by, note, expectedHead, planSha256, candidateSha256 });
  });
}

function advance(root, id, to, { by, note = '', receipt, verification, unlock = false, expectedHead, planSha256, candidateSha256 }, mode) {
  const before = sha(fs.readFileSync(cardFile(root, id)));
  const card = readChecked(root, id, { checkCopies: to !== 'failed' && to !== 'rejected' });
  const from = card.status;
  const internal = mode === MUTATE;
  const unlocking = internal && unlock && from === 'failed-locked' && to === 'draft';
  assert(unlocking || (NEXT[from] ?? []).includes(to), 'E_STATE', '不允许 ' + from + ' → ' + to +
    (from === 'failed-locked' ? '，须先由复核人解锁' : ''));
  assert(internal || !['collected', 'verified'].includes(to), 'E_STATE', '必须实际收件、验收，不能直接标记为已完成');
  assert(typeof note === 'string' && (by === undefined || typeof by === 'string'), 'E_CARD_INVALID', '署名和说明必须为文本');
  const at = new Date().toISOString();
  const revision = readJournal(root, id)[0].revision_sha256;
  const dir = workDir(root, id);
  let attempt = card.current_attempt_id ? card.attempts?.at(-1) : null;
  if (card.current_attempt_id) assert(attempt?.id === card.current_attempt_id && !attempt.archived,
    'E_STATE', '找不到本次尝试，请核对派发日志');
  assert(!needsReview(attempt), 'E_STATE', '有可能已经发出。核对 task show 及服务方记录后运行 task settle，不能直接重派或改状态');
  let archive;
  if (to === 'draft') {
    assert(isReviewer(by), 'E_NEED_APPROVAL', '失败后需由复核人明确批准新尝试');
    if (attempt) {
      archive = archivePlan(dir, attempt);
      attempt.archived = { at, by, files: archive.files, sha256: archive.sha256 };
    }
    for (const field of ['approved_by', 'approved_at', 'approved_request_sha256', 'dispatched_to', 'receipt', 'verification', 'candidate', 'review', 'current_attempt_id']) delete card[field];
  }
  if (to === 'rejected' && !internal) {
    assert(isReviewer(by) && isText(note), 'E_NEED_APPROVAL', '退回需要复核人及具体原因');
  }
  let plan, reply;
  const how = executionMode(card);
  if (to === 'approved' || to === 'dispatched') {
    checkSeat(card.seat, { offline: how === 'demo' });
    if (how !== 'manual') {
      assert(to === 'approved' || internal, 'E_STATE', '自动生成的请求不能走手工登记入口');
      plan = requestPlan(root, id, card, how);
      assert(expectedHead === card.journal_head && planSha256 === plan.sha256, 'E_STATE', '卡片或预览与所确认的版本不符');
      if (to === 'approved') card.approved_request_sha256 = plan.sha256;
      else assert(card.approved_request_sha256 === plan.sha256, 'E_STATE', '派发预览与批准时不同');
    }
  }
  if (to === 'approved') {
    assert(isReviewer(by), 'E_NEED_APPROVAL', '中间复核人只能为复核甲或复核乙');
    assert(!sameAuthor(card.created_by, by), 'E_NEED_APPROVAL', '发卡人不能批自己的卡');
    card.approved_by = by;
    card.approved_at = at;
  }
  let pendingLedger = null;
  if (to === 'dispatched') {
    const approved = card.approvals.at(-1);
    assert(approved?.to === 'approved' && approved.by === card.approved_by && approved.at === card.approved_at &&
      by === approved.by && isReviewer(by), 'E_NEED_APPROVAL', '派活人必须是本次批卡人');
    requireEmptyOut(dir);
    card.dispatched_to = by;
    if (how === 'live') checkTaskTransport(plan);
    if (how !== 'demo') pendingLedger = reserveBudget(root, id, card, at, how);
    attempt = { id: crypto.randomUUID(), number: (card.attempts?.length ?? 0) + 1,
      mode: how, at, by, day: pendingLedger?.next.day ?? localDay(), revision_sha256: revision,
      approved_head: card.journal_head, budget: { ...card.budget }, status: 'dispatched' };
    if (how === 'live') markSending(attempt, plan);
    if (how === 'demo') {
      const result = classifyReply(plan, demoReply(plan));
      assert(result.state === 'ready' && result.synthetic, 'E_RESULT_SHAPE', '演练回件未通过检查');
      reply = readyOutput(result.value);
      Object.assign(attempt, { phase: 'ready', synthetic: true, usage: null,
        request_sha256: plan.sha256, output_sha256: outputDigest(reply) });
    }
    card.current_attempt_id = attempt.id;
    (card.attempts ??= []).push(attempt);
  }
  if (to === 'collected') {
    assert(attempt, 'E_STATE', '历史派发没有尝试号，不能把已有文件当作本次回包');
    if (attempt.mode !== 'manual') {
      assert(attempt.phase === 'ready' && attempt.output_sha256 === receipt.sha256, 'E_RESULT_SHAPE',
        '收到的文件与本次生成的回件不同，请保留原件并核对');
    }
    card.receipt = { attempt_id: attempt.id, files: receipt.files, sha256: receipt.sha256 };
  }
  if (to === 'verified') {
    verifyReceipt(workDir(root, id), card);
    card.verification = { at, attempt_id: attempt.id, sha256: card.receipt.sha256, results: verification };
    card.candidate = buildCandidate(dir, card).record;
  }
  if (to === 'applied') {
    assert(isReviewer(by) && by !== card.dispatched_to, 'E_NEED_APPLY_APPROVAL', '落地复核人必须与批卡人分开');
    verifyReceipt(workDir(root, id), card);
    assert(card.verification?.sha256 === card.receipt.sha256, 'E_STATE', '缺少对应产物的验收记录');
    assert(card.candidate && (candidateSha256 === undefined || candidateSha256 === card.candidate.sha256),
      'E_NEED_APPLY_APPROVAL', '未找到所核对的候选包或摘要已变化，请先核对候选');
    const { record } = verifiedCandidate(dir, card);
    card.review = { by, at, attempt_id: attempt.id, candidate_sha256: record.sha256, receipt_sha256: card.receipt.sha256 };
  }
  let realTo = to;
  if (to === 'failed') realTo = addFailure(card, attempt, { at, by, note });
  if (attempt && to !== 'draft') {
    attempt.status = realTo;
    if (to === 'collected') attempt.receipt = card.receipt;
    if (to === 'verified') {
      attempt.verification = card.verification;
      attempt.candidate = card.candidate;
    }
    if (to === 'failed') attempt.status = 'failed';
    if (to === 'rejected') attempt.rejected = { at, by, note };
  }
  card.status = realTo;
  const entry = { to: realTo, by: by ?? '', at, note, attempt_id: attempt?.id,
    ...(['verified', 'applied'].includes(to) ? { candidate_sha256: card.candidate.sha256 } : {}) };
  card.approvals.push(entry);
  const record = prepareRecord(root, id, { kind: 'transition', from, ...entry, revision_sha256: revision,
    mode: how, request_sha256: plan?.sha256, output_sha256: reply ? attempt.output_sha256 : undefined,
    receipt_sha256: card.receipt?.sha256, snapshot: stateHash(card) });
  const save = () => commitLocal(root, id, card, record, verifyJournal, { before, budget: pendingLedger, archive, reply });
  if (['approved', 'dispatched', 'applied'].includes(to)) withCurrentSource(root, card, save);
  else save();
  writeReport(root, id);
  if (how === 'live' && to === 'dispatched') return { plan, attemptId: attempt.id };
  return realTo;
}

export function unlock(root, id, { by, expectedHead } = {}) {
  return mutate(root, id, () => {
    const card = readChecked(root, id);
    assert(expectedHead === undefined || card.journal_head === expectedHead, 'E_STATE', '解锁前卡片发生变化，请重新核对');
    assert(card.status === 'failed-locked', 'E_STATE', '只有 failed-locked 能解锁');
    return advance(root, id, 'draft', { by, note: '人工解锁', unlock: true }, MUTATE);
  });
}

export function collectResult(root, id) {
  return mutate(root, id, () => {
    const card = readChecked(root, id);
    assert(card.status === 'dispatched', 'E_STATE', '仅在已派活、未收件时可收件');
    assert(!needsReview(card.attempts?.at(-1)), 'E_STATE', '本次请求尚无确定结果，先核对发出状态与服务方用量');
    const receipt = readReceipt(workDir(root, id), card);
    advance(root, id, 'collected', { by: 'system', note: '核对结论、结构及材料后收件', receipt }, MUTATE);
    return receipt.value;
  });
}

// ---------- 验收命令 ----------
function noteEvent(root, id, event) {
  const before = sha(fs.readFileSync(cardFile(root, id)));
  const card = readChecked(root, id, { checkCopies: false });
  const record = prepareRecord(root, id, { ...event, attempt_id: card.current_attempt_id });
  return commitLocal(root, id, card, record, verifyJournal, { before });
}

function reviewContext(root, id) {
  const card = readChecked(root, id);
  assert(card.status === 'collected', 'E_STATE', '先用 task collect 收件，只有已收件任务才能验收');
  const dir = workDir(root, id);
  verifyReceipt(dir, card);
  const journal = readJournal(root, id);
  const at = journal.findLastIndex(e => e.kind === 'transition' && e.to === 'collected');
  assert(at >= 0, 'E_CARD_INVALID', '缺少收件记录');
  return { dir, card, events: journal.slice(at + 1), received: journal[at].sha };
}

function checkNewVerification(events) {
  // Once any script has started for this receipt, a new interpreter or
  // environment is not permission to begin the sequence a second time.
  assert(!events.some(e => e.kind === 'script-start'), 'E_STATE',
    '本次收件已有脚本启动记录，禁止重跑或重新批准。请核对记录，必要时退回后另建卡');
}

function unusedTicket(events, plan) {
  return events.find(e => e.kind === 'script-approval' && e.plan.sha256 === plan.sha256);
}

export function inspectScript(root, id, index) {
  const { dir, card } = reviewContext(root, id);
  const plan = commandPlan(dir, card, index);
  assert(plan.script_sha256, 'E_CMD_DENIED', '这里只能单独批准 node 脚本');
  return plan;
}

export function approveScript(root, id, { index, by, sha256 } = {}) {
  return mutate(root, id, () => {
    const { dir, card, events, received } = reviewContext(root, id);
    checkNewVerification(events);
    assert(isReviewer(by) && by !== card.dispatched_to, 'E_NEED_APPLY_APPROVAL', '脚本必须由另一位复核人另行批准');
    const plan = commandPlan(dir, card, index);
    assert(plan.script_sha256 && sha256 === plan.sha256, 'E_NEED_APPLY_APPROVAL', '请先核对本次脚本、参数、环境和输入摘要');
    assert(!unusedTicket(events, plan),
      'E_STATE', '本次脚本已获批准或已经执行，不能重复授权');
    const saved = noteEvent(root, id, { kind: 'script-approval', by, plan, received });
    writeReport(root, id);
    return saved;
  });
}

export function runVerify(root, id) {
  return mutate(root, id, () => {
    const { dir, card, events, received } = reviewContext(root, id);
    checkNewVerification(events);
    const results = [];
    const failed = reason => advance(root, id, 'failed', { by: 'system', note: reason }, MUTATE);
    try {
      // Check the entire list before the first command. No partial launch on a missing permission.
      const queue = card.verify_commands.map((_, index) => {
        const plan = commandPlan(dir, card, index);
        const ticket = plan.script_sha256 && unusedTicket(events, plan);
        assert(!plan.script_sha256 || ticket, 'E_NEED_APPLY_APPROVAL', '第 ' + (index + 1) + ' 条脚本尚未单独批准，请先运行 task approve-script');
        return { plan, ticket };
      });
      if (!queue.length && !events.some(e => e.kind === 'verify' && e.skipped && e.received === received)) {
        noteEvent(root, id, { kind: 'verify', skipped: true, received });
      }
      for (const { plan, ticket } of queue) {
        verifyReceipt(dir, card);
        assert(commandPlan(dir, card, plan.index).sha256 === plan.sha256, 'E_CMD_DENIED', '验收上下文已经变化');
        const started = ticket ? noteEvent(root, id, { kind: 'script-start', approval: ticket.sha, received, plan_sha256: plan.sha256 }) : null;
        const record = runCommand(plan);
        noteEvent(root, id, { kind: 'verify', started, received, ...record });
        results.push(record);
        if (record.status !== 0) {
          advance(root, id, 'rejected', { by: 'system', note: '验收命令失败：' + record.argv.join(' ') }, MUTATE);
          return { ok: false, results };
        }
        verifyReceipt(dir, card);
      }
      advance(root, id, 'verified', { by: 'system', note: results.length ? '验收命令全过' : '结构与材料已核，无额外命令', verification: results }, MUTATE);
      return { ok: true, results };
    } catch (e) {
      if (e.code === 'E_CMD_DENIED' || (['E_MATERIAL_DRIFT', 'E_RESULT_SHAPE'].includes(e.code) && results.length)) failed(e.message);
      throw e;
    }
  });
}

// ---------- 人读报告（1B-L2） ----------
// 每次 createWork / transition / runVerify / collectResult 收尾重写 work/<卡号>/report.md。
// 纯文本拼接，不引模板引擎；这文件是给人看的快照，链和账以 journal / card.json / 台账为准。
function writeReport(root, id) {
  // 5.4 终审 P1-2：这是人读快照，不是账本——写失败（磁盘满/权限）不把已提交的主流程带挂
  try {
    const cf = cardFile(root, id);
    if (!fs.existsSync(cf)) return;
    const card = readCardFile(cf);
    const journal = readJournal(root, id, { allowPartial: false });
    assert(verifyEntries(id, card, journal).ok,
      'E_STATE', '记录尚未写完，暂不更新报告');
    replaceText(fileIn(root, id, 'report.md'), renderTaskReport(card, journal, reviewPair(card)));
  } catch (e) {
    // 报告写失败不挡主流程（5.4 终审 P1-2），但不许零信号（复核 P2-C）——report.md 停在旧状态会骗人
    process.emitWarning(`report.md 没写成（${id} 停在旧快照）：${e?.message ?? e}`);
  }
}

// ---------- 查询 ----------
// A valid journal alone does not prove archived bytes still match.
export function auditWork(root, id) {
  const problem = reason => ({ ok: false, count: 0, issues: [{ id, reason }] });
  const v = verifyJournal(root, id);
  if (!v.ok) return problem('日志未通过核对，' + v.reason);
  const pending = recoveryInfo(root, id);
  if (pending) return problem('任务 ' + pending.id + ' 的本地写入未完成，先核对再恢复');
  const dir = workDir(root, id);
  const { card } = readWork(root, id);
  const audit = auditArchives(dir, card);
  if (card.delivery) {
    try {
      const receipt = readPublished(root, authorizedCard(root, id));
      audit.delivery = { id: receipt.target.id, sha256: receipt.sha256 };
    } catch {
      audit.ok = false;
      audit.issues.push({ id, reason: '最终决定、交付物、项目登记或回执未通过核对' });
    }
  } else if (card.final?.decision === 'accept') {
    try {
      const current = authorizedCard(root, id);
      withDeliverySource(root, current, dir => inspectApproved(root, current, dir));
      audit.pendingDelivery = current.final.plan.target.id;
    } catch {
      audit.ok = false;
      audit.issues.push({ id, reason: '放行后的来源、暂存文件或登记现场发生变化，请核对后再移交' });
    }
  }
  for (const a of card.attempts ?? []) {
    if (!a.candidate) continue;
    try { candidatePath(dir, a); }
    catch {
      audit.ok = false;
      audit.issues.push({ id: a.id, reason: '候选包缺失、路径异常或与原摘要不符' });
    }
  }
  const current = card.attempts?.at(-1);
  const expected = current?.output_sha256 ?? current?.receipt?.sha256;
  if (card.current_attempt_id && needsReview(current)) {
    audit.unsettled = { id: current.id, phase: current.phase };
    if (current.phase === 'sending') {
      try { requireEmptyOut(dir); }
      catch {
        audit.ok = false;
        audit.issues.push({ id: current.id, reason: '派发待定时出现未登记的回件，请保留现场' });
      }
    }
  }
  if (card.current_attempt_id && expected) {
    let valid = false;
    try {
      const got = currentOutput(dir, card, current);
      valid = got === expected && (!current.receipt || got === current.receipt.sha256);
    } catch {}
    if (!valid) {
      audit.ok = false;
      audit.issues.push({ id: current.id, reason: current.output_sha256 ? '本次回件与生成记录不符' : '本次回件与收件记录不符' });
    }
  }
  return audit;
}

export function listWorks(root) {
  const d = checkedPath(root, 'work', { kind: 'dir', missing: true });
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => {
      try {
        const c = JSON.parse(fs.readFileSync(cardFile(root, e.name), 'utf8'));
        if (c.id !== e.name) return null;
        return { id: c.id, status: c.status ?? 'draft', question: c.question,
          ...(['demo', 'live'].includes(c.execution?.mode) ? { mode: c.execution.mode } : {}),
          ...(c.execution?.mode === 'live' && c.current_attempt_id ? { phase: c.attempts?.at(-1)?.phase } : {}) };
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function readWork(root, id) {
  const cf = cardFile(root, id);
  assert(fs.existsSync(cf), 'E_CARD_INVALID', `没有这张卡：${workDir(root, id)}`);
  const card = readCardFile(cf);
  return { card, journal: readJournal(root, id) };
}
