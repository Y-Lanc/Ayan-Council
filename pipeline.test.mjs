// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 流水线回归：决策完 → 自动交接审核 → 问题在软件里提 → 关完才准出终稿 → 终稿可核验。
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
  ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-pipe-${r}`)
  : path.join('/tmp', `council-pipe-${r}`));

function run(args, env) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

const SEATS = [
  ['ds', 'deepseek/deepseek-v4-pro', 'relay/deepseek-v4-pro'],
  ['glm', 'zhipu/glm-5.3', 'relay/glm-5.3'],
];

// 造一场「已计票」的会商
function talliedCouncil(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-pipe-'));
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-pipe-${rand()}
mode: evaluate
privacy: 官方
question: 流水线回归
rounds: 2
threshold: "2/2"
created: 2026-11-24T14:00+08:00
seats:
${SEATS.map(([s, k, pm]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: ${pm}\n    route: relay\n    standing: true`).join('\n')}
---
# 流水线回归议题
第一行正文。
`);
  const roster = path.join(dir, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(SEATS.map(([, k, pm]) => [k, { relay: pm }])), null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env);
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const agents = path.join(dir, 'agents');
  const hostOf = () => JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));

  assert.equal(run(['seat', cdir, '--round', '1', '--agents-dir', agents], env).code, 0);
  let host = hostOf();
  const dropDir = path.join(drop, host.drop);
  for (const [s] of SEATS) fs.writeFileSync(path.join(dropDir, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const [s] of SEATS) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(dropDir, host.outputs.r1[s]), '--dir', cdir], env).code, 0);
  }
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', cdir, '--round', '2', '--agents-dir', agents], env).code, 0);
  host = hostOf();
  const sha = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8')).packet_sha256;
  for (const [s, , pm] of SEATS) {
    fs.writeFileSync(path.join(dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm, round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: '同意', falsifier: '实测门口能过就改判', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(dropDir, host.outputs.r2[s]), '--dir', cdir], env).code, 0);
  }
  const tl = run(['tally', '--dir', cdir, '--no-chart'], env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  return { dir, drop, dropDir, cdir, agents, env };
}

test('门禁：没计票 / 没审核 → 不许 finalize', (t) => {
  const f = talliedCouncil(t);
  // 新场次没计票
  const g = fs.mkdtempSync(path.join(os.tmpdir(), 'council-pipe2-'));
  t.after(() => fs.rmSync(g, { recursive: true, force: true }));
  const pkt = path.join(g, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-pipe-${rand()}
mode: evaluate
privacy: 官方
question: 门禁
rounds: 1
threshold: "2/2"
created: 2026-11-24T14:00+08:00
seats:
${SEATS.map(([s, k, pm]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: ${pm}\n    route: relay\n    standing: true`).join('\n')}
---
正文
`);
  const roster = path.join(g, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(SEATS.map(([, k, pm]) => [k, { relay: pm }])), null, 2));
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], f.env);
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(g, fs.readdirSync(g).find((n) => n.startsWith('council-') && fs.statSync(path.join(g, n)).isDirectory()));
  const noTally = run(['finalize', '--dir', cdir], f.env);
  assert.equal(noTally.code, 2);
  assert.match(noTally.err, /E_NOT_TALLIED/);
  // 计过票但没审核
  const noReview = run(['finalize', '--dir', f.cdir], f.env);
  assert.equal(noReview.code, 2);
  assert.match(noReview.err, /E_NOT_REVIEWED/);
});

test('审核交接 → 提问题 → 关门禁 → 关掉 → 终稿可核验', (t) => {
  const f = talliedCouncil(t);

  // 开审核席（不等待）
  const opened = run(['review', '--dir', f.cdir, '--model', 'relay/claude-opus-5-5', '--agents-dir', f.agents, '--no-wait'], f.env);
  assert.equal(opened.code, 0, opened.err || opened.out);
  assert.match(opened.out, /审核席 review-1/);
  const meta = JSON.parse(fs.readFileSync(path.join(f.cdir, 'review.json'), 'utf8'));
  assert.equal(meta.seats.length, 1);
  // 席位定义真的写了、且是只写
  const def = fs.readFileSync(path.join(f.agents, `${meta.seats[0].agentType}.md`), 'utf8');
  assert.match(def, /tools: \[Write\]/);
  assert.match(def, /model: relay\/claude-opus-5-5/);

  // 模拟审核席交卷：一条高危问题
  fs.writeFileSync(meta.seats[0].outPath, JSON.stringify({
    reviewer: 'review-1', verdict: 'fail',
    issues: [{ severity: 'high', location: 'conclusion.md:9', problem: 'K01 标通过但有一票反对未解释', evidence: '票表 ds=✓ glm=✓，正文写 2/2' }],
  }));
  const got = run(['review', '--dir', f.cdir, '--collect', 'review-1'], f.env);
  assert.equal(got.code, 0, got.err || got.out);
  assert.match(got.out, /fail.*1 条问题/);

  // 高危未关 → finalize 拦住
  const blocked = run(['finalize', '--dir', f.cdir], f.env);
  assert.equal(blocked.code, 2, blocked.out);
  assert.match(blocked.err, /E_ISSUES_OPEN/);
  assert.match(blocked.err, /I01/);

  // 实施甲不能豁免，只有决策人能
  const badWaive = run(['issue', '--dir', f.cdir, '--waive', 'I01', '--by', '实施甲', '--reason', '算了'], f.env);
  assert.equal(badWaive.code, 2);
  assert.match(badWaive.err, /E_ISSUE/);

  // 关掉 → 终稿
  assert.equal(run(['issue', '--dir', f.cdir, '--close', 'I01', '--note', '已改正文表述', '--by', '实施甲'], f.env).code, 0);
  const fin = run(['finalize', '--dir', f.cdir], f.env);
  assert.equal(fin.code, 0, fin.err || fin.out);
  const finalDir = path.join(f.cdir, 'final');
  const manifest = JSON.parse(fs.readFileSync(path.join(finalDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.conclusion_status, 'ok');
  assert.deepEqual(manifest.passed, ['K01']);
  assert.ok(manifest.files.length >= 5);
  for (const rel of ['conclusion.md', 'conclusion.json', 'issues.json', 'packet.md', 'README.md']) {
    assert.ok(fs.existsSync(path.join(finalDir, rel)), `终稿缺 ${rel}`);
  }
  const readme = fs.readFileSync(path.join(finalDir, 'README.md'), 'utf8');
  assert.match(readme, /## 一、结论/);
  assert.match(readme, /已关 1/);

  // 核验通过；改一个字节 → 核验失败
  const ok = run(['verify', finalDir], f.env);
  assert.equal(ok.code, 0, ok.err || ok.out);
  fs.appendFileSync(path.join(finalDir, 'conclusion.md'), ' ');
  const bad = run(['verify', finalDir], f.env);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /sha256 不符/);
});

test('status：走完的步骤打勾，未关问题列出来', (t) => {
  const f = talliedCouncil(t);
  const s1 = run(['status', '--dir', f.cdir], f.env);
  assert.equal(s1.code, 0, s1.err || s1.out);
  assert.match(s1.out, /✔ 计票出结论/);
  assert.match(s1.out, /✗ 审核席交卷/);
  assert.match(s1.out, /下一步：审核席交卷/);
  assert.equal(run(['issue', '--dir', f.cdir, '--add', '--severity', 'medium', '--problem', '图里缺席席位没标红', '--location', 'conclusion.svg', '--by', '实施甲'], f.env).code, 0);
  const s2 = run(['status', '--dir', f.cdir], f.env);
  assert.match(s2.out, /I01 \[medium\]/);
});

// 规格 v1.11（I04）：审核席与作答席同模型 = 同模型复核，不算独立审核，不能出终稿
test('同模型复核：能提意见，但不能当独立审核、不能出终稿', (t) => {
  const f = talliedCouncil(t);
  // 审核席故意用与席 glm 同一个模型（只换前缀），模拟「只换路由」
  const opened = run(['review', '--dir', f.cdir, '--model', 'relay/glm-5.3', '--agents-dir', f.agents, '--no-wait'], f.env);
  assert.equal(opened.code, 0, opened.err || opened.out);
  assert.match(opened.out, /同模型/, '开席时没有提示这是同模型');
  const meta = JSON.parse(fs.readFileSync(path.join(f.cdir, 'review.json'), 'utf8'));
  assert.equal(meta.seats[0].same_model, true);
  assert.deepEqual(meta.seats[0].same_model_seats, ['glm']);

  // 交一条高危问题：同模型复核提的问题只作参考，不卡门；卡门的是「没有独立审核」
  fs.writeFileSync(meta.seats[0].outPath, JSON.stringify({
    reviewer: 'review-1', verdict: 'fail',
    issues: [{ severity: 'high', location: 'conclusion.md:9', problem: '同模型复核提的一条问题', evidence: '票表 ds=✓ glm=✓' }],
  }));
  assert.equal(run(['review', '--dir', f.cdir, '--collect', 'review-1'], f.env).code, 0);

  const st = run(['status', '--dir', f.cdir], f.env);
  assert.match(st.out, /同模型复核/);
  assert.match(st.out, /独立审核（还没有/);
  assert.match(st.out, /只作参考、不卡门/, '同模型复核提的问题没被标成参考');

  // 卡门的是「没有独立审核」，不是那条 medium/high 问题
  const fin = run(['finalize', '--dir', f.cdir], f.env);
  assert.equal(fin.code, 2, '同模型复核不该能出终稿');
  assert.match(fin.err, /E_REVIEW_SAME_MODEL/);
  assert.doesNotMatch(fin.err, /E_ISSUES_OPEN/, '同模型复核的问题不该卡门');
  assert.match(fin.err, /glm/);
});

// Q21 块 4
import * as flow from './lib/pipeline.mjs';
import * as seatFiles from './lib/seat.mjs';
import { sha256File as digest, readJson as json, writeJson as save } from './lib/validate.mjs';
import { tally as recount } from './lib/tally.mjs';

function issueDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q21-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Q21 提出和关闭没有默认作者', (t) => {
  const dir = issueDir(t);
  const problem = { severity: 'high', problem: '待核' };
  assert.throws(() => flow.addIssue(dir, { ...problem, severity: '' }), { code: 'E_ISSUE' });
  for (const raisedBy of [undefined, '　', ['签收员']]) {
    assert.throws(() => flow.addIssue(dir, { ...problem, raisedBy }), { code: 'E_USAGE' });
  }
  assert(!fs.existsSync(path.join(dir, 'issues.json')));
  flow.addIssue(dir, { ...problem, raisedBy: ' 甲 ' });
  assert.throws(() => flow.closeIssue(dir, { id: 'I01' }), { code: 'E_USAGE' });
  assert.equal(flow.loadIssues(dir)[0].status, 'open');
  flow.closeIssue(dir, { id: 'I01', by: ' 乙 ' });
  const [entry] = flow.loadIssues(dir);
  assert.equal(entry.raised_by, '甲');
  assert.equal(entry.closed_by, '乙');
});

test('Q21 封存先验说明再验签收人', (t) => {
  const dir = issueDir(t);
  assert.throws(() => flow.sealCouncil(dir), { code: 'E_USAGE' });
  for (const by of [undefined, '实施甲', ['签收员']]) {
    assert.throws(() => flow.sealCouncil(dir, { note: '暂停', by }), { code: 'E_SIGNOFF' });
  }
  assert.equal(flow.sealCouncil(dir, { note: '暂停', by: ' 签收员 ' }).by, '签收员');
});

test('Q21 审核失败未署名记 null', (t) => {
  const dir = issueDir(t);
  save(path.join(dir, 'review.json'), { seats: [{ name: 'a' }, { name: 'b' }] });
  assert.equal(flow.failReview(dir, { name: 'a', reason: '缺席' }).failed.by, null);
  assert.equal(flow.failReview(dir, { name: 'b', reason: '缺席', by: ' 甲 ' }).failed.by, '甲');
});

test('Q21 豁免仅认决策人且理由非空', (t) => {
  const dir = issueDir(t);
  flow.addIssue(dir, { severity: 'high', problem: '待核', raisedBy: '甲' });
  for (const [by, reason] of [['签收员', '有理由'], ['裁定员', '　'], [['裁定员'], '理由']]) {
    assert.throws(() => flow.waiveIssue(dir, { id: 'I01', by, reason }), { code: 'E_ISSUE' });
  }
  flow.waiveIssue(dir, { id: 'I01', by: ' 裁定员 ', reason: ' 例外 ' });
  assert.equal(flow.loadIssues(dir)[0].closed_by, '裁定员');
});

test('Q21 裁定使用统一决策人检查', (t) => {
  const { cdir } = talliedCouncil(t);
  const rule = decided_by => save(path.join(cdir, 'rulings.json'), [{ decision: '同意', reason: '实测', decided_by }]);
  rule('主席');
  assert.throws(() => recount(cdir), { code: 'E_RULING' });
  rule(' 裁定员 ');
  assert.equal(recount(cdir).conclusion.chair_rulings[0].decided_by, '裁定员');
});

function reviewedFixture(t) {
  const f = talliedCouncil(t);
  const { cdir } = f;
  const bind = { conclusion_sha256: digest(path.join(cdir, 'conclusion.json')), tally_sha256: digest(path.join(cdir, 'tally.json')) };
  const model = 'relay/claude-opus-5-5';
  save(path.join(cdir, 'review.json'), { seats: [{ name: 'review-1', model, ...bind }] });
  save(path.join(cdir, 'reviews', 'review-1.json'), { reviewer: 'review-1', model, verdict: 'pass', issue_ids: [], at: '2026-11-24T16:02+08:00', ...bind });
  return f;
}

test('Q21 终稿列出自报标志和逐项豁免', (t) => {
  const { cdir } = reviewedFixture(t);
  const first = flow.finalize(cdir).manifest;
  assert.equal(first.unverified_identity, true);
  assert.deepEqual(first.waived_detail, []);
  flow.addIssue(cdir, { severity: 'high', problem: '演示', raisedBy: '甲' });
  flow.waiveIssue(cdir, { id: 'I01', by: '裁定员', reason: ' 留据 ' });
  assert.deepEqual(flow.finalize(cdir).manifest.waived_detail, [{ id: 'I01', by: '裁定员', reason: '留据' }]);
});

test('Q21 清席鉴别角色和历史，终稿归档字节不变', (t) => {
  const { cdir, agents } = reviewedFixture(t);
  const original = fs.readdirSync(agents).sort();
  assert.equal(original.length, 4);
  for (const by of [undefined, '实施乙']) assert.throws(() => seatFiles.cleanSeats(cdir, { agentsDir: agents, by }), { code: 'E_SIGNOFF' });
  assert.deepEqual(fs.readdirSync(agents).sort(), original);
  const { finalDir, manifest, manifestSha } = flow.finalize(cdir);
  assert.equal(manifest.files.filter(x => x.path.startsWith('席位定义归档/')).length, 6);
  for (const name of original) assert.equal(digest(path.join(finalDir, '席位定义归档', name)), digest(path.join(agents, name)));
  const result = seatFiles.cleanSeats(cdir, { by: ' 签收员 ' });
  assert.equal(result.removed.length, 4);
  for (const row of result.removed) {
    assert.equal(row.sha256, digest(path.join(cdir, row.archived)));
    assert.equal(row.sha256, digest(path.join(finalDir, '席位定义归档', row.name + '.md')));
  }
  assert.deepEqual(fs.readdirSync(agents), []);
  assert.deepEqual(seatFiles.cleanSeats(cdir, { by: '裁定员' }).removed, []);
  const log = json(path.join(cdir, 'dismissed.json'));
  assert.deepEqual(log.history.map(r => [r.by, r.removed.length]), [['签收员', 4], ['裁定员', 0]]);
  assert.equal(flow.verifyFinal(finalDir).ok, true);
  assert.equal(digest(path.join(finalDir, 'manifest.json')), manifestSha);
});

test('Q21 批量清席遇到末件漂移或归档损坏一件不删', (t) => {
  const { cdir, agents } = reviewedFixture(t);
  const { finalDir } = flow.finalize(cdir);
  const files = fs.readdirSync(agents).sort();
  const file = files.at(-1);
  const def = path.join(agents, file);
  const original = fs.readFileSync(def);
  for (const target of [def, path.join(finalDir, '席位定义归档', file), path.join(finalDir, 'manifest.json')]) {
    const bytes = fs.readFileSync(target);
    fs.appendFileSync(target, ' ');
    assert.throws(() => seatFiles.cleanSeats(cdir, { by: '签收员', agentsDir: agents }), { code: 'E_FINAL' });
    assert.deepEqual(fs.readdirSync(agents).sort(), files);
    fs.writeFileSync(target, bytes);
  }
  assert.deepEqual(original, fs.readFileSync(def));
});

test('Q21 补测 不允许把终稿档案目录误当成宿主清理', (t) => {
  const { cdir, agents } = reviewedFixture(t);
  const { finalDir } = flow.finalize(cdir);
  const archive = path.join(finalDir, '席位定义归档');
  const before = fs.readdirSync(archive);
  assert.throws(() => seatFiles.cleanSeats(cdir, { by: '签收员', agentsDir: archive }), { code: 'E_FINAL' });
  assert.deepEqual(fs.readdirSync(archive), before);
  assert.equal(flow.verifyFinal(finalDir).ok, true);
  assert.equal(fs.readdirSync(agents).length, 4);
});
test('Q21 补测 部分提前清席和再出终稿均保留全部席位', (t) => {
  const { cdir, agents } = reviewedFixture(t);
  const files = fs.readdirSync(agents).map(name => [name, digest(path.join(agents, name))]);
  assert.equal(seatFiles.cleanSeats(cdir, { by: '签收员', round: 1 }).removed.length, 2);
  for (const i of [0, 1]) {
    const { finalDir } = flow.finalize(cdir);
    for (const [name, sha] of files) assert.equal(digest(path.join(finalDir, '席位定义归档', name)), sha);
    assert.equal(flow.verifyFinal(finalDir).ok, true);
    if (!i) assert.equal(seatFiles.cleanSeats(cdir, { by: '裁定员' }).removed.length, 2);
  }
});
test('Q21 补测 备份被改时不得重建不完整终稿', (t) => {
  const { cdir } = reviewedFixture(t);
  const { finalDir, manifestSha } = flow.finalize(cdir);
  const { removed } = seatFiles.cleanSeats(cdir, { by: '签收员' });
  fs.appendFileSync(path.join(cdir, removed[0].archived), ' ');
  assert.throws(() => flow.finalize(cdir), { code: 'E_FINAL' });
  assert.equal(digest(path.join(finalDir, 'manifest.json')), manifestSha);
  assert.equal(flow.verifyFinal(finalDir).ok, true);
});
test('Q21 补测 审核席定义和调度词进入归档', (t) => {
  const { cdir, agents, env } = talliedCouncil(t);
  const model = 'relay/claude-opus-5-5';
  const opened = run(['review', '--dir', cdir, '--model', model, '--agents-dir', agents, '--no-wait'], env);
  assert.equal(opened.code, 0, opened.err);
  const [seat] = json(path.join(cdir, 'review.json')).seats;
  const { conclusion_sha256, tally_sha256 } = seat;
  save(path.join(cdir, 'reviews', seat.name + '.json'), {
    reviewer: seat.name, model, verdict: 'pass', issue_ids: [], at: '2026-11-24T16:02+08:00', conclusion_sha256, tally_sha256,
  });
  const { finalDir } = flow.finalize(cdir);
  for (const src of [path.join(agents, seat.agentType + '.md'), path.join(cdir, 'dispatch-review.md')]) {
    assert.deepEqual(fs.readFileSync(path.join(finalDir, '席位定义归档', path.basename(src))), fs.readFileSync(src));
  }
  assert.match(fs.readFileSync(path.join(finalDir, 'README.md'), 'utf8'), /身份是自报字符串，防误操作、不防冒充/);
  assert.equal(seatFiles.cleanSeats(cdir, { by: '签收员' }).removed.length, 5);
  assert.equal(flow.verifyFinal(finalDir).ok, true);
});
test('Q21 补测 终稿后末件署名漂移也应整批拒绝', (t) => {
  const { cdir, agents } = reviewedFixture(t);
  flow.finalize(cdir);
  const names = fs.readdirSync(agents).sort();
  const last = path.join(agents, names.at(-1));
  fs.writeFileSync(last, fs.readFileSync(last, 'utf8').replace(/^name: .+$/m, 'name: unrelated'));
  assert.throws(() => seatFiles.cleanSeats(cdir, { by: '签收员' }), { code: 'E_FINAL' });
  assert.deepEqual(fs.readdirSync(agents).sort(), names);
  assert(!fs.existsSync(path.join(cdir, 'dismissed.json')));
});

test('Q21 补测 丢失源件且没有清席记录不能删其它席位', (t) => {
  const { cdir, agents } = reviewedFixture(t);
  flow.finalize(cdir);
  const files = fs.readdirSync(agents).sort();
  fs.unlinkSync(path.join(agents, files.pop()));
  assert.throws(() => seatFiles.cleanSeats(cdir, { by: '签收员' }), { code: 'E_FINAL' });
  assert.deepEqual(fs.readdirSync(agents).sort(), files);
  assert(!fs.existsSync(path.join(cdir, 'dismissed.json')));
});

// Q21 新场次的冻结记录进终稿，旧场次保持原样。
test('Q21 冻结记录进入终稿并可核验，旧场次不补造', t => {
  const { cdir } = reviewedFixture(t);
  const file = path.join(cdir, 'freeze.json');
  const { finalDir, manifest } = flow.finalize(cdir);
  const row = manifest.files.find(x => x.path === 'freeze.json');
  assert.ok(row);
  assert.equal(row.sha256, digest(file));
  assert.equal(json(path.join(finalDir, 'freeze.json')).by, '签收员');
  assert.equal(flow.verifyFinal(finalDir).ok, true);
  fs.appendFileSync(path.join(finalDir, 'freeze.json'), ' ');
  assert.equal(flow.verifyFinal(finalDir).ok, false);
  fs.unlinkSync(file);
  const legacy = flow.finalize(cdir);
  assert(!legacy.manifest.files.some(x => x.path === 'freeze.json'));
  assert(!fs.existsSync(file));
  assert.equal(flow.verifyFinal(legacy.finalDir).ok, true);
});

test('Q21 冻结记录与包不符或署名被改成实现方，保留原终稿', t => {
  const { cdir } = reviewedFixture(t);
  const { finalDir, manifestSha } = flow.finalize(cdir);
  const file = path.join(cdir, 'freeze.json');
  const row = json(file);
  for (const change of [{ packet_sha256: '0'.repeat(64) }, { by: '实施甲' }, { by: '' }, { unverified_identity: false }, { extra: '不能进入终稿' }]) {
    save(file, { ...row, ...change });
    assert.throws(() => flow.finalize(cdir), { code: 'E_FINAL' });
    assert.equal(digest(path.join(finalDir, 'manifest.json')), manifestSha);
  }
});
