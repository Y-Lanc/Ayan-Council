// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 触发器回归：E1 逐席直调（假线路）→ E2 自动收齐计票；四道闸各测一条。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');
const rand = () => Math.random().toString(16).slice(2, 10);
const outsideHome = (r) => (process.platform === 'win32'
  ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-trig-${r}`)
  : path.join('/tmp', `council-trig-${r}`));

const SEATS = [
  ['ds', 'deepseek/deepseek-v4-pro', 'relay/deepseek-v4-pro'],
  ['glm', 'zhipu/glm-5.3', 'relay/glm-5.3'],
  ['gpt', 'openai/gpt-6.2-sol', 'relay/gpt-6.2-sol'],
];

function run(args, env = {}) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

// 准备一个「已冻结、有候选、可跑第 1 轮」的场次，但没有 raw
function frozen(t, { seats = SEATS, rounds = 2 } = {}) {
  const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'council-trig-'));
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(runRoot, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const pkt = path.join(runRoot, `packet-${rand()}.md`);
  fs.writeFileSync(pkt, `---
id: council-trig-${rand()}
mode: evaluate
privacy: 官方
question: 触发器回归
rounds: ${rounds}
threshold: "${seats.length}/${seats.length}"
created: 2026-11-24T17:00+08:00
seats:
${seats.map(([s, k, pm]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: ${pm}\n    route: relay\n    standing: true`).join('\n')}
---
# 触发器回归
第一行正文。
`);
  const roster = path.join(runRoot, `roster-${rand()}.json`);
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(seats.map(([, k, pm]) => [k, { relay: pm }])), null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env);
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = fs.readdirSync(runRoot).map((n) => path.join(runRoot, n)).find((d) => fs.statSync(d).isDirectory() && fs.existsSync(path.join(d, 'packet.md')));
  return { runRoot, drop, env, cdir };
}

const fakeEnv = (map) => ({ COUNCIL_FAKE_MODEL: JSON.stringify(map) });

test('E1+E2：逐席直调 → 原文落盘 → 自动收齐计票', (t) => {
  const f = frozen(t);
  const fake = fakeEnv({
    "relay/deepseek-v4-pro": "# ds 席\n立场：够用。理由：packet.md:3 说了地形本来就是高度场。\n反方：树冠会挡路。\n结论：支持。",
    "relay/glm-5.3": "# glm 席\n立场：够用，但要注意门口的接缝。理由：packet.md:3。\n反方：台阶是高差。\n结论：支持。",
    "relay/gpt-6.2-sol": "# gpt 席\n立场：够用。理由：packet.md:3 与 packet.md:4 都给了一手事实。\n反方：成本与帧时。\n结论：支持。",
  });
  const r = run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /E1 .*ds/);
  for (const [s] of SEATS) assert.ok(fs.existsSync(path.join(f.cdir, 'raw', `${s}.r1.txt`)), `${s} 原文没落盘`);
  // E2 在同一个 tick 里没跑完（E1 刚写完），下一遍才收；再扫一遍
  const r2 = run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.equal(r2.code, 0, r2.err || r2.out);
  // 第 1 轮不是投票轮，collect 只存原文；计票要等投票轮，这里验「原文已入库 + spend 有账」
  const spend = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8'));
  assert.equal(spend.length, 3, '三席各记一笔');
  for (const x of spend) assert.equal(x.council, path.basename(f.cdir));
});

// 造一场已计票的场次：直接写第 2 轮原文与选票，再跑 tally
function talliedCouncil(t) {
  const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'council-trig3-'));
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(runRoot, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const pkt = path.join(runRoot, 'packet.md');
  const seatsDef = [["ds","deepseek/deepseek-v4-pro","relay/deepseek-v4-pro"],["glm","zhipu/glm-5.3","relay/glm-5.3"]];
  fs.writeFileSync(pkt, ['---', 'id: council-trig3-' + rand(), 'mode: evaluate', 'privacy: 官方',
    'question: E3/E4 回归', 'rounds: 2', 'threshold: "2/2"', 'created: 2026-11-24T17:30+08:00', 'seats:',
    ...seatsDef.map(([s2, k, pm]) => '  - seat: ' + s2 + String.fromCharCode(10) + '    model_key: ' + k + String.fromCharCode(10) + '    provider_model: ' + pm + String.fromCharCode(10) + '    route: relay' + String.fromCharCode(10) + '    standing: true'),
    '---', '# 正文', '第一行。'].join(String.fromCharCode(10)));
  const roster = path.join(runRoot, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(seatsDef.map(([, k, pm]) => [k, { relay: pm }]))));
  const env = { COUNCIL_DROP_ROOT: drop };
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env);
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = fs.readdirSync(runRoot).map((n) => path.join(runRoot, n)).find((d) => fs.statSync(d).isDirectory() && fs.existsSync(path.join(d, 'packet.md')));
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  const sha = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8')).packet_sha256;
  fs.mkdirSync(path.join(cdir, 'raw'), { recursive: true });
  fs.mkdirSync(path.join(cdir, 'votes'), { recursive: true });
  // 投票轮要先开过席（记候选快照 + 证据快照），tally 才认；再往下才是「收票」
  const seatRun = run(['seat', cdir, '--round', '2', '--agents-dir', path.join(runRoot, 'agents')], env);
  assert.equal(seatRun.code, 0, seatRun.err || seatRun.out);
  for (const [s2, , pm] of seatsDef) {
    const ballot = { seat: s2, provider_model: pm, round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
      preferred: 'K01', unresolved_fatal_objection: false };
    fs.writeFileSync(path.join(cdir, 'raw', s2 + '.r2.txt'), JSON.stringify(ballot));
    fs.writeFileSync(path.join(cdir, 'votes', s2 + '.json'), JSON.stringify(ballot));
  }
  const tl = run(['tally', '--dir', cdir, '--no-chart'], env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  return { runRoot, cdir, env };
}

test('E3/E4：计票落盘 → 自动开审核席（直调）+ 只算门禁不出终稿', (t) => {
  const f = talliedCouncil(t);
  const review = JSON.stringify({ reviewer: 'review-1', verdict: 'fail', issues: [{ severity: 'high', location: 'conclusion.md:9', problem: 'K01 只有一票也判通过', evidence: '门槛 2/2，票表两席都✓' }] });
  const fake = {
    ...fakeEnv({
      'relay/deepseek-v4-pro': 'a'.repeat(80),
      'relay/glm-5.3': 'b'.repeat(80),
      'relay/gpt-6.2-sol': review,
    }),
    COUNCIL_REVIEW_MODEL: 'relay/gpt-6.2-sol',   // 审核模型显式指定：包里不再内置任何具体线路
  };
  const r = run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /E3 .*审核 fail，提了 1 条问题/, r.out);
  const issues = JSON.parse(fs.readFileSync(path.join(f.cdir, 'issues.json'), 'utf8'));
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'high');
  assert.match(issues[0].raised_by, /审核席/);
  // E4：门禁算出来是「不可以」，并写了状态文件；但**没有**生成终稿
  const gate = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'gate.json'), 'utf8'));
  assert.equal(gate.can_finalize, false);
  assert.equal(gate.blocking.length, 1);
  assert.match(fs.readFileSync(path.join(f.cdir, '状态-门禁.md'), 'utf8'), /能否出终稿：\*\*不可以\*\*/);
  assert.ok(!fs.existsSync(path.join(f.cdir, 'final', 'manifest.json')), 'E4 不许自动出终稿');
  // 再扫一遍：E3 幂等，不再调模型
  const before = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8')).length;
  run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8')).length, before);
});

test('闸 1 幂等：同一事件扫三遍只调一次模型', (t) => {
  const f = frozen(t);
  const fake = fakeEnv(Object.fromEntries(SEATS.map(([, , pm]) => [pm, 'x'.repeat(80)])));
  const outs = [];
  for (let i = 0; i < 3; i++) outs.push(run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake }).out);
  const spend = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8'));
  assert.equal(spend.length, 3, '三席各一次，不能被重复触发');
  assert.ok(fs.readdirSync(path.join(f.cdir, '.trigger', 'done')).length >= 3);
});

test('闸 2 上限：max-calls=1 时第二席被拒并停', (t) => {
  const f = frozen(t);
  const fake = fakeEnv(Object.fromEntries(SEATS.map(([, , pm]) => [pm, 'y'.repeat(80)])));
  const r = run(['trigger', f.runRoot, '--once', '--max-calls', '1'], { ...f.env, ...fake });
  assert.match(r.out, /到达本场上限 1 次/);
  const spend = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8'));
  assert.equal(spend.length, 1);
});

test('闸 3 失败不补位：某席报错 → 记 failed，不换模型、不重试', (t) => {
  const f = frozen(t);
  const fake = fakeEnv({
    'relay/deepseek-v4-pro': 'z'.repeat(80),
    'relay/glm-5.3': '__THROW__',
    'relay/gpt-6.2-sol': 'w'.repeat(80),
  });
  const r = run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.match(r.out, /✗ E1 .*glm 失败/);
  assert.match(r.out, /不换模型顶/);
  const err = fs.readFileSync(path.join(f.cdir, 'raw', 'glm.error.txt'), 'utf8');
  assert.match(err, /触发器调模型失败/);
  const spend = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8'));
  assert.equal(spend.length, 2, '成功两席各一笔，失败那席不记账');
  // 再扫一遍不会自动重试（幂等键已记，等人看一眼）
  run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8')).length, 2);
});

test('闸 4 半截回答：太短的回复不落盘、算失败', (t) => {
  const f = frozen(t);
  const fake = fakeEnv({
    'relay/deepseek-v4-pro': '太短',
    'relay/glm-5.3': 'l'.repeat(80),
    'relay/gpt-6.2-sol': 'm'.repeat(80),
  });
  const r = run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.match(r.out, /回复太短/);
  assert.ok(!fs.existsSync(path.join(f.cdir, 'raw', 'ds.r1.txt')), '半截回答不能落盘');
  assert.match(fs.readFileSync(path.join(f.cdir, 'raw', 'ds.error.txt'), 'utf8'), /调模型失败/);
});

// 1.16.0：rounds=3 时触发器把两轮非投票轮都跑完（第 1 轮盲答 + 第 2 轮质证），投票轮仍留人
test('E1 泛化：rounds=3 时盲答与质证两轮都自动跑，投票轮不碰', (t) => {
  const f = frozen(t, { rounds: 3 });
  const fake = fakeEnv({
    'relay/deepseek-v4-pro': '# ds 席\n立场：够用。理由：packet.md:3 说地形本来就是高度场。\n反方：树冠会挡路。\n结论：支持。',
    'relay/glm-5.3': '# glm 席\n立场：够用，但要注意门口接缝。理由：packet.md:3。\n反方：台阶是高差。\n结论：支持。',
    'relay/gpt-6.2-sol': '# gpt 席\n立场：够用。理由：packet.md:3 与 packet.md:4 都给了一手事实。\n反方：成本与帧时。\n结论：支持。',
  });
  // 扫两遍：第一遍跑第 1 轮，第二遍跑第 2 轮（质证）
  for (let i = 0; i < 2; i += 1) {
    const r = run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
    assert.equal(r.code, 0, r.err || r.out);
  }
  for (const [s] of SEATS) {
    assert.ok(fs.existsSync(path.join(f.cdir, 'raw', `${s}.r1.txt`)), `${s} 第 1 轮没落盘`);
    assert.ok(fs.existsSync(path.join(f.cdir, 'raw', `${s}.r2.txt`)), `${s} 质证轮没落盘`);
  }
  // 第 2 轮的提示词里要有「质证轮」与匿名立场（假模型回的是同一段文本，所以看调用账更实在）
  const spend = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8'));
  assert.ok(spend.length >= SEATS.length * 2, `两轮合计调用次数不够：${spend.length}`);
  // 投票轮（第 3 轮）不该被触发：没有票、没有 votes/
  assert.ok(!fs.existsSync(path.join(f.cdir, 'votes', `${SEATS[0][0]}.json`)), '触发器不该碰投票轮');
});

// C3 回归：触发器判「审没审过」要与 stageOf 同口径——已记失败的审核席不算「还在等」
test('E3 回归：一位已记失败、一位已交卷 → 触发器不再多开审核席', (t) => {
  const f = talliedCouncil(t);
  const reviewModel = 'relay/gpt-6.2-sol';   // 审核模型要和作答席（ds/glm）不同模型
  // review-1 direct 空回复 → 自动记失败
  const empty = run(['review', '--dir', f.cdir, '--model', reviewModel, '--mode', 'direct'],
    { ...f.env, COUNCIL_FAKE_MODEL: JSON.stringify({ [reviewModel]: '' }) });
  assert.notEqual(empty.code, 0);
  // 重跑给好回复 → review-2 交卷
  const good = JSON.stringify({ reviewer: 'review-2', verdict: 'pass', issues: [] });
  const again = run(['review', '--dir', f.cdir, '--model', reviewModel, '--mode', 'direct'],
    { ...f.env, COUNCIL_FAKE_MODEL: JSON.stringify({ [reviewModel]: good }) });
  assert.equal(again.code, 0, again.err || again.out);
  // 触发器这一遍：审核模型回复给 __THROW__（若仍多直调就会抛错并被记失败）；作答席也配上（E1 先补第 1 轮）
  const fake = {
    ...fakeEnv({
      'relay/deepseek-v4-pro': 'c'.repeat(80),
      'relay/glm-5.3': 'd'.repeat(80),
      [reviewModel]: '__THROW__',
    }),
    COUNCIL_REVIEW_MODEL: reviewModel,
  };
  const r = run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.equal(r.code, 0, r.err || r.out);
  assert.doesNotMatch(r.out, /E3 .*失败/, '已有人交卷，触发器不该再去直调审核席');
  const spend = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8'));
  assert.ok(!spend.some((x) => x.event === 'E3'), '不该再记 E3 直调账');
  const meta = JSON.parse(fs.readFileSync(path.join(f.cdir, 'review.json'), 'utf8'));
  assert.equal(meta.seats.length, 2, 'review.json 还是两位');
  const gate = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'gate.json'), 'utf8'));
  assert.equal(gate.reviewed, true);
});

test('E3 回归：一位已记失败、没人交卷 → 触发器照旧去调审核模型', (t) => {
  const f = talliedCouncil(t);
  const reviewModel = 'relay/gpt-6.2-sol';
  // review-1 direct 空回复 → 自动记失败，之后没人交卷
  const empty = run(['review', '--dir', f.cdir, '--model', reviewModel, '--mode', 'direct'],
    { ...f.env, COUNCIL_FAKE_MODEL: JSON.stringify({ [reviewModel]: '' }) });
  assert.notEqual(empty.code, 0);
  // 触发器该直调审核席补审（审核模型给好回复）；作答席也配上（E1 先补第 1 轮）
  const review = JSON.stringify({ reviewer: 'review-1', verdict: 'pass', issues: [] });
  const fake = {
    ...fakeEnv({
      'relay/deepseek-v4-pro': 'c'.repeat(80),
      'relay/glm-5.3': 'd'.repeat(80),
      [reviewModel]: review,
    }),
    COUNCIL_REVIEW_MODEL: reviewModel,
  };
  const r = run(['trigger', f.runRoot, '--once'], { ...f.env, ...fake });
  assert.equal(r.code, 0, r.err || r.out);
  assert.ok(fs.existsSync(path.join(f.cdir, 'reviews', 'review-1.json')), '触发器直调后 review-1 该交卷');
  const spend = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'spend.json'), 'utf8'));
  assert.equal(spend.filter((x) => x.event === 'E3').length, 1, '花销里正好 1 条 E3');
  const gate = JSON.parse(fs.readFileSync(path.join(f.cdir, '.trigger', 'gate.json'), 'utf8'));
  assert.equal(gate.reviewed, true);
});
