// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 叫醒信号（2.1）：只写一个 JSON 文件，不碰进程、不调模型。
//   · 每个工作台有自己的监听（实施甲侧叫醒脚本 / 签收员侧桥）；按钮这边只负责「把信号文件落到约定的目录」。
//   · 本侧写 wake-manual.json，对侧写 wake-manual-peer.json（或 --wake-peer-file 指定的路径）。
//   · 监听方读到信号后：立刻跑一轮 + 定期轮询的倒计时从读到的时刻重算；读完自己删文件。
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const SELF_FILE = 'wake-manual.json';
export const PEER_FILE = 'wake-manual-peer.json';
export const SIDES = ['self', 'peer'];
const MAX_NOTE = 500;

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
function storeRecord(file, data) {
  const tmp = path.join(path.dirname(file), '.wake-' + randomUUID() + '.tmp');
  const fd = fs.openSync(tmp, 'wx');
  try {
    try { fs.writeFileSync(fd, JSON.stringify(data, null, 2), 'utf8'); }
    finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* 已替换，或现场仍被占用 */ }
  }
}

// 信号文件路径：side=self 固定在本侧目录；side=peer 可被 peerFile 覆盖
export function signalFile(dir, side = 'self', { peerFile } = {}) {
  if (!SIDES.includes(side)) throw new Error(`unknown side: ${side}（只认 self / peer）`);
  if (side === 'peer' && peerFile) return path.resolve(peerFile);
  return path.join(path.resolve(dir), side === 'peer' ? PEER_FILE : SELF_FILE);
}

function readRecord(file) {
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  if (!j || j.kind !== 'wake') return null;
  return {
    at: String(j.at ?? ''),
    by: String(j.by ?? ''),
    note: String(j.note ?? ''),
    side: String(j.side ?? ''),
  };
}

// 写一条叫醒信号（原子替换：先写 .tmp 再 rename，监听方不会读到半个文件）
export function writeSignal(dir, side, { by = '本机', note = '', peerFile, now = new Date() } = {}) {
  const file = signalFile(dir, side, { peerFile });
  const text = String(note ?? '').trim();
  if (text.length > MAX_NOTE) throw new Error(`note 太长（${text.length} > ${MAX_NOTE}）`);
  const record = { kind: 'wake', side, by: String(by || '本机'), note: text, at: now.toISOString() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  storeRecord(file, record);
  return { file, record };
}

// 读两侧的现状：没有文件就是 null（监听方消费后会删掉，所以「有文件」= 还没被接走）
export function readSignals(dir, { peerFile } = {}) {
  const selfFile = signalFile(dir, 'self');
  const peerPath = signalFile(dir, 'peer', { peerFile });
  return {
    dir: path.resolve(dir),
    selfFile,
    peerFile: peerPath,
    self: readRecord(selfFile),
    peer: readRecord(peerPath),
  };
}

// ---------- 叫醒设置（开关 / 时间窗 / 间隔）：页面写、监听方读，同一个 JSON ----------
export const SETTINGS_FILE = 'wake-settings.json';
export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  weekdayStart: 18,   // 工作日几点开（含）
  weekdayEnd: 6,      // 次日几点关（不含）
  weekend: true,      // 周末全天开
  intervalSec: 60,    // 监听方轮询间隔（秒）
});
const clampInt = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt;
};

export function settingsFile(dir) {
  return path.join(path.resolve(dir), SETTINGS_FILE);
}

export function readSettings(dir, { file } = {}) {
  const f = file ? path.resolve(file) : settingsFile(dir);
  let j = {};
  try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* 没有就用默认 */ }
  if (!isObject(j)) j = {};
  return {
    enabled: j.enabled === undefined ? DEFAULT_SETTINGS.enabled : Boolean(j.enabled),
    weekdayStart: clampInt(j.weekdayStart, 0, 23, DEFAULT_SETTINGS.weekdayStart),
    weekdayEnd: clampInt(j.weekdayEnd, 0, 23, DEFAULT_SETTINGS.weekdayEnd),
    weekend: j.weekend === undefined ? DEFAULT_SETTINGS.weekend : Boolean(j.weekend),
    intervalSec: clampInt(j.intervalSec, 30, 3600, DEFAULT_SETTINGS.intervalSec),
  };
}

export function writeSettings(dir, patch, { file } = {}) {
  const f = file ? path.resolve(file) : settingsFile(dir);
  const next = { ...readSettings(dir, { file: f }) };
  for (const k of ['enabled', 'weekend']) if (patch[k] !== undefined) next[k] = Boolean(patch[k]);
  for (const k of ['weekdayStart', 'weekdayEnd']) if (patch[k] !== undefined) next[k] = clampInt(patch[k], 0, 23, next[k]);
  if (patch.intervalSec !== undefined) next.intervalSec = clampInt(patch.intervalSec, 30, 3600, next.intervalSec);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  storeRecord(f, next);
  return { file: f, settings: next };
}

// 时间窗判定（纯函数；监听方照抄，别各写一套）
//   · 总开关关 → false
//   · 周末且 weekend=true → true
//   · 起点=终点 → 全天（true）
//   · 日间与跨午夜都包含起点、不含终点，使用本机时间
export function isWithinWindow(settings, date = new Date()) {
  const st = settings ?? DEFAULT_SETTINGS;
  if (!st.enabled) return false;
  const day = date.getDay(); // 0=周日 6=周六
  if ((day === 0 || day === 6) && st.weekend) return true;
  if (st.weekdayStart === st.weekdayEnd) return true;
  const h = date.getHours();
  return st.weekdayStart < st.weekdayEnd
    ? h >= st.weekdayStart && h < st.weekdayEnd
    : h >= st.weekdayStart || h < st.weekdayEnd;
}

// 网页同时区分文件缺失、格式不符和正常记录。在旧页提交时再核对一次，
// 防止无意覆盖别人刚写的文件。摘要用于识别变化，不承担身份认证。
const revision = (role, file, raw) => createHash('sha256')
  .update(role).update('\0').update(file).update(raw === null ? '\0absent' : '\0present')
  .update(raw ?? '').digest('hex');
const bounds = { weekdayStart:[0,23], weekdayEnd:[0,23], intervalSec:[30,3600] };
const inRange = (n, [min,max]) => Number.isInteger(n) && n >= min && n <= max;
function healthy(role, data) {
  if (!isObject(data)) return false;
  if (role === 'settings') {
    if (data.kind === 'wake' || !['enabled','weekend',...Object.keys(bounds)].some(k => Object.hasOwn(data,k))) return false;
    return ['enabled','weekend'].every(k => data[k] === undefined || typeof data[k] === 'boolean') &&
      Object.entries(bounds).every(([k,range]) => data[k] === undefined || inRange(data[k], range));
  }
  return data.kind === 'wake' && data.side === role && typeof data.by === 'string' && !!data.by.trim() &&
    typeof data.at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(data.at) &&
    Number.isFinite(Date.parse(data.at)) && typeof data.note === 'string' && data.note.length <= MAX_NOTE;
}

function inspect(role, file) {
  try {
    const info = fs.lstatSync(file, { throwIfNoEntry:false });
    if (!info) {
      return { file, status:'absent', data:role === 'settings' ? DEFAULT_SETTINGS : null,
        revision:revision(role, file, null) };
    }
    if (!info.isFile()) return { file, status:'invalid' };
    const raw = fs.readFileSync(file);
    const data = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
    if (healthy(role, data)) {
      return { file, status:'present', data:role === 'settings' ? { ...DEFAULT_SETTINGS, ...data } : data,
        revision:revision(role, file, raw) };
    }
  } catch { /* 缺失与不可读取必须分开，页面不能替用户覆盖 */ }
  return { file, status:'invalid' };
}

function targetName(file) {
  // 如果父级还未建好，从已存在的共同祖先解析到将要写入的文件名。
  let parent = path.dirname(file);
  try {
    while (parent !== path.dirname(parent) && !fs.existsSync(parent)) parent = path.dirname(parent);
    return path.resolve(fs.realpathSync.native(parent), path.relative(parent,file));
  } catch { return path.resolve(file); }
}

export function wakeSnapshot(dir, { peerFile } = {}) {
  if (!dir) return null;
  const files = { self:signalFile(dir), peer:signalFile(dir,'peer',{ peerFile }), settings:settingsFile(dir) };
  const paths = Object.values(files).map(targetName);
  const distinct = new Set(paths.map(p => process.platform === 'win32' ? p.toLowerCase() : p));
  if (distinct.size !== paths.length) return { conflict:true };
  return Object.fromEntries(Object.entries(files).map(([k,f]) => [k, inspect(k,f)]));
}

function settingsFromForm(form, before) {
  const result = { ...before };
  for (const field of ['enabled','weekend']) {
    const values = form.getAll(field);
    if (values.length > 1 || (values.length && values[0] !== '1')) return null;
    result[field] = !!values.length;
  }
  for (const [key,range] of Object.entries(bounds)) {
    const values = form.getAll(key);
    if (!values.length && key === 'intervalSec' && !form.has('revision')) continue;
    if (values.length !== 1 || !/^\d+$/.test(values[0]) || !inRange(Number(values[0]),range)) return null;
    result[key] = Number(values[0]);
  }
  return result;
}

// 网页反馈只传固定的提示代号与本次文件摘要。路径、原因和注记都不进 URL。
export function submitWake(dir, action, form, { peerFile } = {}) {
  if (!dir) return 'issue=disabled';
  const type = action === 'settings' ? 'settings' : form.get('side');
  if (action !== 'settings' && (!SIDES.includes(type) || form.getAll('side').length !== 1)) return 'issue=fields';
  const board = wakeSnapshot(dir, { peerFile });
  if (board.conflict) return 'issue=conflict';
  const part = board[type];
  if (part.status === 'invalid') return 'issue=invalid';
  if (form.has('revision') && (form.getAll('revision').length !== 1 ||
    form.get('revision') !== part.revision)) return 'issue=changed';
  try {
    let saved;
    if (type === 'settings') {
      saved = settingsFromForm(form, part.data);
      if (!saved) return 'issue=fields';
      fs.mkdirSync(path.dirname(part.file), { recursive:true });
      storeRecord(part.file, saved);
    } else {
      const note = form.get('note') ?? '';
      const by = form.get('by')?.trim() || '看板';
      if (note.trim().length > MAX_NOTE || form.getAll('note').length > 1 || form.getAll('by').length > 1) return 'issue=fields';
      saved = writeSignal(dir, type, { note, by, peerFile }).record;
    }
    return 'saved=' + type + '&ref=' + revision(type, part.file, JSON.stringify(saved, null, 2));
  } catch { return 'issue=failed'; }
}
