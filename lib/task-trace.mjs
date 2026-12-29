// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import fs from 'node:fs';
import path from 'node:path';
import { checkedPath, taskId } from './task-paths.mjs';
import { readWork, auditWork, recoveryInfo, lockInfo, verifyJournal, reviewPair } from './taskflow.mjs';
import { cliArg, taskCommand } from './task-guide.mjs';
import { materialCopies } from './task-input.mjs';
import { verifyReceipt } from './task-receipt.mjs';
import { verifiedCandidate } from './task-candidate.mjs';
import { action, hold, modeNames, reviewers, checkedDirection } from './task-direction.mjs';
import { needsReview } from './task-live.mjs';
import { withCurrentSource } from './task-source.mjs';
import { projectStatus, layerSchemaOf } from './project/readonly.mjs';
import { objectHash } from './project/events.mjs';
import { RE } from './project/schema.mjs';

const read = (dir, name) => JSON.parse(fs.readFileSync(checkedPath(dir, name), 'utf8'));

function connection(root, card, pendingDelivery) {
  const s = card.source;
  if (!s) return null;
  if (s.kind !== 'project-task-v1' || !RE.projectId.test(s.project) ||
      !RE.decisionId.test(s.decision) || !RE.taskId.test(s.task)) throw Error('source');
  const dir = checkedPath(root, s.project, { kind: 'dir' });
  const { status, ...identity } = read(dir, 'project.json');
  if (!layerSchemaOf(dir).ok) throw Error('version');
  const d = read(dir, 'decisions/' + s.decision + '.json');
  const t = read(dir, 'tasks/' + s.task + '.json');
  if (identity.id !== s.project || d.id !== s.decision || t.id !== s.task || d.outcome?.winner !== s.winner ||
      t.parent_decision !== d.id || objectHash('project', identity) !== s.project_sha256 ||
      objectHash('decision', d) !== s.decision_sha256 || objectHash('task', t) !== s.task_sha256) throw Error('objects');
  const reg = checkedPath(root, '.council/signoffs.json', { missing: true });
  const v = projectStatus(dir, { registry: reg });
  const gap = pendingDelivery && v.failures.length === 1 && v.failures[0].code === 'E_LOG_EVENT' &&
    v.failures[0].path === 'deliverables/' + pendingDelivery + '.json' && v.failures[0].actual === '文件不存在';
  if (v.registryError) throw Error('registry');
  if (v.failures.some(f => ['E_DELIVERABLE_DRIFT', 'E_DELIVERABLE_MISSING'].includes(f.code) &&
    f.path === card.delivery?.target?.path)) throw Error('changed-handoff');
  if ((!v.ok && !gap) || v.unchecked.some(x => x.decision === d.id)) throw Error('project');
  if (!card.final && !['failed', 'failed-locked', 'rejected'].includes(card.status)) {
    withCurrentSource(root, card, () => {});
  }
  return {
    project: s.project, projectTitle: identity.title, projectState: status,
    decision: d.id, task: t.id, taskState: t.status, owner: t.owner, winner: s.winner, title: s.title,
    replacedBy: d.superseded_by, councilPath: d.council_path, packet: path.posix.normalize(s.project + '/' + d.council_path.replaceAll('\\', '/') + '/packet.md'),
    basis: d.conclusion_sha256,
    projectLog: v.log.head_sha256, registrationPending: Boolean(gap),
    milestones: v.milestones.filter(m => m.tasks.includes(s.task)).map(m => ({
      id: m.id, name: m.title, registryState: m.signoff.status, entry: m.signoff.id ?? null,
    })),
    certificates: v.certificates.filter(c => card.delivery && c.deliverable === card.delivery.target.id)
      .map(c => ({ file: c.file, revoked: !!(c.revoked || c.log_revoked) })),
  };
}

export function journalDirection(card, pair = reviewPair(card), journal) {
  return checkedDirection(card, pair, journal);
}

function pause(root, id) {
  const lock = lockInfo(root);
  if (lock?.unknown) return { next: hold(), issue: '写锁来源未明，请人工检查。' };
  if (lock?.pid && !lock.gone) return { next: action('wait', '经办人', '等持锁进程结束，不要删锁或重派。'),
    issue: '进程 ' + lock.pid + ' 仍在运行或未确认已退出。' };
  const pending = recoveryInfo(root, id);
  if (pending || lock) {
    const target = lock?.id ?? pending?.id ?? id;
    taskId(target);
    return { next: { ...action('recover', reviewers, '先查对应任务和写入内容，确认原进程结束后再用 task recover。', 'show'), id: target },
      issue: '写入未完成，请核对 ' + target + (pending ? ' 的 ' + pending.kind + ' 记录。' : ' 的遗留写锁。') };
  }
  return null;
}

// Only explicit, bounded fields are presented. Do not serialize the approved
// request, provider address, command environment, raw materials or replies.
export function traceTask(root, id) {
  taskId(id);
  const at = new Date().toISOString();
  const stop = (issue, next = hold()) => ({ id, at, ok: false, issues: [issue], next });
  let state;
  try { state = pause(root, id); }
  catch { return stop('任务目录、写锁或待恢复内容无法核对。'); }
  if (state) return stop(state.issue, state.next);
  let card, journal, dir;
  try {
    dir = checkedPath(root, 'work/' + id, { kind: 'dir' });
    ({ card, journal } = readWork(root, id));
    if (!verifyJournal(root, id).ok || !card.journal_head || journal.at(-1)?.sha !== card.journal_head) throw Error('journal');
    if (!card.seat || !card.budget || !Array.isArray(card.materials) || !Array.isArray(card.verify_commands)) throw Error('legacy');
  } catch { return stop('没有这张卡，或任务卡与日志不相符。请核对原文件。'); }
  const issues = [], pair = reviewPair(card);
  const mode = card.execution?.mode ?? 'manual';
  const a = card.current_attempt_id ? card.attempts?.at(-1) : null;
  const unresolved = needsReview(a);
  let source = null, candidate = null, delivery = null, audit;
  try {
    audit = auditWork(root, id);
    if (!audit.ok) issues.push(...audit.issues.slice(0, 3).map(x => x.reason));
  } catch { issues.push('无法完成本卡实物核对。'); }
  try {
    materialCopies(dir, card);
    if (card.candidate) {
      const { record, manifest, value } = verifiedCandidate(dir, card);
      candidate = { path: record.path, sha256: record.sha256, scope: record.scope, bytes: record.bytes,
        manifest: record.manifest_sha256, files: manifest.files.length, unknowns: value.unknowns.length };
    } else if (card.receipt) verifyReceipt(dir, card);
  } catch { issues.push('只读材料、收件或候选原件已变。'); }
  try { source = connection(root, card, audit?.ok && audit.pendingDelivery); }
  catch (err) {
    if (err.message === 'changed-handoff') {
      issues.unshift('交付 ZIP 已变更或缺失。请对照原候选核查 ' + card.delivery.handoff + '。');
    } else if (err.message === 'registry') issues.push('默认签收簿读取失败，请核对原簿。');
    else if (err.message === 'version') issues.push('项目档案来自更新的版本，请用相符版本复核。');
    else issues.push('请核对项目档案、任务状态和原场次。');
  }
  if (audit?.ok && audit.delivery && candidate && source) {
    const r = card.delivery;
    delivery = { id: r.target.id, version: r.target.version, handoff: r.handoff, registration: r.registration,
      sha256: r.sha256, event: r.event_sha256, bytes: r.bytes, file: r.target.content_sha256 };
  }
  if (!card.candidate && ['verified', 'applied'].includes(card.status)) issues.push('缺少可核实的候选记录，本卡仅供查阅。');
  if (card.delivery && !delivery && !issues.length) issues.push('交付记录缺少对应实物。');
  if (!Object.hasOwn(modeNames, mode) || (card.current_attempt_id && a?.id !== card.current_attempt_id)) issues.push('执行方式或本次尝试无法确定。');
  const next = issues.length ? hold() : journalDirection(card, pair, journal);
  if (unresolved && issues.length) issues.unshift('本次执行可能已计费，保留服务记录，禁止重发。');
  try {
    if (pause(root, id) || !verifyJournal(root, id).ok || readWork(root, id).card.journal_head !== card.journal_head) {
      return stop('查看期间记录已变化，稍后重新核对。');
    }
  } catch { return stop('查看期间记录已变化，请保留现场。'); }
  const target = card.final?.plan?.target;
  const view = {
    id, at, ok: issues.length === 0, issues, next, status: card.status, mode, modeName: modeNames[mode],
    question: card.question, council: card.council, source, acceptance: card.acceptance ?? null,
    createdBy: card.created_by, createdAt: card.created_at, budget: { tokens: card.budget.max_tokens, cny: card.budget.max_cny },
    seat: card.seat.name, model: card.seat.provider_model,
    materials: card.materials.map(({ path, sha256, bytes }) => ({ path, sha256, bytes })),
    approvers: pair, approval: card.approved_by ? { by: card.approved_by, at: card.approved_at } : null,
    dispatch: a ? { id: a.id, phase: a.phase ?? a.status, by: a.by, unsettled: unresolved,
      request: a.request_sha256 ?? null, input: a.usage?.input ?? null, output: a.usage?.output ?? null,
      cost: a.usage?.estimated_cny ?? null, outcome: a.settlement?.outcome ?? null } : null,
    attempts: card.attempts?.length ?? 0, failures: card.failures?.length ?? 0,
    collected: card.receipt?.sha256 ?? null, checks: card.verify_commands.length,
    verifiedAt: card.verification?.at ?? null, candidate,
    review: card.review ? { by: card.review.by, at: card.review.at } : null,
    final: card.final ? { decision: card.final.decision, by: card.final.by, at: card.final.at,
      target: target?.id ?? null, version: target?.version ?? null } : null,
    delivery, journal: { length: journal.length, head: card.journal_head },
  };
  return view;
}

export function traceCommand(root, result) {
  const next = result.next;
  if (!next.command) return null;
  return taskCommand(next.command) + ' --id ' + cliArg(next.id ?? result.id) + ' --root ' + cliArg(root);
}
