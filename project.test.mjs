// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 2.0 M0 回归：项目档案层 schema/verify/证书。依据签收员《1A验收标准-v1》：
// 正向样例（DoD-2）+ 18 条反例（4.4 表，一条一个用例）+ 零依赖断言（R30）+ 样例场次挂接（DoD-4）。
// 全部离线：会商场次用 COUNCIL_FAKE_MODEL 直调生成（不烧真线路）。
import { once as onServerEvent } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildCert } from './lib/project/cert.mjs';
import { appendLog, parseLines } from './lib/project/logchain.mjs';
import { evDecisionLink, evTaskAdd, evTaskStatus, evMilestoneAdd, evDeliverableAdd } from './lib/project/events.mjs';
import { DECISION_MAKER } from './lib/project/commands.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, 'council.mjs');
import { stableStringify } from './lib/project/cert.mjs';
const r16Self = (cert) => { const c = { ...cert }; delete c.self_sha256; return crypto.createHash('sha256').update(stableStringify(c)).digest('hex'); };

const SELF_VERSION = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;

const run = (args, env = {}) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status ?? e.code, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
};
// 收尾清理：临时目录偶尔被别的进程占着（杀毒、索引）一时删不掉——重试几次，仍删不掉就留着（系统会清）。
// 收尾钩子一抛异常，一条明明跑过的用例就会被判失败，交付门禁被 leftover 误伤（2026-11-28 实踩：交付副本首跑挂了 1 条，没能复现）。
const rmQuiet = (p) => {
  for (let i = 0; i < 6; i++) {
    try { fs.rmSync(p, { recursive: true, force: true }); return; } catch { Atomics.wait(new Int32Array(4), 0, 0, 80); }
  }
};

// ── 离线生成一场真实会商（票从原文重推、快照、结论全真）──────────────
const FAKE_BALLOT = (seat, pm) => JSON.stringify({
  seat, provider_model: pm, round: 2, packet_sha256: 'PACKET_SHA',
  votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
  preferred: 'K01', unresolved_fatal_objection: false,
});

function makeCouncil(t, { review = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-2m0-'));
  t.after(() => rmQuiet(root));
  const packetDir = path.join(root, 'pkt');
  fs.mkdirSync(packetDir, { recursive: true });
  fs.writeFileSync(path.join(packetDir, 'packet.md'), [
    '---',
    'id: council-test-m0',
    'mode: evaluate',
    'privacy: 中转',
    'question: 测试议题',
    'rounds: 2',
    'threshold: "2/2"',
    `created: 2026-11-28T10:00+08:00`,
    'seats:',
    '  - seat: aa',
    '    model_key: test/x-1',
    '    provider_model: relay/x-1',
    '    route: relay',
    '    standing: true',
    '  - seat: bb',
    '    model_key: test/x-2',
    '    provider_model: relay/x-2',
    '    route: relay',
    '    standing: true',
    '---',
    '# 测试议题',
    '',
    '第一行。',
    '第二行。',
    '第三行。',
  ].join('\n'));
  const rosterFile = path.join(root, 'roster.local.json');
  fs.writeFileSync(rosterFile, JSON.stringify({ 'test/x-1': { relay: 'relay/x-1' }, 'test/x-2': { relay: 'relay/x-2' } }));
  const env = { COUNCIL_DROP_ROOT: path.join(root, 'drop'), COUNCIL_PROVIDER_CONFIG: 'C:/nonexistent', COUNCIL_LINES: 'C:/nonexistent', COUNCIL_FAKE_MODEL: JSON.stringify({ 'relay/x-1': '# aa\n立场：A', 'relay/x-2': '# bb\n立场：B' }) };
  const fz = run(['freeze', path.join(packetDir, 'packet.md'), '--roster', rosterFile, '--by', '签收员'], env);
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(packetDir, 'council-test-m0');
  // 第 1 轮盲答（direct + fake）
  const r1 = run(['seat', cdir, '--round', '1', '--mode', 'direct', '--timeout', '30'], env);
  assert.equal(r1.code, 0, r1.err || r1.out);
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  // 第 2 轮投票：fake 模型直接回「真选票 JSON」（packet sha 用冻结后的真值），
  // 投票轮 collect 会 validateBallot(extractJson(...))，喂非 JSON 文本会 E_PARSE。
  const roster = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8'));
  const ballots = {};
  for (const s of ['aa', 'bb']) ballots[roster.seats[s].provider_model] = FAKE_BALLOT(s, roster.seats[s].provider_model).replace('PACKET_SHA', roster.packet_sha256);
  const env2 = { ...env, COUNCIL_FAKE_MODEL: JSON.stringify(ballots) };
  const r2 = run(['seat', cdir, '--round', '2', '--mode', 'direct', '--timeout', '30'], env2);
  assert.equal(r2.code, 0, r2.err || r2.out);
  const tl = run(['tally', '--dir', cdir, '--no-chart'], env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  if (review) {
    // 独立审核（与两个作答席都不同模型）：direct 直调 + fake，交卷即收卷，落 reviews/review-1.json
    const reviewModel = 'relay/x-review';
    const env3 = { ...env, COUNCIL_FAKE_MODEL: JSON.stringify({ [reviewModel]: JSON.stringify({ reviewer: 'review-1', verdict: 'pass', issues: [] }) }) };
    const rv = run(['review', '--dir', cdir, '--model', reviewModel, '--mode', 'direct', '--timeout', '30'], env3);
    assert.equal(rv.code, 0, rv.err || rv.out);
  }
  return { root, cdir, roster };
}

// 只读共用的场次：很多用例只是把它挂进项目（不改它），没必要每个用例各跑一遍 freeze→seat→tally。
// 懒建、整份测试只建一次；临时目录留给系统清。
let sharedPlain = null;
let sharedReviewed = null;
const plainCouncil = () => (sharedPlain ??= makeCouncil({ after() {} }));
const reviewedCouncil = () => (sharedReviewed ??= makeCouncil({ after() {} }, { review: true }));

// ── 在真实场次上组装一个合法项目 ─────────────────────────────
const sha = (file) => cryptoCreateHash(file);
import crypto from 'node:crypto';
function cryptoCreateHash(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

function makeProject(t, ctx, { withCert = true, toolVersion = '1.27.8' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-2m0-'));
  t.after(() => rmQuiet(root));
  const pid = 'test-project-01';
  const dir = path.join(root, pid);
  for (const d of ['decisions', 'tasks', 'milestones', 'deliverables', 'certificates']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const rel = path.relative(dir, ctx.cdir).split(path.sep).join('/');
  const dec = {
    id: 'D01', council_path: rel,
    packet_sha256: sha(path.join(ctx.cdir, 'packet.md')),
    conclusion_sha256: sha(path.join(ctx.cdir, 'conclusion.json')),
    tally_sha256: sha(path.join(ctx.cdir, 'tally.json')),
    evidence_snapshot_sha256: sha(path.join(ctx.cdir, 'evidence-snapshot', 'index.json')),
    host_sha256: sha(path.join(ctx.cdir, 'host.json')),
    roster_sha256: sha(path.join(ctx.cdir, 'roster.json')),
    tool_version: toolVersion, spec_version: 'v1.14',
    outcome: { status: 'passed', winner: 'K01' },
    superseded_by: null,
    created: '2026-11-28T11:00+08:00',
  };
  fs.writeFileSync(path.join(dir, 'decisions', 'D01.json'), JSON.stringify(dec, null, 2));
  fs.writeFileSync(path.join(dir, 'tasks', 'T01.json'), JSON.stringify({ id: 'T01', title: '做一件事', parent_decision: 'D01', status: 'done', acceptance: 'sha256:' + 'a'.repeat(64), owner: '角色A' }, null, 2));
  fs.writeFileSync(path.join(dir, 'tasks', 'T02.json'), JSON.stringify({ id: 'T02', title: '做第二件', parent_decision: 'D01', status: 'done', acceptance: 'node council.mjs project verify --root .', owner: '角色A', depends_on: ['T01'] }, null, 2));
  fs.writeFileSync(path.join(dir, 'milestones', 'M01.json'), JSON.stringify({ id: 'M01', title: '第一个里程碑', decision: 'D01', tasks: ['T01', 'T02'], acceptance: '全部任务 done 且校验通过' }, null, 2));
  const dlFile = path.join(root, 'out.txt');
  fs.writeFileSync(dlFile, '交付物内容 v1\n');
  const dlReg = { id: 'DL01', path: '../out.txt', content_sha256: sha(dlFile), version: '2.0.0', task: 'T02' };
  fs.writeFileSync(path.join(dir, 'deliverables', 'DL01.json'), JSON.stringify(dlReg, null, 2));
  // 日志链：手搭夹具也要按事件词汇写（M1 起 verify 按事件重算任务状态，R14）——摘要用同一份生成器，不手拼
  let log = '# 项目日志（只追加）\n';
  const tasks = {
    T01: { id: 'T01', title: '做一件事', parent_decision: 'D01', status: 'done', acceptance: 'sha256:' + 'a'.repeat(64), owner: '角色A' },
    T02: { id: 'T02', title: '做第二件', parent_decision: 'D01', status: 'done', acceptance: 'node council.mjs project verify --root .', owner: '角色A', depends_on: ['T01'] },
  };
  const milestone = { id: 'M01', title: '第一个里程碑', decision: 'D01', tasks: ['T01', 'T02'], acceptance: '全部任务 done 且校验通过' };
  for (const [kind, summary] of [
    ['decision', evDecisionLink(dec)],
    ['task', evTaskAdd(tasks.T01)], ['task', evTaskStatus('T01', 'done', 'todo')],
    ['task', evTaskAdd(tasks.T02)], ['task', evTaskStatus('T02', 'done', 'todo')],
    ['milestone', evMilestoneAdd(milestone)],
    ['deliverable', evDeliverableAdd(dlReg)],
  ]) {
    log = appendLog(log, { at: '2026-11-28T11:30+08:00', kind, actor: '角色A', summary }).text;
  }
  fs.writeFileSync(path.join(dir, 'project-log.md'), log);
  // project.json：status 由事件推导（有证书 → delivered）
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
    id: pid, title: '测试项目', goal: '验证 2.0 M0 的项目档案层', privacy: '中转',
    status: withCert ? 'delivered' : 'active', created: '2026-11-28T10:30+08:00', layer_schema: 1,
  }, null, 2));
  if (withCert) {
    const cert = buildCert(dir, {
      milestone: 'M01', deliverableId: 'DL01',
      signer: { by: '角色B', at: '2026-11-28T12:00+08:00', witness: 'w1' },
      audit: { seats: [{ name: 'review-1', verdict: 'pass' }] },
      toolVersion: '2.0.0', specVersion: 'v1.14', createdAt: '2026-11-28T12:00+08:00',
    });
    fs.writeFileSync(path.join(dir, 'certificates', 'cert-2026-11-28T12-00-08-00.json'), JSON.stringify(cert, null, 2));
  }
  return { root, dir, pid };
}

const verify = (dir) => run(['project', 'verify', '--root', dir]);

// ── 正向 ──────────────────────────────────────────────
test('M0 正向：合法项目 verify exit 0（含决策/任务/里程碑/交付物/证书）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const r = verify(p.dir);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /通过/);
});

test('M0 R26：verify-cert --root 全对；--self 自洽且明确注明「未验原文件」', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const certFile = path.join(p.dir, 'certificates', 'cert-2026-11-28T12-00-08-00.json');
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 0, a.out + a.err);
  const b = run(['project', 'verify-cert', certFile, '--self']);
  assert.equal(b.code, 0, b.out + b.err);
  assert.match(b.out, /未验原文件/);
  assert.ok(!a.out.includes('未验原文件'), '--root 模式不许自称未验原文件');
});

test('M0 DoD-4：1.27.8 的两个样例场次（demo/lesson）都挂进项目并通过 verify', (t) => {
  // demo-council 缺 evidence-snapshot → 先 upgrade 补拍（backfilled）；lesson-dogfood 同样是旧格式
  const demo = path.join(HERE, 'examples', 'demo-council');
  const lesson = path.join(HERE, 'examples', 'lesson-dogfood');
  for (const d of [demo, lesson]) {
    const up = run(['upgrade', '--dir', d]);
    assert.equal(up.code, 0, up.err || up.out);
  }
  // 同盘 fixture：demo 在包目录所在的盘，tmp 项目必须同盘，否则 path.relative 跨盘返回绝对路径（被 R04 正确拦下）
  const root = fs.mkdtempSync(path.join(HERE, '.tmp-dod4-'));
  t.after(() => rmQuiet(root));
  const pid = 'demo-link-01';
  const dir = path.join(root, pid);
  fs.mkdirSync(path.join(dir, 'decisions'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tasks'), { recursive: true });
  const mkDecision = (id, target) => {
    const rel = path.relative(dir, target).split(path.sep).join('/');
    const tally = JSON.parse(fs.readFileSync(path.join(target, 'tally.json'), 'utf8'));
    const rows = tally.candidates ?? [];
    const passed = rows.find((x) => x.outcome === 'passed');
    const unresolved = rows.find((x) => x.outcome === 'unresolved');
    const outcome = passed
      ? { status: 'passed', winner: passed.candidate_id }
      : unresolved ? { status: 'unresolved' }
      : rows.some((x) => x.outcome === 'failed') ? { status: 'failed' }
      : { status: 'abstained' };
    const dec = {
      id, council_path: rel,
      packet_sha256: sha(path.join(target, 'packet.md')),
      conclusion_sha256: sha(path.join(target, 'conclusion.json')),
      tally_sha256: sha(path.join(target, 'tally.json')),
      evidence_snapshot_sha256: sha(path.join(target, 'evidence-snapshot', 'index.json')),
      host_sha256: sha(path.join(target, 'host.json')),
      roster_sha256: sha(path.join(target, 'roster.json')),
      tool_version: '1.27.8', spec_version: 'v1.14',
      outcome, superseded_by: null,
      created: '2026-11-28T11:00+08:00',
    };
    fs.writeFileSync(path.join(dir, 'decisions', id + '.json'), JSON.stringify(dec, null, 2));
    return dec;
  };
  const d1 = mkDecision('D01', demo);
  const d2 = mkDecision('D02', lesson);
  const t1 = { id: 'T01', title: '核对 demo 场次', parent_decision: 'D01', status: 'review', acceptance: 'node council.mjs verify --dir ' + demo, owner: '角色A' };
  const t2 = { id: 'T02', title: '核对 lesson 场次', parent_decision: 'D02', status: 'review', acceptance: 'sha256:' + 'c'.repeat(64), owner: '角色A' };
  fs.writeFileSync(path.join(dir, 'tasks', 'T01.json'), JSON.stringify(t1, null, 2));
  fs.writeFileSync(path.join(dir, 'tasks', 'T02.json'), JSON.stringify(t2, null, 2));
  // 手搭夹具同样要有事件：任务 status 必须能从日志重算（M1 起，R14）
  let log = '# 日志\n';
  for (const [kind, summary] of [
    ['decision', evDecisionLink(d1)], ['decision', evDecisionLink(d2)],
    ['task', evTaskAdd(t1)], ['task', evTaskStatus('T01', 'review', 'todo')],
    ['task', evTaskAdd(t2)], ['task', evTaskStatus('T02', 'review', 'todo')],
  ]) {
    log = appendLog(log, { at: '2026-11-28T11:00+08:00', kind, actor: '角色A', summary }).text;
  }
  fs.writeFileSync(path.join(dir, 'project-log.md'), log);
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ id: pid, title: '样例挂接', goal: '旧场次可读不是口号', privacy: '中转', status: 'active', created: '2026-11-28T11:00+08:00', layer_schema: 1 }, null, 2));
  // 场次在 examples/ 下、项目在 tmp——跨根：用 COUNCIL_PROJECT_ROOTS 声明允许根（R04 的正式机制）
  const r = run(['project', 'verify', '--root', dir], { COUNCIL_PROJECT_ROOTS: path.join(HERE, 'examples') });
  assert.equal(r.code, 0, r.out + r.err);
});

// ── 18 条反例（4.4 表）────────────────────────────────
test('反例1-4：packet/conclusion/tally/host 任改 1 字节 → exit 2 E_HASH_MISMATCH', (t) => {
  const ctx = makeCouncil(t);
  for (const f of ['packet.md', 'conclusion.json', 'tally.json', 'host.json']) {
    const p = makeProject(t, ctx);
    const file = path.join(ctx.cdir, f);
    const orig = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, orig.replace(/\n/, '\n\n'), 'utf8');   // 加一空行 = 改字节
    const r = verify(p.dir);
    assert.equal(r.code, 2, f + ' 应判失败');
    assert.match(r.out + r.err, /E_HASH_MISMATCH/, f + ' 要点名哈希不符');
  }
});

test('反例5：evidence-snapshot/index.json 改 1 字节 → exit 1', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(ctx.cdir, 'evidence-snapshot', 'index.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.rounds[0].at = '2099-01-01T00:00+08:00';
  fs.writeFileSync(f, JSON.stringify(j, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_HASH_MISMATCH/);
});

test('反例6：快照副本改 1 字节（index 不动）→ exit 2 E_SNAPSHOT_COPY', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const idx = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'evidence-snapshot', 'index.json'), 'utf8'));
  const round = idx.rounds.find((r) => Object.keys(r.files ?? {}).length > 0) ?? idx.rounds[0];
  const relFile = Object.keys(round.files ?? {})[0];
  const copy = path.join(ctx.cdir, 'evidence-snapshot', round.key, relFile);
  fs.writeFileSync(copy, fs.readFileSync(copy, 'utf8') + '\n');
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_SNAPSHOT_COPY/);
});

test('反例7：删 raw/<席>.rN.txt → exit 2（不许跳过）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  fs.rmSync(path.join(ctx.cdir, 'raw', 'aa.r1.txt'));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_RAW_MISSING/);
});

test('反例8：council_path 换到另一场会商 → exit 1', (t) => {
  const ctx = makeCouncil(t);
  const other = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(p.dir, 'decisions', 'D01.json');
  const dec = JSON.parse(fs.readFileSync(f, 'utf8'));
  dec.council_path = path.relative(p.dir, other.cdir).split(path.sep).join('/');
  fs.writeFileSync(f, JSON.stringify(dec, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
});

test('反例9：host.json 的 candidates_sha256 声明值被改 → exit 2，失败点在 host_sha256（五件套）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const hostFile = path.join(ctx.cdir, 'host.json');
  const host = JSON.parse(fs.readFileSync(hostFile, 'utf8'));
  host.candidates_sha256 = { r2: '0'.repeat(64) };
  fs.writeFileSync(hostFile, JSON.stringify(host, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
});

test('反例9b（v1.1 R34）：只改 candidates.json（host.json 一字不动）→ exit 2 E_CANDIDATES_MISMATCH', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const cf = path.join(ctx.cdir, 'candidates.json');
  const j = JSON.parse(fs.readFileSync(cf, 'utf8'));
  j.candidates[0].title = '被偷换的候选';
  fs.writeFileSync(cf, JSON.stringify(j, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_CANDIDATES_MISMATCH/, '登记了却不核 = 没登记（v1.1 修正二）');
});

test('反例10：任务 parent_decision 指向不存在的决策 → E_ORPHAN_TASK', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(p.dir, 'tasks', 'T01.json');
  const task = JSON.parse(fs.readFileSync(f, 'utf8'));
  task.parent_decision = 'D09';
  fs.writeFileSync(f, JSON.stringify(task, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_ORPHAN_TASK/);
});

test('反例11：superseded_by 造环 → E_SUPERSEDE_CYCLE', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const d2 = { ...JSON.parse(fs.readFileSync(path.join(p.dir, 'decisions', 'D01.json'), 'utf8')) };
  d2.id = 'D02';
  d2.superseded_by = 'D01';
  fs.writeFileSync(path.join(p.dir, 'decisions', 'D02.json'), JSON.stringify(d2, null, 2));
  const f = path.join(p.dir, 'decisions', 'D01.json');
  const d1 = JSON.parse(fs.readFileSync(f, 'utf8'));
  d1.superseded_by = 'D02';
  fs.writeFileSync(f, JSON.stringify(d1, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_SUPERSEDE_CYCLE/);
});

test('反例12：删被取代的旧决策 → exit 1', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const d2 = { ...JSON.parse(fs.readFileSync(path.join(p.dir, 'decisions', 'D01.json'), 'utf8')) };
  d2.id = 'D02'; d2.superseded_by = null;
  fs.writeFileSync(path.join(p.dir, 'decisions', 'D02.json'), JSON.stringify(d2, null, 2));
  const f = path.join(p.dir, 'decisions', 'D01.json');
  const d1 = JSON.parse(fs.readFileSync(f, 'utf8'));
  d1.superseded_by = 'D02';
  fs.writeFileSync(f, JSON.stringify(d1, null, 2));
  fs.rmSync(path.join(p.dir, 'tasks', 'T01.json'), { force: true });
  fs.rmSync(path.join(p.dir, 'tasks', 'T02.json'), { force: true });
  fs.writeFileSync(path.join(p.dir, 'tasks', 'T03.json'), JSON.stringify({ id: 'T03', title: '新任务', parent_decision: 'D02', status: 'done', acceptance: 'sha256:' + 'b'.repeat(64), owner: '角色A' }, null, 2));
  fs.rmSync(p.dir + '/decisions/D01.json');
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_SUPERSEDE_GONE|E_ORPHAN_TASK|E_DECISION_MISSING/);
});

test('反例13：交付物改 1 字节（证书已签）→ exit 2 E_DELIVERABLE_DRIFT', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const dl = JSON.parse(fs.readFileSync(path.join(p.dir, 'deliverables', 'DL01.json'), 'utf8'));
  const w = path.resolve(p.dir, dl.path);
  fs.writeFileSync(w, fs.readFileSync(w, 'utf8') + '改了\n');
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_DELIVERABLE_DRIFT/);
});

test('反例14：project-log.md 中间删一条 → exit 2 E_LOG_CHAIN', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const lines = fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8').split('\n');
  const entryIdx = lines.findIndex((l) => l.startsWith('- '));
  lines.splice(entryIdx, 1);
  fs.writeFileSync(path.join(p.dir, 'project-log.md'), lines.join('\n'));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_LOG_CHAIN/);
});

test('反例15：证书 log_length 改小 1 → exit 1', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(p.dir, 'certificates', 'cert-2026-11-28T12-00-08-00.json');
  const cert = JSON.parse(fs.readFileSync(f, 'utf8'));
  cert.log = { head_sha256: cert.log.head_sha256, length: cert.log.length - 1 };
  fs.writeFileSync(f, JSON.stringify(cert, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
});

test('反例16：空项目跑 verify → exit 2 E_NOTHING_TO_VERIFY', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-2m0-empty-'));
  t.after(() => rmQuiet(root));
  const r = verify(root);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_NOTHING_TO_VERIFY/);
});

test('反例17：project.json 多一个未定义字段 → E_SCHEMA_UNKNOWN（x- 豁免）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(p.dir, 'project.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.note = '随手记';
  fs.writeFileSync(f, JSON.stringify(j, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_SCHEMA_UNKNOWN/);
  // x- 前缀豁免：换成 x-note 后这条失败消失，项目应回到全绿
  const j2 = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete j2.note; j2['x-note'] = '随手记';
  fs.writeFileSync(f, JSON.stringify(j2, null, 2));
  assert.equal(verify(p.dir).code, 0, 'x- 前缀豁免：项目应回到全绿');
});

test('反例18：project.json 少 privacy → E_SCHEMA_MISSING', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(p.dir, 'project.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete j.privacy;
  fs.writeFileSync(f, JSON.stringify(j, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_SCHEMA_MISSING/);
});

test('R16T-1：证书 manifest 删掉决策/日志条目 → verify-cert --root 必须挂（R16-2）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(p.dir, 'certificates', 'cert-2026-11-28T12-00-08-00.json');
  const cert = JSON.parse(fs.readFileSync(f, 'utf8'));
  cert.manifest = cert.manifest.filter((e) => !e.path.startsWith('decisions/'));
  delete cert.log;
  fs.writeFileSync(f, JSON.stringify(cert, null, 2));
  const a = run(['project', 'verify-cert', f, '--root', p.dir]);
  assert.equal(a.code, 2, '删 manifest 条目 + 引用文件 = 想绕开谁（R16-2）');
  const b = run(['project', 'verify-cert', f, '--self']);
  assert.equal(b.code, 2, '--self 也拦：内部绑定不再自洽');
});

test('R16T-2：cert.decision 改 outcome（重算 self）→ 挂（R16-4）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(p.dir, 'certificates', 'cert-2026-11-28T12-00-08-00.json');
  const cert = JSON.parse(fs.readFileSync(f, 'utf8'));
  cert.decision.outcome = { status: 'failed' };
  delete cert.self_sha256;
  cert.self_sha256 = r16Self(cert);
  fs.writeFileSync(f, JSON.stringify(cert, null, 2));
  const a = run(['project', 'verify-cert', f, '--root', p.dir]);
  assert.equal(a.code, 2, 'outcome 被改 → 与决策文件不一致');
  const r = verify(p.dir);
  assert.match(r.out + r.err, /E_CERT_BAD/);
});

test('R16T-3：只改 roster 不改绑定的 roster_sha256 → E_HASH_MISMATCH（M0 口径：同步改两处属完全控制，M1 重推兜底）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const rf = path.join(ctx.cdir, 'roster.json');
  const roster = JSON.parse(fs.readFileSync(rf, 'utf8'));
  roster.seats.aa.standing = false;
  fs.writeFileSync(rf, JSON.stringify(roster, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_HASH_MISMATCH/, 'roster 被改而绑定没跟上：必须报哈希不符');
});

test('R16T-4：hashOnly 键越出场次目录 → E_PATH_OUTSIDE_ROOT（哈希预言机，R16-10）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const idxFile = path.join(ctx.cdir, 'evidence-snapshot', 'index.json');
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  idx.rounds[0].hashOnly = { '../../../../../etc/hostname': { sha256: '0'.repeat(64), bytes: 1 } };
  fs.writeFileSync(idxFile, JSON.stringify(idx, null, 2));
  const f = path.join(p.dir, 'decisions', 'D01.json');
  const dec = JSON.parse(fs.readFileSync(f, 'utf8'));
  dec.evidence_snapshot_sha256 = sha(idxFile);   // 同步改绑定，模拟「index 被整个换掉」
  fs.writeFileSync(f, JSON.stringify(dec, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_PATH_OUTSIDE_ROOT/);
});

test('R16T-5：decisions/D01.json 是符号链接 → 拒（R16-13）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const real = path.join(p.dir, 'decisions', 'D01.json');
  const content = fs.readFileSync(real, 'utf8');
  fs.rmSync(real);
  const link = path.join(p.dir, 'decisions', 'D01.json');
  let linked = false;
  try { fs.symlinkSync(content.replace('D01', 'D01'), path.join(p.dir, 'decisions', 'D01-copy.json')); fs.rmSync(path.join(p.dir, 'decisions', 'D01-copy.json')); } catch { /* 环境不支持 */ }
  try { fs.symlinkSync(content, link, 'file'); linked = true; } catch { t.skip('这台机器建不了文件符号链接'); return; }
  assert.ok(linked);
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /符号链接|E_PATH_OUTSIDE_ROOT/);
});

test('R16T-6：里程碑/交付物 id 与文件名不符 → E_FILENAME_BAD（R16-14）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const f = path.join(p.dir, 'milestones', 'M01.json');
  const ms = JSON.parse(fs.readFileSync(f, 'utf8'));
  ms.id = 'M09';
  fs.writeFileSync(f, JSON.stringify(ms, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_FILENAME_BAD/);
});
// ── 退出码契约（4.2）────────────────────────────────
test('退出码：未知子命令=2；--json 输出契约 { ok, checked, failures }；空项目=1（R28）', (t) => {
  const r2 = run(['project', 'frobnicate']);
  assert.equal(r2.code, 1, '用法错=1（v1.1 修正一：回归 1.x 惯例）');
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const j = run(['project', 'verify', '--root', p.dir, '--json']);
  assert.equal(j.code, 0);
  const parsed = JSON.parse(j.out);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.checked >= 6, '至少核了六类对象');
  assert.deepEqual(parsed.failures, []);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-2m0-empty2-'));
  t.after(() => rmQuiet(root));
  const empty = run(['project', 'verify', '--root', root, '--json']);
  assert.equal(empty.code, 2);
  const pe = JSON.parse(empty.out);
  assert.equal(pe.failures[0].code, 'E_NOTHING_TO_VERIFY');
});

test('R43（M1 进门钥匙）：改 votes/aa.json 一个字节 → exit 2 E_TALLY_MISMATCH', (t) => {
  const ctx = makeCouncil(t);
  // 重推只在 tool_version 与本工具一致时跑（R40）：夹具直接按本工具版本建（决策内容进创建事件的指纹，不能事后手改）
  const p = makeProject(t, ctx, { toolVersion: SELF_VERSION });
  const vf = path.join(ctx.cdir, 'votes', 'aa.json');
  const v = JSON.parse(fs.readFileSync(vf, 'utf8'));
  v.votes[0].reason = '被改过的理由';
  fs.writeFileSync(vf, JSON.stringify(v, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  if (!/E_TALLY_MISMATCH/.test(r.out + r.err)) console.log('R43-DIAG:', r.out, r.err);
  assert.match(r.out + r.err, /E_TALLY_MISMATCH/, 'R43：票改了重推必须对不上');
});

test('R40：tool_version 不同的决策 → 不拉红，但显式记「未重推」', (t) => {
  const ctx = makeCouncil(t);
  // 旧版本挂接（本工具不重推）；不出证：本用例只测「版本不同不重推」
  const p = makeProject(t, ctx, { withCert: false, toolVersion: '1.20.0' });
  const r = run(['project', 'verify', '--root', p.dir]);
  assert.equal(r.code, 0, '版本不同不拉红（R40）');
  assert.match(r.out, /未重推/, '人类输出必须显式列出，不许静默');
  const j = run(['project', 'verify', '--root', p.dir, '--json']);
  assert.match(j.out, /retallySkipped/, 'JSON 也要带 retallySkipped');
});

// ═══ 2.0 M1：命令层 ═════════════════════════════════════════════════════════════════════
// 口径：对象只能由命令建、由命令改。每条写命令「先记事件、再写对象」；verify 按事件重算任务状态（R14），
// 并核「事件 ↔ 对象」两头都在（E_LOG_EVENT）。反例每条都看两样：退出码/错误码，以及**没留半成品**。
// 夹具与被测对象同盘（os.tmpdir()）：项目建在 <tmp>/project-2m1-*/<id>，场次在 <tmp>/council-2m0-*/…，
// 落在项目根的上两层之内（R04 默认允许根），不需要 COUNCIL_PROJECT_ROOTS。
// 退出码（v1.1 修正一）：用法错 = 1；判据不成立（含对象不存在、格式不合法、越界）= 2。

const pj = (args, env) => run(['project', ...args], env);
const readIn = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
const has = (dir, rel) => fs.existsSync(path.join(dir, rel));
const shaText = (s) => crypto.createHash('sha256').update(s).digest('hex');
const LOG_LINE = /^- (\S+) (\S+) (\S+) (.+) prev=(genesis|[0-9a-f]{64}) sha=([0-9a-f]{64})$/;
const logEvents = (dir) => fs.readFileSync(path.join(dir, 'project-log.md'), 'utf8').split(/\r?\n/)
  .map((l) => LOG_LINE.exec(l)).filter(Boolean)
  .map((m) => ({ at: m[1], kind: m[2], actor: m[3], summary: m[4], prev: m[5], sha: m[6] }));
// 目录快照（相对路径 → sha256）：断言「只读」「没留半成品」用
const snapDir = (dir) => {
  const out = {};
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else out[r] = shaText(fs.readFileSync(path.join(d, e.name)));
    }
  };
  walk(dir, '');
  return out;
};
function tmpRoot(t, prefix) {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => rmQuiet(p));
  return p;
}
// 只跑过 new 的项目。depth > 0：把项目建深几层，让 tmp 根下的场次落到「项目根上两层」之外（R35）。
function freshProject(t, { id = 'p-01', depth = 0 } = {}) {
  let parent = tmpRoot(t, 'project-2m1-');
  for (let i = 0; i < depth; i++) { parent = path.join(parent, `lv${i}`); fs.mkdirSync(parent, { recursive: true }); }
  const dir = path.join(parent, id);
  const r = pj(['new', id, '--root', parent, '--goal', '测试用项目', '--privacy', '中转', '--by', '角色A']);
  assert.equal(r.code, 0, r.out + r.err);
  return { parent, dir, id };
}
// 用命令一路建到「里程碑已挂、交付物已登记」：每条命令 exit 0 才继续。登记簿用默认位置（项目目录上一层）。
function cliProject(t, ctx, { id = 'cli-proj-01' } = {}) {
  const parent = tmpRoot(t, 'project-2m1-');
  const dir = path.join(parent, id);
  const must = (args) => { const r = pj(args); assert.equal(r.code, 0, `${args.join(' ')}\n${r.out}${r.err}`); return r; };
  must(['new', id, '--root', parent, '--goal', '用命令走通项目层', '--privacy', '中转', '--title', '命令建的项目', '--by', '角色A']);
  must(['link', 'D01', ctx.cdir, '--root', dir, '--spec-version', 'v1.14', '--by', '角色A']);
  must(['task', 'add', '做一件事', '--under', 'D01', '--acceptance', 'sha256:' + 'a'.repeat(64), '--root', dir, '--by', '角色A']);
  must(['task', 'add', '做第二件', '--under', 'D01', '--acceptance', 'node council.mjs project verify --root .', '--root', dir, '--by', '角色A', '--depends-on', 'T01']);
  must(['task', 'status', 'T01', 'done', '--root', dir, '--by', '角色A']);
  must(['task', 'status', 'T02', 'done', '--root', dir, '--by', '角色A']);
  must(['milestone', 'add', 'M01', '--decision', 'D01', '--tasks', 'T01,T02', '--acceptance', '全部任务 done 且校验通过', '--root', dir, '--by', '角色A']);
  const dlFile = path.join(parent, 'out.txt');
  fs.writeFileSync(dlFile, '交付物内容 v1\n');
  must(['deliver', 'DL01', dlFile, '--task', 'T02', '--dl-version', '2.0.0', '--root', dir, '--by', '角色A']);
  return { parent, dir, id, dlFile, registry: path.join(parent, '.council', 'signoffs.json') };
}
const proposeM = (p, m = 'M01') => pj(['milestone', 'propose', m, '--root', p.dir, '--registry', p.registry, '--by', '角色A']);
const signM = (p, m = 'M01') => pj(['milestone', 'signoff', m, '--by', '角色B', '--root', p.dir, '--registry', p.registry]);
const certifyM = (p, dl = 'DL01') => pj(['certify', '--milestone', 'M01', '--deliverable', dl, '--root', p.dir, '--registry', p.registry]);
const registryOf = (p) => JSON.parse(fs.readFileSync(p.registry, 'utf8')).entries;

test('M1 正向：new → link → task → milestone → deliver 全走命令，verify exit 0，每条命令一个事件', (t) => {
  const ctx = plainCouncil();
  const p = cliProject(t, ctx);
  const r = verify(p.dir);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(fs.readdirSync(p.dir).sort(), ['certificates', 'decisions', 'deliverables', 'milestones', 'project-log.md', 'project.json', 'tasks']);
  assert.equal(readIn(p.dir, 'project.json').status, 'active', '有决策 → active（R06）');
  const dec = readIn(p.dir, 'decisions/D01.json');
  for (const [k, f] of [['packet_sha256', 'packet.md'], ['conclusion_sha256', 'conclusion.json'], ['tally_sha256', 'tally.json'], ['evidence_snapshot_sha256', 'evidence-snapshot/index.json'], ['host_sha256', 'host.json'], ['roster_sha256', 'roster.json']]) {
    assert.equal(dec[k], sha(path.join(ctx.cdir, f)), `六件套之 ${k}`);
  }
  assert.equal(dec.tool_version, SELF_VERSION, '不传 --tool-version 就记当前工具版本');
  assert.equal(dec.spec_version, 'v1.14');
  assert.deepEqual(dec.outcome, { status: 'passed', winner: 'K01' }, 'outcome 抄结论，不重解释');
  assert.equal(dec.superseded_by, null);
  assert.ok(dec.council_path.startsWith('../') && !dec.council_path.includes('\\') && !path.isAbsolute(dec.council_path), 'council_path 是相对项目根的 posix 相对路径：' + dec.council_path);
  const t01 = readIn(p.dir, 'tasks/T01.json');
  const t02 = readIn(p.dir, 'tasks/T02.json');
  assert.deepEqual([t01.status, t01.owner], ['done', '角色A'], 'owner 缺省记建任务的人');
  assert.deepEqual(t02.depends_on, ['T01']);
  const dl = readIn(p.dir, 'deliverables/DL01.json');
  assert.deepEqual([dl.id, dl.path, dl.version, dl.task], ['DL01', '../out.txt', '2.0.0', 'T02']);
  assert.equal(dl.content_sha256, sha(p.dlFile));
  const ev = logEvents(p.dir);
  assert.equal(ev.length, 8, 'create + link + add×2 + status×2 + milestone + deliver');
  assert.equal(ev[0].summary, 'create cli-proj-01');
  assert.equal(ev[0].prev, 'genesis');
  // 事件摘要 = 用同一份生成器对「落盘的对象」重新生成：创建事件带整份对象指纹（obj=…），写进去的必须读回一致
  assert.equal(ev[1].summary, evDecisionLink(dec));
  assert.equal(ev[2].summary, evTaskAdd(t01));
  assert.ok(ev[2].summary.startsWith('add T01 under=D01 obj='), '创建事件要带对象指纹');
  assert.equal(ev[3].summary, evTaskAdd(t02));
  assert.equal(ev[4].summary, 'status T01 done from=todo');
  assert.equal(ev[5].summary, 'status T02 done from=todo');
  assert.equal(ev[6].summary, evMilestoneAdd(readIn(p.dir, 'milestones/M01.json')));
  assert.equal(ev[7].summary, evDeliverableAdd(dl));
  assert.ok(ev.every((e) => e.actor === '角色A'), 'actor 记的是 --by');
});

test('M1 new 反例：id 不合法 / 系统保留名 / 已存在 / 缺 --goal 或 --privacy / privacy 越枚举 → 拒，且不留目录', (t) => {
  const parent = tmpRoot(t, 'project-2m1-');
  for (const bad of ['Bad_Id', 'ab', '2026.11.28', 'a'.repeat(64)]) {
    const r = pj(['new', bad, '--root', parent, '--goal', 'g', '--privacy', '本机']);
    assert.equal(r.code, 2, `${bad}：${r.out}${r.err}`);
    assert.match(r.err, /E_PROJECT_ID/);
    assert.ok(!has(parent, bad), `${bad} 不该留下目录`);
  }
  const r0 = pj(['new', 'con', '--root', parent, '--goal', 'g', '--privacy', '本机']);
  assert.equal(r0.code, 2, r0.err);
  assert.match(r0.err, /E_PROJECT_ID/);
  const goal = pj(['new', 'no-goal', '--root', parent, '--privacy', '本机']);
  assert.equal(goal.code, 1, '缺 --goal 是用法错');
  assert.match(goal.err, /E_USAGE/);
  const priv = pj(['new', 'no-priv', '--root', parent, '--goal', 'g']);
  assert.equal(priv.code, 1);
  assert.match(priv.err, /E_USAGE/);
  const bad = pj(['new', 'bad-priv', '--root', parent, '--goal', 'g', '--privacy', '公开']);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /E_SCHEMA_TYPE/);
  const ws = pj(['new', 'by-space', '--root', parent, '--goal', 'g', '--privacy', '本机', '--by', 'A B']);
  assert.equal(ws.code, 1, 'actor 含空白会破坏日志条目格式');
  assert.match(ws.err, /E_USAGE/);
  assert.ok(!has(parent, 'no-goal') && !has(parent, 'no-priv') && !has(parent, 'bad-priv') && !has(parent, 'by-space'));
  const ok = pj(['new', 'ok-proj', '--root', parent, '--goal', 'g', '--privacy', '本机']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  const dup = pj(['new', 'ok-proj', '--root', parent, '--goal', 'g', '--privacy', '本机']);
  assert.equal(dup.code, 2);
  assert.match(dup.err, /E_EXISTS/);
  // 成功那次：七类入口齐、status=planning、创始事件 prev=genesis、标题缺省取 id
  assert.deepEqual(fs.readdirSync(path.join(parent, 'ok-proj')).sort(), ['certificates', 'decisions', 'deliverables', 'milestones', 'project-log.md', 'project.json', 'tasks']);
  const prj = readIn(parent, 'ok-proj/project.json');
  assert.deepEqual([prj.id, prj.status, prj.layer_schema, prj.privacy, prj.title], ['ok-proj', 'planning', 1, '本机', 'ok-proj']);
  const ev = logEvents(path.join(parent, 'ok-proj'));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].summary, 'create ok-proj');
  assert.equal(ev[0].prev, 'genesis');
});

test('M1 new：刚建的项目零决策 → verify exit 2 E_NOTHING_TO_VERIFY（R28）；status 能读；未知/残缺子命令 exit 1', (t) => {
  const p = freshProject(t);
  const r = verify(p.dir);
  assert.equal(r.code, 2);
  assert.match(r.out + r.err, /E_NOTHING_TO_VERIFY/);
  const s = pj(['status', '--root', p.dir]);
  assert.equal(s.code, 0, s.out + s.err);
  assert.match(s.out, /planning/);
  const u = pj(['frobnicate']);
  assert.equal(u.code, 1);
  assert.match(u.err, /E_USAGE/);
  assert.equal(pj(['task']).code, 1);
});

test('M1 link 反例：不是场次 / 没计过票 / 缺 --spec-version / 版本格式错 / 编号不合法 → 拒，日志与 decisions/ 一字不动', (t) => {
  const ctx = plainCouncil();
  const p = freshProject(t);
  const before = snapDir(p.dir);
  const cases = [
    [['link', 'D01', path.join(p.parent, 'nope'), '--root', p.dir, '--spec-version', 'v1.14'], 2, /E_NO_COUNCIL/],
    [['link', 'D01', path.join(ctx.cdir, 'packet.md'), '--root', p.dir, '--spec-version', 'v1.14'], 2, /E_NO_COUNCIL/],
    [['link', 'D01', ctx.cdir, '--root', p.dir], 1, /E_USAGE/],
    [['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', '1.14'], 2, /E_SCHEMA_TYPE/],
    [['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14', '--tool-version', '2.0'], 2, /E_SCHEMA_TYPE/],
    [['link', 'D1', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14'], 2, /E_FILENAME_BAD/],
    [['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14', '--candidate', 'K99'], 2, /E_UNKNOWN_CANDIDATE/],
  ];
  for (const [args, code, re] of cases) {
    const r = pj(args);
    assert.equal(r.code, code, `${args.join(' ')}\n${r.out}${r.err}`);
    assert.match(r.out + r.err, re);
    assert.deepEqual(snapDir(p.dir), before, '失败的 link 不许留半成品');
  }
  // 没计过票（删掉结论与票表）：材料不全的场次不能挂
  const untallied = makeCouncil(t);
  fs.rmSync(path.join(untallied.cdir, 'conclusion.json'));
  fs.rmSync(path.join(untallied.cdir, 'tally.json'));
  const r = pj(['link', 'D01', untallied.cdir, '--root', p.dir, '--spec-version', 'v1.14']);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_RAW_MISSING/);
  assert.deepEqual(snapDir(p.dir), before);
});

test('M1 link 反例：票被改（R43）/ 候选被改（R34）→ 挂不上；越出允许根（R35）→ 拒；同一编号 → E_EXISTS', (t) => {
  const p = freshProject(t);
  const untouched = snapDir(p.dir);
  {   // 票被改一字节：挂接时就重推，对不上的不许进门
    const ctx = makeCouncil(t);
    const vf = path.join(ctx.cdir, 'votes', 'aa.json');
    const v = JSON.parse(fs.readFileSync(vf, 'utf8'));
    v.votes[0].reason = '被改过的理由';
    fs.writeFileSync(vf, JSON.stringify(v, null, 2));
    const r = pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14']);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_TALLY_MISMATCH/);
  }
  {   // 只改 candidates.json（host.json 一字不动）
    const ctx = makeCouncil(t);
    const cf = path.join(ctx.cdir, 'candidates.json');
    const j = JSON.parse(fs.readFileSync(cf, 'utf8'));
    j.candidates[0].title = '被偷换的候选';
    fs.writeFileSync(cf, JSON.stringify(j, null, 2));
    const r = pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14']);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_CANDIDATES_MISMATCH/);
  }
  assert.deepEqual(snapDir(p.dir), untouched, '以上失败都不许留半成品');
  {   // 票表里塞一行没有票指向的候选（yes: 99）：重推必须报集合不一致（复核 A-5）
    const ctx = makeCouncil(t);
    const tf = path.join(ctx.cdir, 'tally.json');
    const j = JSON.parse(fs.readFileSync(tf, 'utf8'));
    j.candidates.push({ candidate_id: 'K09', title: '伪造的行', yes: 99, no: 0, void: 0, outcome: 'passed' });
    fs.writeFileSync(tf, JSON.stringify(j, null, 2));
    const r = pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14']);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_TALLY_MISMATCH/);
  }
  {   // 越出允许根：项目建深四层，场次在 tmp 根下（项目根的上两层够不着）；显式声明允许根（R36）才挂得上
    const deep = freshProject(t, { id: 'deep-01', depth: 3 });
    const ctx = plainCouncil();
    const r = pj(['link', 'D01', ctx.cdir, '--root', deep.dir, '--spec-version', 'v1.14']);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_PATH_OUTSIDE_ROOT/);
    assert.ok(!has(deep.dir, 'decisions/D01.json'));
    const env = { COUNCIL_PROJECT_ROOTS: os.tmpdir() };
    const r2 = pj(['link', 'D01', ctx.cdir, '--root', deep.dir, '--spec-version', 'v1.14'], env);
    assert.equal(r2.code, 0, r2.out + r2.err);
    assert.equal(run(['project', 'verify', '--root', deep.dir], env).code, 0, 'verify 要带同一个声明根');
  }
  {   // 挂上之后同一编号再来
    const ctx = plainCouncil();
    assert.equal(pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14']).code, 0);
    const r = pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14']);
    assert.equal(r.code, 2);
    assert.match(r.out + r.err, /E_EXISTS/);
    assert.equal(verify(p.dir).code, 0);
    assert.equal(readIn(p.dir, 'project.json').status, 'active', '挂上第一条决策：planning → active');
  }
});

test('M1 link：旧场次（--tool-version 1.27.8）挂得上，verify 不拉红但显式列「未重推」（R40）', (t) => {
  const ctx = plainCouncil();
  const p = freshProject(t);
  const r = pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14', '--tool-version', '1.27.8']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(readIn(p.dir, 'decisions/D01.json').tool_version, '1.27.8');
  const v = verify(p.dir);
  assert.equal(v.code, 0, v.out + v.err);
  assert.match(v.out, /未重推/);
});

test('M1 link outcome：多个候选通过必须 --candidate 指明；outcome 抄结论不重解释', (t) => {
  const ctx = plainCouncil();
  // 复制一份场次，把结论改成两个候选都通过（挂接时现算哈希，所以自洽）
  const c2 = path.join(ctx.root, 'council-two');
  fs.cpSync(ctx.cdir, c2, { recursive: true });
  for (const f of ['tally.json', 'conclusion.json']) {
    const j = JSON.parse(fs.readFileSync(path.join(c2, f), 'utf8'));
    if (f === 'tally.json') j.candidates.push({ ...j.candidates[0], candidate_id: 'K02' });
    else j.passed = ['K01', 'K02'];
    fs.writeFileSync(path.join(c2, f), JSON.stringify(j, null, 2) + '\n');
  }
  const p = freshProject(t);
  const base = ['--root', p.dir, '--spec-version', 'v1.14', '--tool-version', '1.27.8'];
  const r = pj(['link', 'D01', c2, ...base]);
  assert.equal(r.code, 1, '两个候选通过：不说清是哪个，不许替人挑');
  assert.match(r.out + r.err, /--candidate/);
  assert.ok(!has(p.dir, 'decisions/D01.json'));
  const r99 = pj(['link', 'D01', c2, ...base, '--candidate', 'K99']);
  assert.equal(r99.code, 2);
  assert.match(r99.out + r99.err, /E_UNKNOWN_CANDIDATE/);
  const r2 = pj(['link', 'D01', c2, ...base, '--candidate', 'K02']);
  assert.equal(r2.code, 0, r2.out + r2.err);
  assert.deepEqual(readIn(p.dir, 'decisions/D01.json').outcome, { status: 'passed', winner: 'K02' });
  // 指到一个「不通过」的候选：status=failed，没有 winner
  const r3 = pj(['link', 'D02', c2, ...base, '--candidate', 'K03']);
  assert.equal(r3.code, 2);
  assert.match(r3.out + r3.err, /E_UNKNOWN_CANDIDATE/);
});

test('M1 link --supersedes：一对一（R10）、指向必须存在（R08）、不能指自己（R09）；旧决策文件保留', (t) => {
  const c1 = plainCouncil();
  const c2 = makeCouncil(t);
  const p = freshProject(t);
  const link = (id, cdir, extra = []) => pj(['link', id, cdir, '--root', p.dir, '--spec-version', 'v1.14', ...extra]);
  assert.equal(link('D01', c1.cdir).code, 0);
  const ok = link('D02', c2.cdir, ['--supersedes', 'D01']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(readIn(p.dir, 'decisions/D01.json').superseded_by, 'D02');
  assert.ok(has(p.dir, 'decisions/D01.json'), '被取代的旧决策不许删（R11）');
  assert.equal(verify(p.dir).code, 0);
  const dup = link('D03', c1.cdir, ['--supersedes', 'D01']);
  assert.equal(dup.code, 2);
  assert.match(dup.out + dup.err, /E_SUPERSEDE_DUP/);
  const gone = link('D03', c1.cdir, ['--supersedes', 'D09']);
  assert.equal(gone.code, 2);
  assert.match(gone.out + gone.err, /E_SUPERSEDE_GONE/);
  const self = link('D03', c1.cdir, ['--supersedes', 'D03']);
  assert.equal(self.code, 2);
  assert.match(self.out + self.err, /E_SUPERSEDE_CYCLE/);
  assert.ok(!has(p.dir, 'decisions/D03.json'));
  assert.equal(readIn(p.dir, 'decisions/D01.json').superseded_by, 'D02', '失败的那几次不许动旧决策');
  assert.ok(logEvents(p.dir).some((e) => e.kind === 'decision' && /^link D02 .*supersedes=D01 obj=[0-9a-f]{64}$/.test(e.summary)), '事件里带上取代关系');
});

test('M1 task add/status 反例：孤儿（R13）/ 验收格式（R15）/ 依赖不存在（R16）/ 状态越枚举 / 编号不存在', (t) => {
  const ctx = plainCouncil();
  const p = freshProject(t);
  const root = ['--root', p.dir];
  const beforeLink = [
    [['task', 'add', '孤儿任务', '--under', 'D01', '--acceptance', 'sha256:' + 'a'.repeat(64), ...root], 2, /E_ORPHAN_TASK/],
    [['task', 'add', 'x', '--acceptance', 'sha256:' + 'a'.repeat(64), ...root], 1, /E_USAGE/],
    [['task', 'add', 'x', '--under', 'D01', ...root], 1, /E_USAGE/],
    [['task', 'status', 'T01', 'finished', ...root], 1, /E_USAGE/],
    [['task', 'status', 'T01', 'done', ...root], 2, /E_OBJECT_MISSING/],
  ];
  for (const [args, code, re] of beforeLink) {
    const r = pj(args);
    assert.equal(r.code, code, `${args.join(' ')}\n${r.out}${r.err}`);
    assert.match(r.out + r.err, re);
  }
  assert.equal(pj(['link', 'D01', ctx.cdir, '--spec-version', 'v1.14', ...root]).code, 0);
  const logBefore = shaText(fs.readFileSync(path.join(p.dir, 'project-log.md')));
  const afterLink = [
    [['task', 'add', '做好了', '--under', 'D01', '--acceptance', '测试通过', ...root], 2, /E_ACCEPTANCE_FORMAT/],
    [['task', 'add', 'x', '--under', 'D01', '--acceptance', 'sha256:' + 'b'.repeat(64), '--depends-on', 'T01', ...root], 2, /E_DEPENDENCY_MISSING/],
    [['task', 'add', 'x', '--under', 'D01', '--acceptance', 'sha256:' + 'b'.repeat(64), '--depends-on', 'T1', ...root], 2, /E_FILENAME_BAD/],
  ];
  for (const [args, code, re] of afterLink) {
    const r = pj(args);
    assert.equal(r.code, code, `${args.join(' ')}\n${r.out}${r.err}`);
    assert.match(r.out + r.err, re);
  }
  assert.equal(shaText(fs.readFileSync(path.join(p.dir, 'project-log.md'))), logBefore, '失败的任务不许记事件');
  assert.ok(!has(p.dir, 'tasks/T01.json'), '失败的任务不许落文件');
  const ok = pj(['task', 'add', '带 空格 的标题', '--under', 'D01', '--acceptance', 'sha256:' + 'b'.repeat(64), '--owner', '角色B', ...root]);
  assert.equal(ok.code, 0, ok.out + ok.err);
  const task = readIn(p.dir, 'tasks/T01.json');
  assert.deepEqual([task.id, task.status, task.owner, task.title], ['T01', 'todo', '角色B', '带 空格 的标题']);
  assert.equal(verify(p.dir).code, 0, '标题带空格不许把事件解析弄坏');
});

test('M1 R14：手改任务 status 不记事件 → verify exit 2 E_TASK_STATUS；只能用命令改回去；重复改是空操作不加事件', (t) => {
  const ctx = plainCouncil();
  const p = freshProject(t);
  assert.equal(pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14']).code, 0);
  assert.equal(pj(['task', 'add', '手改测试', '--under', 'D01', '--acceptance', 'sha256:' + 'c'.repeat(64), '--root', p.dir]).code, 0);
  assert.equal(verify(p.dir).code, 0);
  const f = path.join(p.dir, 'tasks', 'T01.json');
  fs.writeFileSync(f, JSON.stringify({ ...readIn(p.dir, 'tasks/T01.json'), status: 'done' }, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_TASK_STATUS/);
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.equal(j.failures.find((x) => x.code === 'E_TASK_STATUS').expected, 'todo', '期望值 = 日志最后一条事件推出来的状态');
  // 文件已经是 done，命令再写 done 是空操作——手改的状态不会因此被「洗白」，事件里仍然没有这次改动
  const noop = pj(['task', 'status', 'T01', 'done', '--root', p.dir]);
  assert.equal(noop.code, 0);
  assert.equal(verify(p.dir).code, 2, '空操作不补事件，手改的痕迹还在');
  // 正路：把真实发生的改动记进事件（todo ← done），再正式改成 done
  assert.equal(pj(['task', 'status', 'T01', 'todo', '--root', p.dir, '--by', '角色A']).code, 0);
  assert.equal(pj(['task', 'status', 'T01', 'done', '--root', p.dir, '--by', '角色A']).code, 0);
  assert.equal(verify(p.dir).code, 0);
  const n = logEvents(p.dir).filter((e) => e.kind === 'task' && e.summary.startsWith('status T01')).map((e) => e.summary);
  assert.deepEqual(n, ['status T01 todo from=done', 'status T01 done from=todo']);
  const logNow = fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8');
  const again = pj(['task', 'status', 'T01', 'done', '--root', p.dir]);
  assert.equal(again.code, 0);
  assert.equal(fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8'), logNow, '已是目标状态：不记事件');
  // 手写一个格式合法的任务文件（没有任何事件）：无从重算，一样不合格
  fs.writeFileSync(path.join(p.dir, 'tasks', 'T09.json'), JSON.stringify({ id: 'T09', title: '手写的', parent_decision: 'D01', status: 'todo', acceptance: 'sha256:' + '0'.repeat(64), owner: '角色A' }, null, 2));
  const r9 = verify(p.dir);
  assert.equal(r9.code, 2, '手写的任务节点没有事件可核');
  assert.match(r9.out + r9.err, /E_TASK_STATUS/);
  assert.ok((r9.out + r9.err).includes('T09'), '要点名 T09');
});

test('M1 事件 ↔ 对象：删掉事件里记过的任务/决策/里程碑/交付物 → verify E_LOG_EVENT；手改依赖造环 → E_DEPENDENCY_CYCLE', (t) => {
  const ctx = plainCouncil();
  {   // 逐个删（累加）：每次 verify 都要点名「这次没的是哪个」
    const p = cliProject(t, ctx);
    assert.equal(verify(p.dir).code, 0);
    for (const rel of ['tasks/T01.json', 'decisions/D01.json', 'milestones/M01.json', 'deliverables/DL01.json']) {
      fs.rmSync(path.join(p.dir, rel));
      const r = verify(p.dir);
      assert.equal(r.code, 2, rel);
      assert.match(r.out + r.err, /E_LOG_EVENT/);
      assert.ok((r.out + r.err).includes(rel), `E_LOG_EVENT 要点名是哪个对象没了：${rel}`);
    }
  }
  {   // 手改依赖：T01 ↔ T02 互依（T02 本来依赖 T01）
    const p = cliProject(t, ctx);
    const f = path.join(p.dir, 'tasks', 'T01.json');
    fs.writeFileSync(f, JSON.stringify({ ...readIn(p.dir, 'tasks/T01.json'), depends_on: ['T02'] }, null, 2));
    const r = verify(p.dir);
    assert.equal(r.code, 2);
    assert.match(r.out + r.err, /E_DEPENDENCY_CYCLE/);
  }
});

test('M1 milestone add 反例：决策不存在 / 任务不存在 / 任务跨决策（R17）/ 缺验收口径 → 拒；重复编号 → E_EXISTS', (t) => {
  const c1 = plainCouncil();
  const c2 = makeCouncil(t);
  const p = freshProject(t);
  const root = ['--root', p.dir];
  assert.equal(pj(['link', 'D01', c1.cdir, '--spec-version', 'v1.14', ...root]).code, 0);
  assert.equal(pj(['link', 'D02', c2.cdir, '--spec-version', 'v1.14', ...root]).code, 0);
  assert.equal(pj(['task', 'add', '甲', '--under', 'D01', '--acceptance', 'sha256:' + 'a'.repeat(64), ...root]).code, 0);
  assert.equal(pj(['task', 'add', '乙', '--under', 'D02', '--acceptance', 'sha256:' + 'b'.repeat(64), ...root]).code, 0);
  const cases = [
    [['milestone', 'add', 'M01', '--decision', 'D09', '--tasks', 'T01', '--acceptance', 'x', ...root], 2, /E_DECISION_MISSING/],
    [['milestone', 'add', 'M01', '--decision', 'D01', '--tasks', 'T09', '--acceptance', 'x', ...root], 2, /E_OBJECT_MISSING/],
    [['milestone', 'add', 'M01', '--decision', 'D01', '--tasks', 'T01,T02', '--acceptance', 'x', ...root], 2, /E_MILESTONE_MIX/],
    [['milestone', 'add', 'M01', '--decision', 'D01', '--tasks', 'T01', ...root], 1, /E_USAGE/],
    [['milestone', 'add', 'M1', '--decision', 'D01', '--tasks', 'T01', '--acceptance', 'x', ...root], 2, /E_FILENAME_BAD/],
  ];
  for (const [args, code, re] of cases) {
    const r = pj(args);
    assert.equal(r.code, code, `${args.join(' ')}\n${r.out}${r.err}`);
    assert.match(r.out + r.err, re);
    assert.ok(!has(p.dir, 'milestones/M01.json'), `${args.join(' ')} 不许落文件`);
  }
  const ok = pj(['milestone', 'add', 'M01', '--decision', 'D01', '--tasks', 'T01', '--acceptance', '全部任务 done', '--title', '第一个里程碑', ...root]);
  assert.equal(ok.code, 0, ok.out + ok.err);
  const dup = pj(['milestone', 'add', 'M01', '--decision', 'D01', '--tasks', 'T01', '--acceptance', 'x', ...root]);
  assert.equal(dup.code, 2);
  assert.match(dup.out + dup.err, /E_EXISTS/);
  assert.equal(verify(p.dir).code, 0);
  assert.equal(logEvents(p.dir).at(-1).summary, evMilestoneAdd(readIn(p.dir, 'milestones/M01.json')));
});

test('M1 deliver 反例：文件不存在 / 是目录 / 越出允许根 / 版本格式错 / 任务不存在 → 拒；省略编号自动顺延；路径带空格不坏', (t) => {
  const ctx = plainCouncil();
  const p = freshProject(t, { id: 'dl-01' });
  const root = ['--root', p.dir];
  assert.equal(pj(['link', 'D01', ctx.cdir, '--spec-version', 'v1.14', ...root]).code, 0);
  assert.equal(pj(['task', 'add', '产出', '--under', 'D01', '--acceptance', 'sha256:' + 'a'.repeat(64), ...root]).code, 0);
  const file = path.join(p.parent, 'out.txt');
  fs.writeFileSync(file, '交付物内容\n');
  const cases = [
    [['deliver', path.join(p.parent, 'nope.txt'), '--task', 'T01', '--dl-version', '1.0.0', ...root], 2, /E_DELIVERABLE_MISSING/],
    [['deliver', p.parent, '--task', 'T01', '--dl-version', '1.0.0', ...root], 2, /E_DELIVERABLE_MISSING/],
    [['deliver', file, '--task', 'T01', '--dl-version', '2.0', ...root], 2, /E_SCHEMA_TYPE/],
    [['deliver', file, '--task', 'T09', '--dl-version', '1.0.0', ...root], 2, /E_OBJECT_MISSING/],
    [['deliver', file, '--task', 'T01', ...root], 1, /E_USAGE/],
    [['deliver', 'DL1', file, '--task', 'T01', '--dl-version', '1.0.0', ...root], 2, /E_FILENAME_BAD/],
    [['deliver', path.join(p.dir, 'project-log.md'), '--task', 'T01', '--dl-version', '1.0.0', ...root], 2, /E_ENTRY_UNKNOWN/],   // 项目目录里面不许放交付物（R02）
  ];
  for (const [args, code, re] of cases) {
    const r = pj(args);
    assert.equal(r.code, code, `${args.join(' ')}\n${r.out}${r.err}`);
    assert.match(r.out + r.err, re);
  }
  assert.ok(!has(p.dir, 'deliverables') || fs.readdirSync(path.join(p.dir, 'deliverables')).length === 0, '失败的登记不许落文件');
  {   // 越出允许根：项目建深四层，文件放在 tmp 根下
    const deep = freshProject(t, { id: 'deep-dl', depth: 3 });
    const env = { COUNCIL_PROJECT_ROOTS: path.dirname(ctx.cdir) };
    assert.equal(pj(['link', 'D01', ctx.cdir, '--spec-version', 'v1.14', '--root', deep.dir], env).code, 0);
    assert.equal(pj(['task', 'add', '产出', '--under', 'D01', '--acceptance', 'sha256:' + 'a'.repeat(64), '--root', deep.dir]).code, 0);
    const far = path.join(os.tmpdir(), `council-2m1-far-${process.pid}.txt`);
    t.after(() => rmQuiet(far));
    fs.writeFileSync(far, '远处\n');
    const r = pj(['deliver', far, '--task', 'T01', '--dl-version', '1.0.0', '--root', deep.dir]);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_PATH_OUTSIDE_ROOT/);
  }
  // 省略编号：自动顺延；显式编号也行；路径带空格走 JSON 加引号
  assert.equal(pj(['deliver', file, '--task', 'T01', '--dl-version', '1.0.0', ...root, '--by', '角色A']).code, 0);
  const dl = readIn(p.dir, 'deliverables/DL01.json');
  assert.deepEqual([dl.id, dl.path, dl.version, dl.task], ['DL01', '../out.txt', '1.0.0', 'T01']);
  assert.equal(dl.content_sha256, sha(file));
  const spaced = path.join(p.parent, '带 空格 的交付.txt');
  fs.writeFileSync(spaced, '带空格\n');
  const r2 = pj(['deliver', 'DL07', spaced, '--task', 'T01', '--dl-version', '1.0.0', ...root]);
  assert.equal(r2.code, 0, r2.out + r2.err);
  assert.equal(readIn(p.dir, 'deliverables/DL07.json').path, '../带 空格 的交付.txt');
  assert.equal(logEvents(p.dir).at(-1).summary, evDeliverableAdd(readIn(p.dir, 'deliverables/DL07.json')));
  assert.ok(logEvents(p.dir).at(-1).summary.includes('path="../带 空格 的交付.txt" sha256='), '带空格的路径要加引号、内容哈希要带上');
  const v = verify(p.dir);
  assert.equal(v.code, 0, v.out + v.err);
});

test('M1 交付物登记不可改：改文件再同步改登记的 sha → verify E_LOG_EVENT（签收要绑登记时的版本 + 哈希）', (t) => {
  const ctx = plainCouncil();
  const p = cliProject(t, ctx);
  assert.equal(verify(p.dir).code, 0);
  fs.writeFileSync(p.dlFile, '交付物内容 v2\n');
  const f = path.join(p.dir, 'deliverables', 'DL01.json');
  fs.writeFileSync(f, JSON.stringify({ ...readIn(p.dir, 'deliverables/DL01.json'), content_sha256: sha(p.dlFile) }, null, 2));
  const r = verify(p.dir);
  assert.equal(r.code, 2, '登记与文件一起改得天衣无缝也不行：事件里记着登记时的哈希');
  assert.match(r.out + r.err, /E_LOG_EVENT/);
});

test('M1 签收闸：没做完不能发起（E_MILESTONE_NOT_READY）；没发起就签（E_SIGNOFF_MISSING）；实现方签（E_SIGNOFF）', (t) => {
  const ctx = plainCouncil();
  const p = cliProject(t, ctx);
  // 任务没 done → 不能发起
  assert.equal(pj(['task', 'status', 'T02', 'doing', '--root', p.dir]).code, 0);
  const notReady = proposeM(p);
  assert.equal(notReady.code, 2, notReady.out + notReady.err);
  assert.match(notReady.out + notReady.err, /E_MILESTONE_NOT_READY/);
  assert.match(notReady.out + notReady.err, /T02/);
  assert.ok(!has(p.parent, '.council'), '没发起成功就不该建登记簿');
  assert.equal(pj(['task', 'status', 'T02', 'done', '--root', p.dir]).code, 0);
  // 里程碑下没有交付物 → 不能发起（新里程碑只挂 T01，T01 下没登记交付物）
  assert.equal(pj(['milestone', 'add', 'M02', '--decision', 'D01', '--tasks', 'T01', '--acceptance', 'x', '--root', p.dir]).code, 0);
  const noDl = proposeM(p, 'M02');
  assert.equal(noDl.code, 2);
  assert.match(noDl.out + noDl.err, /E_MILESTONE_NOT_READY/);
  assert.match(noDl.out + noDl.err, /交付物/);
  // 没发起就签
  const noPropose = signM(p);
  assert.equal(noPropose.code, 2, noPropose.out + noPropose.err);
  assert.match(noPropose.out + noPropose.err, /E_SIGNOFF_MISSING/);
  assert.equal(pj(['milestone', 'signoff', 'M01', '--root', p.dir, '--registry', p.registry]).code, 1, '缺 --by 是用法错');
  // 发起：登记簿落一条 pending，绑定值 = 当前的决策文件、交付物、日志头
  const prop = proposeM(p);
  assert.equal(prop.code, 0, prop.out + prop.err);
  const e = registryOf(p).find((x) => x.kind === 'milestone-signoff');
  assert.equal(e.status, 'pending');
  assert.equal(e.project, p.id);
  assert.equal(e.bound.decision, 'D01');
  assert.match(e.bound.decision_file_sha256, /^[0-9a-f]{64}$/);
  // 绑定逐项核：交付物的编号 / 路径 / 版本 / 完整内容哈希，日志头与条数
  assert.deepEqual(e.bound.deliverables, [{ id: 'DL01', path: '../out.txt', version: '2.0.0', content_sha256: sha(p.dlFile) }]);
  assert.match(e.bound.log_head_sha256, /^[0-9a-f]{64}$/);
  assert.equal(e.bound.log_head_sha256, logEvents(p.dir).at(-1).sha, '绑的日志头 = 最后一条事件的 sha');
  assert.equal(e.bound.log_length, logEvents(p.dir).length, '绑的是含「发起」事件在内的日志头');
  // 实现方不能签：内置名单、环境变量名单（不分大小写）各一条
  for (const [by, env] of [['实现方', {}], ['角色A', { COUNCIL_IMPLEMENTERS: '角色A' }], ['rolex', { COUNCIL_IMPLEMENTERS: 'RoleX' }]]) {
    const r = pj(['milestone', 'signoff', 'M01', '--by', by, '--root', p.dir, '--registry', p.registry], env);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_SIGNOFF/);
    assert.match(r.out + r.err, /实现方/);
  }
  // 发起人不能签自己发起的（不靠名单的职责分离）：换一个不在任何名单里的名字，另起一个项目测
  {
    const q = cliProject(t, plainCouncil());
    assert.equal(pj(['milestone', 'propose', 'M01', '--root', q.dir, '--registry', q.registry, '--by', '发起人丙']).code, 0);
    const selfSign = pj(['milestone', 'signoff', 'M01', '--by', '发起人丙', '--root', q.dir, '--registry', q.registry]);
    assert.equal(selfSign.code, 2, selfSign.out + selfSign.err);
    assert.match(selfSign.out + selfSign.err, /E_SIGNOFF/);
    assert.match(selfSign.out + selfSign.err, /同一个/);
  }
  assert.equal(registryOf(p).find((x) => x.id === e.id).status, 'pending', '被拒的签收不许动登记簿');
  assert.ok(!logEvents(p.dir).some((x) => x.kind === 'milestone' && x.summary.startsWith('signoff ')), '被拒的签收不许记事件');
  // 标准侧签 → accepted；日志多一条签收事件
  const ok = pj(['milestone', 'signoff', 'M01', '--by', '角色B', '--witness', '见证人', '--root', p.dir, '--registry', p.registry]);
  assert.equal(ok.code, 0, ok.out + ok.err);
  const e2 = registryOf(p).find((x) => x.id === e.id);
  assert.deepEqual([e2.status, e2.decided_by, e2.witness], ['accepted', '角色B', '见证人']);
  assert.deepEqual(logEvents(p.dir).filter((x) => x.kind === 'milestone' && /^(propose|signoff) /.test(x.summary)).map((x) => x.summary), [`propose M01 entry=${e.id}`, `signoff M01 by=角色B entry=${e.id} witness=见证人`]);
  assert.equal(verify(p.dir).code, 0);
  // 再签一次：没有待签的了
  const twice = signM(p);
  assert.equal(twice.code, 2);
  assert.match(twice.out + twice.err, /E_SIGNOFF_MISSING/);
  // 现有签收台的 --accept/--reject 与信箱 --ask 都不碰里程碑签收（否则「实现方不签」能从那边绕过去）
  assert.equal(proposeM(p).code, 0);
  const pending = registryOf(p).filter((x) => x.kind === 'milestone-signoff' && x.status === 'pending').at(-1);
  const viaDesk = run(['signoff', '--root', p.parent, '--accept', pending.id, '--by', '签收员', '--registry', p.registry]);
  assert.equal(viaDesk.code, 2, viaDesk.out + viaDesk.err);
  assert.match(viaDesk.out + viaDesk.err, /E_SIGNOFF/);
  assert.match(viaDesk.out + viaDesk.err, /里程碑/);
  assert.equal(registryOf(p).find((x) => x.id === pending.id).status, 'pending');
  // 旧签收台的「崩溃恢复」也不许碰里程碑条目：伪造一份指向它的签收日志（哈希对得上），再走 --accept——条目必须还是 pending（复核 C-11）
  const msFile = path.join(p.dir, 'milestones', 'M01.json');
  const msSha = sha(msFile);
  fs.writeFileSync(`${p.registry}.journal.json`, JSON.stringify({ at: '2026-11-28T19:00+08:00', op: 'accept', id: pending.id, doc_abs: msFile, sha256_before: msSha, sha256_after: msSha, by: '角色B' }));
  const viaJournal = run(['signoff', '--root', p.parent, '--accept', pending.id, '--by', '签收员', '--registry', p.registry]);
  assert.equal(viaJournal.code, 2, viaJournal.out + viaJournal.err);
  assert.equal(registryOf(p).find((x) => x.id === pending.id).status, 'pending', '恢复日志不许把里程碑条目改成 accepted');
  fs.rmSync(`${p.registry}.journal.json`, { force: true });
  const viaReject = run(['signoff', '--root', p.parent, '--reject', pending.id, '--by', '签收员', '--requires', 'x', '--registry', p.registry]);
  assert.equal(viaReject.code, 2);
  const viaMail = run(['mailbox', '--ask', pending.id, '--by', '签收员', '--root', tmpRoot(t, 'project-2m1-mail-'), '--registry', p.registry]);
  assert.equal(viaMail.code, 2, viaMail.out + viaMail.err);
  assert.match(viaMail.out + viaMail.err, /E_MAILBOX/);
  // 签收台的 --list 认得里程碑条目（不崩、能看）
  const list = run(['signoff', '--list', '--root', p.parent, '--registry', p.registry]);
  assert.equal(list.code, 0, list.out + list.err);
  assert.match(list.out, /里程碑 M01/);
});

test('M1 签收绑定时点：发起之后项目再变 → 这条不能签（E_SIGNOFF_STALE），重新发起才行；旧的待签条目标 stale', (t) => {
  const ctx = plainCouncil();
  const p = cliProject(t, ctx);
  assert.equal(proposeM(p).code, 0);
  const s1 = registryOf(p).find((x) => x.status === 'pending');
  // 追加一条与里程碑无关的事件：日志头变了
  assert.equal(pj(['task', 'add', '后来的任务', '--under', 'D01', '--acceptance', 'sha256:' + 'd'.repeat(64), '--root', p.dir]).code, 0);
  const r = signM(p);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_SIGNOFF_STALE/);
  assert.equal(registryOf(p).find((x) => x.id === s1.id).status, 'pending');
  // 重新发起：旧的那条标 stale，新的可签
  assert.equal(proposeM(p).code, 0);
  assert.equal(registryOf(p).find((x) => x.id === s1.id).status, 'stale');
  const ok = signM(p);
  assert.equal(ok.code, 0, ok.out + ok.err);
  // 里程碑范围内的东西变了（交付物改一个字节）：连发起都被拦（R18/R27）
  fs.writeFileSync(p.dlFile, fs.readFileSync(p.dlFile, 'utf8') + '改\n');
  const dr = proposeM(p);
  assert.equal(dr.code, 2, dr.out + dr.err);
  assert.match(dr.out + dr.err, /E_MILESTONE_NOT_READY/);
  assert.match(dr.out + dr.err, /DL01/);
  // 状态没变时重复发起：不重复造待签条目，提示直接签那条
  const q = cliProject(t, ctx);
  assert.equal(proposeM(q).code, 0);
  const again = proposeM(q);
  assert.equal(again.code, 2, again.out + again.err);
  assert.match(again.out + again.err, /E_SIGNOFF/);
  assert.equal(registryOf(q).filter((x) => x.status === 'pending').length, 1);
});

test('M1 certify 反例：没签收 / 会商场次没有独立审核 / 交付物不属于里程碑 / 决策已被取代 → 不出证，status 不动', (t) => {
  const noCerts = (p) => fs.readdirSync(path.join(p.dir, 'certificates')).length;
  {   // 没签收
    const p = cliProject(t, plainCouncil());
    const r = certifyM(p);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_SIGNOFF_MISSING/);
    assert.equal(noCerts(p), 0);
    assert.equal(readIn(p.dir, 'project.json').status, 'active');
  }
  {   // 签了，但会商场次没有独立审核记录：audit 是证书必填项，不许空着出证
    const p = cliProject(t, plainCouncil());
    assert.equal(proposeM(p).code, 0);
    assert.equal(signM(p).code, 0);
    const r = certifyM(p);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_NOT_REVIEWED/);
    assert.equal(noCerts(p), 0);
    assert.equal(readIn(p.dir, 'project.json').status, 'active');
  }
  {   // 交付物不属于里程碑（挂在里程碑外的任务上）
    const p = cliProject(t, reviewedCouncil());
    assert.equal(proposeM(p).code, 0);
    assert.equal(signM(p).code, 0);
    assert.equal(pj(['task', 'add', '里程碑外的活', '--under', 'D01', '--acceptance', 'sha256:' + 'f'.repeat(64), '--root', p.dir]).code, 0);
    assert.equal(pj(['task', 'status', 'T03', 'done', '--root', p.dir]).code, 0);
    assert.equal(pj(['deliver', 'DL02', p.dlFile, '--task', 'T03', '--dl-version', '2.0.0', '--root', p.dir]).code, 0);
    const r = certifyM(p, 'DL02');
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_CERT_BAD/);
    assert.match(r.out + r.err, /不在里程碑/);
    assert.equal(noCerts(p), 0);
  }
  {   // 决策已被取代
    const p = cliProject(t, reviewedCouncil());
    assert.equal(pj(['link', 'D02', plainCouncil().cdir, '--root', p.dir, '--spec-version', 'v1.14', '--supersedes', 'D01']).code, 0);
    const r = proposeM(p);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_MILESTONE_NOT_READY/);
    assert.match(r.out + r.err, /取代/);
  }
});

test('M1 certify 正向：发起 → 标准侧签 → 出证；verify 0、status=delivered、verify-cert --root 与 --self 都过', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  // 模拟上一次出证在「写 status」之后崩溃：留下没有证书的 delivered——certify 要自己把它对齐回来，不能卡死
  fs.writeFileSync(path.join(p.dir, 'project.json'), JSON.stringify({ ...readIn(p.dir, 'project.json'), status: 'delivered' }, null, 2));
  const r = certifyM(p);
  assert.equal(r.code, 0, r.out + r.err);
  const certs = fs.readdirSync(path.join(p.dir, 'certificates'));
  assert.equal(certs.length, 1);
  assert.match(certs[0], /^cert-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}[+-]\d{2}-\d{2}\.json$/, '文件名不许带冒号（Windows）');
  const certFile = path.join(p.dir, 'certificates', certs[0]);
  const cert = JSON.parse(fs.readFileSync(certFile, 'utf8'));
  assert.deepEqual([cert.milestone, cert.deliverable.id, cert.deliverable.version, cert.decision.id, cert.provenance.tool_version], ['M01', 'DL01', '2.0.0', 'D01', SELF_VERSION]);
  assert.equal(cert.signer.signed_by, '角色B', '签收人原样来自签收簿');
  assert.equal(cert.signer.witness, undefined);
  assert.equal(cert.audit.records[0].verdict, 'pass', 'audit 原样抄审核记录');
  assert.equal(cert.audit.review.seats.length, 1);
  const v = verify(p.dir);
  assert.equal(v.code, 0, v.out + v.err);
  assert.equal(readIn(p.dir, 'project.json').status, 'delivered', '有证书 → delivered（R06）');
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 0, a.out + a.err);
  const b = run(['project', 'verify-cert', certFile, '--self']);
  assert.equal(b.code, 0, b.out + b.err);
  assert.match(b.out, /未验原文件/);
  // 出证不追加日志事件（证书绑的是签收时点的日志头，记事件会让证书立刻过期）
  assert.equal(logEvents(p.dir).filter((e) => e.kind === 'milestone' && /^(propose|signoff) /.test(e.summary)).length, 2);
  const s = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.equal(s.code, 0, s.out + s.err);
  assert.match(s.out, /delivered/);
  assert.match(s.out, /证书 1/);
  // verify-cert --root（复核 C-12/C-13）：登记的版本被改、manifest 的字节数被改，都要拒；--self：manifest 少了交付物那条也要拒
  {
    const f = path.join(p.dir, 'deliverables', 'DL01.json');
    const reg = fs.readFileSync(f, 'utf8');
    editJson(f, (o) => ({ ...o, version: '2.0.1' }));
    const x = run(['project', 'verify-cert', certFile, '--root', p.dir]);
    assert.equal(x.code, 2, x.out + x.err);
    assert.match(x.out + x.err, /E_DELIVERABLE_DRIFT/);
    fs.writeFileSync(f, reg);
  }
  for (const [name, mode, tweak, re] of [
    ['manifest 字节数被改', ['--root', p.dir], (c) => { c.manifest[0].bytes += 1; }, /E_HASH_MISMATCH/],
    ['--self：manifest 缺交付物条目', ['--self'], (c) => { c.manifest = c.manifest.filter((e) => e.path !== cert.deliverable.path); }, /E_CERT_BAD/],
  ]) {
    const tweaked = JSON.parse(JSON.stringify(cert));
    tweak(tweaked);
    delete tweaked.self_sha256;
    tweaked.self_sha256 = r16Self(tweaked);
    fs.writeFileSync(certFile, JSON.stringify(tweaked, null, 2));
    const x = run(['project', 'verify-cert', certFile, ...mode]);
    assert.equal(x.code, 2, `${name}：${x.out}${x.err}`);
    assert.match(x.out + x.err, re, name);
    fs.writeFileSync(certFile, JSON.stringify(cert, null, 2));   // 还原
  }
  assert.equal(run(['project', 'verify-cert', certFile, '--root', p.dir]).code, 0, '还原后应当重新通过');
});

test('M1 R27：签收后交付物改一个字节 → certify 拒；改回原字节才出证；失败不许把 status 改成 delivered', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  // 签收之后只是多记了一条与里程碑无关的事件：这张签收也不覆盖「现在」，不出证
  assert.equal(pj(['task', 'add', '签收之后才加的任务', '--under', 'D01', '--acceptance', 'sha256:' + 'e'.repeat(64), '--root', p.dir]).code, 0);
  const unrelated = certifyM(p);
  assert.equal(unrelated.code, 2, unrelated.out + unrelated.err);
  assert.match(unrelated.out + unrelated.err, /E_SIGNOFF_STALE/);
  assert.equal(fs.readdirSync(path.join(p.dir, 'certificates')).length, 0);
  assert.equal(readIn(p.dir, 'project.json').status, 'active');
  // 重新发起、重签后：交付物改一个字节 → 还是拒
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  const orig = fs.readFileSync(p.dlFile);
  fs.writeFileSync(p.dlFile, Buffer.concat([orig, Buffer.from('改\n')]));
  const r = certifyM(p);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_SIGNOFF_STALE|E_DELIVERABLE_DRIFT/);
  assert.equal(fs.readdirSync(path.join(p.dir, 'certificates')).length, 0, '不许出证');
  assert.equal(readIn(p.dir, 'project.json').status, 'active');
  // 文件和登记一起改（想绕过漂移检查）：创建事件里的内容指纹对不上，照样红
  const f2 = path.join(p.dir, 'deliverables', 'DL01.json');
  const reg0 = fs.readFileSync(f2, 'utf8');
  fs.writeFileSync(f2, JSON.stringify({ ...readIn(p.dir, 'deliverables/DL01.json'), content_sha256: sha(p.dlFile) }, null, 2));
  const both = certifyM(p);
  assert.equal(both.code, 2, both.out + both.err);
  assert.match(both.out + both.err, /E_LOG_EVENT/);
  assert.equal(fs.readdirSync(path.join(p.dir, 'certificates')).length, 0, '不许出证');
  fs.writeFileSync(f2, reg0);
  fs.writeFileSync(p.dlFile, orig);
  assert.equal(certifyM(p).code, 0);
  assert.equal(readIn(p.dir, 'project.json').status, 'delivered');
});

// ═══ 2.0 M2：进门四件（标准侧 v1.3 裁定 R45–R48）+ E-1/E-2 ═════════════════════════════
// 出证夹具三连：发起 → 签收 → 出证；返回项目与那张证书的路径。
const certifyd = (t, ctx) => {
  const p = cliProject(t, ctx);
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const certs = fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json'));
  assert.equal(certs.length, 1);
  return { p, certFile: path.join(p.dir, 'certificates', certs[0]) };
};

test('M2 R45-a/d：出证后追加事件不红；输出与 JSON 标明「出证后追加 K 条（不影响本证书）」；没追加时 log_appended 是 0', (t) => {
  const { p, certFile } = certifyd(t, reviewedCouncil());
  const j0 = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.equal(j0.certificates.length, 1);
  assert.equal(j0.certificates[0].log_appended, 0, '没追加时 log_appended 必须是 0，且字段必须在');
  assert.equal(j0.ok, true);
  assert.equal(pj(['task', 'add', '出证之后才加的任务', '--under', 'D01', '--acceptance', 'sha256:' + 'e'.repeat(64), '--root', p.dir]).code, 0);
  const r = verify(p.dir);
  assert.equal(r.code, 0, 'R45：追加不红——' + r.out + r.err);
  assert.match(r.out, /出证后追加 1 条（不影响本证书）/);
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.equal(j.certificates[0].log_appended, 1);
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 0, a.out + a.err);
  assert.match(a.out, /出证后追加 1 条（不影响本证书）/);
  const aj = JSON.parse(run(['project', 'verify-cert', certFile, '--root', p.dir, '--json']).out);
  assert.equal(aj.log_appended, 1);
});

test('M2 R45-b：出证后把日志末条删掉（短于证书的 length）→ verify 与 verify-cert 都 exit 2 E_LOG_CHAIN', (t) => {
  const { p, certFile } = certifyd(t, reviewedCouncil());
  const logFile = path.join(p.dir, 'project-log.md');
  const lines = fs.readFileSync(logFile, 'utf8').split('\n');
  const idxs = lines.map((l, i) => (l.startsWith('- ') ? i : -1)).filter((i) => i >= 0);
  lines.splice(idxs.at(-1), 1);
  fs.writeFileSync(logFile, lines.join('\n'));
  const r = verify(p.dir);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_LOG_CHAIN/);
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 2, a.out + a.err);
  assert.match(a.out + a.err, /E_LOG_CHAIN/);
});

test('M2 R45-c：改中间一条事件并把整条链重算自洽 → verify 与 verify-cert 都 exit 2 E_LOG_CHAIN（证书钉的是第 N 条）', (t) => {
  const { p, certFile } = certifyd(t, reviewedCouncil());
  const logFile = path.join(p.dir, 'project-log.md');
  const lines = fs.readFileSync(logFile, 'utf8').split('\n');
  const idxs = lines.map((l, i) => (l.startsWith('- ') ? i : -1)).filter((i) => i >= 0);
  lines[idxs[0]] = lines[idxs[0]].replace(/create (\S+)/, 'create $1x');   // 改第一条的正文
  let prev = 'genesis';
  for (const i of idxs) {   // 后面所有条目的 prev/sha 重算到自洽：链本身挑不出毛病，证书照样要红
    const base = lines[i].replace(/ sha=[0-9a-f]{64}$/, '').replace(/ prev=(genesis|[0-9a-f]{64})$/, '');
    const line = `${base} prev=${prev}`;
    const s = shaText(prev + '\n' + line);
    lines[i] = `${line} sha=${s}`;
    prev = s;
  }
  fs.writeFileSync(logFile, lines.join('\n'));
  const r = verify(p.dir);
  assert.equal(r.code, 2, '链自洽但不再是出证时那段：必须红');
  assert.match(r.out + r.err, /E_LOG_CHAIN/);
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 2, a.out + a.err);
  assert.match(a.out + a.err, /E_LOG_CHAIN/);
});

test('M2 R46：重推超时不拉红，第一行必须写明未完成项；JSON 可见；不超时时第一行没有「未完成」', (t) => {
  const p = cliProject(t, plainCouncil());
  const slow = run(['project', 'verify', '--root', p.dir], { COUNCIL_RETALLY_TIMEOUT_MS: '-1' });
  assert.equal(slow.code, 0, slow.out + slow.err);
  assert.ok(slow.out.startsWith('校验通过（有 1 项未完成：重推超时）'), '第一行：' + slow.out.split('\n')[0]);
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json'], { COUNCIL_RETALLY_TIMEOUT_MS: '-1' }).out);
  assert.equal(j.ok, true);
  assert.equal(j.retally, 'timeout');
  assert.deepEqual(j.unchecked, [{ decision: 'D01', item: 'retally', reason: 'timeout' }]);
  assert.equal(j.unfinished, 1);
  const jf = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.equal(jf.retally, 'ok');
  assert.equal(jf.unfinished, 0);
  assert.deepEqual(jf.unchecked, []);
  assert.equal(jf.checked, j.checked + 1, '超时那次不计入 checked');
  const fast = run(['project', 'verify', '--root', p.dir]);
  assert.ok(!fast.out.split('\n')[0].includes('未完成'), '不超时的第一行不许出现「未完成」');
});

test('M2 E-1：--no-retally 显式声明未重推；票被改时声明在案不红，不带就红', (t) => {
  const p = cliProject(t, plainCouncil());
  const r = run(['project', 'verify', '--root', p.dir, '--no-retally']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(r.out.split('\n')[0].startsWith('校验通过（有 1 项未完成：本次未重推票表）'), r.out.split('\n')[0]);
  assert.match(r.out, /本次未重推票表/);
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--no-retally', '--json']).out);
  assert.equal(j.retally, 'skipped');
  assert.equal(j.retallyOff, true);
  assert.deepEqual(j.unchecked, [{ decision: 'D01', item: 'retally', reason: 'skipped' }]);
  const ctx2 = makeCouncil(t);   // 用独立的场次做篡改，别碰共用的那一份
  const p2 = cliProject(t, ctx2);
  const vf = path.join(ctx2.cdir, 'votes', 'aa.json');
  const v = JSON.parse(fs.readFileSync(vf, 'utf8'));
  v.votes[0].reason = '被改过的理由';
  fs.writeFileSync(vf, JSON.stringify(v, null, 2));
  const r2 = run(['project', 'verify', '--root', p2.dir, '--no-retally']);
  assert.equal(r2.code, 0, '没重推所以不红（声明在案）');
  assert.match(r2.out, /本次未重推票表/);
  const r3 = run(['project', 'verify', '--root', p2.dir]);
  assert.equal(r3.code, 2);
  assert.match(r3.out + r3.err, /E_TALLY_MISMATCH/);
});

test('M2 E-2：版本不同未重推 → 第一行写明（R40 的显式列出升级为第一行）', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx, { withCert: false, toolVersion: '1.20.0' });
  const r = run(['project', 'verify', '--root', p.dir]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(r.out.split('\n')[0].startsWith('校验通过（有 1 项未完成：版本不同未重推）'), r.out.split('\n')[0]);
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.equal(j.retally, 'unsupported(version)');
  assert.equal(j.unchecked[0].reason, 'unsupported(version)');
});

test('M2 R47：决策人可以自签（含自己发起的），必须留痕；登记簿、日志、证书三处都能看到', (t) => {
  const DM = DECISION_MAKER;
  const p = cliProject(t, reviewedCouncil());
  const noReason = pj(['milestone', 'signoff', 'M01', '--by', DM, '--root', p.dir, '--registry', p.registry]);
  assert.equal(noReason.code, 1, noReason.out + noReason.err);
  assert.match(noReason.out + noReason.err, /self-sign-reason/);
  assert.equal(pj(['milestone', 'propose', 'M01', '--by', DM, '--root', p.dir, '--registry', p.registry]).code, 0);
  const reason = '我核对过 产出与验收一致';
  const ok = pj(['milestone', 'signoff', 'M01', '--by', DM, '--self-sign-reason', reason, '--root', p.dir, '--registry', p.registry]);
  assert.equal(ok.code, 0, ok.out + ok.err);
  const e = registryOf(p).find((x) => x.kind === 'milestone-signoff' && x.status === 'accepted');
  assert.equal(e.decided_by, DM);
  assert.equal(e.self_signed, true);
  assert.equal(e.self_sign_reason, reason);
  const last = logEvents(p.dir).at(-1);
  assert.ok(last.summary.includes('self_signed=true'), '签收事件带自签痕迹（进哈希链）：' + last.summary);
  assert.ok(last.summary.includes(`reason="${reason}"`), '原因进事件（带空格要加引号）：' + last.summary);
  assert.equal(certifyM(p).code, 0);
  const j = JSON.parse(pj(['status', '--root', p.dir, '--json']).out);
  const certFile = path.join(p.dir, 'certificates', j.certificates[0].file);
  const cert = JSON.parse(fs.readFileSync(certFile, 'utf8'));
  assert.equal(cert.signer.self_signed, true);
  assert.equal(cert.signer.self_sign_reason, reason);
  const vc = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(vc.code, 0, vc.out + vc.err);
  assert.match(vc.out, /决策人自签/);
  const v = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.deepEqual(v.selfSigned, [{ milestone: 'M01', entry: e.id, by: DM, reason }]);
  const s = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.match(s.out, /自签/);
});

test('M2 R47-5：非决策人带 --self-sign-reason → 拒；实现方带原因自签 → 仍然拒；其余从严不变', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  const notDM = pj(['milestone', 'signoff', 'M01', '--by', '角色B', '--self-sign-reason', 'x', '--root', p.dir, '--registry', p.registry]);
  assert.equal(notDM.code, 2);
  assert.match(notDM.out + notDM.err, /E_SIGNOFF/);
  const impl = pj(['milestone', 'signoff', 'M01', '--by', '实现方', '--self-sign-reason', 'x', '--root', p.dir, '--registry', p.registry]);
  assert.equal(impl.code, 2);
  assert.match(impl.out + impl.err, /E_SIGNOFF/);
  assert.equal(registryOf(p).filter((x) => x.status === 'accepted').length, 0, '两次被拒都不许记账');
  const q = cliProject(t, plainCouncil());
  assert.equal(pj(['milestone', 'propose', 'M01', '--by', '发起人丙', '--root', q.dir, '--registry', q.registry]).code, 0);
  const self = pj(['milestone', 'signoff', 'M01', '--by', '发起人丙', '--root', q.dir, '--registry', q.registry]);
  assert.equal(self.code, 2);
  assert.match(self.out + self.err, /同一个/);
});

test('M2 R48：project adopt 给手搭对象补记创建事件；verify 放行但列明；dry-run 与幂等', (t) => {
  const ctx = plainCouncil();
  const p0 = makeProject(t, ctx, { withCert: false, toolVersion: SELF_VERSION });
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), '# 手搭\n');
  assert.equal(verify(p0.dir).code, 2, '手搭没补记之前是红的');
  const dry = pj(['adopt', '--root', p0.dir, '--dry-run']);
  assert.equal(dry.code, 0, dry.out + dry.err);
  assert.match(dry.out, /只列不写/);
  assert.match(dry.out, /5 个对象/);
  assert.equal(logEvents(p0.dir).length, 0, 'dry-run 不写盘');
  const r = pj(['adopt', '--root', p0.dir, '--by', '角色A']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /已补记 5 个对象/);
  const evs = logEvents(p0.dir);
  assert.equal(evs.length, 5);
  assert.ok(evs.every((e) => e.summary.includes('adopted=true') && /obj=[0-9a-f]{64}/.test(e.summary)), JSON.stringify(evs.map((x) => x.summary)));
  const v = verify(p0.dir);
  assert.equal(v.code, 0, v.out + v.err);
  assert.match(v.out, /5 个对象是补记的（不是命令建的）/);
  const j = JSON.parse(run(['project', 'verify', '--root', p0.dir, '--json']).out);
  assert.equal(j.adopted.length, 5);
  assert.deepEqual(j.adopted.map((x) => x.kind).sort(), ['decision', 'deliverable', 'milestone', 'task', 'task']);
  const again = pj(['adopt', '--root', p0.dir]);
  assert.equal(again.code, 0);
  assert.match(again.out, /没有需要补记的对象/);
  assert.equal(logEvents(p0.dir).length, 5, '幂等：不重复补');
});

test('M2 R48-3：补记带上当前 status 与 superseded_by；补记之后命令继续可用', (t) => {
  const c1 = plainCouncil();
  const c2 = makeCouncil(t);
  const p = makeProject(t, c1, { withCert: false, toolVersion: SELF_VERSION });
  assert.equal(pj(['link', 'D02', c2.cdir, '--root', p.dir, '--spec-version', 'v1.14', '--supersedes', 'D01']).code, 0);
  fs.writeFileSync(path.join(p.dir, 'project-log.md'), '# 手搭\n');
  assert.equal(verify(p.dir).code, 2);
  const r = pj(['adopt', '--root', p.dir, '--by', '角色A']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /已补记 6 个对象/);
  assert.equal(readIn(p.dir, 'decisions/D01.json').superseded_by, 'D02', '补记不许改对象文件');
  const v = verify(p.dir);
  assert.equal(v.code, 0, v.out + v.err);
  assert.equal(pj(['task', 'status', 'T01', 'doing', '--root', p.dir]).code, 0);
  assert.equal(verify(p.dir).code, 0);
  assert.equal(readIn(p.dir, 'tasks/T01.json').status, 'doing');
  assert.equal(pj(['task', 'status', 'T01', 'done', '--root', p.dir]).code, 0);
  assert.equal(verify(p.dir).code, 0);
});

test('M1 status：只读（跑前跑后逐文件 sha 一致）、列出对象与签收；--json 可解析', (t) => {
  const p = cliProject(t, plainCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  const before = snapDir(p.dir);
  const regBefore = shaText(fs.readFileSync(p.registry));
  const s = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.equal(s.code, 0, s.out + s.err);
  for (const needle of ['cli-proj-01', 'D01', 'passed', 'K01', 'T01', 'T02', 'M01', 'DL01', '2.0.0', '已签', '角色B']) {
    assert.ok(s.out.includes(needle), `status 输出缺 ${needle}：\n${s.out}`);
  }
  assert.deepEqual(snapDir(p.dir), before, 'status 只读');
  assert.equal(shaText(fs.readFileSync(p.registry)), regBefore, 'status 只读');
  const j = pj(['status', '--root', p.dir, '--registry', p.registry, '--json']);
  assert.equal(j.code, 0, j.out + j.err);
  const o = JSON.parse(j.out);
  assert.equal(o.ok, true);
  assert.equal(o.project.id, 'cli-proj-01');
  assert.equal(o.status, 'active');
  assert.deepEqual(o.counts, { decision: 1, task: 2, milestone: 1, deliverable: 1, certificate: 0 });
  assert.equal(o.milestones[0].signoff.status, 'accepted');
  // 不给 --registry 时读默认登记簿（项目目录上一层），与显式给的是同一条
  const d = JSON.parse(pj(['status', '--root', p.dir, '--json']).out);
  assert.deepEqual(d.milestones[0].signoff, o.milestones[0].signoff);
});

test('M1 --json：写命令成功输出 { ok:true, … }；业务失败输出 { ok:false, failures:[{ code, next }] }，退出码不变', (t) => {
  const parent = tmpRoot(t, 'project-2m1-');
  const ok = pj(['new', 'json-proj', '--root', parent, '--goal', 'g', '--privacy', '本机', '--json']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  const o = JSON.parse(ok.out);
  assert.deepEqual([o.ok, o.project.id, o.project.status], [true, 'json-proj', 'planning']);
  const bad = pj(['new', 'json-proj', '--root', parent, '--goal', 'g', '--privacy', '本机', '--json']);
  assert.equal(bad.code, 2);
  const b = JSON.parse(bad.out);
  assert.equal(b.ok, false);
  assert.equal(b.failures[0].code, 'E_EXISTS');
  assert.ok(b.failures[0].next.length > 8, 'JSON 里也带下一步（R29）');
  const u = pj(['link', 'D01', 'x', '--root', path.join(parent, 'json-proj'), '--json']);
  assert.equal(u.code, 1);
  assert.equal(JSON.parse(u.out).failures[0].code, 'E_USAGE');
});

// ── 第三方复核（GPT 线，2026-11-28）指出的洞：逐条有用例 ─────────────────────────────
const editJson = (file, fn) => { const j = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(file, JSON.stringify(fn(j), null, 2)); };

test('M1 对象指纹（复核 A-1/A-2/A-13）：手拷一份改号、手改标题/结论/验收口径/superseded_by → verify E_LOG_EVENT；假证书目录不算证书', (t) => {
  const ctx = plainCouncil();
  const p = cliProject(t, ctx);
  assert.equal(verify(p.dir).code, 0, '改之前是绿的');
  // 累加着改：每次 verify 都要点名这次改的东西（之前几次的失败还在，所以要认「这次新增的那条」）
  const steps = [
    ['deliverables/DL02.json', (dir) => fs.writeFileSync(path.join(dir, 'deliverables', 'DL02.json'), JSON.stringify({ ...readIn(dir, 'deliverables/DL01.json'), id: 'DL02' }, null, 2)), /E_LOG_EVENT/],
    ['tasks/T01.json', (dir) => editJson(path.join(dir, 'tasks', 'T01.json'), (o) => ({ ...o, title: '被改的标题' })), /E_LOG_EVENT/],
    ['decisions/D01.json', (dir) => editJson(path.join(dir, 'decisions', 'D01.json'), (o) => ({ ...o, outcome: { status: 'failed' } })), /E_LOG_EVENT/],
    ['milestones/M01.json', (dir) => editJson(path.join(dir, 'milestones', 'M01.json'), (o) => ({ ...o, acceptance: '随便就算完成' })), /E_LOG_EVENT/],
    ['decisions/D01.json:superseded_by', (dir) => editJson(path.join(dir, 'decisions', 'D01.json'), (o) => ({ ...o, superseded_by: 'D02' })), /E_LOG_EVENT/],
    ['project.json:status', (dir) => { fs.mkdirSync(path.join(dir, 'certificates', 'pretend.json')); editJson(path.join(dir, 'project.json'), (o) => ({ ...o, status: 'delivered' })); }, /E_STATUS_MISMATCH/],
  ];
  for (const [needle, mutate, re] of steps) {
    mutate(p.dir);
    const r = verify(p.dir);
    assert.equal(r.code, 2, needle);
    assert.match(r.out + r.err, re, needle);
    assert.ok((r.out + r.err).includes(needle), `${needle}：失败里要点名它`);
  }
  assert.equal(fs.readdirSync(path.join(p.dir, 'certificates'), { withFileTypes: true }).filter((e) => e.isFile()).length, 0, '前提：证书目录里只有那个假目录');
});

test('M1 签出防伪（复核 C-1/C-2/C-6）：只改登记簿伪造「已签」→ 不出证；绑定哈希只差一位也作废；审核模型为空不出证', (t) => {
  {   // 只改登记簿：待签改成已签，签收时点的头/条数填成当前值——日志里没有那条签收事件，出证必须拒
    const p = cliProject(t, reviewedCouncil());
    assert.equal(proposeM(p).code, 0);
    editJson(p.registry, (reg) => {
      const e = reg.entries.find((x) => x.kind === 'milestone-signoff');
      Object.assign(e, { status: 'accepted', decided_by: '角色B', decided_at: '2026-11-28T18:00+08:00', accepted_log_head_sha256: e.bound.log_head_sha256, accepted_log_length: e.bound.log_length });
      return reg;
    });
    const r = certifyM(p);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_SIGNOFF_STALE/);
    assert.match(r.out + r.err, /签收事件/);
    assert.equal(fs.readdirSync(path.join(p.dir, 'certificates')).length, 0, '不许出证');
    assert.equal(readIn(p.dir, 'project.json').status, 'active');
  }
  {   // 绑定里的内容哈希只改最后一位（前 12 位不变）：全量比对才抓得住
    const p = cliProject(t, plainCouncil());
    assert.equal(proposeM(p).code, 0);
    editJson(p.registry, (reg) => {
      const d = reg.entries.find((x) => x.kind === 'milestone-signoff').bound.deliverables[0];
      d.content_sha256 = d.content_sha256.slice(0, 63) + (d.content_sha256.endsWith('0') ? '1' : '0');
      return reg;
    });
    const r = signM(p);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_SIGNOFF_STALE/);
    assert.equal(registryOf(p).filter((x) => x.status === 'accepted').length, 0, '不许记成已签');
  }
  {   // 审核记录的模型名为空：说不清它独立于谁
    const rc = makeCouncil(t, { review: true });
    const p = cliProject(t, rc);
    assert.equal(proposeM(p).code, 0);
    assert.equal(signM(p).code, 0);
    editJson(path.join(rc.cdir, 'reviews', 'review-1.json'), (o) => ({ ...o, model: '' }));
    const r = certifyM(p);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.out + r.err, /E_REVIEW_/);
    assert.equal(fs.readdirSync(path.join(p.dir, 'certificates')).length, 0, '不许出证');
  }
});

test('M1 健壮性（复核 A-18/A-19/B-4）：标题带 U+2028 能建能读回；坏输入是判据失败（exit 2）不是崩溃（exit 3）', (t) => {
  const ctx = plainCouncil();
  const p = freshProject(t);
  assert.equal(pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14']).code, 0);
  const r = pj(['task', 'add', `甲${String.fromCharCode(0x2028)}乙`, '--under', 'D01', '--acceptance', 'sha256:' + 'a'.repeat(64), '--root', p.dir]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(readIn(p.dir, 'tasks/T01.json').title, '甲 乙');
  assert.equal(verify(p.dir).code, 0, '日志要能读回：条目里不许留行分隔符');
  const notCrash = (x) => { assert.equal(x.code, 2, x.out + x.err); assert.ok(!/未预期错误/.test(x.out + x.err), '不许是未预期异常'); };
  const t01 = fs.readFileSync(path.join(p.dir, 'tasks', 'T01.json'), 'utf8');
  const pjn = fs.readFileSync(path.join(p.dir, 'project.json'), 'utf8');
  editJson(path.join(p.dir, 'tasks', 'T01.json'), (o) => ({ ...o, depends_on: 1 }));
  notCrash(verify(p.dir));
  fs.writeFileSync(path.join(p.dir, 'project.json'), 'null');
  const nul = verify(p.dir);
  notCrash(nul);
  assert.match(nul.out + nul.err, /E_SCHEMA_TYPE/);
  fs.writeFileSync(path.join(p.dir, 'tasks', 'T01.json'), t01);
  fs.writeFileSync(path.join(p.dir, 'project.json'), pjn);
  assert.equal(verify(p.dir).code, 0, '还原后重新变绿');
  // 项目目录坏了（没有 project.json）：写命令按判据失败拒，不是崩溃
  const q = freshProject(t, { id: 'broken-01' });
  fs.rmSync(path.join(q.dir, 'project.json'));
  const w = pj(['task', 'add', 'x', '--under', 'D01', '--acceptance', 'sha256:' + 'a'.repeat(64), '--root', q.dir]);
  assert.equal(w.code, 2, w.out + w.err);
  assert.ok(!/未预期错误/.test(w.out + w.err));
  // 入口结构与 verify 同口径（修复确认 D-2）：verify 会判红的入口，写命令不往里写
  const add = ['task', 'add', '再来一条', '--under', 'D01', '--acceptance', 'sha256:' + 'a'.repeat(64), '--root', p.dir];
  for (const [name, make, re] of [
    ['编号下是个目录', () => fs.mkdirSync(path.join(p.dir, 'tasks', 'T77.json')), /E_ENTRY_UNKNOWN/],
    ['编号目录里有不合规的文件名', () => { fs.rmdirSync(path.join(p.dir, 'tasks', 'T77.json')); fs.writeFileSync(path.join(p.dir, 'tasks', 'draft.json'), '{}'); }, /E_FILENAME_BAD/],
    ['项目根下有七类入口之外的东西', () => { fs.rmSync(path.join(p.dir, 'tasks', 'draft.json')); fs.mkdirSync(path.join(p.dir, 'notes')); }, /E_ENTRY_UNKNOWN/],
  ]) {
    make();
    const logNow = shaText(fs.readFileSync(path.join(p.dir, 'project-log.md')));
    const x = pj(add);
    assert.equal(x.code, 2, `${name}：${x.out}${x.err}`);
    assert.match(x.out + x.err, re, name);
    assert.equal(shaText(fs.readFileSync(path.join(p.dir, 'project-log.md'))), logNow, `${name}：拒了就不许记事件`);
  }
});

// ═══ M2 复核（两票：gpt-6.1-sol / gpt-6.2-sol，2026-11-29）指出的洞：修复后逐条有用例 ═══════════════

test('M2F-1（复核 M2-1 两票一致）：票先判不一致、随后异常 → 仍报 E_TALLY_MISMATCH，不被 timeout 盖掉', (t) => {
  const ctx = makeCouncil(t);
  const p = cliProject(t, ctx);
  fs.writeFileSync(path.join(ctx.cdir, 'votes', 'aa.json'), '{"');   // 哈希先不符，解析再炸
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), 'nope');   // 重推读候选时抛异常
  const r = run(['project', 'verify', '--root', p.dir, '--json'], { COUNCIL_RETALLY_TIMEOUT_MS: '-1' });
  assert.equal(r.code, 2, r.out + r.err);
  const j = JSON.parse(r.out);
  assert.ok(j.failures.some((f) => f.code === 'E_TALLY_MISMATCH'), '负预算下已知的不一致仍是 E_TALLY_MISMATCH：' + JSON.stringify(j.failures.map((f) => f.code)));
});

test('M2F-2（复核 M2-2 两票一致）：决策人被列进实现方名单 → 实现方拒签优先于自签例外', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(pj(['milestone', 'propose', 'M01', '--by', DECISION_MAKER, '--root', p.dir, '--registry', p.registry]).code, 0);
  const r = pj(['milestone', 'signoff', 'M01', '--by', DECISION_MAKER, '--self-sign-reason', 'x', '--root', p.dir, '--registry', p.registry], { COUNCIL_IMPLEMENTERS: DECISION_MAKER });
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_SIGNOFF/);
  assert.match(r.out + r.err, /实现方/);
  assert.equal(registryOf(p).filter((x) => x.status === 'accepted').length, 0);
  const ok = pj(['milestone', 'signoff', 'M01', '--by', DECISION_MAKER, '--self-sign-reason', '核对过 产出与验收一致', '--root', p.dir, '--registry', p.registry]);
  assert.equal(ok.code, 0, ok.out + ok.err);
});

test('M2F-3（复核 M2-3/M2-5 两票一致）：只改证书的自签原因并重算 self hash → verify 与 verify-cert --root 都红', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(pj(['milestone', 'propose', 'M01', '--by', DECISION_MAKER, '--root', p.dir, '--registry', p.registry]).code, 0);
  assert.equal(pj(['milestone', 'signoff', 'M01', '--by', DECISION_MAKER, '--self-sign-reason', '我核对过 产出与验收一致', '--root', p.dir, '--registry', p.registry]).code, 0);
  assert.equal(certifyM(p).code, 0);
  const certs = fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json'));
  const certFile = path.join(p.dir, 'certificates', certs[0]);
  const cert = JSON.parse(fs.readFileSync(certFile, 'utf8'));
  cert.signer.self_sign_reason = '事后再补的理由';
  delete cert.self_sha256;
  cert.self_sha256 = r16Self(cert);
  fs.writeFileSync(certFile, JSON.stringify(cert, null, 2));
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 2, a.out + a.err);
  assert.match(a.out + a.err, /E_CERT_BAD/);
  const v = verify(p.dir);
  assert.equal(v.code, 2, v.out + v.err);
  assert.match(v.out + v.err, /E_CERT_BAD/);
  const b = JSON.parse(run(['project', 'verify-cert', certFile, '--self', '--json']).out);   // --self 不读原文件，只带出自签声明
  assert.equal(b.self_signed, true);
  assert.equal(b.self_sign_reason, '事后再补的理由');
});

test('M2F-16（复核 M2C-1）：缩短证书 log.length 把签收事件划出前缀 → verify 与 verify-cert 都红', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const logFile = path.join(p.dir, 'project-log.md');
  const entries = logEvents(p.dir);
  const certFile = path.join(p.dir, 'certificates', fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json'))[0]);
  const cert = JSON.parse(fs.readFileSync(certFile, 'utf8'));
  cert.log = { head_sha256: entries[0].sha, length: 1 };   // 前缀缩到只剩创始事件：signoff 事件被划出核对范围
  const logText = fs.readFileSync(logFile, 'utf8');
  const firstLine = logText.split('\n').find((l) => l.startsWith('- '));
  const prefixSha = shaText(logText.slice(0, logText.indexOf(firstLine) + firstLine.length + 1));
  cert.manifest = cert.manifest.map((e) => (e.path === 'project-log.md' ? { path: 'project-log.md', sha256: prefixSha, bytes: Buffer.byteLength(logText.slice(0, logText.indexOf(firstLine) + firstLine.length + 1)) } : e));
  cert.signer = { signed_by: '张三', signed_at: cert.signer.signed_at };
  delete cert.self_sha256;
  cert.self_sha256 = r16Self(cert);
  fs.writeFileSync(certFile, JSON.stringify(cert, null, 2));
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 2, a.out + a.err);
  assert.match(a.out + a.err, /E_CERT_BAD/);
  const v = verify(p.dir);
  assert.equal(v.code, 2, v.out + v.err);
  assert.match(v.out + v.err, /E_CERT_BAD/);
});

test('M2F-17（复核 M2C-2）：证书删掉自签声明 → 与日志事件不一致，verify 与 verify-cert 都红', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(pj(['milestone', 'propose', 'M01', '--by', DECISION_MAKER, '--root', p.dir, '--registry', p.registry]).code, 0);
  assert.equal(pj(['milestone', 'signoff', 'M01', '--by', DECISION_MAKER, '--self-sign-reason', '我核对过 产出与验收一致', '--root', p.dir, '--registry', p.registry]).code, 0);
  assert.equal(certifyM(p).code, 0);
  const certFile = path.join(p.dir, 'certificates', fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json'))[0]);
  const cert = JSON.parse(fs.readFileSync(certFile, 'utf8'));
  delete cert.signer.self_signed;
  delete cert.signer.self_sign_reason;
  delete cert.self_sha256;
  cert.self_sha256 = r16Self(cert);
  fs.writeFileSync(certFile, JSON.stringify(cert, null, 2));
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 2, a.out + a.err);
  assert.match(a.out + a.err, /E_CERT_BAD/);
  const v = verify(p.dir);
  assert.equal(v.code, 2, v.out + v.err);
  assert.match(v.out + v.err, /E_CERT_BAD/);
});

test('M2F-18（复核 M2C-3）：纯异常 + 慢预算 → E_TALLY_MISMATCH，不是 timeout', (t) => {
  const ctx = makeCouncil(t);
  const p = cliProject(t, ctx);
  // 让登记的票哈希与文件一致（避免先记 mismatch），但文件本身解析就炸：纯异常路径
  const vf = path.join(ctx.cdir, 'votes', 'aa.json');
  fs.writeFileSync(vf, 'null');
  editJson(path.join(ctx.cdir, 'tally.json'), (o) => { o.inputs.votes.aa = sha(vf); return o; });
  const r = run(['project', 'verify', '--root', p.dir, '--json'], { COUNCIL_RETALLY_TIMEOUT_MS: '-1' });
  assert.equal(r.code, 2, r.out + r.err);
  const j = JSON.parse(r.out);
  assert.ok(j.failures.some((f) => f.code === 'E_TALLY_MISMATCH'), '纯异常 + 负预算 = E_TALLY_MISMATCH（不是 timeout）：' + JSON.stringify(j.failures.map((f) => f.code)));
  assert.notEqual(j.retally, 'timeout');
});

test('M2F-19（复核 M2C-4）：出证后追加 --supersedes → verify / verify-cert / status 都红，红了就不许说「不影响本证书」', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  assert.equal(pj(['link', 'D02', plainCouncil().cdir, '--root', p.dir, '--spec-version', 'v1.14', '--supersedes', 'D01']).code, 0);
  const r = verify(p.dir);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_CERT_BAD/);
  assert.match(r.out + r.err, /取代/);
  assert.ok(!/不影响本证书/.test(r.out), '证书红了就不许说「不影响本证书」：' + r.out);
  // verify-cert 与 status 同一道门槛（Claude 增量确认指出的阻塞项）
  const certFile = path.join(p.dir, 'certificates', fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json'))[0]);
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 2, a.out + a.err);
  assert.ok(!/不影响本证书/.test(a.out), 'verify-cert 红着也不许说「不影响本证书」：' + a.out);
  const s = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.ok(!/不影响本证书/.test(s.out), 'status 红着也不许说「不影响本证书」：' + s.out);
  // 正向对照（Claude 微型确认的非阻塞建议）：证明场景本身是「出证后真的追加过」，
  // 不是 log_appended=0 的空场景——否则上面的「不含该句」断言在修复前也会通过
  const aj = JSON.parse(run(['project', 'verify-cert', certFile, '--root', p.dir, '--json']).out);
  assert.equal(aj.ok, false, JSON.stringify(aj));
  assert.ok(aj.log_appended > 0, '场景必须是出证后追加过（log_appended>0）：' + JSON.stringify(aj));
  assert.match(s.out, /校验：不通过/, 'status 的正向对照：' + s.out);
  // 去掉取代关系（D02 的 supersedes 是写进 D01 文件的）：把 D01 的 superseded_by 手工还原 = 改史，红是预期的——
  // 这里只验「红的证书不打印那句话」这个门槛本身，用 --json 的失败清单确认取代关系还在
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.ok(j.failures.some((f) => f.code === 'E_CERT_BAD' && /取代/.test(f.actual)), JSON.stringify(j.failures));
});

test('M2F-22（Claude 增量确认）：adopt 遇 JSON null 的对象文件 → 按拒收处理（exit 2），不崩、一字不写', (t) => {
  const ctx = plainCouncil();
  const p0 = makeProject(t, ctx, { withCert: false, toolVersion: SELF_VERSION });
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), '# 手搭\n');
  fs.writeFileSync(path.join(p0.dir, 'tasks', 'T05.json'), 'null');
  const before = snapDir(p0.dir);
  const r = pj(['adopt', '--root', p0.dir, '--by', '角色A']);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_FILENAME_BAD/);
  assert.deepEqual(snapDir(p0.dir), before, '拒了就一字不写');
});

test('M2F-20（复核 M2C-7）：文件名与 id 不一致 → adopt 拒，且一字不写', (t) => {
  const ctx = plainCouncil();
  const p0 = makeProject(t, ctx, { withCert: false, toolVersion: SELF_VERSION });
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), '# 手搭\n');
  fs.copyFileSync(path.join(p0.dir, 'tasks', 'T01.json'), path.join(p0.dir, 'tasks', 'T05.json'));   // 文件名 T05、里面 id 还是 T01
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), '# 手搭\n');
  const before = snapDir(p0.dir);
  const r = pj(['adopt', '--root', p0.dir, '--by', '角色A']);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_FILENAME_BAD/);
  assert.deepEqual(snapDir(p0.dir), before, '拒了就一字不写（日志也不许动）');
});

test('M2F-21（复核 M2C-10）：只有 status 事件的任务 → verify 提示 adopt 且只报一条；手改 status 也只报一条', (t) => {
  const ctx = plainCouncil();
  const p0 = makeProject(t, ctx, { withCert: false, toolVersion: SELF_VERSION });
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), '# 手搭\n');
  let log = fs.readFileSync(path.join(p0.dir, 'project-log.md'), 'utf8');
  log = appendLog(log, { at: '2026-11-29T10:00+08:00', kind: 'task', actor: '角色A', summary: 'status T01 done from=todo' }).text;
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), log);
  const j = JSON.parse(run(['project', 'verify', '--root', p0.dir, '--json']).out);
  const taskFails = j.failures.filter((f) => f.path === 'tasks/T01.json' || f.path === 'tasks/T01.json:status');
  assert.equal(taskFails.length, 1, '只报一条：' + JSON.stringify(j.failures));
  assert.match(taskFails[0].next, /adopt/, '下一步要指向 adopt 迁移：' + JSON.stringify(taskFails[0]));
  // 手改 status（与只有的那条事件不一致）也只能报一条——报的那条 next 仍指向 adopt
  editJson(path.join(p0.dir, 'tasks', 'T01.json'), (o) => ({ ...o, status: 'doing' }));
  const j2 = JSON.parse(run(['project', 'verify', '--root', p0.dir, '--json']).out);
  const taskFails2 = j2.failures.filter((f) => f.path === 'tasks/T01.json' || f.path === 'tasks/T01.json:status');
  assert.equal(taskFails2.length, 1, '手改后仍只报一条：' + JSON.stringify(j2.failures));
  assert.match(taskFails2[0].next, /adopt/, '下一步指向 adopt：' + JSON.stringify(taskFails2[0]));
});

// ---------- R49（v1.4）：签收时刻以日志事件为准；登记簿/证书是派生缓存，不一致不拉红但必须看得见 ----------

test('R49-a（v1.4）：decided_at 是签收事件的派生——新签收零漂移，JSON 字段恒有、无差异行', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  const entry = registryOf(p).find((x) => x.kind === 'milestone-signoff' && x.status === 'accepted');
  const ev = parseLines(fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8')).entries.find((e) => e.sha === entry.signoff_event_sha256);
  assert.ok(ev, '签收事件在日志里');
  assert.equal(entry.decided_at, ev.at, '登记簿时刻 = 事件的 at（同源派生）');
  const c = certifyM(p);
  assert.equal(c.code, 0, c.out + c.err);
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.equal(j.ok, true, JSON.stringify(j.failures));
  assert.equal(j.certificates[0].signed_at_drift_seconds, 0, '字段恒有：无漂移是 0');
  assert.ok(!/差 \d+ 秒/.test(verify(p.dir).out), '无漂移不输出差异行');
});

test('R49-b（v1.4）：手改登记簿 decided_at 再 certify → verify / verify-cert 都 exit 0 且输出「差 300 秒（以日志为准）」', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  // 登记簿不是证据链（不在哈希链上）——手改它正是 R49 要「看得见」的场景
  const reg = JSON.parse(fs.readFileSync(p.registry, 'utf8'));
  const e = reg.entries.find((x) => x.kind === 'milestone-signoff' && x.status === 'accepted');
  e.decided_at = new Date(Date.parse(e.decided_at) + 300000).toISOString();
  fs.writeFileSync(p.registry, JSON.stringify(reg, null, 2));
  const c = certifyM(p);
  assert.equal(c.code, 0, `登记簿时刻漂移不拦出证（bound 不含它）：${c.out}${c.err}`);
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.equal(j.ok, true, '漂移不拉红：' + JSON.stringify(j.failures));
  assert.equal(j.certificates[0].signed_at_drift_seconds, 300);
  const r = verify(p.dir);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /差 300 秒（以日志为准）/);
  const certFile = path.join(p.dir, 'certificates', fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json'))[0]);
  const aj = JSON.parse(run(['project', 'verify-cert', certFile, '--root', p.dir, '--json']).out);
  assert.equal(aj.signed_at_drift_seconds, 300, 'verify-cert JSON 同口径');
  const a = run(['project', 'verify-cert', certFile, '--root', p.dir]);
  assert.equal(a.code, 0, a.out + a.err);
  assert.match(a.out, /差 300 秒（以日志为准）/, 'verify-cert 人类输出同口径');
});

test('R49-c（v1.4）：status 按 signoff_event_sha256 直连比对——一致没差异行，手改后 exit 0 且有差异行', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  const s0 = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.equal(s0.code, 0, s0.out + s0.err);
  assert.ok(!/差 \d+ 秒/.test(s0.out), '一致时不输出差异行');
  const reg = JSON.parse(fs.readFileSync(p.registry, 'utf8'));
  const e = reg.entries.find((x) => x.kind === 'milestone-signoff' && x.status === 'accepted');
  e.decided_at = new Date(Date.parse(e.decided_at) + 300000).toISOString();
  fs.writeFileSync(p.registry, JSON.stringify(reg, null, 2));
  const s = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.equal(s.code, 0, s.out + s.err);
  assert.match(s.out, /差 300 秒（以日志为准）/, '漂移显性：' + s.out);
});

test('R49-d（v1.4）：M0 手搭证书（日志无签收痕迹）→ drift 是 null，不输出差异行也不拉红', (t) => {
  const ctx = makeCouncil(t);
  const p = makeProject(t, ctx);
  const r = verify(p.dir);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(!/差 \d+ 秒/.test(r.out), '不可比对不输出');
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json']).out);
  assert.equal(j.certificates[0].signed_at_drift_seconds, null, '字段恒有：不可比是 null');
});

test('M2F-4（复核 M2-3/M2-4 两票一致）：出证与验原文件共用前缀口径——尾部空行/无末尾换行的日志出的证书能过', (t) => {
  for (const tweak of ['空行', '无换行']) {
    const p = cliProject(t, reviewedCouncil());
    assert.equal(proposeM(p).code, 0);
    assert.equal(signM(p).code, 0);
    const logFile = path.join(p.dir, 'project-log.md');
    if (tweak === '空行') fs.writeFileSync(logFile, fs.readFileSync(logFile, 'utf8') + '\n');
    else fs.writeFileSync(logFile, fs.readFileSync(logFile, 'utf8').replace(/\n$/, ''));
    const c = certifyM(p);
    assert.equal(c.code, 0, `${tweak}：出证本身要成功——${c.out}${c.err}`);
    const certs = fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json'));
    const a = run(['project', 'verify-cert', path.join(p.dir, 'certificates', certs[0]), '--root', p.dir]);
    assert.equal(a.code, 0, `${tweak}：出证与验原文件同一口径——${a.out}${a.err}`);
    assert.equal(verify(p.dir).code, 0, `${tweak}：${verify(p.dir).out}`);
  }
  // status 的「追加 K 条」显示不是死代码（复核 M2-7）
  const p3 = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p3).code, 0);
  assert.equal(signM(p3).code, 0);
  assert.equal(certifyM(p3).code, 0);
  assert.equal(pj(['task', 'add', '出证后追加', '--under', 'D01', '--acceptance', 'sha256:' + '9'.repeat(64), '--root', p3.dir]).code, 0);
  const s = pj(['status', '--root', p3.dir]);
  assert.match(s.out, /出证后追加 1 条（不影响本证书）/, s.out);
});

test('M2F-5（复核 M2-8 两票一致）：link 遇重推超时明说「超时」，不许说「一致」', (t) => {
  const ctx = makeCouncil(t);
  const p = freshProject(t);
  const env = { COUNCIL_RETALLY_TIMEOUT_MS: '-1' };
  const r = pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14'], env);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /超时/);
  assert.ok(!/一致/.test(r.out), '不许声称一致：' + r.out);
  const j = run(['project', 'link', 'D02', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14', '--json'], env);
  assert.equal(JSON.parse(j.out).retally, 'timeout', j.out);
});

test('M2F-6（复核 M2-6）：planning 的手搭项目 adopt 补记后 status 跟着落盘，不再红', (t) => {
  const ctx = plainCouncil();
  const p0 = makeProject(t, ctx, { withCert: false, toolVersion: SELF_VERSION });
  editJson(path.join(p0.dir, 'project.json'), (o) => ({ ...o, status: 'planning' }));
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), '# 手搭\n');
  assert.equal(verify(p0.dir).code, 2);
  const r = pj(['adopt', '--root', p0.dir, '--by', '角色A']);
  assert.equal(r.code, 0, r.out + r.err);
  const v = verify(p0.dir);
  assert.equal(v.code, 0, '补记后 status 必须同步——' + v.out + v.err);
  assert.equal(readIn(p0.dir, 'project.json').status, 'active');
});

test('M2F-7（复核 M2-7）：只有 status 事件的任务也会被 adopt 补记（不算「已有创建事件」）', (t) => {
  const ctx = plainCouncil();
  const p0 = makeProject(t, ctx, { withCert: false, toolVersion: SELF_VERSION });
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), '# 手搭\n');
  let log = fs.readFileSync(path.join(p0.dir, 'project-log.md'), 'utf8');
  log = appendLog(log, { at: '2026-11-29T10:00+08:00', kind: 'task', actor: '角色A', summary: 'status T01 done from=todo' }).text;
  fs.writeFileSync(path.join(p0.dir, 'project-log.md'), log);
  const dry = pj(['adopt', '--root', p0.dir, '--dry-run']);
  assert.equal(dry.code, 0, dry.out + dry.err);
  assert.match(dry.out, /5 个对象/, 'status 事件不算创建事件——dry-run 应列 5 个：' + dry.out);
  const r = pj(['adopt', '--root', p0.dir, '--by', '角色A']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(verify(p0.dir).code, 0, verify(p0.dir).out + verify(p0.dir).err);
});

test('M2F-8（复核 M2-6/M2-10）：非决策人带空原因也是 E_SIGNOFF exit 2', (t) => {
  const p = cliProject(t, plainCouncil());
  assert.equal(proposeM(p).code, 0);
  const r = pj(['milestone', 'signoff', 'M01', '--by', '角色B', '--self-sign-reason', '   ', '--root', p.dir, '--registry', p.registry]);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.out + r.err, /E_SIGNOFF/);
  assert.equal(registryOf(p).filter((x) => x.status === 'accepted').length, 0);
});

test('M2F-9（复核 M2-12）：混合类别（重推超时 + 版本不同）第一行数对、顺序对；--no-retally 全覆盖', (t) => {
  const ctx = makeCouncil(t);
  const p = freshProject(t);
  const env = { COUNCIL_RETALLY_TIMEOUT_MS: '-1' };
  assert.equal(pj(['link', 'D01', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14'], env).code, 0);
  assert.equal(pj(['link', 'D02', ctx.cdir, '--root', p.dir, '--spec-version', 'v1.14', '--tool-version', '1.20.0'], env).code, 0);
  const r = run(['project', 'verify', '--root', p.dir], env);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(r.out.split('\n')[0].startsWith('校验通过（有 2 项未完成：重推超时、版本不同未重推）'), r.out.split('\n')[0]);
  const j = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json'], env).out);
  assert.equal(j.unfinished, 2);
  assert.equal(j.retally, 'timeout');
  assert.deepEqual(j.unchecked.map((x) => x.reason), ['timeout', 'unsupported(version)']);
  const j2 = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json', '--no-retally'], env).out);
  assert.deepEqual(j2.unchecked.map((x) => x.reason), ['skipped', 'skipped']);
  assert.ok(j2.retallyOff);
  assert.equal(j2.retally, 'skipped');
});

test('M2F-10（复核 M2-14）：R14 收紧——有过状态事件的任务，手改 status 仍要红', (t) => {
  const ctx = plainCouncil();
  const p = cliProject(t, ctx);
  assert.equal(pj(['task', 'status', 'T01', 'done', '--root', p.dir]).code, 0);
  assert.equal(verify(p.dir).code, 0);
  editJson(path.join(p.dir, 'tasks', 'T01.json'), (o) => ({ ...o, status: 'doing' }));
  const r = verify(p.dir);
  assert.equal(r.code, 2, '有过状态事件之后手改 status 也必须红：' + r.out + r.err);
  assert.match(r.out + r.err, /E_TASK_STATUS/);
});

test('M2F-11（复核 M2-9/M2-14）：dry-run 全目录不变；坏证书留在 certificates[]；日志整个没了 verify-cert 报 E_LOG_CHAIN', (t) => {
  const ctx = plainCouncil();
  const p = cliProject(t, ctx);
  const before = snapDir(p.dir);
  const dry = pj(['adopt', '--root', p.dir, '--dry-run']);
  assert.equal(dry.code, 0);
  assert.match(dry.out, /没有需要补记的对象/);
  assert.deepEqual(snapDir(p.dir), before, 'dry-run 全目录不许动');
  const p2 = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p2).code, 0);
  assert.equal(signM(p2).code, 0);
  assert.equal(certifyM(p2).code, 0);
  const certs = fs.readdirSync(path.join(p2.dir, 'certificates')).filter((f) => f.endsWith('.json'));
  const certFile = path.join(p2.dir, 'certificates', certs[0]);
  const certRaw = fs.readFileSync(certFile, 'utf8');
  fs.writeFileSync(certFile, '{');
  const j = JSON.parse(run(['project', 'verify', '--root', p2.dir, '--json']).out);
  assert.equal(j.certificates.length, 1, '坏证书也要留在 certificates[] 里');
  assert.equal(j.certificates[0].file, certs[0]);
  assert.equal(j.certificates[0].log_appended, null, '不可验证的证书 log_appended 缺测记 null');
  fs.writeFileSync(certFile, certRaw);   // 还原成可解析的证书，再删日志：链检查要报 E_LOG_CHAIN
  fs.rmSync(path.join(p2.dir, 'project-log.md'));
  const a = run(['project', 'verify-cert', certFile, '--root', p2.dir]);
  assert.equal(a.code, 2, a.out + a.err);
  assert.match(a.out + a.err, /E_LOG_CHAIN/);
});

test('M2F-12（复核 M2C-4/M2C-13）：BOM/CRLF/缩进事件行的日志出证与验证一致；非事件行按链红', (t) => {
  const ctx = plainCouncil();
  for (const tweak of ['BOM', 'CRLF', '缩进']) {
    const p = cliProject(t, reviewedCouncil());
    assert.equal(proposeM(p).code, 0);
    assert.equal(signM(p).code, 0);
    const logFile = path.join(p.dir, 'project-log.md');
    const raw = fs.readFileSync(logFile, 'utf8');
    if (tweak === 'BOM') fs.writeFileSync(logFile, '\uFEFF' + raw);   // trim() 按 ES 规范剥 U+FEFF：链与前缀重建都透明
    if (tweak === 'CRLF') fs.writeFileSync(logFile, raw.replace(/\n/g, '\r\n'));
    else if (tweak === '缩进') {
      const lines = raw.split('\n');
      const i = lines.findIndex((l) => l.startsWith('- '));
      lines[i] = '  ' + lines[i];
      fs.writeFileSync(logFile, lines.join('\n'));
    }
    const c = certifyM(p);
    assert.equal(c.code, 0, `${tweak}：出证——${c.out}${c.err}`);
    const certs = fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json'));
    const a = run(['project', 'verify-cert', path.join(p.dir, 'certificates', certs[0]), '--root', p.dir]);
    assert.equal(a.code, 0, `${tweak}：verify-cert——${a.out}${a.err}`);
    assert.equal(verify(p.dir).code, 0, `${tweak}：verify——${verify(p.dir).out}${verify(p.dir).err}`);
  }
  {   // 非事件行（'- ' 开头的 markdown 列表）→ 链断，红
    const p = cliProject(t, reviewedCouncil());
    assert.equal(proposeM(p).code, 0);
    assert.equal(signM(p).code, 0);
    const logFile = path.join(p.dir, 'project-log.md');
    const lines = fs.readFileSync(logFile, 'utf8').split('\n');
    lines.splice(1, 0, '- 这是一行 markdown 列表，不是日志条目');
    fs.writeFileSync(logFile, lines.join('\n'));
    const v = verify(p.dir);
    assert.equal(v.code, 2, v.out + v.err);
    assert.match(v.out + v.err, /E_LOG_CHAIN/);
  }
});

test('M2F-13（复核 M2C-11）：原因规范化一致——U+0085 能签能出证；超长拒', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(pj(['milestone', 'propose', 'M01', '--by', DECISION_MAKER, '--root', p.dir, '--registry', p.registry]).code, 0);
  const reason = `甲${String.fromCharCode(0x85)}乙核对过`;
  const ok = pj(['milestone', 'signoff', 'M01', '--by', DECISION_MAKER, '--self-sign-reason', reason, '--root', p.dir, '--registry', p.registry]);
  assert.equal(ok.code, 0, ok.out + ok.err);
  const e = registryOf(p).find((x) => x.kind === 'milestone-signoff' && x.status === 'accepted');
  assert.equal(e.self_sign_reason, '甲 乙核对过', '登记簿存的是规范化后的值（U+0085 压成空格）');
  const last = logEvents(p.dir).at(-1);
  assert.ok(last.summary.includes(`reason="甲 乙核对过"`), '日志事件与登记簿同值：' + last.summary);
  assert.equal(certifyM(p).code, 0, '逐字比对认规范化后的值——' + certifyM(p).out + certifyM(p).err);
  // 超长：用法错
  const p2 = cliProject(t, reviewedCouncil());
  assert.equal(pj(['milestone', 'propose', 'M01', '--by', DECISION_MAKER, '--root', p2.dir, '--registry', p2.registry]).code, 0);
  const long = pj(['milestone', 'signoff', 'M01', '--by', DECISION_MAKER, '--self-sign-reason', '长'.repeat(201), '--root', p2.dir, '--registry', p2.registry]);
  assert.equal(long.code, 1, long.out + long.err);
});

test('M2F-14（复核 M2C-12）：预算 0 是确定性超时；非十进制整数当没设', (t) => {
  const p = cliProject(t, plainCouncil());
  for (let i = 0; i < 3; i++) {
    const r = run(['project', 'verify', '--root', p.dir, '--json'], { COUNCIL_RETALLY_TIMEOUT_MS: '0' });
    assert.equal(r.code, 0, r.out + r.err);
    const j = JSON.parse(r.out);
    assert.equal(j.retally, 'timeout', `第 ${i + 1} 次：预算 0 必须确定性超时`);
  }
  const j2 = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json'], { COUNCIL_RETALLY_TIMEOUT_MS: '0x10' }).out);
  assert.equal(j2.retally, 'ok', '非十进制整数当没设（2000）');
  const j3 = JSON.parse(run(['project', 'verify', '--root', p.dir, '--json'], { COUNCIL_RETALLY_TIMEOUT_MS: '1e3' }).out);
  assert.equal(j3.retally, 'ok', '科学计数当没设');
});

// ── R30：零依赖断言 ────────────────────────────────
test('R30：全包 import 不出现非 node: 前缀的第三方包', () => {
  const bad = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (f.endsWith('.mjs')) {
        for (const m of fs.readFileSync(f, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)) {
          const src = m[1];
          if (!src.startsWith('node:') && !src.startsWith('.') && !src.startsWith('/') && !path.isAbsolute(src)) bad.push(f + ' → ' + src);
        }
      }
    }
  };
  walk(HERE);
  walk(path.join(HERE, 'lib'));
  assert.deepEqual(bad, [], '出现第三方依赖：' + bad.join('; '));
});

// ---------- M3（只读项目台）：A/B 节形态与只读硬门 ----------

test('M3-T1（M3-5/6）：dashboard 只 import 只读模块——写路径（commands/cmd-project/pipeline/store）一个都不许出现', (t) => {
  const src = fs.readFileSync(path.join(HERE, 'lib', 'dashboard.mjs'), 'utf8');
  const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.ok(imports.length > 0, 'dashboard 应有 import（至少 readonly）');
  const banned = imports.filter((i) => /commands\.mjs$|cmd-project\.mjs$|pipeline\.mjs$|store\.mjs$/.test(i));
  assert.deepEqual(banned, [], 'dashboard 引入了写模块：' + banned.join('、'));
  assert.ok(imports.some((i) => /readonly\.mjs$/.test(i)), 'dashboard 的数据入口必须是 readonly.mjs');
  // R50 审查意见 7：静态 from 之外，动态 import( 与 require( 也要挡（传递依赖闭包白名单见 README 已知限制）
  assert.equal([...src.matchAll(/import\s*\(/g)].length, 0, 'dashboard 不许动态 import(');
  assert.equal([...src.matchAll(/require\s*\(/g)].length, 0, 'dashboard 不许 require(');
  // readonly 自身也不许引写模块（它只 import kinds/verify/logchain/schema/validate）
  const ro = fs.readFileSync(path.join(HERE, 'lib', 'project', 'readonly.mjs'), 'utf8');
  const roImports = [...ro.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  const roBanned = roImports.filter((i) => /commands\.mjs$|cmd-project\.mjs$|pipeline\.mjs$|store\.mjs$/.test(i));
  assert.deepEqual(roBanned, [], 'readonly 引入了写模块：' + roBanned.join('、'));
});

test('M3-T2（M3-1/7/11/15-17）：/project 列表与详情——校验灯、证书行、R49 差异行可见；layer_schema=2 拒读', async (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [p.dir], projectRoots: [p.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const list = await (await fetch(`http://127.0.0.1:${port}/project`)).text();
  assert.match(list, new RegExp(p.id), '列表页要有项目 id：' + list.slice(0, 300));
  assert.match(list, /校验/, '列表页要有校验状态列');
  const detail = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(detail, /证书/, '详情页要有证书区');
  assert.match(detail, /有效/, '证书状态可见');
  assert.ok(!/代签/.test(detail), '详情页不做代签入口（M3-9）');
  // 手改对象 JSON（任务标题）→ 台面立刻红（M3-15）——列表页与详情页都要红
  editJson(path.join(p.dir, 'tasks', 'T01.json'), (o) => ({ ...o, title: (o.title ?? '') + 'X' }));
  const listRed = await (await fetch(`http://127.0.0.1:${port}/project`)).text();
  assert.match(listRed, /不通过（\d+ 条）/, '手改 JSON 后列表页校验灯必须红（不是只详情页红）：' + listRed.slice(0, 500));
  const detailRed = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(detailRed, /不通过|E_LOG_EVENT|校验不通过/i, '手改 JSON 后详情页必须红：' + detailRed.slice(0, 400));
  // layer_schema=2 → 列表与详情都拒读（M3-18）
  editJson(path.join(p.dir, 'project.json'), (o) => ({ ...o, layer_schema: 2 }));
  const listNewer = await (await fetch(`http://127.0.0.1:${port}/project`)).text();
  assert.match(listNewer, /数据格式更新/, '列表页也要拒读：' + listNewer.slice(0, 400));
  const detailNewer = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(detailNewer, /拒读|升级工具|layer_schema=2/, '格式更新必须拒读提示升级：' + detailNewer.slice(0, 300));
});

test('M3-T3（M3-3/13/14）：未声明 --project-root → /project 空页含用法；/pending 有只读提示且无写入口', async (t) => {
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: ['.'], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const empty = await (await fetch(`http://127.0.0.1:${port}/project`)).text();
  assert.match(empty, /--project-root/, '空页要给用法提示');
  const pend = await (await fetch(`http://127.0.0.1:${port}/pending`)).text();
  assert.match(pend, /待裁定|没有待裁定/, '待裁定页可渲染');
  // 本质检查：页面没有任何可提交的写入口（无 form/button）——项目台是只读的
  assert.ok(!/<form|<button/i.test(pend), '待裁定页不许有任何写入口（form/button）');
});

// ---------- R50（v1.4）：certify revoke——撤销不删文件、证书本体一字节不动、sidecar+日志双向核对 ----------

const certFiles = (p) => fs.readdirSync(path.join(p.dir, 'certificates')).filter((f) => f.endsWith('.json') && !f.endsWith('.revoked.json'));

test('R50-a（v1.4）：撤销正向——exit 0、证书本体一字节不动、verify/verify-cert 红 E_CERT_REVOKED、status 列明谁何时为什么', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  const certBefore = fs.readFileSync(path.join(p.dir, 'certificates', certName));
  const r = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '交付物发现了新问题，撤销重审']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /已撤销证书/, r.out);
  // 证书本体一字节不动
  assert.deepEqual(fs.readFileSync(path.join(p.dir, 'certificates', certName)), certBefore, '证书本体必须一字节不动');
  // sidecar 在、内容对
  const side = JSON.parse(fs.readFileSync(path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json'), 'utf8'));
  assert.equal(side.revoked.by, '标准侧');
  assert.ok(side.revoked.reason.includes('撤销重审'), JSON.stringify(side.revoked));
  // verify 红 + verify-cert 红，都说明谁何时为什么
  const v = verify(p.dir);
  assert.equal(v.code, 2, v.out + v.err);
  assert.match(v.out + v.err, /E_CERT_REVOKED/, 'verify 要报撤销：[out]' + v.out + '[err]' + v.err);
  assert.match(v.out + v.err, /标准侧/, '要写撤销人：' + v.out + v.err);
  const a = run(['project', 'verify-cert', path.join(p.dir, 'certificates', certName), '--root', p.dir]);
  assert.equal(a.code, 2, a.out + a.err);
  assert.match(a.out + a.err, /E_CERT_REVOKED/, a.out + a.err);
  // status 不拉红（exit 0）但列明
  const s = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.equal(s.code, 0, s.out + s.err);
  assert.match(s.out, /已撤销：标准侧/, s.out);
  assert.match(s.out, /撤销重审/, s.out);
});

test('R50-b（v1.4）：权限与用法——实现方/发起人不能撤、缺原因用法错、COUNCIL_REVOKERS 可追加', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  // 实现方撤 → 拒（exit 2）
  const imp = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '角色A', '--reason', '想撤']);
  assert.equal(imp.code, 2, imp.out + imp.err);
  assert.match(imp.out + imp.err, /E_SIGNOFF/, imp.out + imp.err);
  // 缺 --reason → 用法错 exit 1
  const noReason = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧']);
  assert.equal(noReason.code, 1, noReason.out + noReason.err);
  // 拒了的撤销不许留下任何痕迹
  assert.ok(!fs.existsSync(path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json')), '被拒的撤销不许写 sidecar');
  const log1 = fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8');
  assert.ok(!/cert-revoke/.test(log1), '被拒的撤销不许记事件');
  // 追加名单的人可以撤
  const okEnv = { COUNCIL_REVOKERS: '审计员' };
  const good = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '审计员', '--reason', '按名单执行'], okEnv);
  assert.equal(good.code, 0, good.out + good.err);
});

test('R50-c（v1.4）：幂等——已撤销再撤 exit 0 且不重复记事件', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  assert.equal(pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '第一次']).code, 0);
  const log1 = fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8');
  const r2 = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '决策人', '--reason', '第二次']);
  assert.equal(r2.code, 0, r2.out + r2.err);
  assert.match(r2.out, /已经是撤销状态|已是撤销状态/, r2.out);
  assert.equal(fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8'), log1, '幂等：日志不许再记一条');
});

test('R50-d（v1.4）：双向核对——手删 sidecar 红；只写 sidecar 没日志事件红', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  assert.equal(pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '撤销']).code, 0);
  const sidePath = path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json');
  // 手删 sidecar → 日志有事件、sidecar 没了 → 红
  fs.rmSync(sidePath);
  const v1 = verify(p.dir);
  assert.equal(v1.code, 2, v1.out + v1.err);
  assert.match(v1.out + v1.err, /sidecar 被删|E_CERT_BAD/, v1.out + v1.err);
  // 手写 sidecar 但内容与日志事件不一致（伪造原因）→ 红「内容被改过」（只核「都有」等于给伪造留门）
  fs.writeFileSync(sidePath, JSON.stringify({ revoked: { by: '标准侧', at: '2026-11-29T00:00+08:00', reason: '伪造' }, cert_sha256_at_revoke: '0'.repeat(64) }, null, 2));
  const v2 = verify(p.dir);
  assert.equal(v2.code, 2, v2.out + v2.err);
  assert.match(v2.out + v2.err, /内容被改过|对不上/, v2.out + v2.err);
});

test('R50-e（v1.4）：撤销后里程碑重新 propose → signoff → certify 出新证；旧证仍红、新证 verify-cert 绿', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [oldName] = certFiles(p);
  assert.equal(pj(['certify', 'revoke', oldName, '--root', p.dir, '--by', '标准侧', '--reason', '重新出证']).code, 0);
  // 撤销事件追加了日志 → 旧签收过期，重新发起
  assert.equal(proposeM(p).code, 0, '撤销后可重新发起签收');
  assert.equal(signM(p).code, 0);
  const c2 = certifyM(p);
  assert.equal(c2.code, 0, '撤销后可重新出证：' + c2.out + c2.err);
  const names = certFiles(p);
  assert.equal(names.length, 2, '旧证保留、新证新增：' + names.join(','));
  const newName = names.find((n) => n !== oldName);
  const newCheck = run(['project', 'verify-cert', path.join(p.dir, 'certificates', newName), '--root', p.dir]);
  assert.equal(newCheck.code, 0, '新证自身要绿：' + newCheck.out + newCheck.err);
  const oldCheck = run(['project', 'verify-cert', path.join(p.dir, 'certificates', oldName), '--root', p.dir]);
  assert.equal(oldCheck.code, 2, '旧证仍红：' + oldCheck.out + oldCheck.err);
  assert.match(oldCheck.out + oldCheck.err, /E_CERT_REVOKED/);
});

// ---------- R50 审查返工（gpt-6.2-sol 7 条，逐条用例） ----------

test('R50-f1（审查 2/3）：手写第二条撤销事件并改 sidecar 匹配 → 红「重复撤销」；by 无权的撤销事件 → 红「不合规」', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  assert.equal(pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '第一次']).code, 0);
  // 手写第二条「合规哈希链」的撤销事件（模拟能重算链的攻击者），并把 sidecar 改成匹配第二条
  const logFile = path.join(p.dir, 'project-log.md');
  const before = fs.readFileSync(logFile, 'utf8');
  const appended = appendLog(before, { at: '2026-11-29T23:00+08:00', kind: 'cert-revoke', actor: '标准侧', summary: `revoke ${certName} by=标准侧 | 第二条伪造` });
  fs.writeFileSync(logFile, appended.text);
  const side = JSON.parse(fs.readFileSync(path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json'), 'utf8'));
  side.revoked.reason = '第二条伪造';
  side.revoked.at = '2026-11-29T23:00+08:00';
  fs.writeFileSync(path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json'), JSON.stringify(side, null, 2));
  const v = verify(p.dir);
  assert.equal(v.code, 2, v.out + v.err);
  assert.match(v.out + v.err, /重复|冲突/, '多条撤销事件必须报重复：' + v.out + v.err);
  // 无权角色（实现方）的撤销事件 → 红「不合规」
  const p2 = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p2).code, 0);
  assert.equal(signM(p2).code, 0);
  assert.equal(certifyM(p2).code, 0);
  const [c2] = certFiles(p2);
  const log2 = path.join(p2.dir, 'project-log.md');
  const ap2 = appendLog(fs.readFileSync(log2, 'utf8'), { at: '2026-11-29T23:01+08:00', kind: 'cert-revoke', actor: '角色A', summary: `revoke ${c2} by=角色A | 越权撤销` });
  fs.writeFileSync(log2, ap2.text);
  fs.writeFileSync(path.join(p2.dir, 'certificates', c2.replace(/\.json$/, '') + '.revoked.json'), JSON.stringify({ revoked: { by: '角色A', at: '2026-11-29T23:01+08:00', reason: '越权撤销' } }, null, 2));
  const v2 = verify(p2.dir);
  assert.equal(v2.code, 2, v2.out + v2.err);
  assert.match(v2.out + v2.err, /不合规/, '无权角色的撤销事件必须报不合规：' + v2.out + v2.err);
});

test('R50-f2（审查 4）：孤儿撤销——日志对不存在证书记撤销 / 孤儿 sidecar → 都红', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  // 日志记一条对不存在证书的撤销
  const logFile = path.join(p.dir, 'project-log.md');
  fs.writeFileSync(logFile, appendLog(fs.readFileSync(logFile, 'utf8'), { at: '2026-11-29T23:02+08:00', kind: 'cert-revoke', actor: '标准侧', summary: 'revoke ghost-2026.json by=标准侧 | 幽灵' }).text);
  const v = verify(p.dir);
  assert.equal(v.code, 2, v.out + v.err);
  assert.match(v.out + v.err, /孤儿撤销事件|不存在/, '对不存在证书的撤销要红：' + v.out + v.err);
  // 孤儿 sidecar
  const p2 = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p2).code, 0);
  assert.equal(signM(p2).code, 0);
  assert.equal(certifyM(p2).code, 0);
  fs.writeFileSync(path.join(p2.dir, 'certificates', 'ghost-sidecar.revoked.json'), JSON.stringify({ revoked: { by: '标准侧', at: '2026-11-29T23:03+08:00', reason: 'x' } }, null, 2));
  const v2 = verify(p2.dir);
  assert.equal(v2.code, 2, v2.out + v2.err);
  assert.match(v2.out + v2.err, /孤儿 sidecar|证书不存在/, '孤儿 sidecar 要红：' + v2.out + v2.err);
});

test('R50-f3（审查 6）：手写伪造 sidecar 后再 certify revoke → 拒（不把伪造当首次撤销）', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  // 只写 sidecar、不记日志事件
  fs.writeFileSync(path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json'), JSON.stringify({ revoked: { by: '标准侧', at: '2026-11-29T23:04+08:00', reason: '伪造' } }, null, 2));
  const r = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '真撤销']);
  assert.equal(r.code, 2, '伪造 sidecar 后再撤销必须拒（不静默 already）：' + r.out + r.err);
  assert.match(r.out + r.err, /对不上/, r.out + r.err);
});

test('R50-f4（审查 1/5）：新版数据格式的项目进待裁定要跳过、列表行不泄漏元数据', async (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const { projectSummaries, pendingRulings } = await import('./lib/project/readonly.mjs');
  const before = projectSummaries([p.dir])[0];
  assert.equal(before.title !== null, true, '正常项目应给出标题');
  editJson(path.join(p.dir, 'project.json'), (o) => ({ ...o, layer_schema: 2 }));
  const after = projectSummaries([p.dir])[0];
  assert.equal(after.layerNewer, true);
  assert.equal(after.title, null, '拒读行不许泄漏标题（半读泄漏）：' + JSON.stringify(after));
  assert.equal(after.privacy, null, '拒读行不许泄漏隐私等级');
  assert.equal(after.certCount, null, '拒读行不许泄漏证书数');
  assert.deepEqual(pendingRulings([p.dir]), [], '新版格式项目不进待裁定聚合');
});

test('R50-f5（复核 M3E #5）：sidecar 被删后待裁定仍按日志事实算「已撤销」——不漏「签后未出证」', async (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  assert.equal(pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '撤销']).code, 0);
  // 删 sidecar：verify 会红「sidecar 被删」，但聚合页必须以日志为准
  fs.rmSync(path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json'));
  const { pendingRulings } = await import('./lib/project/readonly.mjs');
  const items = pendingRulings([p.dir]);
  assert.ok(items.some((x) => x.kind === '签后未出证'), '已撤销证书不算已出证：' + JSON.stringify(items));
  const { renderProjectDetail } = await import('./lib/dashboard.mjs');
  const page = renderProjectDetail(p.dir,p.id);
  assert.match(page,/已撤销：标准侧/);
  assert.match(page,/撤销副本需核对/);
  assert.doesNotMatch(page,/<td>[^<]*<span class="badge b-ok">有效<\/span><\/td><td class="meta">/);
});

test('R50-f6（复核 M3E #6）：篡改 sidecar 再 revoke → 拒；sidecar 被删重跑 revoke → 按日志重建、不追加事件', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  assert.equal(pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '第一次']).code, 0);
  const sidePath = path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json');
  // a) 篡改 sidecar 原因（与日志不一致）后再 revoke → 拒（不把篡改过的当首次撤销）
  const side = JSON.parse(fs.readFileSync(sidePath, 'utf8'));
  side.revoked.reason = '篡改过的原因';
  fs.writeFileSync(sidePath, JSON.stringify(side, null, 2));
  const r1 = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '再来一次']);
  assert.equal(r1.code, 2, '篡改 sidecar 后再撤销必须拒：' + r1.out + r1.err);
  assert.match(r1.out + r1.err, /不一致|对不上/, r1.out + r1.err);
  // b) 把 sidecar 改回一致，再删掉 → 重跑 revoke → 按日志重建，不追加事件
  fs.rmSync(sidePath);
  const logBefore = fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8');
  const countRev = (s) => (s.match(/cert-revoke/g) ?? []).length;
  const r2 = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '重建']);
  assert.equal(r2.code, 0, 'sidecar 被删后重跑应重建：' + r2.out + r2.err);
  assert.ok(fs.existsSync(sidePath), 'sidecar 应被按日志重建');
  assert.equal(countRev(fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8')), countRev(logBefore), '重建不许追加第二条 cert-revoke 事件');
  const re = JSON.parse(fs.readFileSync(sidePath, 'utf8'));
  assert.equal(re.revoked.reason, '第一次', '重建的 sidecar 要与日志首条一致');
});

test('R50-f7（复核 M3F #6）：坏 sidecar（读不出/不完整）→ 撤销拒，不许被「缺失重建」静默覆盖', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const [certName] = certFiles(p);
  const sidePath = path.join(p.dir, 'certificates', certName.replace(/\.json$/, '') + '.revoked.json');
  // a) 坏 JSON + 无日志事件 → 拒（不覆盖坏文件、不追加事件）
  fs.writeFileSync(sidePath, '{not valid json');
  const r1 = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', 'x']);
  assert.equal(r1.code, 2, '坏 sidecar 必须拒：' + r1.out + r1.err);
  assert.match(r1.out + r1.err, /读不出|不完整/, r1.out + r1.err);
  assert.ok(!/cert-revoke/.test(fs.readFileSync(path.join(p.dir, 'project-log.md'), 'utf8')), '拒了不许记事件');
  // b) 结构不完整（有 JSON 没 revoked）+ 日志有合规事件 → 也拒
  assert.equal(pj(['task', 'add', '占位', '--under', 'D01', '--acceptance', 'sha256:' + '8'.repeat(64), '--root', p.dir]).code, 0);
  assert.equal(pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '真的撤销']).code, 2, '坏 sidecar 在，先拒');   // 仍被坏 sidecar 挡住
  fs.writeFileSync(sidePath, JSON.stringify({ ok: true }, null, 2));   // 结构不完整
  const r2 = pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '真的撤销']);
  assert.equal(r2.code, 2, '不完整 sidecar 也必须拒：' + r2.out + r2.err);
  assert.match(r2.out + r2.err, /读不出|不完整/, r2.out + r2.err);
});

test('R51（v1.5 收窄）：certify revoke 传里程碑编号 → 用法错（exit 1），不收', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const r = pj(['certify', 'revoke', 'M01', '--root', p.dir, '--by', '标准侧', '--reason', '按里程碑撤']);
  assert.equal(r.code, 1, '里程碑编号是用法错（exit 1），不是业务失败：' + r.out + r.err);
  assert.match(r.out + r.err, /只收证书文件名|R51/, r.out + r.err);
  // 传证书文件名照常工作
  const [certName] = certFiles(p);
  assert.equal(pj(['certify', 'revoke', certName, '--root', p.dir, '--by', '标准侧', '--reason', '按文件名撤']).code, 0);
});

// ---------- 2A（v1.6 剩余部分）：详情页四块 + 只读门 + 单源 ----------

test('2A-R1（决策块）：详情页有独立决策区（outcome/superseded/工具规格）；手改 outcome → 该行与日志对不上', async (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [p.dir], projectRoots: [p.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const page = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(page, /<h3>决策<\/h3>/, '要有独立决策区');
  assert.match(page, /D01/, '决策区要列决策编号');
  assert.match(page, /passed: ?K01/, '决策区要列 outcome（passed: K01）');
  assert.match(page, /工具 .* 规格/, '要列工具/规格版本');
  // 手改决策 outcome → 决策行「与日志对不上」
  editJson(path.join(p.dir, 'decisions', 'D01.json'), (o) => ({ ...o, outcome: { ...(o.outcome ?? {}), status: 'failed' } }));
  const pageRed = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(pageRed, /与日志对不上/, '手改决策后该行必须标红：' + pageRed.slice(0, 400));
});

test('2A-R2（任务块）：任务区列 T##/标题/status/所属决策；手改 status → 与日志不一致显性标', async (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [p.dir], projectRoots: [p.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const page = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(page, /<h3>任务<\/h3>/, '要有独立任务区');
  assert.match(page, /T01/, '任务区要列任务编号');
  editJson(path.join(p.dir, 'tasks', 'T01.json'), (o) => ({ ...o, status: 'todo' }));
  const pageRed = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(pageRed, /与日志不一致/, '手改任务 status 后该行必须标红：' + pageRed.slice(0, 400));
});

test('2A-R3（交付物块）：交付物区列 DL##/版本/路径/所属任务/内容状态；改文件 → 内容已改', async (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [p.dir], projectRoots: [p.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const page = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(page, /<h3>交付物<\/h3>/, '要有独立交付物区');
  assert.match(page, /DL01/, '交付物区要列编号');
  assert.match(page, /一致/, '内容状态要显示一致');
  fs.appendFileSync(p.dlFile, 'X');
  const pageRed = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(pageRed, /内容已改/, '改交付物后该行必须显示内容已改：' + pageRed.slice(0, 400));
});

test('2A-R4（签收明细）：里程碑行给签收人/时刻/见证/自签/R49 差；没签收写「未发起」', async (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [p.dir], projectRoots: [p.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  // 未签收（pending）→ 明细要有「待签」「发起」字样
  const pagePending = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(pagePending, /待签：/, 'pending 状态要显示待签明细（人/时刻）');
  // 签完后：签收人/时刻 + 手改登记簿 → R49 差
  assert.equal(signM(p).code, 0);
  const reg = JSON.parse(fs.readFileSync(p.registry, 'utf8'));
  const e = reg.entries.find((x) => x.kind === 'milestone-signoff' && x.status === 'accepted');
  e.decided_at = new Date(Date.parse(e.decided_at) + 300000).toISOString();
  fs.writeFileSync(p.registry, JSON.stringify(reg, null, 2));
  const page = await (await fetch(`http://127.0.0.1:${port}/project/${p.id}?root=${encodeURIComponent(p.dir)}`)).text();
  assert.match(page, /已签：/, '要显示签收人/时刻');
  assert.match(page, /登记簿与日志差 300 秒/, 'R49 差要显示在签收明细里：' + page.slice(0, 500));
  // CLI 侧同口径（2A-R6 的 R49 部分）
  const s = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.equal(s.code, 0, s.out + s.err);
  assert.match(s.out, /差 300 秒/, 'status 的签收行也要带 R49 差：' + s.out.slice(0, 600));
});

test('2A-R6（不是第二真相源）：停掉 serve，project status 给出同样六块', (t) => {
  const p = cliProject(t, reviewedCouncil());
  assert.equal(proposeM(p).code, 0);
  assert.equal(signM(p).code, 0);
  assert.equal(certifyM(p).code, 0);
  const s = pj(['status', '--root', p.dir, '--registry', p.registry]);
  assert.equal(s.code, 0, s.out + s.err);
  for (const kw of ['决策', '任务', '里程碑', '交付物', '证书', '日志']) {
    assert.match(s.out, new RegExp(kw), `status 必须给「${kw}」块（2A-R6）：` + s.out.slice(0, 600));
  }
  assert.match(s.out, /D01/, 'status 要列决策编号');
  assert.match(s.out, /T01/, 'status 要列任务编号');
  assert.match(s.out, /DL01/, 'status 要列交付物编号');
  assert.match(s.out, /签收 已签/, 'status 的里程碑要带签收明细');
});

// M3 的项目台和待裁定在同一份原件上应给出相同的状态。
test('PJ01 未接项目、格式更新、读取不全不能被说成没有事项', async t => {
  const { renderPending, renderProjectDetail } = await import('./lib/dashboard.mjs');
  const { projectDetail } = await import('./lib/project/readonly.mjs');
  const empty = renderPending([]);
  assert.ok(empty.includes('--project-root') && !empty.includes('没有待裁定事项'));
  const dir = tmpRoot(t,'新格式 #');
  const file = path.join(dir,'project.json');
  fs.writeFileSync(file,JSON.stringify({ id:'hidden-01', title:'不可显示的项目名', layer_schema:2 }));
  const refused = projectDetail(dir);
  assert.equal(refused.layerNewer,true);
  assert(!refused.project && !refused.certificates && !refused.log, '在读其余项目数据之前拒读');
  const newer = renderPending([dir]);
  assert.ok(newer.includes('数据格式更新') && !newer.includes('不可显示的项目名') && !newer.includes('没有待裁定事项'));
  assert(!renderProjectDetail(dir,'示例').includes('不可显示的项目名'));
  fs.writeFileSync(file,'{');
  assert.match(renderPending([dir]),/未读全|无法读取/);
  assert.doesNotMatch(renderPending([dir]),/没有待裁定事项/);
});

test('PJ02 签收簿不可读时明确标记，已核验无待办的项目仍可报告无事项', async t => {
  const { renderProjectDetail, renderPending, renderProjectList } = await import('./lib/dashboard.mjs');
  const p = cliProject(t,reviewedCouncil());
  assert.match(renderPending([p.dir]),/没有待裁定事项/);
  const folder = path.join(p.parent,'.council');
  fs.mkdirSync(folder,{recursive:true});
  const book = path.join(folder,'signoffs.json');
  fs.writeFileSync(book,'{"私有文本不要显示":');
  const summary = renderProjectList([p.dir]);
  assert.match(summary,/校验异常/);
  assert.doesNotMatch(summary,/需要处理/);
  for (const part of [renderProjectDetail(p.dir,p.id),renderPending([p.dir]),renderProjectList([p.dir])]) {
    assert.match(part,/签收簿无法读取/);
    assert.doesNotMatch(part,/私有文本不要显示|没有待裁定事项/);
    assert.doesNotMatch(part,/<form|<button/);
  }
  assert.equal(fs.readFileSync(book,'utf8'),'{"私有文本不要显示":');
});

test('PJ03 声明多个同号项目时不擅自选第一个，带根目录的链接各归各项目', async t => {
  const a = freshProject(t), b = freshProject(t);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots:[a.dir], projectRoots:[a.dir,a.dir,b.dir],port:0 });
  t.after(() => new Promise(resolve=>server.close(resolve)));
  await onServerEvent(server,'listening');
  const base = 'http://127.0.0.1:'+server.address().port+'/project';
  const list = await (await fetch(base)).text();
  for (const p of [a,b]) {
    const rel = '/project/'+p.id+'?root='+encodeURIComponent(p.dir);
    assert.equal(list.split('href="'+rel+'"').length,2);
    const hit = await fetch(new URL(rel,base));
    assert.equal(hit.status,200);
    assert.match(await hit.text(),/测试用项目/);
  }
  const missing = await fetch(base+'/'+a.id);
  assert.equal(missing.status,409);
  assert.match(await missing.text(),/同号项目/);
  assert.equal((await fetch(base+'/'+a.id+'?root='+encodeURIComponent(a.parent))).status,404);
  assert.equal((await fetch(base+'/'+a.id+'?root='+encodeURIComponent(a.dir)+'&root='+encodeURIComponent(b.dir))).status,400);
});

test('PJ04 已用指定签收簿发起的里程碑可在详情与待裁定核对', async t => {
  const p=cliProject(t,reviewedCouncil());
  p.registry=path.join(p.parent,'另一个 签收簿.json');
  assert.equal(proposeM(p).code,0);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots:[p.dir], projectRoots:[p.dir], registry:p.registry, port:0 });
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await onServerEvent(server,'listening');
  const before=fs.readFileSync(p.registry);
  const base='http://127.0.0.1:'+server.address().port;
  const pending=await (await fetch(base+'/pending')).text();
  assert.match(pending,/发起未签/);
  assert.ok(pending.includes('href="/project/'+p.id+'?root='+encodeURIComponent(p.dir)+'"'));
  assert.doesNotMatch(pending,/<button|<form|等裁定员/);
  const detail=await (await fetch(base+'/project/'+p.id)).text();
  assert.match(detail,/待签：角色A/);
  assert.deepEqual(fs.readFileSync(p.registry),before);
});

// 两个工作目录允许使用相同项目编号。登记簿可以共享，但两条流程互不覆盖。
test('PJ05 共用签收簿时同号项目按目录分开读取和更新，未指定目录不串单', async t => {
  const a = cliProject(t,reviewedCouncil()), b = cliProject(t,reviewedCouncil());
  const registry = path.join(a.parent,'共享演练簿.json');
  a.registry = registry; b.registry = registry;
  const { projectStatus, pendingRulings } = await import('./lib/project/readonly.mjs');
  const status = p => projectStatus(p.dir,{registry}).milestones[0].signoff.status;
  const records = () => JSON.parse(fs.readFileSync(registry,'utf8')).entries;
  assert.equal(proposeM(a).code,0);
  const first=records()[0];
  assert.equal(status(b),'none');
  assert.deepEqual(pendingRulings([a.dir,b.dir],{registry}).filter(x=>x.kind==='发起未签').map(x=>x.root),[a.dir]);
  assert.equal(proposeM(b).code,0);
  assert.deepEqual(records()[0],first,'第二个目录不得把另一个目录的待签标成过时');
  assert.equal(signM(a).code,0);
  assert.equal(status(a),'accepted');
  assert.equal(status(b),'pending');
  assert.equal(records()[1].status,'pending');
  assert.equal(signM(b).code,0);
  assert.equal(certifyM(a).code,0);
  assert.equal(status(b),'accepted');
});

test('PJ06 签后重提显示新的待签，签收人与事件不符或登记失踪时提示核对', async t => {
  const p=cliProject(t,reviewedCouncil());
  assert.equal(proposeM(p).code,0);
  assert.equal(signM(p).code,0);
  const { renderProjectDetail, renderPending, renderProjectList } = await import('./lib/dashboard.mjs');
  const { projectStatus } = await import('./lib/project/readonly.mjs');
  const good=fs.readFileSync(p.registry);
  const altered=JSON.parse(good);
  altered.entries[0].decided_by='不属于本记录的角色';
  fs.writeFileSync(p.registry,JSON.stringify(altered));
  assert.equal(projectStatus(p.dir).milestones[0].signoff.status,'unmatched');
  assert.doesNotMatch(renderProjectDetail(p.dir,p.id),/已签：不属于本记录的角色/);
  assert.match(renderPending([p.dir]),/日志与签收簿不一致/);
  fs.writeFileSync(p.registry,JSON.stringify({entries:[]}));
  assert.match(renderProjectDetail(p.dir,p.id),/日志与签收簿不一致/);
  assert.match(renderProjectList([p.dir]),/日志与签收簿不一致/);
  assert.doesNotMatch(renderPending([p.dir]),/没有待裁定事项/);
  fs.writeFileSync(p.registry,good);
  assert.equal(proposeM(p).code,0);
  assert.equal(projectStatus(p.dir).milestones[0].signoff.status,'pending');
  assert.match(renderPending([p.dir]),/发起未签/);
  assert.doesNotMatch(renderPending([p.dir]),/签后未出证/);
  const swapped=JSON.parse(fs.readFileSync(p.registry,'utf8'));
  swapped.entries.reverse();
  fs.writeFileSync(p.registry,JSON.stringify(swapped));
  assert.equal(projectStatus(p.dir).milestones[0].signoff.status,'pending','按事件顺序取最近一次');
  assert.equal(signM(p).code,0);
  assert.equal(projectStatus(p.dir).milestones[0].signoff.status,'accepted');
});

test('PJ07 只读展示不把不完整校验、原件损坏或被取代的证书标为有效', async () => {
  const { projectDetailMarkup,projectListMarkup,pendingMarkup }=await import('./lib/dashboard.mjs');
  const s={id:'p-a',root:'练习 & #',title:'仓库 <b>核查</b>',ok:true,checked:2,unfinished:0,retally:'ok'};
  const proof={file:'例.json',clean:true,log_appended:2,signed_at_drift_seconds:300};
  const v={...s,project:s,certificates:[proof],log:{events:[]}};
  const html=(update={},cert={})=>projectDetailMarkup({...v,...update,certificates:[{...proof,...cert}]},s.id);
  assert.ok(html().includes('不影响本证书') && html().includes('差 300 秒'));
  assert.ok(html().includes('&lt;b&gt;核查&lt;/b&gt;')&&!html().includes('<b>核查</b>'));
  for (const retally of ['timeout','skipped','unsupported(version)']) {
    const detail=html({retally}), list=projectListMarkup([{...s,retally}]);
    assert(detail.includes('未完成校验') && list.includes('未完成校验'));
    assert(!detail.includes('>有效<'));
  }
  assert.ok(html({},{supersededDecision:'D03'}).includes('随决策失效'));
  assert.ok(html({},{clean:false}).includes('证书需核对'));
  assert(!html({},{clean:false}).includes('不影响本证书'));
  assert(!html({log:{broken:true}}).includes('>有效<'));
  const page=pendingMarkup({roots:2,items:[{...s,who:'等裁定员',kind:'rulings 等裁定员',project:'p-a',item:'平票',hint:'核对资料'}],issues:[{root:'其他',reason:'无法读取'}]});
  assert(page.includes('未读全')&&page.includes('待决策人裁定')&&!page.includes('没有待裁定事项'));
  assert.doesNotMatch(page,/<form|<button|等裁定员/);
});

test('PJ08 项目页与待裁定仅允许读取，站点图标内置且无需项目', async t => {
  const { startServer }=await import('./lib/serve.mjs');
  const root=tmpRoot(t,'项目空目录');
  const server=startServer({roots:[root],port:0});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await onServerEvent(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const icon=await fetch(base+'/favicon.ico');
  assert.equal(icon.status,200);
  assert.match(icon.headers.get('content-type'),/^image\/svg\+xml/);
  const svg=await icon.text();
  assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"')&&svg.includes('<path'));
  assert.doesNotMatch(svg,/script|href|foreignObject|<image/i);
  for (const name of ['/project','/project/demo','/pending','/favicon.ico']) {
    const response=await fetch(base+name,{method:'POST',body:'test'});
    assert.equal(response.status,405);assert.equal(response.headers.get('Allow'),'GET');
  }
  assert.deepEqual(fs.readdirSync(root),[]);
});

test('PJ09 无目录字段的历史登记须能找到对应发起，不凭同名归属', async t => {
  const { milestoneEntries }=await import('./lib/project/readonly.mjs');
  const { evMilestonePropose }=await import('./lib/project/events.mjs');
  const dir=tmpRoot(t,'旧项目');
  const legacy={id:'S01',kind:'milestone-signoff',project:'demo',milestone:'M01',status:'pending',event_sha256:'a'.repeat(64)};
  const event={sha:legacy.event_sha256,kind:'milestone',summary:evMilestonePropose('M01','S01')};
  const own={...legacy,id:'S02',project_dir:dir};
  const read=entries=>milestoneEntries(entries,'demo','M01',dir,[event]);
  assert.deepEqual(read([legacy]),[legacy]);
  assert.deepEqual(read([own]),[own]);
  assert.deepEqual(read([{...legacy,event_sha256:'b'.repeat(64)},{...legacy,id:'S03'},{...legacy,project_dir:path.dirname(dir)}]),[]);
});
