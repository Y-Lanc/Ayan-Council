// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
/**
 * 会商台 2.x · V2C0-v1 · 任务收件正文结构校验（1B-R1 / 1B-R2）
 *
 * 唯一导出：checkReceiptBody(value, materials)
 *   - 合格返回空字符串 ''；不合格返回指出缺项/位置的简短中文字符串。
 *   - 纯函数：Node >= 20，无依赖、无 I/O、不抛错、不改输入。
 *   - materials 为已核验数组，每项 { path, sha256, text }。
 *     （materials 自身的可信度由调用方保证；本函数只读它做依据核对，并防御性处理畸形入参。）
 */

/**
 * 按 CRLF / LF / CR 切行后的行数。
 * 空文本 0 行；末尾的单个换行不增加一行；连续换行之间的空行照常计数。
 * @param {string} text
 * @returns {number}
 */
function countLines(text) {
  if (text === '') return 0;
  let breaks = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 13) { // CR：若紧跟 LF 则两个字符合起来算一个 CRLF 换行
      breaks++;
      if (i + 1 < text.length && text.charCodeAt(i + 1) === 10) i++;
    } else if (code === 10) { // LF
      breaks++;
    }
  }
  const last = text.charCodeAt(text.length - 1);
  const endsWithBreak = last === 13 || last === 10;
  return breaks + (endsWithBreak ? 0 : 1);
}

const SINGLE_LINE_RE = /^[1-9][0-9]*$/;
const RANGE_LINE_RE = /^([1-9][0-9]*)-([1-9][0-9]*)$/;

/**
 * 校验一条 basis 的 lines 是否合法且不越界。
 * 合法：单个正整数（number），或字符串 "1"、"1-2"（起止均为正序正整数，允许 "1-1"）。
 * 返回空字符串表示合格，否则返回简短原因（不含 "basis[i].lines" 前缀）。
 * @param {unknown} lines
 * @param {number} lineCount 对应材料的实际行数（>= 0）
 * @returns {string}
 */
function checkLines(lines, lineCount) {
  const max = BigInt(lineCount);
  if (typeof lines === 'number') {
    if (!Number.isInteger(lines)) {
      return '须为正整数，不接受小数或非整数数值';
    }
    if (lines <= 0) {
      return '须为正整数，不接受零或负数';
    }
    if (!Number.isSafeInteger(lines) || BigInt(lines) > max) {
      return `越界（材料共 ${lineCount} 行）`;
    }
    return '';
  }
  if (typeof lines === 'string') {
    if (SINGLE_LINE_RE.test(lines)) {
      if (BigInt(lines) > max) {
        return `越界（材料共 ${lineCount} 行）`;
      }
      return '';
    }
    const range = RANGE_LINE_RE.exec(lines);
    if (range !== null) {
      const start = BigInt(range[1]);
      const end = BigInt(range[2]);
      if (start > end) {
        return '倒序（起行大于止行）';
      }
      if (end > max) {
        return `越界（材料共 ${lineCount} 行）`;
      }
      return '';
    }
    return '格式不合法，只接受 "1" 或 "1-2" 这样的正序正整数写法（不接受零、负号、小数、前后空白或其它垃圾字符）';
  }
  return '缺失或类型不对，须为单个正整数或字符串 "1"、"1-2"';
}

/**
 * 校验收件正文 value 是否符合 1B-R1 产物结构、1B-R2 依据可指。
 * @param {unknown} value
 * @param {unknown} materials 已核验材料数组，每项 { path, sha256, text }
 * @returns {string} 合格返回 ''，否则为简短中文失败原因
 */
export function checkReceiptBody(value, materials) {
  try {
    // 1B-R1：value 必须是非数组对象
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return 'value 必须是非数组对象';
    }

    // 1B-R1：conclusion 非空白文本
    const conclusion = value.conclusion;
    if (typeof conclusion !== 'string' || conclusion.trim() === '') {
      return 'conclusion 缺失或为空白，必须是非空白字符串';
    }

    // 1B-R1：unknowns 必填字符串数组，可空，但不允许空白条目
    const unknowns = value.unknowns;
    if (!Array.isArray(unknowns)) {
      return 'unknowns 必填，必须是字符串数组（可为空数组）';
    }
    for (let i = 0; i < unknowns.length; i++) {
      const item = unknowns[i];
      if (typeof item !== 'string') {
        return `unknowns[${i}] 必须是字符串`;
      }
      if (item.trim() === '') {
        return `unknowns[${i}] 不能是空白条目`;
      }
    }

    // 1B-R1：next 必须是字符串（未要求非空白，空字符串也算字符串）
    if (typeof value.next !== 'string') {
      return 'next 缺失或类型不对，必须是字符串';
    }

    // 1B-R1：basis 必填数组，可空
    const basis = value.basis;
    if (!Array.isArray(basis)) {
      return 'basis 必填，必须是数组（可为空数组）';
    }

    // 防御性：materials 本应由调用方核验过；这里不抛错，返回可读原因
    if (!Array.isArray(materials)) {
      return 'materials 必须是数组，无法核对 basis';
    }

    // 1B-R2：每条 basis 的 path 逐字匹配材料、sha256 忽略大小写后一致、lines 不越界
    for (let i = 0; i < basis.length; i++) {
      const at = `basis[${i}]`;
      const item = basis[i];
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        return `${at} 必须是对象`;
      }

      const path = item.path;
      if (typeof path !== 'string') {
        return `${at}.path 缺失或类型不对，必须是字符串`;
      }

      // path：逐字相同（不改大小写、不做 Unicode 规范化、不裁剪空白、不换斜杠）
      let pathFound = false;
      for (let j = 0; j < materials.length; j++) {
        const m = materials[j];
        if (m !== null && typeof m === 'object' && m.path === path) {
          pathFound = true;
          break;
        }
      }
      if (!pathFound) {
        return `${at}.path 不在材料清单中（须与材料 path 逐字相同）：${path}`;
      }

      const sha = item.sha256;
      if (typeof sha !== 'string' || !/^[0-9a-fA-F]{64}$/.test(sha)) {
        return `${at}.sha256 缺失或格式不对，必须是 64 位十六进制字符串`;
      }

      // sha256：与同 path 的材料忽略十六进制大小写后一致；按“存在一份 path 与 sha 都对上的材料”判定
      let material = null;
      for (let j = 0; j < materials.length; j++) {
        const m = materials[j];
        if (
          m !== null && typeof m === 'object' && m.path === path &&
          typeof m.sha256 === 'string' && m.sha256.toLowerCase() === sha.toLowerCase()
        ) {
          material = m;
          break;
        }
      }
      if (material === null) {
        return `${at}.sha256 与材料不一致：${path}`;
      }
      if (typeof material.text !== 'string') {
        return `${at}.lines 无法核对：材料 text 不是字符串（${path}）`;
      }

      const lineErr = checkLines(item.lines, countLines(material.text));
      if (lineErr !== '') {
        return `${at}.lines ${lineErr}`;
      }
    }

    return '';
  } catch {
    // 例如入参带抛错的 getter；保证对外不抛错
    return '入参读取异常，无法校验';
  }
}
