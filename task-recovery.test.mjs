// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as task from './lib/taskflow.mjs';

const lead = '复核甲';
const other = '复核乙';
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const bad = (code, fn) => assert.throws(fn, e => e?.code === code, code);
function fixture(t, cards = 1) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '恢复现场-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 6 }));
  const input = { id: 'K1', question: '测试中断，只使用合成输入', council: 'council-recovery',
    created_at: '2026-12-26T10:03:19Z', created_by: 'operator', status: 'draft', materials: [],
    seat: { name: 'offline', provider: 'local', provider_model: 'ollama/example' },
    deliverable: { kind: 'conclusion+basis+unknowns+next' }, verify_commands: [],
    budget: { max_tokens: 2000, max_cny: 2 } };
  const { id } = input;
  const wd = path.join(root, 'work');
  const dir = path.join(wd, id);
  const ledger = path.join(wd, '.budget-daily.json');
  const journal = path.join(dir, 'journal.jsonl');
  const card = path.join(dir, 'card.json');
  const pending = path.join(wd, '.task-pending.json');
  const move = (to, by = lead, note = '合成测试') => task.transition(root, id, to, { by, note });
  const send = () => move('dispatched');
  const recover = (by = other) => task.recoverWork(root, id, { by });
  const view = () => task.readWork(root, id);
  const out = path.join(dir, 'out');
  const deliver = (conclusion = '完整结果') => {
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ conclusion, basis: [], unknowns: [], next: '复核' }));
    fs.writeFileSync(path.join(out, 'conclusion.md'), conclusion);
  };
  const receive = () => task.collectResult(root, id);
  for (let i = 1; i <= cards; i++) {
    const item = { ...input, id: 'K' + i };
    task.createWork(root, item);
    task.transition(root, item.id, 'approved', { by: lead });
  }
  return { root, id, input, wd, dir, ledger, journal, card, pending, move, send, recover, view, out, deliver, receive };
}

function cut(fn, key, matches, { after = false, prefix = 0 } = {}) {
  const original = fs[key];
  let hit = 0;
  try {
    fs[key] = (...args) => {
      if (hit || !matches(args)) return original(...args);
      hit++;
      if (after) original(...args);
      if (prefix) original(args[0], Buffer.from(args[1]).subarray(0, prefix));
      throw Object.assign(new Error('模拟中断'), { code: 'EIO' });
    };
    assert.throws(fn);
  } finally { fs[key] = original; }
  assert.equal(hit, 1);
}

function oneDispatch(x) {
  assert.equal(fs.existsSync(x.pending), false);
  const { card, journal } = x.view();
  assert.equal(card.status, 'dispatched');
  assert.equal(card.attempts.length, 1);
  const dispatched = journal.filter(e => e.kind === 'transition' && e.to === 'dispatched');
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].attempt_id, card.attempts[0].id);
  assert.equal(read(x.ledger).cards[x.id], 2);
  assert.ok(task.verifyJournal(x.root, x.id).ok);
}

test('TX01 预算、卡、日志的任一步中断都能恢复，不重复派发，不自动恢复另一个任务', t => {
  for (const [key, match, options] of [
    ['renameSync', (x, a) => a[1] === x.ledger, {}],
    ['renameSync', (x, a) => a[1] === x.ledger, { after: true }],
    ['renameSync', (x, a) => a[1] === x.card, {}],
    ['renameSync', (x, a) => a[1] === x.card, { after: true }],
    ['appendFileSync', (x, a) => a[0] === x.journal, {}],
    ['appendFileSync', (x, a) => a[0] === x.journal, { after: true }],
    ['appendFileSync', (x, a) => a[0] === x.journal, { prefix: 93 }],
    ['unlinkSync', (x, a) => a[0] === x.pending, {}],
  ]) {
    const x = fixture(t, 2);
    cut(x.send, key, args => match(x, args), options);
    assert.ok(fs.existsSync(x.pending));
    if (read(x.card).status === 'dispatched') assert.equal(read(x.ledger).cards[x.id], 2);
    bad('E_STATE', x.send);
    bad('E_STATE', () => task.transition(x.root, 'K2', 'dispatched', { by: lead }));
    bad('E_NEED_APPROVAL', () => x.recover('system'));
    bad('E_STATE', () => task.recoverWork(x.root, 'K2', { by: lead }));
    assert.ok(fs.existsSync(x.pending));
    x.recover();
    oneDispatch(x);
    const before = [x.card, x.journal, x.ledger].map(f => fs.readFileSync(f));
    x.recover();
    bad('E_STATE', x.send);
    assert.deepEqual([x.card, x.journal, x.ledger].map(f => fs.readFileSync(f)), before);
    assert.equal(read(path.join(x.wd, 'K2', 'card.json')).status, 'approved');
  }
});

test('TX02 恢复不能覆盖第三份内容，也不接受被改的待完成记录', t => {
  for (const field of ['card', 'journal', 'ledger', 'pending']) {
    const x = fixture(t);
    cut(x.send, 'renameSync', args => args[1] === x.ledger);
    assert.ok(fs.existsSync(x.pending));
    const target = x[field];
    fs.appendFileSync(target, '外来写入');
    const before = [x.card, x.journal, x.pending, x.ledger].map(f => fs.existsSync(f) ? fs.readFileSync(f) : null);
    bad('E_STATE', x.recover);
    assert.deepEqual([x.card, x.journal, x.pending, x.ledger].map(f => fs.existsSync(f) ? fs.readFileSync(f) : null), before);
  }
});

const sourceDir = fileURLToPath(new URL('.', import.meta.url));
const worker = (root, id) => [
  "import * as api from './lib/taskflow.mjs';",
  "import fs from 'node:fs'; import path from 'node:path';",
  'const root=' + JSON.stringify(root) + ', id=' + JSON.stringify(id) + ';',
].join('\n');

test('TX03 进程在预留后退出，遗留锁仅允许显式恢复，存活进程不得被抢锁', t => {
  const x = fixture(t);
  const source = worker(x.root, x.id) + [
    'const normal = fs.renameSync;',
    'fs.renameSync = (...args) => {normal(...args); if (path.basename(args[1]) === ".budget-daily.json") process.exit(73);};',
    "api.transition(root,id,'dispatched',{by:'复核甲'});",
  ].join('\n');
  const r = spawnSync(process.execPath, ['--input-type=module'], { cwd: sourceDir, input: source, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 73, r.stderr);
  assert.ok(fs.existsSync(x.pending));
  bad('E_STATE', x.send);
  x.recover();
  oneDispatch(x);
  const y = fixture(t);
  const lock = path.join(y.wd, '.task-write.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, token: 'active', id: y.id, at: '2001-01-01T00:00:00Z' }));
  bad('E_STATE', y.send);
  bad('E_STATE', () => y.recover());
  assert.ok(fs.existsSync(lock));
  assert.equal(read(y.card).status, 'approved');
});

test('TX04 旧产物隔离，失败原因与尝试留存，重试仍要核卡，不能误收旧结果', t => {
  const x = fixture(t);
  x.send(); x.deliver('上次的旧答案');
  const first = x.view().card.attempts[0].id;
  x.move('failed', 'system', '未能核对');
  bad('E_NEED_APPROVAL', () => x.move('draft', 'system'));
  x.move('draft', other);
  assert.equal(x.view().card.approved_by, undefined);
  x.move('approved');
  x.send();
  const { card } = x.view();
  assert.equal(card.attempts.length, 2);
  assert.notEqual(card.attempts[1].id, first);
  assert.deepEqual(fs.readdirSync(x.out), []);
  assert.equal(fs.readFileSync(path.join(x.dir, 'attempts', first, 'out', 'conclusion.md'), 'utf8'), '上次的旧答案');
  bad('E_RESULT_SHAPE', x.receive);
  x.deliver('本次答案');
  assert.equal(x.receive().conclusion, '本次答案');
  assert.equal(x.view().card.receipt.attempt_id, card.attempts[1].id);
  assert.equal(x.view().card.failures[0].note, '未能核对');
  assert.equal(read(x.ledger).cards[x.id], 2);
  assert.ok(task.verifyJournal(x.root, x.id).ok);
});

function race(root, id) {
  const script = worker(root, id) + [
    "try { api.transition(root,id,'dispatched',{by:'复核甲'}); console.log('ok'); }",
    "catch(e) { console.log(e.code || e.message); }",
  ].join('\n');
  const handle = spawn(process.execPath, ['--input-type=module'], { cwd: sourceDir, stdio: 'pipe', windowsHide: true });
  const reply = new Promise((resolve, reject) => {
    let out = '', errors = '';
    handle.stdout.setEncoding('utf8').on('data', chunk => { out += chunk; });
    handle.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
    handle.once('error', reject);
    handle.once('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(code + ': ' + errors)));
  });
  handle.stdin.end(script);
  return reply;
}

test('TX05 两个进程同时派同一卡或争最后一份预算，最多一次成功，卡账相符', async t => {
  const x = fixture(t);
  const same = await Promise.all([race(x.root, x.id), race(x.root, x.id)]);
  assert.deepEqual(same.sort(), ['E_STATE', 'ok']);
  oneDispatch(x);
  const y = fixture(t, 11);
  for (let i = 3; i <= 11; i++) task.transition(y.root, 'K' + i, 'dispatched', { by: lead });
  const diff = await Promise.all([race(y.root, 'K1'), race(y.root, 'K2')]);
  assert.equal(diff.filter(x => x === 'ok').length, 1, JSON.stringify(diff));
  const loser = diff[0] === 'ok' ? 'K2' : 'K1';
  const winner = loser === 'K1' ? 'K2' : 'K1';
  assert.ok(diff.some(x => ['E_STATE', 'E_BUDGET_OVER_CAP'].includes(x)));
  bad('E_BUDGET_OVER_CAP', () => task.transition(y.root, loser, 'dispatched', { by: lead }));
  const { cards } = read(y.ledger);
  assert.equal(cards[loser], undefined);
  assert.equal(cards[winner], 2);
  assert.equal(Object.values(cards).reduce((a, b) => a + b), 20);
  assert.equal(task.readWork(y.root, loser).card.status, 'approved');
  assert.equal(task.readWork(y.root, winner).card.status, 'dispatched');
  for (const id of [winner, loser]) assert.ok(task.verifyJournal(y.root, id).ok);
});

test('TX06 未派发时已有文件不得冒充新结果。失败重试不得借旧文件或旧核验记录', t => {
  const x = fixture(t);
  x.deliver('冒充的旧包');
  bad('E_STATE', x.send);
  assert.equal(x.view().card.status, 'approved');
  assert.equal(fs.existsSync(x.ledger), false);
  assert.equal(fs.readFileSync(path.join(x.out, 'conclusion.md'), 'utf8'), '冒充的旧包');
  for (const name of ['result.json', 'conclusion.md']) fs.unlinkSync(path.join(x.out, name));
  x.send(); x.deliver(); x.receive();
  assert.ok(task.runVerify(x.root, x.id).ok);
  const first = x.view().card;
  x.move('failed', lead, '演练重试');
  x.move('draft');
  const draft = x.view().card;
  assert.equal(draft.verification, undefined);
  assert.equal(draft.receipt, undefined);
  assert.equal(draft.attempts[0].receipt.sha256, first.receipt.sha256);
  assert.equal(draft.attempts[0].verification.sha256, first.verification.sha256);
  assert.equal(draft.attempts[0].status, 'failed');
  assert.equal(draft.attempts[0].revision_sha256, x.view().journal[0].revision_sha256);
  assert.equal(draft.attempts[0].budget.max_cny, 2);
  assert.ok(task.verifyJournal(x.root, x.id).ok);
});

test('TX07 旧包移动前后中断可续，不可合并两份 out 或覆盖期间新到的文件', t => {
  for (const after of [true, false]) {
    const x = fixture(t);
    x.send(); x.deliver('封存字节');
    const backup = path.join(x.dir, 'attempts', x.view().card.attempts[0].id, 'out');
    x.move('failed', lead, '需补充');
    cut(() => x.move('draft'), 'renameSync', a => a[0] === x.out && a[1] === backup, { after });
    assert.ok(fs.existsSync(x.pending));
    if (after) fs.mkdirSync(x.out, { recursive: true });
    const other = path.join(x.out, '外部写入');
    fs.writeFileSync(other, '保留');
    bad('E_STATE', x.recover);
    assert.equal(fs.readFileSync(other, 'utf8'), '保留');
    assert.equal(read(x.card).status, 'failed');
    fs.unlinkSync(other);
    x.recover();
    x.recover();
    assert.equal(read(x.card).status, 'draft');
    assert.deepEqual(fs.readdirSync(x.out), []);
    assert.equal(fs.readFileSync(path.join(backup, 'conclusion.md'), 'utf8'), '封存字节');
    assert.ok(task.verifyJournal(x.root, x.id).ok);
  }
});

test('TX08 预写记录未成功发布时原卡与旧账不变，陌生锁与链接不能自动清理', t => {
  const x = fixture(t);
  const before = [x.card, x.journal].map(f => fs.readFileSync(f));
  cut(x.send, 'renameSync', a => a[1] === x.pending);
  assert.deepEqual([x.card, x.journal].map(f => fs.readFileSync(f)), before);
  assert.equal(fs.existsSync(x.ledger), false);
  assert.equal(fs.existsSync(x.pending), false);
  const lock = path.join(x.wd, '.task-write.lock');
  fs.writeFileSync(lock, '陌生锁');
  bad('E_STATE', x.recover);
  assert.equal(fs.readFileSync(lock, 'utf8'), '陌生锁');
  fs.unlinkSync(lock);
  const holder = path.join(x.root, '别处');
  fs.mkdirSync(holder);
  fs.symlinkSync(holder, lock, 'junction');
  assert.throws(x.recover);
  assert.throws(x.send);
  assert.ok(fs.lstatSync(lock).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(holder), []);
  assert.equal(fs.existsSync(x.pending), false);
  fs.unlinkSync(lock);
  x.send(); oneDispatch(x);
});


test('TX09 retry、recover 不能从 --by 或管道接受批准，show 应标明本地记录未完成', t => {
  const x = fixture(t);
  const cli = fileURLToPath(new URL('council.mjs', import.meta.url));
  const run = sub => spawnSync(process.execPath, [cli, 'task', sub, '--root', x.root, '--id', x.id, '--by', lead],
    { windowsHide: true, encoding: 'utf8', input: lead + '\n' });
  cut(x.send, 'renameSync', a => a[1] === x.ledger);
  const view = run('show');
  assert.equal(view.status, 0, view.stderr);
  assert.match(view.stdout, /task recover/);
  for (const cmd of ['recover', 'retry']) {
    const proc = run(cmd);
    assert.equal(proc.status, 2, proc.stderr);
    assert.match(proc.stderr, /E_NEED_APPROVAL/);
  }
  assert.equal(read(x.card).status, 'approved');
  assert.ok(fs.existsSync(x.pending));
  x.recover();
  x.move('failed', lead, '无法完成');
  assert.equal(run('retry').status, 2);
  assert.equal(read(x.card).status, 'failed');
});

test('TX10 收件和验收记录也可恢复。恢复命令不继续执行验收、不代签', t => {
  const x = fixture(t);
  x.send(); x.deliver();
  cut(x.receive, 'renameSync', a => a[1] === x.card);
  assert.ok(fs.existsSync(x.pending));
  x.recover();
  assert.equal(x.view().card.status, 'collected');
  assert.equal(x.view().journal.filter(e => e.to === 'collected').length, 1);
  cut(() => task.runVerify(x.root, x.id), 'renameSync', a => a[1] === x.card);
  x.recover();
  assert.equal(x.view().card.status, 'collected');
  assert.equal(x.view().journal.filter(e => e.kind === 'verify').length, 1);
  assert.equal(x.view().card.verification, undefined);
  assert.ok(task.verifyJournal(x.root, x.id).ok);
  assert.ok(task.runVerify(x.root, x.id).ok);
  assert.equal(x.view().card.status, 'verified');
  assert.ok(task.verifyJournal(x.root, x.id).ok);
});

test('TX11 恢复时再次中断，中文字符截到一半仍按原字节续写。预写摘要损坏要保留现场', t => {
  const x = fixture(t);
  cut(x.send, 'renameSync', a => a[1] === x.ledger);
  const original = fs.readFileSync(x.pending);
  const corrupt = original.toString().replace('合成测试', '换掉意图');
  assert.notEqual(corrupt, original.toString());
  fs.writeFileSync(x.pending, corrupt);
  bad('E_STATE', x.recover);
  assert.equal(fs.existsSync(x.ledger), false);
  fs.writeFileSync(x.pending, original);
  const append = fs.appendFileSync;
  let hit = false;
  try {
    fs.appendFileSync = (file, bytes, ...rest) => {
      if (file !== x.journal) return append(file, bytes, ...rest);
      const buf = Buffer.from(bytes);
      const index = buf.indexOf('复核甲');
      assert.ok(index > 0);
      append(file, buf.subarray(0, index + 1));
      hit = true;
      throw Object.assign(new Error('半个汉字'), { code: 'EIO' });
    };
    assert.throws(x.recover);
  } finally { fs.appendFileSync = append; }
  assert.equal(hit, true);
  cut(x.recover, 'renameSync', a => a[1] === x.card, { after: true });
  x.recover();
  oneDispatch(x);
  assert.equal(x.view().journal.at(-1).by, lead);
  assert.equal(x.view().journal.at(-1).note, '合成测试');
});

test('TX12 本日派发后台账丢失不能静默从零继续，账目找回后才可派发', t => {
  const x = fixture(t, 2);
  x.send();
  const saved = fs.readFileSync(x.ledger);
  const next = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  fs.unlinkSync(x.ledger);
  bad('E_BUDGET_OVER_CAP', next);
  assert.equal(fs.existsSync(x.ledger), false);
  assert.equal(task.readWork(x.root, 'K2').card.status, 'approved');
  fs.writeFileSync(x.ledger, saved);
  next();
  assert.deepEqual(read(x.ledger).cards, { K1: 2, K2: 2 });
});

test('TX13 恢复绑定预览的任务与记录，过时的确认不可代替下一次', t => {
  const x = fixture(t);
  cut(x.send, 'renameSync', a => a[1] === x.ledger);
  const before = task.recoveryInfo(x.root, x.id);
  assert.equal(before.id, x.id);
  assert.equal(before.to, 'dispatched');
  assert.match(before.sha256, /^[0-9a-f]{64}$/);
  x.recover();
  x.deliver();
  cut(x.receive, 'renameSync', a => a[1] === x.card);
  const now = task.recoveryInfo(x.root, x.id);
  assert.notEqual(before.sha256, now.sha256);
  const confirm = info => task.recoverWork(x.root, x.id, { by: other, expected: info.sha256 });
  bad('E_STATE', () => confirm(before));
  assert.equal(read(x.card).status, 'dispatched');
  confirm(now);
  assert.equal(x.view().card.status, 'collected');
  assert.ok(task.verifyJournal(x.root, x.id).ok);
});

test('TX14 持锁期间同一进程也不能清锁。存活判定出错或标记不匹配要停下', t => {
  const x = fixture(t);
  const lock = path.join(x.wd, '.task-write.lock');
  const original = fs.renameSync;
  let checked = false;
  try {
    fs.renameSync = (file, target) => {
      if (target === x.pending) {
        const names = fs.readdirSync(lock);
        assert.equal(names.length, 1);
        const owner = path.join(lock, names[0]);
        const data = fs.readFileSync(owner);
        assert.equal(JSON.parse(data).pid, process.pid);
        bad('E_STATE', x.recover);
        assert.deepEqual(fs.readFileSync(owner), data);
        checked = true;
      }
      original(file, target);
    };
    x.send();
  } finally { fs.renameSync = original; }
  assert.equal(checked, true);
  oneDispatch(x);
});

test('TX15 恢复收件前重新核对实物，文件变动时保持原状态和待完成记录', t => {
  const x = fixture(t);
  x.send(); x.deliver();
  cut(x.receive, 'appendFileSync', a => a[0] === x.journal);
  const files = [x.pending, x.card, x.journal, x.ledger];
  const snapshot = () => files.map(f => fs.readFileSync(f));
  const old = snapshot();
  fs.appendFileSync(path.join(x.out, 'conclusion.md'), '新字节');
  bad('E_RESULT_SHAPE', x.recover);
  assert.deepEqual(snapshot(), old);
  x.deliver();
  x.recover();
  assert.equal(x.view().card.status, 'collected');
  assert.equal(x.view().card.receipt.attempt_id, x.view().card.current_attempt_id);
});

test('TX16 脚本执行凭据中断，恢复只补日志。既不替人重批也不再次运行脚本', t => {
  const x = fixture(t);
  const card = { ...x.input, id: 'K2', verify_commands: [['node', 'check.cjs']] };
  const dir = task.createWork(x.root, card).dir;
  for (const status of ['approved', 'dispatched']) task.transition(x.root, card.id, status, { by: lead });
  const out = path.join(dir, 'out');
  fs.writeFileSync(path.join(out, 'check.cjs'), "console.log('示例脚本');\n");
  fs.writeFileSync(path.join(out, 'conclusion.md'), '本次结论');
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ conclusion: '本次结论', basis: [], unknowns: [], next: '核对' }));
  task.collectResult(x.root, card.id);
  const plan = task.inspectScript(x.root, card.id, 0);
  const approve = () => task.approveScript(x.root, card.id, { by: other, index: 0, sha256: plan.sha256 });
  approve();
  const verify = () => task.runVerify(x.root, card.id);
  cut(verify, 'renameSync', a => a[1] === path.join(dir, 'card.json'));
  assert.equal(task.recoveryInfo(x.root, card.id).kind, 'script-start');
  task.recoverWork(x.root, card.id, { by: lead });
  bad('E_STATE', verify);
  bad('E_STATE', approve);
  const { card: current, journal } = task.readWork(x.root, card.id);
  assert.equal(current.status, 'collected');
  assert.equal(journal.filter(e => e.kind === 'script-start').length, 1);
  assert.equal(journal.filter(e => e.kind === 'verify').length, 0);
  const report = fs.readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.match(report, /已记录脚本启动，结果不明。禁止重跑/);
  assert.doesNotMatch(report, /task approve-script|task verify/);
  assert(report.includes(current.journal_head));
  // A copied work tree has a different cwd and therefore a different plan.
  // It must still respect the original receipt's consumed script ticket.
  const copy = fixture(t, 0);
  fs.cpSync(x.wd, copy.wd, { recursive: true });
  const newer = task.inspectScript(copy.root, card.id, 0);
  assert.notEqual(newer.sha256, plan.sha256);
  bad('E_STATE', () => task.approveScript(copy.root, card.id, { by: other, index: 0, sha256: newer.sha256 }));
  bad('E_STATE', () => task.runVerify(copy.root, card.id));
  assert.deepEqual(task.readWork(copy.root, card.id).journal, journal);
  assert.ok(task.verifyJournal(x.root, card.id).ok);
});

test('TX17 两次失败后解锁逐次封存，出错原因、档案和重新批准独立保留', t => {
  const x = fixture(t);
  x.send(); x.deliver('第一次');
  x.move('failed', lead, '第一次缺证据');
  x.move('draft', other);
  x.move('approved'); x.send(); x.deliver('第二次');
  assert.equal(x.move('failed', other, '第二次缺数据'), 'failed-locked');
  const locked = x.view().card;
  bad('E_STATE', () => x.move('draft'));
  bad('E_NEED_APPROVAL', () => task.unlock(x.root, x.id, { by: 'system' }));
  bad('E_STATE', () => task.unlock(x.root, x.id, { by: other, expectedHead: '旧预览' }));
  assert.equal(task.unlock(x.root, x.id, { by: other, expectedHead: locked.journal_head }), 'draft');
  const saved = x.view().card;
  assert.equal(saved.attempts.length, 2);
  assert.deepEqual(saved.attempts.map(a => a.id), saved.failures.map(f => f.attempt_id));
  for (const [i, a] of saved.attempts.entries()) {
    const file = path.join(x.dir, 'attempts', a.id, 'out', 'conclusion.md');
    assert.equal(fs.readFileSync(file, 'utf8'), i ? '第二次' : '第一次');
    assert.equal(a.archived.files.length, 2);
    assert.equal(a.failure.note, saved.failures[i].note);
  }
  assert.equal(saved.approved_by, undefined);
  assert.equal(saved.current_attempt_id, undefined);
  assert.deepEqual(fs.readdirSync(x.out), []);
  assert.ok(task.verifyJournal(x.root, x.id).ok);
});

test('TX18 旧件封存后改字节、增删或替换为链接，查看即提示，审计退出失败，不动新结果', t => {
  const x = fixture(t);
  x.send(); x.deliver('旧一');
  x.move('failed', lead, '封存前');
  x.move('draft'); x.move('approved'); x.send(); x.deliver('新一'); x.receive();
  assert.ok(task.runVerify(x.root, x.id).ok);
  const prev = x.view().card.attempts[0];
  const dir = path.join(x.dir, 'attempts', prev.id, 'out');
  const old = path.join(dir, 'conclusion.md');
  const current = path.join(x.out, 'conclusion.md');
  const before = [x.card, x.journal, current, x.ledger].map(f => fs.readFileSync(f));
  const audit = () => task.auditWork(x.root, x.id);
  const cli = fileURLToPath(new URL('council.mjs', import.meta.url));
  const run = (...cmd) => spawnSync(process.execPath, [cli, 'task', ...cmd, '--root', x.root, '--id', x.id],
    { windowsHide: true, encoding: 'utf8' });
  assert.deepEqual(audit(), { ok: true, count: 1, issues: [] });
  assert.equal(run('audit').status, 0);
  fs.writeFileSync(old, '旧二');
  assert.ok(task.verifyJournal(x.root, x.id).ok);
  assert.equal(audit().ok, false);
  assert.equal(audit().issues[0].id, prev.id);
  assert.match(audit().issues[0].reason, /内容变化.*conclusion\.md/);
  const show = run('show');
  assert.equal(show.status, 0);
  assert.match(show.stdout, /封存核验失败/);
  assert.match(show.stdout, /conclusion\.md/);
  assert.equal(JSON.parse(run('show', '--json').stdout).archiveAudit.ok, false);
  assert.equal(run('audit').status, 2);
  fs.unlinkSync(old);
  assert.match(audit().issues[0].reason, /缺少/);
  fs.writeFileSync(old, '旧一');
  const extra = path.join(dir, '多出来的.txt');
  fs.writeFileSync(extra, '多余');
  assert.match(audit().issues[0].reason, /多出/);
  fs.unlinkSync(extra);
  const moved = path.join(x.root, '原件');
  fs.renameSync(dir, moved);
  fs.symlinkSync(moved, dir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(audit().ok, false);
  fs.unlinkSync(dir); fs.renameSync(moved, dir);
  assert.deepEqual(audit(), { ok: true, count: 1, issues: [] });
  assert.deepEqual([x.card, x.journal, current, x.ledger].map(f => fs.readFileSync(f)), before);
});

test('TX19 审计保留额外封存与原状。日志或本地记录不完整时不显示整体通过', t => {
  const x = fixture(t);
  const audit = () => task.auditWork(x.root, x.id);
  assert.deepEqual(audit(), { ok: true, count: 0, issues: [] });
  const extra = path.join(x.dir, 'attempts', '不明文件');
  fs.mkdirSync(path.dirname(extra));
  fs.writeFileSync(extra, '保留');
  assert.equal(audit().ok, false);
  assert.equal(fs.readFileSync(extra, 'utf8'), '保留');
  fs.unlinkSync(extra);
  cut(x.send, 'renameSync', a => a[1] === x.ledger);
  assert.ok(task.verifyJournal(x.root, x.id).ok);
  assert.equal(audit().ok, false);
  assert.ok(fs.existsSync(x.pending));
  x.recover();
  assert.equal(audit().ok, true);
  fs.appendFileSync(x.journal, '不完整');
  assert.equal(audit().ok, false);
  assert.match(audit().issues[0].reason, /日志/);
});

test('TX20 台账能解析但少行、低报、借用待派卡号或被旧备份覆盖，均不能多派一张', t => {
  const x = fixture(t, 11);
  const dispatch = n => task.transition(x.root, 'K' + n, 'dispatched', { by: lead });
  for (let i = 1; i <= 10; i++) dispatch(i);
  const original = read(x.ledger);
  const latest = () => task.readWork(x.root, 'K11');
  const before = latest();
  for (const change of [
    d => { d.cards = {}; },
    d => { delete d.cards.K1; },
    d => { d.cards.K5 = 0; },
    d => { d.cards.K11 = d.cards.K1; delete d.cards.K1; },
    d => { d.day = '2024-02-29'; },
  ]) {
    const draft = structuredClone(original);
    change(draft);
    const text = JSON.stringify(draft);
    fs.writeFileSync(x.ledger, text);
    bad('E_BUDGET_OVER_CAP', () => dispatch(11));
    assert.equal(fs.readFileSync(x.ledger, 'utf8'), text);
    assert.deepEqual(latest(), before);
    assert(!fs.existsSync(x.pending));
  }
  fs.writeFileSync(x.ledger, JSON.stringify(original));
  x.move('failed'); x.move('draft'); x.move('approved'); x.send();
  assert.deepEqual(read(x.ledger), original);
});

test('TX21 台账外的本日记录和只有账目没有卡的保守预留不能互相遮挡', t => {
  const x = fixture(t, 2);
  x.send();
  const first = read(x.ledger);
  const send = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  const preserve = text => {
    fs.writeFileSync(x.ledger, text);
    bad('E_BUDGET_OVER_CAP', send);
    assert.equal(fs.readFileSync(x.ledger, 'utf8'), text);
    assert.equal(task.readWork(x.root, 'K2').card.status, 'approved');
  };
  preserve(JSON.stringify({ day: first.day, cards: { other: 16.01 } }));
  preserve(JSON.stringify({ day: first.day, cards: { K2: 2, other: 15 } }));
  preserve(JSON.stringify({ day: first.day, cards: { K1: 1, other: 17 } }));
  fs.writeFileSync(x.ledger, JSON.stringify({ day: first.day, cards: { K1: 2, other: 16 } }));
  assert.equal(send(), 'dispatched');
  assert.deepEqual(read(x.ledger).cards, { K1: 2, K2: 2, other: 16 });
});

test('TX22 另卡已派发且日志或卡不完整时保留账目，不把损坏记录当作零', t => {
  const x = fixture(t, 2);
  x.send();
  const send = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  const ledger = fs.readFileSync(x.ledger);
  for (const f of [x.card, x.journal]) {
    const before = fs.readFileSync(f);
    fs.writeFileSync(f, '{');
    bad('E_BUDGET_OVER_CAP', send);
    assert.deepEqual(fs.readFileSync(x.ledger), ledger);
    assert.equal(fs.readFileSync(f, 'utf8'), '{');
    fs.writeFileSync(f, before);
    assert.equal(task.readWork(x.root, 'K2').card.status, 'approved');
  }
  assert.equal(send(), 'dispatched');
});

test('TX23 未派发的新卡不能借同名在账金额冲抵，孤立的额外预留不得被删掉', t => {
  const x = fixture(t, 2);
  x.send();
  const entry = read(x.ledger);
  const next = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  for (const same of [0, 0.1, 2]) {
    const text = JSON.stringify({ day: entry.day, cards: { ...entry.cards, K2: same } });
    fs.writeFileSync(x.ledger, text);
    bad('E_BUDGET_OVER_CAP', next);
    assert.equal(fs.readFileSync(x.ledger, 'utf8'), text);
  }
  fs.writeFileSync(x.ledger, JSON.stringify({ day: entry.day, cards: { ...entry.cards, other: 0.1 } }));
  next();
  assert.deepEqual(read(x.ledger).cards, { K1: 2, K2: 2, other: 0.1 });
});

test('TX24 只留任务卡或只留日志都不能把原预留当零，恢复原件后才能继续', t => {
  const x = fixture(t, 2);
  x.send();
  const next = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  const ledger = fs.readFileSync(x.ledger);
  for (const file of [x.card, x.journal]) {
    fs.renameSync(file, file + '.saved');
    bad('E_BUDGET_OVER_CAP', next);
    assert.deepEqual(fs.readFileSync(x.ledger), ledger);
    assert(!fs.existsSync(file));
    fs.renameSync(file + '.saved', file);
  }
  assert.equal(next(), 'dispatched');
});

test('TX25 本地跨日后旧派发不挤占新一天，后续重试只替换本日金额', t => {
  const x = fixture(t, 2);
  const DateClass = Date;
  const tomorrow = new DateClass();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(12, 0, 0, 0);
  x.send();
  const yesterday = read(x.ledger).day;
  try {
    globalThis.Date = class extends DateClass {
      constructor(...args) { super(...(args.length ? args : [+tomorrow])); }
      static now() { return +tomorrow; }
    };
    task.transition(x.root, 'K2', 'dispatched', { by: lead });
    const day = read(x.ledger).day;
    assert.notEqual(day, yesterday);
    assert.deepEqual(read(x.ledger).cards, { K2: 2 });
    x.move('failed'); x.move('draft'); x.move('approved'); x.send();
    assert.deepEqual(read(x.ledger), { day, cards: { K1: 2, K2: 2 } });
    assert.deepEqual(x.view().card.attempts.map(a => a.day), [yesterday, day]);
  } finally { globalThis.Date = DateClass; }
});

test('TX26 可读的卡片与日志只改了一个普通字段，同日派发也应停在未记账', t => {
  const x = fixture(t, 2);
  x.send();
  const next = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  const ledger = fs.readFileSync(x.ledger);
  for (const f of [x.card, x.journal]) {
    const previous = fs.readFileSync(f, 'utf8');
    if (f === x.card) {
      const value = JSON.parse(previous);
      value.question += '变化';
      fs.writeFileSync(f, JSON.stringify(value));
    } else {
      const rows = previous.trimEnd().split('\n').map(line => JSON.parse(line));
      rows[0].note = '变更后仍是合法 JSON';
      fs.writeFileSync(f, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    }
    bad('E_BUDGET_OVER_CAP', next);
    assert.deepEqual(fs.readFileSync(x.ledger), ledger);
    assert(!fs.existsSync(x.pending));
    fs.writeFileSync(f, previous);
  }
  assert.equal(next(), 'dispatched');
});

test('TX27 工作区有目录链接时不沿链接查卡或丢掉预留，普通无关目录可共存', t => {
  const x = fixture(t, 2);
  x.send();
  const next = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  const saved = path.join(x.root, '另存');
  const ledger = fs.readFileSync(x.ledger);
  fs.renameSync(x.dir, saved);
  fs.symlinkSync(saved, x.dir, process.platform === 'win32' ? 'junction' : 'dir');
  bad('E_BUDGET_OVER_CAP', next);
  assert.deepEqual(fs.readFileSync(x.ledger), ledger);
  fs.unlinkSync(x.dir);
  fs.renameSync(saved, x.dir);
  fs.mkdirSync(path.join(x.wd, '未放卡的目录'));
  assert.equal(next(), 'dispatched');
});

test('TX28 一次预留按同一份原始卡和日志核对，每个历史文件只读一次', t => {
  const x = fixture(t, 3);
  x.send();
  const next = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  const watched = [x.card, x.journal, ...['card.json', 'journal.jsonl'].map(f => path.join(x.wd, 'K3', f))];
  const reads = new Map(watched.map(file => [file, 0]));
  const normal = fs.readFileSync;
  try {
    fs.readFileSync = function (file, ...args) {
      if (reads.has(file)) reads.set(file, reads.get(file) + 1);
      return normal.call(this, file, ...args);
    };
    next();
  } finally { fs.readFileSync = normal; }
  assert.deepEqual([...reads.values()], [1, 1, 1, 1]);
  assert.deepEqual(read(x.ledger).cards, { K1: 2, K2: 2 });
});

test('TX29 不接受有多份硬链接的卡或日志，末尾半行不能在核对其他卡时自愈', t => {
  const x = fixture(t, 2);
  x.send();
  const next = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  const ledger = fs.readFileSync(x.ledger);
  const copy = path.join(x.root, '链接');
  for (const file of [x.card, x.journal]) {
    fs.linkSync(file, copy);
    bad('E_BUDGET_OVER_CAP', next);
    assert.deepEqual(fs.readFileSync(x.ledger), ledger);
    fs.unlinkSync(copy);
  }
  const original = fs.readFileSync(x.journal);
  fs.appendFileSync(x.journal, '{');
  const broken = fs.readFileSync(x.journal);
  bad('E_BUDGET_OVER_CAP', next);
  assert.deepEqual(fs.readFileSync(x.journal), broken);
  assert.deepEqual(fs.readFileSync(x.ledger), ledger);
  fs.writeFileSync(x.journal, original);
  assert.equal(next(), 'dispatched');
});

// Generate only synthetic, internally consistent earlier-format events.
// A separate compatibility test runs the actual earlier program unchanged.
function dispatchFixtureMode(x, mode) {
  const journal = fs.readFileSync(x.journal, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  const last = journal.at(-1);
  assert.equal(last.to, 'dispatched');
  delete last.sha;
  if (mode === undefined) delete last.mode;
  else last.mode = mode;
  last.sha = createHash('sha256').update(last.prev + JSON.stringify(last)).digest('hex');
  const card = read(x.card);
  card.journal_head = last.sha;
  fs.writeFileSync(x.card, JSON.stringify(card, null, 2));
  fs.writeFileSync(x.journal, journal.map(e => JSON.stringify(e)).join('\n') + '\n');
  assert(task.verifyJournal(x.root, x.id).ok);
}

test('TX30 旧版派发日志省略方式时按手工核对，保留原件并照算当日两元', t => {
  const x = fixture(t, 2);
  x.send();
  dispatchFixtureMode(x, undefined);
  assert(!Object.hasOwn(x.view().journal.at(-1), 'mode'));
  assert.equal(x.view().card.attempts[0].mode, 'manual');
  const before = x.view();
  const ledger = read(x.ledger);
  const next = () => task.transition(x.root, 'K2', 'dispatched', { by: lead });
  fs.writeFileSync(x.ledger, JSON.stringify({ day: ledger.day, cards: { K1: 2, other: 17 } }));
  bad('E_BUDGET_OVER_CAP', next);
  fs.writeFileSync(x.ledger, JSON.stringify(ledger));
  assert.equal(next(), 'dispatched');
  assert.deepEqual(read(x.ledger).cards, { K1: 2, K2: 2 });
  assert.deepEqual(x.view(), before);
});

test('TX31 日志明确写入空值、未知方式或与尝试不符，不能作为旧记录兼容', t => {
  for (const mode of [null, '', false, 'unknown', 'demo']) {
    const x = fixture(t, 2);
    x.send();
    dispatchFixtureMode(x, mode);
    const original = fs.readFileSync(x.ledger);
    bad('E_BUDGET_OVER_CAP', () => task.transition(x.root, 'K2', 'dispatched', { by: lead }));
    assert.deepEqual(fs.readFileSync(x.ledger), original);
    assert.equal(task.readWork(x.root, 'K2').card.status, 'approved');
  }
});

test('TX32 恢复旧账后把全部今日实派写回，再派下一张不会误拒或带回昨天金额', t => {
  const x = fixture(t, 4);
  const send = key => task.transition(x.root, key, 'dispatched', { by: lead });
  x.send(); send('K2');
  const day = read(x.ledger).day;
  const before = x.view();
  fs.writeFileSync(x.ledger, JSON.stringify({ day: '2024-02-29', cards: { yesterday: 17, K1: 1 } }));
  assert.equal(send('K3'), 'dispatched');
  assert.deepEqual(read(x.ledger), { day, cards: { K1: 2, K2: 2, K3: 2 } });
  assert.equal(send('K4'), 'dispatched');
  assert.deepEqual(read(x.ledger), { day, cards: { K1: 2, K2: 2, K3: 2, K4: 2 } });
  assert.deepEqual(x.view(), before);
});

test('TX33 恢复旧账时替换文件前后中断，恢复只写原有预留及本卡一次', t => {
  for (const after of [false, true]) {
    const x = fixture(t, 3);
    task.transition(x.root, 'K2', 'dispatched', { by: lead });
    const day = read(x.ledger).day;
    fs.writeFileSync(x.ledger, JSON.stringify({ day: '1899-01-01', cards: { old: 19.99 } }));
    cut(x.send, 'renameSync', args => args[1] === x.ledger, { after });
    assert(task.recoveryInfo(x.root, x.id));
    x.recover();
    oneDispatch(x);
    assert.deepEqual(read(x.ledger), { day, cards: { K1: 2, K2: 2 } });
    assert.equal(task.transition(x.root, 'K3', 'dispatched', { by: lead }), 'dispatched');
    assert.deepEqual(read(x.ledger).cards, { K1: 2, K2: 2, K3: 2 });
  }
});
