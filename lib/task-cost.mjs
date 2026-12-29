// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。

// Rates are in CNY per million tokens. Keep comparisons in integer units
// (1e-12 CNY). Input capacity is an estimate, never a billing guarantee.
import { assert } from './error.mjs';
import { CAP_CNY, CAP_TOKENS, DAY_CAP_CNY } from './work.mjs';

const invalid = (ok, message) => assert(ok, 'E_CARD_INVALID', message);
const within = (ok, message) => assert(ok, 'E_BUDGET_OVER_CAP', message);

// Decimal scale without rounding a budget up. A tariff must be expressible
// exactly at its supported precision. No floating-point tolerance on caps.
function units(n, places, exact = false) {
  const [mantissa, exponent = '0'] = String(n).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const scale = places + Number(exponent) - fraction.length;
  const integer = BigInt(whole + fraction);
  if (scale >= 0) return integer * 10n ** BigInt(scale);
  const divisor = 10n ** BigInt(-scale);
  if (exact) invalid(integer % divisor === 0n, '单价最多支持六位小数，请核对报价');
  return integer / divisor;
}

// JSON stores decimal numbers. The smallest finite positive Number prints
// as 5e-324. Compare these exact printed values without rounding each card.
export function dailyTotal(values) {
  let total = 0n;
  for (const value of values) {
    within(Number.isFinite(value) && value >= 0, '日累计台账只能记录非负、有限金额');
    total += units(value, 324, true);
  }
  const digits = total.toString().padStart(325, '0');
  const fraction = digits.slice(-324).replace(/0+$/, '');
  return { withinCap: total <= units(DAY_CAP_CNY, 324), text: digits.slice(0, -324) + (fraction ? '.' + fraction : '') };
}

export const paidSeat = seat => ['official', 'relay'].includes(seat?.provider);

export function rateUnits(rates) {
  return [rates.input_per_million, rates.output_per_million].map(price => {
    invalid(Number.isFinite(price) && price > 0, '付费线路须明确输入和输出单价，单位为每百万 token 的元数');
    return units(price, 6, true);
  });
}

const cny = value => Number(value) / 1e12;

export function capacity(budget, rates, inputEstimate) {
  within(Number.isSafeInteger(budget?.max_tokens) && budget.max_tokens > 0 && budget.max_tokens <= CAP_TOKENS &&
    Number.isFinite(budget?.max_cny) && budget.max_cny > 0 && budget.max_cny <= CAP_CNY, '任务预算不完整或超过单卡上限');
  const [input, output] = rates ? rateUnits(rates) : [0n, 0n];
  const available = units(budget.max_cny, 12) - BigInt(inputEstimate) * input;
  const room = budget.max_tokens - inputEstimate;
  within(room > 0 && available >= output, '按输入估算与给定单价，已无剩余输出额度。请先核对材料和预算');
  const maxTokens = output ? Math.min(room, Number(available / output)) : room;
  const total = input * BigInt(inputEstimate) + output * BigInt(maxTokens);
  return { inputEstimate, maxTokens, estimated_cny: cny(total) };
}

function count(raw, first, second) {
  if (Object.hasOwn(raw, first) && Object.hasOwn(raw, second) && raw[first] !== raw[second]) return null;
  const chosen = Object.hasOwn(raw, first) ? raw[first] : raw[second];
  return Number.isSafeInteger(chosen) && chosen >= 0 ? chosen : null;
}

export function measure(plan, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = count(raw, 'prompt_tokens', 'input_tokens');
  const output = count(raw, 'completion_tokens', 'output_tokens');
  if (input === null || input === 0 || output === null) return null;
  const tokens = input + output;
  if (!Number.isSafeInteger(tokens) || (Object.hasOwn(raw, 'total_tokens') && tokens !== raw.total_tokens)) return null;
  const [a, b] = plan.rates ? rateUnits(plan.rates) : [0n, 0n];
  const cost = a * BigInt(input) + b * BigInt(output);
  const over = [];
  if (tokens > plan.budget.max_tokens) over.push('总 token 超过本卡限制');
  if (output > plan.maxTokens) over.push('输出 token 超过本次请求上限');
  if (cost > units(plan.budget.max_cny, 12)) over.push('估算金额超出本卡限制');
  return { usage: { input, output, tokens, estimated_cny: cny(cost) }, over };
}
