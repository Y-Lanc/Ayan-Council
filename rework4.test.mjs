// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// U18 证据快照的「防篡改」回归（R4 复核提出的四条）：快照缺文件 / 被改 / 路径写法 / 收票后补拍。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');
const run = (args, env = {}) => {
  try { return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) }; }
  catch (e) { return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' }; }
};
const rand = () => Math.random().toString(16).slice(2, 10);
const mkdir = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'council-r4-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const outsideHome = (tag) => (process.platform === 'win32' ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-r4-${tag}`) : path.join('/tmp', `council-r4-${tag}`));

function scene(t) {
  const dir = mkdir(t);
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => fs.rmSync(drop, { recursive: true, force: true }));
  const seats = [['ds', 'deepseek/deepseek-v4-pro', 'direct'], ['glm', 'zhipu/glm-5.3', 'direct'], ['gpt', 'openai/gpt-6.2-sol', 'relay'], ['claude', 'anthropic/claude-opus-5-5', 'relay']];
  fs.writeFileSync(path.join(dir, 'packet.md'), `---
id: council-r4-${rand()}
mode: evaluate
privacy: 官方
question: R4 回归
rounds: 2
threshold: "3/4"
created: 2026-11-25T21:00+08:00
seats:
${seats.map(([s, k, r]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: x/${s}\n    route: ${r}\n    standing: true`).join('\n')}
---
# R4
第一行。
第二行。
`);
  const roster = {
    'deepseek/deepseek-v4-pro': { direct: 'deepseek/deepseek-v4-pro' },
    'zhipu/glm-5.3': { direct: 'zhipu-open/glm-5.3-flashx' },
    'openai/gpt-6.2-sol': { relay: 'relay/gpt-6.2-sol' },
    'anthropic/claude-opus-5-5': { relay: 'relay/claude-opus-5-5' },
  };
  fs.writeFileSync(path.join(dir, 'roster.local.json'), JSON.stringify(roster, null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };
  assert.equal(run(['freeze', path.join(dir, 'packet.md'), '--roster', path.join(dir, 'roster.local.json'), '--by', '签收员'], env).code, 0);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-')));
  return { dir, drop, env, cdir, agents: path.join(dir, 'agents') };
}

// 跑完两轮（票引用 notes.md:5）
function toTally(ctx, ref = 'notes.md:5') {
  fs.writeFileSync(path.join(ctx.cdir, 'notes.md'), '一\n二\n三\n四\n五\n');
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const dropDir = path.join(ctx.drop, 'r1');
  const dd = path.join(ctx.drop, host.drop);
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    fs.writeFileSync(path.join(dd, host.outputs.r1[s]), `# ${s}\n`);
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(dd, host.outputs.r1[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  }
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const r = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    fs.writeFileSync(path.join(dd, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: r.seats[s].provider_model, round: 2, packet_sha256: r.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(dd, host.outputs.r2[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  }
  return { dd, host, roster: r };
}

test('F1（R4-1）：快照文件被删（索引还在）→ 拒收 E_EVIDENCE_SNAPSHOT，不静默回退', (t) => {
  const ctx = scene(t);
  toTally(ctx);
  const r1 = new Date().getTime();
  fs.unlinkSync(path.join(ctx.cdir, 'evidence-snapshot', 'r1', 'notes.md'));
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 2);
  assert.match(tl.err, /E_EVIDENCE_SNAPSHOT/);
  assert.match(tl.err, /缺文件|不见了/);
});

test('F2（R4-1）：快照内容被改 → 拒收（sha 不符），不照样用', (t) => {
  const ctx = scene(t);
  toTally(ctx);
  fs.writeFileSync(path.join(ctx.cdir, 'evidence-snapshot', 'r1', 'notes.md'), '一\n二\n三\n四\n五\n六\n');
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 2);
  assert.match(tl.err, /E_EVIDENCE_SNAPSHOT/);
  assert.match(tl.err, /被改过|不符/);
});

test('F3（R4-4）：引用写 ./notes.md:5 与 notes.md:5 判定一致（路径先规范化）', (t) => {
  const ctx = scene(t);
  toTally(ctx, './notes.md:5');
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const detail = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  // notes.md 有 5 行：带 ./ 的引用应当正常命中并计入（不是被当「不存在」丢掉）
  assert.equal(detail.void_votes.length, 0, '带 ./ 的路径归一后应能找到文件、票不应作废');
  assert.ok(detail.candidates[0].yes >= 3, '四席都引用了第 5 行，应有票计入');
});

test('F4（R4-3）：删掉快照后重开同一轮（已收票）→ 快照标 late，引用被拒（不整场崩）', (t) => {
  const ctx = scene(t);
  toTally(ctx);
  fs.rmSync(path.join(ctx.cdir, 'evidence-snapshot'), { recursive: true, force: true });
  // 把 r1、r2 都重开：缺快照的轮次补齐，才能走到 late 判定
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const detail = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  assert.deepEqual(detail.evidence_snapshot.late, ['r1', 'r2'], '收票后补拍的轮次要标 late');
  const problems = detail.void_votes.flatMap((v) => v.problems).join('；');
  assert.match(problems, /收票之后/, '引用 late 快照的证据应作废，且原因写明');
  assert.deepEqual(detail.candidates[0].yes, 0, '四票全作废，不该有赞成');
});

test('F5（R4F-1）：回应轮快照不参与投票证据判定（不能夹带事后新增的文件）', async (t) => {
  const ctx = scene(t);
  // 票引用 notes2.md:3 —— 投票时这个文件还不存在
  toTally(ctx, 'notes2.md:3');
  // 投票之后才创建，并让回应轮快照把它拍进去
  fs.writeFileSync(path.join(ctx.cdir, 'notes2.md'), '甲\n乙\n丙\n');
  const { snapshotEvidence } = await import('./lib/validate.mjs');
  snapshotEvidence(ctx.cdir, 'r2-resp');
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const detail = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  const problems = detail.void_votes.flatMap((v) => v.problems).join('；');
  assert.match(problems, /投票时它不存在/, '回应轮快照里的新文件不能给投票证据兜底');
  assert.deepEqual(detail.candidates[0].yes, 0);
});


// ---------- U20 / U22 / U23 ----------

// U20：至少一条 file 证据要带行号（裁定员 2026-11-25 拍板，规格下一版 §4.2 的加严先落地）
test('G1（U20）：只有不带行号的 file 证据 → 票作废；带行号才有效', (t) => {
  const ctx = scene(t);
  toTally(ctx, 'notes.md');           // 只给文件名，没有行号
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const d = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  const problems = d.void_votes.flatMap((v) => v.problems).join('；');
  assert.match(problems, /带行号/);
  assert.deepEqual(d.candidates[0].yes, 0);
});

// U22：符号链接证据——指向会场内可用；指向场外不收（票作废并说明）
test('G2（U22）：符号链接指向场内 → 可用；指向场外 → 拒收并说明', (t) => {
  const ctx = scene(t);
  let ok = true;
  try {
    fs.symlinkSync(path.join(ctx.cdir, 'notes.md'), path.join(ctx.cdir, 'link.md'));
    const outside = path.join(ctx.dir, 'outside.md');
    fs.writeFileSync(outside, '场外\n文件\n第三行\n');
    fs.symlinkSync(outside, path.join(ctx.cdir, 'outside.md'));
  } catch {
    ok = false;
  }
  if (!ok) { t.skip('这台机器不让普通用户建符号链接（需要开发者模式/管理员）'); return; }
  toTally(ctx, 'link.md:2');
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const d = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  assert.ok(d.candidates[0].yes >= 3, '指向场内的链接应当能作为证据');
  // 场外链接：换一个场景，票引用 outside.md:2
  const ctx2 = scene(t);
  fs.writeFileSync(path.join(ctx2.dir, 'outside.md'), '场外\n文件\n第三行\n');
  try { fs.symlinkSync(path.join(ctx2.dir, 'outside.md'), path.join(ctx2.cdir, 'outside.md')); } catch { t.skip('建链接失败'); return; }
  toTally(ctx2, 'outside.md:2');
  const tl2 = run(['tally', '--dir', ctx2.cdir], ctx2.env);
  assert.equal(tl2.code, 0, tl2.err || tl2.out);
  const d2 = JSON.parse(fs.readFileSync(path.join(ctx2.cdir, 'tally.json'), 'utf8'));
  const p2 = d2.void_votes.flatMap((v) => v.problems).join('；');
  assert.match(p2, /会场目录之外/, '场外链接应当被拒收并说明原因');
  const idx2 = JSON.parse(fs.readFileSync(path.join(ctx2.cdir, 'evidence-snapshot', 'index.json'), 'utf8'));
  assert.ok(!Object.hasOwn(idx2.rounds[0].files ?? {}, 'outside.md'), '场外链接不许进快照（泄露面）');
  assert.equal(d2.candidates[0].yes, 0, '场外链接的票要作废');
});

// U23：大文件不拷副本、只记哈希；没改就照常判定，改了就拒
test('G3（U23）：超过上限的文件按哈希复核——未改可用、改过作废', (t) => {
  const ctx = scene(t);
  const big = '# 大文件\n' + 'x'.repeat(200) + '\n';
  fs.writeFileSync(path.join(ctx.cdir, 'notes.md'), big);
  const env = { ...ctx.env, COUNCIL_SNAPSHOT_MAX_BYTES: '64' };
  // 用低上限重拍：先把已有的快照清掉（scene 里 seat 前还没有；toTally 会再开席）
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const dd = path.join(ctx.drop, host.drop);
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    fs.writeFileSync(path.join(dd, host.outputs.r1[s]), `# ${s}\n`);
    run(['collect', '--seat', s, '--round', '1', '--from', path.join(dd, host.outputs.r1[s]), '--dir', ctx.cdir], env);
  }
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const r = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    fs.writeFileSync(path.join(dd, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: r.seats[s].provider_model, round: 2, packet_sha256: r.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'notes.md:2' }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    run(['collect', '--seat', s, '--round', '2', '--from', path.join(dd, host.outputs.r2[s]), '--dir', ctx.cdir], env);
  }
  const idx = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'evidence-snapshot', 'index.json'), 'utf8'));
  assert.ok(idx.rounds[0].hashOnly && idx.rounds[0].hashOnly['notes.md'], '超上限的文件应记进 hashOnly');
  const tl1 = run(['tally', '--dir', ctx.cdir], env);
  assert.equal(tl1.code, 0, tl1.err || tl1.out);
  const d1 = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  assert.ok(d1.candidates[0].yes >= 3, '文件没改，引用应当有效');
  // 改一个字节 → 无法按原样复核
  fs.writeFileSync(path.join(ctx.cdir, 'notes.md'), big + 'y\n');
  const tl2 = run(['tally', '--dir', ctx.cdir], env);
  assert.equal(tl2.code, 0, tl2.err || tl2.out);
  const d2 = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  const p2 = d2.void_votes.flatMap((v) => v.problems).join('；');
  assert.match(p2, /被改过|无法按投票时的样子复核/);
  assert.deepEqual(d2.candidates[0].yes, 0);
  // 改回原字节：哈希一致 = 「和投票时一样」→ 票重新有效（规格 4.2 的边界）
  fs.writeFileSync(path.join(ctx.cdir, 'notes.md'), big);
  const tl3 = run(['tally', '--dir', ctx.cdir], env);
  assert.equal(tl3.code, 0, tl3.err || tl3.out);
  const d3 = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  assert.equal(d3.candidates[0].yes, d1.candidates[0].yes, '改回原字节后哈希一致，结果必须与第一次逐票一致');
  assert.equal(d3.void_votes.flatMap((v) => v.problems).join('；'), '', '改回后不应再有证据类问题');
});

// ---------- U22 补强：链接指向目录（junction 不需要管理员权限） ----------
function tryJunction(target, link) {
  try { fs.symlinkSync(target, link, 'junction'); return true; } catch { return false; }
}

test('G4（U22）：链接指向场内目录 → 递归收内容，可作为证据', (t) => {
  const ctx = scene(t);
  const sub = path.join(ctx.cdir, 'docs');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'a.md'), '目录里的第一行\n第二行\n');
  if (!tryJunction(sub, path.join(ctx.cdir, 'linked'))) { t.skip('这台机器建不了 junction'); return; }
  toTally(ctx, 'linked/a.md:2');
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const idx = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'evidence-snapshot', 'index.json'), 'utf8'));
  assert.ok(Object.keys(idx.rounds[0].files).includes('linked/a.md'), '指向目录的链接应当递归收进快照');
  const d = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  assert.ok(d.candidates[0].yes >= 3, '目录内文件的证据应当可用');
});

test('G5（U22）：链接指向场外目录 → 不收、票作废并说明', (t) => {
  const ctx = scene(t);
  const out = path.join(ctx.dir, 'outside-dir');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'b.md'), '场外\n第二行\n');
  if (!tryJunction(out, path.join(ctx.cdir, 'outside'))) { t.skip('这台机器建不了 junction'); return; }
  toTally(ctx, 'outside/b.md:2');
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const d = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  const p = d.void_votes.flatMap((v) => v.problems).join('；');
  assert.match(p, /会场目录之外/);
});

test('G6（U22）：指向自己的 junction 不会无限递归', (t) => {
  const ctx = scene(t);
  if (!tryJunction(ctx.cdir, path.join(ctx.cdir, 'self-loop'))) { t.skip('这台机器建不了 junction'); return; }
  fs.writeFileSync(path.join(ctx.cdir, 'c.md'), '一\n二\n');
  const started = Date.now();
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  const cost = Date.now() - started;
  assert.ok(cost < 20000, `开席不应被环拖死（实测 ${cost}ms）`);
  const idx = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'evidence-snapshot', 'index.json'), 'utf8'));
  // R6-1：原来的 typeof 断言恒真；直接断言 skipped 里有键
  const sk = idx.rounds[0].skipped || {};
  // R7：逐条判（不 join 拼接），并锁定「被跳过的就是自指那条」——避免别的跳过理由也能过
  assert.ok(Object.keys(sk).some((k) => k === 'self-loop' || k.startsWith('self-loop/')), `被跳过的不含自指链接：${JSON.stringify(sk)}`);
  assert.ok(Object.values(sk).some((v) => /成环|cycle|循环/i.test(String(v))), `原因里没有环的说明：${JSON.stringify(sk)}`);
});
