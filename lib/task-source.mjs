// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

// Only task creation and forward approvals require a currently usable source.
// Old project archives, failed attempts and the original council stay readable.
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assert } from './error.mjs';
import { checkedPath, digest, isText } from './task-paths.mjs';
import { objectHash } from './project/events.mjs';
import { RE, pathWithin } from './project/schema.mjs';
import { loadProject, withProjectLock } from './project/store.mjs';
import { verifyProject } from './project/verify.mjs';
import { registrationState } from './project/delivery.mjs';
import { approvedPlan } from './task-final.mjs';
import { tally } from './tally.mjs';

const check = (ok, reason) => assert(ok, 'E_CARD_INVALID', '任务来源无法确认。' + reason);
const fixed = obj => {
  const { generated_at, ...body } = obj;
  return body;
};

function readBound(dir, name, expected) {
  const bytes = fs.readFileSync(checkedPath(dir, name));
  check(digest(bytes) === expected, name + ' 与记录的摘要不同，请复核原场次');
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { check(false, name + ' 内容无法解析'); }
}

function proof(projectDir, project, id, card, resume) {
  const v = verifyProject(projectDir);
  // A stopped registration may have appended its one exact event but not
  // published its object yet. Never relax ordinary creation or approval.
  const issue = v.failures[0];
  const gap = resume && v.failures.length === 1 && issue.code === 'E_LOG_EVENT' &&
    issue.path === 'deliverables/' + resume.id + '.json' && issue.actual === '文件不存在';
  check(v.ok || gap, '请先核对项目档案，首项异常为 ' + (issue?.code ?? '未完成核验'));
  const store = loadProject(projectDir);
  if (gap) check(registrationState(store, resume, card.final.by) === 'logged', '缺失的登记与本卡最终决定不同');
  const { project: p, objects } = store;
  check(p.id === project && p.status !== 'archived', '项目编号不符或已经归档');
  const task = objects.task[id];
  check(task?.id === id && ['todo', 'doing', 'review'].includes(task.status), '任务不存在、已完成或已撤销');
  // A directly completed task may itself depend on reopened work. Walk the
  // full chain once, without recursion or touching unrelated tasks.
  const needed = new Set(task.depends_on ?? []);
  for (const dep of needed) {
    const other = objects.task[dep];
    check(other?.status === 'done', '前置任务 ' + dep + ' 尚未完成');
    for (const earlier of other.depends_on ?? []) needed.add(earlier);
  }
  const d = objects.decision[task.parent_decision];
  check(d?.id === task.parent_decision && d.superseded_by === null &&
    d.outcome.status === 'passed' && isText(d.outcome.winner), '任务所依据的决策未通过或已被取代');
  check(!v.unchecked.some(x => x.decision === d.id), '这条决策未完成同版计票复核，请核对版本与超时原因');
  const scene = pathWithin(projectDir, d.council_path);
  check(scene.ok && !fs.lstatSync(scene.abs).isSymbolicLink(), '来源场次位置已变，请核对项目引用');

  // Reconstruct the actual result, including original ballots and responses.
  // Project verification alone compares vote counts, not who actually won.
  const old = readBound(scene.abs, 'conclusion.json', d.conclusion_sha256);
  const details = readBound(scene.abs, 'tally.json', d.tally_sha256);
  const now = JSON.parse(JSON.stringify(tally(scene.abs, { offlineDemo: card.execution?.mode === 'demo' })));
  check(now.conclusion.status === 'ok' && now.conclusion.passed.includes(d.outcome.winner) &&
    isDeepStrictEqual(now.conclusion, old) && isDeepStrictEqual(fixed(now.detail), fixed(details)),
    '原票复算的结论或明细不符，或场次仍有待补项');
  const chosen = readBound(scene.abs, 'candidates.json', now.detail.inputs.candidates)
    .candidates.find(x => x.candidate_id === d.outcome.winner);
  check(chosen && isText(chosen.title), '未找到通过的候选');
  assert(card.seat?.provider === 'local' || (p.privacy !== '本机' && now.detail.privacy !== '本机'),
    'E_ROUTE_PRIVACY', '项目或场次限本机，任务也必须选本机执行席');
  const { status, ...identity } = p;
  return {
    source: {
      kind: 'project-task-v1', project, task: id, decision: d.id, winner: d.outcome.winner,
      title: chosen.title, owner: task.owner, privacy: p.privacy, council_privacy: now.detail.privacy,
      project_sha256: objectHash('project', identity), task_sha256: objectHash('task', task),
      decision_sha256: objectHash('decision', d),
    },
    council: now.detail.id, question: task.title, acceptance: task.acceptance,
  };
}

function withProof(root, selection, card, use, resume) {
  const { project, task } = selection ?? {};
  check(isText(project) && RE.projectId.test(project) && !['work', 'handoff', 'reports'].includes(project) &&
    isText(task) && RE.taskId.test(task), '请指定同一运行根下的项目编号和 T## 任务号');
  const dir = checkedPath(root, project, { kind: 'dir' });
  return withProjectLock(dir, () => use(proof(dir, project, task, card, resume), dir));
}

export function bindProjectCard(root, template, selection) {
  check(template && typeof template === 'object' && !Array.isArray(template) && !Object.hasOwn(template, 'source'),
    '模板不能自带来源，请从项目读取');
  return withProof(root, selection, template, actual => {
    for (const key of ['council', 'question', 'acceptance']) {
      check(!Object.hasOwn(template, key) || template[key] === actual[key], '模板的 ' + key + ' 与项目任务不一致');
    }
    return { ...template, ...actual };
  });
}

// The local write runs inside the same project lock as the last check. Never
// hold this lock while waiting for a user, a command or a model response.
export function withCurrentSource(root, card, use) {
  if (!Object.hasOwn(card, 'source')) return use(null);
  return checkedSource(root, card, use);
}

export function withDeliverySource(root, card, use) {
  const p = approvedPlan(card);
  return checkedSource(root, card, use, p.target);
}

function checkedSource(root, card, use, resume) {
  return withProof(root, card.source, card, (actual, dir) => {
    check(Object.entries(actual).every(([key, value]) => isDeepStrictEqual(card[key], value)),
      '制卡后的决策、任务或项目内容已变化，请重新制卡并复核');
    return use(dir);
  }, resume);
}
