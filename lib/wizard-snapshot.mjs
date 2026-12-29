// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// P2A v1：向导状态的纯快照白名单。只取列明字段，返回全新对象，不改输入。
const HOST_FIELDS = ['kind', 'bound_at', 'bound_by'];
const CONFIRMATION_FIELDS = ['step', 'by', 'at'];
const SHEET_FIELDS = ['stage', 'file', 'by', 'at', 'sha256'];

const ERR = Object.freeze({
  state: 'wizardSnapshot: state 必须是对象',
  host: 'wizardSnapshot: host 必须是对象记录',
  confirmations: 'wizardSnapshot: confirmations 必须是数组',
  sheets: 'wizardSnapshot: sheets 必须是数组',
  record: 'wizardSnapshot: 列表项必须是对象记录',
  text: 'wizardSnapshot: 所需字段必须是无首尾空白的非空字符串',
});

function isRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function requiredText(value) {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) {
    throw new TypeError(ERR.text);
  }
  return value;
}

function pick(source, fields, badRecord) {
  if (!isRecord(source)) throw new TypeError(badRecord);
  const out = {};
  for (const field of fields) out[field] = requiredText(source[field]);
  return out;
}

function pickList(state, key, fields, badArray) {
  const value = state[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(badArray);
  return Array.from(value, (item) => pick(item, fields, ERR.record));
}

export function wizardSnapshot(state) {
  if (!isRecord(state)) throw new TypeError(ERR.state);
  const out = {};
  if (state.host !== undefined) out.host = pick(state.host, HOST_FIELDS, ERR.host);
  out.confirmations = pickList(state, 'confirmations', CONFIRMATION_FIELDS, ERR.confirmations);
  out.sheets = pickList(state, 'sheets', SHEET_FIELDS, ERR.sheets);
  return out;
}
