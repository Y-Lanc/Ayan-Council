// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
import fs from 'node:fs';
import { SIGNERS } from './identity.mjs';
import path from 'node:path';
import { assert, sha256Bytes } from './validate.mjs';
import { wizardSnapshot } from './wizard-snapshot.mjs';

const requireEvidence = (ok, why) => assert(ok, 'E_FINAL', why, {});
const stat = f => fs.lstatSync(f, { throwIfNoEntry: false });
const json = obj => Buffer.from(JSON.stringify(obj, null, 2) + '\n');
const digest = obj => sha256Bytes(json(obj));
function read(file) {
  const st = stat(file);
  requireEvidence(st?.isFile() && st.nlink === 1, '证据缺失或不是独立文件');
  return fs.readFileSync(file);
}
function decode(bytes) {
  try { return JSON.parse(bytes); } catch { requireEvidence(false, '记录无法解析'); }
}
function directory(dir) {
  requireEvidence(stat(dir)?.isDirectory(), '证据目录缺失或为链接');
}
const pathLike = /\b[a-z]:[\\/]|\\\\|(?:^|[\s"'（(：:＝=])\/(?:[^/\s]|\/)|\/(?:home|Users|mnt|var|private|tmp|root|opt|Volumes|srv|media)\//im;
const validTime = value => /^\d{4}-\d\d-\d\dT\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
function actor(by, at) {
  requireEvidence(typeof by === 'string' && !!by.trim() && by === by.trim() && !/[\\/\r\n]/.test(by) && validTime(at), '证据署名或时间无效');
}

// 所有读取与核对都在替换旧终稿之前完成，归档直接写核过的字节。
export function wizardEvidence(dir, packetSha) {
  // 旧轮次可能在绑定之后拍过原始向导状态。拒绝把私有目录经旧快照再次带入终稿。
  const snapshots = path.join(dir, 'evidence-snapshot');
  if (stat(snapshots)) {
    directory(snapshots);
    for (const round of fs.readdirSync(snapshots, { withFileTypes: true })) {
      requireEvidence(!round.isSymbolicLink(), '证据快照轮次不能为链接');
      if (!round.isDirectory()) continue;
      const entries = fs.readdirSync(path.join(snapshots, round.name));
      requireEvidence(!entries.some(f => ['wizard.json', 'dismissed.json', 'dismissed-pending.json'].includes(f.toLowerCase())),
        '旧快照含原始向导或散席记录，须先独立核查，未替换终稿');
    }
  }
  const source = path.join(dir, 'wizard.json'), folder = path.join(dir, 'sheets');
  if (!stat(source)) {
    requireEvidence(!stat(folder) || (stat(folder).isDirectory() && !fs.readdirSync(folder).length), '有确认单却没有向导索引');
    return [];
  }
  const state = decode(read(source));
  let snapshot;
  try { snapshot = wizardSnapshot(state); } catch { requireEvidence(false, '向导快照格式无效'); }
  if (snapshot.host) {
    const { kind, bound_by, bound_at } = snapshot.host;
    requireEvidence(['zcode', 'dsh', 'other'].includes(kind), '未知宿主类型');
    actor(bound_by, bound_at);
  }
  for (const row of snapshot.confirmations) {
    requireEvidence(['project', 'members', 'decision', 'sheets'].includes(row.step), '确认记录的步骤无效');
    actor(row.by, row.at);
  }
  const files = new Map();
  if (stat(folder) || snapshot.sheets.length) directory(folder);
  for (const { file, by, at, stage, sha256 } of snapshot.sheets) {
    actor(by, at);
    const match = /^sheets\/(freeze|round1|vote|review)-\d{4}-\d\d-\d\dT\d{2}(?:\d{2}-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})?-确认单\.md$/.exec(file);
    requireEvidence(match && match[1] === stage && !files.has(file), '确认单路径、阶段或重复索引不符');
    const bytes = read(path.join(dir, file)), text = bytes.toString('utf8');
    requireEvidence(sha256Bytes(bytes) === sha256, '确认单原文与登记摘要不同');
    const lines = text.split(/\r?\n/);
    requireEvidence(lines.find(l => l.startsWith('| 阶段 | '))?.endsWith('（' + stage + '） |') &&
      lines.find(l => l.startsWith('| 确认人 | ')) === '| 确认人 | ' + by + ' |' &&
      lines.includes('| packet sha256 | ' + String.fromCharCode(96) + packetSha + String.fromCharCode(96) + ' |') &&
      lines.at(-2)?.startsWith('签名：' + by + '　'), '确认单署名或题包不一致');
    requireEvidence(!pathLike.test(text), '确认单含本机绝对路径，请脱敏后重新确认');
    files.set(file, bytes);
  }
  if (stat(folder)) requireEvidence(fs.readdirSync(folder).length === files.size, '存在未登记确认单');
  return [['wizard.json', json(snapshot)], ...files];
}

export function dismissalAnchor(history) {
  return { count: history.length, sha256: digest(history) };
}
function publicRecord(record, listed) {
  actor(record.by, record.at);
  requireEvidence(SIGNERS.includes(record.by) && Array.isArray(record.removed) && Array.isArray(record.skipped), '散席记录无效');
  const removed = record.removed.map(({ name, sha256, archived }) => {
    requireEvidence(typeof name === 'string' && !/[\\/:]/.test(name) && /^[0-9a-f]{64}$/.test(sha256) &&
      archived === 'dismissed-archive/' + sha256 + '.md' && listed.get('席位定义归档/' + name + '.md') === sha256, '散席记录与归档不匹配');
    return { name, sha256, archived };
  });
  return { by: record.by, at: record.at, unverified_identity: true, removed, skipped_count: record.skipped.length };
}
function entry(record, listed, finalSha, previous, index) {
  const bytes = json(publicRecord(record, listed));
  const manifest = json({ final_manifest_sha256: finalSha, previous_sha256: previous, index,
    source_sha256: digest(record), files: [{ path: 'dismissed.json', bytes: bytes.length, sha256: sha256Bytes(bytes) }] });
  return { bytes, manifest };
}

// 收尾清单位于场次目录，原 final/ 字节和清单保持不变。每次只新增一个编号。
export function closureState(dir, history) {
  const root = path.join(dir, 'final');
  directory(root);
  const mf = read(path.join(root, 'manifest.json')), finalSha = sha256Bytes(mf);
  requireEvidence(decode(read(path.join(dir, 'final.json'))).manifest_sha256 === finalSha, '原终稿摘要不同');
  const { dismissal_anchor: anchor, files } = decode(mf);
  requireEvidence(!stat(path.join(dir, 'dismissed-pending.json')), '散席尚未完成');
  if (!anchor) { checkFiles(root, files); return null; } // 兼容没有基线的既有终稿，不伪造其历史。
  requireEvidence(Number.isSafeInteger(anchor.count) && anchor.count >= 0 && history.length >= anchor.count &&
    digest(history.slice(0, anchor.count)) === anchor.sha256, '定稿前清席历史变动');
  const listed = checkFiles(root, files);
  const parent = path.join(dir, 'closure'), base = path.join(parent, finalSha);
  if (stat(parent)) directory(parent);
  const count = history.length - anchor.count;
  if (stat(base) || count) {
    directory(base);
    requireEvidence(fs.readdirSync(base).length === count, '收尾附录缺失或数量不符');
  }
  let previous = null;
  for (let index = 1; index <= count; index++) {
    const { bytes, manifest } = entry(history[anchor.count + index - 1], listed, finalSha, previous, index);
    const dest = path.join(base, String(index));
    directory(dest);
    requireEvidence(fs.readdirSync(dest).length === 2 && read(path.join(dest, 'dismissed.json')).equals(bytes) &&
      read(path.join(dest, 'manifest.json')).equals(manifest), '散席附录记录或摘要不同');
    for (const row of decode(bytes).removed) {
      directory(path.join(dir, 'dismissed-archive'));
      requireEvidence(sha256Bytes(read(path.join(dir, row.archived))) === row.sha256, '清席备份与附录不符');
    }
    previous = sha256Bytes(manifest);
  }
  return { finalSha, listed, parent, base, count, previous };
}
export function stageClosure(state, record) {
  if (!state) return null;
  const { parent, base, count, previous, listed, finalSha } = state;
  const { bytes, manifest } = entry(record, listed, finalSha, previous, count + 1);
  for (const dir of [parent, base]) {
    if (!stat(dir)) fs.mkdirSync(dir);
    directory(dir);
  }
  const dest = path.join(base, String(count + 1));
  fs.mkdirSync(dest);
  // 先确认两份文件都能写，再让调用方清席。只有清席记录成功落盘后才标记附录完成。
  fs.writeFileSync(path.join(dest, 'dismissed.json'), bytes, { flag: 'wx' });
  const pending = path.join(dest, 'pending.json');
  fs.writeFileSync(pending, manifest, { flag: 'wx' });
  return () => fs.renameSync(pending, path.join(dest, 'manifest.json'));
}

// 只核清单登记的普通文件。逐层检查目录，避免将存档外文件当作终稿输入。
function checkFiles(root, files) {
  requireEvidence(Array.isArray(files), '终稿清单无效');
  const listed = new Map();
  for (const { path: rel, sha256, bytes } of files) {
    requireEvidence(typeof rel === 'string' && !listed.has(rel) && !/[\\:\0]/.test(rel), '终稿路径无效');
    const parts = rel.split('/');
    requireEvidence(parts.every(s => s && s !== '.' && s !== '..'), '终稿路径越界');
    let base = root;
    for (const d of parts.slice(0, -1)) { base = path.join(base, d); directory(base); }
    const data = read(path.join(base, parts.at(-1)));
    requireEvidence(data.length === bytes && sha256Bytes(data) === sha256, '原终稿文件已变动');
    listed.set(rel, sha256);
  }
  return listed;
}

export function previousDismissals(history, plan) {
  const listed = new Map(plan.map(x => ['席位定义归档/' + x.name + '.md', sha256Bytes(x.bytes)]));
  return json({ history: history.map(r => publicRecord(r, listed)) });
}
