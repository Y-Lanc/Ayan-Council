// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkedPath } from '../task-paths.mjs';
import { RE } from './schema.mjs';
import { evDeliverableAdd } from './events.mjs';
import { parseLines } from './logchain.mjs';
import { appendEvent, writeObject, syncStatus, undoWrite, requireObject, fail, sha256File, nextId } from './store.mjs';

// Both the ordinary project command and task handoffs use this registration.
// Only the latter may complete an already committed, exactly matching event.
export function deliveryEvent(store, dl, actor) {
  const rows = parseLines(store.logText).entries.filter(r => r.kind === 'deliverable' &&
    r.summary.split(' ')[0] === 'add' && r.summary.split(' ')[1] === dl.id);
  if (rows.length !== 1 || rows[0].actor !== actor || rows[0].summary !== evDeliverableAdd(dl)) return null;
  return rows[0];
}

export function registrationState(store, dl, actor) {
  const old = store.objects.deliverable[dl.id];
  const exists = store.events.deliverables.has(dl.id);
  const event = deliveryEvent(store, dl, actor);
  if (!old && !exists && !event) return 'new';
  if (!event || !exists || (old && !isDeepStrictEqual(old, dl))) {
    fail('E_LOG_EVENT', '已占用的交付编号、日志或对象与确认内容不同，不能覆盖或改号');
  }
  return old ? 'complete' : 'logged';
}

// A pending task decision is not a grant to write anything here. Exclude
// its number even if the card replacement has not finished. Called while
// holding the same project lock as the task confirmation.
export function ordinaryNumber(store, requested) {
  const reserved = new Set(store.events.deliverables.keys());
  const root = path.dirname(store.rootAbs);
  const wd = path.join(root, 'work');
  const dir = fs.lstatSync(wd, { throwIfNoEntry: false });
  if (dir && !dir.isSymbolicLink() && dir.isDirectory()) {
    const read = rel => {
      try { return JSON.parse(fs.readFileSync(checkedPath(wd, rel), 'utf8')); }
      catch { fail('E_STATE', '任务登记记录无法读取，请先核对原卡和待完成写入'); }
    };
    const note = card => {
      if (card?.source?.project === store.project.id && card.final?.decision === 'accept') {
        const key = card.final.plan?.target?.id;
        if (!RE.deliverableId.test(key)) fail('E_STATE', '本项目已有待核实的交付号');
        reserved.add(key);
      }
    };
    const pending = '.task-pending.json';
    if (fs.lstatSync(path.join(wd, pending), { throwIfNoEntry: false })) {
      const p = read(pending);
      if (!p?.data?.card) fail('E_STATE', '任务的待完成记录不完整，请先核对');
      note(p.data.card);
    }
    for (const child of fs.readdirSync(wd, { withFileTypes: true })) {
      if (!child.isDirectory() || child.isSymbolicLink() || child.name.startsWith('.')) continue;
      const d = path.join(wd, child.name);
      if (!fs.existsSync(path.join(d, 'journal.jsonl')) || !fs.existsSync(path.join(d, 'card.json'))) continue;
      note(read(child.name + '/card.json'));
    }
  }
  if (requested !== undefined) {
    if (reserved.has(requested)) fail('E_EXISTS', '交付号 ' + requested + ' 已登记或已由最终验收保留，不能占用');
    return requested;
  }
  let key = nextId(store, 'deliverable');
  while (reserved.has(key)) key = 'DL' + String(BigInt(key.slice(2)) + 1n).padStart(2, '0');
  return key;
}

// Task-managed files cannot go directly through the general project command.
// This covers direct paths and filesystem aliases, not a deliberate copy.
export function belongsToTask(file) {
  const inWork = target => {
    let dir = path.dirname(target);
    while (path.dirname(dir) !== dir) {
      const parent = path.dirname(dir);
      if (path.basename(parent).toLowerCase() === 'work') {
        const active = fs.existsSync(path.join(dir, 'card.json')) || fs.existsSync(path.join(dir, 'journal.jsonl'));
        const handoff = path.dirname(parent);
        if (active || (path.basename(handoff).toLowerCase() === 'handoff' &&
          (fs.existsSync(path.join(dir, 'approval.json')) ||
           fs.existsSync(path.join(path.dirname(handoff), 'work', path.basename(dir), 'card.json'))))) return true;
      }
      dir = parent;
    }
    return false;
  };
  return inWork(file) || inWork(fs.realpathSync.native(file));
}

export function registerFile(store, dl, abs, st, actor, { resume = false, writeText, writeJson } = {}) {
  requireObject(store, 'task', dl.task);
  const rootAbs = store.rootAbs;
  const file = path.join(rootAbs, 'deliverables', dl.id + '.json');
  if (store.objects.deliverable[dl.id] || fs.lstatSync(file, { throwIfNoEntry: false })) {
    fail('E_EXISTS', '交付物 ' + dl.id + ' 已经存在，不能覆盖');
  }
  const logBefore = store.logText;
  if (resume) {
    if (registrationState(store, dl, actor) !== 'logged') fail('E_LOG_EVENT', '缺少对应交付事件，不能补登记');
  } else {
    appendEvent(store, 'deliverable', evDeliverableAdd(dl), actor, writeText);
  }
  writeObject(store, 'deliverable', dl, writeJson);
  let now = null;
  try { now = fs.lstatSync(abs); } catch {}
  if (!now || !now.isFile() || now.isSymbolicLink() || now.size !== st.size || now.mtimeMs !== st.mtimeMs ||
    sha256File(abs) !== dl.content_sha256) {
    const left = undoWrite(store, { logText: logBefore, objectFiles: [file] });
    fail('E_DELIVERABLE_DRIFT', '交付物文件在登记过程中变动，本次没有登记。' +
      (left.length ? '请人工核对 ' + left.join('、') : '请先核对原件及日志'), {});
  }
  syncStatus(store);
  return { deliverable: dl };
}
