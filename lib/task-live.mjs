// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。


// A live attempt starts in the durable sending phase. A response or a
// documented reconciliation closes that phase. Neither path can dispatch.
import { assert } from './error.mjs';
import { isText } from './task-paths.mjs';
import { measure, paidSeat } from './task-cost.mjs';
import { readyOutput, problemOutput, outputDigest } from './task-output.mjs';

const state = (ok, message) => assert(ok, 'E_STATE', message);
export const needsReview = a => a?.mode === 'live' && ['sending', 'unresolved'].includes(a.phase);

export function markSending(attempt, plan) {
  Object.assign(attempt, {
    phase: 'sending', pid: process.pid, synthetic: false, usage: null, request_sha256: plan.sha256,
    target: plan.target, max_output_tokens: plan.maxTokens, input_estimate: plan.inputEstimate,
    estimated_max_cny: plan.estimated_cny,
  });
}

export function addFailure(card, attempt, { at, by, note }) {
  const failure = { at, by: by ?? '', note, attempt_id: attempt?.id };
  (card.failures ??= []).push(failure);
  if (attempt) {
    attempt.failure = failure;
    attempt.status = 'failed';
  }
  return card.failures.length >= 2 ? 'failed-locked' : 'failed';
}

export function unresolvedResponse() {
  return { state: 'unresolved', usage: null, partial: '', unknowns: [
    '没有收到可核实的响应，可能已经计费', '先核对本次尝试和服务方记录，禁止自动重发',
  ] };
}

export function liveStep(card) {
  if (card.execution?.mode !== 'live') return '';
  if (card.status === 'draft') return '先运行 task preview 核对服务地址、材料与预算，再由复核人运行 task approve';
  if (card.status === 'approved') return '请原批卡人核对前提及计费授权后运行 task dispatch --live';
  if (card.status !== 'dispatched') return '';
  const a = card.attempts?.at(-1);
  if (!a || a.id !== card.current_attempt_id || a.archived) return '当前尝试记录不符，保留现场，禁止重发';
  if (a.phase === 'ready') return '回件已生成，请核对后运行 task collect';
  if (a.phase === 'sending') return '派发中或响应尚未落盘。等待进程 ' + a.pid +
    '，若已退出先查 task show。确认本地写入已完成后凭服务记录运行 task settle，禁止重发';
  if (a.phase === 'unresolved') return '待对账，可能已计费。保留原件，核对服务记录后运行 task settle，禁止重发';
  return '本次状态不明，保留现场，禁止重发';
}

export function liveSummary(item) {
  const pieces = ['实际执行', item.phase, item.target.vendor + '/' + item.target.model,
    '本次预留 ¥' + item.budget.max_cny];
  if (item.usage) pieces.push('输入 ' + item.usage.input + '，输出 ' + item.usage.output + ' token，估算 ¥' + item.usage.estimated_cny);
  else pieces.push(item.settlement?.outcome === 'not-sent' ? '已核对未发出' : '用量未知');
  if (item.settlement) pieces.push('对账 ' + item.settlement.by + ' ' + item.settlement.outcome + ' · ' + item.settlement.evidence);
  return pieces.join(' · ');
}

function ownerExited(pid) {
  if (!Number.isInteger(pid) || pid < 1 || pid > 2147483647) return false;
  try { process.kill(pid, 0); } catch (e) { return e.code === 'ESRCH'; }
  return false;
}

// Reconciliation documents a failed attempt only. Preserve both its
// reservation and any partial output. A new attempt still needs a new A1.
export function reconcile(card, details) {
  const { expectedHead, attemptId, outcome, evidence, inputTokens, outputTokens } = details;
  const a = card.attempts?.at(-1);
  state(card.status === 'dispatched' && card.journal_head === expectedHead && needsReview(a) &&
    a.id === attemptId && a.id === card.current_attempt_id && !a.archived, '核对的任务版本、尝试号或状态不符');
  state(a.phase === 'unresolved' || ownerExited(a.pid), '派发进程仍在运行或无法确认已退出，请保留现场，不能再次派发');
  state(isText(evidence) && evidence.length <= 500 && !/[\p{Cc}\p{Cf}]/u.test(evidence),
    '请写明本次核对依据，限单行 500 字，不要放入凭据');
  const settlement = { outcome, evidence };
  const unknowns = ['本次已核对，保留预留和原件，仍需重新核卡才能再试'];
  let usage = null;
  if (outcome === 'not-sent') {
    state(inputTokens === undefined && outputTokens === undefined, '确认未发出时不应附带用量');
  } else {
    state(outcome === 'sent', '请明确选择已发出且用量已核对，或已确认未发出');
    const bill = measure({
      budget: a.budget, maxTokens: a.max_output_tokens,
      rates: paidSeat(card.seat) ? card.execution : null,
    }, { input_tokens: inputTokens, output_tokens: outputTokens });
    state(bill, '已发出时须提供服务方记录中的实际输入和输出 token 数');
    usage = bill.usage;
    unknowns.push(...bill.over);
  }
  return { state: 'failed', usage, partial: '', unknowns, settlement };
}

export function registerReply(card, id, result, by, at) {
  const attempt = card.attempts?.at(-1);
  const { state: phase, usage, settlement } = result;
  state(card.status === 'dispatched' && card.current_attempt_id === id && attempt?.id === id &&
    !attempt.archived && needsReview(attempt) && (settlement || attempt.phase === 'sending'),
    '不是这次待核对的派发，不能写入或重复处理');
  const prior = attempt.output_sha256;
  const failed = phase === 'failed';
  const note = phase === 'ready' ? '请求结束，仍需单独收件和验证' :
    (settlement ? '人工核对 ' + settlement.outcome + '。' : '') + result.unknowns.join('。');
  const reply = prior ? undefined : phase === 'ready' ? readyOutput(result.value) : problemOutput(result);
  if (reply) attempt.output_sha256 = outputDigest(reply);
  Object.assign(attempt, { phase, usage, updated_at: at });
  if (settlement) attempt.settlement = { ...settlement, by, at };
  if (failed) card.status = addFailure(card, attempt, { at, by, note });
  const entry = { by, at, note, attempt_id: id };
  if (failed) card.approvals.push({ ...entry, to: card.status });
  const event = { kind: failed ? 'transition' : 'response', ...entry, mode: 'live', phase,
    ...(failed ? { from: 'dispatched', to: card.status } : {}),
    request_sha256: attempt.request_sha256, output_sha256: attempt.output_sha256, usage, settlement };
  return { reply, event };
}
