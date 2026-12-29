// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// Active selection and execution use the same exclusions. Historical evidence
// keeps its original identifiers and remains readable without invoking a model.
import { assert } from './error.mjs';

const brand = /(?:^|[./:_\s-])(?:ark(?:[-_]?(?:coding[-_]?)?plan|[-_]?code)?|volc(?:engine|engineapi|es)?|volcano(?:[-_]?engine)?|huoshan|doubao)(?=$|[./:_\s-])/i;
const domain = /(?:^|\.)(?:volces\.com|volcengine\.com|volcengineapi\.com|volcengine\.cn|volcengineapi\.cn|doubao\.com)$/i;

export function excludedModel(value) {
  if (typeof value !== 'string') return false;
  const id = value.normalize('NFKC').replace(/\p{Cf}/gu, '').trim();
  return brand.test(id) || /火山(?:方舟|引擎)?|豆包/.test(id);
}

export function excludedEndpoint(value) {
  if (value == null || value === '') return false;
  // Provider configuration is JSON. A non-string (e.g. a one-element array)
  // must never be coerced into a different destination by the HTTP client.
  if (typeof value !== 'string') return true;
  // First use the same WHATWG parser as fetch. Bare hosts with optional
  // ports have no hostname on that pass, so also handle the scheme-less form.
  for (const candidate of [value, 'https://' + value.trim()]) {
    let url;
    try { url = new URL(candidate); }
    catch { continue; }
    if (url.hostname) return domain.test(url.hostname.toLowerCase().replace(/\.+$/, ''));
  }
  return excludedModel(value);
}

export function excludedLine(key, line) {
  return [key, line?.name, line?.seat, line?.provider, line?.model, line?.model_key, line?.provider_model].some(excludedModel) ||
    excludedEndpoint(line?.baseUrl) || excludedEndpoint(line?.api?.baseUrl);
}

export function requireActiveLine(key, line) {
  assert(!excludedLine(key, line), 'E_ROUTE_EXCLUDED', '会商台已停用火山线路。请重新选席，不会自动切换到其他服务');
}
