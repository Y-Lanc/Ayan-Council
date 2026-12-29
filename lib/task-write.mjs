// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assert } from './error.mjs';
import { checkedPath, taskId } from './task-paths.mjs';

const requireState = (ok, message) => assert(ok, 'E_STATE', message);
const busy = '本地任务正在写入或上次写入中断。先核对任务和持锁进程，不能重复操作';
const code = 'E_STATE';

export function writeExclusive(file, data) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}

export function replaceText(file, data) {
  const tmp = file + '.tmp-' + randomUUID();
  writeExclusive(tmp, data);
  try { fs.renameSync(tmp, file); }
  catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* A rename may already have completed. */ }
    throw e;
  }
}

function dropOwner(lock, name) {
  // Delete only the unique marker actually observed. Never remove a successor's
  // directory recursively, even when two recovery operators arrive together.
  const marker = checkedPath(lock, name, { code });
  fs.unlinkSync(marker);
  try { fs.rmdirSync(lock); }
  catch (e) {
    if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(e.code)) throw e;
  }
}

function readOwner(root) {
  const lock = path.join(checkedPath(root, 'work', { kind: 'dir', code }), '.task-write.lock');
  const stat = fs.lstatSync(lock, { throwIfNoEntry: false });
  if (!stat) return null;
  requireState(stat.isDirectory() && !stat.isSymbolicLink(), '遇到旧版、链接或来源不明的锁，保留现场，先人工核对');
  checkedPath(root, 'work/.task-write.lock', { kind: 'dir', code });
  const names = fs.readdirSync(lock);
  if (!names.length) return { empty: true };
  requireState(names.length === 1 && /^[a-f0-9-]{36}\.json$/.test(names[0]), busy);
  const file = checkedPath(lock, names[0], { code });
  let owner;
  try { owner = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { requireState(false, busy); }
  requireState(owner?.id && names[0] === owner.token + '.json' &&
    Number.isSafeInteger(owner.pid) && owner.pid > 0 && owner.pid <= 2147483647, busy);
  let gone = false;
  try { process.kill(owner.pid, 0); }
  catch (e) { gone = e.code === 'ESRCH'; }
  return { id: taskId(owner.id), pid: owner.pid, gone, marker: names[0] };
}

// Display only. A stale preview must never be used to take a write lock.
export function lockInfo(root) {
  try {
    const owner = readOwner(root);
    if (!owner) return null;
    const { marker, ...publicInfo } = owner;
    return publicInfo;
  } catch { return { unknown: true }; }
}

function releaseDeadOwner(root, id, lock) {
  const owner = readOwner(root);
  if (!owner) return;
  // A crash after unlink and before rmdir can leave an empty directory.
  if (owner.empty) { fs.rmdirSync(lock); return; }
  requireState(owner.id === id, '遗留记录属于 ' + owner.id + '，请先核对该任务');
  requireState(owner.gone, '持锁进程仍在，或无法确认已经结束。不能强行接管');
  dropOwner(lock, owner.marker);
}

// Publish an already populated directory with one rename. An existing nonempty
// directory cannot be replaced. Elapsed time never grants ownership.
export function withTaskWrite(root, id, fn, { recover = false } = {}) {
  checkedPath(root, 'work/' + taskId(id), { kind: 'dir' });
  const wd = checkedPath(root, 'work', { kind: 'dir' });
  const lock = path.join(wd, '.task-write.lock');
  if (recover) releaseDeadOwner(root, id, lock);
  requireState(!fs.lstatSync(lock, { throwIfNoEntry: false }), busy);
  const token = randomUUID();
  const name = token + '.json';
  const claim = fs.mkdtempSync(path.join(wd, '.task-claim-'));
  try {
    writeExclusive(path.join(claim, name), JSON.stringify({ token, id, pid: process.pid, at: new Date().toISOString() }));
    fs.renameSync(claim, lock);
  } catch (e) {
    // The rename can have succeeded just before an I/O error. A different
    // owner's marker never uses this name.
    if (fs.existsSync(claim)) {
      try { fs.unlinkSync(path.join(claim, name)); } catch {}
      try { fs.rmdirSync(claim); } catch {}
    } else {
      checkedPath(root, 'work/.task-write.lock', { kind: 'dir', code });
      dropOwner(lock, name);
    }
    requireState(false, busy);
  }
  try {
    const pending = checkedPath(root, 'work/.task-pending.json', { missing: true, code });
    requireState(recover || !fs.existsSync(pending), '有未完成的本地记录。先查看 task show，然后由复核人运行 task recover');
    return fn();
  } finally {
    checkedPath(root, 'work/.task-write.lock', { kind: 'dir', code });
    dropOwner(lock, name);
  }
}
