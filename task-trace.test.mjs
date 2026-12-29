// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture, task, commands, lead, second, actor, id, project, text } from './task-fixture.mjs';
import { digest } from './lib/task-paths.mjs';
const { traceTask, traceCommand } = await import('./lib/task-trace.mjs');
const { createTaskBoard } = await import('./lib/task-board.mjs');
const { traceHtml, traceText } = await import('./lib/task-trace-view.mjs');

const view = x => traceTask(x.root, id);
const ok = r => { assert.equal(r.status, 0, r.stderr || String(r.error)); return r.stdout; };
const stamp = root => fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(e => e.isFile()).map(e => {
    const p = path.join(e.parentPath, e.name);
    return [path.relative(root, p), digest(fs.readFileSync(p)), fs.statSync(p, { bigint: true }).mtimeNs];
  }).sort(([a], [b]) => a.localeCompare(b));
const direction = (x, code) => {
  const r = view(x);
  assert(r.ok, JSON.stringify(r.issues));
  assert.equal(r.next.code, code);
  return r;
};
function final(x, decision = 'accept') {
  const p = task.previewDelivery(x.root, id, { version: '1.2.3' });
  const fields = decision === 'return' ? { candidateSha256: p.review.candidate.sha256 } :
    { version: '1.2.3', proposalSha256: p.sha256 };
  return task.decideDelivery(x.root, id, { decision, by: '验收人', expectedHead: p.plan.head, ...fields, note: '本例的私有备注' });
}
function applied() {
  const x = fixture({ linked: true });
  x.prepare(); x.apply(x.preview());
  return x;
}

test('Z01 一张项目卡按原始议题、材料、尝试、复核、放行和交付顺序可查，追踪不产生新动作', () => {
  const x = fixture({ linked: true });
  const first = direction(x, 'preview');
  assert.equal(first.source.project, project);
  assert.equal(first.source.winner, 'K01');
  assert.equal(first.source.packet, '原场次/packet.md');
  assert.equal(first.source.task, 'T01');
  assert.equal(first.materials[0].sha256, digest(text));
  assert.equal(first.next.who, lead);
  assert.equal(task.reviewPair({ created_by: '核卡员' }).first, second);
  assert.equal(task.reviewPair({ created_by: 'REVIEW-A' }).second, lead);
  x.move('approved');
  assert.equal(direction(x, 'dispatch').next.who, lead);
  x.move('dispatched');
  assert.equal(direction(x, 'collect').dispatch.id, x.show().card.current_attempt_id);
  x.supply(); x.receive();
  assert.equal(direction(x, 'verify').collected, x.show().card.receipt.sha256);
  x.verify();
  const ready = direction(x, 'review');
  assert.equal(ready.next.who, second);
  assert.equal(ready.candidate.unknowns, 1);
  assert.equal(ready.candidate.files, 4);
  x.apply(x.preview());
  const checked = direction(x, 'final');
  assert.equal(checked.next.who, '验收人');
  assert.equal(checked.review.by, second);
  assert(!checked.final && !checked.delivery);
  final(x);
  const before = stamp(x.root);
  const pending = direction(x, 'archive');
  assert.equal(pending.final.target, 'DL01');
  assert(!pending.delivery && !fs.existsSync(x.handoff));
  assert.deepEqual(stamp(x.root), before);
  const entry = task.archiveDelivery(x.root, id);
  const finished = stamp(x.root);
  const done = direction(x, 'receipt');
  assert.equal(done.delivery.sha256, entry.receipt.sha256);
  assert.equal(done.delivery.event, entry.receipt.event_sha256);
  assert.equal(done.delivery.file, done.candidate.sha256);
  assert.equal(done.journal.head, x.show().card.journal_head);
  assert.deepEqual(stamp(x.root), finished);
});

test('Z02 命令行和离线快照不用源码即可查阅，拒收额外参数，不外显材料正文、备注和原始输出', () => {
  const x = applied();
  final(x); task.archiveDelivery(x.root, id);
  const base = stamp(x.root);
  const html = ok(x.run('trace', '--html')), plain = ok(x.run('trace')), data = ok(x.run('trace', '--json'));
  assert.equal(JSON.parse(data).next.code, 'receipt');
  assert.match(plain, /task receipt/);
  assert.match(plain, /原始议题.+原场次\/packet.md/);
  assert.match(ok(x.run('show')), /task trace/);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /交付已核对/);
  assert.match(html, /未决项.+1 条/);
  assert(html.includes('DL01') && html.includes('1.2.3') && html.includes('delivery.zip'));
  assert(!html.includes(x.root) && !/<(?:script|form|img|iframe|object|link)\b/i.test(html));
  for (const body of [html, data, plain]) {
    assert(!body.includes('本例的私有备注') && !body.includes('只读材料正文') && !body.includes('缺少下一批日期'));
    assert(!body.includes('样本已列明') && !body.includes('output_sha256') && !body.includes('script-start'));
  }
  for (const args of [['trace', '--html', '--json'], ['trace', '--by', lead], ['trace', 'other'],
    ['trace', '--live'], ['archive', '--html'], ['approve', '--html']]) {
    assert.equal(x.run(...args).status, 1, args);
  }
  assert.deepEqual(stamp(x.root), base);
});

test('Z03 交付后任务完成仍能核对原件，默认签收簿、里程碑和出证各自显示', () => {
  const x = applied();
  commands.addMilestone({ projectDir: x.projectDir, id: 'M01', title: '样例里程碑',
    decision: 'D01', tasks: 'T01', acceptance: '样例通过', actor });
  final(x);
  task.archiveDelivery(x.root, id);
  commands.setTaskStatus({ projectDir: x.projectDir, id: 'T01', to: 'done', actor });
  const r = direction(x, 'receipt');
  assert.equal(r.source.taskState, 'done');
  assert.deepEqual(r.source.milestones, [{ id: 'M01', name: '样例里程碑', registryState: 'none', entry: null }]);
  assert.deepEqual(r.source.certificates, []);
  assert.match(traceHtml(r), /默认簿无记录/);
  const reg = path.join(x.root, '.council/signoffs.json');
  fs.mkdirSync(path.dirname(reg));
  fs.writeFileSync(reg, '{');
  const trouble = view(x);
  assert(!trouble.ok && trouble.next.code === 'inspect' && !trouble.delivery);
  assert.match(trouble.issues.join(''), /默认签收簿/);
  assert.equal(fs.readFileSync(reg, 'utf8'), '{');
});

test('Z04 项目来源撤销、材料副本换件、旧日志不连贯时只提示核查', () => {
  const x = fixture({ linked: true });
  const copy = path.join(x.dir, 'readonly-materials/说明.md');
  fs.chmodSync(copy, 0o600);
  fs.appendFileSync(copy, '换件');
  const damaged = view(x);
  assert(!damaged.ok && damaged.next.code === 'inspect');
  assert.match(damaged.issues.join(''), /只读材料/);
  fs.writeFileSync(copy, text);
  direction(x, 'preview');
  commands.setTaskStatus({ projectDir: x.projectDir, id: 'T01', to: 'dropped', actor });
  assert.equal(view(x).next.code, 'inspect');
  const log = path.join(x.dir, 'journal.jsonl');
  fs.appendFileSync(log, '{');
  const base = stamp(x.root);
  const r = x.run('trace', '--json');
  assert.equal(r.status, 2);
  assert(!JSON.parse(r.stdout).ok);
  assert(!view(x).source);
  assert.deepEqual(stamp(x.root), base);
});

test('Z05 交件改变时给出原交件位置，不显示交付通过，不再建议归档', () => {
  const x = applied();
  final(x);
  const entry = task.archiveDelivery(x.root, id);
  fs.appendFileSync(path.join(x.root, entry.receipt.handoff), '变更');
  const base = stamp(x.root);
  const current = view(x);
  assert(!current.ok && !current.delivery);
  assert.equal(current.next.code, 'inspect');
  assert.match(current.issues[0], /交付 ZIP 已变更或缺失.*delivery\.zip/);
  const r = x.run('trace', '--html');
  assert.equal(r.status, 2);
  assert.match(r.stdout, /需要核查/);
  assert(!r.stdout.includes('交付已核对') && !r.stdout.includes('task archive'));
  assert.deepEqual(stamp(x.root), base);
});

test('Z06 一次失败、两次锁定、重开和最终退回各给出正确路径', () => {
  const x = fixture();
  x.move('failed', lead, { note: '样例失败' });
  assert.equal(direction(x, 'retry').failures, 1);
  x.move('draft'); x.move('failed', lead, { note: '二次失败' });
  assert.equal(direction(x, 'locked').failures, 2);
  task.unlock(x.root, id, { by: lead });
  assert.equal(direction(x, 'preview').failures, 2);
  const y = applied();
  final(y, 'return');
  const declined = direction(y, 'revise');
  assert.equal(declined.final.decision, 'return');
  assert(!declined.delivery);
  assert(!traceHtml(declined).includes('本例的私有备注'));
  assert(!fs.existsSync(y.handoff));
});

test('Z07 离线演练不占用额度，不出现正式交付或最终签名提示', async () => {
  const x = fixture({ demo: true });
  const p = task.previewDispatch(x.root, id);
  x.move('approved', lead, { expectedHead: p.head, planSha256: p.plan.sha256 });
  await task.executeWork(x.root, id, { by: lead, mode: 'demo', expectedHead: x.show().card.journal_head, planSha256: p.plan.sha256 });
  x.receive(); x.verify(); x.apply(x.preview());
  const r = direction(x, 'local');
  const html = traceHtml(r);
  assert(!r.delivery && !r.final && !r.source);
  assert.match(html, /无实际派发费用/);
  assert(!html.includes('task delivery') && !html.includes('等待最终验收'));
  assert(!fs.existsSync(path.join(x.root, 'work/.budget-daily.json')));
});

test('Z08 活锁优先等待，事务中断时引向原卡，不能继续提交当前任务', async () => {
  const x = fixture();
  const { withTaskWrite } = await import('./lib/task-write.mjs');
  withTaskWrite(x.root, id, () => {
    const r = view(x);
    assert(!r.ok && r.next.code === 'wait');
    assert.equal(traceCommand(x.root, r), null);
  });
  const y = fixture({ root: x.root, init: false, key: 'B02' });
  const rename = fs.renameSync;
  try {
    fs.renameSync = (a, b) => {
      if (b === path.join(y.dir, 'card.json')) throw Error('模拟中断');
      return rename(a, b);
    };
    assert.throws(() => y.move('approved'));
  } finally { fs.renameSync = rename; }
  const pending = view(x);
  assert(!pending.ok && pending.next.code === 'recover');
  assert.equal(pending.next.id, 'B02');
  assert.match(traceCommand(x.root, pending), /task show --id 'B02'/);
  const evidence = task.recoveryInfo(x.root, 'B02');
  task.recoverWork(x.root, 'B02', { by: lead, expected: evidence.sha256 });
  direction(x, 'preview');
});

test('Z09 快照转义动态字段和控制字符，导航只指向本页，终端说明不注入新行', () => {
  const x = fixture();
  const r = view(x);
  r.question = '</h1><img src=a> & <script>bad()</script>\n\u001b[0m';
  r.createdBy = '新作者\n伪造标题';
  r.council = '<form action="/fake">';
  const html = traceHtml(r);
  assert(!/<(?:script|form|img|iframe|link|object)\b/i.test(html));
  assert.match(html, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  for (const a of html.matchAll(/href="([^"]+)"/g)) {
    assert(a[1].startsWith('#') && html.includes('id="' + a[1].slice(1) + '"'));
  }
  const msg = traceText(r, null);
  assert(!msg.includes('\u001b') && !msg.includes('\n伪造标题'));
});

test('Z10 交付事件已入日志、对象尚未写入时，追踪保留原编号且不替人修复', () => {
  const x = applied();
  final(x);
  const rename = fs.renameSync, file = path.join(x.projectDir, 'deliverables/DL01.json');
  try {
    fs.renameSync = (a, b) => {
      if (b === file) throw Error('模拟中断');
      return rename(a, b);
    };
    assert.throws(() => task.archiveDelivery(x.root, id));
  } finally { fs.renameSync = rename; }
  const before = stamp(x.root);
  const r = direction(x, 'archive');
  assert(r.source.registrationPending && !r.delivery);
  assert.match(traceHtml(r), /仍缺登记文件/);
  assert(!fs.existsSync(file));
  assert.deepEqual(stamp(x.root), before);
  const done = task.archiveDelivery(x.root, id);
  assert.equal(done.receipt.target.id, r.final.target);
  direction(x, 'receipt');
});

test('RP01 独立卡、演练与项目实件在报告、终端、跟踪页各自一致，不用历史快照申请交件', async () => {
  for (const linked of [false, true]) for (const demo of [false, true]) {
    const x = fixture({ linked, demo });
    if (demo) {
      const p = task.previewDispatch(x.root, id);
      x.move('approved', lead, { expectedHead: p.head, planSha256: p.plan.sha256 });
      await task.executeWork(x.root, id, { by: lead, mode: 'demo', expectedHead: x.show().card.journal_head, planSha256: p.plan.sha256 });
      x.receive();
      assert(x.verify().ok);
    } else x.prepare();
    assert.match(x.report(), /下一步由复核乙处理/);
    assert.doesNotMatch(x.report(), /等待 验收人|task delivery/);
    x.apply(x.preview());
    const official = linked && !demo;
    const trace = direction(x, official ? 'final' : 'local');
    const before = stamp(x.root);
    const report = x.report(), show = ok(x.run('show'));
    for (const body of [report, show]) {
      assert(body.includes('下一步由' + trace.next.who + '处理。'));
      assert(body.includes(trace.next.text));
      assert.equal(body.includes('等待 验收人 最终验收'), official);
      assert.equal(body.includes('task delivery'), official);
      if (!official) assert.match(body, /不能申请项目交付/);
    }
    assert.equal(traceHtml(trace).includes('等待最终验收'), official);
    assert(report.includes(trace.journal.head) && report.includes(x.show().journal.at(-1).at));
    assert.match(report, /记录快照.*日志第 \d+ 条\n> 处理前.*task trace --id B01/);
    assert.deepEqual(stamp(x.root), before);
    assert(!fs.existsSync(x.handoff));
  }
});

test('RP02 项目撤销、候选改变或原件丢失后终端停办，旧报告保留原时间和摘要', () => {
  for (const change of [
    x => commands.setTaskStatus({ projectDir: x.projectDir, id: 'T01', to: 'dropped', actor }),
    x => fs.appendFileSync(x.preview().file, '变更'),
    x => fs.unlinkSync(path.join(x.out, 'conclusion.md')),
  ]) {
    const x = applied(), snapshot = x.report();
    assert.match(snapshot, /等待 验收人 最终验收/);
    const board = createTaskBoard(x.root, { showCandidates: true });
    assert.equal(board.list()[0].group, 'final');
    const head = x.show().card.journal_head;
    assert(board.review(id, head));
    change(x);
    const before = stamp(x.root);
    const trace = view(x);
    assert(!trace.ok);
    assert.equal(trace.next.code, 'inspect');
    assert.equal(board.list()[0].group, 'attention');
    assert.equal(board.review(id, head), null);
    const body = ok(x.run('show'));
    assert.match(body, /暂停办理/);
    assert.doesNotMatch(body, /等待 验收人|task delivery|task archive|查看已核对的内容/);
    assert.equal(x.report(), snapshot);
    assert.deepEqual(stamp(x.root), before);
  }
});

test('RP03 最终决定、退回、移交与回执只出现当前一步，旧待办不重复出现', () => {
  const show = (x, code, expected, stale) => {
    const trace = direction(x, code);
    for (const body of [x.report(), ok(x.run('show'))]) {
      assert.match(body, expected);
      assert.doesNotMatch(body, stale);
      assert(body.includes(trace.next.text));
      assert.equal(body.match(/下一步由/g)?.length, 1);
    }
  };
  const x = applied();
  final(x, 'return');
  show(x, 'revise', /新卡号/, /等待 验收人|task archive|task receipt|task delivery/);
  const y = applied();
  final(y);
  show(y, 'archive', /task archive/, /等待 验收人|task delivery|task receipt/);
  task.archiveDelivery(y.root, id);
  show(y, 'receipt', /task receipt/, /等待 验收人|task delivery|task archive/);
});

test('RP04 说明中的换行、方向控制、图片和反引号仅作单行原文，报告和终端不增设待办', () => {
  const x = fixture();
  const note = '正文```\r\n# 另一个标题\u2028- 假下一步\u202e![样例](example.png)\x1b[31m尾`';
  x.move('failed', lead, { note });
  const snapshot = x.report();
  assert.equal(x.show().card.failures[0].note, note);
  assert.match(snapshot, /`{4} 正文`{3} ↵ # 另一个标题 ↵ - 假下一步 .*尾` `{4}/);
  for (const v of [snapshot, ok(x.run('show'))]) {
    assert.doesNotMatch(v, /[\r\u2028\u202e\u001b]|^# 另一个标题|^- 假下一步/m);
    assert.match(v, /下一步由复核甲或复核乙处理.*task retry/);
  }
});

test('RP05 多条脚本逐一授权，显示同一次收件的进度，未全部批准时不提示执行', () => {
  const x = fixture({ checks: [['node', 'check.cjs', 'one'], ['node', 'check.cjs', 'two']] });
  x.send();
  fs.writeFileSync(path.join(x.out, 'check.cjs'), "console.log('仅供日志查看的输出');\n");
  x.receive();
  for (let i = 0; i <= 2; i++) {
    const current = direction(x, 'verify');
    const body = x.report();
    assert(body.includes('已登记 ' + i + ' / 2 条脚本批准'));
    assert(body.includes(current.next.text));
    assert(body.includes(current.journal.head));
    assert.equal(body.includes('task approve-script'), i < 2);
    assert.equal(body.includes('task verify'), i === 2);
    assert(!body.includes(x.root));
    if (i === 2) break;
    const { sha256 } = task.inspectScript(x.root, id, i);
    task.approveScript(x.root, id, { index: i, by: second, sha256 });
  }
  const verified = x.verify();
  assert(verified.ok);
  assert.equal(verified.results.length, 2);
  assert.equal(direction(x, 'review').next.who, second);
  const report = x.report();
  assert.match(report, /exit=0 \/ exit=0/);
  assert.doesNotMatch(report, /仅供日志查看的输出|task approve-script|task verify/);
  assert(verified.results.every(r => r.out.includes('仅供日志查看的输出')));
});
