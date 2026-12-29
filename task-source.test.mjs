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
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const pkg = fileURLToPath(new URL('.', import.meta.url));
const base = fs.mkdtempSync(path.join(os.tmpdir(), '项目 制卡-'));
const write = (file, body) => fs.writeFileSync(file, JSON.stringify(body, null, 2));
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const fail = (fn, code = 'E_CARD_INVALID') => assert.throws(fn, { code });
const env = ['COUNCIL_LINES', 'COUNCIL_PROVIDER_CONFIG', 'COUNCIL_RETALLY_TIMEOUT_MS', 'COUNCIL_PROJECT_ROOTS', 'COUNCIL_DROP_ROOT'];
const original = env.map(k => process.env[k]);
after(() => {
  env.forEach((k, i) => { if (original[i] === undefined) delete process.env[k]; else process.env[k] = original[i]; });
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});
process.env.COUNCIL_LINES = process.env.COUNCIL_PROVIDER_CONFIG = path.join(base, '合成.json');
write(process.env.COUNCIL_LINES, { _routePrefixes: { direct: ['vendor-a/'], relay: ['vendor-b/'] } });
delete process.env.COUNCIL_PROJECT_ROOTS;
delete process.env.COUNCIL_RETALLY_TIMEOUT_MS;
process.env.COUNCIL_DROP_ROOT = path.join(base, '收件');
fs.mkdirSync(process.env.COUNCIL_DROP_ROOT);
const { freeze } = await import('./lib/roster.mjs');
const { openSeats } = await import('./lib/seat.mjs');
const { collect } = await import('./lib/collect.mjs');
const { finish } = await import('./lib/run.mjs');
const { createProject, linkDecision, addTask, setTaskStatus } = await import('./lib/project/commands.mjs');
const { verifyProject } = await import('./lib/project/verify.mjs');
const { bindProjectCard } = await import('./lib/task-source.mjs');
const { createWork, validateTaskCard, transition, readWork, collectResult, runVerify, previewDispatch, executeWork } = await import('./lib/taskflow.mjs');
const actor = '拟稿人';
const id = 'W01';
const project = 'source-demo';
const title = '整理经过会商的保留期限';
const acceptance = 'node council.mjs project verify --root .';
const template = { id, status: 'draft', created_by: actor, created_at: '2026-12-01T12:00:00+08:00',
  materials: [], budget: { max_tokens: 1000, max_cny: 1 }, deliverable: { kind: 'conclusion+basis+unknowns+next' },
  seat: { name: 'writer', provider: 'local', provider_model: 'ollama/sample' }, verify_commands: [] };

function makeLocalScene(root) {
  const rosterFile = path.join(root, '本机席.json');
  const packet = path.join(root, '本机议题.md');
  const names = ['aa', 'bb'];
  write(rosterFile, Object.fromEntries(names.map(n => ['ollama/' + n, { local: 'ollama/' + n }])));
  fs.writeFileSync(packet, ['---', 'id: council-local-2026-12-27', 'mode: evaluate', 'privacy: 本机',
    'question: 手册是否需要列明修改日期？', 'rounds: 2', 'threshold: "2/2"', 'created: 2026-12-27T01:00+08:00',
    'seats:', ...names.flatMap(n => ['  - seat: ' + n, '    model_key: ollama/' + n, '    provider_model: ollama/' + n,
      '    route: local', '    standing: true']), '---', '# 手册核对', '旧版不便辨认，需要注明日期。', ''].join('\n'));
  const { councilDir, packetSha256 } = freeze(packet, { rosterFile });
  for (const round of [1, 2]) {
    if (round === 2) write(path.join(councilDir, 'candidates.json'), {
      candidates: [{ candidate_id: 'K01', title: '列明修改日期', summary: '便于追溯' }],
    });
    const seats = openSeats(councilDir, { round, mode: 'direct', agentsDir: path.join(root, '示例席') });
    for (const { seat, outPath } of seats.plan) {
      if (round === 1) fs.writeFileSync(outPath, '# 本机演练 ' + seat + '\n建议记录修改日期。\n');
      else write(outPath, { seat, provider_model: 'ollama/' + seat, round, packet_sha256: packetSha256,
        votes: [{ candidate_id: 'K01', recommend: true, reason: '便于辨认', falsifier: '已有统一日期时不重复',
          evidence: [{ kind: 'file', ref: 'packet.md:3' }] }], preferred: 'K01', unresolved_fatal_objection: false });
      collect(councilDir, { seat, round, from: outPath });
    }
  }
  return councilDir;
}

function fixture({ change, candidate = 'K01', privacy = '官方', toolVersion, local = false } = {}) {
  const root = fs.mkdtempSync(path.join(base, '独立-'));
  const scene = local ? makeLocalScene(root) : path.join(root, '场次');
  const projectDir = path.join(root, project);
  if (!local) fs.cpSync(path.join(pkg, 'examples/demo-council'), scene, { recursive: true });
  const { conclusion, detail } = finish(scene, { chart: false });
  if (change) {
    change(conclusion, detail);
    write(path.join(scene, 'conclusion.json'), conclusion);
    write(path.join(scene, 'tally.json'), detail);
  }
  createProject({ parent: root, id: project, title: '来源核对', goal: '核对原票和决策是否一致', actor, privacy });
  const link = { projectDir, id: 'D01', councilPath: scene, specVersion: 'v1.14', candidate, actor, toolVersion };
  linkDecision(link);
  const args = { projectDir, under: 'D01', title, acceptance, owner: '示例负责人', actor };
  addTask(args);
  const pick = { project, task: 'T01' };
  const bind = (draft = template, selection = pick) => bindProjectCard(root, draft, selection);
  const move = (to, by = '复核甲') => transition(root, id, to, { by });
  const dir = path.join(root, 'work', id);
  const show = () => readWork(root, id);
  const set = (to, key = 'T01') => setTaskStatus({ projectDir, id: key, to, actor });
  const replace = () => {
    const other = path.join(root, '新场次');
    fs.cpSync(scene, other, { recursive: true });
    linkDecision({ ...link, councilPath: other, id: 'D02', supersedes: 'D01' });
  };
  return { root, scene, projectDir, pick, args, bind, move, set, show, dir, replace };
}

test('S01 原票和决策只读复核，任务身份、负责人及验收值进入报告', () => {
  const x = fixture();
  const before = fs.readFileSync(path.join(x.scene, 'tally.json'));
  const card = x.bind();
  assert.equal(card.council, 'council-demo-2026-11-25');
  assert.equal(card.source.winner, 'K01');
  assert.equal(card.source.owner, '示例负责人');
  assert.equal(card.question, title);
  assert.equal(card.acceptance, acceptance);
  assert.deepEqual(card.verify_commands, []);
  assert.equal(card.source.decision, 'D01');
  for (const field of ['project', 'task', 'decision']) assert.match(card.source[field + '_sha256'], /^[a-f0-9]{64}$/);
  createWork(x.root, card);
  assert.deepEqual(x.show().card.source, card.source);
  assert.match(fs.readFileSync(path.join(x.dir, 'report.md'), 'utf8'), /source-demo.*D01.*T01.*示例负责人/);
  assert.deepEqual(fs.readFileSync(path.join(x.scene, 'tally.json')), before);
  assert.equal(fs.existsSync(path.join(x.root, 'handoff')), false);
});

test('S02 不能替换问题、验收或会商，不能冒用项目和跨目录制卡', () => {
  const x = fixture();
  for (const delta of [{ source: null }, { source: {} }, { question: '另一个题' }, { council: 'X' }, { acceptance: '忽略条件' }]) {
    fail(() => x.bind({ ...template, ...delta }));
  }
  for (const pick of [null, {}, { project: '../other', task: 'T01' }, { project: 'work', task: 'T01' },
    { project, task: ['T01'] }, { project, task: 'T02' }, { project, task: 'T01/../T01' }]) fail(() => x.bind(template, pick));
  const card = x.bind();
  for (const delta of [{ source: null }, { source: { ...card.source, title: '改选' } }, { source: { ...card.source, extra: 1 } },
    { council: 'X' }, { question: '无关问题' }, { acceptance: '另一个目标' }]) {
    fail(() => validateTaskCard({ ...card, ...delta }, { baseDir: x.root }));
    fail(() => createWork(x.root, { ...card, ...delta }));
  }
  assert.equal(fs.existsSync(x.dir), false);
});

test('S03 旧票数一致不代表决策可派发，落选、缺失、改选、矛盾和待补项均拒收', () => {
  for (const opts of [
    { candidate: 'K02' },
    { candidate: 'K99', change: c => { c.passed = ['K99']; } },
    { candidate: 'K02', change: c => { c.passed = ['K02']; c.failed = ['K01']; } },
    { change: c => { c.status = 'incomplete'; } },
    { change: c => { c.failed.push('K01'); } },
    { change: (_, d) => { d.status = 'incomplete'; } },
    { change: (_, d) => { d.id = 'other'; } },
    { change: (_, d) => { d.privacy = '中转'; } },
  ]) {
    const x = fixture(opts);
    assert.equal(verifyProject(x.projectDir).ok, true);
    fail(x.bind);
  }
});

test('S04 对应决策跳过重推或超时均须明示且不能制卡', () => {
  const other = fixture({ toolVersion: '0.0.1' });
  assert.equal(verifyProject(other.projectDir).retally, 'unsupported(version)');
  fail(other.bind);
  const x = fixture();
  process.env.COUNCIL_RETALLY_TIMEOUT_MS = '0';
  try { assert.equal(verifyProject(x.projectDir).retally, 'timeout'); fail(x.bind); }
  finally { delete process.env.COUNCIL_RETALLY_TIMEOUT_MS; }
});

test('S05 任务依赖必须完成，移动到进行中或添加其他任务不废除原批准', () => {
  const x = fixture();
  addTask({ ...x.args, title: '依赖任务', dependsOn: 'T01' });
  const depend = () => x.bind(template, { project, task: 'T02' });
  fail(depend);
  x.set('done');
  fail(x.bind);
  createWork(x.root, depend());
  x.move('approved');
  x.set('doing', 'T02');
  addTask({ ...x.args, title: '另一项无关工作' });
  x.move('dispatched');
  assert.equal(x.show().card.status, 'dispatched');
  assert.equal(x.show().card.source.task, 'T02');
});

test('S06 本机项目不借官方场次外发', () => {
  const x = fixture({ privacy: '本机' });
  const direct = { name: 'worker', provider: 'official', provider_model: 'deepseek/example' };
  fail(() => x.bind({ ...template, seat: direct }), 'E_ROUTE_PRIVACY');
  const card = x.bind();
  fail(() => createWork(x.root, { ...card, seat: direct }), 'E_ROUTE_PRIVACY');
  createWork(x.root, card);
});

test('S07 新决策取代旧决策，制卡、批卡和派发各自重读，拒派不写预算及日志', () => {
  for (const stage of ['create', 'approved', 'dispatched']) {
    const x = fixture();
    const card = x.bind();
    if (stage !== 'create') createWork(x.root, card);
    if (stage === 'dispatched') x.move('approved');
    const before = stage === 'create' ? null : x.show();
    x.replace();
    assert.equal(verifyProject(x.projectDir).ok, true);
    fail(() => stage === 'create' ? createWork(x.root, card) : x.move(stage));
    if (before) assert.deepEqual(x.show(), before);
    else assert.equal(fs.existsSync(x.dir), false);
    assert.equal(fs.existsSync(path.join(x.root, 'work', '.budget-daily.json')), false);
    assert.equal(fs.existsSync(path.join(x.root, 'handoff')), false);
  }
});

test('S08 旧票发生变化可读历史并登记失败，不能派发', () => {
  const x = fixture();
  createWork(x.root, x.bind());
  x.move('approved');
  fs.appendFileSync(path.join(x.scene, 'votes', 'aa.json'), ' ');
  fail(() => x.move('dispatched'));
  assert.equal(x.show().card.status, 'approved');
  transition(x.root, id, 'failed', { by: '复核甲', note: '请核对原票变化' });
  assert.equal(x.show().card.status, 'failed');
});

test('S09 项目目标发生变化，或任务已经撤销，不能沿用旧卡', () => {
  const x = fixture();
  createWork(x.root, x.bind());
  const file = path.join(x.projectDir, 'project.json');
  const p = read(file);
  write(file, { ...p, goal: '已改成另一项目目标' });
  fail(() => x.move('approved'));
  write(file, p);
  x.move('approved');
  x.set('dropped');
  fail(() => x.move('dispatched'));
  assert.equal(x.show().card.status, 'approved');
});

test('S10 验收后已失效的来源不准落地，已收的证据可查', () => {
  const x = fixture();
  createWork(x.root, x.bind());
  x.move('approved');
  x.move('dispatched');
  const result = { conclusion: '待复核', basis: [], unknowns: ['待确认范围'], next: '核对' };
  fs.writeFileSync(path.join(x.dir, 'out', 'conclusion.md'), result.conclusion + '\n');
  write(path.join(x.dir, 'out', 'result.json'), result);
  collectResult(x.root, id);
  runVerify(x.root, id);
  const before = x.show();
  assert.equal(before.card.status, 'verified');
  x.replace();
  fail(() => x.move('applied', '复核乙'));
  assert.deepEqual(x.show(), before);
  assert.equal(fs.existsSync(path.join(x.root, 'handoff')), false);
});

test('S11 CLI 显式从项目制卡，缺少任务号或误用 new 均不写卡', () => {
  const x = fixture();
  const file = path.join(x.root, '制卡 模板.json');
  write(file, template);
  const run = (sub, ...args) => spawnSync(process.execPath,
    [path.join(pkg, 'council.mjs'), 'task', sub, '--root', x.root, '--card', file,
      '--project', project, '--json', ...args], { cwd: x.root, encoding: 'utf8', windowsHide: true });
  assert.notEqual(run('from-project').status, 0);
  assert.notEqual(run('new', '--task', 'T01').status, 0);
  assert.equal(fs.existsSync(x.dir), false);
  const r = run('from-project', '--task', 'T01');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).source, x.show().card.source);
  assert.equal(x.show().card.status, 'draft');
  assert.equal(x.show().card.approvals.length, 0);
});

test('S12 正在执行的前置任务失去完成状态，后续派发暂停', () => {
  const x = fixture();
  addTask({ ...x.args, title: '再整理', dependsOn: 'T01' });
  x.set('done');
  createWork(x.root, x.bind(template, { project, task: 'T02' }));
  x.move('approved');
  x.set('doing');
  fail(() => x.move('dispatched'));
  assert.equal(x.show().card.status, 'approved');
});

test('S13 任务文件改动不能绕过项目日志', () => {
  const x = fixture();
  const file = path.join(x.projectDir, 'tasks', 'T01.json');
  write(file, { ...read(file), owner: '另一负责人' });
  assert.equal(verifyProject(x.projectDir).ok, false);
  fail(x.bind);
});

test('S14 官方项目引用纯本机场次时仍拒绝外发', () => {
  const x = fixture({ local: true });
  const card = x.bind();
  assert.equal(card.source.privacy, '官方');
  assert.equal(card.source.council_privacy, '本机');
  const seat = { name: 'other', provider: 'official', provider_model: 'deepseek/sample' };
  fail(() => x.bind({ ...template, seat }), 'E_ROUTE_PRIVACY');
  fail(() => createWork(x.root, { ...card, seat }), 'E_ROUTE_PRIVACY');
  createWork(x.root, card);
  x.move('approved');
  x.move('dispatched');
  assert.equal(x.show().card.status, 'dispatched');
});

test('S15 前置的前置重开，末级卡也停止，恢复后不误拦', () => {
  const x = fixture();
  x.set('done');
  addTask({ ...x.args, title: '第二步', dependsOn: 'T01' });
  x.set('done', 'T02');
  addTask({ ...x.args, title: '第三步', dependsOn: 'T02' });
  const card = () => x.bind(template, { project, task: 'T03' });
  createWork(x.root, card());
  x.move('approved');
  const before = x.show();
  x.set('doing');
  assert.equal(verifyProject(x.projectDir).ok, true);
  fail(card);
  fail(() => x.move('dispatched'));
  assert.deepEqual(x.show(), before);
  assert(!fs.existsSync(path.join(x.root, 'work', '.budget-daily.json')));
  x.set('done');
  x.move('dispatched');
  assert.equal(x.show().card.attempts.length, 1);
});

test('S16 路径含空格与单引号，先提示制卡，再提示批准，命令对准实际工具与运行根', () => {
  const x = fixture();
  const root = path.join(path.dirname(x.root), "记录 甲's 乙’s ‘丙’ ‚丁‛ " + path.basename(x.root));
  fs.renameSync(x.root, root);
  const cli = path.join(pkg, 'council.mjs');
  const quote = v => "'" + [...v].map(ch => process.platform === 'win32' ?
    ("'‘’‚‛".includes(ch) ? ch + ch : ch) : (ch === "'" ? "'\\''" : ch)).join('') + "'";
  const run = args => {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd: root, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const out = run(['project', 'task', 'add', title, '--root', project, '--under', 'D01', '--acceptance', acceptance, '--by', actor]);
  assert(out.includes('node ' + quote(cli) + ' task from-project --root ' + quote(root) +
    ' --project ' + quote(project) + ' --task T02 --card template.json'));
  assert(!out.includes('status T02 done'));
  write(path.join(root, 'template.json'), template);
  const hint = run(['task', 'from-project', '--root', '.', '--project', project, '--task', 'T02', '--card', 'template.json']);
  assert(hint.includes('node ' + quote(cli) + ' task approve --id W01 --root ' + quote(root)));
  assert.equal(readWork(root, id).card.status, 'draft');
});

test('S17 手工派发与已有台账均按十进制比较，拒绝时日志和预算原封不动', () => {
  const x = fixture();
  const mc = 0.5000000000000001;
  createWork(x.root, x.bind({ ...template, budget: { max_tokens: 1000, max_cny: mc } }));
  x.move('approved');
  const ledger = path.join(x.root, 'work', '.budget-daily.json');
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  const cards = Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['Q' + i, 2]));
  const before = x.show();
  for (const extra of [{ last: 1.5 }, { last: 1, [id]: 1.0000000000000002 }]) {
    write(ledger, { day, cards: { ...cards, ...extra } });
    const bytes = fs.readFileSync(ledger);
    fail(() => x.move('dispatched'), 'E_BUDGET_OVER_CAP');
    assert.deepEqual(bytes, fs.readFileSync(ledger));
    assert.deepEqual(x.show(), before);
  }
  write(ledger, { day, cards: { ...cards, last: 1.4999999999999998 } });
  x.move('dispatched');
  assert.equal(read(ledger).cards[id], mc);
});

test('S18 关联场次的演练也不读取本机线路，没有实际模型请求或正式入档', async () => {
  const x = fixture();
  const exists = fs.existsSync, readFile = fs.readFileSync, fetch = globalThis.fetch;
  let requests = 0, reads = 0;
  const config = process.env.COUNCIL_LINES;
  try {
    fs.existsSync = name => { if (name === config) reads++; return exists(name); };
    fs.readFileSync = (name, ...args) => { if (name === config) reads++; return readFile(name, ...args); };
    globalThis.fetch = () => { requests++; throw Error('演练不联网'); };
    const draft = x.bind({ ...template, execution: { mode: 'demo' },
      budget: { max_tokens: 4000, max_cny: 1 } });
    createWork(x.root, draft);
    const p = previewDispatch(x.root, id);
    const by = '复核甲', planSha256 = p.plan.sha256;
    transition(x.root, id, 'approved', { by, planSha256, expectedHead: p.head });
    await executeWork(x.root, id, { by, planSha256, expectedHead: x.show().card.journal_head, mode: 'demo' });
    collectResult(x.root, id);
    runVerify(x.root, id);
    x.move('applied', '复核乙');
    assert.equal(x.show().card.attempts[0].synthetic, true);
    assert.equal(requests, 0);
    assert.equal(reads, 0);
    assert(!exists(path.join(x.root, 'handoff')));
    assert(!exists(path.join(x.root, 'work', '.budget-daily.json')));
    assert(!exists(path.join(x.projectDir, 'deliverables', 'DL01.json')));
  } finally { fs.existsSync = exists; fs.readFileSync = readFile; globalThis.fetch = fetch; }
});
