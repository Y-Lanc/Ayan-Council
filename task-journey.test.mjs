// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

// End-to-end local fixtures only. All names, opinions and decisions are data.
// The test never opens a provider or operates on a real project or registry.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { task, commands, read, write, lead, second, actor } from './task-fixture.mjs';
import { digest } from './lib/task-paths.mjs';
const { freeze } = await import('./lib/roster.mjs');
const { openSeats } = await import('./lib/seat.mjs');
const { collect } = await import('./lib/collect.mjs');
const { finish } = await import('./lib/run.mjs');
const { bindProjectCard } = await import('./lib/task-source.mjs');
const { verifyProject } = await import('./lib/project/verify.mjs');
const { parseLines } = await import('./lib/project/logchain.mjs');
const { traceTask } = await import('./lib/task-trace.mjs');
const wizard = await import('./lib/wizard.mjs');
const flow = await import('./lib/pipeline.mjs');
const cli = fileURLToPath(new URL('./council.mjs', import.meta.url));

const project = 'spring-guide', who = { by: actor, note: '隔离测试' };
const revision = '# 修订记录\n最后修订日为 12 月 18 日。\n印刷日期尚未确认。\n';
const conclusion = '手册标注最后修订日 12 月 18 日。印刷日期尚未确认。';
const version = '1.0.0';
function blank(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '空白 手册 & 中文 #'));
  const before = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = () => { requests++; throw Error('测试禁止使用真实网络'); };
  t.after(() => {
    globalThis.fetch = before;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 });
    assert.equal(requests, 0);
  });
  assert.deepEqual(fs.readdirSync(root), []);
  return root;
}

function sceneAt(root) {
  const rosterFile = path.join(root, '示例席位.json'), packet = path.join(root, '议题.md');
  const agentsDir = path.join(root, '测试席');
  const names = ['aa', 'bb'];
  write(rosterFile, Object.fromEntries(names.map(n => ['ollama/' + n, { local: 'ollama/' + n }])));
  fs.writeFileSync(packet, ['---', 'id: council-spring-guide-2026-12-27', 'mode: evaluate', 'privacy: 本机',
    'question: 读者如何辨认手册新旧？', 'rounds: 2', 'threshold: "2/2"', 'created: 2026-12-27T01:00+08:00',
    'seats:', ...names.flatMap(n => ['  - seat: ' + n, '    model_key: ollama/' + n, '    provider_model: ollama/' + n,
      '    route: local', '    standing: true']), '---', '# 手册核对', revision, ''].join('\n'));
  const { councilDir: scene, packetSha256 } = freeze(packet, { rosterFile });
  wizard.bindHost(scene, { ...who, root, kind: 'other', agentsDir });
  wizard.confirmStep(scene, 'project', who);
  const opinions = { aa: '标出最后一次修订日，便于判断版本。', bb: '印刷日和修订日分别记录，缺少的日期不能猜。' };
  for (const round of [1,2]) {
    if (round === 2) {
      write(path.join(scene, 'candidates.json'), { candidates: [
        { candidate_id: 'K01', title: '按修订记录标注日期', summary: '列出修改依据，单独保留印刷日的未知项' },
      ] });
      wizard.confirmStep(scene, 'members', who);
    }
    const seats = openSeats(scene, { round, mode: 'direct', agentsDir });
    assert.equal(seats.plan.length, 2);
    for (const { seat, outPath } of seats.plan) {
      if (round === 1) fs.writeFileSync(outPath, '# ' + seat + '\n' + opinions[seat] + '\n');
      else write(outPath, { seat, provider_model: 'ollama/' + seat, round, packet_sha256: packetSha256,
        votes: [{ candidate_id: 'K01', recommend: true, reason: opinions[seat], falsifier: '若原始记录有误则需重新核实',
          evidence: [{ kind: 'file', ref: 'packet.md:22' }] }], preferred: 'K01', unresolved_fatal_objection: false });
      collect(scene, { seat, round, from: outPath });
    }
  }
  const tallied = finish(scene);
  assert.deepEqual(tallied.conclusion.passed, ['K01']);
  wizard.confirmStep(scene, 'decision', who);
  return scene;
}

function submit(scene, { verdict = 'pass', issues = [], model = 'ollama/checker' } = {}) {
  const reviewer = flow.openReview(scene, { model, mode: 'direct' });
  write(reviewer.outPath, { verdict, issues });
  return flow.collectReview(scene, { name: reviewer.seat, from: reviewer.outPath });
}

function seal(scene) {
  for (const { key } of wizard.sheetStages()) wizard.makeSheet(scene, key, who);
  wizard.confirmStep(scene, 'sheets', who);
  const final = wizard.makeFinal(scene, who);
  assert(final.verify.ok);
  wizard.dismiss(scene, { by: '签收员', note: '仅限自动测试样例' });
  const sealed = flow.verifyClosure(scene);
  assert.equal(sealed.final, final.manifestSha);
  assert.equal(sealed.count, 1);
  assert.equal(wizard.overview(scene).steps.filter(s => s.status === 'done').length, 7);
  return sealed;
}

test('J01 从空目录会商到终稿，审核无问题也能生成全部确认单与散席附录', t => {
  const scene = sceneAt(blank(t));
  const outcome = submit(scene);
  assert.deepEqual(outcome.issues, []);
  const proof = seal(scene);
  assert.deepEqual(read(path.join(scene, 'issues.json')), []);
  assert.deepEqual(read(path.join(scene, 'final/issues.json')), []);
  assert.deepEqual(flow.verifyClosure(scene), proof);
});

const finding = { severity: 'high', location: '修订记录.md:3', problem: '缺少印刷日期确认', evidence: '样例尚未收到回复' };

test('J02 后一份审核没有问题时保留原清单，高优先级问题仍须处理', t => {
  const scene = sceneAt(blank(t)), file = path.join(scene, 'issues.json');
  assert.deepEqual(submit(scene, { verdict: 'fail', issues: [finding] }).issues, ['I01']);
  const before = fs.readFileSync(file);
  submit(scene, { model: 'ollama/recheck' });
  assert.deepEqual(fs.readFileSync(file), before);
  assert.throws(() => wizard.makeFinal(scene, who), { code: 'E_ISSUES_OPEN' });
  assert(!fs.existsSync(path.join(scene, 'final')));
  flow.closeIssue(scene, { id: 'I01', by: actor, note: '已将印刷日期列作未知，避免混淆' });
  assert.equal(read(file)[0].status, 'closed');
  seal(scene);
});

test('J03 原审核曾提出问题，丢失的清单不得按零条补写', t => {
  const scene = sceneAt(blank(t)), file = path.join(scene, 'issues.json');
  submit(scene, { verdict: 'fail', issues: [finding] });
  fs.renameSync(file, file + '.saved');
  assert.throws(() => submit(scene, { model: 'ollama/recheck' }), { code: 'E_ISSUE' });
  assert(!fs.existsSync(file));
  assert.deepEqual(fs.readdirSync(path.join(scene, 'reviews')), ['review-1.json']);
  assert.equal(read(file + '.saved')[0].id, 'I01');
  assert.equal(flow.stageOf(scene).reviewPassed, false);
});

test('J04 无效的交卷不能生成空清单，空否决不能凭“所有问题都已关闭”出终稿', t => {
  const scene = sceneAt(blank(t));
  assert.throws(() => submit(scene, { verdict: 'fail' }), { code: 'E_ISSUE' });
  assert(!fs.existsSync(path.join(scene, 'issues.json')));
  const original = flow.loadReviewMeta(scene).seats[0];
  write(original.outPath, { verdict: 'pass', issues: [] });
  const result = flow.collectReview(scene, { name: original.name, from: original.outPath });
  assert(flow.stageOf(scene).reviewPassed);
  write(path.join(scene, 'reviews', original.name + '.json'), { ...result.record, verdict: 'fail' });
  assert.equal(flow.stageOf(scene).reviewPassed, false);
  assert.throws(() => flow.finalize(scene), { code: 'E_REVIEW_FAIL' });
});

test('J05 作答席自己的复核不算独立审核，换不同的示例审核席再走确认单', t => {
  const scene = sceneAt(blank(t));
  submit(scene, { model: 'ollama/aa' });
  assert.throws(() => wizard.makeFinal(scene, who), { code: 'E_REVIEW_SAME_MODEL' });
  assert(!flow.stageOf(scene).independentReviewed);
  submit(scene);
  assert(flow.stageOf(scene).independentReviewed);
  seal(scene);
});

function fromStart(t) {
  const root = blank(t), scene = sceneAt(root), projectDir = path.join(root, project);
  submit(scene);
  const sealed = seal(scene);
  commands.createProject({ parent: root, id: project, title: '春季手册', goal: '让读者能核实版本', actor, privacy: '本机' });
  commands.linkDecision({ projectDir, id: 'D01', councilPath: scene, specVersion: 'v1.14', candidate: 'K01', actor });
  commands.addTask({ projectDir, under: 'D01', title: '注明修订日与依据', acceptance: 'sha256:' + digest(conclusion + '\n'),
    owner: '示例负责人', actor });
  assert(verifyProject(projectDir).ok);
  const material = { path: '修订记录.md', sha256: digest(revision), bytes: Buffer.byteLength(revision) };
  fs.writeFileSync(path.join(root, material.path), revision);
  const create = (id = 'W01', checks = []) => {
    const template = { id, status: 'draft', created_by: actor, created_at: '2026-12-27T02:00:00+08:00',
      materials: [material], budget: { max_tokens: 4000, max_cny: 1 }, execution: { mode: 'manual' },
      seat: { name: 'writer', provider: 'local', provider_model: 'ollama/example' },
      verify_commands: checks, deliverable: { kind: 'conclusion+basis+unknowns+next' } };
    const draft = bindProjectCard(root, template, { project, task: 'T01' });
    assert.equal(draft.council, 'council-spring-guide-2026-12-27');
    assert.equal(draft.source.decision, 'D01');
    assert.equal(draft.source.winner, 'K01');
    task.createWork(root, draft);
    const dir = path.join(root, 'work', id), out = path.join(dir, 'out');
    const show = () => task.readWork(root, id).card;
    const move = (to, by = lead, fields = {}) => task.transition(root, id, to,
      { by, expectedHead: show().journal_head, ...fields });
    const dispatch = () => {
      const p = task.previewDispatch(root, id);
      assert.equal(p.mode, 'manual');
      assert.equal(p.card.materials[0].sha256, material.sha256);
      move('approved', lead, { expectedHead: p.head });
      move('dispatched');
    };
    const supply = () => {
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, 'conclusion.md'), conclusion + '\n');
      write(path.join(out, 'result.json'), { conclusion, basis: [{ path: material.path, sha256: material.sha256, lines: '2-3' }],
        unknowns: ['印刷日期仍待确认'], next: '收到回复后另列印刷日期' });
    };
    const verify = () => {
      task.collectResult(root, id);
      assert(task.runVerify(root, id).ok);
    };
    const check = () => {
      const preview = task.previewCandidate(root, id);
      move('applied', second, { expectedHead: preview.head, candidateSha256: preview.candidate.sha256 });
      return preview;
    };
    const plan = () => task.previewDelivery(root, id, { version });
    const accept = p => task.decideDelivery(root, id, { decision: 'accept', by: '验收人', version, expectedHead: p.plan.head,
      proposalSha256: p.sha256, note: '隔离样例模拟最终决定' });
    const run = (act, ...args) => {
      const proc = spawnSync(process.execPath, [cli, 'task', act, '--root', root, '--id', id, ...args],
        { cwd: root, windowsHide: true, timeout: 30000, input: '', encoding: 'utf8' });
      assert.equal(proc.status, 0, proc.stderr || String(proc.error));
      return proc.stdout;
    };
    return { id, dir, out, show, move, dispatch, supply, verify, check, plan, accept, run, trace: () => traceTask(root, id) };
  };
  return { root, projectDir, scene, sealed, create, material };
}

test('J06 从空白会商走到项目回执，保留终稿、交件、三次确认和同一份 ZIP', t => {
  const { root, projectDir, scene, sealed, create } = fromStart(t);
  const x = create();
  const view = code => {
    const row = x.trace();
    assert(row.ok, row.issues.join('、'));
    assert.equal(row.next.code, code);
    return row;
  };
  const d = view('preview');
  assert.equal(d.source.winner, 'K01');
  assert.equal(d.source.task, 'T01');
  assert.equal(d.source.decision, 'D01');
  x.dispatch(); view('collect');
  x.supply(); task.collectResult(root, x.id); view('verify');
  assert(task.runVerify(root, x.id).ok);
  assert.equal(view('review').candidate.unknowns, 1);
  const preview = x.check(); view('final');
  const p = x.plan();
  assert.equal(p.plan.target.id, 'DL01');
  assert.equal(p.plan.target.content_sha256, preview.candidate.sha256);
  assert(!fs.existsSync(path.join(root, 'handoff')));
  x.accept(p); view('archive');
  const { receipt } = task.archiveDelivery(root, x.id);
  const end = view('receipt');
  assert.equal(end.delivery.id, 'DL01');
  assert.equal(end.approval.by, lead);
  assert.equal(x.show().review.by, second);
  assert.equal(receipt.approved_by, '验收人');
  assert.equal(receipt.target.version, version);
  assert.deepEqual(fs.readFileSync(path.join(root, receipt.handoff)), fs.readFileSync(preview.file));
  assert.deepEqual(read(path.join(projectDir, 'deliverables', 'DL01.json')), receipt.target);
  assert(verifyProject(projectDir).ok);
  assert(task.auditWork(root, x.id).ok);
  assert.deepEqual(flow.verifyClosure(scene), sealed);
  const reopened = JSON.parse(x.run('trace', '--json'));
  assert.equal(reopened.delivery.sha256, end.delivery.sha256);
  assert.equal(reopened.next.code, 'receipt');
  assert(x.run('receipt').includes('DL01'));
  assert(!fs.existsSync(path.join(root, '.council', 'signoffs.json')));
});

test('J07 移交中断后用另一个进程复查、补登记和重复复查，原编号与文件不变', t => {
  const { root, projectDir, create, sealed, scene } = fromStart(t);
  const x = create();
  x.dispatch(); x.supply(); x.verify(); x.check();
  const p = x.plan();
  x.accept(p);
  const target = path.join(projectDir, 'deliverables', 'DL01.json');
  const log = path.join(projectDir, 'project-log.md');
  const count = () => parseLines(fs.readFileSync(log, 'utf8')).entries.filter(e => e.kind === 'deliverable').length;
  const zip = path.join(root, p.plan.handoff);
  const files = () => [zip, log].map(f => [digest(fs.readFileSync(f)), fs.statSync(f, { bigint: true }).mtimeNs]);
  let hit = false;
  const rename = fs.renameSync;
  try {
    fs.renameSync = function (a,b) {
      if (!hit && b === target) { hit = true; throw Error('样例中断'); }
      return rename(a, b);
    };
    assert.throws(() => task.archiveDelivery(root, x.id));
    assert(hit);
  } finally { fs.renameSync = rename; }
  assert.equal(count(), 1);
  assert(!fs.existsSync(target));
  const before = files();
  const wait = JSON.parse(x.run('trace', '--json'));
  assert.equal(wait.next.code, 'archive');
  assert(wait.source.registrationPending);
  assert.equal(wait.delivery, null);
  const done = JSON.parse(x.run('archive', '--json'));
  assert.equal(done.receipt.target.id, 'DL01');
  assert.deepEqual(done.receipt.target, read(target));
  assert.deepEqual(files(), before);
  assert.equal(JSON.parse(x.run('archive', '--json')).reused, true);
  assert.equal(count(), 1);
  assert.deepEqual(files(), before);
  assert.deepEqual(flow.verifyClosure(scene), sealed);
});

test('J08 连续两次执行失败退出后重开，记录、费用和解锁权限仍有效', t => {
  const { root, create } = fromStart(t);
  const x = create();
  x.dispatch(); x.supply(); x.move('failed', lead, { note: '示例第一次失败' });
  assert.equal(x.trace().next.code, 'retry');
  x.move('draft');
  x.dispatch(); x.move('failed', lead, { note: '示例第二次失败' });
  const locked = JSON.parse(x.run('trace', '--json'));
  assert.equal(locked.next.code, 'locked');
  assert.equal(locked.failures, 2);
  assert.equal(locked.attempts, 2);
  assert.throws(() => x.move('draft'), { code: 'E_STATE' });
  assert.throws(() => task.unlock(root, x.id, { by: actor }), { code: 'E_NEED_APPROVAL' });
  task.unlock(root, x.id, { by: lead, expectedHead: locked.journal.head });
  assert.equal(x.trace().next.code, 'preview');
  assert.equal(x.show().failures.length, 2);
  assert(x.show().attempts.every(a => a.archived));
  x.dispatch(); x.supply(); x.verify(); x.check();
  assert.equal(x.trace().next.code, 'final');
  assert.equal(x.show().attempts.length, 3);
  assert(task.auditWork(root, x.id).ok);
  assert(!fs.existsSync(path.join(root, 'handoff')));
});

test('J09 核实脚本后单次批准，命令非零退出会退回原卡，须另开新卡', t => {
  const { root, create } = fromStart(t);
  const run = (id, date) => {
    const x = create(id, [['node','check.cjs']]);
    x.dispatch(); x.supply();
    const script = "const fs = require('node:fs');\nconst text = fs.readFileSync('conclusion.md', 'utf8');\nif (!text.includes(" +
      JSON.stringify(date) + ")) { console.log('未找到指定日期'); process.exitCode = 2; }\n";
    fs.writeFileSync(path.join(x.out, 'check.cjs'), script);
    task.collectResult(root, id);
    assert.throws(() => task.runVerify(root, id), { code: 'E_NEED_APPLY_APPROVAL' });
    const p = task.inspectScript(root, id, 0);
    assert.equal(p.script_sha256, digest(script));
    task.approveScript(root, id, { index: 0, by: second, sha256: p.sha256 });
    return [x, task.runVerify(root, id)];
  };
  const [first, failure] = run('W01', '12 月 19 日');
  assert.equal(failure.ok, false);
  assert.equal(failure.results[0].status, 2);
  assert.equal(first.show().status, 'rejected');
  assert(!first.show().candidate);
  assert.equal(first.trace().next.code, 'revise');
  const original = first.show();
  assert.throws(() => first.move('draft'), { code: 'E_STATE', message: /不允许 rejected → draft/ });
  assert.deepEqual(first.show(), original);
  assert(!task.recoveryInfo(root, first.id));
  assert(task.verifyJournal(root, first.id).ok);
  const [next, success] = run('W02', '12 月 18 日');
  assert.equal(success.ok, true);
  assert.equal(success.results[0].status, 0);
  assert.equal(next.trace().next.code, 'review');
  assert.deepEqual(first.show(), original);
  assert(!fs.existsSync(path.join(root, 'handoff')));
});

test('J10 成果复核和最终验收先后退回，只能交付重新批准的修订卡', t => {
  const { root, projectDir, create } = fromStart(t);
  const prepared = id => {
    const x = create(id);
    x.dispatch(); x.supply(); x.verify();
    return x;
  };
  const first = prepared('W01');
  first.move('rejected', second, { note: '示例要补充引用' });
  assert.equal(first.trace().next.code, 'revise');
  const mid = prepared('W02');
  mid.check();
  const p = mid.plan();
  task.decideDelivery(root, mid.id, { decision: 'return', by: '验收人', candidateSha256: p.review.candidate.sha256,
    expectedHead: p.plan.head, note: '样例退回，不出证' });
  assert.equal(mid.trace().next.code, 'revise');
  assert(!fs.existsSync(path.join(root, 'handoff')));
  const history = [first.show(), mid.show()];
  const last = prepared('W03');
  last.check();
  last.accept(last.plan());
  const receipt = task.archiveDelivery(root, last.id).receipt;
  assert.equal(receipt.target.id, 'DL01');
  assert.equal(receipt.handoff, 'handoff/work/W03/delivery.zip');
  assert.deepEqual([first.show(), mid.show()], history);
  assert.deepEqual(fs.readdirSync(path.join(projectDir, 'deliverables')), ['DL01.json']);
  assert(verifyProject(projectDir).ok);
});

test('J11 审批后材料副本、收件后文件、复核后候选有变化时均停在原阶段', t => {
  const { root, create } = fromStart(t);
  const before = create('W01');
  before.move('approved');
  const copy = path.join(before.dir, 'readonly-materials', '修订记录.md');
  fs.chmodSync(copy, 0o644);
  fs.appendFileSync(copy, '内容更改\n');
  assert.throws(() => before.move('dispatched'));
  assert.equal(before.show().status, 'approved');
  assert(!before.trace().ok);
  const collected = create('W02');
  collected.dispatch(); collected.supply(); task.collectResult(root, collected.id);
  fs.appendFileSync(path.join(collected.out, 'conclusion.md'), '新增\n');
  assert.throws(() => task.runVerify(root, collected.id));
  assert(!collected.show().candidate);
  assert(!collected.trace().ok);
  const reviewed = create('W03');
  reviewed.dispatch(); reviewed.supply(); reviewed.verify();
  const candidate = reviewed.check(), p = reviewed.plan();
  fs.chmodSync(candidate.file, 0o644);
  fs.appendFileSync(candidate.file, '变化');
  assert.throws(() => reviewed.accept(p));
  assert(!reviewed.show().final);
  assert(!reviewed.trace().ok);
  assert(!fs.existsSync(path.join(root, 'handoff')));
});

test('J12 后续已通过但旧问题记录缺失，不能把有问题的审核变成零问题', t => {
  const scene = sceneAt(blank(t)), file = path.join(scene, 'issues.json');
  submit(scene, { verdict: 'fail', issues: [finding] });
  flow.closeIssue(scene, { id: 'I01', by: actor, note: '已经核实示例引用' });
  submit(scene, { model: 'ollama/recheck' });
  assert(flow.stageOf(scene).reviewPassed);
  const ok = fs.readFileSync(file);
  write(file, []);
  const result = flow.stageOf(scene);
  assert.equal(result.issuesMatch, false);
  assert.equal(result.reviewPassed, false);
  assert.throws(() => flow.finalize(scene), { code: 'E_REVIEW_FAIL' });
  assert(!fs.existsSync(path.join(scene, 'final')));
  fs.writeFileSync(file, ok);
  assert.equal(flow.stageOf(scene).reviewPassed, true);
  seal(scene);
});

test('J13 前一张审核确认单不能代替变动后的原始意见与清单', t => {
  const scene = sceneAt(blank(t));
  submit(scene);
  for (const { key } of wizard.sheetStages()) wizard.makeSheet(scene, key, who);
  wizard.confirmStep(scene, 'sheets', who);
  const prior = read(path.join(scene, 'wizard.json')).sheets;
  flow.addIssue(scene, { ...finding, raisedBy: actor });
  assert.throws(() => wizard.makeFinal(scene, who), { code: 'E_ISSUES_OPEN' });
  assert.deepEqual(read(path.join(scene, 'wizard.json')).sheets, prior);
  assert(!fs.existsSync(path.join(scene, 'final')));
});

async function localScene(t, root, scene) {
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [root], projectRoots: [], port: 0, wakeDir: path.join(root,'仅临时设置') });
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const port = server.address().port;
  const request = (route, fields, origin = 'http://127.0.0.1:' + port) => new Promise((resolve, reject) => {
    const headers = fields ? { origin, 'Content-Type': 'application/x-www-form-urlencoded' } : {};
    const req = http.request({ host: '127.0.0.1', port, agent: false, timeout: 6000,
      method: fields ? 'POST' : 'GET', path: route, headers }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', part => { body += part; });
      res.on('error', reject);
      res.on('end', () => resolve({ body, code: res.statusCode, to: res.headers.location ?? '' }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(Error('本机测试超时')));
    req.end(fields ? new URLSearchParams({ root, ...fields }).toString() : undefined);
  });
  const suffix = '/' + encodeURIComponent(path.basename(scene)) + '?root=' + encodeURIComponent(scene);
  const get = async (prefix = 'w', tail = '') => {
    const { code, body } = await request(prefix ? '/' + prefix + suffix + tail : '/');
    assert.equal(code, 200);
    return body;
  };
  const post = async (act, fields = {}) => {
    const result = await request('/w/' + encodeURIComponent(path.basename(scene)) + '/action',
      { root: scene, act, by: '实施甲', ...fields });
    assert.equal(result.code, 303);
    return new URL(result.to, 'http://127.0.0.1:' + port).searchParams;
  };
  return { request, get, post, suffix };
}

async function front(t, root, scene) {
  return (await localScene(t, root, scene)).get;
}

test('J14 七步向导先显示当前操作，既有步骤能折叠，详情不提供任何提交表单', async t => {
  const root = blank(t), scene = sceneAt(root);
  const get = await front(t, root, scene);
  const html = await get();
  assert.equal((html.match(/aria-current="step"/g) || []).length, 1);
  assert.equal((html.match(/href="#step-[1-7]"/g) || []).length, 7);
  assert(html.indexOf('id="step-5"') < html.indexOf('id="step-1"'));
  for (let i = 1; i <= 7; i++) assert.equal(html.split('id="step-' + i + '"').length, 2);
  assert(html.includes('当前') && html.includes('后续步骤') && html.includes('已完成的步骤'));
  assert(html.includes('确认单附注'));
  assert(!html.includes('value="dismiss"'));
  const record = await get('c');
  assert(record.includes('读者如何辨认手册新旧？'));
  assert(record.includes('审核席交卷') && record.includes('去向导') && record.includes('K01'));
  assert.doesNotMatch(record, /<form\b|method="post"|<button\b/);
  const flash = await get('w', '&err=' + encodeURIComponent('<b>输入 & 提示</b>'));
  assert(flash.includes('&lt;b&gt;输入 &amp; 提示&lt;/b&gt;'));
  assert(!flash.includes('<b>输入 & 提示</b>'));
});

test('J15 原件发生变化后，不能根据旧提示、登记或清单存在就显示通过', async t => {
  const root = blank(t), scene = sceneAt(root);
  submit(scene); seal(scene);
  const get = await front(t, root, scene);
  const ok = async () => {
    assert((await get()).includes('散席已核验'));
    assert((await get('c')).includes('终稿与散席附录核对完成'));
  };
  await ok();
  for (const rel of ['final/conclusion.md', 'final/manifest.json', 'final.json', 'wizard.json']) {
    const file = path.join(scene, rel), saved = fs.readFileSync(file);
    if (rel === 'wizard.json' || rel === 'final.json') {
      const state = read(file);
      (rel === 'wizard.json' ? state.final : state).manifest_sha256 = 'f'.repeat(64);
      write(file, state);
    } else fs.appendFileSync(file, ' ');
    const changed = fs.readFileSync(file);
    for (const page of ['c','w']) {
      const html = await get(page, '&ok=' + encodeURIComponent('终稿已生成并核验'));
      assert(html.includes('需核对'), rel);
      assert.doesNotMatch(html, /散席已核验|终稿已核验|终稿已生成并核验|终稿与散席附录核对完成|七步向导已经完成|已散席：收走/);
    }
    assert.deepEqual(fs.readFileSync(file), changed);
    fs.writeFileSync(file, saved);
  }
  await ok();
});

test('J16 定稿前清席与事后散席分开显示，附录中断、缺失或不符均可识别', async t => {
  const root = blank(t), scene = sceneAt(root);
  const { cleanSeats } = await import('./lib/seat.mjs');
  submit(scene);
  const get = await front(t, root, scene);
  cleanSeats(scene, { by: '签收员', note: '仅模拟定稿前清席', agentsDir: path.join(root, '测试席') });
  assert.doesNotMatch(await get(), /散席已核验|终稿已核验|需核对/);
  for (const { key } of wizard.sheetStages()) wizard.makeSheet(scene, key, who);
  wizard.confirmStep(scene, 'sheets', who);
  const made = wizard.makeFinal(scene, who);
  const before = await get();
  assert(before.includes('终稿已核验'));
  assert.doesNotMatch(before, /散席已核验|需核对/);
  wizard.dismiss(scene, { by: '签收员', note: '演练' });
  assert((await get()).includes('散席已核验'));
  const pending = path.join(scene, 'dismissed-pending.json');
  write(pending, {});
  assert((await get()).includes('散席尚未完成'));
  fs.unlinkSync(pending);
  const appendix = path.join(scene, 'closure', made.manifestSha, '1', 'manifest.json');
  fs.renameSync(appendix, appendix + '.saved');
  assert((await get('c')).includes('需核对'));
  fs.renameSync(appendix + '.saved', appendix);
  assert((await get()).includes('散席已核验'));
  const state = read(path.join(scene, 'wizard.json'));
  state.dismissed.note = '意外变化';
  write(path.join(scene, 'wizard.json'), state);
  assert((await get('c')).includes('需核对'));
  assert.doesNotMatch(await get(), /散席已核验|意外变化/);
});

test('J17 重新绑定前按议题所在目录建议路径，绑定后保留用户填写的路径', async t => {
  const root = blank(t), scene = sceneAt(root);
  const get = await front(t, root, scene);
  const custom = path.join(root, '另一个 专用目录');
  wizard.bindHost(scene, { ...who, root: custom, agentsDir: path.join(root, '席位甲'), kind: 'other' });
  const value = html => /name="wroot"[^>]*value="([^"]*)"/.exec(html)?.[1].replaceAll('&amp;', '&');
  assert.equal(value(await get()), custom);
  fs.renameSync(path.join(scene,'wizard.json'), path.join(scene, '向导副本.json'));
  const first = await get();
  assert.equal(value(first), path.dirname(scene));
  assert(!fs.existsSync(path.join(scene, 'wizard.json')));
});

test('J18 写入页仅同源携带来源，纯阅读页不传来源，确认前不产生登记', async t => {
  const root = blank(t), scene = sceneAt(root);
  const { request, suffix } = await localScene(t, root, scene);
  function policy({ body, code }, form) {
    assert.equal(code, 200);
    assert.equal(/<form\b/i.test(body), form);
    assert.equal(/<meta name="referrer" content="([^"]+)"/.exec(body)?.[1], form ? 'same-origin' : 'no-referrer');
  }
  for (const route of ['/', '/wake', '/signoffs', '/w' + suffix]) policy(await request(route), true);
  for (const route of ['/guide','/tasks','/letters','/project','/pending','/c' + suffix]) policy(await request(route), false);
  const before = fs.readdirSync(root, { recursive: true });
  const start = { by: '签收员', packet: '议题.md', roster: '示例席位.json' };
  const confirm = await request('/new/action', start);
  policy(confirm, true);
  assert.match(confirm.body, /确认发起议会/);
  for (const [route, fields] of [
    ['/new/action', start], ['/signoffs/action', { act: 'propose' }],
    ['/w/' + encodeURIComponent(path.basename(scene)) + '/action', { act: 'confirm-project', root: scene }],
    ['/wake/settings', { intervalSec: '72' }],
  ]) assert.equal((await request(route, fields, 'null')).code, 403);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }), before);
});

test('J19 确认单按阶段计数，未齐不出现确认入口，保留历次原件和当前链接', async t => {
  const root = blank(t), scene = sceneAt(root);
  submit(scene);
  const get = await front(t, root, scene);
  const made = [];
  for (const { key } of wizard.sheetStages()) {
    const before = await get();
    assert(before.includes('已生成 ' + made.length + ' / 4 张'));
    assert(!before.includes('value="confirm-sheets"'));
    if (key === 'freeze') wizard.makeSheet(scene, key, { ...who, note: '第一次' });
    wizard.makeSheet(scene, key, who);
    made.push(key);
  }
  const html = await get();
  assert(html.includes('已生成 4 / 4 张') && html.includes('value="confirm-sheets"'));
  assert.doesNotMatch(html, /value="sheet"|<th>操作<\/th>/);
  const records = wizard.loadState(scene).sheets;
  assert.equal(records.length, 5);
  assert(fs.existsSync(path.join(scene,records[0].file)));
  assert(!html.includes(encodeURIComponent(records[0].file)));
  assert.equal((html.match(/class="sheet-link"/g) || []).length, 4);
  for (const item of records.slice(1)) {
    assert(html.includes('name=' + encodeURIComponent(item.file)));
    assert(html.includes('aria-label="查看原件 · ' + item.title + '"'));
  }
});

test('J20 旧页面提交不能略过未完成的确认单步骤或替代独立审核', async t => {
  const root = blank(t), scene = sceneAt(root);
  submit(scene);
  const { post } = await localScene(t, root, scene);
  const before = wizard.loadState(scene);
  const out = await post('final');
  assert.match(out.get('err'), /第 6 步还没解锁.*第 5 步/);
  assert(!fs.existsSync(path.join(scene, 'final')));
  assert(!fs.existsSync(path.join(scene, 'final.json')));
  assert.deepEqual(wizard.loadState(scene), before);
  for (const { key } of wizard.sheetStages()) wizard.makeSheet(scene, key, who);
  wizard.confirmStep(scene, 'sheets', who);
  const records = wizard.loadState(scene);
  fs.renameSync(path.join(scene, 'reviews'), path.join(scene, '原审核'));
  assert.match((await post('final')).get('err'), /审核/);
  assert(!fs.existsSync(path.join(scene, 'final')));
  assert.deepEqual(wizard.loadState(scene), records);
});

test('J21 未齐的前置材料会收起确认入口，重新提交也不改变记录', async t => {
  const root = blank(t), scene = sceneAt(root);
  const { get, post } = await localScene(t, root, scene);
  const state = wizard.loadState(scene);
  delete state.step_done.members;
  delete state.step_done.decision;
  state.confirmations = state.confirmations.filter(item => item.step === 'project');
  write(path.join(scene,'wizard.json'), state);
  assert.match(await get(), /value="confirm-members"/);
  const file = path.join(scene, 'candidates.json');
  fs.renameSync(file, file + '.saved');
  const page = await get();
  assert(page.includes('候选表') && !page.includes('value="confirm-members"'));
  assert.match((await post('confirm-members')).get('err'), /候选表/);
  assert.match((await post('confirm-decision')).get('err'), /第 3 步/);
  assert.deepEqual(wizard.loadState(scene), state);
  fs.renameSync(file + '.saved', file);
  assert((await post('confirm-members')).has('ok'));
  assert((await post('confirm-decision')).has('ok'));
});

test('J22 终稿完成仍要核对散席，附录核验后首页与详情一起更新', async t => {
  const root = blank(t), scene = sceneAt(root);
  submit(scene);
  for (const { key } of wizard.sheetStages()) wizard.makeSheet(scene, key, who);
  wizard.confirmStep(scene, 'sheets', who);
  wizard.makeFinal(scene, who);
  const { get, post } = await localScene(t, root, scene);
  const pending = await get('c');
  assert(pending.includes('核对并散席') && pending.includes('已完成 9 / 10'));
  assert.doesNotMatch(pending, /会商流程已完成|终稿与散席附录核对完成/);
  assert((await get('')).includes('核对并散席'));
  assert((await post('dismiss', { by:'签收员' })).has('ok'));
  const complete = await get('c');
  assert(complete.includes('终稿与散席附录核对完成') && complete.includes('已完成 10 / 10'));
  assert.match(await get(''), /data-kind="closed"/);
  assert(!((await get('')).includes('data-pick="attention"')));
  const changed = path.join(scene, 'final', 'conclusion.md');
  fs.appendFileSync(changed, '内容有变化');
  const home = await get('');
  assert.match(home, /data-kind="attention"/);
  assert.match(home, /data-pick="attention"[^>]*><span>需核对<\/span><b>1<\/b>/);
  assert.doesNotMatch(home, /data-kind="closed"|data-kind="passed"/);
  assert(home.includes('核对终稿和散席记录'));
});

test('J23 向导终稿登记缺失或记录不符时，保留文件，旧表单不能继续写终稿或散席', async t => {
  const root = blank(t), scene = sceneAt(root);
  submit(scene); seal(scene);
  const { get, post } = await localScene(t, root, scene);
  const snap = () => Object.fromEntries(fs.readdirSync(scene, { recursive: true, withFileTypes: true })
    .filter(v => v.isFile()).map(v => {
      const f = path.join(v.parentPath, v.name);
      return [path.relative(scene, f), [digest(fs.readFileSync(f)), fs.statSync(f).mtimeMs]];
    }));
  const file = path.join(scene,'wizard.json'), saved = read(file);
  for (const key of ['final','dismissed']) {
    const state = structuredClone(saved);
    if (key === 'final') delete state.final;
    else state.dismissed.note = '变动';
    write(file,state);
    const before = snap();
    const page = await get();
    assert(page.includes('需核对'));
    assert.doesNotMatch(page, /value="final"|value="dismiss"|散席已核验|向导已经完成/);
    for (const act of ['final','dismiss']) {
      const out = await post(act, { by: '签收员' });
      assert.match(out.get('err'), /登记缺失|不一致/);
    }
    assert.deepEqual(snap(),before);
  }
  write(file,saved);
  assert((await get()).includes('散席已核验'));
});

test('J24 状态命令不把封存列为正常下一步，也不根据清单存在就宣称完成', t => {
  const root = blank(t), scene = sceneAt(root);
  const status = () => {
    const proc = spawnSync(process.execPath,[cli,'status','--dir',scene],{
      cwd:root,env:{...process.env,COUNCIL_LINES:path.join(root,'仅使用内置线路.json'),
        COUNCIL_PROVIDER_CONFIG:path.join(root,'无配置.json')},encoding:'utf8',windowsHide:true,timeout:20000,
    });
    assert.equal(proc.status,0,proc.stderr);
    assert.doesNotMatch(proc.stdout,/下一步：未封存|全部走完/);
    return proc.stdout;
  };
  assert.match(status(),/下一步：审核席交卷/);
  submit(scene);
  for (const { key } of wizard.sheetStages()) wizard.makeSheet(scene, key, who);
  wizard.confirmStep(scene, 'sheets', who);
  assert.match(status(), /下一步：生成终稿/);
  wizard.makeFinal(scene,who);
  assert.match(status(),/下一步：核对终稿和散席记录/);
  wizard.dismiss(scene,{by:'签收员',note:'仅测试状态输出'});
  assert.match(status(),/1 份散席附录已联合核验/);
  fs.appendFileSync(path.join(scene,'final','conclusion.md'),'变化');
  assert.doesNotMatch(status(),/已联合核验/);
  write(path.join(scene,'sealed.json'), { at:'2026-12-27', note:'演练中止' });
  assert.match(status(),/场次已封存，保留现有记录/);
  assert.doesNotMatch(status(),/下一步：|已联合核验/);
});
