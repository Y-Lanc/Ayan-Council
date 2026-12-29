// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 1B v6. A draft is input only. Runtime state is derived locally and never inherited.
import fs from 'node:fs';
import { assertActiveSeat } from './providers.mjs';
import path from 'node:path';
import { assert } from './error.mjs';
import { checkCommand, isScriptExec } from './handoff.mjs';
import { taskModel } from './task-route.mjs';
import { executionMode } from './task-execution.mjs';

import { component, taskId, digest, isText, relativeParts, checkedPath } from './task-paths.mjs';
const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const invalid = (ok, message) => assert(ok, 'E_CARD_INVALID', message);

export function readMaterial(root, item, { copy = false } = {}) {
  const rel = relativeParts(item.path).join(path.sep);
  const file = checkedPath(root, rel, { missing: true, single: copy });
  let bytes;
  try { bytes = fs.readFileSync(file); }
  catch { assert(false, 'E_MATERIAL_DRIFT', '材料不存在或不可读：' + item.path); }
  assert(bytes.length === item.bytes && digest(bytes) === item.sha256, 'E_MATERIAL_DRIFT',
    '材料字节数或 sha256 与卡上不符：' + item.path);
  return bytes;
}

export function materialCopies(dir, card) {
  const base = checkedPath(dir, 'readonly-materials', { kind: 'dir' });
  return card.materials.map(item => ({ path: item.path, sha256: item.sha256,
    text: readMaterial(base, item, { copy: true }).toString('utf8') }));
}

function validTime(s) {
  if (typeof s !== 'string') return false;
  const match = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(s);
  if (!match || !Number.isFinite(Date.parse(s))) return false;
  const day = new Date(match[1] + 'T00:00:00Z');
  return Number.isFinite(+day) && day.toISOString().slice(0, 10) === match[1];
}

export function checkSeat(seat, { offline = false } = {}) {
  invalid(plain(seat) && component(seat.name) && /^[A-Za-z0-9._-]+$/.test(seat.name), 'seat.name 必填且只用字母数字 . _ -');
  invalid(!/^(?:review-b|review-lead|review-a|final-owner)$/i.test(seat.name), '执行席不能使用复核人或最终验收人的名称');
  invalid(Object.keys(seat).every(k => ['name', 'provider', 'provider_model'].includes(k)), '执行席只能指定名称和模型线路');
  invalid(isText(seat.provider) && isText(seat.provider_model), 'seat.provider 和 seat.provider_model 都要填写');
  assertActiveSeat(seat.provider_model, seat, offline ? {} : undefined);
  taskModel(seat);
}

// Keep the limits in work.mjs. taskflow imports them and supplies the same values here.
export function checkDraft(card, baseDir, tokensCap, cnyCap) {
  invalid(plain(card), '任务卡必须是 JSON 对象');
  taskId(card.id);
  invalid(isText(card.council) && card.council === card.council.trim(), 'council 必须注明来源会商');
  invalid(card.status === 'draft', '新卡 status 必须为 draft');
  invalid(isText(card.created_by) && card.created_by === card.created_by.trim() && !/[\p{Cc}\p{Cf}]/u.test(card.created_by),
    'created_by 必须是明确的发卡人，不能含首尾空格和控制字符');
  invalid(validTime(card.created_at), 'created_at 必须是带时区的真实 ISO 日期时间');
  invalid(isText(card.question), 'question 必填');
  invalid(Array.isArray(card.materials), 'materials 必须是数组（可空）');
  invalid(plain(card.deliverable) && card.deliverable.kind === 'conclusion+basis+unknowns+next',
    'deliverable.kind 只认 conclusion+basis+unknowns+next');
  invalid(plain(card.budget) && Object.hasOwn(card.budget, 'max_tokens') && Object.hasOwn(card.budget, 'max_cny'),
    'budget 必须填写 max_tokens 与 max_cny');
  const { max_tokens: mt, max_cny: mc } = card.budget;
  assert(Number.isSafeInteger(mt) && mt > 0 && mt <= tokensCap, 'E_BUDGET_OVER_CAP', 'max_tokens 必须是正整数且不超过 ' + tokensCap);
  assert(Number.isFinite(mc) && mc > 0 && mc <= cnyCap, 'E_BUDGET_OVER_CAP', 'max_cny 必须是正数且不超过 ' + cnyCap);
  const mode = executionMode(card);
  invalid(mode !== 'live' || card.source?.kind === 'project-task-v1',
    '实际执行必须从已核对的项目任务制卡，不接受没有项目来源的卡');
  invalid(card.acceptance === undefined || isText(card.acceptance), 'acceptance 需要非空文字');
  checkSeat(card.seat, { offline: mode === 'demo' });
  assert(card.seat.provider !== 'relay' || mode === 'live', 'E_ROUTE_RELAY',
    '中转执行仅用于有项目来源、明确计价并逐次确认的实际派发');
  invalid(Array.isArray(card.verify_commands), 'verify_commands 必须是数组（可空）');
  const seen = new Set();
  for (const m of card.materials) {
    invalid(plain(m) && typeof m.sha256 === 'string' && /^[0-9a-f]{64}$/.test(m.sha256) &&
      Number.isSafeInteger(m.bytes) && m.bytes >= 0, '材料要有 path、sha256、非负整数字节数 bytes');
    const name = relativeParts(m.path).join('/').normalize('NFC').toLowerCase();
    invalid(!seen.has(name), '材料路径重复：' + m.path);
    seen.add(name);
    readMaterial(baseDir, m);
  }
  for (const argv of card.verify_commands) {
    invalid(Array.isArray(argv) && argv.length && argv.every(a => typeof a === 'string'), 'verify_commands 每项必须是字符串数组');
    checkCommand(argv, { cardDir: baseDir, cwd: 'out', checkExists: false });
    assert(mode === 'manual' || !isScriptExec(argv), 'E_CMD_DENIED',
      '自动生成的回件只含结果和结论。另附验收脚本请用手工交件并逐份核准');
  }
  const input = new Set(['id', 'question', 'materials', 'deliverable', 'budget', 'seat', 'council', 'status', 'created_by',
    'created_at', 'verify_commands', 'source', 'revision', 'replaces', 'acceptance', 'execution']);
  for (const field of Object.keys(card)) invalid(input.has(field), '新建卡不得预填运行记录或未知字段：' + field);
  return card;
}
