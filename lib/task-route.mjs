// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。


// Shared by the preview and the final check inside callModel. This module
// has no file, environment or network access of its own.
import { isDeepStrictEqual } from 'node:util';
import { assert } from './error.mjs';
import { digest, isText } from './task-paths.mjs';
import { requireActiveLine } from './seat-policy.mjs';

const plain = obj => obj != null && typeof obj === 'object' && !Array.isArray(obj);
const route = ok => assert(ok, 'E_ROUTE_RELAY', '执行器须使用与已核卡片完全一致的官方、本机或显式 HTTPS 中转线路，不允许同名回落或自动换线');
const known = {
  relay: { kind: 'relay' },
  deepseek: { kind: 'official', urls: ['https://api.deepseek.com', 'https://api.deepseek.com/v1'], keys: ['DEEPSEEK_API_KEY'] },
  'zhipu-open': { kind: 'official', urls: ['https://open.bigmodel.cn/api/paas/v4'], keys: ['ZHIPU_API_KEY', 'ZHIPUAI_API_KEY'] },
  ollama: { kind: 'local', urls: ['http://127.0.0.1:11434/v1'], keys: [] },
};

// Relay credentials and destinations must be explicit. Never reinterpret a
// provider alias, silently append a version, or use a host fallback rule.
export function taskModel(seat) {
  const key = seat?.provider_model;
  route(isText(key));
  const [vendor, model, ...extra] = key.split('/');
  route(Object.hasOwn(known, vendor) && !extra.length && /^[a-zA-Z0-9][a-zA-Z0-9.:_-]*$/.test(model ?? ''));
  route(known[vendor].kind === seat.provider);
  return { vendor, model };
}

function relayBase(value) {
  if (typeof value !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?(?:\/[a-zA-Z0-9._~-]+)*$/.test(value)) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  const host = url.hostname;
  return value === url.origin + (url.pathname === '/' ? '' : url.pathname) &&
    host.length <= 253 && host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
    /\.[a-z][a-z0-9-]*$/.test(host) && !/\.(?:local|localhost|internal|lan)$/.test(host);
}

const allowed = ['provider', 'model', 'baseUrl', 'apiType', 'keyEnv'];

export function targetOf(seat, mapping) {
  const key = seat?.provider_model;
  route(isText(key) && plain(mapping) && Object.hasOwn(mapping, key));
  const line = mapping[key];
  requireActiveLine(key, line);
  const { vendor, model } = taskModel(seat);
  const policy = known[vendor];
  route(plain(line));
  if (vendor === 'relay') {
    route(allowed.every(k => Object.hasOwn(line, k)) && Object.keys(line).length === allowed.length);
    route(line.provider === 'relay' && line.model === model && line.apiType === 'openai-chat-completions');
    route(relayBase(line.baseUrl));
    route(typeof line.keyEnv === 'string' && /^[A-Z][A-Z0-9_]{0,95}_API_(?:KEY|TOKEN)$/.test(line.keyEnv));
    route(!Object.values(known).some(other => other.keys?.includes(line.keyEnv)));
  } else {
    route(line.provider === undefined || line.provider === vendor);
    route((line.model === undefined || line.model === model) && policy.urls.includes(line.baseUrl));
    route(line.apiType === undefined || line.apiType === 'openai-chat-completions');
    route(policy.keys.length ? policy.keys.includes(line.keyEnv) : line.keyEnv == null);
  }
  return { vendor, model, baseUrl: line.baseUrl, keyEnv: line.keyEnv ?? null };
}

export function receiptFormat(materials) {
  const text = { type: 'string', minLength: 1 };
  const record = properties => ({ type: 'object', properties,
    required: Object.keys(properties), additionalProperties: false });
  const ref = record({
    path: text,
    sha256: text,
    lines: { anyOf: [{ type: 'integer', minimum: 1 }, text] },
  });
  const basis = materials.length ? { type: 'array', items: ref } : { type: 'array', maxItems: 0, items: ref };
  return { type: 'json_schema', json_schema: { name: 'work_receipt', strict: true,
    schema: record({ conclusion: text, basis, unknowns: { type: 'array', items: text }, next: text }) } };
}

export function checkPlan(plan) {
  assert(plain(plan), 'E_STATE', '请先核对本次请求预览');
  const { sha256, ...fields } = plan;
  assert(sha256 === digest(JSON.stringify(fields)), 'E_STATE', '本次预览已经变化，请重新核对');
}

export function confirmedTarget(plan, lines) {
  checkPlan(plan);
  assert(plan.mode === 'live' && isText(plan.providerModel) && isText(plan.system) && isText(plan.user) &&
    Number.isSafeInteger(plan.maxTokens) && plan.maxTokens > 0 && plan.maxTokens <= plan.budget?.max_tokens,
    'E_STATE', '仅可提交本次已核对的实际请求');
  const vendor = plan.providerModel.split('/')[0];
  route(Object.hasOwn(known, vendor));
  const actual = targetOf({ provider: known[vendor].kind, provider_model: plan.providerModel }, lines);
  route(Object.keys(lines[plan.providerModel]).every(k => allowed.includes(k)));
  route(isDeepStrictEqual(actual, plan.target));
  if (actual.vendor === 'ollama') {
    let prompt;
    try { prompt = JSON.parse(plan.user); } catch { route(false); }
    route(Array.isArray(prompt?.materials));
    route(isDeepStrictEqual(plan.responseFormat, receiptFormat(prompt.materials)));
  } else {
    route(!Object.hasOwn(plan, 'responseFormat'));
  }
  return actual;
}

// Forward neither error bodies nor extension fields. Preserve contradictory
// usage values as invalid rather than dropping just the conflicting fields.
export function taskResponse(target, json, credential) {
  const usage = plain(json.usage) ? {} : null;
  for (const key of ['prompt_tokens', 'input_tokens', 'completion_tokens', 'output_tokens', 'total_tokens']) {
    if (usage && Object.hasOwn(json.usage, key)) {
      const n = json.usage[key];
      usage[key] = Number.isSafeInteger(n) && n >= 0 ? n : null;
    }
  }
  const choice = Array.isArray(json.choices) && json.choices.length === 1 ? json.choices[0] : null;
  const m = choice?.message;
  const blocked = !plain(m) || (m.role !== undefined && m.role !== 'assistant') || m.tool_calls != null ||
    m.function_call != null || m.refusal != null || typeof m.content !== 'string';
  const echo = !blocked && credential && m.content.includes(credential);
  const text = blocked || echo ? '' : m.content;
  const finish = !blocked && !echo && choice.finish_reason === 'stop' ? 'stop' : null;
  return { text, finish, usage, provider: target.vendor, model: json.model === target.model ? target.model : null,
    ...(json.fake || json.synthetic ? { fake: true } : {}) };
}
