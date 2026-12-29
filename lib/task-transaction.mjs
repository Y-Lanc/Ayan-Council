// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

// Local write-ahead record. No commands, credentials, provider calls or
// absolute target names are serialized. The caller owns the work-root lock.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assert } from './error.mjs';
import { taskId, checkedPath, digest } from './task-paths.mjs';
import { snapshotFiles, verifyReceipt } from './task-receipt.mjs';
import { materialCopies } from './task-input.mjs';
import { replaceText } from './task-write.mjs';
import { replyStep } from './task-output.mjs';
import { approvedPlan, reviewedProject } from './task-final.mjs';
import { checkPublished } from './task-archive.mjs';
import { candidateStep, candidatePath, verifiedCandidate } from './task-candidate.mjs';

const code = 'E_STATE';
const state = (ok, message = '中断现场与记录不符。保留现有文件，先核对卡、日志、旧包和账目') => assert(ok, code, message);
const json = value => JSON.stringify(value, null, 2);
const seal = value => json({ data: value, sha256: digest(JSON.stringify(value)) }) + '\n';
const pendingPath = root => checkedPath(root, 'work/.task-pending.json', { missing: true, code });
const ledgerPath = root => checkedPath(root, 'work/.budget-daily.json', { missing: true, code });
const dirOf = (root, id) => checkedPath(root, 'work/' + taskId(id), { kind: 'dir', code });
const fingerprint = file => fs.existsSync(file) ? digest(fs.readFileSync(file)) : null;
const conflict = '已有未完成的本地写入，请核对后运行 task recover，不能重新派发';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const ledgerFingerprint = root => fingerprint(ledgerPath(root));

function readPending(root) {
  const file = pendingPath(root);
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file);
  let data;
  try { data = JSON.parse(raw.toString('utf8')).data; } catch { state(false); }
  state(data?.version === 1 && uuid.test(data.token) && data.card?.id === data.id &&
    raw.equals(Buffer.from(seal(data))), '待完成记录不完整或被改动。保留现场，不会覆盖现有文件');
  return { data, sha256: digest(raw) };
}

export function recoveryInfo(root, id) {
  dirOf(root, id);
  const entry = readPending(root);
  if (!entry) return null;
  const { data: d, sha256 } = entry;
  return { id: d.id, at: d.record.at, kind: d.record.kind, from: d.record.from, to: d.record.to,
    by: d.record.by, attempt_id: d.record.attempt_id, reserved: d.budget?.next.cards[d.id],
    archive: d.archive?.id, output_sha256: d.record.output_sha256,
    candidate_sha256: d.record.candidate_sha256, decision: d.record.decision,
    proposal_sha256: d.record.proposal_sha256, delivery_sha256: d.record.delivery_sha256, sha256 };
}

export function requireEmptyOut(dir) {
  const out = checkedPath(dir, 'out', { kind: 'dir', code });
  state(fs.readdirSync(out).length === 0, '派发前 out 已有内容，请先核对来源并另存。不能把旧包当作这次回件');
}

export function archivePlan(dir, attempt) {
  state(attempt?.status === 'failed' && uuid.test(attempt.id) && !attempt.archived);
  const out = checkedPath(dir, 'out', { kind: 'dir', code });
  const files = snapshotFiles(out, code);
  const archive = { id: attempt.id, files, sha256: digest(JSON.stringify(files)) };
  const folder = checkedPath(dir, 'attempts/' + attempt.id, { kind: 'dir', missing: true, code });
  state(!fs.existsSync(folder), '旧尝试已有封存目录，不能覆盖');
  return archive;
}

function archiveStep(dir, plan) {
  state(uuid.test(plan.id) && plan.sha256 === digest(JSON.stringify(plan.files)));
  const out = checkedPath(dir, 'out', { kind: 'dir', missing: true, code });
  const backup = checkedPath(dir, 'attempts/' + plan.id + '/out', { kind: 'dir', missing: true, code });
  const moved = fs.existsSync(backup);
  state(moved || fs.existsSync(out));
  const files = snapshotFiles(moved ? backup : out, code);
  state(digest(JSON.stringify(files)) === plan.sha256, '旧回包与重试前的清单不一致，不移动或覆盖');
  if (moved && fs.existsSync(out)) requireEmptyOut(dir);
  return () => {
    if (!moved) {
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      state(!fs.existsSync(backup));
      fs.renameSync(out, backup);
    }
    if (!fs.existsSync(out)) fs.mkdirSync(out);
    requireEmptyOut(dir);
  };
}

// Every file must be exactly its recorded old or new value. For an append,
// the one other safe case is a byte prefix of the planned line, even mid-UTF8.
function replaceStep(file, was, value) {
  const content = json(value);
  const current = fingerprint(file);
  const after = digest(content);
  state(current === was || current === after);
  return () => {
    if (current === after) return;
    state(fingerprint(file) === was);
    replaceText(file, content);
  };
}

function journalStep(file, d) {
  const bytes = fs.readFileSync(file);
  const { size, sha256 } = d.before.journal;
  state(Number.isSafeInteger(size) && size > 0 && size <= bytes.length);
  state(digest(bytes.subarray(0, size)) === sha256);
  const { sha, ...body } = d.record;
  state(d.card.journal_head === sha && sha === digest(body.prev + JSON.stringify(body)));
  const line = Buffer.from((bytes[size - 1] === 10 ? '' : '\n') + JSON.stringify(d.record) + '\n');
  const tail = bytes.subarray(size);
  state(tail.length <= line.length && tail.equals(line.subarray(0, tail.length)));
  return () => {
    if (tail.length === line.length) return;
    state(fs.readFileSync(file).equals(bytes));
    fs.appendFileSync(file, line.subarray(tail.length));
    const fd = fs.openSync(file, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  };
}

function steps(root, d, pending = false) {
  const dir = dirOf(root, d.id);
  const cf = checkedPath(dir, 'card.json', { code });
  const jf = checkedPath(dir, 'journal.jsonl', { code });
  const { record, card } = d;
  state(card.id === d.id && (!record.to || card.status === record.to));
  if (record.to && !['failed', 'failed-locked', 'rejected'].includes(record.to)) {
    materialCopies(dir, card);
    if (['collected', 'verified', 'applied'].includes(record.to)) verifyReceipt(dir, card);
  }
  const last = card.attempts?.at(-1);
  let candidate;
  if (['verified', 'applied'].includes(record.to) && (card.candidate || record.candidate_sha256)) {
    state(record.candidate_sha256 && card.candidate?.sha256 === record.candidate_sha256);
    if (record.to === 'verified') candidate = candidateStep(dir, card, { pending });
    else {
      state(card.review?.candidate_sha256 === record.candidate_sha256 && card.review.by === record.by);
      verifiedCandidate(dir, card);
    }
  }
  if (record.kind === 'delivery') {
    const receipt = checkPublished(root, card);
    state(record.delivery_sha256 === receipt.sha256 && record.decision_sha256 === receipt.decision_sha256 &&
      record.attempt_id === receipt.attempt_id && record.event_sha256 === receipt.event_sha256);
  }
  if (record.kind === 'final') {
    const f = card.final;
    reviewedProject(card);
    state(f?.by === '验收人' && f.by === record.by && f.at === record.at && f.note === record.note &&
      f.decision === record.decision && f.head === record.prev && f.attempt_id === record.attempt_id &&
      f.reviewed_sha256 === record.reviewed_sha256 && f.reviewed_sha256 === card.candidate.sha256 &&
      record.decision_sha256 === digest(JSON.stringify(f)));
    if (f.decision === 'accept') {
      approvedPlan(card);
      state(f.proposal_sha256 === record.proposal_sha256);
      verifiedCandidate(dir, card);
    } else state(f.decision === 'return' && f.note.trim() && !f.plan && !f.proposal_sha256);
  }
  if (record.to === 'dispatched') {
    state(record.attempt_id === last?.id && card.current_attempt_id === last.id);
    if (last.mode === 'demo') {
      state(d.reply && !d.budget && last.synthetic && last.phase === 'ready');
    } else {
      requireEmptyOut(dir);
      state(d.budget && !d.reply);
      if (last.mode === 'live') state(last.phase === 'sending' && last.request_sha256 === record.request_sha256);
    }
  }
  if (d.reply) {
    state(record.attempt_id === last?.id && last.id === card.current_attempt_id && !d.budget && !d.archive);
    state(record.output_sha256 === last.output_sha256 && (last.phase === 'ready') === Object.hasOwn(d.reply, 'result.json'));
    if (last.mode === 'demo') state(record.to === 'dispatched' && last.phase === 'ready');
    else {
      state(last.mode === 'live' && record.mode === 'live' && record.phase === last.phase);
      state(record.kind === 'response' ? ['ready', 'unresolved'].includes(last.phase) && !record.to :
        record.kind === 'transition' && ['failed', 'failed-locked'].includes(record.to) && last.phase === 'failed');
    }
  }
  if (record.settlement && !d.reply) {
    const out = checkedPath(dir, 'out', { kind: 'dir', code });
    state(last.id === card.current_attempt_id && last.output_sha256 === digest(JSON.stringify(snapshotFiles(out, code))));
  }
  if (d.archive) state(record.to === 'draft' && card.attempts.at(-1).id === d.archive.id);
  return [
    candidate,
    d.archive && archiveStep(dir, d.archive),
    d.reply && replyStep(dir, d.reply, last.output_sha256),
    d.budget && replaceStep(ledgerPath(root), d.budget.was, d.budget.next),
    journalStep(jf, d),
    replaceStep(cf, d.before.card, card),
  ].filter(Boolean);
}

function finish(root, id, expected, validate) {
  const entry = readPending(root);
  state(entry?.data.id === id && expected === entry.sha256, '待完成记录与刚才核对的内容不同，请重新检查卡号和摘要');
  const d = entry.data;
  for (const apply of steps(root, d, true)) apply();
  const dir = dirOf(root, id);
  state(fingerprint(checkedPath(dir, 'card.json', { code })) === digest(json(d.card)));
  if (d.record.candidate_sha256 || (d.record.kind === 'final' && d.record.decision === 'accept')) {
    candidatePath(dir, d.card.attempts.at(-1));
  }
  if (d.budget) state(ledgerFingerprint(root) === digest(json(d.budget.next)));
  if (d.archive) {
    checkedPath(dir, 'attempts/' + d.archive.id + '/out', { kind: 'dir', code });
    archiveStep(dir, d.archive);
    requireEmptyOut(dir);
  }
  if (d.record.kind === 'delivery') checkPublished(root, d.card);
  const v = validate(root, id);
  state(v.ok, v.reason);
  state(readPending(root)?.sha256 === expected);
  fs.unlinkSync(pendingPath(root));
  return d.record.sha;
}

export function commitLocal(root, id, card, record, validate, { budget, archive, before, reply } = {}) {
  const file = pendingPath(root);
  state(!fs.existsSync(file), conflict);
  const dir = dirOf(root, id);
  const journal = fs.readFileSync(checkedPath(dir, 'journal.jsonl', { code }));
  const previous = fs.readFileSync(checkedPath(dir, 'card.json', { code }));
  state(before && digest(previous) === before);
  if (reply) requireEmptyOut(dir);
  const data = { version: 1, token: randomUUID(), id, card: { ...card, journal_head: record.sha },
    before: { card: before, journal: { size: journal.length, sha256: digest(journal) } }, record, budget, archive, reply };
  steps(root, data);
  const encoded = seal(data);
  try {
    replaceText(file, encoded);
    return finish(root, id, digest(encoded), validate);
  } catch (e) {
    if (fs.existsSync(file) && e?.name !== 'CouncilError') {
      state(false, '本地写入中断（' + (e?.code ?? '未知') + '）。请核对 task show，排除故障后用 task recover --id ' + id + '，不要重派');
    }
    throw e;
  }
}

export function resumeLocal(root, id, expected, validate) {
  const entry = readPending(root);
  state(expected === undefined || expected === (entry?.sha256 ?? null), '待完成记录已变化，请重新核对');
  if (!entry) {
    const v = validate(root, id);
    state(v.ok, v.reason);
    return null;
  }
  return finish(root, id, entry.sha256, validate);
}
