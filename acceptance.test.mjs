// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 命令行级验收测试：在 os.tmpdir() 的临时目录里跑真实 CLI（child_process.execFileSync）。
// 覆盖标准清单 §4 A1–A6 与任务卡第四节。所有临时目录/字节都在本文件内创建并清理，
// 不往工具目录或工作区写任何东西。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseFrontmatter } from './lib/frontmatter.mjs';

const TOOL = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(TOOL, 'council.mjs');

// 契约 §8 正文枚举的字段与顺序。注意：标题写「十一个」，枚举实际 12 个（见报告）。
const CONCLUSION_KEYS = [
  'packet_sha256', 'status',
  'passed', 'failed', 'abstained', 'unresolved',
  'votes', 'advisory', 'advisory_responses', 'seat_failures', 'chair_rulings', 'evidence_index',
];

const LOCAL_ROSTER = {
  'deepseek/deepseek-v4-pro': { direct: 'deepseek/deepseek-v4-pro' },
  'zhipu/glm-5.3': { direct: 'zhipu-open/GLM-5.3' },
  'moonshot/kimi-k3.1-pro': { direct: 'direct/kimi-k3.1-pro' },
  'zhipu/glm-5.3-flashx': { direct: 'zhipu-open/glm-5.3-flashx' },
};
const SEAT3 = [
  { seat: 'ds', model_key: 'deepseek/deepseek-v4-pro', provider_model: 'deepseek/deepseek-v4-pro', route: 'direct', standing: true },
  { seat: 'glm', model_key: 'zhipu/glm-5.3', provider_model: 'zhipu-open/GLM-5.3', route: 'direct', standing: true },
  { seat: 'kimi', model_key: 'moonshot/kimi-k3.1-pro', provider_model: 'direct/kimi-k3.1-pro', route: 'direct', standing: true },
];
const SEAT_EXT = { seat: 'ext', model_key: 'zhipu/glm-5.3-flashx', provider_model: 'zhipu-open/glm-5.3-flashx', route: 'direct', standing: false };
const CANDIDATES = {
  candidates: [
    { candidate_id: 'K01', title: '候选一', summary: '主张一' },
    { candidate_id: 'K02', title: '候选二', summary: '主张二' },
  ],
};

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ---------- 场景搭建 ----------
function writeScene(t, { id, seats, threshold = '2/3', rounds = 2, roster = LOCAL_ROSTER }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-acc-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const d of ['drop', 'agents', 'scene']) fs.mkdirSync(path.join(root, d), { recursive: true });

  const fmSeats = seats.map((s) => `  - seat: ${s.seat}\n    model_key: ${s.model_key}\n    provider_model: ${s.provider_model}\n    route: ${s.route}\n    standing: ${s.standing}`);
  const packetText = `---
id: ${id}
mode: evaluate
privacy: 官方
question: 验收测试议题
rounds: ${rounds}
threshold: "${threshold}"
created: 2026-11-24T02:00+08:00
seats:
${fmSeats.join('\n')}
---
# 验收议题

## 一、背景
这是第一段正文。

## 二、判断
这是第二段正文。
`;
  const packetPath = path.join(root, 'scene', 'packet.md');
  fs.writeFileSync(packetPath, packetText);
  const rosterPath = path.join(root, 'roster.local.json');
  fs.writeFileSync(rosterPath, `${JSON.stringify(roster, null, 2)}\n`);

  return {
    root, scene: path.join(root, 'scene'), packetPath, rosterPath,
    packetBuf: Buffer.from(packetText, 'utf8'), id, seats, rounds,
    dir: path.join(root, 'scene', id.startsWith('council-') ? id : `council-${id}`),
    agents: path.join(root, 'agents'),
  };
}

function runCli(ctx, args) {
  const env = { ...process.env, COUNCIL_DROP_ROOT: path.join(ctx.root, 'drop') };
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      encoding: 'utf8', env, cwd: TOOL, stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return {
      code: typeof e.status === 'number' ? e.status : -1,
      stdout: e.stdout?.toString() ?? '',
      stderr: e.stderr?.toString() ?? '',
    };
  }
}

const ok = (r, label) => assert.equal(r.code, 0, `${label}：退出码 ${r.code}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
function refuse(r, code, label) {
  assert.equal(r.code, 2, `${label}：期望退出码 2，实际 ${r.code}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
  assert.match(r.stderr, new RegExp(`拒收 \\[${code}\\]`), `${label}：stderr=${r.stderr}`);
}

const freeze = (ctx, rosterPath = ctx.rosterPath) => runCli(ctx, ['freeze', ctx.packetPath, '--roster', rosterPath, '--by', '签收员']);
const openSeat = (ctx, round) => runCli(ctx, ['seat', ctx.dir, '--round', String(round), '--agents-dir', ctx.agents]);
const collect = (ctx, args) => runCli(ctx, ['collect', ...args, '--dir', ctx.dir]);
const tally = (ctx) => runCli(ctx, ['tally', '--dir', ctx.dir]);
const writeCandidates = (ctx, obj = CANDIDATES) => fs.writeFileSync(path.join(ctx.dir, 'candidates.json'), `${JSON.stringify(obj, null, 2)}\n`);

const mkVote = (candidateId, recommend, evidence = [{ kind: 'file', ref: 'packet.md:2' }]) => ({
  candidate_id: candidateId, recommend, reason: '理由', falsifier: '推翻条件', evidence,
});

// 把一席的选票写进 seat 命令分配的 drop 输出文件，返回该文件路径。
function writeBallot(ctx, round, seat, votes, extra = {}) {
  const host = readJson(path.join(ctx.dir, 'host.json'));
  const roster = readJson(path.join(ctx.dir, 'roster.json'));
  const out = path.join(ctx.root, 'drop', host.drop, host.outputs[`r${round}`][seat]);
  const ballot = {
    seat, provider_model: roster.seats[seat].provider_model, round,
    packet_sha256: roster.packet_sha256, votes, preferred: 'NONE',
    unresolved_fatal_objection: false, ...extra,
  };
  fs.writeFileSync(out, `${JSON.stringify(ballot, null, 2)}\n`);
  return out;
}

const errorLines = (ctx, seat) => {
  const file = path.join(ctx.dir, 'raw', `${seat}.error.txt`);
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
};

// ---------- 1. freeze ----------
test('freeze：建目录、packet.md 与源包字节相同、每席一份 round1 副本、host.json 齐全', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-freeze', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');

  assert.ok(fs.statSync(ctx.dir).isDirectory(), 'council 目录没建出来');
  const frozen = fs.readFileSync(path.join(ctx.dir, 'packet.md'));
  assert.ok(frozen.equals(ctx.packetBuf), '冻结副本与源包不是逐字节相同');

  for (const s of SEAT3) {
    const copy = fs.readFileSync(path.join(ctx.dir, 'round1', s.seat, 'packet.md'));
    assert.ok(copy.equals(ctx.packetBuf), `round1/${s.seat}/packet.md 与源包不一致`);
  }

  const host = readJson(path.join(ctx.dir, 'host.json'));
  assert.deepEqual(
    Object.keys(host).sort(),
    ['agents_dir', 'candidates_sha256', 'drop', 'isolation', 'outputs', 'schema', 'thought'],
    'host.json 字段不对',
  );
  // 隔离声明：默认「宿主席位 + 未声明路径限制」；不声明就不假装有
  assert.deepEqual(host.isolation, { mode: 'host', path_restriction: false }, 'isolation 默认值不对');
  assert.match(host.drop, /^council-drop-[0-9a-f]{12}$/, `drop 名不合契约：${host.drop}`);
  assert.ok(fs.statSync(path.join(ctx.root, 'drop', host.drop)).isDirectory(), 'drop 目录没建出来');
  assert.deepEqual(host.outputs, {}, 'freeze 时 outputs 应为空');
  assert.deepEqual(host.candidates_sha256, {}, 'freeze 时还没有候选表哈希');
  assert.equal(host.agents_dir, '.zcode/agents');
  assert.deepEqual(Object.keys(host.thought), SEAT3.map((s) => s.seat));
  assert.equal(host.thought.ds, 'high', 'thoughtLevel 缺省应为 high');

  const roster = readJson(path.join(ctx.dir, 'roster.json'));
  assert.deepEqual(Object.keys(roster), ['packet_sha256', 'resolved_at', 'seats', 'missing']);
  assert.equal(roster.packet_sha256, sha256(ctx.packetBuf));
  assert.deepEqual(Object.keys(roster.seats), SEAT3.map((s) => s.seat));
  assert.deepEqual(roster.missing, []);
  assert.ok(fs.statSync(path.join(ctx.dir, 'raw')).isDirectory());
  assert.ok(fs.statSync(path.join(ctx.dir, 'votes')).isDirectory());
});

// ---------- 2. freeze 缺映射 / 续跑 / E_EXISTS ----------
test('freeze 缺映射：退出 2 + E_ROSTER_MISSING，磁盘上只有 packet.md + roster.json；补上可续跑；成功后再 freeze → E_EXISTS', (t) => {
  const missing = { ...LOCAL_ROSTER };
  delete missing['moonshot/kimi-k3.1-pro'];
  const ctx = writeScene(t, { id: 'council-acc-missing', seats: SEAT3, threshold: '2/3', rounds: 2, roster: missing });

  refuse(freeze(ctx), 'E_ROSTER_MISSING', '缺映射');
  assert.deepEqual(
    fs.readdirSync(ctx.dir).sort(),
    ['packet.md', 'roster.json'],
    '缺映射时不应建席目录/raw/votes/host.json',
  );

  // 补上本地映射，对同一个包重跑 freeze
  fs.writeFileSync(ctx.rosterPath, `${JSON.stringify(LOCAL_ROSTER, null, 2)}\n`);
  ok(freeze(ctx), '补映射后续跑');
  assert.ok(fs.existsSync(path.join(ctx.dir, 'host.json')), '续跑后应写 host.json');

  // 已冻结成功后再 freeze → E_EXISTS
  refuse(freeze(ctx), 'E_EXISTS', '成功后再 freeze');
});

// ---------- 3. seat ----------
test('seat：定义数 = 席位数、frontmatter 五个键、tools/model 正确、包字节夹在标记之间、输出名互异且不含席名、重跑 changed 全 false', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-seat', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');
  ok(openSeat(ctx, 1), 'seat round1');

  const files = fs.readdirSync(ctx.agents).filter((f) => f.endsWith('.md'));
  assert.equal(files.length, SEAT3.length, `定义文件数 ${files.length} ≠ 席位数 ${SEAT3.length}`);

  const host = readJson(path.join(ctx.dir, 'host.json'));
  const roster = readJson(path.join(ctx.dir, 'roster.json'));
  const BEGIN = '<<<PACKET_BEGIN>>>\n';
  const END = '<<<PACKET_END>>>';

  for (const s of SEAT3) {
    const name = `cs-${ctx.id}-r1-${s.seat}`;
    const file = path.join(ctx.agents, `${name}.md`);
    assert.ok(fs.existsSync(file), `缺定义 ${name}.md`);
    const text = fs.readFileSync(file, 'utf8');
    const front = parseFrontmatter(text).front;
    assert.deepEqual(
      Object.keys(front),
      ['name', 'description', 'model', 'thoughtLevel', 'tools'],
      `${name} 的 frontmatter 不是恰好五个键`,
    );
    assert.equal(front.name, name);
    assert.equal(front.model, roster.seats[s.seat].provider_model, `${name} 的 model 不等于 roster 的 provider_model`);
    assert.equal(front.tools, '[Write]');

    const i = text.indexOf(BEGIN);
    const j = text.indexOf(END, i + BEGIN.length);
    assert.ok(i > 0 && j > i, `${name} 里找不到包标记`);
    const inner = Buffer.from(text.slice(i + BEGIN.length, j), 'utf8');
    assert.ok(inner.equals(ctx.packetBuf), `${name} 标记之间的包内容与 packet.md 不是逐字节相同`);
  }

  const outs = Object.values(host.outputs.r1);
  assert.equal(outs.length, SEAT3.length);
  assert.equal(new Set(outs).size, outs.length, '输出文件名有重复');
  for (const out of outs) {
    // 一席一目录：<随机 10 位十六进制>/<key>-<随机 10 位十六进制>.out；目录名 тоже随机，不泄露席名
    assert.match(out, /^[0-9a-f]{10}\/r1-[0-9a-f]{10}\.out$/, `输出文件名不合形状：${out}`);
    for (const s of SEAT3) assert.ok(!out.includes(s.seat), `输出文件名含席名 ${s.seat}：${out}`);
  }

  const before = Object.fromEntries(files.map((f) => [f, sha256(fs.readFileSync(path.join(ctx.agents, f)))]));
  const rerun = openSeat(ctx, 1);
  ok(rerun, 'seat 重跑');
  assert.ok(!rerun.stdout.includes('内容有变'), `重跑不应覆盖：${rerun.stdout}`);
  for (const f of files) {
    assert.equal(sha256(fs.readFileSync(path.join(ctx.agents, f))), before[f], `重跑改了 ${f}`);
  }
});

// ---------- 4. collect 非投票轮 ----------
test('collect 非投票轮：只存原文，不产 votes', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-blind', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');

  const src = path.join(ctx.root, 'blind-ds.r1.txt');
  const bytes = Buffer.from('盲答原文\r\n第二行\n', 'utf8');
  fs.writeFileSync(src, bytes);

  const r = collect(ctx, ['--seat', 'ds', '--round', '1', '--from', src]);
  ok(r, 'collect round1');
  assert.ok(r.stdout.includes('已收原文'), `stdout=${r.stdout}`);

  const stored = fs.readFileSync(path.join(ctx.dir, 'raw', 'ds.r1.txt'));
  assert.ok(stored.equals(bytes), 'raw 原文与来源文件不是逐字节相同');
  assert.equal(fs.existsSync(src), false, '来源文件应被移走');
  assert.equal(fs.existsSync(path.join(ctx.dir, 'votes', 'ds.json')), false, '非投票轮不应产 votes');
});

// ---------- 5. collect 投票轮 ----------
test('collect 投票轮：合法票 / 缺证据收下并预警 / K99 / 重复收 / --from 移动 / --fail', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-vote', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');
  writeCandidates(ctx);
  ok(openSeat(ctx, 2), 'seat round2');

  // ds：合法票；--from 的来源文件应被移入 raw/，字节不变
  const dsOut = writeBallot(ctx, 2, 'ds', [mkVote('K01', true), mkVote('K02', false)]);
  const dsBytes = fs.readFileSync(dsOut);
  ok(collect(ctx, ['--seat', 'ds', '--round', '2', '--from', dsOut]), '收 ds');
  assert.ok(fs.existsSync(path.join(ctx.dir, 'votes', 'ds.json')), '合法票应写 votes/ds.json');
  assert.equal(fs.existsSync(dsOut), false, '--from 的来源文件应被移走');
  assert.ok(fs.readFileSync(path.join(ctx.dir, 'raw', 'ds.r2.txt')).equals(dsBytes), '移入 raw 后字节应不变');

  // glm：evidence: [] → 收下，但 errors 里列出（作废预警）
  const glmOut = writeBallot(ctx, 2, 'glm', [mkVote('K01', true, []), mkVote('K02', false, [])]);
  const rGlm = collect(ctx, ['--seat', 'glm', '--round', '2', '--from', glmOut]);
  ok(rGlm, '收 glm 缺证据票');
  assert.ok(rGlm.stdout.includes('作废预警'), `缺证据票应在 errors 里列出：${rGlm.stdout}`);
  assert.ok(fs.existsSync(path.join(ctx.dir, 'votes', 'glm.json')), '缺证据票应被收下（作废 ≠ 拒收）');

  // kimi：candidate 不存在 → E_UNKNOWN_CANDIDATE，并追加一行 no_vote
  const kimiOut = writeBallot(ctx, 2, 'kimi', [mkVote('K99', true), mkVote('K02', false)]);
  refuse(collect(ctx, ['--seat', 'kimi', '--round', '2', '--from', kimiOut]), 'E_UNKNOWN_CANDIDATE', 'K99');
  assert.equal(fs.existsSync(path.join(ctx.dir, 'votes', 'kimi.json')), false, '被拒的票不应写 votes');
  let lines = errorLines(ctx, 'kimi');
  assert.equal(lines.length, 1, '应追加一行失败记录');
  assert.equal(lines[0].error_class, 'no_vote');
  assert.match(lines[0].detail, /E_UNKNOWN_CANDIDATE/);

  // 重复收同一席 → E_ALREADY
  const dummy = path.join(ctx.root, 'dummy.json');
  fs.writeFileSync(dummy, '{}\n');
  refuse(collect(ctx, ['--seat', 'ds', '--round', '2', '--from', dummy]), 'E_ALREADY', '重复收 ds');

  // --fail 429 记一笔；--fail abc → E_FAIL_CLASS
  const rFail = collect(ctx, ['--seat', 'kimi', '--round', '2', '--fail', '429']);
  ok(rFail, '--fail 429');
  assert.ok(rFail.stdout.includes('已记失败'), `stdout=${rFail.stdout}`);
  lines = errorLines(ctx, 'kimi');
  assert.equal(lines.length, 2, '失败记录应只追加');
  assert.equal(lines[1].error_class, '429');
  refuse(collect(ctx, ['--seat', 'kimi', '--round', '2', '--fail', 'abc']), 'E_FAIL_CLASS', '--fail abc');
});

// ---------- 5b. 外席 ----------
test('collect 外席交两条意见 → E_BALLOT_COUNT，并记 no_vote', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-ext', seats: [...SEAT3, SEAT_EXT], threshold: '2/3', rounds: 1 });
  ok(freeze(ctx), 'freeze');
  writeCandidates(ctx);
  ok(openSeat(ctx, 1), 'seat round1（唯一的投票轮）');

  const extOut = writeBallot(ctx, 1, 'ext', [mkVote('K01', false), mkVote('K02', false)]);
  refuse(collect(ctx, ['--seat', 'ext', '--round', '1', '--from', extOut]), 'E_BALLOT_COUNT', '外席两条');
  assert.equal(fs.existsSync(path.join(ctx.dir, 'votes', 'ext.json')), false);
  const lines = errorLines(ctx, 'ext');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].error_class, 'no_vote');
  assert.match(lines[0].detail, /E_BALLOT_COUNT/);
});

// ---------- 6. tally 整场成功 ----------
test('tally 整场：退出 0、conclusion.json 字段恰好且顺序正确、conclusion.md 含票表与未决', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-tally', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');
  writeCandidates(ctx);
  ok(openSeat(ctx, 2), 'seat round2');

  for (const s of SEAT3) {
    const out = writeBallot(ctx, 2, s.seat, [mkVote('K01', true), mkVote('K02', false)]);
    ok(collect(ctx, ['--seat', s.seat, '--round', '2', '--from', out]), `收 ${s.seat}`);
  }

  ok(tally(ctx), 'tally');
  const conclusion = readJson(path.join(ctx.dir, 'conclusion.json'));
  assert.deepEqual(Object.keys(conclusion), CONCLUSION_KEYS, 'conclusion.json 字段或顺序不对');
  assert.equal(conclusion.status, 'ok');
  assert.deepEqual(conclusion.passed, ['K01']);
  assert.deepEqual(conclusion.failed, ['K02']);
  assert.ok(fs.existsSync(path.join(ctx.dir, 'tally.json')), '应写 tally.json');
  const md = fs.readFileSync(path.join(ctx.dir, 'conclusion.md'), 'utf8');
  assert.ok(md.includes('## 一、票表'), 'conclusion.md 缺票表');
  assert.ok(md.includes('## 五、未决'), 'conclusion.md 缺未决');
});

// ---------- 7. tally E_UNDECIDED ----------
test('tally：有席没交票也没记失败 → E_UNDECIDED（退出 2，且不写 conclusion）', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-undecided', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');
  writeCandidates(ctx);
  ok(openSeat(ctx, 2), 'seat round2');

  const out = writeBallot(ctx, 2, 'ds', [mkVote('K01', true), mkVote('K02', false)]);
  ok(collect(ctx, ['--seat', 'ds', '--round', '2', '--from', out]), '只收 ds');

  // 先放一份旧结论，确认 tally 失败时不会留着它冒充结果
  fs.writeFileSync(path.join(ctx.dir, 'conclusion.json'), '{"stale":true}\n');
  fs.writeFileSync(path.join(ctx.dir, 'conclusion.md'), '旧结论\n');

  refuse(tally(ctx), 'E_UNDECIDED', '缺票缺失败');
  assert.equal(fs.existsSync(path.join(ctx.dir, 'conclusion.json')), false, '失败时不应留 conclusion.json');
  assert.equal(fs.existsSync(path.join(ctx.dir, 'conclusion.md')), false, '失败时不应留 conclusion.md');
});

// ---------- 8. tally 改包 ----------
test('tally：改 packet.md 一个字节 → E_SHA_MISMATCH（所有票拒收）', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-sha', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');
  fs.appendFileSync(path.join(ctx.dir, 'packet.md'), '\n'); // 只差一个字节
  refuse(tally(ctx), 'E_SHA_MISMATCH', '改包一个字节');
});

// ---------- 9. tally 候选表被改 ----------
test('tally：候选表在开席后被改 → E_CANDIDATES', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-cand', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');
  writeCandidates(ctx);
  ok(openSeat(ctx, 2), 'seat round2（记录候选表哈希）');

  const changed = JSON.parse(JSON.stringify(CANDIDATES));
  changed.candidates[0].title = '开席后被改过的标题';
  writeCandidates(ctx, changed);
  refuse(tally(ctx), 'E_CANDIDATES', '候选表被改');
});

// ---------- 10. seat --clean ----------
test('seat --clean：只删本场次定义，同目录无关 .md 一个字节不动', (t) => {
  const ctx = writeScene(t, { id: 'council-acc-clean', seats: SEAT3, threshold: '2/3', rounds: 2 });
  ok(freeze(ctx), 'freeze');
  ok(openSeat(ctx, 1), 'seat round1');

  const unrelated = path.join(ctx.agents, 'unrelated.md');
  const keepBytes = Buffer.from('---\nname: unrelated\ndescription: keep me\ntools: [Write]\n---\n不要删我\n', 'utf8');
  fs.writeFileSync(unrelated, keepBytes);

  const before = fs.readdirSync(ctx.agents).filter((f) => f.endsWith('.md'));
  assert.equal(before.length, SEAT3.length + 1);

  const r = runCli(ctx, ['seat', ctx.dir, '--clean', '--agents-dir', ctx.agents, '--by', '签收员']);
  ok(r, 'seat --clean');
  assert.ok(r.stdout.includes(`删了 ${SEAT3.length} 个`), `stdout=${r.stdout}`);

  assert.deepEqual(fs.readdirSync(ctx.agents), ['unrelated.md'], '只应剩下无关文件');
  assert.ok(fs.readFileSync(unrelated).equals(keepBytes), '无关 .md 被改动了');
});

// Q21 冻结留痕与签名提示
import { freeze as freezeDirect } from './lib/roster.mjs';
import { HINTS } from './lib/hints.mjs';

function freezeFixture(t) {
  const ctx = writeScene(t, { id: 'council-freeze-log', seats: SEAT3 });
  const old = process.env.COUNCIL_DROP_ROOT;
  process.env.COUNCIL_DROP_ROOT = path.join(ctx.root, 'drop');
  t.after(() => {
    if (old === undefined) delete process.env.COUNCIL_DROP_ROOT;
    else process.env.COUNCIL_DROP_ROOT = old;
  });
  return ctx;
}

test('Q21 冻结直调可省略署名且记录 null', t => {
  const ctx = freezeFixture(t);
  freezeDirect(ctx.packetPath, { rosterFile: ctx.rosterPath });
  const record = readJson(path.join(ctx.dir, 'freeze.json'));
  assert.equal(record.by, null);
  assert.equal(record.unverified_identity, true);
  assert.equal(record.packet_sha256, sha256(ctx.packetBuf));
  assert.ok(Number.isFinite(Date.parse(record.at)));
});

test('Q21 冻结直调显式传入非法署名不能写盘', t => {
  const ctx = freezeFixture(t);
  for (const by of ['', '　', '实施乙', '张三', ['签收员'], 0]) {
    assert.throws(() => freezeDirect(ctx.packetPath, { rosterFile: ctx.rosterPath, by }), { code: 'E_SIGNOFF' });
    assert(!fs.existsSync(ctx.dir));
    assert.deepEqual(fs.readdirSync(path.join(ctx.root, 'drop')), []);
  }
  freezeDirect(ctx.packetPath, { rosterFile: ctx.rosterPath, by: ' 裁定员 ' });
  assert.equal(readJson(path.join(ctx.dir, 'freeze.json')).by, '裁定员');
});

test('Q21 冻结缺映射无记录，续跑保留实际签收人，重冻不覆盖', t => {
  const ctx = freezeFixture(t);
  const log = path.join(ctx.dir, 'freeze.json');
  const roster = { ...LOCAL_ROSTER };
  delete roster['moonshot/kimi-k3.1-pro'];
  fs.writeFileSync(ctx.rosterPath, JSON.stringify(roster));
  refuse(freeze(ctx), 'E_ROSTER_MISSING', '缺映射');
  assert(!fs.existsSync(log));
  fs.writeFileSync(ctx.rosterPath, JSON.stringify(LOCAL_ROSTER));
  ok(freeze(ctx), '续跑');
  const saved = fs.readFileSync(log);
  assert.equal(JSON.parse(saved).by, '签收员');
  refuse(runCli(ctx, ['freeze', ctx.packetPath, '--roster', ctx.rosterPath, '--by', '裁定员']), 'E_EXISTS', '重冻');
  assert.deepEqual(fs.readFileSync(log), saved);
});

test('Q21 冻结提示和手册分别说明签收人及自报边界', () => {
  const hint = HINTS.E_SIGNOFF.next;
  for (const word of ['署名', '签收员', '裁定员', '版本串', '待签']) assert.ok(hint.includes(word), word);
  assert.ok(fs.readFileSync(path.join(TOOL, 'ERRORS.md'), 'utf8').includes(hint));
  const manual = fs.readFileSync(path.join(TOOL, 'README.md'), 'utf8');
  assert.match(manual, /身份是自报字符串，防误操作、不防冒充/);
  assert.match(manual, /freeze packet\.md --by/);
  assert.match(manual, /freeze\.json/);
  assert.match(manual, /system:receipt/);
});
