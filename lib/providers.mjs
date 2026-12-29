// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 读取显式指定的供应商配置。调用前请核对请求接收方。
import fs from 'node:fs';
import { assert } from './error.mjs';
import { confirmedTarget, taskResponse } from './task-route.mjs';
import { requireActiveLine, excludedLine } from './seat-policy.mjs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// This evaluation build only reads an explicitly selected provider file.
// 可选的本地线路表：{ "<provider_model>": { baseUrl, apiType, model, keyEnv } }
// keyEnv 只写环境变量名，key 本身从不落盘、不进 prompt、不进日志。
const LOCAL_LINES = process.env.COUNCIL_LINES ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'providers.local.json');

// 取 key：先看当前进程环境；Windows 上再去用户环境变量（HKCU\Environment）兜一层。
// 这么做是因为 setx 写的值只对「之后新起的进程」可见，而常驻进程是更早起的。
// 只用 reg query 读，不打印、不落盘。
export function resolveKey(name) {
  if (!name) return undefined;
  if (process.env[name]) return process.env[name];
  if (process.platform !== 'win32') return undefined;
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8', windowsHide: true });
    const m = /REG_(?:SZ|EXPAND_SZ)\s+(.+)\s*$/m.exec(out);
    return m ? m[1].trim() : undefined;
  } catch {
    return undefined;
  }
}

export function loadProviders(cfgFile = process.env.COUNCIL_PROVIDER_CONFIG ?? null) {
  if (!cfgFile) return { rules: [], cfgFile: null };
  if (!fs.existsSync(cfgFile)) return { rules: [], cfgFile };
  const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const rules = j?.config?.providerConfigRules?.providerRules ?? [];
  return { rules, cfgFile };
}

// 本地 provider id（例如 relay/another-model）→ { baseUrl, apiKey, apiType, model }
export function loadLocalLines(file = LOCAL_LINES) {
  try {
    if (!fs.existsSync(file)) return {};
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

export function assertActiveSeat(providerModel, seat, lines = loadLocalLines()) {
  requireActiveLine(providerModel, seat);
  if (Object.hasOwn(lines, providerModel)) requireActiveLine(providerModel, lines[providerModel]);
}

export function resolveProvider(providerModel, { rules } = {}) {
  // 先看本地线路表（例如把 Claude 指到 CC-MAX：key 来自环境变量）
  const local = loadLocalLines();
  assertActiveSeat(providerModel, null, local);
  const hit = local[providerModel];
  if (hit) {
    return {
      provider: hit.provider ?? providerModel.split('/')[0],
      model: hit.model ?? providerModel.split('/').slice(1).join('/'),
      baseUrl: hit.baseUrl,
      apiType: hit.apiType ?? 'openai-chat-completions',
      apiKey: hit.keyEnv ? resolveKey(hit.keyEnv) : undefined,
      keyEnv: hit.keyEnv ?? null,
    };
  }
  const list = rules ?? loadProviders().rules;
  const [providerId, ...rest] = String(providerModel).split('/');
  const model = rest.join('/');
  const rule = list.find((r) => (r.config.modelOrder ?? r.config.personalModelIds ?? []).includes(model));
  if (!rule) return null;
  requireActiveLine(rule.id, rule);
  requireActiveLine(rule.id, rule.config);
  return {
    provider: providerId,
    model,
    baseUrl: rule.config.api.baseUrl,
    apiType: rule.config.api.type,
    apiKey: rule.config.access?.apiKey,
  };
}

// A task has one approved target. Do not consult generic fallback rules,
// the registry, fake-model fixtures or an alternative vendor if it is missing.
function taskConnection(plan) {
  assert(!process.env.COUNCIL_FAKE_MODEL, 'E_STATE', '实际执行不能使用演练响应');
  const target = confirmedTarget(plan, loadLocalLines());
  const credential = target.keyEnv ? process.env[target.keyEnv] : null;
  if (target.keyEnv) {
    assert(typeof credential === 'string' && /^[\x21-\x7e]+$/.test(credential),
      'E_STATE', '实际执行须在当前进程配置预览所列的环境变量，不能把值写入卡片或线路表');
    assert(!plan.user.includes(credential) && !plan.system.includes(credential),
      'E_STATE', '材料包含本线路的认证信息，请清理后重做预览');
  }
  return { target, credential };
}

export function checkTaskTransport(plan) {
  taskConnection(plan);
  return true;
}

async function callTask(plan) {
  const { target, credential } = taskConnection(plan);
  const headers = { 'content-type': 'application/json' };
  if (credential) headers.authorization = 'Bearer ' + credential;
  const body = JSON.stringify({
    model: target.model, max_tokens: plan.maxTokens,
    ...(plan.responseFormat ? { response_format: plan.responseFormat } : {}),
    messages: [{ role: 'system', content: plan.system }, { role: 'user', content: plan.user }],
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    const res = await fetch(target.baseUrl + '/chat/completions', {
      method: 'POST', redirect: 'error', signal: controller.signal, headers, body,
    });
    if (!res.ok || res.redirected) throw Error();
    const json = await res.json();
    if (!json || typeof json !== 'object' || Array.isArray(json) || json.error) throw Error();
    return taskResponse(target, json, credential);
  } catch {
    // Do not attach the raw transport error as a cause. Its text is untrusted
    // and may contain credentials. A missing answer is never retried here.
    assert(false, 'E_STATE', '无法核对实际响应，先核对本次派发和用量，不能自动重发');
  } finally { clearTimeout(timer); }
}

// 统一调用：超时、可注入假响应（测试用）、只返回文本与用量
// A tokenizer can drop a trailing bracket. A copied packet without any
// marker still has to contain an independent answer before it is collected.
function repeatsPacket(prompt, text) {
  if (/^[ \t]*<{2,}[ \t]*PACKET_(?:BEGIN|END)>*[ \t]*\r?$/mi.test(text)) return true;
  if (text.length < 40 || typeof prompt !== 'string') return false;
  const begin = '<<<PACKET_BEGIN>>>';
  const i = prompt.indexOf(begin), j = prompt.lastIndexOf('<<<PACKET_END>>>');
  if (i < 0 || j <= i + begin.length) return false;
  const lines = value => value.split(/\r?\n/)
    .map(line => line.trim().replace(/^#{1,6}[ \t]+/, '').replace(/\s+/g, ' '))
    .filter(Boolean);
  const source = new Set(lines(prompt.slice(i + begin.length, j)));
  const answer = lines(text);
  return answer.length > 0 && answer.every(line => source.has(line));
}

function localReviewFormat(name) {
  const record = properties => ({
    type: 'object', additionalProperties: false,
    required: Object.keys(properties), properties,
  });
  const text = { type: 'string', minLength: 1 };
  const issue = record({
    severity: { type: 'string', enum: ['high', 'medium', 'low'] },
    location: text, problem: text, evidence: text,
  });
  return { type: 'json_schema', json_schema: {
    name: 'council_review', strict: true,
    schema: record({
      reviewer: { type: 'string', enum: [name] },
      verdict: { type: 'string', enum: ['pass', 'fail'] },
      issues: { type: 'array', items: issue },
    }),
  } };
}

export async function callModel(options) {
  if (Object.hasOwn(options, 'taskPlan')) {
    assert(Object.keys(options).length === 1, 'E_STATE', '任务请求不接受预览之外的选项');
    return callTask(options.taskPlan);
  }
  const { providerModel, system, user, maxTokens = 4096, timeoutMs = 180_000 } = options;
  // 测试模式：不联网
  assertActiveSeat(providerModel);
  if (process.env.COUNCIL_FAKE_MODEL) {
    const fake = JSON.parse(process.env.COUNCIL_FAKE_MODEL);
    const text = fake[providerModel] ?? `# 假席位\n立场：这是测试回复（${providerModel}）。\n`;
    if (text === '__THROW__') throw new Error(`假线路失败：${providerModel}`);
    await new Promise((r) => setTimeout(r, 5));
    return { text, chars: [...text].length, bytes: Buffer.byteLength(text), usage: { prompt_tokens: 10, completion_tokens: 20 }, ms: 5, fake: true };
  }

  const p = resolveProvider(providerModel);
  if (!p) throw new Error(`本机 provider 配置里找不到模型：${providerModel}
下一步：把 providers.example.json 复制成 providers.local.json（放在本包根目录），补上这条 provider_model；里面只写 keyEnv（环境变量名），不要把 key 写进文件。`);
  // Allow credential-free operation only for an explicit, matching local
  // provider entry. Do not extend this exception to fallback providers.
  const localOllama = p.provider === 'ollama' && p.keyEnv === null && !p.apiKey &&
    p.apiType === 'openai-chat-completions' && p.baseUrl === 'http://127.0.0.1:11434/v1' &&
    typeof p.model === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9.:_-]*$/.test(p.model) &&
    providerModel === 'ollama/' + p.model && Object.hasOwn(loadLocalLines(), providerModel);
  if (!localOllama && !p.apiKey) {
    throw new Error(p.keyEnv
      ? `线路 ${p.provider} 需要环境变量 ${p.keyEnv}（现在没设）：设好再跑，不要把 key 写进文件`
      : `provider ${p.provider} 没有 apiKey`);
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    let res;
    let json;
    if (p.apiType === 'anthropic-messages') {
      res = await fetch(`${p.baseUrl}/v1/messages`, {
        method: 'POST', redirect: 'error',
        signal: ctl.signal,
        headers: { 'x-api-key': p.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: p.model, max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: user }],
        }),
      });
      json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(options.reviewName ? '审核服务返回 HTTP ' + res.status :
        `HTTP ${res.status}：${json?.error?.message ?? '无错误体'}`);
      return {
        text: (json?.content ?? []).map((c) => c.text ?? '').join(''),
        usage: json?.usage ?? null,
        ms: Date.now() - t0,
        provider: p.provider,
        model: p.model,
      };
    }

    res = await fetch(`${p.baseUrl}/chat/completions`, {
      method: 'POST', redirect: 'error',
      signal: ctl.signal,
      headers: localOllama ? { 'content-type': 'application/json' } :
        { authorization: 'Bearer ' + p.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: p.model, max_tokens: maxTokens,
        ...(localOllama && options.reviewName ? { response_format: localReviewFormat(options.reviewName) } : {}),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
    });
    json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(options.reviewName ? '审核服务返回 HTTP ' + res.status :
      `HTTP ${res.status}：${json?.error?.message ?? '无错误体'}`);
    if (options.reviewName && !localOllama) {
      const reply = taskResponse({ vendor: p.provider, model: p.model }, json ?? {}, p.apiKey);
      assert(!json?.error && !reply.fake && reply.model === p.model && reply.finish === 'stop' && reply.text.trim(),
        'E_STATE', '审核响应未正常结束、模型不符或包含额外动作，请核实本次请求',
        { reviewRejected: true, usage: reply.usage, finish: 'invalid', fake: !!reply.fake });
      json.usage = reply.usage;
    }
    if (localOllama) {
      const reply = taskResponse({ vendor: p.provider, model: p.model }, json, null);
      const text = reply.text.trim();
      const indexed = new Set([...text.matchAll(/^\s*\d+\s*:\s*(?:-\s*)?(id|mode|privacy|question|seats|model_key|provider_model)\s*:/gm)].map(m => m[1]));
      const copied = /^WROTE(?:\s|$)/i.test(text) || indexed.size >= 3 ||
        (!options.reviewName && repeatsPacket(user, text));
      const truncated = json?.choices?.[0]?.finish_reason === 'length';
      // Keep only typed counters for rejected answers. Do not log a response
      // body, a provider's extra fields or a path echoed by a model.
      assert(!reply.fake && reply.model === p.model && reply.finish === 'stop' && text && !copied,
        'E_STATE', copied ? '本机应答复写了议题、标记、索引或写入回执，请核对正文' :
          truncated ? '本机应答被截断，未作为完整答复收取' : '本机应答未完整结束、模型不符或含有额外动作，请核对模型记录',
        { localRejected: true, finish: truncated ? 'length' : copied ? 'echo' : 'invalid',
          usage: reply.usage, fake: !!reply.fake });
      json.usage = reply.usage;
    }
    const msg = json?.choices?.[0]?.message ?? {};
    const text = msg.content ?? '';
    const reasoning = msg.reasoning_content ?? msg.reasoning ?? '';
    // thinking 型模型：预算被思考吃光时 content 是空的——说清原因，别报「回复太短 0 字节」
    if (!text.trim() && reasoning) {
      throw new Error(`思考把 token 预算吃光了（reasoning ${String(reasoning).length} 字，content 空）：加大 max_tokens 或换非 thinking 型号`);
    }
    return {
      text,
      chars: [...text].length,
      bytes: Buffer.byteLength(text),
      reasoning_chars: String(reasoning).length,
      finish: json?.choices?.[0]?.finish_reason ?? null,
      usage: json?.usage ?? null,
      ms: Date.now() - t0,
      provider: p.provider,
      model: p.model,
    };
  } finally {
    clearTimeout(timer);
  }
}

// 本机哪几家有 key（不打印 key）。只按域名取一个短标签，不内置任何厂商清单：
// 127.0.0.1 / localhost 记 local，其余取主域名（api.example.com → example）。
export function linesSummary({ rules } = {}) {
  const list = rules ?? loadProviders().rules;
  const out = [];
  for (const r of list) {
    if (excludedLine(r.id, r) || excludedLine(r.id, r.config)) continue;
    const base = String(r.config?.api?.baseUrl ?? '');
    let provider = base;
    try {
      const host = new URL(base.includes('://') ? base : `https://${base}`).hostname;
      provider = /^(?:127\.0\.0\.1|localhost|0\.0\.0\.0)$/.test(host)
        ? 'local'
        : (host.split('.').length >= 2 ? host.split('.').slice(-2, -1)[0] : host);
    } catch { /* 不是 URL 就原样留着 */ }
    if (!out.includes(provider)) out.push(provider);
  }
  return out;
}
