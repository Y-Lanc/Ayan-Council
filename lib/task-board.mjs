// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import path from 'node:path';
import fs from 'node:fs';
import { checkedPath, taskId } from './task-paths.mjs';
import { lockInfo, recoveryInfo, readWork, verifyJournal, previewCandidate } from './taskflow.mjs';
import { journalDirection, traceTask } from './task-trace.mjs';

// Most rows are a journal index. Before counting a task as a final decision,
// check its files and source exactly as we do for the detailed reading page.
function stage(card, journal) {
  const { code, who } = journalDirection(card, undefined, journal);
  const stages = {
    settle: ['attention', '待对账', '先查服务记录，禁止重发'],
    receipt: ['record', '已有回执', '查看原交件及回执'],
    archive: ['attention', '待续交付', '核对现场，保留原编号'],
    revise: ['attention', '已退回', '保留原件，另建修订卡'],
    final: ['final', '待最终验收', '由 ' + who + ' 核对原候选'],
    local: ['record', '本地复核完成', '本卡不能正式交付'],
    preview: ['working', '待核卡', who + '核对派发范围'],
    dispatch: ['working', '待派发', who + '核对预览'],
    collect: ['working', '待收件', '核对结果文件和依据'],
    verify: ['working', '待验证', '核对材料与验收命令'],
    review: ['working', '待成果复核', who + '核对候选'],
    retry: ['attention', '失败待核对', '保留本次记录'],
    locked: ['attention', '已锁定', '核对失败历史'],
  };
  return Object.hasOwn(stages, code) ? stages[code] : ['attention', '待核查', '请在终端核对原始记录'];
}

function indexCard(root, id) {
  const warning = (title, next) => ({ id, group: 'attention', title, next, question: '任务 ' + id, mode: 'unknown' });
  try {
    const lock = lockInfo(root);
    if (lock || recoveryInfo(root, id)) return lock?.pid && !lock.gone ?
      warning('写入中', '请等待原进程完成') : warning('待核查', '核对任务根上的未完写入');
    const { card, journal } = readWork(root, id);
    if (card.id !== id || !verifyJournal(root, id).ok || !card.journal_head ||
        card.journal_head !== journal.at(-1)?.sha || readWork(root, id).card.journal_head !== card.journal_head ||
        lockInfo(root) || recoveryInfo(root, id)) {
      return warning('待核查', '先核对卡片及日志');
    }
    const [group, title, next] = stage(card, journal);
    if (group === 'final') {
      const task = traceTask(root, id);
      if (!task.ok || task.next.code !== 'final' || task.journal?.head !== card.journal_head) {
        return warning('待核查', '请先核对项目、原交件和候选包');
      }
    }
    const mode = card.execution?.mode ?? 'manual';
    const at = journal.at(-1).at;
    return {
      id, group, title, next, mode, at, question: card.question,
      project: card.source?.project, task: card.source?.task, files: card.receipt?.files?.length,
      version: card.final?.plan?.target?.version, delivered: card.delivery?.target?.id,
    };
  } catch { return warning('待核查', '无法读取完整记录'); }
}

const priority = ['final', 'attention', 'working', 'record'];
export function createTaskBoard(folder, { showCandidates = false } = {}) {
  const root = path.resolve(folder);
  const ids = () => {
    if (!fs.statSync(root).isDirectory()) throw new Error('请核对任务目录');
    const dir = checkedPath(root, 'work', { kind: 'dir', missing: true });
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
      if (!e.isDirectory() || e.isSymbolicLink() || e.name.startsWith('.')) return [];
      try {
        const id = taskId(e.name);
        const location = checkedPath(dir, id, { kind: 'dir' });
        const isTask = ['card.json', 'journal.jsonl'].some(name =>
          fs.lstatSync(path.join(location, name), { throwIfNoEntry: false }));
        return isTask ? [id] : [];
      } catch { return []; }
    });
  };
  const detail = id => {
    try { if (taskId(id) !== id || !ids().includes(id)) return null; }
    catch { return null; }
    return traceTask(root, id);
  };
  const candidates = showCandidates === true;
  return {
    list() {
      const records = ids().map(id => indexCard(root, id));
      return records.sort((a, b) => priority.indexOf(a.group) - priority.indexOf(b.group) ||
        (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || a.id.localeCompare(b.id));
    },
    detail,
    candidates,
    review(id, head) {
      // The journal head ties this reading copy to the page the operator saw.
      // It is public metadata, never an approval or an access credential.
      if (!candidates || !/^[a-f0-9]{64}$/.test(head)) return null;
      const x = detail(id);
      if (!x?.ok || !x.candidate || x.journal.head !== head ||
          !['review', 'final', 'local'].includes(x.next.code)) return null;
      const pack = previewCandidate(root, id);
      if (pack.head !== head || pack.candidate.sha256 !== x.candidate.sha256) return null;
      return pack;
    },
  };
}
