// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// frontmatter 子集解析：只认规格用到的那几种写法，别的一律 E_FRONTMATTER。
// 支持：key: value；key: 后接块序列（- 标量 / - k: v 加续行）；行尾 # 注释；引号字符串；true/false；整数。
// 不支持：多行字符串 | >、三层以上嵌套、Tab 缩进、锚点、标签。
import { CouncilError } from './error.mjs';

const bad = (message, detail) => new CouncilError('E_FRONTMATTER', `frontmatter：${message}`, detail);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 去掉行尾注释：# 前面是空白、且不在引号里才算。
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

const indentOf = (line) => line.match(/^[ \t]*/)[0].length;

function scalar(raw) {
  const v = raw.trim();
  if (/^".*"$/.test(v) || /^'.*'$/.test(v)) return v.slice(1, -1);
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (v === '[]') return [];
  if (v === '{}') return {};
  if (v === 'null' || v === '~') return null;
  return v;
}

// 读取 "- xxx" 后面的值：要么是标量，要么是一张平铺的表（后续行比横线更深）。
function sequenceItem(lines, i, dash) {
  const indent = dash[1].length;
  const rest = dash[2];
  const deeper = [];
  let j = i + 1;
  while (j < lines.length && (lines[j].trim() === '' || indentOf(lines[j]) > indent)) deeper.push(lines[j++]);
  while (deeper.length && deeper[deeper.length - 1].trim() === '') deeper.pop();
  if (rest.trim() === '') {
    if (!deeper.length) return { value: null, next: j };
    return { value: parseBlock(deeper, Math.min(...deeper.map(indentOf))), next: j };
  }
  const looksLikeMap = /^[A-Za-z_][A-Za-z0-9_]*\s*:/.test(rest);
  if (!looksLikeMap) {
    if (deeper.length) throw bad('序列项是标量却还有更深的续行', { line: lines[i] });
    return { value: scalar(stripComment(rest)), next: j };
  }
  // 续行比横线深至少两格；多出来的缩进保留，交给下一层判断。
  const item = [rest, ...deeper.map((l) => l.slice(Math.min(indent + 2, indentOf(l))))];
  const value = parseBlock(item, 0);
  if (!isPlainObject(value)) throw bad('序列项的开头不是 键: 值', { line: lines[i] });
  return { value, next: j };
}

function parseSequence(lines, base) {
  const out = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i].trim() === '') { i++; continue; }
    const line = lines[i];
    if (/^\t/.test(line.match(/^[ \t]*/)[0])) throw bad('不能用 Tab 缩进', { line });
    if (indentOf(line) !== base) throw bad('序列项缩进不一致', { line });
    const dash = /^([ ]*)-[ ]?(.*)$/.exec(line);
    if (!dash) throw bad('块序列里出现了不是 "- " 的行', { line });
    const { value, next } = sequenceItem(lines, i, dash);
    out.push(value);
    i = next;
  }
  return out;
}

function parseMapping(lines, base) {
  const out = {};
  for (let i = 0; i < lines.length;) {
    if (lines[i].trim() === '') { i++; continue; }
    const line = stripComment(lines[i]);
    if (line.trim() === '') { i++; continue; }
    if (/^\t/.test(line.match(/^[ \t]*/)[0])) throw bad('不能用 Tab 缩进', { line: lines[i] });
    if (indentOf(line) !== base) throw bad('映射的键缩进不一致', { line: lines[i] });
    const m = /^([A-Za-z_][A-Za-z0-9_]*)[ ]*:[ ]?(.*)$/.exec(line.trimEnd());
    if (!m) throw bad('看不懂这一行（只认 键: 值）', { line: lines[i] });
    const key = m[1];
    if (Object.hasOwn(out, key)) throw bad(`重复的键：${key}`, { line: lines[i] });
    if (m[2].trim() === '') {
      const child = [];
      let j = i + 1;
      while (j < lines.length && (lines[j].trim() === '' || indentOf(lines[j]) > base)) child.push(lines[j++]);
      while (child.length && child[child.length - 1].trim() === '') child.pop();
      if (!child.length) throw bad(`「${key}:」后面是空的`, { line: lines[i] });
      const childBase = Math.min(...child.filter((l) => l.trim() !== '').map(indentOf));
      if (childBase <= base) throw bad(`「${key}:」的子块没有缩进`, { line: lines[i] });
      out[key] = parseBlock(child, childBase);
      i = j;
    } else {
      out[key] = scalar(m[2]);
      i++;
    }
  }
  return out;
}

// base：本块第一行有效内容的缩进。
function parseBlock(lines, base) {
  if (!lines.length) throw bad('空块');
  if (base > 4) throw bad('嵌套超过两层');
  const first = lines.find((l) => l.trim() !== '');
  return /^([ ]*)-([ ]|$)/.test(first) ? parseSequence(lines, base) : parseMapping(lines, base);
}

// 入口：整份文件文本 → { front, body }。body 是结束线之后的原文（不动字节）。
export function parseFrontmatter(text) {
  const src = text.replace(/^\uFEFF/, '');
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) throw bad('第一行必须是 ---，且要有对应的结束线');
  const inner = m[1].split(/\r?\n/);
  while (inner.length && inner[inner.length - 1].trim() === '') inner.pop();
  let front = {};
  if (inner.length) front = parseBlock(inner, 0);
  if (!isPlainObject(front)) throw bad('顶层必须是 键: 值');
  return { front, body: src.slice(m[0].length) };
}
