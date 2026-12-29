// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// R2 独立审查返工回归：门槛严格多数、roster 线路复验、门禁绑定输入快照、审核 fail 门、
// 回应轮时点与覆盖、审核席线路×隐私、审核席名、信箱 message_id/seen 哈希、终稿归档完整性、timeout。
// 每条对应 `审查-R2-claude.md` / `审查-R2-gpt替代.md` 里已确认的问题（编号见行尾注释）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');

function run(args, env = {}) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}
const rand = () => Math.random().toString(16).slice(2, 10);
function mkdir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-r2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function outsideHome(tag) {
  return process.platform === 'win32'
    ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-r2-${tag}`)
    : path.join('/tmp', `council-r2-${tag}`);
}
const envFor = (drop) => ({ COUNCIL_DROP_ROOT: drop });

// 四席（external=true 时加一名外席 ext，共五席）两直连两中转；门槛 3/4；两轮。
function mkPacket(dir, { privacy = '官方', routes = null, threshold = '3/4', external = false } = {}) {
  const seats = [
    ['ds', 'deepseek/deepseek-v4-pro', 'direct', true],
    ['glm', 'zhipu/glm-5.3', 'direct', true],
    ['gpt', 'openai/gpt-6.2-sol', 'relay', true],
    ['claude', 'anthropic/claude-opus-5-5', 'relay', true],
    ...(external ? [['ext', 'kimi/k3', 'relay', false]] : []),
  ].map(([s, k, r, standing]) => [s, k, routes?.[s] ?? r, standing]);
  const text = `---
id: council-r2-${rand()}
mode: evaluate
privacy: ${privacy}
question: R2 回归
rounds: 2
threshold: "${threshold}"
created: 2026-11-25T10:00+08:00
seats:
${seats.map(([s, k, r, standing]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: x/${s}\n    route: ${r}\n    standing: ${standing}`).join('\n')}
---
# R2 回归议题包
第一行正文。
第二行正文。
`;
  const file = path.join(dir, 'packet.md');
  fs.writeFileSync(file, text);
  return file;
}

function mkRoster(dir, overrides = {}) {
  const base = {
    'deepseek/deepseek-v4-pro': { direct: 'deepseek/deepseek-v4-pro' },
    'zhipu/glm-5.3': { direct: 'zhipu-open/glm-5.3-flashx' },
    'openai/gpt-6.2-sol': { relay: 'relay/gpt-6.2-sol', thoughtLevel: 'enabled' },
    'anthropic/claude-opus-5-5': { relay: 'relay/claude-opus-5-5' },
    'kimi/k3': { relay: 'relay/kimi-k3' },
    ...overrides,
  };
  const file = path.join(dir, 'roster.local.json');
  fs.writeFileSync(file, JSON.stringify(base, null, 2));
  return file;
}

function freezeOk(t, opts = {}) {
  const dir = mkdir(t);
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => fs.rmSync(drop, { recursive: true, force: true }));
  const pkt = mkPacket(dir, opts);
  const roster = mkRoster(dir, opts.roster);
  const r = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], envFor(drop));
  assert.equal(r.code, 0, r.err || r.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-')));
  const host = JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  // 本机场次默认要求「宿主声明支持路径限制」才允许宿主席位（E_ISOLATION）。
  // 这里的用例测的是线路表/审核，不是隔离，所以替它声明一个「支持路径限制的宿主」。
  if (opts.privacy === '本机') {
    host.isolation = { mode: 'host', path_restriction: true };
    fs.writeFileSync(path.join(cdir, 'host.json'), JSON.stringify(host, null, 2) + '\n');
  }
  return { dir, drop, cdir, pkt, roster, host, dropDir: path.join(drop, host.drop), agents: path.join(dir, 'agents'), env: envFor(drop) };
}

const SEAT_PM = {
  ds: 'deepseek/deepseek-v4-pro', glm: 'zhipu-open/glm-5.3-flashx', gpt: 'relay/gpt-6.2-sol',
  claude: 'relay/claude-opus-5-5', ext: 'relay/kimi-k3',
};

function runToTally(ctx, { voteSeats = ['ds', 'glm', 'gpt', 'claude'], failSeats = [], tally = true } = {}) {
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const s of voteSeats) fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of voteSeats) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, host.outputs.r1[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  }
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const rosterJson = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  const sha = rosterJson.packet_sha256;
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const s of voteSeats) {
    fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: rosterJson.seats[s].provider_model, round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    if (!failSeats.includes(s)) {
      assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2[s]), '--dir', ctx.cdir], ctx.env).code, 0);
    }
  }
  for (const s of failSeats) assert.equal(run(['collect', '--seat', s, '--fail', '429', '--round', '2', '--dir', ctx.cdir], ctx.env).code, 0);
  if (!tally) return null;
  const t = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(t.code, 0, t.err || t.out);
  return t;
}

// 审核席默认用 kimi 线：与四个常驻作答席都不同模型；带外席（ext=kimi）的场要换别的模型
function reviewCollect(ctx, name, verdict, issues = [], model = 'relay/kimi-k3') {
  const opened = run(['review', '--dir', ctx.cdir, '--model', model, '--agents-dir', ctx.agents, '--no-wait'], ctx.env);
  assert.equal(opened.code, 0, opened.err || opened.out);
  const meta = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'review.json'), 'utf8'));
  const seat = meta.seats.find((s) => s.name === name);
  fs.writeFileSync(seat.outPath, JSON.stringify({ reviewer: name, verdict, issues }));
  return run(['review', '--dir', ctx.cdir, '--collect', name], ctx.env);
}

// R2C-1（GPT R2G-1-2）：门槛必须严格多数——2/4 + 两赞两反会先命中「达门槛」，把规格 2.3 的平票口径绕掉
test('R2C-1：门槛 2/4（非严格多数）→ freeze 拒收 E_PACKET_VALUE', (t) => {
  const dir = mkdir(t);
  const pkt = mkPacket(dir, { threshold: '2/4' });
  const roster = mkRoster(dir);
  const r = run(['freeze', pkt, '--roster', roster, '--by', '签收员']);
  assert.equal(r.code, 2);
  assert.match(r.err, /E_PACKET_VALUE/);
  assert.match(r.err, /严格多数/);
});

// R2C-2（GPT R2G-1-3）：roster.json 没有哈希链，loadCouncil 必须复验「声明线路 = 实际解析线路」
test('R2C-2：手改 roster.json 的 provider_model 到别的线路 → tally 拒收 E_ROUTE_UNKNOWN', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const rosterFile = path.join(ctx.cdir, 'roster.json');
  const roster = JSON.parse(fs.readFileSync(rosterFile, 'utf8'));
  roster.seats.ds.provider_model = 'relay/evil-model';   // 声明 direct，实际指到 relay 前缀
  fs.writeFileSync(rosterFile, JSON.stringify(roster, null, 2) + '\n');
  const t2 = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(t2.code, 2);
  assert.match(t2.err, /E_ROUTE_UNKNOWN/);
  assert.match(t2.err, /ds/);
});

// R2C-3（GPT R2G-2-4 收集半边）：审核判 fail 又一条问题不给 → 收卷就拒，不许空否决进门禁
test('R2C-3：审核 verdict=fail 且 issues=[] → collectReview 拒收 E_ISSUE', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const got = reviewCollect(ctx, 'review-1', 'fail', []);
  assert.equal(got.code, 2);
  assert.match(got.err, /E_ISSUE/);
});

// R2C-4（GPT R2G-2-4 门禁半边）：独立审核 fail 且问题没关 → finalize 拒收（E_ISSUES_OPEN 更具体）；
// 问题全关后，审核判 fail 但问题清零 = 已处置 → 放行（门禁读审核结论，不再把「交卷」当「通过」）
test('R2C-4：独立审核 fail 且问题未关 → E_ISSUES_OPEN；问题关掉后 → finalize 通过', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const got = reviewCollect(ctx, 'review-1', 'fail', [
    { severity: 'medium', location: 'conclusion.md:3', problem: '表述不清', evidence: '原文' },
  ]);
  assert.equal(got.code, 0, got.err || got.out);
  const fin1 = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin1.code, 2);
  assert.match(fin1.err, /E_ISSUES_OPEN/);
  assert.equal(run(['issue', '--dir', ctx.cdir, '--close', 'I01', '--note', '已改', '--by', '实施甲'], ctx.env).code, 0);
  const fin2 = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin2.code, 0, fin2.err || fin2.out);
});

// R2C-5（GPT R2G-2-3 计票半边）：计票之后补收一席票 → finalize 拒收，必须重新 tally
test('R2C-5：tally 后补收选票 → finalize 拒收 E_FINAL（输入绑定）', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx, { voteSeats: ['ds', 'glm', 'gpt'], failSeats: ['claude'] });
  const got = reviewCollect(ctx, 'review-1', 'pass');
  assert.equal(got.code, 0, got.err || got.out);
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const sha = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8')).packet_sha256;
  fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2.claude), JSON.stringify({
    seat: 'claude', provider_model: SEAT_PM.claude, round: 2, packet_sha256: sha,
    votes: [{ candidate_id: 'K01', recommend: false, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
    preferred: 'NONE', unresolved_fatal_objection: false,
  }));
  assert.equal(run(['collect', '--seat', 'claude', '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2.claude), '--dir', ctx.cdir], ctx.env).code, 0);
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 2);
  assert.match(fin.err, /E_FINAL/);
  assert.match(fin.err, /重新 tally/);
});

// R2C-6（GPT R2G-2-3 审核半边）：审核绑定的是「结论内容」。审核后补收一席票、重新 tally，
// 结论内容变了（votes 数组多了第 4 席）→ 旧审核不再对应当前结论 → E_REVIEW_FAIL。
// （若重算后结论字节完全相同，说明输入没变，旧审核继续有效——绑定按内容不按次数。）
test('R2C-6：审核后补票并重算（结论内容变了）→ finalize 拒收 E_REVIEW_FAIL', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx, { voteSeats: ['ds', 'glm', 'gpt'], failSeats: ['claude'] });
  const got = reviewCollect(ctx, 'review-1', 'pass');
  assert.equal(got.code, 0, got.err || got.out);
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const sha = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8')).packet_sha256;
  fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2.claude), JSON.stringify({
    seat: 'claude', provider_model: SEAT_PM.claude, round: 2, packet_sha256: sha,
    votes: [{ candidate_id: 'K01', recommend: false, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
    preferred: 'NONE', unresolved_fatal_objection: false,
  }));
  assert.equal(run(['collect', '--seat', 'claude', '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2.claude), '--dir', ctx.cdir], ctx.env).code, 0);
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 0);
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 2);
  assert.match(fin.err, /E_REVIEW_FAIL/);
});

// R2C-7（GPT R2G-2-1）：审核席也受「隐私 × 线路」约束；本机场次不许开中转/未知线路审核席
test('R2C-7：本机场次 tally 后开 relay 审核席 → E_ROUTE_PRIVACY；未知线路 → E_ROUTE_UNKNOWN；本机线可开', (t) => {
  const localRoster = {
    'deepseek/deepseek-v4-pro': { local: 'ollama/ds' },
    'zhipu/glm-5.3': { local: 'ollama/glm' },
    'openai/gpt-6.2-sol': { local: 'ollama/gpt' },
    'anthropic/claude-opus-5-5': { local: 'ollama/claude' },
  };
  const ctx = freezeOk(t, {
    privacy: '本机',
    routes: { ds: 'local', glm: 'local', gpt: 'local', claude: 'local' },
    roster: localRoster,
  });
  runToTally(ctx);
  const opened = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--agents-dir', ctx.agents, '--no-wait'], ctx.env);
  assert.equal(opened.code, 2);
  assert.match(opened.err, /E_ROUTE_PRIVACY/);
  const opened2 = run(['review', '--dir', ctx.cdir, '--model', 'totally-unknown-model', '--agents-dir', ctx.agents, '--no-wait'], ctx.env);
  assert.equal(opened2.code, 2);
  assert.match(opened2.err, /E_ROUTE_UNKNOWN/);
  const opened3 = run(['review', '--dir', ctx.cdir, '--model', 'ollama/reviewer', '--agents-dir', ctx.agents, '--no-wait'], ctx.env);
  assert.equal(opened3.code, 0, opened3.err || opened3.out);
});

// R2C-8（GPT R2G-2-10）：审核席名会拼进文件路径，必须过 agentName
test('R2C-8：审核席名带路径成分 → E_USAGE', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const opened = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--agents-dir', ctx.agents, '--no-wait', '--name', '../evil'], ctx.env);
  assert.equal(opened.code, 1);
  assert.match(opened.err, /E_USAGE/);
  assert.match(opened.err, /审核席名/);
});

// R2C-9（GPT R2G-2-9 / FIX-3）：回应只能在投票轮收；可覆盖（修死锁）；计票后也能改，
// 但那次 tally 的快照就作废了——finalize 会要求重新计票。
test('R2C-9：非投票轮回应 → E_USAGE；可覆盖；计票后改回应 → finalize 抓漂移', (t) => {
  const ctx = freezeOk(t, { external: true });
  const respFile = path.join(ctx.dir, 'resp-src.json');
  fs.writeFileSync(respFile, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '采纳', reason: '有理' }] }));
  const early = run(['collect', '--seat', 'ds', '--round', '1', '--respond', '--from', respFile, '--dir', ctx.cdir], ctx.env);
  assert.equal(early.code, 1);
  assert.match(early.err, /E_USAGE/);
  runToTally(ctx, { voteSeats: ['ds', 'glm', 'gpt', 'claude', 'ext'], tally: false });
  const r1 = run(['collect', '--seat', 'ds', '--respond', '--from', respFile, '--dir', ctx.cdir], ctx.env);
  assert.equal(r1.code, 0, r1.err || r1.out);
  const respFile2 = path.join(ctx.dir, 'resp-src2.json');
  fs.writeFileSync(respFile2, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '部分', reason: '改一版' }] }));
  const r2 = run(['collect', '--seat', 'ds', '--respond', '--from', respFile2, '--dir', ctx.cdir], ctx.env);
  assert.equal(r2.code, 0, r2.err || r2.out);   // 覆盖：写错编号不会再把本场锁死
  const tallyRun = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tallyRun.code, 0, tallyRun.err || tallyRun.out);
  const got = reviewCollect(ctx, 'review-1', 'pass', [], 'relay/other-rev');
  assert.equal(got.code, 0, got.err || got.out);
  // 计票之后改回应：允许（正规流程是 tally 出 incomplete → 回应 → 再 tally），但这张快照对不上了
  const r3 = run(['collect', '--seat', 'ds', '--respond', '--from', respFile, '--dir', ctx.cdir], ctx.env);
  assert.equal(r3.code, 0, r3.err || r3.out);
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 2);
  assert.match(fin.err, /E_FINAL/);
  assert.match(fin.err, /responses\/ds\.json/);
});

// R2C-10（GPT R2G-1-6 收集半边）：回应原文要归档，能复核
test('R2C-10：回应原文归档到 raw/<席>.response.txt', (t) => {
  const ctx = freezeOk(t, { external: true });
  runToTally(ctx, { voteSeats: ['ds', 'glm', 'gpt', 'claude', 'ext'], tally: false });
  const respFile = path.join(ctx.dir, 'resp-src.json');
  fs.writeFileSync(respFile, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '不采纳', reason: '证据不成立' }] }));
  assert.equal(run(['collect', '--seat', 'ds', '--respond', '--from', respFile, '--dir', ctx.cdir], ctx.env).code, 0);
  assert.ok(fs.existsSync(path.join(ctx.cdir, 'raw', 'ds.response.txt')));
  assert.deepEqual(fs.readFileSync(path.join(ctx.cdir, 'raw', 'ds.response.txt')), fs.readFileSync(respFile), '归档的原文必须与提交的字节一致');
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 0);
});

// R2C-11（GPT R2G-2-6/2-7）：终稿要归档外席票与回应件；README 进 manifest；verify 能抓多余/被改文件
test('R2C-11：final/ 归档外席票+回应件；README 在 manifest；篡改 → verify 失败', (t) => {
  const ctx = freezeOk(t, { external: true });
  runToTally(ctx, { voteSeats: ['ds', 'glm', 'gpt', 'claude', 'ext'], tally: false });
  const respFile = path.join(ctx.dir, 'resp-src.json');
  fs.writeFileSync(respFile, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '采纳', reason: '有理' }] }));
  assert.equal(run(['collect', '--seat', 'ds', '--respond', '--from', respFile, '--dir', ctx.cdir], ctx.env).code, 0);
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 0);
  const got = reviewCollect(ctx, 'review-1', 'pass', [], 'relay/other-rev');
  assert.equal(got.code, 0, got.err || got.out);
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 0, fin.err || fin.out);
  const finalDir = path.join(ctx.cdir, 'final');
  const meta = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'review.json'), 'utf8'));
  assert.equal(meta.seats[0].model, 'relay/other-rev');   // 与外席（kimi）不同模型，才算独立审核
  for (const rel of ['votes/ext.json', 'responses/ds.json', 'raw/ext.r2.txt', 'README.md', 'manifest.json']) {
    assert.ok(fs.existsSync(path.join(finalDir, rel)), `终稿缺 ${rel}`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(finalDir, 'manifest.json'), 'utf8'));
  assert.ok(manifest.files.some((f) => f.path === 'README.md'), 'README 必须进 manifest');
  assert.match(fs.readFileSync(path.join(finalDir, 'README.md'), 'utf8'), /\| `README\.md` \|/, '产物表要列出 README 自身（L1）');
  assert.ok(manifest.files.some((f) => f.path === 'votes/ext.json'), '外席票必须进 manifest');
  fs.writeFileSync(path.join(finalDir, 'sneaky.txt'), 'x');
  const v1 = run(['verify', finalDir], ctx.env);
  assert.equal(v1.code, 2);
  assert.match(v1.err, /没登记/);
  fs.unlinkSync(path.join(finalDir, 'sneaky.txt'));
  fs.appendFileSync(path.join(finalDir, 'README.md'), ' ');
  const v2 = run(['verify', finalDir], ctx.env);
  assert.equal(v2.code, 2);
  assert.match(v2.err, /sha256 不符/);
});

// R2C-12（GPT R2G-1-9）：--timeout 非数字 → 用法错误，不许 NaN 死等
test('R2C-12：review --timeout abc → E_USAGE', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const r = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--agents-dir', ctx.agents, '--timeout', 'abc'], ctx.env);
  assert.equal(r.code, 1);
  assert.match(r.err, /E_USAGE/);
  assert.match(r.err, /timeout/);
});

// R2C-13（GPT R2G-3-2）：mailbox 回执的 message_id 锁形状，路径拼接不再吃 ../
test('R2C-13：回执 message_id 带 ../ → sync 拒收，不读外面的文件', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1-proposed', '--to', 'v1', '--summary', 'x', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  const ask = run(['mailbox', '--root', root, '--ask', 'S01', '--by', '实施甲']);
  assert.equal(ask.code, 0, ask.err || ask.out);
  const inDir = path.join(root, '03-共同', '信箱', '入');
  fs.mkdirSync(inDir, { recursive: true });
  const sha = crypto.createHash('sha256').update(fs.readFileSync(doc)).digest('hex');
  fs.writeFileSync(path.join(inDir, 'M99-回执.json'), JSON.stringify({
    message_id: '../outside', signoff_id: 'S01', verdict: 'accept', by: '签收员', doc_sha256_seen: sha,
  }));
  const r = run(['mailbox', '--root', root, '--sync']);
  assert.equal(r.code, 0);
  assert.match(r.out, /形如 M01/);
  const list = run(['signoff', '--root', root]);
  assert.match(list.out, /\[pending\]/);
});

// R2C-14（GPT R2G-3-4）：doc_sha256_seen 必填
test('R2C-14：回执缺 doc_sha256_seen → sync 拒收，签收保持 pending', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1-proposed', '--to', 'v1', '--summary', 'x', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  const ask = run(['mailbox', '--root', root, '--ask', 'S01', '--by', '实施甲']);
  assert.equal(ask.code, 0, ask.err || ask.out);
  const inDir = path.join(root, '03-共同', '信箱', '入');
  fs.mkdirSync(inDir, { recursive: true });
  fs.writeFileSync(path.join(inDir, 'M01-回执.json'), JSON.stringify({
    message_id: 'M01', signoff_id: 'S01', verdict: 'accept', by: '签收员',
  }));
  const r = run(['mailbox', '--root', root, '--sync']);
  assert.equal(r.code, 0);
  assert.match(r.out, /doc_sha256_seen/);
  const list = run(['signoff', '--root', root]);
  assert.match(list.out, /\[pending\]/);
});

// R2C-15（FIX-1）：审核绑定在「开席时」记下。开席后补票重算 → 收卷拒收，不许把没审过的新结论绑成已审
test('R2C-15：开审核席后补票重算 → 收卷拒收 E_SHA_MISMATCH', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx, { voteSeats: ['ds', 'glm', 'gpt'], failSeats: ['claude'] });
  const opened = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--agents-dir', ctx.agents, '--no-wait'], ctx.env);
  assert.equal(opened.code, 0, opened.err || opened.out);
  const meta = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'review.json'), 'utf8'));
  // 审核人还在写，这边补了票并重算
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const sha = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8')).packet_sha256;
  fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2.claude), JSON.stringify({
    seat: 'claude', provider_model: SEAT_PM.claude, round: 2, packet_sha256: sha,
    votes: [{ candidate_id: 'K01', recommend: false, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
    preferred: 'NONE', unresolved_fatal_objection: false,
  }));
  assert.equal(run(['collect', '--seat', 'claude', '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2.claude), '--dir', ctx.cdir], ctx.env).code, 0);
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 0);
  // 收卷：这份交卷对不上它该审的结论
  fs.writeFileSync(meta.seats[0].outPath, JSON.stringify({ reviewer: 'review-1', verdict: 'pass', issues: [] }));
  const got = run(['review', '--dir', ctx.cdir, '--collect', 'review-1'], ctx.env);
  assert.equal(got.code, 2);
  assert.match(got.err, /E_SHA_MISMATCH/);
});

// R2C-16（FIX-2）：计票之后候选表被改 → finalize 拒收（四项输入全比对）
test('R2C-16：tally 后改 candidates.json → finalize 拒收 E_FINAL', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const got = reviewCollect(ctx, 'review-1', 'pass');
  assert.equal(got.code, 0, got.err || got.out);
  const cf = path.join(ctx.cdir, 'candidates.json');
  const obj = JSON.parse(fs.readFileSync(cf, 'utf8'));
  obj.candidates[0].title = '改过的标题';
  fs.writeFileSync(cf, JSON.stringify(obj, null, 2));
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 2);
  assert.match(fin.err, /E_FINAL/);
  assert.match(fin.err, /candidates\.json/);
});

// R2C-17（FIX-9）：一批审核问题里有一条不合法 → 整批拒收，issues.json 不留半批
test('R2C-17：审核问题批量校验：一条不合法 → 一条都不入库', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const got = reviewCollect(ctx, 'review-1', 'fail', [
    { severity: 'high', location: 'a', problem: '合法的一条', evidence: 'x' },
    { severity: 'critical', location: 'b', problem: '不合法的严重度', evidence: 'y' },
  ]);
  assert.equal(got.code, 2);
  assert.match(got.err, /E_ISSUE/);
  const issuesFile = path.join(ctx.cdir, 'issues.json');
  const n = fs.existsSync(issuesFile) ? JSON.parse(fs.readFileSync(issuesFile, 'utf8')).length : 0;
  assert.equal(n, 0, `issues.json 不该留下半批（现在 ${n} 条）`);
});

// R2C-18（FIX-3）：计票之后才交「第一份」回应——允许（正规降级流程），但这张 tally 快照作废：
// finalize 报 E_FINAL；重新 tally 后旧审核失效，报 E_REVIEW_FAIL（要重审）
test('R2C-18：tally 后才补回应 → finalize 抓漂移；重算后要重审', (t) => {
  const ctx = freezeOk(t, { external: true });
  runToTally(ctx, { voteSeats: ['ds', 'glm', 'gpt', 'claude', 'ext'] });
  const got = reviewCollect(ctx, 'review-1', 'pass', [], 'relay/other-rev');
  assert.equal(got.code, 0, got.err || got.out);
  const respFile = path.join(ctx.dir, 'resp-late.json');
  fs.writeFileSync(respFile, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '采纳', reason: '补一句' }] }));
  const r = run(['collect', '--seat', 'glm', '--respond', '--from', respFile, '--dir', ctx.cdir], ctx.env);
  assert.equal(r.code, 0, r.err || r.out);
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 2);
  assert.match(fin.err, /E_FINAL/);
  assert.match(fin.err, /responses\/glm\.json/);
  // 重新计票吸收这封回应；但审核绑的是旧 tally → 必须重审
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 0);
  const fin2 = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin2.code, 2);
  assert.match(fin2.err, /E_REVIEW_FAIL/);
});

// R2C-19（FIX2-1）：裁定/替补也进结论。tally 之后新增 rulings.json → finalize 拒收
test('R2C-19：tally 后新增 rulings.json → finalize 拒收 E_FINAL', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const got = reviewCollect(ctx, 'review-1', 'pass');
  assert.equal(got.code, 0, got.err || got.out);
  fs.writeFileSync(path.join(ctx.cdir, 'rulings.json'), JSON.stringify([
    { decision: 'K01 按通过记', decided_by: '决策人', reason: '口径补一句' },
  ]));
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 2);
  assert.match(fin.err, /E_FINAL/);
  assert.match(fin.err, /rulings\.json/);
});
