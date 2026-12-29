// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture, task, commands, fail, lead, actor, id, read } from './task-fixture.mjs';
import { digest } from './lib/task-paths.mjs';
const { verifyProject } = await import('./lib/project/verify.mjs');
const { parseLines, appendLog } = await import('./lib/project/logchain.mjs');
const packageDir = fileURLToPath(new URL('.', import.meta.url));
const version = '3.2.1', approved = '验收人';
const ok = r => { assert.equal(r.status, 0, r.stderr || String(r.error)); return r.stdout; };
const stamp = file => [digest(fs.readFileSync(file)), fs.statSync(file, { bigint: true }).mtimeNs];
const count = x => x.events().filter(e => e.kind === 'deliverable').length;

function sample({ confirm = true, root, key = id, init = true } = {}) {
  const x = fixture({ linked: true, key, root, init });
  x.prepare(); x.apply(x.preview());
  const p = task.previewDelivery(x.root, key, { version });
  const decide = () => task.decideDelivery(x.root, key, { decision: 'accept', by: approved,
    proposalSha256: p.sha256, expectedHead: p.plan.head, version, note: '仅临时样例决定' });
  if (confirm) decide();
  const target = p.plan.target;
  const zip = path.join(x.root, p.plan.handoff);
  const marker = path.join(path.dirname(zip), 'approval.json');
  const stage = path.join(x.dir, '.handoff-' + p.plan.attempt_id);
  const log = path.join(x.projectDir, 'project-log.md');
  const registration = path.join(x.projectDir, 'deliverables', target.id + '.json');
  const events = () => parseLines(fs.readFileSync(log, 'utf8')).entries;
  const send = () => task.archiveDelivery(x.root, key);
  const receipt = () => task.deliveryReceipt(x.root, key);
  const state = () => [zip, marker, registration, log, p.review.file, path.join(x.dir, 'card.json'),
    path.join(x.dir, 'journal.jsonl')].map(stamp);
  return { ...x, key, p, decide, target, zip, marker, stage, log, registration, events, send, receipt, state };
}

const cutoff = (x, at, after = false) => {
  const rename = fs.renameSync;
  let cut = false;
  try {
    fs.renameSync = (a, b) => {
      if (cut || b !== at) return rename(a, b);
      cut = true;
      if (after) rename(a, b);
      throw Error('样例模拟突然中断');
    };
    assert.throws(x.send);
    assert(cut, at);
  } finally { fs.renameSync = rename; }
};

function intact(x, result, number = 1) {
  const r = result.receipt;
  assert.deepEqual(r.target, x.target);
  assert.equal(r.approved_by, approved);
  assert.equal(r.proposal_sha256, x.p.sha256);
  assert.equal(r.attempt_id, x.p.plan.attempt_id);
  assert.equal(r.handoff, x.p.plan.handoff);
  const { sha256, ...fields } = r;
  assert.equal(digest(JSON.stringify(fields)), sha256);
  assert.deepEqual(fs.readFileSync(x.zip), fs.readFileSync(x.p.review.file));
  assert.deepEqual(read(x.registration), x.target);
  assert.equal(digest(fs.readFileSync(x.zip)), x.target.content_sha256);
  assert.deepEqual(fs.readdirSync(path.dirname(x.zip)).sort(), ['approval.json', 'delivery.zip']);
  const marker = read(x.marker);
  assert.equal(marker.decision_sha256, r.decision_sha256);
  assert.deepEqual(marker.target, r.target);
  assert(!JSON.stringify(marker).includes('仅临时样例决定'));
  assert.equal(count(x), number);
  const event = x.events().find(e => e.sha === r.event_sha256);
  assert.equal(event.kind, 'deliverable');
  assert.equal(event.actor, approved);
  assert(event.summary.includes(r.target.id + ' task=T01 version=' + version));
  assert(x.audit().ok);
  assert.deepEqual(x.receipt(), r);
  assert.deepEqual(x.show().card.delivery, r);
  assert.equal(x.show().journal.filter(e => e.kind === 'delivery').length, 1);
  assert.equal(x.show().card.status, 'applied');
  assert(x.report().includes(r.sha256));
  assert(task.verifyJournal(x.root, x.key).ok);
  assert(verifyProject(x.projectDir).ok);
  assert(!fs.existsSync(path.join(x.root, 'reports')));
  assert.deepEqual(fs.readdirSync(path.join(x.projectDir, 'certificates')), []);
  assert(!fs.existsSync(path.join(x.root, '.council')));
  assert.equal(task.recoveryInfo(x.root, x.key), null);
  assert.equal(task.lockInfo(x.root), null);
}

test('Y01 移交只认最终决定，登记原 ZIP、版本和引用，重复核查不动文件和日志', () => {
  const x = sample({ confirm: false });
  const original = stamp(x.log), card = x.show();
  fail(x.send, 'E_NEED_FINAL_APPROVAL');
  fail(x.receipt, 'E_NEED_FINAL_APPROVAL');
  assert(!fs.existsSync(x.handoff));
  assert.deepEqual(stamp(x.log), original);
  assert.deepEqual(x.show(), card);
  x.decide();
  assert(!fs.existsSync(x.handoff));
  assert.equal(x.audit().pendingDelivery, 'DL01');
  fail(x.receipt);
  const result = x.send();
  assert.equal(result.reused, false);
  intact(x, result);
  assert.equal(read(path.join(x.projectDir, 'tasks/T01.json')).status, 'todo');
  const before = x.state();
  const again = x.send();
  assert(again.reused);
  assert.deepEqual(again.receipt, result.receipt);
  assert.deepEqual(x.state(), before);
  assert.equal(count(x), 1);
});

test('Y02 中途退出后只补原步骤，移交前后和日志前后均能恢复', () => {
  for (const point of ['directory', 'log']) for (const after of [false, true]) {
    const x = sample();
    cutoff(x, point === 'directory' ? path.dirname(x.zip) : x.log, after);
    assert.equal(fs.existsSync(x.zip), point === 'log' || after);
    assert.equal(count(x), Number(point === 'log' && after));
    assert(!fs.existsSync(x.registration));
    assert(!x.show().card.delivery);
    assert.equal(task.recoveryInfo(x.root, id), null);
    const prior = fs.existsSync(x.zip) ? stamp(x.zip) : null, event = count(x) ? stamp(x.log) : null;
    const first = x.send();
    intact(x, first);
    if (prior) assert.deepEqual(stamp(x.zip), prior);
    if (event) assert.deepEqual(stamp(x.log), event);
    assert(!fs.existsSync(x.stage));
    assert.deepEqual(x.send().receipt, first.receipt);
  }
});

test('Y03 日志已追加但登记文件未完成时核对原事件，已有对象不重复写入', () => {
  for (const after of [false, true]) {
    const x = sample();
    cutoff(x, x.registration, after);
    assert.equal(fs.existsSync(x.registration), after);
    assert.equal(count(x), 1);
    assert(!x.show().card.delivery);
    const log = stamp(x.log), zip = stamp(x.zip), saved = after ? stamp(x.registration) : null;
    if (!after) {
      const projectCheck = verifyProject(x.projectDir);
      assert(!projectCheck.ok);
      assert.deepEqual(projectCheck.failures.map(f => f.code), ['E_LOG_EVENT']);
    }
    const result = x.send();
    intact(x, result);
    assert.deepEqual(stamp(x.log), log);
    assert.deepEqual(stamp(x.zip), zip);
    if (saved) assert.deepEqual(stamp(x.registration), saved);
  }
});

test('Y04 登记完成后保存本卡回执中断，只有本地恢复可以补回，改交件时不续写', () => {
  const x = sample();
  cutoff(x, path.join(x.dir, 'card.json'));
  const pending = task.recoveryInfo(x.root, id);
  assert.equal(pending.kind, 'delivery');
  assert(pending.delivery_sha256);
  assert.equal(count(x), 1);
  const stable = [x.log, x.registration].map(stamp);
  const recover = () => task.recoverWork(x.root, id, { by: lead, expected: pending.sha256 });
  fail(x.send);
  fail(x.receipt);
  const original = fs.readFileSync(x.zip);
  fs.appendFileSync(x.zip, '异动');
  fail(recover);
  assert.deepEqual(task.recoveryInfo(x.root, id), pending);
  fs.writeFileSync(x.zip, original);
  assert(recover().completed);
  const result = x.send();
  assert(result.reused);
  intact(x, result);
  assert.deepEqual([x.log, x.registration].map(stamp), stable);
  assert.equal(result.receipt.sha256, pending.delivery_sha256);
});

test('Y05 终端只许按原决定继续，收据、审计和重复操作都保持原件', () => {
  const x = sample({ confirm: false });
  assert.notEqual(x.run('archive').status, 0);
  assert.notEqual(x.run('receipt').status, 0);
  x.decide();
  for (const args of [['archive', '--by', approved], ['archive', '--dl-version', '7.0.0'],
    ['archive', 'DL22'], ['receipt', '--by', lead], ['receipt', '--dl-version', version]]) {
    const r = x.run(...args);
    assert.equal(r.status, 1, r.stderr);
  }
  assert(!fs.existsSync(x.handoff));
  assert.match(ok(x.run('show')), /task archive/);
  const first = JSON.parse(ok(x.run('archive', '--json')));
  assert.equal(first.reused, false);
  intact(x, first);
  const before = x.state();
  assert.deepEqual(JSON.parse(ok(x.run('receipt', '--json'))), first.receipt);
  assert.match(ok(x.run('receipt')), /没有自动完成任务/);
  assert.match(ok(x.run('archive')), /已登记，本次只核对原回执/);
  assert.match(ok(x.run('show')), /task receipt/);
  assert.match(ok(x.run('audit')), /原交付物及回执核验通过 DL01/);
  assert.deepEqual(x.state(), before);
  commands.setTaskStatus({ projectDir: x.projectDir, id: 'T01', to: 'done', actor });
  const closed = x.state();
  assert.deepEqual(x.receipt(), first.receipt);
  assert(x.send().reused);
  assert.deepEqual(x.state(), closed);
  assert(verifyProject(x.projectDir).ok);
});

test('Y06 两张卡倒序登记，原始项目命令不能占用已确认的交付号或直接登记任务文件', () => {
  const a = sample();
  const b = sample({ root: a.root, key: 'B02', init: false });
  assert.equal(a.target.id, 'DL01');
  assert.equal(b.target.id, 'DL02');
  const other = path.join(a.root, '独立成果.txt');
  fs.writeFileSync(other, '另交一份');
  const add = (file, key) => commands.addDeliverable({ projectDir: a.projectDir, file, id: key, version, task: 'T01', actor });
  const before = stamp(a.log);
  for (const original of [a.p.review.file, path.join(a.out, 'result.json'), path.join(b.dir, 'card.json')]) {
    fail(() => add(original), 'E_NEED_FINAL_APPROVAL');
  }
  fail(() => add(other, 'DL02'), 'E_EXISTS');
  assert.deepEqual(stamp(a.log), before);
  assert.equal(add(other).deliverable.id, 'DL03');
  const second = b.send(), first = a.send();
  intact(a, first, 3);
  intact(b, second, 3);
  assert.notEqual(first.receipt.event_sha256, second.receipt.event_sha256);
  assert.notEqual(first.receipt.sha256, second.receipt.sha256);
  const stable = a.state();
  for (const original of [a.zip, b.marker]) fail(() => add(original), 'E_NEED_FINAL_APPROVAL');
  assert.deepEqual(a.state(), stable);
});

test('Y07 放行后撤销任务、原始票或候选变化均不得入档，拒绝自动调换任务', () => {
  const x = sample();
  const original = stamp(x.log);
  for (const file of [x.p.review.file, path.join(x.scene, 'conclusion.json'), path.join(x.out, 'result.json')]) {
    const bytes = fs.readFileSync(file);
    fs.appendFileSync(file, ' ');
    assert.throws(x.send);
    assert(!fs.existsSync(x.handoff));
    assert.deepEqual(stamp(x.log), original);
    fs.writeFileSync(file, bytes);
  }
  commands.setTaskStatus({ projectDir: x.projectDir, id: 'T01', to: 'dropped', actor });
  const dropped = stamp(x.log);
  fail(x.send, 'E_CARD_INVALID');
  assert.deepEqual(stamp(x.log), dropped);
  assert(!fs.existsSync(x.handoff));
  assert(!x.show().card.delivery);
});

test('Y08 暂存只可续写正确的前缀，不收额外文件，不动另一位置或目录链接', () => {
  const x = sample();
  cutoff(x, path.dirname(x.zip));
  const y = path.join(x.stage, 'delivery.zip'), note = path.join(x.stage, 'approval.json');
  const zip = fs.readFileSync(y), marker = fs.readFileSync(note);
  const other = path.join(x.stage, 'extra');
  fs.writeFileSync(other, '本地备忘');
  fail(x.send);
  assert.equal(fs.readFileSync(other, 'utf8'), '本地备忘');
  fs.unlinkSync(other);
  const wrong = Buffer.from(zip.subarray(0, 20)); wrong[0] ^= 1;
  fs.writeFileSync(y, wrong);
  fail(x.send);
  assert.deepEqual(fs.readFileSync(y), wrong);
  fs.writeFileSync(y, zip.subarray(0, 20));
  fs.writeFileSync(note, marker.subarray(0, 11));
  assert.equal(count(x), 0);
  const alias = path.join(x.root, '其他目录');
  fs.mkdirSync(alias);
  fs.symlinkSync(alias, path.dirname(x.zip), process.platform === 'win32' ? 'junction' : 'dir');
  try {
    assert.throws(x.send);
    assert.deepEqual(fs.readdirSync(alias), []);
  } finally { fs.unlinkSync(path.dirname(x.zip)); }
  fs.linkSync(y, other + '.tmp');
  fs.renameSync(other + '.tmp', path.join(alias, 'alias'));
  fail(x.send);
  assert.equal(fs.statSync(y).size, 20);
  fs.unlinkSync(path.join(alias, 'alias'));
  assert(!fs.existsSync(x.zip));
  intact(x, x.send());
});

test('Y09 登记后交付目录、说明、日志、对象或原包变化，都不能显示有效回执或自行修复', () => {
  const x = sample(), first = x.send();
  const original = x.show();
  const refuse = () => {
    assert.throws(x.receipt);
    assert.throws(x.send);
    assert(!x.audit().ok);
    assert.deepEqual(x.show(), original);
  };
  for (const file of [x.zip, x.marker, x.registration, x.p.review.file, x.log]) {
    const body = fs.readFileSync(file);
    if (file === x.log) fs.writeFileSync(file, body.subarray(0, body.length - 8));
    else fs.appendFileSync(file, ' ');
    const changed = stamp(file);
    refuse();
    assert.deepEqual(stamp(file), changed);
    fs.writeFileSync(file, body);
  }
  const extra = path.join(path.dirname(x.zip), '额外内容.md');
  fs.writeFileSync(extra, '核查');
  refuse();
  fs.unlinkSync(extra);
  for (const file of [x.zip, x.marker, x.registration, x.log]) {
    const alias = path.join(x.root, 'alias');
    fs.linkSync(file, alias);
    refuse();
    fs.unlinkSync(alias);
  }
  fs.renameSync(x.zip, extra);
  refuse();
  assert(!fs.existsSync(x.zip));
  fs.renameSync(extra, x.zip);
  intact(x, first);
});

test('Y10 已有项目交付事件时不补造丢失的交件，缺少其他项目文件或事件不匹配时不续登', () => {
  const x = sample();
  cutoff(x, x.registration);
  const log = stamp(x.log), body = fs.readFileSync(x.log, 'utf8');
  const remain = () => {
    assert.throws(x.send);
    assert(!x.audit().ok);
    assert(!fs.existsSync(x.registration));
    assert(!x.show().card.delivery);
  };
  const box = path.dirname(x.zip), other = box + '-旧';
  fs.renameSync(box, other);
  remain();
  assert(!fs.existsSync(box));
  fs.renameSync(other, box);
  const absent = path.join(x.projectDir, 'tasks/T01.json'), saved = path.join(x.root, '另存.json');
  fs.renameSync(absent, saved);
  remain();
  fs.renameSync(saved, absent);
  assert.deepEqual(stamp(x.log), log);
  const before = x.events().at(-1);
  assert.equal(before.actor, approved);
  const prefix = body.trimEnd().slice(0, body.trimEnd().lastIndexOf('\n') + 1);
  for (const actorName of [actor, approved]) {
    const summary = actorName === actor ? before.summary : before.summary.replace(version, '2.0.0');
    assert(actorName !== approved || summary !== before.summary);
    const wrong = appendLog(prefix, { at: before.at, actor: actorName, kind: before.kind, summary }).text;
    fs.writeFileSync(x.log, wrong);
    const changed = stamp(x.log);
    remain();
    assert.deepEqual(stamp(x.log), changed);
  }
  fs.writeFileSync(x.log, body);
  assert(x.audit().ok);
  intact(x, x.send());
});

function child(x, source, ...args) {
  const env = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'COMSPEC', 'PATHEXT',
    'COUNCIL_LINES', 'COUNCIL_PROVIDER_CONFIG', 'COUNCIL_DROP_ROOT']
    .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
  const text = [
    "globalThis.fetch = async () => process.exit(91);",
    "const fs = (await import('node:fs')).default;",
    "const [root, id, dest] = process.argv.slice(1);",
    ...source,
  ].join('\n');
  return spawnSync(process.execPath, ['--input-type=module', '-e', text, x.root, x.key, ...args],
    { cwd: packageDir, input: '', windowsHide: true, encoding: 'utf8', env, timeout: 20000 });
}

test('Y11 真正退出进程后分别续登记、补卡片回执，只有已退出的原持有人可被接替', () => {
  for (const step of ['log', 'pending']) {
    const x = sample();
    const dest = step === 'log' ? x.log : path.join(x.root, 'work/.task-pending.json');
    const r = child(x, [
      "const { archiveDelivery } = await import('./lib/taskflow.mjs');",
      'const rename = fs.renameSync;',
      'fs.renameSync = (a, b) => { rename(a, b); if (b === dest) process.exit(73); };',
      'archiveDelivery(root, id);',
    ], dest);
    assert.equal(r.status, 73, r.stderr || String(r.error));
    assert.deepEqual(task.lockInfo(x.root), { id, pid: r.pid, gone: true });
    const pending = task.recoveryInfo(x.root, x.key);
    assert.equal(!!pending, step === 'pending');
    const past = [x.zip, x.log].map(stamp);
    fail(x.send);
    fail(x.receipt);
    assert.equal(count(x), 1);
    const recovered = task.recoverWork(x.root, x.key, { by: lead, expected: pending?.sha256 ?? null });
    assert.equal(!!recovered.completed, !!pending);
    assert.equal(task.lockInfo(x.root), null);
    const result = x.send();
    assert.equal(result.reused, !!pending);
    assert.deepEqual([x.zip, x.log].map(stamp), past);
    intact(x, result);
  }
});

test('Y12 仍在持锁的项目进程不能只因时间较长被抢占，竞争者不能同时写入', async () => {
  const { withProjectLock } = await import('./lib/project/store.mjs');
  const x = sample();
  withProjectLock(x.projectDir, () => {
    const rival = child(x, [
      "process.env.COUNCIL_LOCK_WAIT_MS = '90';",
      "process.env.COUNCIL_LOCK_STALE_MS = '0';",
      "const { withProjectLock } = await import('./lib/project/store.mjs');",
      "try { withProjectLock(dest, () => process.exit(79)); }",
      "catch (e) { if (e.code === 'E_SIGNOFF') process.exit(72); throw e; }",
    ], x.projectDir);
    assert.equal(rival.status, 72, rival.stderr || String(rival.error));
  });
  assert(!fs.existsSync(x.handoff));
  assert.equal(count(x), 0);
  intact(x, x.send());
});

test('Y13 同一张卡两进程同时交付，后到者不能重写或接管活锁', () => {
  const x = sample();
  const rename = fs.renameSync;
  let rival, tried = false;
  try {
    fs.renameSync = (a, b) => {
      if (b === x.log) {
        tried = true;
        rival = child(x, [
          "const { archiveDelivery, recoverWork } = await import('./lib/taskflow.mjs');",
          'for (const fn of [() => archiveDelivery(root, id), () => recoverWork(root, id, { by: dest })]) {',
          "  try { fn(); process.exit(77); } catch (e) { if (e.code !== 'E_STATE') throw e; }",
          '}',
        ], lead);
      }
      rename(a, b);
    };
    const first = x.send();
    assert(tried);
    ok(rival);
    intact(x, first);
  } finally { fs.renameSync = rename; }
});

test('Y14 最终放行卡片还未换入时，项目普通登记也不占用其待确认编号', () => {
  const x = sample({ confirm: false });
  cutoff({ send: x.decide }, path.join(x.dir, 'card.json'));
  const pending = task.recoveryInfo(x.root, id);
  assert.equal(pending.kind, 'final');
  assert(!x.show().card.final);
  const other = path.join(x.root, '其他文档.txt');
  fs.writeFileSync(other, '另一次交付');
  const result = commands.addDeliverable({ projectDir: x.projectDir, file: other, version, task: 'T01', actor });
  assert.equal(result.deliverable.id, 'DL02');
  task.recoverWork(x.root, id, { by: lead, expected: pending.sha256 });
  assert(!fs.existsSync(x.handoff));
  intact(x, x.send(), 2);
});

test('Y15 暂存异常时只读核验不动现场，已有额外文件及不符前缀均不得提示自动恢复', () => {
  const x = sample();
  cutoff(x, path.dirname(x.zip));
  const marker = path.join(x.stage, 'approval.json'), zip = path.join(x.stage, 'delivery.zip');
  const bytes = fs.readFileSync(marker);
  const before = stamp(x.log);
  fs.writeFileSync(marker, bytes.subarray(0, 9));
  const incomplete = stamp(marker);
  assert(x.audit().ok);
  assert.deepEqual(stamp(marker), incomplete);
  fs.appendFileSync(marker, '换件');
  const preserved = [marker, zip].map(stamp);
  assert(!x.audit().ok);
  assert.doesNotMatch(ok(x.run('show')), /尚无交付回执。核实后续完原移交/);
  assert.deepEqual([marker, zip].map(stamp), preserved);
  assert(!fs.existsSync(x.zip));
  assert.deepEqual(stamp(x.log), before);
  fs.writeFileSync(marker, bytes);
  intact(x, x.send());
});
