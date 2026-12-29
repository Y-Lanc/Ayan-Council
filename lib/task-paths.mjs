// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { assert } from './error.mjs';
export const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const isText = value => typeof value === 'string' && value.trim().length > 0;
const invalid = (ok, message) => assert(ok, 'E_CARD_INVALID', message);
const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/i;
export const component = s => isText(s) && !/[<>:"/\\|?*\x00-\x1f]/.test(s) &&
  !/[. ]$/.test(s) && !device.test(s) && s === s.trim();

export function taskId(id) {
  invalid(component(id) && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(id) &&
    !Object.hasOwn(Object.prototype, id), '卡号必须是安全的单个名称，不许保留名、前导点、路径或空格');
  return id;
}

export function relativeParts(rel, code = 'E_CARD_INVALID') {
  assert(isText(rel) && rel.split(/[\\/]/).every(component), code, '只允许安全相对路径，不能含空段、绝对路径、保留名、. 或 ..');
  return rel.split(/[\\/]/);
}

// The root is supplied by the operator. Do not follow links below it, including
// broken links. Never use a string-prefix check as the only containment proof.
export function checkedPath(root, rel, { kind = 'file', missing = false, code = 'E_CARD_INVALID', single = true } = {}) {
  const parts = relativeParts(rel, code);
  let file = path.resolve(root);
  for (const [i, part] of parts.entries()) {
    file = path.join(file, part);
    let stat;
    try { stat = fs.lstatSync(file, { throwIfNoEntry: false }); }
    catch { assert(false, code, '无法核对任务路径：' + rel); }
    if (!stat && missing) return path.resolve(file, ...parts.slice(i + 1));
    const directory = i < parts.length - 1 || kind === 'dir';
    assert(stat && !stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && (!single || stat.nlink === 1)),
      code, '任务路径不存在、类型错误或包含链接：' + rel);
  }
  return file;
}
