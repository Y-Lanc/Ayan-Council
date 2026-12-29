// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture, task, fail, commands, lead, second, actor, project, id } from './task-fixture.mjs';
import { digest } from './lib/task-paths.mjs';

const version = '1.2.3';
const reject = fn => fail(fn, 'E_NEED_FINAL_APPROVAL');
const decide = (x, input) => task.decideDelivery(x.root, x.card.id, input);
const plan = (x, v = version) => task.previewDelivery(x.root, x.card.id, { version: v });
const accept = p => ({ by: '验收人', decision: 'accept', proposalSha256: p.sha256,
  version: p.plan.target.version, expectedHead: p.plan.head, note: '样例中的最终决定' });
const back = p => ({ by: '验收人', decision: 'return', candidateSha256: p.candidate.sha256,
  expectedHead: p.head, note: '样例待补一份资料' });
const runOk = r => { assert.equal(r.status, 0, r.stderr || String(r.error)); return r.stdout; };

function prepared(options = {}) {
  const x = fixture({ linked: true, ...options });
  x.prepare();
  x.apply(x.preview());
  return x;
}

const projectFiles = x => fs.readdirSync(x.projectDir, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
  .map(f => { const file = path.join(f.parentPath, f.name); return [path.relative(x.projectDir, file), digest(fs.readFileSync(file))]; }).sort();
const untouched = (x, before) => {
  assert.deepEqual(projectFiles(x), before);
  assert(!fs.existsSync(x.handoff));
  assert(!fs.existsSync(path.join(x.root, 'reports')));
};

test('F01 最终预览明确同一项目、版本、候选、交付号和完整路径，确认只记在原任务', () => {
  const x = prepared(), before = projectFiles(x);
  const state = x.show();
  const p = plan(x);
  assert.deepEqual(plan(x), p);
  assert.deepEqual(x.show(), state);
  assert.equal(p.sha256, digest(JSON.stringify(p.plan)));
  assert.equal(p.plan.head, state.card.journal_head);
  assert.equal(p.plan.project, project);
  assert.equal(p.plan.decision, 'D01');
  assert.equal(p.plan.approved_by, lead);
  assert.equal(p.plan.review.by, second);
  assert.equal(p.plan.attempt_id, state.card.current_attempt_id);
  assert.equal(p.plan.handoff, 'handoff/work/B01/delivery.zip');
  assert.deepEqual(p.plan.target, { id: 'DL01', path: '../handoff/work/B01/delivery.zip',
    content_sha256: p.review.candidate.sha256, version, task: 'T01' });
  assert.notEqual(plan(x, '1.2.4').sha256, p.sha256);
  untouched(x, before);
  const result = decide(x, accept(p));
  assert.equal(result.decision, 'accept');
  assert.equal(result.by, '验收人');
  const after = x.show();
  assert.deepEqual(after.card.final, result);
  assert.deepEqual(result.plan, p.plan);
  assert.equal(result.proposal_sha256, p.sha256);
  assert.equal(after.journal.at(-1).decision_sha256, digest(JSON.stringify(result)));
  assert.equal(after.journal.at(-1).prev, p.plan.head);
  assert.equal(after.journal.at(-1).kind, 'final');
  assert.equal(after.card.status, 'applied');
  assert.equal(after.card.delivery, undefined);
  assert.match(x.report(), /最终验收 验收人.*放行/);
  assert.match(x.report(), /DL01.*1\.2\.3.*delivery\.zip/);
  reject(() => decide(x, accept(p)));
  reject(() => decide(x, back(x.preview())));
  assert.deepEqual(x.show(), after);
  assert(x.audit().ok);
  untouched(x, before);
});

test('F02 仅 验收人 可决定，空输入、错版本、旧卡、缺摘要及中间人或模型代签都不行', () => {
  const x = prepared(), before = projectFiles(x), p = plan(x), state = x.show(), opts = accept(p);
  for (const by of [undefined, '', lead, second, '签收员', '裁定员', 'final-owner', '验收人 ', 'system', 'writer', actor]) {
    reject(() => decide(x, { ...opts, by }));
    reject(() => decide(x, { ...back(p.review), by }));
  }
  for (const patch of [{ expectedHead: 'bad' }, { expectedHead: undefined }, { proposalSha256: undefined },
    { proposalSha256: '1'.repeat(64) }, { version: '1.2.4' }, { decision: 'yes' }]) {
    reject(() => decide(x, { ...opts, ...patch }));
  }
  for (const v of [null, 123, '1.2', 'v1.2.3', '1.2.3 ', '0.1.1-alpha', '1.2.3\n']) fail(() => plan(x, v), 'E_USAGE');
  fail(() => task.previewDelivery(x.root, id), 'E_USAGE');
  fail(() => decide(x, { ...opts, note: '多\n行' }), 'E_USAGE');
  assert.deepEqual(x.show(), state);
  untouched(x, before);
});

test('F03 未经双人复核、没有项目来源以及演练样例均不可申请写档', async () => {
  const x = fixture({ linked: true });
  reject(() => plan(x));
  x.prepare();
  reject(() => plan(x));
  const single = prepared({ linked: false });
  reject(() => plan(single));
  const demo = fixture({ linked: true, demo: true });
  const p = task.previewDispatch(demo.root, id);
  const opts = { by: lead, mode: p.mode, expectedHead: p.head, planSha256: p.plan.sha256 };
  demo.move('approved', lead, opts);
  await task.executeWork(demo.root, id, { ...opts, expectedHead: demo.show().card.journal_head });
  demo.receive(); demo.verify(); demo.apply(demo.preview());
  reject(() => plan(demo));
  for (const z of [single, demo]) {
    reject(() => decide(z, { decision: 'accept', by: '验收人', expectedHead: z.show().card.journal_head, version }));
    assert(!fs.existsSync(z.handoff));
    assert(!z.show().card.final);
  }
});

test('F04 最终退回留原始原因，材料或项目变化后仍可退回已看过的版本，不能再放行', () => {
  const x = prepared(), p = plan(x), details = back(p.review);
  const before = projectFiles(x);
  fail(() => decide(x, { ...details, note: ' ' }), 'E_USAGE');
  reject(() => decide(x, { ...details, candidateSha256: 'f'.repeat(64) }));
  reject(() => decide(x, { ...details, version }));
  fs.appendFileSync(p.review.file, '异动');
  fail(() => decide(x, accept(p)), 'E_RESULT_SHAPE');
  assert(!x.show().card.final);
  const result = decide(x, details);
  assert.equal(result.decision, 'return');
  assert.equal(result.note, details.note);
  assert.equal(result.reviewed_sha256, p.plan.candidate.sha256);
  assert(!result.plan && !result.proposal_sha256);
  assert.match(x.report(), /退回.*样例待补一份资料/);
  assert(!x.audit().ok);
  assert(task.verifyJournal(x.root, id).ok);
  reject(() => decide(x, accept(p)));
  untouched(x, before);
});

test('F05 确认期间项目任务撤销时不得放行，另可按原记录退回', () => {
  const x = prepared(), p = plan(x);
  commands.setTaskStatus({ projectDir: x.projectDir, id: 'T01', to: 'dropped', actor });
  const before = projectFiles(x);
  fail(() => decide(x, accept(p)), 'E_CARD_INVALID');
  fail(() => plan(x), 'E_CARD_INVALID');
  assert.equal(decide(x, back(p.review)).decision, 'return');
  untouched(x, before);
});

test('F06 同一项目先预览两张卡，第一张放行后第二张须重新核对编号，预览不占号', () => {
  const a = prepared();
  const b = prepared({ root: a.root, init: false, key: 'B02' });
  const before = projectFiles(a), p = plan(a), q = plan(b);
  assert.equal(p.plan.target.id, q.plan.target.id);
  assert.notEqual(p.plan.target.content_sha256, q.plan.target.content_sha256);
  decide(a, accept(p));
  const same = b.show();
  reject(() => decide(b, accept(q)));
  assert.deepEqual(b.show(), same);
  const revised = plan(b);
  assert.equal(revised.plan.target.id, 'DL02');
  assert.notEqual(revised.sha256, q.sha256);
  assert.equal(decide(b, accept(revised)).plan.target.id, 'DL02');
  untouched(a, before);
});

test('F07 终端外的最终验收一律只读，预览列出准确目标，拒绝传参与管道签字', () => {
  const x = prepared(), before = projectFiles(x), state = x.show();
  const p = plan(x);
  const args = ['--dl-version', version];
  const json = runOk(x.run('delivery', ...args, '--json'));
  assert.deepEqual(JSON.parse(json), p);
  const preview = runOk(x.run('delivery', ...args));
  for (const v of ['仅预览', 'DL01', version, project, 'D01', 'T01', p.plan.handoff, p.sha256, p.plan.target.content_sha256]) {
    assert(preview.includes(v), v);
  }
  for (const [name, flags] of [['accept', args], ['return', ['--reason', '退回样例']]]) {
    for (const ext of [[], ['--by', '验收人']]) {
      const r = x.run(name, ...flags, ...ext);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /E_NEED_FINAL_APPROVAL/);
    }
    for (const ext of [['--json'], ['--live'], ['--dry-run'], ['extra']]) {
      const r = x.run(name, ...flags, ...ext);
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /E_USAGE/);
    }
  }
  assert.deepEqual(x.show(), state);
  untouched(x, before);
  decide(x, accept(p));
  assert.match(runOk(x.run('show')), /最终验收 验收人.*已放行/);
  assert.match(runOk(x.run('show')), /目标 DL01.*1\.2\.3.*delivery\.zip/);
  untouched(x, before);
});

test('F08 确认前目录被占用或变为链接，不认领已有内容或向外写入', () => {
  const x = prepared(), p = plan(x);
  const parent = path.join(x.handoff, 'work');
  const location = path.join(parent, id);
  fs.mkdirSync(location, { recursive: true });
  const file = path.join(location, 'delivery.zip');
  fs.copyFileSync(p.review.file, file);
  const initial = fs.readFileSync(file);
  fail(() => decide(x, accept(p)));
  fail(() => plan(x));
  assert(!x.show().card.final);
  assert.deepEqual(fs.readFileSync(file), initial);
  const saved = path.join(x.root, '外部');
  fs.renameSync(parent, saved);
  fs.symlinkSync(saved, parent, 'junction');
  fail(() => decide(x, accept(p)));
  fail(() => plan(x));
  assert(!x.show().card.final);
  assert.deepEqual(fs.readFileSync(path.join(saved, id, 'delivery.zip')), initial);
});

test('F09 最终放行的记录写到一半，换候选时拒绝继续。补回原记录仍不代为移交', () => {
  const x = prepared(), p = plan(x), before = projectFiles(x);
  const rename = fs.renameSync;
  const file = path.join(x.dir, 'card.json');
  let cut = false;
  try {
    fs.renameSync = (a, b) => {
      if (b !== file) return rename(a, b);
      cut = true;
      throw Error('模拟最终记录中断');
    };
    fail(() => decide(x, accept(p)));
  } finally { fs.renameSync = rename; }
  assert(cut);
  const info = task.recoveryInfo(x.root, id);
  assert.equal(info.kind, 'final');
  assert.equal(info.decision, 'accept');
  assert.equal(info.proposal_sha256, p.sha256);
  const recover = () => task.recoverWork(x.root, id, { by: lead, expected: info.sha256 });
  const original = fs.readFileSync(p.review.file);
  fs.appendFileSync(p.review.file, '换件');
  fail(recover, 'E_RESULT_SHAPE');
  assert(!x.show().card.final);
  untouched(x, before);
  fs.writeFileSync(p.review.file, original);
  assert(recover().completed);
  assert.deepEqual(x.show().card.final.plan, p.plan);
  assert.equal(x.show().journal.filter(r => r.kind === 'final').length, 1);
  fail(recover);
  reject(() => decide(x, accept(p)));
  assert(x.audit().ok);
  untouched(x, before);
});

test('F10 预览期间项目新增独立交付，先前显示的编号不可挪用', () => {
  const x = prepared(), p = plan(x);
  const another = path.join(x.root, '其他成果.txt');
  fs.writeFileSync(another, '另一项');
  commands.addDeliverable({ projectDir: x.projectDir, file: another, version: '0.1.0', task: 'T01', actor });
  const before = projectFiles(x);
  reject(() => decide(x, accept(p)));
  assert(!x.show().card.final);
  const next = plan(x);
  assert.equal(next.plan.target.id, 'DL02');
  const saved = decide(x, accept(next));
  assert.equal(saved.plan.target.id, 'DL02');
  untouched(x, before);
});
