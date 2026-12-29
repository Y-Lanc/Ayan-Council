// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 信箱只读目录与回件匹配。逐个信箱建立索引，不创建目录，不标记收取，不代作签收结论。
import fs from 'node:fs';
import path from 'node:path';

export function boxPaths(root) {
  const base = path.join(path.resolve(root), '03-共同', '信箱');
  return {
    base,
    out: path.join(base, '出'),
    in: path.join(base, '入'),
    done: path.join(base, '入', '已处理'),
  };
}

export const BOXES = ['out', 'in', 'done'];
const text = value => typeof value === 'string' && value.trim() !== '';
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const replyName = /^(M\d{2,})-(回信|回执)(\.bad)?(?:-\d+)?\.json$/;

// 只列出实际信箱下的普通文件。目录不存在与目录不合法、读取失败要分开。
function location(root, folder) {
  const base = path.resolve(root);
  if (!fs.statSync(base).isDirectory()) throw Error('请核对扫描根');
  let current = base;
  for (const part of path.relative(base, folder).split(path.sep)) {
    current = path.join(current, part);
    const s = fs.lstatSync(current, { throwIfNoEntry:false });
    if (!s) return false;
    if (!s.isDirectory()) throw Error('请核对信箱目录');
  }
  return true;
}

const leaf = name => text(name) && !name.includes('..') && !/[\\/\0]/.test(name) &&
  name !== '.' && (process.platform !== 'win32' || !name.includes(':'));

export function mailboxFile(root, key, name) {
  if (!BOXES.includes(key) || !leaf(name)) return { status:403 };
  const dir = boxPaths(root)[key];
  try {
    if (!location(root, dir)) return { status:404 };
    const file = path.join(dir, name);
    const s = fs.lstatSync(file, { throwIfNoEntry:false });
    if (!s) return { status:404 };
    if (!s.isFile()) return { status:403 };
    return { status:200, bytes:fs.readFileSync(file) };
  } catch { return { status:403 }; }
}

function filesAt(root, dir, key) {
  const files = [];
  let incomplete = false;
  try {
    if (!location(root, dir)) return { files, incomplete, missing:true };
    for (const name of fs.readdirSync(dir)) {
      if (key === 'in' && name === '已处理') continue;
      try {
        if (!leaf(name)) throw Error('请核对文件名');
        const stat = fs.lstatSync(path.join(dir, name));
        if (stat.isDirectory() && !name.endsWith('.json')) continue;
        if (!stat.isFile()) throw Error('请核对文件类型');
        files.push({ key, name, size:stat.size, mtime:stat.mtime.toISOString() });
      } catch { incomplete = true; }
    }
  } catch { incomplete = true; }
  files.sort((a,b) => b.mtime.localeCompare(a.mtime) || b.name.localeCompare(a.name, 'zh-CN', { numeric:true }));
  return { files, incomplete, missing:false };
}

function readRecord(root, item) {
  try {
    const result = mailboxFile(root, item.key, item.name);
    if (result.status !== 200) return null;
    const value = JSON.parse(result.bytes.toString('utf8').replace(/^\uFEFF/, ''));
    return record(value) ? value : null;
  } catch { return null; }
}

// 只比对收信所需的元数据。收件时间、回件归档与签收簿裁定不能互相代替。
function matches(req, res, names) {
  if (!text(res.by)) return false;
  if (req.kind === 'letter') {
    if (!text(res.reply_md)) return text(res.body);
    const body = names.get(path.basename(res.reply_md));
    return body != null && body.size > 0 && body.name.endsWith('.md');
  }
  const verdict = String(res.verdict ?? '').toLowerCase();
  return res.signoff_id === req.signoff_id &&
    (!req.doc_sha256 || req.doc_sha256 === res.doc_sha256_seen) &&
    (verdict === 'accept' || (verdict === 'reject' && Array.isArray(res.requires) && res.requires.some(text)));
}

function collectReplies(groups) {
  const replies = new Map();
  for (const key of ['in','done']) {
    const files = groups[key].files;
    const names = new Map(files.map(x => [x.name, x]));
    for (const file of files) {
      const match = replyName.exec(file.name);
      if (!match) continue;
      const [, id, type, bad] = match;
      if (!replies.has(id)) replies.set(id, []);
      replies.get(id).push({ file, type, bad:!!bad, names });
    }
  }
  return replies;
}

function evidence(root, req, related, incomplete) {
  const letter = req.kind === 'letter';
  const type = letter ? '回信' : '回执';
  const expected = path.join(boxPaths(root).in, `${req.id}-${type}.json`);
  const counts = { inbox:0, archived:0, returned:0, invalid:0 };
  if (!text(req.reply_file) || path.resolve(root, req.reply_file) !== expected) counts.invalid++;
  let file, archivedFile, rejectedFile;
  for (const item of related) {
    const current = item.file.key === 'in';
    const res = readRecord(root, item.file);
    if (item.type !== type || !res || res.message_id !== req.id ||
      (current && item.file.name !== path.basename(expected))) {
      counts.invalid++;
    } else if (item.bad && letter && !current) {
      counts.returned++;
      rejectedFile ??= item.file;
    } else if (item.bad || !matches(req, res, item.names)) {
      counts.invalid++;
    } else if (current) {
      counts.inbox++;
      file ??= item.file;
    } else {
      counts.archived++;
      archivedFile ??= item.file;
    }
  }
  const state = counts.invalid || incomplete ? 'check'
    : counts.inbox ? 'inbox' : counts.archived ? 'archived' : counts.returned ? 'returned' : 'waiting';
  return { state, counts, reply:state === 'check' ? null : file ?? archivedFile ?? rejectedFile ?? null };
}

export function mailboxSnapshot(root) {
  root = path.resolve(root);
  const paths = boxPaths(root);
  const groups = Object.fromEntries(BOXES.map(key => [key,filesAt(root,paths[key],key)]));
  const incomplete = BOXES.some(key => groups[key].incomplete);
  let missing = false;
  if (!incomplete && BOXES.every(key => groups[key].missing)) {
    try { missing = !location(root,paths.base); } catch { return { root, groups, missing:false, incomplete:true, messages:[] }; }
  }
  const index = collectReplies(groups);
  const messages = [];
  for (const file of groups.out.files) {
    if (!file.name.endsWith('.json')) continue;
    const msg = readRecord(root, file);
    if (!msg || !text(msg.id) || !/^M\d{2,}$/.test(msg.id) || file.name !== msg.id + '.json' ||
      (msg.kind === 'letter' ? !text(msg.subject) : ![undefined,'signoff'].includes(msg.kind) || !text(msg.signoff_id))) {
      messages.push({ file, state:'invalid', msg });
      continue;
    }
    const r = evidence(root, msg, index.get(msg.id) ?? [], groups.in.incomplete || groups.done.incomplete);
    messages.push({ file, msg, ...r });
  }
  return { root, groups, missing, incomplete, messages };
}
