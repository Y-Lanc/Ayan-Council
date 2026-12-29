// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import { checkedDirection, localAdvice, modeNames, singleLine } from './task-direction.mjs';
import { beforeArchive } from './task-receipt.mjs';
import { liveSummary } from './task-live.mjs';

// Inline code cannot introduce a Markdown image, link or second heading.
// Pick a longer delimiter than any run inside the value, including at its ends.
function literal(value) {
  const s = singleLine(value);
  if (!s.trim()) return '（空）';
  let length = 1;
  for (const m of s.matchAll(/`+/g)) length = Math.max(length, m[0].length + 1);
  const fence = '`'.repeat(length);
  return fence + ' ' + s + ' ' + fence;
}

function attempts(L, card) {
  if (!card.attempts?.length) return;
  L.push('', '## 派发记录', '');
  for (const item of card.attempts) {
    L.push('- 尝试 ' + item.number + ' · ' + item.id + ' · ' + item.mode + ' · ' + item.status +
      ' · ' + item.day + (item.synthetic ? ' · 离线演练，无计费预留' : ' · 本次预留上限 ¥' + item.budget.max_cny));
    if (item.candidate) L.push('  - 候选包 ' + literal(item.candidate.path) + ' · ' + item.candidate.bytes + ' 字节 · ' + item.candidate.sha256);
    if (item.mode === 'live') L.push('  - ' + literal(liveSummary(item)));
    if (item.request_sha256) L.push('  - 请求摘要 ' + item.request_sha256);
    if (item.output_sha256) L.push('  - 自动回件摘要 ' + item.output_sha256);
    if (item.archived) {
      L.push('  - 旧件 ' + literal('attempts/' + item.id + '/out') + ' · 清单 ' + item.archived.sha256);
      const mismatch = beforeArchive(item);
      if (mismatch) L.push('  - ' + literal(mismatch));
    }
  }
}

function checks(L, card, journal) {
  if (!card.receipt && !card.failures?.length && card.status !== 'rejected') return;
  L.push('', '## 收件与检查', '');
  if (card.receipt) {
    L.push('- 已收文件清单摘要 ' + card.receipt.sha256);
    for (const item of card.receipt.files) L.push('  - ' + literal(item.path) + ' · ' + item.bytes + ' 字节 · ' + item.sha256);
    if (card.verification) {
      const results = card.verification.results;
      L.push('- 验收 ' + card.verification.at + ' · ' +
        (results.length ? results.map(r => 'exit=' + r.status).join(' / ') : '结构与材料已核，无额外命令'));
    }
  }
  if (card.status === 'rejected') {
    const last = journal.findLast(e => e.kind === 'transition' && e.to === 'rejected');
    if (last?.note) L.push('- 退回原因 ' + literal(last.note));
    // A nonzero command never creates a successful card.verification.
    const result = journal.at(-2);
    if (result?.kind === 'verify' && !result.skipped && result.status !== 0) {
      L.push('- 验收未通过 · ' + (result.status == null ? '未取得退出码' : 'exit=' + result.status) +
        ' · 输出见 journal.jsonl 第 ' + (journal.length - 1) + ' 条');
      if (result.output_sha256) L.push('  - 输出摘要 ' + result.output_sha256 + (result.truncated ? ' · 日志只保留开头' : ''));
    }
  }
  if (card.review) L.push('- 中间成果复核 ' + card.review.by + ' · ' + card.review.at + ' · ' + card.review.candidate_sha256);
  if (card.candidate && card.candidate.scope !== 'project') L.push('- 仅供本地查看，不能作为项目成果入档');
  if (card.failures?.length) {
    L.push('- 失败记录（共 ' + card.failures.length + ' 次）');
    for (const f of card.failures) L.push('  - ' + f.at + ' · ' + literal(f.by || '空') + (f.note ? ' · ' + literal(f.note) : ''));
  }
}

function decisions(L, card) {
  if (!card.final) return;
  L.push('', '## 最终决定', '');
  const f = card.final;
  L.push('- 最终验收 ' + f.by + ' · ' + f.at + ' · ' + (f.decision === 'accept' ? '放行' : '退回') + (f.note ? ' · ' + literal(f.note) : ''));
  if (f.plan) L.push('- 确认归档 ' + literal(f.plan.project) + ' / ' + f.plan.target.task + ' · ' +
    f.plan.target.id + ' · ' + literal(f.plan.target.version) + ' · ' + literal(f.plan.handoff) + ' · ' + f.plan.target.content_sha256);
  if (card.delivery) {
    const d = card.delivery;
    L.push('- 交付回执 ' + d.sha256 + ' · 项目日志 ' + d.event_sha256);
    L.push('- 登记 ' + literal(d.registration) + ' · 原交付物 ' + literal(d.handoff) + ' · ' + d.bytes + ' 字节');
  }
}

export function renderTaskReport(card, journal, pair) {
  const next = checkedDirection(card, pair, journal);
  const L = ['# 任务卡 ' + literal(card.id), '',
    '> **记录快照** · ' + journal.at(-1).at + ' · 日志第 ' + journal.length + ' 条',
    '> 处理前请在任务根目录用 ' + literal('council task trace --id ' + card.id + ' --root .') + ' 复查当前原件和项目状态。', '',
    '- 问题 ' + literal(card.question), '- 状态 ' + card.status + ' · ' + modeNames[card.execution?.mode ?? 'manual'],
    '- 下一步由' + next.who + '处理。' + localAdvice(card, next)];
  if (card.execution?.mode === 'demo') L.push('- 本卡为离线演练，禁止作为真实业务成果入档');
  decisions(L, card);
  L.push('', '## 任务范围', '', '- 发卡人 ' + literal(card.created_by) + ' · 批卡人 ' + (card.approved_by || '还没批'),
    '- 材料 ' + card.materials.length + ' 份 · 验收命令 ' + card.verify_commands.length + ' 条');
  if (card.source?.kind === 'project-task-v1') {
    const s = card.source;
    L.push('- 会商 ' + literal(card.council) + ' · ' + s.winner + ' ' + literal(s.title));
    L.push('- 项目 ' + literal(s.project) + ' · 决策 ' + s.decision + ' · 任务 ' + s.task + ' · 负责人 ' + literal(s.owner));
    L.push('- 项目验收条件（只展示） ' + literal(card.acceptance));
    L.push('- 任务摘要 ' + s.task_sha256 + ' · 决策摘要 ' + s.decision_sha256);
  }
  checks(L, card, journal);
  attempts(L, card);
  L.push('', '## 最近记录', '', '- 日志末条摘要 ' + card.journal_head);
  for (const e of journal.slice(-5)) {
    const seg = [e.at, e.kind];
    if (e.from !== undefined) seg.push(e.from + '→' + e.to);
    if (e.by) seg.push('by=' + literal(e.by));
    if (e.skipped) seg.push('无额外命令');
    if (e.status !== undefined) seg.push('exit=' + e.status);
    if (e.note) seg.push(literal(e.note));
    L.push('- ' + seg.join(' · '));
  }
  return L.join('\n') + '\n';
}
