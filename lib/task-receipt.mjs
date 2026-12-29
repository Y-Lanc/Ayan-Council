// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
import fs from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { assert } from './error.mjs';
import { checkedPath, digest, isText } from './task-paths.mjs';
import { materialCopies } from './task-input.mjs';
import { checkReceiptBody } from './task-basis.mjs';

// Include every output, not just the two required names. Empty directories
// carry no deliverable bytes. Reject aliases, junctions, and special files.
export function snapshotFiles(folder, code = 'E_RESULT_SHAPE') {
  const entries = [];
  const names = new Set();
  function visit(rel) {
    const dir = rel ? checkedPath(folder, rel, { kind: 'dir', code }) : folder;
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = rel ? rel + '/' + item.name : item.name;
      const key = name.normalize('NFC').toLowerCase();
      assert(!names.has(key), code, '文件名重复或大小写冲突：' + name);
      names.add(key);
      if (item.isDirectory()) { visit(name); continue; }
      const file = checkedPath(folder, name, { code });
      const bytes = fs.readFileSync(file);
      entries.push({ path: name, bytes: bytes.length, sha256: digest(bytes) });
    }
  }
  visit('');
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return entries;
}

export function readReceipt(dir, card) {
  const materials = materialCopies(dir, card);
  const code = 'E_RESULT_SHAPE';
  const out = checkedPath(dir, 'out', { kind: 'dir', code });
  const files = snapshotFiles(out);
  const get = name => {
    const row = files.find(f => f.path === name);
    assert(row, code, '缺少 out/' + name);
    const data = fs.readFileSync(checkedPath(out, name, { code }));
    assert(isUtf8(data) && digest(data) === row.sha256, code, name + ' 非 UTF-8 或收件时发生变化');
    return data.toString('utf8').replace(/^\uFEFF/, '');
  };
  assert(isText(get('conclusion.md')), code, 'out/conclusion.md 不能空白');
  const json = get('result.json');
  let value;
  try { value = JSON.parse(json); }
  catch { assert(false, code, 'out/result.json 不是合法 JSON'); }
  const problem = checkReceiptBody(value, materials);
  assert(problem === '', code, problem);
  return { value, files, sha256: digest(JSON.stringify(files)) };
}

export function verifyReceipt(dir, card) {
  assert(card.current_attempt_id && card.receipt?.attempt_id === card.current_attempt_id &&
    card.attempts?.at(-1)?.id === card.current_attempt_id && !card.attempts.at(-1).archived,
    'E_STATE', '收件记录与本次派发不符，不能使用旧回包');
  const receipt = readReceipt(dir, card);
  assert(receipt.sha256 === card.receipt?.sha256, 'E_RESULT_SHAPE', '产物与收件时不一致，恢复原件或退回另建修订卡');
  return receipt;
}

// A retry preserves the bytes present at that moment, even if the failure
// itself was caused by a change to them. Preserve both points of comparison.
export function beforeArchive(item) {
  const saved = item.archived?.sha256;
  if (!saved) return '';
  const changed = [];
  if (item.output_sha256 && saved !== item.output_sha256) changed.push('生成');
  if (item.receipt?.sha256 && saved !== item.receipt.sha256) changed.push('收件');
  return changed.length ? '封存前回件已与' + changed.join('及') + '时的清单不同，请保留现场核对' : '';
}

// Audit sealed past attempts separately from the active receipt. Do not
// rebuild missing records, mutate history or interpret file contents.
export function auditArchives(dir, card) {
  const expected = (card.attempts ?? []).filter(x => x.archived);
  const issues = [];
  const add = (id, reason) => issues.push({ id, reason });
  let base;
  try {
    base = checkedPath(dir, 'attempts', { kind: 'dir', missing: true, code: 'E_STATE' });
    const ids = new Set(expected.map(a => a.id));
    if (fs.existsSync(base)) {
      for (const name of fs.readdirSync(base).sort()) {
        if (!ids.has(name)) add(name, '未登记的封存项');
      }
    }
  } catch { add('attempts', '封存根目录不可读或包含链接'); }
  for (const item of expected) {
    const { id, archived } = item;
    const prior = beforeArchive(item);
    if (prior) add(id, prior);
    const initial = issues.length;
    try {
      assert(/^[a-f0-9-]{36}$/.test(id), 'E_STATE', '无效尝试号');
      const attempt = checkedPath(dir, 'attempts/' + id, { kind: 'dir', code: 'E_STATE' });
      if (fs.readdirSync(attempt).some(name => name !== 'out')) add(id, '封存目录内出现清单外项目');
      const out = checkedPath(attempt, 'out', { kind: 'dir', code: 'E_STATE' });
      const actual = snapshotFiles(out, 'E_STATE');
      if (digest(JSON.stringify(archived.files)) !== archived.sha256) add(id, '卡片上的封存清单摘要不一致');
      if (digest(JSON.stringify(actual)) !== archived.sha256) {
        const index = new Map(actual.map(f => [f.path, f.sha256]));
        for (const row of archived.files) {
          if (!index.has(row.path)) add(id, '缺少 ' + row.path);
          else if (index.get(row.path) !== row.sha256) add(id, '内容变化 ' + row.path);
          index.delete(row.path);
        }
        for (const name of index.keys()) add(id, '多出 ' + name);
        if (issues.length === initial) add(id, '实物与封存清单不一致');
      }
    } catch { add(id, '旧件缺失、不可读或包含不受支持的路径'); }
  }
  return { ok: issues.length === 0, count: expected.length, issues };
}
