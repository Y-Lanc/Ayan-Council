// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

// All network traffic is stubbed. Never read workstation credentials or settings.
import test, { after, beforeEach } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-'));
const sample = fileURLToPath(new URL('./examples/demo-council/', import.meta.url));
const key = 'relay/sample-v3.1', model = key.slice(6);
const target = { provider: 'relay', model, baseUrl: 'https://relay.example/v1',
  apiType: 'openai-chat-completions', keyEnv: 'SAMPLE_RELAY_API_KEY' };
const seat = { name: 'author', provider: 'relay', provider_model: key };
const saved = { ...process.env }, fetch0 = globalThis.fetch;
process.env.COUNCIL_LINES = path.join(root, 'lines.json');
process.env.COUNCIL_PROVIDER_CONFIG = path.join(root, 'none.json');
process.env.COUNCIL_DROP_ROOT = path.join(root, 'drop');
delete process.env.COUNCIL_FAKE_MODEL;
delete process.env.COUNCIL_REVIEW_MODEL;
delete process.env.COUNCIL_PROJECT_ROOTS;
delete process.env.COUNCIL_RETALLY_TIMEOUT_MS;
const token = 'TEST-VALUE-FOR-STUB-ONLY';
process.env[target.keyEnv] = token;
const prefix = { direct: ['vendor-a/'], relay: ['vendor-b/'] };
const mapping = line => ({ _routePrefixes: prefix, [key]: line });
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const write = (f, data) => fs.writeFileSync(f, JSON.stringify(data));
const config = (line = target) => write(process.env.COUNCIL_LINES, mapping(line));
const digest = b => createHash('sha256').update(b).digest('hex');
const usage = { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 };
const message = v => ({ model, usage, choices: [{ finish_reason: 'stop', message: {
  role: 'assistant', content: JSON.stringify(v) } }] });
const q = '模拟通知，修订日为6月19日，印刷日期尚未确定。按原文核对修订日期，列明未决项。';
const answer = { conclusion: '修订日期为6月19日。', basis: [], unknowns: ['印刷日期'], next: '请向印厂核实印刷日期。' };
const wrong = { ...answer, conclusion: '无法核对修订日期：未提供任何材料，无法确认所述的6月19日修订日期是否属实。',
  unknowns: ['修订日期（题述为6月19日）缺乏材料佐证，无法核实', '印刷日期未确定'] };
const execution = { mode: 'live', input_per_million: 10, output_per_million: 30 };
const template = { id: 'B01', execution, seat, budget: { max_tokens: 5000, max_cny: 1 },
  question: q, acceptance: '按原文核对', materials: [] };
let calls, respond;
globalThis.fetch = async (url, opts) => {
  calls.push({ url, opts });
  const body = await respond();
  return { ok: true, status: 200, json: async () => body };
};
beforeEach(() => { config(); calls = []; respond = () => message(answer); });
after(() => {
  for (const k of ['COUNCIL_LINES', 'COUNCIL_PROVIDER_CONFIG', 'COUNCIL_DROP_ROOT', 'COUNCIL_FAKE_MODEL',
    'COUNCIL_REVIEW_MODEL', 'COUNCIL_PROJECT_ROOTS', 'COUNCIL_RETALLY_TIMEOUT_MS', target.keyEnv]) {
    if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k];
  }
  globalThis.fetch = fetch0;
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});
const task = await import('./lib/taskflow.mjs');
const { targetOf, confirmedTarget } = await import('./lib/task-route.mjs');
const { checkSeat } = await import('./lib/task-input.mjs');
const { classifyReply, prepareRequest } = await import('./lib/task-execution.mjs');
const { callModel } = await import('./lib/providers.mjs');
const { planText } = await import('./lib/task-guide.mjs');
const { bindProjectCard } = await import('./lib/task-source.mjs');
const project = await import('./lib/project/commands.mjs');
const { finish } = await import('./lib/run.mjs');
const { tick } = await import('./lib/trigger.mjs');
const { stageOf } = await import('./lib/pipeline.mjs');
const { reconcile } = await import('./lib/task-live.mjs');
const make = (over = {}, line = target) => prepareRequest({ ...template, ...over }, [], mapping(line));
const denies = (fn, code = 'E_ROUTE_RELAY') => assert.throws(fn, { code });

test('RT01 原生中转要求显式目标、预览、价格及单一 HTTPS 请求', async () => {
  checkSeat(seat);
  const plan = make({ acceptance: 'node council.mjs project verify --root ./internal' });
  assert.equal(plan.target.vendor, 'relay');
  assert.equal(plan.target.model, model);
  assert.equal(plan.target.keyEnv, target.keyEnv);
  assert(!plan.user.includes('internal'));
  assert.match(plan.system, /题面/);
  assert.match(planText(plan), /中转.*脱敏/);
  assert(planText(plan).includes(target.keyEnv));
  assert(!JSON.stringify(plan).includes(token));
  assert.equal(calls.length, 0);
  assert.equal(plan.rates.output_per_million, 30);
  assert(plan.estimated_cny > 0);
  const result = classifyReply(plan, await callModel({ taskPlan: plan }));
  assert.equal(result.state, 'ready');
  assert.equal(result.usage.estimated_cny, 0.0025);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, target.baseUrl + '/chat/completions');
  assert.equal(calls[0].opts.redirect, 'error');
  assert.equal(calls[0].opts.headers.authorization, 'Bearer ' + token);
  assert(!calls[0].opts.body.includes(token));
  assert.deepEqual(JSON.parse(calls[0].opts.body).messages, [{ role: 'system', content: plan.system }, { role: 'user', content: plan.user }]);
});

test('RT02 中转拒绝伪装、非标地址、错模型、明文凭据、未列明参数及停用席', () => {
  const plan = make();
  for (const baseUrl of ['http://relay.example/v1', 'https://127.0.0.1/v1', 'https://localhost/v1',
    'https://user@relay.example/v1', 'https://relay.example/path?key=1', 'https://relay.example/#',
    'https://relay.example/wrong/../v1', 'https://relay.example/%2f', 'https://relay.example/v1\\t',
    'https://relay.example/v1/', 'https://relay.example/v1\n', 'https://[::1]/v1', ['https://relay.example/v1']]) {
    denies(() => targetOf(seat, mapping({ ...target, baseUrl })), Array.isArray(baseUrl) ? 'E_ROUTE_EXCLUDED' : 'E_ROUTE_RELAY');
  }
  for (const patch of [{ provider: 'official' }, { keyEnv: 'PATH' }, { keyEnv: null }, { keyEnv: 'MY\nKEY' },
    { model: 'different' }, { apiType: 'anthropic-messages' }, { apiKey: 'bad' }, { headers: {} }]) {
    denies(() => confirmedTarget(plan, mapping({ ...target, ...patch })));
  }
  for (const provider of ['official', 'local']) denies(() => checkSeat({ ...seat, provider }));
  for (const provider_model of ['relay/', 'relay/../abc', 'relay/abc?x', 'ollama/x', 'direct/x']) {
    denies(() => checkSeat({ ...seat, provider_model }));
  }
  denies(() => targetOf(seat, mapping({ ...target, baseUrl: 'https://ark.volces.com/v1' })), 'E_ROUTE_EXCLUDED');
  assert.equal(calls.length, 0);
});

test('RT03 中转预算、拒绝缺价、对账同价且费用不作零', () => {
  for (const part of [{ input_per_million: 0 }, { output_per_million: undefined }, { input_per_million: -1 }]) {
    denies(() => make({ execution: { ...execution, ...part } }), 'E_CARD_INVALID');
  }
  denies(() => make({ budget: { max_tokens: 5000, max_cny: 0.000001 } }), 'E_BUDGET_OVER_CAP');
  const a = { id: 'try', mode: 'live', phase: 'unresolved', budget: template.budget, max_output_tokens: 900 };
  const settled = reconcile({ ...template, status: 'dispatched', attempts: [a], current_attempt_id: a.id, journal_head: 'head' },
    { attemptId: a.id, expectedHead: 'head', outcome: 'sent', evidence: '测试用量', inputTokens: 100, outputTokens: 50 });
  assert.equal(settled.usage.estimated_cny, 0.0025);
});

test('RT04 已知修订日不能因缺少单独附件被否定或同时列入未决', () => {
  const official = { provider: 'official', provider_model: 'zhipu-open/sample' };
  const plan = prepareRequest({ ...template, seat: official }, [], {
    'zhipu-open/sample': { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyEnv: 'ZHIPU_API_KEY' } });
  const evaluate = v => classifyReply(plan, { usage, text: JSON.stringify(v), finish: 'stop' });
  for (const v of [wrong, { ...answer, unknowns: wrong.unknowns }, { ...answer, conclusion: wrong.conclusion },
    { ...answer, unknowns: ['修订日期与印刷日期均未定'] }]) assert.equal(evaluate(v).state, 'failed');
  assert.equal(evaluate(answer).state, 'ready');
  assert.equal(evaluate({ ...answer, conclusion: '修订日为6月19日，印刷日无法确认。' }).state, 'ready');
});

function meeting() {
  const base = fs.mkdtempSync(path.join(root, 'review-')), scene = path.join(base, 'scene');
  fs.cpSync(sample, scene, { recursive: true });
  const f = rel => path.join(scene, rel);
  const run = async () => (await tick(base, { reviewModel: key })).find(x => x.event === 'E3');
  return { base, scene, f, run };
}
const good = { reviewer: 'review-1', verdict: 'pass', issues: [] };
test('RT05 中转审核在发出前绑定结论和票表，只有同一版能被门禁采信', async () => {
  const x = meeting();
  let before;
  respond = () => {
    before = fs.existsSync(x.f('review.json')) && read(x.f('review.json')).seats[0];
    return message(good);
  };
  const event = await x.run();
  assert.equal(event?.verdict, 'pass', event?.failed);
  const record = read(x.f('reviews/review-1.json'));
  for (const k of ['tally', 'conclusion']) {
    const sha = digest(fs.readFileSync(x.f(k + '.json')));
    assert.equal(record[k + '_sha256'], sha);
    assert.equal(before[k + '_sha256'], sha);
  }
  assert.equal(stageOf(x.scene).reviewPassed, true);
  await x.run();
  assert.equal(calls.length, 1);
  fs.appendFileSync(x.f('conclusion.json'), '\n');
  assert.equal(stageOf(x.scene).reviewPassed, false);
  await x.run();
  assert.equal(read(x.f('.trigger/gate.json')).can_finalize, false);
  assert.equal(calls.length, 1);
});

test('RT06 中转审核途中结论、票、输入、席位或元数据变化不落审核结果，仍记用量', async () => {
  for (const file of ['tally.json', 'conclusion.json', 'conclusion.md', 'votes/aa.json', 'candidates.json', 'review.json']) {
    const x = meeting();
    respond = () => {
      if (file === 'review.json') write(x.f(file), { seats: [{ name: 'review-1', model: key }] });
      else fs.appendFileSync(x.f(file), '\n');
      return message(good);
    };
    const event = await x.run();
    assert(event.failed, file);
    assert(!fs.existsSync(x.f('reviews/review-1.json')));
    assert(!fs.existsSync(x.f('issues.json')));
    const ledger = read(x.f('.trigger/spend.json'));
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].rejected, true);
    assert.equal(ledger[0].usage.total_tokens, 150);
  }
});

function projectTask(privacy = '中转') {
  const base = fs.mkdtempSync(path.join(root, 'tasks-'));
  const scenario = path.join(base, 'source'), projectDir = path.join(base, 'project-relay');
  fs.cpSync(sample, scenario, { recursive: true });
  finish(scenario, { chart: false });
  const actor = '模拟拟稿员';
  project.createProject({ parent: base, id: 'project-relay', title: '模拟展厅', goal: '核对通知', actor, privacy });
  project.linkDecision({ projectDir, id: 'D01', councilPath: scenario, specVersion: 'v1.14', candidate: 'K01', actor });
  project.addTask({ projectDir, title: q, acceptance: 'node council.mjs project verify --root ./internal',
    owner: '模拟负责人', actor, under: 'D01' });
  const id = 'R01', by = '复核甲';
  const draft = { id, status: 'draft', created_by: actor, created_at: '2026-12-01T12:00:00+08:00',
    materials: [], budget: template.budget, verify_commands: [], deliverable: { kind: 'conclusion+basis+unknowns+next' },
    seat, execution };
  const card = bindProjectCard(base, draft, { project: 'project-relay', task: 'T01' });
  task.createWork(base, card);
  const { plan, head } = task.previewDispatch(base, id);
  const show = () => task.readWork(base, id).card;
  task.transition(base, id, 'approved', { by, expectedHead: head, planSha256: plan.sha256 });
  const args = { by, expectedHead: show().journal_head, planSha256: plan.sha256, mode: 'live' };
  return { base, id, plan, show, args, send: (opts = {}) => task.executeWork(base, id, { ...args, ...opts }) };
}

test('RT07 项目来源、审批、换线拒发、实际请求、收件和交叉复核依次生效', async () => {
  const x = projectTask();
  assert(!x.plan.user.includes('internal'));
  await assert.rejects(x.send({ by: '复核乙' }), { code: 'E_NEED_APPROVAL' });
  for (const patch of [{ baseUrl: 'https://other.example/v1' }, { keyEnv: 'OTHER_API_KEY' },
    { model: 'other' }, { apiType: 'anthropic-messages' }]) {
    config({ ...target, ...patch });
    await assert.rejects(x.send(), e => ['E_STATE', 'E_ROUTE_RELAY'].includes(e.code));
    assert.equal(calls.length, 0);
    assert.equal(x.show().status, 'approved');
  }
  config();
  delete process.env[target.keyEnv];
  try { await assert.rejects(x.send(), { code: 'E_STATE' }); }
  finally { process.env[target.keyEnv] = token; }
  assert(!fs.existsSync(path.join(x.base, 'work/.budget-daily.json')));
  assert.equal((await x.send()).phase, 'ready');
  assert.equal((await x.send()).reused, true);
  assert.equal(calls.length, 1);
  assert.equal(x.show().attempts[0].usage.estimated_cny, 0.0025);
  assert.equal(x.show().attempts[0].target.vendor, 'relay');
  task.collectResult(x.base, x.id);
  assert(task.runVerify(x.base, x.id).ok);
  const c = task.previewCandidate(x.base, x.id);
  const apply = by => task.transition(x.base, x.id, 'applied', { by, expectedHead: c.head, candidateSha256: c.candidate.sha256 });
  denies(() => apply('复核甲'), 'E_NEED_APPLY_APPROVAL');
  apply('复核乙');
  assert.equal(x.show().status, 'applied');
  assert(!x.show().final);
  assert(!JSON.stringify(x.show()).includes(token));
  const d = task.previewDelivery(x.base, x.id, { version: '1.0.0' });
  denies(() => task.decideDelivery(x.base, x.id, { decision: 'accept', by: '复核乙', expectedHead: d.plan.head,
    proposalSha256: d.sha256, version: '1.0.0' }), 'E_NEED_FINAL_APPROVAL');
});

test('RT08 本机项目禁止中转，回件凭据、错误模型、网络中断和冲突用量不重发', async () => {
  denies(() => projectTask('本机'), 'E_ROUTE_PRIVACY');
  for (const fn of [() => message({ ...answer, conclusion: token }),
    () => ({ ...message(answer), model: 'other' }), () => { throw Error(token); },
    () => ({ ...message(answer), usage: { ...usage, total_tokens: 151 } })]) {
    const x = projectTask(), n = calls.length;
    respond = fn;
    assert(['unresolved', 'failed'].includes((await x.send()).phase));
    assert(!JSON.stringify(x.show()).includes(token));
    assert.equal((await x.send()).reused, true);
    assert.equal(calls.length, n + 1);
    assert.throws(() => task.collectResult(x.base, x.id));
  }
});

test('RT09 中转回件含明确的已知和待确认冲突时不能生成可验收成果', async () => {
  const x = projectTask();
  respond = () => message(wrong);
  assert.equal((await x.send()).phase, 'failed');
  assert.equal(x.show().attempts[0].usage.estimated_cny, 0.0025);
  assert.throws(() => task.collectResult(x.base, x.id));
  assert.equal(calls.length, 1);
});

test('RT10 数据冲突、缺年份及明确要求外部核实不套用简单摘录判断', async () => {
  const { dateConflict } = await import('./lib/task-facts.mjs');
  const v = { ...answer, unknowns: ['修订日期未确定'] };
  for (const question of ['修订日期是否为6月19日，需核实。', '如果修订日为6月19日会怎样？',
    '修订日为6月19日，请查证真实性。', '修订日为6月19日。另一个版本的修订日期为6月18日。']) {
    assert.equal(dateConflict({ question, materials: [] }, v), '');
  }
  assert.equal(dateConflict({ question: q, materials: [] }, { ...v, unknowns: ['修订日期的年份', '印刷日期'] }), '');
  assert(dateConflict({ question: '按原文摘录', materials: [{ text: '手册在6月19日修订。' }] }, v));
  assert(dateConflict({ question: '交付日为7月1日。', materials: [] }, { ...v, unknowns: ['交付日期待确认'] }));
});

test('RT11 结论与票表相同但审核期间改了候选文件，旧意见不能因重扫或并发而放行', async () => {
  const x = meeting();
  let release;
  respond = () => new Promise(resolve => { release = () => resolve(message(good)); });
  const first = x.run();
  assert(release);
  try {
    await x.run();
    assert.equal(calls.length, 1);
  } finally { release(); }
  assert.equal((await first).verdict, 'pass');
  assert(read(x.f('.trigger/gate.json')).can_finalize);
  fs.appendFileSync(x.f('candidates.json'), '\n');
  await x.run();
  assert(!read(x.f('.trigger/gate.json')).can_finalize);
  assert.equal(calls.length, 1);
});

test('RT12 审核席错配、摘要缺少或过期均在发出前截停，不认可错席及截断回复', async () => {
  for (const seat of [{ model: key }, { model: 'relay/different' }, { model: key, tally_sha256: '0'.repeat(64) }]) {
    const x = meeting();
    write(x.f('review.json'), { seats: [{ ...seat, name: 'review-1' }] });
    assert((await x.run()).failed);
    assert.equal(calls.length, 0);
  }
  const truncated = message(good);
  truncated.choices[0].finish_reason = 'length';
  for (const v of [{ ...message(good), model: 'other' }, truncated, message({ ...good, reviewer: 'other' }),
    message({ ...good, issues: [{ severity: 'high', problem: '不符', location: '票表', evidence: '证据' }] })]) {
    const x = meeting();
    respond = () => v;
    assert((await x.run()).failed);
    assert(!fs.existsSync(x.f('reviews/review-1.json')));
    assert(read(x.f('.trigger/spend.json'))[0].rejected);
  }
});

test('RT13 旧审核登记缺少结论或票表摘要时不把当前版本倒填成审核原件', async () => {
  const { collectReview } = await import('./lib/pipeline.mjs');
  const x = meeting(), from = x.f('incoming.txt');
  write(from, good);
  for (const field of ['conclusion_sha256', 'tally_sha256']) {
    const seat = { name: 'review-1', model: key,
      conclusion_sha256: digest(fs.readFileSync(x.f('conclusion.json'))),
      tally_sha256: digest(fs.readFileSync(x.f('tally.json'))) };
    delete seat[field];
    write(x.f('review.json'), { seats: [seat] });
    denies(() => collectReview(x.scene, { name: seat.name, from }), 'E_SHA_MISMATCH');
    assert(!fs.existsSync(x.f('reviews/review-1.json')));
    assert(!fs.existsSync(x.f('issues.json')));
  }
});

async function blindSetup(rounds = 2) {
  const { freeze } = await import('./lib/roster.mjs');
  const base = fs.mkdtempSync(path.join(root, 'auto-'));
  const topic = path.join(base, 'question.md');
  const rosterFile = path.join(base, 'roster-map.json');
  const map = mapping(target), roster = {};
  const lines = ['---', 'id: council-test-relay', 'mode: evaluate', 'privacy: 中转', 'question: 领取新版手册',
    'rounds: ' + rounds, 'threshold: "2/2"', 'created: 2026-12-29T15:30+08:00', 'seats:'];
  for (const s of ['aa', 'bb']) {
    const model = 'sample-' + s, pm = 'relay/' + model;
    map[pm] = { ...target, model };
    roster['relay/' + s] = { relay: pm };
    lines.push('  - seat: ' + s, '    model_key: relay/' + s, '    provider_model: ' + pm,
      '    route: relay', '    standing: true');
  }
  lines.push('---', '', '# 登记表', '', '新版为蓝色，旧版为黄色。', '');
  write(process.env.COUNCIL_LINES, map);
  write(rosterFile, roster);
  fs.writeFileSync(topic, lines.join('\n'));
  const { councilDir: scene } = freeze(topic, { rosterFile });
  const f = rel => path.join(scene, rel);
  const atRequest = [];
  respond = () => {
    const last = JSON.parse(calls.at(-1).opts.body);
    const file = f('evidence-snapshot/index.json');
    atRequest.push(fs.existsSync(file) ? read(file).rounds.map(r => r.key) : []);
    return { ...message({}), model: last.model, choices: [{ finish_reason: 'stop', message: {
      role: 'assistant', content: '选择蓝色封面。登记表明确新版为蓝色，旧版为黄色。若实物与登记不符，请先核对登记版本。'.repeat(2) } }] };
  };
  return { base, scene, f, atRequest };
}

test('RT14 自动盲答先拍第一轮快照再发出，原生投票、计票及独立审核均使用同一轮证据', async () => {
  const { openSeats } = await import('./lib/seat.mjs');
  const { collect } = await import('./lib/collect.mjs');
  const x = await blindSetup();
  await tick(x.base);
  await tick(x.base);
  assert.deepEqual(x.atRequest, [['r1'], ['r1']]);
  const before = read(x.f('evidence-snapshot/index.json')).rounds[0];
  assert.equal(before.files['packet.md'], digest(fs.readFileSync(x.f('packet.md'))));
  assert.deepEqual(read(x.f('host.json')).isolation.runs.r1, { aa: 'direct', bb: 'direct' });
  write(x.f('candidates.json'), { candidates: [
    { candidate_id: 'K01', title: '蓝色', summary: '领取蓝色手册' },
    { candidate_id: 'K02', title: '黄色', summary: '领取黄色手册' },
  ] });
  const opened = openSeats(x.scene, { mode: 'direct', round: 2 });
  for (const p of opened.plan) {
    const vote = { seat: p.seat, provider_model: 'relay/sample-' + p.seat, round: 2, packet_sha256: before.files['packet.md'],
      votes: ['K01','K02'].map(candidate_id => ({ candidate_id, recommend: candidate_id === 'K01',
        reason: '原件写明新版为蓝色。', falsifier: '若登记版本有误则重新判断。',
        evidence: [{ kind: 'file', ref: 'packet.md:24' }] })),
      preferred: 'K01', unresolved_fatal_objection: false };
    write(p.outPath, vote);
    collect(x.scene, { seat: p.seat, round: 2, from: p.outPath });
  }
  const { conclusion, detail } = finish(x.scene, { chart: false });
  assert.equal(conclusion.status, 'ok');
  assert.deepEqual(conclusion.passed, ['K01']);
  assert.deepEqual(detail.evidence_snapshot.rounds, ['r1', 'r2']);
  assert(!detail.evidence_snapshot.backfilled);
  assert.deepEqual(detail.evidence_snapshot.late, []);
  assert.deepEqual(detail.evidence_snapshot.missing, []);
  assert.deepEqual(read(x.f('evidence-snapshot/index.json')).rounds[0], before);
  respond = () => message(good);
  await tick(x.base, { reviewModel: key });
  assert(read(x.f('.trigger/gate.json')).can_finalize);
  assert.equal(calls.length, 3);
});

test('RT15 三轮会商分别在盲答和质证之前留证，重复扫描不覆盖任何快照', async () => {
  const x = await blindSetup(3);
  await tick(x.base);
  assert.deepEqual(x.atRequest, [['r1'], ['r1'], ['r1','r2'], ['r1','r2']]);
  const index = x.f('evidence-snapshot/index.json');
  const sha = digest(fs.readFileSync(index));
  await tick(x.base);
  await tick(x.base);
  assert.equal(calls.length, 4);
  assert.equal(digest(fs.readFileSync(index)), sha);
  assert(read(index).rounds.every(r => !r.late && !r.backfilled));
});

test('RT16 已有首轮快照损坏时不再请求其余席位，保留损坏文件等待复核', async () => {
  const x = await blindSetup();
  await tick(x.base, { maxCallsPerCouncil: 1 });
  assert.equal(calls.length, 1);
  const source = x.f('evidence-snapshot/r1/packet.md');
  fs.appendFileSync(source, '\n');
  const altered = digest(fs.readFileSync(source));
  const events = await tick(x.base, { maxCallsPerCouncil: 2 });
  assert.equal(calls.length, 1);
  assert(events.some(e => e.event === 'E1' && e.failed));
  assert.equal(digest(fs.readFileSync(source)), altered);
  assert(!fs.existsSync(x.f('raw/bb.r1.txt')));
});

test('RT17 已计票的缺卷场次不补发，零调用有空账本，重扫不破坏已有记录', async () => {
  const x = await blindSetup();
  const before = digest(fs.readFileSync(x.f('host.json')));
  write(x.f('tally.json'), {});
  const first = await tick(x.base);
  assert(!first.some(a => a.event === 'E1'));
  assert.equal(calls.length, 0);
  assert.equal(digest(fs.readFileSync(x.f('host.json'))), before);
  assert(!fs.existsSync(x.f('evidence-snapshot/index.json')));
  const file = x.f('.trigger/spend.json');
  assert.deepEqual(read(file), []);
  const kept = '[ { "event": "E3", "seat": "review-1" } ]\n';
  fs.writeFileSync(file, kept);
  await tick(x.base);
  assert.equal(fs.readFileSync(file, 'utf8'), kept);
  assert.equal(calls.length, 0);
});

test('RT18 中转盲答断线后按席登记失败，不加倍预算重发，也不把失败当已计费用量', async () => {
  const x = await blindSetup();
  respond = () => { throw Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }); };
  const actions = await tick(x.base);
  assert.equal(calls.length, 2);
  assert.equal(actions.filter(e => e.event === 'E1' && e.failed).length, 2);
  for (const s of ['aa', 'bb']) {
    assert(!fs.existsSync(x.f('raw/' + s + '.r1.txt')));
    assert.match(fs.readFileSync(x.f('raw/' + s + '.error.txt'), 'utf8'), /核对.*费用/);
  }
  await tick(x.base);
  assert.equal(calls.length, 2);
  const folder = x.f('.trigger/done');
  const marks = fs.readdirSync(folder).map(n => read(path.join(folder,n))).filter(r => r.event === 'E1');
  assert.equal(marks.length, 2);
  assert(marks.every(r => r.attempts === 1 && r.failed));
});

test('RT19 两次扫描同时看到同一席位时，中转盲答只发一份', async () => {
  const x = await blindSetup();
  const answer = respond;
  let release;
  respond = () => {
    const result = answer();
    if (release) return result;
    return new Promise(resolve => { release = () => resolve(result); });
  };
  const first = tick(x.base);
  assert(release);
  try {
    await tick(x.base);
  } finally {
    release();
    await first;
  }
  await tick(x.base);
  const models = calls.map(c => JSON.parse(c.opts.body).model).sort();
  assert.deepEqual(models, ['sample-aa', 'sample-bb']);
  assert.equal(read(x.f('.trigger/spend.json')).length, 2);
  for (const s of ['aa', 'bb']) assert(fs.existsSync(x.f('raw/' + s + '.r1.txt')));
});

test('RT20 自动审核两处材料摘要一起丢失或置空时不能按历史手工记录放行', async () => {
  for (const value of [undefined, null, '']) {
    const x = meeting();
    respond = () => message(good);
    assert.equal((await x.run()).verdict, 'pass');
    const meta = read(x.f('review.json')), r = read(x.f('reviews/review-1.json'));
    meta.seats[0].materials_sha256 = value;
    r.materials_sha256 = value;
    write(x.f('review.json'), meta);
    write(x.f('reviews/review-1.json'), r);
    assert(!stageOf(x.scene).reviewPassed);
    const before = calls.length;
    await x.run();
    assert(!read(x.f('.trigger/gate.json')).can_finalize);
    assert.equal(calls.length, before);
  }
});

test('RT21 旧自动审核漏了整套材料摘要，不能直接收卷或重发请求补摘要', async () => {
  const { collectReview, snapshotReview } = await import('./lib/pipeline.mjs');
  for (const info of ['seat', 'meta', 'legacy']) {
    const x = meeting();
    const { conclusion_sha256, tally_sha256 } = snapshotReview(x.scene).binding;
    const seat = { name:'review-1', model:key, conclusion_sha256, tally_sha256 };
    const meta = { seats:[seat] };
    if (info === 'seat') seat.opened_by = 'trigger';
    if (info === 'meta') meta.opened_by = 'trigger';
    if (info === 'legacy') seat.outPath = '（触发器直调）';
    write(x.f('review.json'), meta);
    write(x.f('incoming.json'), good);
    denies(() => collectReview(x.scene, { name:seat.name, from:x.f('incoming.json') }), 'E_SHA_MISMATCH');
    assert((await x.run()).failed);
    assert.equal(calls.length, 0);
    assert.deepEqual(read(x.f('review.json')), meta);
    assert(!fs.existsSync(x.f('reviews/review-1.json')));
  }
});

test('RT22 未带材料摘要的既有手工审核按其原有两项摘要核验，旧自动席不得降级', async () => {
  const { collectReview, snapshotReview } = await import('./lib/pipeline.mjs');
  const x = meeting();
  const { conclusion_sha256, tally_sha256 } = snapshotReview(x.scene).binding;
  const seat = { name:'review-1', model:key, conclusion_sha256, tally_sha256, same_model_seats: [] };
  write(x.f('review.json'), { seats:[seat] });
  write(x.f('incoming.json'), good);
  collectReview(x.scene, { name:seat.name, from:x.f('incoming.json') });
  assert(stageOf(x.scene).reviewPassed);
  fs.appendFileSync(x.f('conclusion.json'), '\n');
  assert(!stageOf(x.scene).reviewPassed);
  assert.equal(calls.length, 0);
});

test('RT23 收件文件所属席决定审核类型，不能因回件自报另一署名降级', async () => {
  const x = meeting();
  respond = () => message(good);
  assert.equal((await x.run()).verdict, 'pass');
  const meta = read(x.f('review.json')), response = read(x.f('reviews/review-1.json'));
  delete meta.seats[0].materials_sha256;
  delete response.materials_sha256;
  response.reviewer = 'review-elsewhere';
  write(x.f('review.json'), meta);
  write(x.f('reviews/review-1.json'), response);
  assert(!stageOf(x.scene).reviewPassed);
  await x.run();
  assert(!read(x.f('.trigger/gate.json')).can_finalize);
  assert.equal(calls.length, 1);
});

test('RT24 自动接手未交卷的旧手工席，发送前的材料与自动来源必须一并保留', async () => {
  const { snapshotReview } = await import('./lib/pipeline.mjs');
  const x = meeting();
  const { conclusion_sha256, tally_sha256 } = snapshotReview(x.scene).binding;
  const seat = { name:'review-1', model:key, conclusion_sha256, tally_sha256, same_model_seats: [] };
  write(x.f('review.json'), { seats:[seat] });
  respond = () => {
    const registered = read(x.f('review.json')).seats[0];
    assert.equal(registered.opened_by, 'trigger');
    assert(registered.materials_sha256);
    return message(good);
  };
  assert.equal((await x.run()).verdict, 'pass');
  assert(stageOf(x.scene).reviewPassed);
  assert.equal(calls.length, 1);
});
