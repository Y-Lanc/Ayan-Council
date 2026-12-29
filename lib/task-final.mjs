// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assert } from './error.mjs';
import { digest, isText, checkedPath, taskId } from './task-paths.mjs';
import { candidateReview } from './task-candidate.mjs';
import { RE, pathWithin } from './project/schema.mjs';
import { loadProject, nextId } from './project/store.mjs';

export const finalCheck = (ok, reason) => assert(ok, 'E_NEED_FINAL_APPROVAL', reason);
const hash = obj => digest(JSON.stringify(obj));

export function reviewedProject(card) {
  const a = card.attempts?.at(-1), r = card.review, c = card.candidate;
  finalCheck(card.status === 'applied' && card.source?.kind === 'project-task-v1' && c?.scope === 'project' &&
    a && !a.archived && a.id === card.current_attempt_id && a.status === 'applied' &&
    ['manual', 'live'].includes(a.mode) && !a.synthetic && a.mode === (card.execution?.mode ?? 'manual'),
    '须有通过两次中间确认的项目成果。演练、独立任务和没有候选的历史卡不能正式交付');
  const other = card.approved_by === '复核甲' ? '复核乙' : card.approved_by === '复核乙' ? '复核甲' : null;
  const entry = card.approvals.at(-1);
  finalCheck(other && a.by === card.approved_by && a.by === card.dispatched_to && r?.by === other &&
    r.attempt_id === a.id && r.candidate_sha256 === c.sha256 && r.receipt_sha256 === card.receipt?.sha256 &&
    entry?.to === 'applied' && entry.by === r.by && entry.at === r.at && entry.attempt_id === a.id &&
    entry.candidate_sha256 === c.sha256, '两次中间确认与当前尝试或候选不相符');
  return r;
}

export const handoffName = id => 'handoff/work/' + taskId(id);

export function freeHandoff(root, id) {
  const name = handoffName(id);
  const dir = checkedPath(root, name, { kind: 'dir', missing: true, code: 'E_STATE' });
  assert(!fs.existsSync(dir), 'E_STATE', '交人工件位置已有内容，不能覆盖或当作本次移交');
  return dir;
}

// Under the project lock. A preview neither claims a number nor creates
// a directory. Recompute it after the person has inspected the package.
export function deliveryPlan(root, projectDir, card, version, reserved = new Set()) {
  reviewedProject(card);
  finalCheck(!card.final, '已经有最终决定，不能重复批准或改变目标');
  assert(typeof version === 'string' && RE.semver.test(version), 'E_USAGE', '请用 --dl-version 明确指定交付版本，例如 1.0.0');
  const dir = checkedPath(root, 'work/' + taskId(card.id), { kind: 'dir' });
  const review = candidateReview(dir, card);
  const archive = path.join(freeHandoff(root, card.id), 'delivery.zip');
  const rel = path.relative(projectDir, archive).split(path.sep).join('/');
  const resolved = pathWithin(projectDir, rel);
  assert(rel === '../' + review.handoff && resolved.ok && path.resolve(resolved.abs) === archive,
    'E_STATE', '归档引用与同一运行根下的交付位置不符');
  const store = loadProject(projectDir);
  let next = nextId(store, 'deliverable');
  while (reserved.has(next)) next = 'DL' + String(BigInt(next.slice(2)) + 1n).padStart(2, '0');
  assert(RE.deliverableId.test(next) && !store.objects.deliverable[next], 'E_STATE', '无法确定下一个可用交付编号');
  const target = {
    id: next, path: rel, content_sha256: card.candidate.sha256,
    version, task: card.source.task,
  };
  const plan = {
    id: card.id, head: card.journal_head, attempt_id: card.current_attempt_id, project: card.source.project,
    decision: card.source.decision, source_sha256: hash(card.source), approved_by: card.approved_by,
    review: card.review, candidate: card.candidate, handoff: review.handoff, target,
  };
  return { review, plan, sha256: hash(plan) };
}

export function finalInput(card, { by, expectedHead, decision, note = '' }) {
  finalCheck(by === '验收人', '最终决定只能由 验收人 亲自确认');
  finalCheck(!card.final && expectedHead === card.journal_head, '已存在最终决定或当前任务已变化，请先查看原记录');
  finalCheck(decision === 'accept' || decision === 'return', '请明确放行或退回');
  assert(typeof note === 'string' && !/[\p{Cc}\p{Cf}]/u.test(note) && note.length <= 500 &&
    (decision !== 'return' || isText(note)), 'E_USAGE', '退回须填写原因，说明限单行 500 字');
  reviewedProject(card);
}

export function saveDecision(card, details, proposal) {
  finalInput(card, details);
  const { by, decision, note = '' } = details;
  const approved = decision === 'accept';
  if (approved) {
    finalCheck(proposal?.sha256 && proposal.sha256 === details.proposalSha256 && proposal.plan.head === card.journal_head,
      '归档目标、版本或所核对的文件已变化，请重新预览后再决定');
  } else {
    finalCheck(!proposal && details.version === undefined && details.proposalSha256 === undefined &&
      details.candidateSha256 === card.candidate.sha256, '请核对要退回的原候选摘要，不要指定交付版本或目标');
  }
  const at = new Date().toISOString();
  const answer = {
    decision, by, at, note, head: card.journal_head, attempt_id: card.current_attempt_id,
    reviewed_sha256: card.candidate.sha256, ...(approved ? { plan: proposal.plan, proposal_sha256: proposal.sha256 } : {}),
  };
  card.final = answer;
  return { kind: 'final', at, by, decision, note, attempt_id: answer.attempt_id, reviewed_sha256: answer.reviewed_sha256,
    proposal_sha256: answer.proposal_sha256, decision_sha256: hash(answer) };
}

export function approvedPlan(card) {
  reviewedProject(card);
  const f = card.final, p = f?.plan;
  finalCheck(f?.decision === 'accept' && f.by === '验收人' && p && p.head === f.head && p.id === card.id &&
    f.attempt_id === card.current_attempt_id && p.attempt_id === f.attempt_id && f.reviewed_sha256 === card.candidate.sha256 &&
    p.project === card.source.project && p.decision === card.source.decision && p.source_sha256 === hash(card.source) &&
    p.approved_by === card.approved_by && isDeepStrictEqual(p.review, card.review) && isDeepStrictEqual(p.candidate, card.candidate) &&
    f.proposal_sha256 === hash(p), '尚无与本次候选及来源一致的最终放行记录');
  const t = p.target;
  finalCheck(t?.task === card.source.task && RE.deliverableId.test(t.id) && typeof t.version === 'string' && RE.semver.test(t.version) &&
    t.path === '../' + p.handoff && t.content_sha256 === card.candidate.sha256 && p.handoff === handoffName(card.id) + '/delivery.zip',
    '最终验收记录与交付目标不一致');
  return p;
}
