// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assert } from './error.mjs';
import { checkedPath, digest, taskId } from './task-paths.mjs';
import { verifiedCandidate } from './task-candidate.mjs';
import { approvedPlan, handoffName } from './task-final.mjs';
import { loadProject, withProjectLock } from './project/store.mjs';
import { deliveryEvent, registrationState, registerFile } from './project/delivery.mjs';
import { verifyProject } from './project/verify.mjs';
import { pathWithin } from './project/schema.mjs';

const code = 'E_STATE';
const state = (ok, reason = '交付位置、档案或回执不一致，保留原件核对，不能覆盖或换号') => assert(ok, code, reason);
const json = x => JSON.stringify(x, null, 2) + '\n';
const fileIn = (dir, name, missing = false) => checkedPath(dir, name, { code, missing });
const folder = (dir, name, missing = false) => checkedPath(dir, name, { kind: 'dir', code, missing });
const names = ['approval.json', 'delivery.zip'];

function context(root, card) {
  const plan = approvedPlan(card);
  const dir = folder(root, 'work/' + taskId(card.id));
  const project = folder(root, plan.project);
  fileIn(project, 'project-log.md');
  fileIn(project, 'project.json');
  const ref = pathWithin(project, plan.target.path);
  state(ref.ok && ref.abs === fileIn(root, plan.handoff, true));
  const handoff = folder(root, handoffName(card.id), true);
  const note = {
    format: 'council-approval-v1', id: card.id, attempt_id: plan.attempt_id,
    project: plan.project, decision: plan.decision, target: plan.target, approved_at: card.final.at,
    approved_by: card.final.by, proposal_sha256: card.final.proposal_sha256,
    decision_sha256: digest(JSON.stringify(card.final)), manifest_sha256: plan.candidate.manifest_sha256,
  };
  return { root, card, plan, dir, project, handoff, note, marker: Buffer.from(json(note)) };
}

function checkPair(ctx, location) {
  const items = fs.readdirSync(location).sort();
  state(isDeepStrictEqual(items, names), '交付目录缺文件或含有额外文件，请先核对来源');
  state(fs.readFileSync(fileIn(location, 'approval.json')).equals(ctx.marker), '移交说明与最终批准内容不符');
  const zip = fileIn(location, 'delivery.zip');
  state(fs.statSync(zip).size === ctx.plan.candidate.bytes && digest(fs.readFileSync(zip)) === ctx.plan.target.content_sha256,
    '移交 ZIP 的字节与原候选不符，请保护原件');
  return zip;
}

// Work-root lock followed by project lock. All staging remains inside the
// task directory. A failed write cannot place a half-file in the project.
function stageBytes(dir, name, bytes) {
  const file = fileIn(dir, name, true);
  const exists = fs.existsSync(file);
  const fd = fs.openSync(file, exists ? 'r+' : 'wx+', 0o600);
  try {
    const st = fs.fstatSync(fd);
    state(st.isFile() && st.nlink === 1 && st.size <= bytes.length);
    if (exists) state(fs.readFileSync(fd).equals(bytes.subarray(0, st.size)), '暂存内容与原候选不符，不会覆盖');
    if (st.size < bytes.length) fs.writeFileSync(fd, bytes.subarray(st.size));
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

function publishPair(ctx, bytes) {
  const { dir, root, plan, marker, handoff } = ctx;
  const stageName = '.handoff-' + plan.attempt_id;
  const stage = folder(dir, stageName, true);
  if (fs.existsSync(handoff)) {
    state(!fs.existsSync(stage), '暂存和交付位置同时存在，先核对两处原件');
    return checkPair(ctx, handoff);
  }
  if (!fs.existsSync(stage)) fs.mkdirSync(stage);
  folder(dir, stageName);
  state(fs.readdirSync(stage).every(name => names.includes(name)), '暂存位置出现额外内容，不能自动交付');
  stageBytes(stage, 'approval.json', marker);
  stageBytes(stage, 'delivery.zip', bytes);
  checkPair(ctx, stage);
  for (const rel of ['handoff', 'handoff/work']) {
    const dest = folder(root, rel, true);
    if (!fs.existsSync(dest)) fs.mkdirSync(dest);
    folder(root, rel);
  }
  state(!fs.lstatSync(handoff, { throwIfNoEntry: false }), '交付位置在写入前被占用');
  fs.renameSync(stage, handoff);
  return checkPair(ctx, folder(root, handoffName(plan.id)));
}

// Stage a project file next to the original task, then publish by rename.
// An uncommitted temp file is never used to infer that the event was logged.
function writers(ctx, store) {
  const { dir, project, plan } = ctx;
  const registry = 'deliverables/' + plan.target.id + '.json';
  const publish = (file, dest, text, original) => {
    const tmp = fileIn(dir, '.register-' + randomUUID(), true);
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, text, 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    try {
      const target = fileIn(project, dest, true);
      state(file === target && (original === undefined ? !fs.existsSync(target) :
        fs.existsSync(target) && fs.readFileSync(target, 'utf8') === original), '登记期间项目文件有变化，请核对原记录');
      state(fs.readFileSync(tmp, 'utf8') === text);
      fs.renameSync(tmp, target);
    } finally {
      if (fs.existsSync(tmp) && fs.lstatSync(tmp).isFile() && fs.readFileSync(tmp, 'utf8') === text) fs.unlinkSync(tmp);
    }
  };
  return {
    writeText: (file, text) => publish(file, 'project-log.md', text, store.logText),
    writeJson: (file, obj) => publish(file, registry, json(obj)),
  };
}

function record(ctx, store) {
  const { card, plan, note, project, root } = ctx;
  state(registrationState(store, plan.target, note.approved_by) === 'complete');
  const event = deliveryEvent(store, plan.target, note.approved_by);
  const rel = 'deliverables/' + plan.target.id + '.json';
  const registration = fileIn(project, rel);
  state(fs.readFileSync(registration, 'utf8') === json(plan.target), '交付登记文件与批准时的目标或原字节不符');
  checkPair(ctx, folder(root, handoffName(card.id)));
  const body = {
    format: 'council-receipt-v1', id: plan.id, project: plan.project, task: plan.target.task,
    decision: plan.decision, attempt_id: plan.attempt_id, approved_at: note.approved_at, approved_by: note.approved_by,
    decision_sha256: note.decision_sha256, proposal_sha256: note.proposal_sha256,
    handoff: plan.handoff, bytes: plan.candidate.bytes, registration: plan.project + '/' + rel,
    target: plan.target, event_at: event.at, event_sha256: event.sha,
  };
  return { ...body, sha256: digest(JSON.stringify(body)) };
}

export function checkPublished(root, card) {
  const ctx = context(root, card);
  verifiedCandidate(ctx.dir, card);
  const current = record(ctx, loadProject(ctx.project));
  state(isDeepStrictEqual(card.delivery, current), '交付回执与当前文件、登记或项目日志不符');
  return current;
}

export function insidePublishedProject(root, card, fn) {
  const ctx = context(root, card);
  return withProjectLock(ctx.project, fn);
}

export function readPublished(root, card) {
  return insidePublishedProject(root, card, () => checkPublished(root, card));
}

function inspectStage(ctx, bytes) {
  const stage = folder(ctx.dir, '.handoff-' + ctx.plan.attempt_id, true);
  if (!fs.existsSync(stage)) return;
  state(!fs.existsSync(ctx.handoff), '暂存和交付位置同时存在，先核对两处原件');
  const expected = { 'approval.json': ctx.marker, 'delivery.zip': bytes };
  for (const name of fs.readdirSync(stage)) {
    state(names.includes(name), '暂存位置出现额外内容，不能自动交付');
    const file = fileIn(stage, name);
    const size = fs.statSync(file).size;
    state(size <= expected[name].length && fs.readFileSync(file).equals(expected[name].subarray(0, size)),
      '暂存内容与原候选不符，不会覆盖');
  }
}

// Read-only preflight used by both task audit and publication. A missing
// object after its event is only recoverable with the original handoff.
export function inspectApproved(root, card, projectDir) {
  const ctx = context(root, card);
  const { plan, dir, project, handoff, note } = ctx;
  state(!card.delivery && project === projectDir);
  const { file } = verifiedCandidate(dir, card);
  const store = loadProject(project);
  const stage = registrationState(store, plan.target, note.approved_by);
  state(stage === 'new' || fs.existsSync(handoff), '已记入项目日志的交人工件不在原处，不能据此重新生成');
  const bytes = fs.readFileSync(file);
  state(digest(bytes) === plan.target.content_sha256);
  inspectStage(ctx, bytes);
  if (stage === 'complete') record(ctx, store);
  else if (fs.existsSync(handoff)) checkPair(ctx, handoff);
  return { ctx, stage, bytes, store };
}

export function publishApproved(root, card, projectDir) {
  const { ctx, store, stage, bytes } = inspectApproved(root, card, projectDir);
  const { plan, dir, project, note } = ctx;
  const zip = publishPair(ctx, bytes);
  if (stage !== 'complete') {
    registerFile(store, plan.target, zip, fs.lstatSync(zip), note.approved_by,
      { resume: stage === 'logged', ...writers(ctx, store) });
  }
  const check = verifyProject(project);
  state(check.ok && !check.unchecked.some(r => r.decision === plan.decision), '登记后完整项目核验未通过，不能签发交付回执');
  verifiedCandidate(dir, card);
  return record(ctx, loadProject(project));
}
