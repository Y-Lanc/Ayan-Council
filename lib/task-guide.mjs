// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
import { assert } from './error.mjs';

// Quote the desktop shell's string delimiters before showing a command.
// PowerShell treats curly single quotation marks as additional delimiters.
export function cliArg(value) {
  const v = String(value);
  const escaped = process.platform === 'win32' ? v.replace(/['\u2018-\u201b]/g, mark => mark + mark) : v.replaceAll("'", "'\\''");
  return "'" + escaped + "'";
}
export const taskCommand = action => 'node ' + cliArg(process.argv[1]) + ' task ' + action;

export function checkTaskOptions(sub, rest, values) {
  if (sub === 'trace' || (sub === 'candidate' && values.html)) {
    assert(rest.length === 1 && !(values.json && values.html) &&
      Object.keys(values).every(k => ['id', 'root', 'json', 'html'].includes(k)), 'E_USAGE',
      '查看任务只读，请给出 --id 和 --root，另可选 --json 或 --html 其中一种');
    return;
  }
  if (sub === 'archive' || sub === 'receipt') {
    assert(rest.length === 1 && Object.keys(values).every(k => ['id', 'root', 'json'].includes(k)), 'E_USAGE',
      '只允许核对或补齐原交付，不能通过命令行换版本、改号或代签');
    return;
  }
  if (['delivery', 'accept', 'return'].includes(sub)) {
    assert(values.by === undefined, 'E_NEED_FINAL_APPROVAL', '最终验收不接受 --by');
    const allowed = new Set(['id', 'root', ...(
      sub === 'delivery' ? ['dl-version', 'json'] : sub === 'return' ? ['reason'] : ['dl-version', 'note']
    )]);
    assert(rest.length === 1 && Object.keys(values).every(k => allowed.has(k)),
      'E_USAGE', '请只使用本次验收需要的选项。只读预览用 task delivery');
    return;
  }
  const fields = ['attempt', 'outcome', 'input-tokens', 'output-tokens', 'evidence'];
  assert(values.by === undefined || ['show', 'list', 'audit', 'preview', 'candidate'].includes(sub), 'E_NEED_APPROVAL', '不接受 --by，须由本人在终端核对并输入姓名');
  assert(!values['dry-run'], 'E_USAGE', '只读预览请用 task preview，不接受 --dry-run');
  assert(!(values.demo && values.live) && (sub === 'dispatch' || !(values.demo || values.live)),
    'E_USAGE', '只有派发时才能按卡片指定 --demo 或 --live，两种方式不能同时选择');
  assert(sub === 'settle' || !fields.some(key => values[key] !== undefined),
    'E_USAGE', '核对发出状态及用量的参数仅用于 task settle');
  if (values.live || sub === 'settle') {
    const allowed = new Set(['id', 'root', ...(sub === 'settle' ? fields : ['live', 'note'])]);
    assert(rest.length === 1 && Object.keys(values).every(key => allowed.has(key)),
      'E_USAGE', '请只使用本次派发或对账所需的选项');
  }
}

export function settlementArgs(values) {
  const { attempt: attemptId, outcome, evidence } = values;
  assert(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(attemptId ?? '') && evidence?.trim(),
    'E_USAGE', '请用 --attempt 指定本次尝试号，--evidence 注明核对依据，不要写入凭据');
  const result = { attemptId, outcome, evidence };
  const input = values['input-tokens'], output = values['output-tokens'];
  if (outcome === 'not-sent') {
    assert(input === undefined && output === undefined, 'E_USAGE', '未发出不能带用量');
    return result;
  }
  assert(outcome === 'sent' && /^[1-9]\d*$/.test(input ?? '') && /^(0|[1-9]\d*)$/.test(output ?? '') &&
    Number.isSafeInteger(Number(input)) && Number.isSafeInteger(Number(output)) &&
    Number.isSafeInteger(Number(input) + Number(output)), 'E_USAGE',
    '请指定 --outcome not-sent，或 --outcome sent 并给实际 --input-tokens 正整数和 --output-tokens 非负整数');
  return { ...result, inputTokens: Number(input), outputTokens: Number(output) };
}

export function executionNotice(mode) {
  if (mode === 'live') return '实际执行 · 仅预览不会发送。确认派发会把下列内容发送至指定服务，可能计费。';
  if (mode === 'demo') return '离线演练 · 不付费，不作为业务结果入档。';
  return '手工交件 · 不产生模型请求。';
}

export function planText(plan) {
  const out = [];
  if (plan.mode === 'live') {
    out.push('目标 ' + plan.target.baseUrl + '/chat/completions · 模型 ' + plan.providerModel);
    if (plan.target.vendor === 'relay') {
      out.push('第三方中转 · 请确认题面、文件名及材料均已脱敏，核对接收方及凭据变量 ' + plan.target.keyEnv +
        '。项目验收命令和预期摘要留在本机。');
    }
    if (plan.responseFormat) out.push('本机回件的 JSON 格式（计入请求摘要）', JSON.stringify(plan.responseFormat));
    out.push(plan.rates ? '每百万 token 输入 ¥' + plan.rates.input_per_million + '，输出 ¥' +
      plan.rates.output_per_million : '本机服务，不计模型单价');
    out.push('按预计输入和最大输出估算 ¥' + plan.estimated_cny + '，本次预留 ¥' + plan.budget.max_cny +
      '，总上限 ' + plan.budget.max_tokens + ' token。实际账单以服务方为准。');
  }
  out.push('系统要求', JSON.stringify(plan.system), '本次提供给执行席的内容', JSON.stringify(JSON.parse(plan.user), null, 2),
    '预估输入 ' + plan.inputEstimate + '，最多输出 ' + plan.maxTokens + ' token', '请求摘要 ' + plan.sha256);
  return out.join('\n');
}
