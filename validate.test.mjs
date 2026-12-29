// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 校验器与工具函数单测。规格：总包 _shared/接口契约.md §2–§9、_shared/标准清单.md §4 A1–A6。
// 独立于实现写成：只调公开函数，不改实现。node validate.test.mjs 直接跑。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import {
  CouncilError, sha256File, validatePacket, checkRoutes, loadLocalRoster,
  extractJson, checkEvidence, voteValidity, validateBallot, validateRoster, backfillEvidenceSnapshot
} from './lib/validate.mjs';
import { parseFrontmatter } from './lib/frontmatter.mjs';
import { freeze } from './lib/roster.mjs';
import { tally } from './lib/tally.mjs';

// ---------- 小工具 ----------
const tmpDir = (t, prefix = 'council-vt-') => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const clone = (v) => JSON.parse(JSON.stringify(v));

// 期望抛 CouncilError 且错误码为 code；返回错误对象供检查 detail。
function expectCode(fn, code, label = '') {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof CouncilError, `${label}：期望 CouncilError，实际 ${e?.constructor?.name}：${e?.message}`);
    assert.equal(e.code, code, `${label}：期望 ${code}，实际 ${e.code}（${e.message}）`);
    return e;
  }
  assert.fail(`${label}：期望抛出 ${code}，实际没报错`);
}

// ---------- 夹具 ----------
const SEAT3 = [
  { seat: 'ds', model_key: 'deepseek/deepseek-v4-pro', provider_model: 'deepseek/deepseek-v4-pro', route: 'direct', standing: true },
  { seat: 'glm', model_key: 'zhipu/glm-5.3', provider_model: 'zhipu-open/GLM-5.3', route: 'direct', standing: true },
  { seat: 'kimi', model_key: 'moonshot/kimi-k3.1-pro', provider_model: 'direct/kimi-k3.1-pro', route: 'direct', standing: true },
];
const SEAT4 = [...SEAT3, { seat: 'gpt', model_key: 'openai/gpt-6.2-sol', provider_model: 'relay/gpt-6.2-sol', route: 'relay', standing: true }];

function packetFront(over = {}) {
  return {
    id: 'council-probe-0001',
    mode: 'evaluate',
    privacy: '官方',
    question: '这是一个测试议题',
    rounds: 2,
    threshold: '2/3',
    created: '2026-11-24T02:00+08:00',
    seats: clone(SEAT3),
    ...over,
  };
}

const BALLOT_SHA = 'a'.repeat(64);
function mkEvidence(ref = 'packet.md:1') { return [{ kind: 'file', ref }]; }
function mkVote(over = {}) {
  return { candidate_id: 'K01', recommend: true, reason: '理由', falsifier: '推翻条件', evidence: mkEvidence(), ...over };
}
function mkBallot(over = {}) {
  return {
    seat: 'ds', provider_model: 'deepseek/deepseek-v4-pro', round: 2, packet_sha256: BALLOT_SHA,
    votes: [mkVote()], preferred: 'K01', unresolved_fatal_objection: false, ...over,
  };
}
const BALLOT_CTX = {
  seat: 'ds', providerModel: 'deepseek/deepseek-v4-pro', round: 2,
  packetSha256: BALLOT_SHA, candidateIds: ['K01', 'K02'], standing: true,
};

// 在临时目录里手搭一场“冻结后”的会商：packet/roster/candidates/host + 各席 raw/votes。
// ballots[seat] = { votes: [...], fatal?: true }；failures[seat] = error_class。
function makeScene(t, {
  seats = SEAT4, threshold = '3/4', rounds = 2,
  candidates = [
    { candidate_id: 'K01', title: '候选一', summary: '主张一' },
    { candidate_id: 'K02', title: '候选二', summary: '主张二' },
  ],
  ballots = {}, failures = {}, rulings = null,
} = {}) {
  const root = tmpDir(t, 'council-scene-');
  const dir = path.join(root, 'council-scene-0001');
  const fmSeats = seats.map((s) => `  - seat: ${s.seat}\n    model_key: ${s.model_key}\n    provider_model: ${s.provider_model}\n    route: ${s.route}\n    standing: ${s.standing}`);
  const packet = `---\nid: council-scene-0001\nmode: evaluate\nprivacy: 官方\nquestion: 测试议题\nrounds: ${rounds}\nthreshold: "${threshold}"\ncreated: 2026-11-24T02:00+08:00\nseats:\n${fmSeats.join('\n')}\n---\n# 测试议题\n正文第一行\n正文第二行\n`;
  write(path.join(dir, 'packet.md'), packet);
  const packetSha256 = sha(packet);
  write(path.join(dir, 'roster.json'), `${JSON.stringify({
    packet_sha256: packetSha256,
    resolved_at: '2026-11-24T02:00+08:00',
    seats: Object.fromEntries(seats.map((s) => [s.seat, { model_key: s.model_key, provider_model: s.provider_model, route: s.route, standing: s.standing }])),
    missing: [],
  }, null, 2)}\n`);
  const candidatesText = `${JSON.stringify({ candidates }, null, 2)}\n`;
  write(path.join(dir, 'candidates.json'), candidatesText);
  write(path.join(dir, 'host.json'), `${JSON.stringify({
    drop: 'council-drop-000000000000', outputs: {}, agents_dir: '.zcode/agents', thought: {},
    candidates_sha256: { [`r${rounds}`]: sha(candidatesText) },
  }, null, 2)}\n`);
  for (const [seat, spec] of Object.entries(ballots)) {
    const seatDef = seats.find((s) => s.seat === seat);
    assert.ok(seatDef, `夹具里没有席 ${seat}`);
    const ballot = {
      seat, provider_model: seatDef.provider_model, round: rounds, packet_sha256: packetSha256,
      votes: spec.votes, preferred: spec.preferred ?? 'NONE',
      unresolved_fatal_objection: Boolean(spec.fatal),
    };
    write(path.join(dir, 'raw', `${seat}.r${rounds}.txt`), JSON.stringify(ballot));
    write(path.join(dir, 'votes', `${seat}.json`), `${JSON.stringify(ballot, null, 2)}\n`);
  }
  for (const [seat, errorClass] of Object.entries(failures)) {
    write(path.join(dir, 'raw', `${seat}.error.txt`), `${JSON.stringify({ at: '2026-11-24T02:00+08:00', round: rounds, stage: 'vote', error_class: errorClass, detail: '' })}\n`);
  }
  if (rulings) write(path.join(dir, 'rulings.json'), JSON.stringify(rulings));
  backfillEvidenceSnapshot(dir);   // 手写夹具没有 seat：补一份快照（标 backfilled），与真实场次行为等价
  return { dir, packetSha256 };
}

const row = (detail, id) => detail.candidates.find((c) => c.candidate_id === id);

// ================= 规格要求的五个负例 =================

test('负例1 缺 evidence：voteValidity 判无效，且不抛错（作废 ≠ 拒收）', (t) => {
  const dir = tmpDir(t);
  write(path.join(dir, 'packet.md'), '第一行\n第二行\n第三行\n');
  const ballot = mkBallot();

  // 完全没有 evidence 字段
  const noField = { candidate_id: 'K01', recommend: true, reason: '理由', falsifier: '推翻条件' };
  const r1 = voteValidity(noField, ballot, dir);
  assert.equal(r1.valid, false);
  assert.ok(r1.problems.includes('缺 evidence'), `problems=${JSON.stringify(r1.problems)}`);

  // evidence 是空数组
  const r2 = voteValidity({ ...noField, evidence: [] }, ballot, dir);
  assert.equal(r2.valid, false);
  assert.ok(r2.problems.includes('缺 evidence'));

  // 有 evidence 字段但解析不到（文件不存在）
  const r3 = voteValidity({ ...noField, evidence: mkEvidence('missing.md:1') }, ballot, dir);
  assert.equal(r3.valid, false);
  // 消息现在会带上第一条原因（如「文件不存在」），所以按前缀判，不按全等
  assert.ok(r3.problems.some((p) => p.startsWith('证据没有一条解析得到')), `problems=${JSON.stringify(r3.problems)}`);
});

test('负例2 candidate 不存在：选票写 K99 → E_UNKNOWN_CANDIDATE', () => {
  const b = mkBallot({ votes: [mkVote({ candidate_id: 'K99' })], preferred: 'NONE' });
  const e = expectCode(() => validateBallot(b, BALLOT_CTX), 'E_UNKNOWN_CANDIDATE', 'K99');
  assert.deepEqual(e.detail, { candidate_id: 'K99' });
});

test('负例3 乱加字段：packet / 选票 / 票条目 / evidence 条目分别拒收', () => {
  // packet 顶层
  const p1 = packetFront();
  p1.bogus = 1;
  expectCode(() => validatePacket(p1), 'E_PACKET_FIELD', 'packet 顶层加字段');
  // packet 席位条目
  const p2 = packetFront();
  p2.seats[0].bogus = 1;
  expectCode(() => validatePacket(p2), 'E_PACKET_FIELD', 'packet 席位加字段');

  // 选票顶层
  const b1 = mkBallot();
  b1.bogus = 1;
  expectCode(() => validateBallot(b1, BALLOT_CTX), 'E_BALLOT_FIELD', '选票顶层加字段');
  // 票条目
  const b2 = mkBallot();
  b2.votes[0].bogus = 1;
  expectCode(() => validateBallot(b2, BALLOT_CTX), 'E_BALLOT_FIELD', '票条目加字段');
  // evidence 条目
  const b3 = mkBallot();
  b3.votes[0].evidence[0].bogus = 1;
  expectCode(() => validateBallot(b3, BALLOT_CTX), 'E_BALLOT_FIELD', 'evidence 条目加字段');
});

test('负例4 packet_sha256 对不上：选票写错 sha → E_SHA_MISMATCH', () => {
  const b = mkBallot({ packet_sha256: 'b'.repeat(64) });
  const e = expectCode(() => validateBallot(b, BALLOT_CTX), 'E_SHA_MISMATCH', 'sha 不符');
  assert.equal(e.detail.expected, BALLOT_SHA);
});

test('负例5a 票数与 raw 不符（只在 votes 里加一票）→ E_VOTE_RAW_MISMATCH', (t) => {
  const { dir } = makeScene(t, {
    ballots: {
      ds: { votes: [mkVote({ candidate_id: 'K01' })] },
      glm: { votes: [mkVote({ candidate_id: 'K01' })] },
      kimi: { votes: [mkVote({ candidate_id: 'K01' })] },
      gpt: { votes: [mkVote({ candidate_id: 'K01' })] },
    },
  });
  const voteFile = path.join(dir, 'votes', 'ds.json');
  const obj = JSON.parse(fs.readFileSync(voteFile, 'utf8'));
  obj.votes.push({ candidate_id: 'K02', recommend: false, reason: '理由', falsifier: '推翻条件', evidence: mkEvidence() });
  fs.writeFileSync(voteFile, `${JSON.stringify(obj, null, 2)}\n`);
  expectCode(() => tally(dir), 'E_VOTE_RAW_MISMATCH', 'votes 多一票');
});

test('负例5b 票数与 raw 不符（只在 raw 里改一个立场）→ E_VOTE_RAW_MISMATCH', (t) => {
  const { dir, packetSha256 } = makeScene(t, {
    ballots: {
      ds: { votes: [mkVote({ candidate_id: 'K01', recommend: true })] },
      glm: { votes: [mkVote({ candidate_id: 'K01', recommend: true })] },
      kimi: { votes: [mkVote({ candidate_id: 'K01', recommend: true })] },
      gpt: { votes: [mkVote({ candidate_id: 'K01', recommend: true })] },
    },
  });
  // 只动 raw：把 ds 的赞成改成反对，votes/ 原样不动
  const rawFile = path.join(dir, 'raw', 'ds.r2.txt');
  const raw = JSON.parse(fs.readFileSync(rawFile, 'utf8'));
  raw.votes[0].recommend = false;
  raw.packet_sha256 = packetSha256;
  fs.writeFileSync(rawFile, JSON.stringify(raw));
  expectCode(() => tally(dir), 'E_VOTE_RAW_MISMATCH', 'raw 改立场');
});

// ================= frontmatter 子集 =================

test('frontmatter：合法样例能解析', () => {
  const text = `---
id: council-aaaa
mode: evaluate
privacy: 官方
question: 合法样例
rounds: 2
threshold: "2/3"
created: 2026-11-24T02:00+08:00
seats:
  - seat: ds
    model_key: deepseek/deepseek-v4-pro
    provider_model: deepseek/deepseek-v4-pro
    route: direct
    standing: true
  - seat: glm
    model_key: zhipu/glm-5.3
    provider_model: zhipu-open/GLM-5.3
    route: direct
    standing: true
---
正文
`;
  const { front, body } = parseFrontmatter(text);
  assert.equal(front.id, 'council-aaaa');
  assert.equal(front.privacy, '官方');
  assert.equal(front.rounds, 2);
  assert.equal(front.threshold, '2/3');
  assert.equal(front.seats.length, 2);
  assert.deepEqual(front.seats[0], {
    seat: 'ds', model_key: 'deepseek/deepseek-v4-pro',
    provider_model: 'deepseek/deepseek-v4-pro', route: 'direct', standing: true,
  });
  assert.equal(body, '正文\n');
});

test('frontmatter：Tab 缩进 / 缺结束线 / 重复键 / 多行字符串 / 三层嵌套 → E_FRONTMATTER', () => {
  const cases = {
    'Tab 缩进': '---\nseats:\n\t- seat: ds\n---\n正文\n',
    '缺结束线': '---\nid: council-aaaa\nquestion: x\n',
    '重复键': '---\nid: council-aaaa\nid: council-bbbb\n---\n正文\n',
    '多行字符串 |': '---\nquestion: |\n  第一行\n  第二行\n---\n正文\n',
    '多行字符串 >': '---\nquestion: >\n  第一行\n  第二行\n---\n正文\n',
    '三层嵌套': '---\nauthor:\n  contact:\n    mail: x@y.z\n---\n正文\n',
  };
  for (const [label, text] of Object.entries(cases)) {
    expectCode(() => parseFrontmatter(text), 'E_FRONTMATTER', label);
  }
});

// ================= packet 字段 =================

test('packet：分母≠常驻席数 → E_PACKET_VALUE', () => {
  expectCode(() => validatePacket(packetFront({ threshold: '2/2' })), 'E_PACKET_VALUE', '分母 2 常驻 3');
  expectCode(() => validatePacket(packetFront({ threshold: '3/4' })), 'E_PACKET_VALUE', '分母 4 常驻 3');
});

test('packet：threshold 不是 n/d → E_PACKET_VALUE', () => {
  expectCode(() => validatePacket(packetFront({ threshold: 'two-thirds' })), 'E_PACKET_VALUE', '非 n/d');
  expectCode(() => validatePacket(packetFront({ threshold: '2-3' })), 'E_PACKET_VALUE', '用横线');
});

test('packet：rounds 越界 → E_PACKET_VALUE', () => {
  expectCode(() => validatePacket(packetFront({ rounds: 0 })), 'E_PACKET_VALUE', 'rounds 0');
  expectCode(() => validatePacket(packetFront({ rounds: 4 })), 'E_PACKET_VALUE', 'rounds 4');
});

test('packet：privacy 缺 → E_PACKET_FIELD', () => {
  const f = packetFront();
  delete f.privacy;
  expectCode(() => validatePacket(f), 'E_PACKET_FIELD', '缺 privacy');
});

test('packet：route 不在枚举里 → E_PACKET_VALUE', () => {
  const f = packetFront();
  f.seats[0].route = 'proxy';
  expectCode(() => validatePacket(f), 'E_PACKET_VALUE', 'route proxy');
});

test('packet：Windows 保留设备名当席位名（con）→ E_PACKET_VALUE', () => {
  const f = packetFront();
  f.seats[0].seat = 'con';
  expectCode(() => validatePacket(f), 'E_PACKET_VALUE', 'seat con');
});

// ================= 隐私 × 线路 =================

test('线路：本机 + relay → E_ROUTE_PRIVACY', () => {
  const f = packetFront({ privacy: '本机' });
  f.seats = f.seats.map((s) => ({ ...s, route: 'relay' }));
  const packet = validatePacket(f);
  expectCode(() => checkRoutes(packet), 'E_ROUTE_PRIVACY', '本机+relay');
});

// v1.6 改了规则：中转档允许 direct（直连比中转更严），不再要求全场同 route。
test('线路：中转 + direct → 放行（v1.6）', () => {
  const f = packetFront({ privacy: '中转' });
  f.seats = f.seats.map((s) => ({ ...s, route: 'direct' }));
  const packet = validatePacket(f);
  checkRoutes(packet);   // 不抛错即通过
});

test('线路：direct 与 relay 同场 → 放行（v1.6 逐席校验）', () => {
  const f = packetFront({ privacy: '官方' });
  f.seats[0].route = 'relay';
  const packet = validatePacket(f);
  checkRoutes(packet);   // 不抛错即通过
});

test('线路：本机档里混进一席 relay → 整场拒收（v1.6 保留）', () => {
  const f = packetFront({ privacy: '本机' });
  f.seats = f.seats.map((s) => ({ ...s, route: 'local' }));
  f.seats[1].route = 'relay';
  const packet = validatePacket(f);
  expectCode(() => checkRoutes(packet), 'E_ROUTE_PRIVACY', '本机+relay（混场）');
});

// ================= 证据 =================

test('证据：packet.md:行号 可解析；越界/不存在/绝对路径/跳出包目录都不可解析', (t) => {
  const root = tmpDir(t);
  const dir = path.join(root, 'packetdir');
  write(path.join(dir, 'packet.md'), '第一行\n第二行\n第三行\n');
  write(path.join(dir, 'sub', 'extra.md'), 'a\n');
  write(path.join(root, 'outside.md'), 'outside\n');

  assert.equal(checkEvidence({ kind: 'file', ref: 'packet.md:2' }, dir).ok, true);
  assert.equal(checkEvidence({ kind: 'file', ref: 'packet.md' }, dir).ok, true, '不写行号也应可解析');
  assert.equal(checkEvidence({ kind: 'file', ref: 'sub/extra.md:1' }, dir).ok, true);

  const bad = {
    '行号越界': { kind: 'file', ref: 'packet.md:999' },
    '行号为 0': { kind: 'file', ref: 'packet.md:0' },
    '文件不存在': { kind: 'file', ref: 'nope.md:1' },
    '绝对路径': { kind: 'file', ref: `${path.join(dir, 'packet.md')}:1` },
    '跳出议题包目录': { kind: 'file', ref: '../outside.md:1' },
  };
  for (const [label, item] of Object.entries(bad)) {
    const r = checkEvidence(item, dir);
    assert.equal(r.ok, false, `${label} 应不可解析，实际 ${JSON.stringify(r)}`);
    assert.ok(r.problem, `${label} 要给 problem`);
  }
});

test('证据：kind: url 只校验格式', (t) => {
  const dir = tmpDir(t);
  assert.equal(checkEvidence({ kind: 'url', ref: 'https://example.com/a' }, dir).ok, true);
  assert.equal(checkEvidence({ kind: 'url', ref: 'http://x' }, dir).ok, true);
  assert.equal(checkEvidence({ kind: 'url', ref: 'ftp://example.com/a' }, dir).ok, false);
  assert.equal(checkEvidence({ kind: 'url', ref: 'example.com/a' }, dir).ok, false);
});

// ================= extractJson =================

test('extractJson：代码围栏里能取 / 前后有废话能取 / } 在字符串里不误判', () => {
  assert.deepEqual(extractJson('说明\n```json\n{"a":1}\n```\n尾巴'), { a: 1 });
  assert.deepEqual(extractJson('先说一句 {"a":{"b":2}} 再说一句'), { a: { b: 2 } });
  assert.deepEqual(extractJson('{"a":"} 不是结尾","b":1}'), { a: '} 不是结尾', b: 1 });
  assert.deepEqual(extractJson('{"a":"\\"}"}'), { a: '"}', });
});

test('extractJson：没闭合 / 没有对象 / 坏 JSON → E_PARSE', () => {
  expectCode(() => extractJson('{"a":1'), 'E_PARSE', '没闭合');
  expectCode(() => extractJson('这里没有 JSON'), 'E_PARSE', '没有对象');
  expectCode(() => extractJson('{"a":1,}'), 'E_PARSE', '尾逗号');
});

// ================= 本机映射 =================

test('本机映射：只有 direct 线、包里声明 relay → 冻结时缺映射（E_ROSTER_MISSING）', (t) => {
  const root = tmpDir(t);
  const packetPath = path.join(root, 'packet.md');
  write(packetPath, `---
id: council-relay-only
mode: solve
privacy: 官方
question: 缺映射探测
rounds: 1
threshold: "1/1"
created: 2026-11-24T02:00+08:00
seats:
  - seat: ds
    model_key: deepseek/deepseek-v4-pro
    provider_model: relay/deepseek-v4-pro
    route: relay
    standing: true
---
正文
`);
  const rosterFile = path.join(root, 'roster.local.json');
  write(rosterFile, `${JSON.stringify({ 'deepseek/deepseek-v4-pro': { direct: 'deepseek/deepseek-v4-pro' } }, null, 2)}\n`);
  const e = expectCode(() => freeze(packetPath, { rosterFile }), 'E_ROSTER_MISSING', '只有 direct 线');
  assert.deepEqual(e.detail.missing, ['ds']);
  assert.deepEqual(e.detail.model_keys, ['deepseek/deepseek-v4-pro']);
});

test('本机映射 / roster.json：provider_model 形状不合法 → E_ROSTER_FIELD', (t) => {
  const root = tmpDir(t);
  // roster.json 里 provider_model 不是非空字符串
  const roster = {
    packet_sha256: BALLOT_SHA, resolved_at: 'x',
    seats: { ds: { model_key: 'deepseek/deepseek-v4-pro', provider_model: 42, route: 'direct', standing: true } },
    missing: [],
  };
  expectCode(() => validateRoster(roster), 'E_ROSTER_FIELD', 'roster.json provider_model=42');

  // 本机映射里本地 id 不是非空字符串
  const file = path.join(root, 'roster.local.json');
  write(file, `${JSON.stringify({ 'deepseek/deepseek-v4-pro': { direct: 42 } }, null, 2)}\n`);
  expectCode(() => loadLocalRoster(file), 'E_ROSTER_FIELD', '本机映射 direct=42');
});

// ================= 计票规则 =================

const votesYes = (cid = 'K01') => [mkVote({ candidate_id: cid, recommend: true })];
const votesNo = (cid = 'K01') => [mkVote({ candidate_id: cid, recommend: false })];

test('计票：赞成达门槛 → passed', (t) => {
  const { dir } = makeScene(t, {
    ballots: {
      ds: { votes: votesYes() }, glm: { votes: votesYes() },
      kimi: { votes: votesYes() }, gpt: { votes: votesYes() },
    },
  });
  const { conclusion, detail } = tally(dir);
  assert.equal(conclusion.status, 'ok');
  assert.deepEqual(conclusion.passed, ['K01']);
  assert.equal(row(detail, 'K01').outcome, 'passed');
  assert.equal(row(detail, 'K01').yes, 4);
});

test('计票：多数反对 → failed（原因「多数反对」）', (t) => {
  const { dir } = makeScene(t, {
    ballots: {
      ds: { votes: votesNo() }, glm: { votes: votesNo() },
      kimi: { votes: votesNo() }, gpt: { votes: [mkVote({ candidate_id: 'K02', recommend: true })] },
    },
  });
  const { conclusion, detail } = tally(dir);
  assert.ok(conclusion.failed.includes('K01'));
  assert.equal(row(detail, 'K01').outcome, 'failed');
  assert.equal(row(detail, 'K01').reason, '多数反对');
});

test('计票：平票 → unresolved（平票，交裁定员）', (t) => {
  const { dir } = makeScene(t, {
    ballots: {
      ds: { votes: votesYes() }, glm: { votes: votesYes() },
      kimi: { votes: votesNo() }, gpt: { votes: votesNo() },
    },
  });
  const { conclusion, detail } = tally(dir);
  assert.ok(conclusion.unresolved.includes('K01'));
  assert.equal(row(detail, 'K01').outcome, 'unresolved');
  assert.equal(row(detail, 'K01').reason, '平票，交裁定员');
});

test('计票：只有作废票 → unresolved（只有作废票，判不了）', (t) => {
  const voidYes = [{ candidate_id: 'K01', recommend: true, reason: '理由', falsifier: '推翻条件', evidence: [] }];
  const { dir } = makeScene(t, {
    ballots: {
      ds: { votes: voidYes }, glm: { votes: voidYes }, kimi: { votes: voidYes }, gpt: { votes: voidYes },
    },
  });
  const { conclusion, detail } = tally(dir);
  assert.ok(conclusion.unresolved.includes('K01'));
  assert.equal(row(detail, 'K01').outcome, 'unresolved');
  assert.equal(row(detail, 'K01').reason, '只有作废票，判不了');
  assert.equal(row(detail, 'K01').void, 4);
  assert.deepEqual(conclusion.votes, [], '作废票不进退 votes');
});

test('计票：全弃权 → abstained', (t) => {
  const onlyK02 = [mkVote({ candidate_id: 'K02', recommend: true })];
  const { dir } = makeScene(t, {
    ballots: {
      ds: { votes: onlyK02 }, glm: { votes: onlyK02 }, kimi: { votes: onlyK02 }, gpt: { votes: onlyK02 },
    },
  });
  const { conclusion, detail } = tally(dir);
  assert.ok(conclusion.abstained.includes('K01'));
  assert.equal(row(detail, 'K01').outcome, 'abstained');
  assert.equal(row(detail, 'K01').abstain, 4);
});

test('计票：一席缺席不缩分母（缺席记 absent，门槛分子不变）', (t) => {
  const { dir } = makeScene(t, {
    ballots: {
      ds: { votes: votesYes() }, glm: { votes: votesYes() }, kimi: { votes: votesYes() },
    },
    failures: { gpt: '429' },
  });
  const { conclusion, detail } = tally(dir);
  assert.deepEqual(conclusion.passed, ['K01']);
  const r = row(detail, 'K01');
  assert.equal(r.yes, 3);
  assert.equal(r.absent, 1);
  assert.equal(r.cells.gpt.mark, 'absent');
  assert.deepEqual(detail.quorum, { required: 3, present: 3, absent: ['gpt'] });
  assert.equal(detail.threshold.den, 4);
});

test('计票：常驻在场 < 门槛分子 → status: incomplete 且不出 passed', (t) => {
  const { dir } = makeScene(t, {
    ballots: { ds: { votes: votesYes() }, glm: { votes: votesYes() } },
    failures: { kimi: 'timeout', gpt: '429' },
  });
  const { conclusion, detail } = tally(dir);
  assert.equal(conclusion.status, 'incomplete');
  assert.deepEqual(conclusion.passed, []);
  for (const c of detail.candidates) {
    assert.equal(c.outcome, 'unresolved');
    assert.equal(c.reason, '常驻在场不足');
  }
  assert.deepEqual(conclusion.unresolved.sort(), ['K01', 'K02']);
});

test('计票：有致命异议的赞成票作废（改门槛到 4/4，作废后不够门槛）', (t) => {
  const { dir } = makeScene(t, {
    threshold: '4/4',
    ballots: {
      ds: { votes: votesYes() }, glm: { votes: votesYes() }, kimi: { votes: votesYes() },
      gpt: { votes: votesYes(), fatal: true },
    },
  });
  const { conclusion, detail } = tally(dir);
  const r = row(detail, 'K01');
  assert.equal(r.yes, 3, '致命异议席的赞成票不能算赞成');
  assert.equal(r.void, 1);
  assert.equal(r.outcome, 'failed');
  assert.equal(r.reason, '未达门槛');
  assert.equal(conclusion.votes.length, 3, '作废票不进退 votes');
  assert.ok(detail.void_votes.some((v) => v.seat === 'gpt' && v.candidate_id === 'K01'));
});

test('计票：rulings.json 的 decided_by 不是「裁定员」→ E_RULING', (t) => {
  const { dir } = makeScene(t, {
    ballots: {
      ds: { votes: votesYes() }, glm: { votes: votesYes() },
      kimi: { votes: votesYes() }, gpt: { votes: votesYes() },
    },
    rulings: [{ decision: '就这么定', decided_by: '主席', reason: '我同意' }],
  });
  expectCode(() => tally(dir), 'E_RULING', 'decided_by 不是裁定员');
});

// 1.20.2（发布前自检发现）：roster 模板里的下划线键当注释，不该被当成非法 model_key
test('roster：下划线开头的键当注释跳过（示例模板可直接 freeze）', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-roster-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, 'roster.json');
  fs.writeFileSync(f, JSON.stringify({
    _readme: '说明文字',
    _shape: '{ "厂商/模型": { direct: "id" } }',
    'vendor-a/model-x': { direct: 'vendor-a/model-x' },
  }));
  const r = loadLocalRoster(f);
  assert.deepEqual(Object.keys(r), ['vendor-a/model-x'], '注释键不该进解析结果');
  assert.equal(r['vendor-a/model-x'].direct, 'vendor-a/model-x');
});
