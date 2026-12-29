// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const home = fs.mkdtempSync(path.join(os.tmpdir(), '演练 核对-'));
const empty = path.join(home, '合成配置.json');
const cli = fileURLToPath(new URL('council.mjs', import.meta.url));
const orig = ['COUNCIL_LINES', 'COUNCIL_PROVIDER_CONFIG'].map(k => [k, process.env[k]]);
after(() => {
  for (const [k, v] of orig) { if (v == null) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 });
});
process.env.COUNCIL_LINES = process.env.COUNCIL_PROVIDER_CONFIG = empty;
const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj, null, 2));
write(empty, {});
const t = await import('./lib/taskflow.mjs');
const by = '复核甲';
const id = 'X01';
const sha = data => createHash('sha256').update(data).digest('hex');
const bad = (fn, code = 'E_STATE') => assert.throws(fn, { code });
const denied = (fn, code = 'E_STATE') => assert.rejects(async () => fn(), { code });

function fixture(extra = {}) {
  const root = fs.mkdtempSync(path.join(home, '中文 路径-'));
  const dir = path.join(root, 'work', id);
  const out = path.join(dir, 'out');
  const ledger = path.join(root, 'work', '.budget-daily.json');
  const content = '确认本地演练\n第二行';
  const material = { path: '说明 1.md', sha256: sha(content), bytes: Buffer.byteLength(content) };
  fs.writeFileSync(path.join(root, material.path), content);
  const draft = { id, status: 'draft', council: '演练来源', question: '依据和未决事项', created_by: '制卡员',
    created_at: '2026-12-21T01:02:03Z', execution: { mode: 'demo' }, budget: { max_tokens: 2000, max_cny: 0.5 },
    materials: [material], seat: { name: 'writer', provider: 'local', provider_model: 'ollama/sample' },
    deliverable: { kind: 'conclusion+basis+unknowns+next' }, verify_commands: [], ...extra };
  const create = () => t.createWork(root, draft);
  const read = () => t.readWork(root, id);
  const preview = () => t.previewDispatch(root, id);
  const approve = () => {
    const p = preview();
    t.transition(root, id, 'approved', { by, expectedHead: p.head, planSha256: p.plan.sha256 });
    return { by, mode: 'demo', planSha256: p.plan.sha256, expectedHead: read().card.journal_head };
  };
  const exec = options => t.executeWork(root, id, options);
  const run = (action, ...args) => spawnSync(process.execPath, [cli, 'task', action, '--root', root, '--id', id, ...args],
    { encoding: 'utf8', windowsHide: true, cwd: root, timeout: 10000, input: '' });
  return { root, dir, out, ledger, content, material, draft, create, read, preview, approve, exec, run };
}

test('X01 预览只取已核副本，原件改动不混入，未批准不可派', async () => {
  const x = fixture();
  x.create();
  const before = x.read();
  fs.writeFileSync(path.join(x.root, x.material.path), '原件后来修改，新内容不外带');
  const p = x.preview();
  assert.equal(p.mode, 'demo');
  assert.equal(p.head, before.card.journal_head);
  assert.equal(p.plan.target, null);
  assert.equal(JSON.parse(p.plan.user).materials[0].text, x.content);
  assert.deepEqual(x.preview(), p);
  assert.deepEqual(x.read(), before);
  assert.deepEqual(fs.readdirSync(x.out), []);
  assert(!fs.existsSync(x.ledger));
  await denied(() => x.exec({ mode: 'demo', by, expectedHead: p.head, planSha256: p.plan.sha256 }));
  assert.deepEqual(x.read(), before);
  assert(!fs.existsSync(x.ledger));
});

test('X02 审批与实际派发同时绑定预览和卡片版本，不能借手工登记跳过', async () => {
  const x = fixture();
  x.create();
  const p = x.preview();
  const confirm = delta => t.transition(x.root, id, 'approved', { by, expectedHead: p.head, planSha256: p.plan.sha256, ...delta });
  for (const badInput of [{ planSha256: undefined }, { planSha256: 'f'.repeat(64) }, { expectedHead: undefined }]) {
    bad(() => confirm(badInput));
  }
  const opts = x.approve(), before = x.read();
  assert.equal(before.card.approved_request_sha256, opts.planSha256);
  bad(() => t.transition(x.root, id, 'dispatched', { by, expectedHead: opts.expectedHead, planSha256: opts.planSha256 }));
  for (const change of [{ mode: 'manual' }, { mode: undefined }, { mode: 'live' }, { expectedHead: p.head },
    { expectedHead: undefined }, { planSha256: '0'.repeat(64) }, { planSha256: undefined }]) {
    await denied(() => x.exec({ ...opts, ...change }));
  }
  await denied(() => x.exec({ ...opts, by: '复核乙' }), 'E_NEED_APPROVAL');
  assert.deepEqual(x.read(), before);
  assert.deepEqual(fs.readdirSync(x.out), []);
  assert(!fs.existsSync(x.ledger));
});

test('X03 演练双击只产生同一份回件，收件和验收仍需单独进行', async () => {
  const x = fixture();
  x.create();
  const opts = x.approve();
  const first = await x.exec(opts), once = x.read();
  assert.equal(first.reused, false);
  assert.equal(first.attempt_id, once.card.current_attempt_id);
  assert.equal(once.card.status, 'dispatched');
  assert.equal(once.card.receipt, undefined);
  assert.equal(once.card.verification, undefined);
  assert.equal(once.card.attempts.length, 1);
  const a = once.card.attempts[0];
  assert.equal(a.mode, 'demo');
  assert.equal(a.synthetic, true);
  assert.equal(a.phase, 'ready');
  assert.equal(a.usage, null);
  assert.equal(a.request_sha256, opts.planSha256);
  assert.deepEqual(fs.readdirSync(x.out).sort(), ['conclusion.md', 'result.json']);
  const bytes = name => fs.readFileSync(path.join(x.out, name), 'utf8');
  const value = JSON.parse(bytes('result.json'));
  assert.match(value.conclusion, /离线演练/);
  assert.equal(value.basis[0].sha256, x.material.sha256);
  assert.equal(bytes('conclusion.md'), value.conclusion + '\n');
  assert.match(fs.readFileSync(path.join(x.dir, 'report.md'), 'utf8'), /演练/);
  assert(!JSON.stringify(once).includes('第二行'));
  for (let i = 0; i < 3; i++) {
    const next = await x.exec(opts);
    assert(next.reused && next.attempt_id === a.id);
    assert.deepEqual(x.read(), once);
  }
  await denied(() => x.exec({ ...opts, by: '复核乙' }), 'E_NEED_APPROVAL');
  assert(!fs.existsSync(x.ledger));
  assert.deepEqual(t.collectResult(x.root, id), value);
  assert.equal(x.read().card.receipt.sha256, a.output_sha256);
  t.runVerify(x.root, id);
  assert.equal(x.read().card.status, 'verified');
  assert.equal(t.verifyJournal(x.root, id).ok, true);
  assert(!fs.existsSync(path.join(x.root, 'handoff')));
  assert(!fs.existsSync(path.join(x.root, 'reports')));
});

test('X04 结果在收件前已被替换或多出文件，不能冒作生成的回件', async () => {
  const x = fixture();
  x.create();
  const opts = x.approve();
  await x.exec(opts);
  const md = path.join(x.out, 'conclusion.md'), other = path.join(x.out, '额外.txt');
  const exact = fs.readFileSync(md);
  const before = x.read();
  for (const file of [md, other]) {
    fs.writeFileSync(file, '不同但非空的内容\n');
    bad(() => t.collectResult(x.root, id), 'E_RESULT_SHAPE');
    assert.equal(t.auditWork(x.root, id).ok, false);
    assert.deepEqual(x.read(), before);
    if (file === md) fs.writeFileSync(md, exact);
    else fs.unlinkSync(other);
  }
  assert(t.auditWork(x.root, id).ok);
  t.collectResult(x.root, id);
});

test('X05 已有产物不接管，预算不足时不批准，脚本须改走人工交件', async () => {
  const x = fixture();
  x.create();
  const opts = x.approve();
  fs.writeFileSync(path.join(x.out, '原有.txt'), '原文');
  await denied(() => x.exec(opts));
  assert.equal(x.read().card.status, 'approved');
  assert.equal(fs.readFileSync(path.join(x.out, '原有.txt'), 'utf8'), '原文');
  const y = fixture({ budget: { max_tokens: 4, max_cny: 0.1 } });
  y.create();
  bad(y.preview, 'E_BUDGET_OVER_CAP');
  assert.equal(y.read().card.status, 'draft');
  const z = fixture({ verify_commands: [['node', 'check.mjs']] });
  bad(z.create, 'E_CMD_DENIED');
});

test('X06 演练不读线路也不访问服务，遇到端点配置仍保持隔离', async () => {
  const readFileSync = fs.readFileSync, existsSync = fs.existsSync, fetch = globalThis.fetch;
  let calls = 0, reads = 0;
  const x = fixture();
  try {
    globalThis.fetch = () => { calls++; throw Error('演练不能联网'); };
    fs.readFileSync = (file, ...args) => { if (file === empty) reads++; return readFileSync(file, ...args); };
    fs.existsSync = file => { if (file === empty) reads++; return existsSync(file); };
    x.create();
    await x.exec(x.approve());
    t.collectResult(x.root, id);
    t.runVerify(x.root, id);
    assert.equal(reads, 0);
    assert.equal(calls, 0);
  } finally { fs.readFileSync = readFileSync; fs.existsSync = existsSync; globalThis.fetch = fetch; }
});

test('X07 演练没有付费预留，不妨碍另一张手工卡首次记账', async () => {
  const x = fixture();
  x.create();
  await x.exec(x.approve());
  assert(!fs.existsSync(x.ledger));
  const other = { ...x.draft, id: 'W02', execution: { mode: 'manual' } };
  t.createWork(x.root, other);
  t.transition(x.root, other.id, 'approved', { by });
  t.transition(x.root, other.id, 'dispatched', { by });
  assert.deepEqual(JSON.parse(fs.readFileSync(x.ledger)).cards, { W02: 0.5 });
});

test('X08 已归档演练不可再借旧尝试重发，新一次派发须新批准', async () => {
  const x = fixture();
  x.create();
  const options = x.approve(), one = await x.exec(options);
  t.transition(x.root, id, 'failed', { by, note: '演练退回' });
  t.transition(x.root, id, 'draft', { by });
  assert.equal(x.read().card.approved_request_sha256, undefined);
  const next = x.approve();
  await denied(() => x.exec(options));
  assert.deepEqual(fs.readdirSync(x.out), []);
  const two = await x.exec(next);
  assert.notEqual(two.attempt_id, one.attempt_id);
  assert(t.auditWork(x.root, id).ok);
  assert.equal(t.auditWork(x.root, id).count, 1);
  assert(!fs.existsSync(x.ledger));
});

test('X09 有未写完的结果时不能重派，恢复只补原字节，遇到其他内容停住', async () => {
  const x = fixture();
  x.create();
  const opts = x.approve();
  const original = fs.writeFileSync;
  const target = path.join(x.out, 'result.json');
  let reached = false, data;
  try {
    fs.writeFileSync = (name, bytes, ...rest) => {
      if (name !== target) return original(name, bytes, ...rest);
      reached = true;
      data = Buffer.from(bytes);
      original(name, data.subarray(0, data.findIndex(b => b >= 224) + 1), ...rest);
      throw Object.assign(Error('中断'), { code: 'EIO' });
    };
    await denied(() => x.exec(opts));
  } finally { fs.writeFileSync = original; }
  assert(reached);
  const partial = fs.readFileSync(target);
  assert(partial.length > 2 && partial.length < data.length);
  const pending = t.recoveryInfo(x.root, id);
  assert.equal(pending.to, 'dispatched');
  assert.equal(pending.reserved, undefined);
  await denied(() => x.exec(opts));
  const resume = () => t.recoverWork(x.root, id, { by, expected: pending.sha256 });
  fs.writeFileSync(target, '另一份文件');
  bad(resume);
  assert.equal(fs.readFileSync(target, 'utf8'), '另一份文件');
  fs.writeFileSync(target, partial);
  fs.writeFileSync(path.join(x.out, '多余.txt'), '不能覆盖');
  bad(resume);
  assert.deepEqual(fs.readFileSync(target), partial);
  fs.unlinkSync(path.join(x.out, '多余.txt'));
  resume();
  assert.deepEqual(fs.readFileSync(target), data);
  const now = x.read();
  assert.equal(now.card.attempts.length, 1);
  assert.equal(now.card.attempts[0].id, pending.attempt_id);
  assert.equal(t.recoveryInfo(x.root, id), null);
  assert((await x.exec(opts)).reused);
  assert.deepEqual(x.read(), now);
  assert(!fs.existsSync(x.ledger));
});

test('X10 命令行预览只读，不带演练开关、伪造签名、管道批准均不执行', () => {
  const x = fixture();
  x.create();
  const before = x.read();
  const r = x.run('preview', '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), x.preview());
  assert.notEqual(x.run('approve', '--by', by).status, 0);
  assert.deepEqual(x.read(), before);
  x.approve();
  const approved = x.read();
  for (const args of [[], ['--demo'], ['--demo', '--by', by]]) {
    const r = x.run('dispatch', ...args);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /E_NEED_APPROVAL|E_USAGE|E_STATE/);
    assert.deepEqual(x.read(), approved);
  }
  assert.deepEqual(fs.readdirSync(x.out), []);
  assert(!fs.existsSync(x.ledger));
});

test('X11 手工与演练显式区分，手工不生成模型申请或示例产物', async () => {
  const x = fixture({ execution: { mode: 'manual' } });
  x.create();
  const p = x.preview();
  assert.equal(p.mode, 'manual');
  assert.equal(p.plan, null);
  t.transition(x.root, id, 'approved', { by });
  await denied(() => x.exec({ by, mode: 'demo', planSha256: '0'.repeat(64), expectedHead: x.read().card.journal_head }));
  assert(!fs.existsSync(x.ledger));
  t.transition(x.root, id, 'dispatched', { by });
  assert.equal(x.read().card.attempts[0].mode, 'manual');
  assert.deepEqual(fs.readdirSync(x.out), []);
  for (const execution of [{ mode: 'demo', mock: true }, { mode: 'other' }, { mode: 'live' }]) {
    bad(fixture({ execution }).create, 'E_CARD_INVALID');
  }
});

test('X12 预览后材料副本改变，批准和派发都不能继续', async () => {
  const x = fixture();
  x.create();
  const p = x.preview();
  const stored = path.join(x.dir, 'readonly-materials', x.material.path);
  fs.chmodSync(stored, 0o600);
  fs.writeFileSync(stored, '已不是原件');
  bad(() => t.transition(x.root, id, 'approved', { by, expectedHead: p.head, planSha256: p.plan.sha256 }), 'E_MATERIAL_DRIFT');
  fs.writeFileSync(stored, x.content);
  const opts = x.approve();
  fs.writeFileSync(stored, '再次改变');
  await denied(() => x.exec(opts), 'E_MATERIAL_DRIFT');
  assert.equal(x.read().card.status, 'approved');
  assert(!fs.existsSync(x.ledger));
});

test('X13 列表、详情和演练报告都要明示，预览不与未完成的本地操作交叉', async () => {
  const x = fixture();
  x.create();
  for (const action of ['list', 'show']) {
    const r = x.run(action);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /离线演练/);
  }
  assert.match(fs.readFileSync(path.join(x.dir, 'report.md'), 'utf8'), /离线演练/);
  const { withTaskWrite } = await import('./lib/task-write.mjs');
  withTaskWrite(x.root, id, () => bad(x.preview));
  assert.equal(x.preview().mode, 'demo');
});

test('X14 重复提交时卡片和现有回件须可核对，不替换已写内容', async () => {
  const x = fixture();
  x.create();
  const opts = x.approve();
  await x.exec(opts);
  const before = x.read();
  const file = path.join(x.out, 'conclusion.md');
  fs.writeFileSync(file, '外部改动');
  await denied(() => x.exec(opts), 'E_RESULT_SHAPE');
  assert.deepEqual(x.read(), before);
  assert.equal(fs.readFileSync(file, 'utf8'), '外部改动');
});

test('X15 自动回件在封存前变动，旧尝试核验仍对照生成时的清单，不能因重试变成通过', async () => {
  for (const collected of [false, true]) {
    const x = fixture();
    x.create();
    const first = await x.exec(x.approve());
    if (collected) t.collectResult(x.root, id);
    const name = 'conclusion.md';
    const file = path.join(x.out, name);
    const original = fs.readFileSync(file);
    fs.appendFileSync(file, '待核对\n');
    const changed = fs.readFileSync(file);
    const audit = () => t.auditWork(x.root, id);
    assert(!audit().ok);
    t.transition(x.root, id, 'failed', { by, note: '内容变化，封存后独立重做' });
    t.transition(x.root, id, 'draft', { by });
    const a = x.read().card.attempts[0];
    const prior = path.join(x.dir, 'attempts', first.attempt_id, 'out', name);
    assert.notEqual(a.archived.sha256, a.output_sha256);
    assert(!audit().ok);
    assert(audit().issues.some(issue => issue.id === first.attempt_id && /封存前.*生成/.test(issue.reason)));
    assert.equal(x.run('audit').status, 2);
    assert.match(x.run('show').stdout, /封存前/);
    assert.match(fs.readFileSync(path.join(x.dir, 'report.md'), 'utf8'), /封存前/);
    const second = await x.exec(x.approve());
    assert.notEqual(first.attempt_id, second.attempt_id);
    const now = x.read();
    assert(!audit().ok);
    assert.equal(audit().count, 1);
    assert.deepEqual(fs.readFileSync(file), original);
    assert.deepEqual(fs.readFileSync(prior), changed);
    assert.deepEqual(x.read(), now);
    fs.writeFileSync(prior, original);
    const after = audit();
    assert(!after.ok);
    assert(after.issues.some(issue => /封存前/.test(issue.reason)));
    assert(after.issues.some(issue => /内容变化.*conclusion\.md/.test(issue.reason)));
  }
});

test('X16 手工已收件后改动也要和收件记录对照，封存差异不得消失', () => {
  const x = fixture({ execution: { mode: 'manual' } });
  x.create();
  const move = to => t.transition(x.root, id, to, { by, note: '仅在示例里复核' });
  move('approved'); move('dispatched');
  fs.writeFileSync(path.join(x.out, 'conclusion.md'), '说明');
  write(path.join(x.out, 'result.json'), { conclusion: '说明', basis: [], unknowns: [], next: '核对' });
  t.collectResult(x.root, id);
  const audit = () => t.auditWork(x.root, id);
  assert(audit().ok);
  fs.writeFileSync(path.join(x.out, '多的一件.txt'), '增补');
  assert(!audit().ok);
  move('failed'); move('draft');
  const result = audit();
  assert(!result.ok);
  assert(result.issues.some(issue => /封存前.*收件/.test(issue.reason)));
  assert.deepEqual(fs.readdirSync(x.out), []);
  assert(t.verifyJournal(x.root, id).ok);
});
