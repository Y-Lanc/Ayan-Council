// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkReceiptBody } from './lib/task-basis.mjs';
import { checkCommand, loadAllowlist } from './lib/handoff.mjs';
import { createWork, validateTaskCard, transition, readWork, verifyJournal, collectResult, inspectScript,
  approveScript, runVerify, listWorks } from './lib/taskflow.mjs';

const cli = fileURLToPath(new URL('council.mjs', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2));
const bad = (code, fn) => assert.throws(fn, e => e?.code === code, code);
const reviewA = '复核甲';
const reviewB = '复核乙';

function fixture(t, change = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '一体 任务-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 6 }));
  const mats = ['依据 1.md', '来源/未引用.md'].map((name, i) => {
    const data = i ? '另一份材料' : '甲\r\n乙\r丙\n';
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), data);
    return { path: name, bytes: Buffer.byteLength(data), sha256: sha(data) };
  });
  const card = { id: 'Card-1', council: '示例会商', status: 'draft', question: '归纳事实并注明出处',
    created_at: '2024-02-29T09:12:35.100+08:00', created_by: '制卡员', budget: { max_tokens: 1000, max_cny: 1 },
    seat: { name: 'executor', provider: 'local', provider_model: 'ollama/local-1:4b' },
    materials: mats, deliverable: { kind: 'conclusion+basis+unknowns+next' }, verify_commands: [], ...change };
  const id = card.id;
  const dir = path.join(root, 'work', id);
  const out = path.join(dir, 'out');
  const cf = path.join(dir, 'card.json');
  const jf = path.join(dir, 'journal.jsonl');
  const body = { conclusion: '三行', basis: [{ path: mats[0].path, sha256: mats[0].sha256, lines: '1-3' }], unknowns: [], next: '复核' };
  function outputs(result = body) {
    fs.writeFileSync(path.join(out, 'conclusion.md'), result.conclusion + '\n');
    write(path.join(out, 'result.json'), result);
  }
  const move = (to, by, extra = {}) => transition(root, id, to, { by, ...extra });
  const read = () => readWork(root, id);
  function until(target, by = reviewA) {
    createWork(root, card);
    if (target === 'draft') return;
    move('approved', by);
    if (target === 'approved') return;
    move('dispatched', by);
    outputs();
    if (target === 'dispatched') return;
    collectResult(root, id);
    if (target === 'collected') return;
    runVerify(root, id);
  }
  return { root, id, card, dir, cf, jf, out, body, outputs, move, read, until };
}

test('C01 必填字段、类型、真实日历、保留名与伪造运行状态一律在建目录前拒绝', t => {
  const { root, card } = fixture(t);
  for (const key of ['id', 'question', 'materials', 'deliverable', 'budget', 'seat', 'council', 'status', 'created_by', 'created_at']) {
    const input = { ...card }; delete input[key];
    bad('E_CARD_INVALID', () => createWork(root, input));
  }
  for (const id of ['.', '..', '.budget-daily.json', 'NUL.log', 'CON', 'a.', 'a/b', '\\\\x', 'a:b', '__proto__', 'constructor']) {
    bad('E_CARD_INVALID', () => createWork(root, { ...card, id }));
  }
  for (const change of [{ status: 'approved' }, { created_by: '复核甲 ' }, { created_by: '阿\u200b砚' },
    { created_at: '2025-02-29T12:00:00Z' }, { created_at: '2026-12-25' }, { created_at: '2026-12-25T24:00:00Z' },
    { approvals: [] }, { approved_by: reviewB }, { journal_head: 'f'.repeat(64) }, { failures: [] }, { receipt: {} },
    { materials: [card.materials[0], { ...card.materials[0] }] }, { materials: [{ ...card.materials[0], bytes: '11' }] }]) {
    bad('E_CARD_INVALID', () => createWork(root, { ...card, ...change }));
  }
  for (const budget of [{ max_tokens: 2.1, max_cny: 1 }, { max_tokens: '1', max_cny: 1 }, { max_tokens: 123, max_cny: true }]) {
    bad('E_BUDGET_OVER_CAP', () => createWork(root, { ...card, budget }));
  }
  assert.equal(fs.existsSync(path.join(root, 'work')), false);
});

test('C02 provider 与 provider_model 同时匹配，官方和本机线路不可交叉冒认', t => {
  const { card, root } = fixture(t);
  const validate = (provider, provider_model) => validateTaskCard({ ...card, seat: { ...card.seat, provider, provider_model } }, { baseDir: root });
  for (const vendor of ['deepseek', 'zhipu-open']) {
    assert.ok(validate('official', vendor + '/test.1'));
    bad('E_ROUTE_RELAY', () => validate('local', vendor + '/test'));
  }
  for (const model of ['relay/test', 'ollama/x', 'deepseek/', 'deepseek/../x', 'deepseek/ https:']) {
    bad('E_ROUTE_RELAY', () => validate('official', model));
  }
  bad('E_ROUTE_RELAY', () => validate('local', 'relay/test'));
  bad('E_ROUTE_EXCLUDED', () => validate('official', 'ark-plan/example'));
  for (const change of [{ name: 'Review-Lead' }, { name: 'review-b' }, { name: 'Final-Owner' }, { base_url: 'custom' }]) {
    bad('E_CARD_INVALID', () => validateTaskCard({ ...card, seat: { ...card.seat, ...change } }, { baseDir: root }));
  }
  assert.ok(validate('local', 'ollama/model:7b'));
});

test('C03 A1 发卡回避，A2 另一人。中间批准不算用户验收，旧批准不随重试继承', t => {
  for (const [author, a, b] of [['核卡员', reviewB, reviewA], [reviewA, reviewB, reviewA], ['签收员', reviewA, reviewB], [reviewB, reviewA, reviewB]]) {
    const x = fixture(t, { created_by: author });
    x.until('draft');
    for (const blocked of [b, '裁定员', '验收人', '签收员', '模型', '', 'system']) bad('E_NEED_APPROVAL', () => x.move('approved', blocked));
    const before = x.read().card.journal_head;
    x.move('approved', a);
    const approved = x.read().card;
    assert.equal(approved.approved_by, a);
    assert.equal(approved.approved_at, approved.approvals.at(-1).at);
    bad('E_STATE', () => x.move('dispatched', a, { expectedHead: before }));
    x.move('dispatched', a);
    x.outputs();
    collectResult(x.root, x.id);
    runVerify(x.root, x.id);
    for (const blocked of [a, '裁定员', '验收人', '签收员']) bad('E_NEED_APPLY_APPROVAL', () => x.move('applied', blocked));
    x.move('applied', b);
    assert.equal(fs.existsSync(path.join(x.root, 'handoff')), false);
    assert.ok(verifyJournal(x.root, x.id).ok);
  }
  const x = fixture(t);
  x.until('approved');
  x.move('failed', 'system', { note: '本地准备未完成' });
  bad('E_NEED_APPROVAL', () => x.move('draft', 'system'));
  x.move('draft', reviewB);
  assert.equal(x.read().card.approved_by, undefined);
  bad('E_STATE', () => x.move('dispatched', reviewA));
});

test('C04 改预算、问题、执行内容、批准人或历史记录均不得续写，缺摘要的旧卡可读', t => {
  for (const edit of [
    c => { c.budget.max_tokens++; }, c => { c.question += '另加一项'; },
    c => { c.verify_commands.push(['node', 'added.js']); }, c => { c.approvals[0].by = reviewB; },
    c => { c.approved_at = '2026-12-26T00:00:00Z'; }, c => { c.status = 'dispatched'; },
  ]) {
    const x = fixture(t); x.until('approved');
    const card = x.read().card; edit(card); write(x.cf, card);
    const old = fs.readFileSync(x.jf);
    assert.equal(verifyJournal(x.root, x.id).ok, false);
    bad('E_CARD_INVALID', () => x.move('dispatched', reviewA));
    assert.deepEqual(fs.readFileSync(x.jf), old);
  }
  const x = fixture(t); x.until('approved');
  fs.writeFileSync(x.jf, fs.readFileSync(x.jf, 'utf8').replace('制卡员', '其他人'));
  bad('E_CARD_INVALID', () => x.move('dispatched', reviewA));
  const legacy = fixture(t); legacy.until('draft');
  const first = legacy.read().journal[0];
  delete first.sha; delete first.snapshot; delete first.revision_sha256;
  first.sha = sha(first.prev + JSON.stringify(first));
  fs.writeFileSync(legacy.jf, JSON.stringify(first) + '\n');
  const old = legacy.read().card; old.journal_head = first.sha; delete old.council;
  write(legacy.cf, old);
  assert.equal(legacy.read().card.question, legacy.card.question);
  assert.match(verifyJournal(legacy.root, legacy.id).reason, /历史卡/);
  bad('E_CARD_INVALID', () => legacy.move('approved', reviewA));
});

test('C05 双文件与未引用副本必核，收件、验收和落地不能直接跳过或接受替换', t => {
  const x = fixture(t); x.until('draft'); x.outputs();
  bad('E_STATE', () => collectResult(x.root, x.id));
  x.move('approved', reviewA);
  bad('E_STATE', () => x.move('dispatched', reviewA));
  for (const name of ['conclusion.md', 'result.json']) fs.unlinkSync(path.join(x.out, name));
  x.move('dispatched', reviewA);
  x.outputs();
  bad('E_STATE', () => runVerify(x.root, x.id));
  bad('E_STATE', () => x.move('collected', 'system'));
  const md = path.join(x.out, 'conclusion.md');
  fs.unlinkSync(md);
  bad('E_RESULT_SHAPE', () => collectResult(x.root, x.id));
  fs.writeFileSync(md, ' \n');
  bad('E_RESULT_SHAPE', () => collectResult(x.root, x.id));
  x.outputs();
  const other = path.join(x.dir, 'readonly-materials', x.card.materials[1].path);
  fs.chmodSync(other, 0o644);
  fs.appendFileSync(other, '替换');
  bad('E_MATERIAL_DRIFT', () => collectResult(x.root, x.id));
  fs.copyFileSync(path.join(x.root, x.card.materials[1].path), other);
  collectResult(x.root, x.id);
  bad('E_STATE', () => x.move('verified', 'system'));
  const verify = () => runVerify(x.root, x.id);
  for (const f of ['result.json', 'conclusion.md']) {
    fs.appendFileSync(path.join(x.out, f), ' ');
    bad('E_RESULT_SHAPE', verify);
    x.outputs();
  }
  const added = path.join(x.out, '补充.txt');
  fs.writeFileSync(added, '收后新增');
  bad('E_RESULT_SHAPE', verify);
  fs.unlinkSync(added);
  assert.ok(verify().ok);
  fs.appendFileSync(md, '\n');
  bad('E_RESULT_SHAPE', () => x.move('applied', reviewB));
  assert.equal(x.read().card.status, 'verified');
  assert.ok(verifyJournal(x.root, x.id).ok);
});

test('C06 收件正文纯函数核对真实行号、行尾、范围、未知项，输入保持不变', () => {
  const file = { path: '说明.md', sha256: 'a1'.repeat(32) };
  const item = Object.freeze({ ...file, sha256: file.sha256.toUpperCase(), lines: '1-2' });
  const body = Object.freeze({ conclusion: '两行', next: '', unknowns: Object.freeze([]), basis: Object.freeze([item]) });
  const materials = Object.freeze([Object.freeze({ ...file, text: 'a\r\nb\r' })]);
  const check = (changes = {}, data = materials) => checkReceiptBody({ ...body, ...changes }, data);
  assert.equal(check(), '');
  for (const lines of [1, '2', '1-2', '2-2']) assert.equal(check({ basis: [{ ...item, lines }] }), '');
  for (const lines of [0, false, undefined, '1-3', '01', '2-1', ' 1', '1-2\n', 2.5, '9'.repeat(90)]) {
    assert.match(check({ basis: [{ ...item, lines }] }), /basis\[0\].lines/);
  }
  for (const changes of [{ unknowns: null }, { unknowns: [' '] }, { unknowns: [1] }, { conclusion: '\n' }, { next: undefined },
    { basis: [null] }, { basis: [{ ...item, path: './说明.md' }] }, { basis: [{ ...item, sha256: '0'.repeat(64) }] }]) assert.ok(check(changes));
  assert.ok(check({}, [{ ...file, text: '' }]));
  assert.equal(check({ basis: [] }, []), '');
  assert.ok(checkReceiptBody({ get conclusion() { throw Error('无效输入'); } }, []));
});

test('C07 脚本不能靠批卡放行。绑定指定文件、命令、环境、工作目录、序号并在启动前消费', t => {
  const x = fixture(t, { verify_commands: [['node', 'check.mjs', 'first'], ['node', 'check.mjs', 'second']] });
  x.until('dispatched');
  const script = path.join(x.out, 'check.mjs');
  const source = "console.log('checked', process.argv[2], process.env.HOME === process.cwd(), process.env.USERPROFILE && process.env.USERPROFILE !== process.cwd() ? 'inherited' : 'isolated', Object.keys(process.env).sort().join(','));\n";
  fs.writeFileSync(script, source);
  collectResult(x.root, x.id);
  const inspect = index => inspectScript(x.root, x.id, index);
  const approve = (index, by, sha256) => approveScript(x.root, x.id, { index, by, sha256 });
  const execute = () => runVerify(x.root, x.id);
  const a = inspect(0), b = inspect(1);
  assert.equal(a.script_sha256, sha(source));
  assert.notEqual(a.sha256, b.sha256);
  assert.equal(a.cwd, x.out);
  assert.equal(a.receipt, x.read().card.receipt.sha256);
  assert.ok(path.isAbsolute(a.program));
  assert.equal(a.timeout, 30000);
  assert.equal(a.env.HOME, x.out);
  assert.equal(a.env.PATH, x.out);
  if (process.platform === 'win32') {
    assert.equal(a.env.USERPROFILE, x.out);
    assert.equal(a.env.USERNAME, 'review');
  }
  bad('E_NEED_APPLY_APPROVAL', execute);
  bad('E_NEED_APPLY_APPROVAL', () => approve(0, reviewA, a.sha256));
  bad('E_NEED_APPLY_APPROVAL', () => approve(1, reviewB, a.sha256));
  approve(0, reviewB, a.sha256);
  bad('E_STATE', () => approve(0, reviewB, a.sha256));
  bad('E_NEED_APPLY_APPROVAL', execute);
  assert.equal(x.read().journal.some(e => e.kind === 'script-start'), false);
  approve(1, reviewB, b.sha256);
  fs.appendFileSync(script, '\n');
  bad('E_RESULT_SHAPE', execute);
  fs.writeFileSync(script, source);
  const r = execute();
  assert.ok(r.ok);
  assert.deepEqual(r.results.map(v => v.status), [0, 0]);
  const names = Object.keys(a.env).sort().join(',');
  assert.equal(r.results[0].out.trim(), 'checked first true isolated ' + names);
  assert.equal(r.results[1].out.trim(), 'checked second true isolated ' + names);
  const journal = x.read().journal;
  for (const [i, item] of journal.entries()) {
    if (item.kind !== 'script-start') continue;
    assert.equal(journal[i + 1].started, item.sha);
    assert.ok(journal.slice(0, i).some(e => e.sha === item.approval && e.kind === 'script-approval'));
  }
  assert.equal(journal.filter(e => e.kind === 'script-start').length, 2);
  assert.equal(verifyJournal(x.root, x.id).ok, true);
  bad('E_STATE', execute);
});

test('C08 缺脚本记失败，真实非零退出退回；命令执行中更改已收文件不得通过', t => {
  function prepared(script) {
    const x = fixture(t, { verify_commands: [['node', 'check.cjs']] });
    x.until('dispatched');
    if (script) fs.writeFileSync(path.join(x.out, 'check.cjs'), script);
    collectResult(x.root, x.id);
    if (script) {
      const { sha256 } = inspectScript(x.root, x.id, 0);
      approveScript(x.root, x.id, { index: 0, by: reviewB, sha256 });
    }
    return x;
  }
  const absent = prepared();
  bad('E_CMD_DENIED', () => runVerify(absent.root, absent.id));
  assert.equal(absent.read().card.status, 'failed');
  const failed = prepared("console.error('missing-row'); process.exitCode=4;");
  const r = runVerify(failed.root, failed.id);
  assert.equal(r.ok, false);
  assert.equal(r.results[0].status, 4);
  assert.match(r.results[0].out, /missing-row/);
  assert.equal(failed.read().card.status, 'rejected');
  assert.equal(failed.read().journal.findLast(e => e.kind === 'verify').status, 4);
  const drift = prepared("require('node:fs').appendFileSync('conclusion.md',' ');");
  bad('E_RESULT_SHAPE', () => runVerify(drift.root, drift.id));
  assert.equal(drift.read().card.status, 'failed');
  assert.ok(verifyJournal(drift.root, drift.id).ok);
});

test('C09 只读命令直接执行，检查每个平台的数据白名单，拒绝 shell 和不透明参数', t => {
  const x = fixture(t, { verify_commands: [process.platform === 'win32' ? ['findstr', 'conclusion', 'result.json'] : ['cat', 'result.json']] });
  x.until('collected');
  const r = runVerify(x.root, x.id);
  assert.ok(r.ok);
  assert.match(r.results[0].out, /conclusion/);
  for (const [platform, list] of Object.entries(loadAllowlist().platforms)) {
    const opts = { platform, cardDir: x.dir, cwd: 'out', checkExists: false };
    for (const exe of list.readonly) assert.ok(checkCommand([exe, 'result.json'], opts).ok);
    for (const exe of list.executables) assert.ok(checkCommand([exe, 'check.js'], opts).ok);
    for (const argv of [['rm', '-rf'], ['npx', 'anything'], ['node', '-e', 'x'], ['node', '--', 'a.js'],
      ['node', 'out/check.js'], ['node', '../check.js'], ['node', 'check.js', '--input=outside'],
      ['node', 'check.js', 'a|b'], ['node', 'check.js', '..\\other'], ['node', 'x.js', '/root/other']]) {
      bad('E_CMD_DENIED', () => checkCommand(argv, opts));
    }
    bad('E_CMD_DENIED', () => checkCommand(['node', 'x.js'], { ...opts, shell: true }));
  }
});

test('C10 work、材料和产物目录不跟随链接。预先存在的目录与文件不被覆盖', t => {
  const x = fixture(t);
  const peer = fs.mkdtempSync(path.join(os.tmpdir(), '另一目录-'));
  t.after(() => fs.rmSync(peer, { recursive: true, force: true, maxRetries: 4 }));
  const makeLink = name => fs.symlinkSync(peer, name, process.platform === 'win32' ? 'junction' : 'dir');
  const w = path.join(x.root, 'work');
  makeLink(w);
  bad('E_CARD_INVALID', () => createWork(x.root, x.card));
  bad('E_CARD_INVALID', () => listWorks(x.root));
  fs.unlinkSync(w);
  makeLink(path.join(x.root, 'link'));
  bad('E_CARD_INVALID', () => createWork(x.root, { ...x.card, materials: [{ ...x.card.materials[0], path: 'link/one.md' }] }));
  x.until('dispatched');
  makeLink(path.join(x.out, 'other'));
  bad('E_RESULT_SHAPE', () => collectResult(x.root, x.id));
  bad('E_CARD_INVALID', () => readWork(x.root, '../other'));
  bad('E_CARD_INVALID', () => createWork(x.root, x.card));
  assert.deepEqual(fs.readdirSync(peer), []);
  assert.equal(x.read().card.status, 'dispatched');
});

test('C11 并发建卡只公开一份完整目录。重复与缺字段退出码不同，无终端不能批脚本', async t => {
  const x = fixture(t);
  const input = path.join(x.root, 'draft.json');
  write(input, x.card);
  const args = [cli, 'task', 'new', '--root', x.root, '--card', input];
  const child = () => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { stdio: 'ignore', windowsHide: true });
    p.on('error', reject); p.on('close', resolve);
  });
  assert.deepEqual((await Promise.all([child(), child(), child()])).sort(), [0, 2, 2]);
  assert.equal(x.read().journal.length, 1);
  assert.equal(verifyJournal(x.root, x.id).ok, true);
  assert.deepEqual(fs.readdirSync(path.join(x.root, 'work')), [x.id]);
  write(input, { ...x.card, created_at: undefined });
  const run = argv => spawnSync(process.execPath, argv, { encoding: 'utf8', stdio: 'pipe', windowsHide: true });
  const missing = run(args);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /E_CARD_INVALID/);
  const noTty = run([cli, 'task', 'approve-script', '--root', x.root, '--id', x.id, '--index', '1', '--by', reviewB]);
  assert.equal(noTty.status, 2);
  assert.match(noTty.stderr, /E_NEED_APPROVAL/);
  assert.equal(x.read().journal.length, 1);
});

test('C12 有效尾行缺换行可安全续写，坏卡、删链或日志覆盖不得冒充首次创建', t => {
  const x = fixture(t);
  x.until('draft');
  fs.writeFileSync(x.jf, fs.readFileSync(x.jf, 'utf8').trimEnd());
  x.move('approved', reviewA);
  assert.ok(verifyJournal(x.root, x.id).ok);
  const card = x.read().card;
  delete card.journal_head;
  write(x.cf, card);
  fs.writeFileSync(x.jf, '');
  assert.equal(verifyJournal(x.root, x.id).ok, false);
  bad('E_CARD_INVALID', () => x.move('dispatched', reviewA));
  fs.writeFileSync(x.cf, '{');
  bad('E_CARD_INVALID', () => x.read());
});
