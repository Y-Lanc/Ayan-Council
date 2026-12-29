// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import { isScriptExec } from './handoff.mjs';
import { liveStep, needsReview } from './task-live.mjs';

export const action = (code, who, text, command = null) => ({ code, who, text, command });
export const hold = () => action('inspect', '经办人', '保留原件，核对任务和项目记录。暂停派发和交付。', 'show');
export const reviewers = '复核甲或复核乙';
export const modeNames = { manual: '手工交件', demo: '离线演练', live: '实际执行' };

function verificationStep(card, who, journal) {
  const count = card.verify_commands.filter(isScriptExec).length;
  if (!count) return action('verify', who, '确认收件清单和验收要求后再运行 task verify。', 'show');
  const collected = journal.findLast(e => e.kind === 'transition' && e.to === 'collected');
  if (!collected || collected.attempt_id !== card.current_attempt_id) return hold();
  const events = journal.filter(e => e.received === collected.sha && e.attempt_id === card.current_attempt_id);
  const start = events.findLast(e => e.kind === 'script-start');
  if (start) {
    const known = events.some(e => e.kind === 'verify' && e.started === start.sha);
    return action('inspect', who, (known ? '已有脚本结果，验收未完成。' : '已记录脚本启动，结果不明。') +
      '禁止重跑。保留原件并核对日志，必要时退回后另建卡。', 'show');
  }
  const approved = new Set(events.filter(e => e.kind === 'script-approval').map(e => e.plan.index));
  const progress = '已登记 ' + approved.size + ' / ' + count + ' 条脚本批准。';
  return action('verify', who, progress + (approved.size === count ?
    '核对输入、环境和参数仍相符后再运行 task verify。' :
    '逐项核读脚本和参数，用 task approve-script 单独批准。'), 'show');
}

// Interpret only a journal-bound card. Serving an action also requires the
// current files, project and locks to pass traceTask's independent checks.
export function checkedDirection(card, pair, journal = []) {
  const attempt = card.current_attempt_id ? card.attempts?.at(-1) : null;
  if (!Object.hasOwn(modeNames, card.execution?.mode ?? 'manual') ||
      (card.current_attempt_id && attempt?.id !== card.current_attempt_id)) return hold();
  if (needsReview(attempt)) {
    return action('settle', card.approved_by, '可能已经计费，禁止重发。等待发送进程退出，保留原件，凭服务方记录核对后再用 task settle。', 'show');
  }
  if (card.delivery) return action('receipt', '经办人', '用 task receipt 按原回执复查交件和项目登记。里程碑、出证和发布另行处理。', 'receipt');
  if (card.final?.decision === 'return' || card.status === 'rejected') {
    return action('revise', '制卡人', '查阅原退回说明，保留本卡。修订后用新卡号重新提交。', 'show');
  }
  if (card.final?.decision === 'accept') return action('archive', '经办人', '仅用 task archive 续完已放行的原编号和原交件，不修改版本。', 'archive');
  switch (card.status) {
    case 'draft': return action('preview', pair.first, '用 task preview 核对材料、收件要求、执行席和费用上限，再决定是否批卡。', 'preview');
    case 'approved': return action('dispatch', card.approved_by, card.execution?.mode === 'demo' ?
      '核对演练预览，再用 task dispatch --demo 生成本机样例。' : card.execution?.mode === 'live' ?
      '确认地址、材料和计费许可后才能用 task dispatch --live。此处仅预览。' :
      '用 task preview 核对派发内容。登记手工派发后再将本次交件放入空的 out 目录。', 'preview');
    case 'dispatched': return action('collect', '经办人', attempt?.mode === 'manual' ?
      '先核对 out 里的 conclusion.md 和 result.json，再运行 task collect。' : '回件已生成，请核对后运行 task collect，不重复派发。', 'collect');
    case 'collected': return verificationStep(card, pair.second, journal);
    case 'verified': return action('review', pair.second, '打开候选，核对实际文件、依据和未决项。通过用 task apply，有问题则退回。', 'candidate');
    case 'applied': return !card.candidate || card.review?.candidate_sha256 !== card.candidate.sha256 ? hold() :
      card.candidate.scope === 'project' && card.source?.kind === 'project-task-v1' && card.execution?.mode !== 'demo' ?
      action('final', '验收人', '检查原件后，用 task delivery 预览真实版本和编号，再决定放行或退回。', 'candidate') :
      action('local', '经办人', '此件仅供本地核对，不能申请项目交付。', 'candidate');
    case 'failed': return action('retry', reviewers, '核对失败原因和已有费用。需要重试才用 task retry，保留旧件并重新批卡。', 'show');
    case 'failed-locked': return action('locked', reviewers, '两次失败已锁定。先核对历史和费用，需要继续才用 task unlock。', 'show');
    default: return hold();
  }
}

// Only local viewers need the sending process number or terminal switches.
export function localAdvice(card, next) {
  if (next.code === 'settle') return liveStep(card) || next.text;
  if (next.code === 'final') return '等待 验收人 最终验收。' + next.text + '请用 --dl-version 明确交付版本。';
  return next.text;
}

// Keep data inside one display line, including on terminals that implement
// cursor control or directional formatting. The journal retains the original.
export const singleLine = value => String(value ?? '').replace(/\r\n|[\n\r\u0085\u2028\u2029]/gu, ' ↵ ')
  .replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ');
