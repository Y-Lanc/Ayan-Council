// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 新功能回归：`run`（一条命令跑一轮）与 `chart`（结论出图）。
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
  ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-run-${r}`)
  : path.join('/tmp', `council-run-${r}`));

function run(args, env = {}) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

function fixture(t, { seats = 3 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-feat-'));
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const defs = [
    ['ds', 'deepseek/deepseek-v4-pro', 'direct', 'deepseek/deepseek-v4-pro'],
    ['glm', 'zhipu/glm-5.3', 'direct', 'zhipu-open/glm-5.3-flashx'],
    ['kimi', 'moonshot/kimi-k3.1-pro', 'direct', 'direct/kimi-k3.1-pro'],
    ['gpt', 'openai/gpt-6.2-sol', 'relay', 'relay/gpt-6.2-sol'],
  ].slice(0, seats);
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-feat-${rand()}
mode: evaluate
privacy: 官方
question: run/chart 回归
rounds: 2
threshold: "${Math.max(1, seats - 1)}/${seats}"
created: 2026-11-24T11:00+08:00
seats:
${defs.map(([s, k, r]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: x/${s}\n    route: ${r}\n    standing: true`).join('\n')}
---
# 回归议题包
第一行正文。
`);
  const roster = path.join(dir, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(defs.map(([, k, r, pm]) => [k, { [r]: pm }])), null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env);
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const agents = path.join(dir, 'agents');
  return { dir, drop, env, cdir, agents, seats: defs.map(([s]) => s) };
}

const hostOf = (cdir) => JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));

// run：给的是包 → 冻结；席位定义先开好、答案预先落盘 → 一条命令收齐
test('run：冻结 + 开席 + 自动收票（答案预先落盘）', (t) => {
  const f = fixture(t);
  const seat = run(['seat', f.cdir, '--round', '1', '--agents-dir', f.agents], f.env);
  assert.equal(seat.code, 0, seat.err || seat.out);
  const host = hostOf(f.cdir);
  for (const s of f.seats) fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r1[s]), `# ${s}\n立场：够用（packet.md:3）\n`);
  const r = run(['run', f.cdir, '--round', '1', '--timeout', '10', '--agents-dir', f.agents], f.env);
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /本轮收齐：/);
  for (const s of f.seats) assert.ok(fs.existsSync(path.join(f.cdir, 'raw', `${s}.r1.txt`)), `${s} 没收到`);
});

// run 投票轮：收票后自动计票 + 出图
test('run 投票轮：自动计票并写出 conclusion.svg', (t) => {
  const f = fixture(t, { seats: 3 });
  // 第 1 轮
  assert.equal(run(['seat', f.cdir, '--round', '1', '--agents-dir', f.agents], f.env).code, 0);
  let host = hostOf(f.cdir);
  for (const s of f.seats) fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r1[s]), `# ${s}\n立场\n`);
  assert.equal(run(['collect', '--seat', f.seats[0], '--round', '1', '--from', path.join(f.drop, host.drop, host.outputs.r1[f.seats[0]]), '--dir', f.cdir], f.env).code, 0);
  for (const s of f.seats.slice(1)) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(f.drop, host.drop, host.outputs.r1[s]), '--dir', f.cdir], f.env).code, 0);
  }
  fs.writeFileSync(path.join(f.cdir, 'candidates.json'), JSON.stringify({
    candidates: [{ candidate_id: 'K01', title: '甲方案', summary: 'a' }, { candidate_id: 'K02', title: '乙方案', summary: 'b' }],
  }));
  // 投票轮：开席 → 票预先落盘 → run 收齐并计票
  assert.equal(run(['seat', f.cdir, '--round', '2', '--agents-dir', f.agents], f.env).code, 0);
  host = hostOf(f.cdir);
  const sha = JSON.parse(fs.readFileSync(path.join(f.cdir, 'roster.json'), 'utf8')).packet_sha256;
  const pm = { ds: 'deepseek/deepseek-v4-pro', glm: 'zhipu-open/glm-5.3-flashx', kimi: 'direct/kimi-k3.1-pro' };
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const s of f.seats) {
    fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm[s], round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }, { candidate_id: 'K02', recommend: false, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
  }
  const r = run(['run', f.cdir, '--round', '2', '--timeout', '10', '--agents-dir', f.agents], f.env);
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /计票完成/);
  assert.ok(fs.existsSync(path.join(f.cdir, 'conclusion.json')));
  assert.ok(fs.existsSync(path.join(f.cdir, 'conclusion.svg')), '没出图');
});

// chart：SVG 内容对得上票表，且不引外部资源
test('chart：SVG 含候选/席位/结果，且无外链', (t) => {
  const f = fixture(t, { seats: 3 });
  assert.equal(run(['seat', f.cdir, '--round', '1', '--agents-dir', f.agents], f.env).code, 0);
  const host = hostOf(f.cdir);
  for (const s of f.seats) fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of f.seats) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(f.drop, host.drop, host.outputs.r1[s]), '--dir', f.cdir], f.env).code, 0);
  }
  fs.writeFileSync(path.join(f.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲方案', summary: 'a' }] }));
  assert.equal(run(['seat', f.cdir, '--round', '2', '--agents-dir', f.agents], f.env).code, 0);
  const h2 = hostOf(f.cdir);
  const sha = JSON.parse(fs.readFileSync(path.join(f.cdir, 'roster.json'), 'utf8')).packet_sha256;
  const pm = { ds: 'deepseek/deepseek-v4-pro', glm: 'zhipu-open/glm-5.3-flashx', kimi: 'direct/kimi-k3.1-pro' };
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const s of f.seats) {
    fs.writeFileSync(path.join(f.drop, h2.drop, h2.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm[s], round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(f.drop, h2.drop, h2.outputs.r2[s]), '--dir', f.cdir], f.env).code, 0);
  }
  const tl = run(['tally', '--dir', f.cdir, '--no-chart'], f.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const ch = run(['chart', '--dir', f.cdir], f.env);
  assert.equal(ch.code, 0, ch.err || ch.out);
  const svg = fs.readFileSync(path.join(f.cdir, 'conclusion.svg'), 'utf8');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /K01/);
  for (const s of f.seats) assert.match(svg, new RegExp(`>${s}<`), `缺席位列 ${s}`);
  assert.match(svg, /通过/);
  assert.match(svg, /✓/);
  assert.doesNotMatch(svg, /<image|xlink:href|@import|url\(http/, '不许引外部资源');
  assert.ok(svg.trim().endsWith('</svg>'));
});

// 1.11.1：临时目录会被系统定期清理，drop 目录没了重开席要能自己重建（否则整场卡死）
test('seat：drop 目录被系统清掉后自动重建', (t) => {
  const f = fixture(t);
  const host = hostOf(f.cdir);
  fs.rmSync(path.join(f.drop, host.drop), { recursive: true, force: true });
  const r = run(['seat', f.cdir, '--round', '1', '--agents-dir', f.agents], f.env);
  assert.equal(r.code, 0, r.err || r.out);
  assert.ok(fs.existsSync(path.join(f.drop, host.drop)), 'drop 目录没重建');
});

// 1.11.1（审核 I06）：先失败后补齐的席，不能让结论里同时写「没有席位失败」和「先失败、后补齐」
test('结论：先失败后补齐的席不再与「没有席位失败」自相矛盾', (t) => {
  const f = fixture(t, { seats: 3 });
  assert.equal(run(['seat', f.cdir, '--round', '1', '--agents-dir', f.agents], f.env).code, 0);
  let host = hostOf(f.cdir);
  for (const s of f.seats) fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of f.seats) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(f.drop, host.drop, host.outputs.r1[s]), '--dir', f.cdir], f.env).code, 0);
  }
  // 投票轮给第一席记一次失败（它随后重试成功、交出有效票）
  assert.equal(run(['collect', '--seat', f.seats[0], '--fail', 'timeout', '--detail', '超时一次', '--round', '2', '--dir', f.cdir], f.env).code, 0);
  fs.writeFileSync(path.join(f.cdir, 'candidates.json'), JSON.stringify({
    candidates: [{ candidate_id: 'K01', title: '甲方案', summary: 'a' }, { candidate_id: 'K02', title: '乙方案', summary: 'b' }],
  }));
  assert.equal(run(['seat', f.cdir, '--round', '2', '--agents-dir', f.agents], f.env).code, 0);
  host = hostOf(f.cdir);
  const sha = JSON.parse(fs.readFileSync(path.join(f.cdir, 'roster.json'), 'utf8')).packet_sha256;
  const pm = { ds: 'deepseek/deepseek-v4-pro', glm: 'zhipu-open/glm-5.3-flashx', kimi: 'direct/kimi-k3.1-pro' };
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const s of f.seats) {
    fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm[s], round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }, { candidate_id: 'K02', recommend: false, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
  }
  const r = run(['run', f.cdir, '--round', '2', '--timeout', '10', '--agents-dir', f.agents], f.env);
  assert.equal(r.code, 0, r.err || r.out);
  const md = fs.readFileSync(path.join(f.cdir, 'conclusion.md'), 'utf8');
  assert.match(md, /没有未补齐的席位失败/, '没有点明「先失败后补齐」');
  assert.doesNotMatch(md, /（没有席位失败）/, '仍然写了「没有席位失败」，与补齐记录矛盾');
  assert.match(md, /按在场计入分子与分母/, '没有写清补齐按在场算的规则');
});

// 1.15.0（审核 I05）：结论不抹平——每席的理由与推翻条件要原样出现在 conclusion.md
test('结论：列出各席理由与推翻条件，不只用 ✓ 抹平', (t) => {
  const f = fixture(t, { seats: 3 });
  assert.equal(run(['seat', f.cdir, '--round', '1', '--agents-dir', f.agents], f.env).code, 0);
  let host = hostOf(f.cdir);
  for (const s of f.seats) fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of f.seats) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(f.drop, host.drop, host.outputs.r1[s]), '--dir', f.cdir], f.env).code, 0);
  }
  fs.writeFileSync(path.join(f.cdir, 'candidates.json'), JSON.stringify({
    candidates: [{ candidate_id: 'K01', title: '甲方案', summary: 'a' }],
  }));
  assert.equal(run(['seat', f.cdir, '--round', '2', '--agents-dir', f.agents], f.env).code, 0);
  host = hostOf(f.cdir);
  const sha = JSON.parse(fs.readFileSync(path.join(f.cdir, 'roster.json'), 'utf8')).packet_sha256;
  const pm = { ds: 'deepseek/deepseek-v4-pro', glm: 'zhipu-open/glm-5.3-flashx', kimi: 'direct/kimi-k3.1-pro' };
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const s of f.seats) {
    fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm[s], round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: `${s} 只赞成原则本身`, falsifier: `${s} 的推翻条件`, evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
  }
  const r = run(['run', f.cdir, '--round', '2', '--timeout', '10', '--agents-dir', f.agents], f.env);
  assert.equal(r.code, 0, r.err || r.out);
  const md = fs.readFileSync(path.join(f.cdir, 'conclusion.md'), 'utf8');
  assert.match(md, /各席理由与推翻条件（原文，未合并）/, '结论没列各席理由');
  for (const s of f.seats) {
    assert.ok(md.includes(`${s} 只赞成原则本身`), `${s} 的限定被抹平了`);
    assert.ok(md.includes(`推翻条件：${s} 的推翻条件`), `${s} 的推翻条件没进结论`);
  }
});

// 1.16.0：质证轮（rounds=3 的第 2 轮）——别人的第 1 轮立场匿名注入，仍只写不读；结论原文照录
test('质证轮：注入别人的匿名立场、席位仍是只写、结论新增「质证要点」', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-cross-'));
  const drop = fs.mkdtempSync(path.join(os.tmpdir(), 'council-cross-drop-'));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const defs = [['aa', 'direct/aa', 'direct'], ['bb', 'direct/bb', 'direct']];
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-cross-${Math.random().toString(16).slice(2, 8)}
mode: evaluate
privacy: 官方
question: 质证轮能不能在不破隔离的前提下做？
rounds: 3
threshold: "2/2"
created: 2026-11-24T21:00+08:00
seats:
${defs.map(([s, pm, r]) => `  - seat: ${s}\n    model_key: ${pm}\n    provider_model: ${pm}\n    route: ${r}\n    standing: true`).join('\n')}
---
# 质证轮
正文。
`);
  const roster = path.join(dir, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(defs.map(([, pm, r]) => [pm, { [r]: pm }])), null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };
  assert.equal(run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env).code, 0);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-cross-')));
  const agents = path.join(dir, 'agents');
  const host = () => JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  const dropDir = () => path.join(drop, host().drop);

  // 第 1 轮：两席各答各的
  assert.equal(run(['seat', cdir, '--round', '1', '--agents-dir', agents], env).code, 0);
  let h = host();
  const a1 = { aa: '甲的立场：应该做，因为隔离不破。', bb: '乙的立场：不该做，因为会串味。' };
  for (const [s] of defs) fs.writeFileSync(path.join(dropDir(), h.outputs.r1[s]), a1[s]);
  for (const [s] of defs) assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(dropDir(), h.outputs.r1[s]), '--dir', cdir], env).code, 0);

  // 第 2 轮：质证。席位定义里要有别人的立场（匿名），且不能出现对方席名
  assert.equal(run(['seat', cdir, '--round', '2', '--agents-dir', agents], env).code, 0);
  h = host();
  const id = path.basename(cdir);
  const defAa = fs.readFileSync(path.join(agents, `cs-${id}-r2-aa.md`), 'utf8');
  assert.match(defAa, /质证轮/, '第 2 轮不是质证提示词');
  assert.ok(defAa.includes('乙的立场：不该做'), '没有把别人的立场注入进质证提示词');
  assert.match(defAa, /立场 甲|立场 乙/, '别人的立场没有匿名标签');
  assert.ok(!/###\s*立场\s*bb/.test(defAa), '匿名标签不该直接用席名');

  const a2 = { aa: '我驳「串味」：脚本注入、不读目录，所以不串。\n\n立场：维持', bb: '我驳「隔离不破」：注入就是让席位看到了别人的答案，性质变了。\n\n立场：改变（改成有条件做）' };
  for (const [s] of defs) fs.writeFileSync(path.join(dropDir(), h.outputs.r2[s]), a2[s]);
  for (const [s] of defs) assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(dropDir(), h.outputs.r2[s]), '--dir', cdir], env).code, 0);

  // 阶段表要出现质证轮且已打勾
  const st = run(['status', '--dir', cdir], env);
  assert.match(st.out, /质证轮（第 2 轮）收齐常驻席/);

  // 第 3 轮投票 → 计票
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '做', summary: 'a' }] }));
  assert.equal(run(['seat', cdir, '--round', '3', '--agents-dir', agents], env).code, 0);
  h = host();
  const sha = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8')).packet_sha256;
  for (const [s, pm] of defs) {
    fs.writeFileSync(path.join(dropDir(), h.outputs.r3[s]), JSON.stringify({
      seat: s, provider_model: pm, round: 3, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: s, falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '3', '--from', path.join(dropDir(), h.outputs.r3[s]), '--dir', cdir], env).code, 0);
  }
  const tl = run(['tally', '--dir', cdir], env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const md = fs.readFileSync(path.join(cdir, 'conclusion.md'), 'utf8');
  assert.match(md, /## 八、质证要点（第 2 轮，原文）/);
  assert.ok(md.includes('我驳「串味」'), '质证原文没进结论');
  assert.ok(md.includes('立场：改变（改成有条件做）'), '质证结论行没进结论');
});

// 1.18.0（自用试跑发现）：首选不一致时要明示——「全部通过」可能是互斥候选并列造成的假一致
test('结论：首选不一致时明示，不要让人把「全通过」读成「都同意同一条」', (t) => {
  const f = fixture(t, { seats: 3 });
  assert.equal(run(['seat', f.cdir, '--round', '1', '--agents-dir', f.agents], f.env).code, 0);
  let host = hostOf(f.cdir);
  for (const s of f.seats) fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of f.seats) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(f.drop, host.drop, host.outputs.r1[s]), '--dir', f.cdir], f.env).code, 0);
  }
  fs.writeFileSync(path.join(f.cdir, 'candidates.json'), JSON.stringify({
    candidates: [
      { candidate_id: 'K01', title: '甲方案', summary: 'a' },
      { candidate_id: 'K02', title: '乙方案（与甲互斥）', summary: 'b' },
    ],
  }));
  assert.equal(run(['seat', f.cdir, '--round', '2', '--agents-dir', f.agents], f.env).code, 0);
  host = hostOf(f.cdir);
  const sha = JSON.parse(fs.readFileSync(path.join(f.cdir, 'roster.json'), 'utf8')).packet_sha256;
  const pm = { ds: 'deepseek/deepseek-v4-pro', glm: 'zhipu-open/glm-5.3-flashx', kimi: 'direct/kimi-k3.1-pro' };
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  // 三席都投「两条都赞成」，但首选 2:1 分裂 —— 真实的假一致场景
  const pref = { ds: 'K01', glm: 'K02', kimi: 'K02' };
  for (const s of f.seats) {
    fs.writeFileSync(path.join(f.drop, host.drop, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm[s], round: 2, packet_sha256: sha,
      votes: [
        { candidate_id: 'K01', recommend: true, reason: `${s} 赞成甲`, falsifier: 'f', evidence: ev },
        { candidate_id: 'K02', recommend: true, reason: `${s} 赞成乙`, falsifier: 'f', evidence: ev },
      ],
      preferred: pref[s], unresolved_fatal_objection: false,
    }));
  }
  const r = run(['run', f.cdir, '--round', '2', '--timeout', '10', '--agents-dir', f.agents], f.env);
  assert.equal(r.code, 0, r.err || r.out);
  const md = fs.readFileSync(path.join(f.cdir, 'conclusion.md'), 'utf8');
  assert.match(md, /## 各席首选（preferred）/);
  assert.match(md, /首选不一致（K01×1 \/ K02×2）/);
  assert.match(md, /通过票不等于「都同意同一条」/);
  // 1.19.0：首选单独成节，位置在「一、票表」之后、「二、计分明细」之前
  const atPreferred = md.indexOf('## 各席首选（preferred）');
  assert.ok(md.indexOf('## 一、票表') < atPreferred && atPreferred < md.indexOf('## 二、计分明细'), '首选小节位置不对');
});

// 1.18.0（自用试跑发现）：drop 根目录不存在时不要抛原始 ENOENT；created 在未来要提醒
test('freeze：drop 根目录不存在会自动建；created 在未来会提醒', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-frz-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mk = (id, created) => {
    const p = path.join(dir, `${id}.md`);
    fs.writeFileSync(p, `---
id: ${id}
mode: evaluate
privacy: 官方
question: 冻结边界测试
rounds: 2
threshold: "1/1"
created: ${created}
seats:
  - seat: aa
    model_key: direct/aa
    provider_model: direct/aa
    route: direct
    standing: true
---
正文。
`);
    return p;
  };
  const roster = path.join(dir, 'r.json');
  fs.writeFileSync(roster, JSON.stringify({ 'direct/aa': { direct: 'direct/aa' } }));

  // drop 根目录给一个还不存在的嵌套路径
  const dropRoot = path.join(dir, 'a', 'b', 'drop');
  const p1 = mk('council-frz-one', '2026-11-24T10:00+08:00');
  const r1 = run(['freeze', p1, '--roster', roster, '--by', '签收员'], { COUNCIL_DROP_ROOT: dropRoot });
  assert.equal(r1.code, 0, r1.err || r1.out);
  assert.ok(fs.existsSync(dropRoot), 'drop 根目录没被建出来');

  // created 在未来 → 要提醒（不拒收）
  const p2 = mk('council-frz-two', '2099-01-01T00:00+08:00');
  const r2 = run(['freeze', p2, '--roster', roster, '--by', '签收员'], { COUNCIL_DROP_ROOT: dropRoot });
  assert.equal(r2.code, 0, r2.err || r2.out);
  assert.match(r2.out, /created（2099-01-01T00:00\+08:00）在未来/);
});

// 1.19.0：质证立场尽力解析——认得出来进小表，认不出标 unparsed，不报错、不改原文
test('结论：质证立场能解析的进表、认不出的标 unparsed', async (t) => {
  const { renderConclusion } = await import('./lib/render.mjs');
  const md = renderConclusion({
    packet: { id: 'x', mode: 'evaluate', privacy: '官方', threshold: { num: 2, den: 3, text: '2/3' }, rounds: 3 },
    conclusion: {},
    detail: {
      id: 'x', status: 'ok', mode: 'evaluate', privacy: '官方', voting_round: 3, packet_sha256: 'abc', generated_at: 'now',
      threshold: { num: 2, den: 3, text: '2/3' },
      seats: [
        { seat: 'aa', route: 'direct', standing: true, present: true, preferred: 'K01' },
        { seat: 'bb', route: 'direct', standing: true, present: true, preferred: 'K01' },
        { seat: 'cc', route: 'direct', standing: true, present: true, preferred: 'K01' },
        { seat: 'dd', route: 'direct', standing: true, present: true, preferred: 'K01' },
      ],
      candidates: [{ candidate_id: 'K01', title: '甲', yes: 3, no: 0, void: 0, abstain: 0, absent: 0, outcome: 'passed', reason: '达门槛', cells: {} }],
      note: null, void_votes: [], fatal_objections: [], advisory: [], advisory_responses: [],
      seat_failures: [], chair_rulings: [], evidence_index: [], substitutions: [],
      cross_exam: [
        { seat: 'aa', text: '我维持原判。\n\n立场：维持' },
        { seat: 'bb', text: '被驳倒了。\n\n立场：改变（改成有条件做）' },
        { seat: 'cc', text: '我没有写立场行，只有一段话。' },
        { seat: 'dd', text: '被说服了。\n\n立场：改变 → K02' },
      ],
    },
  });
  assert.match(md, /质证立场汇总（尽力解析；认不出的标 unparsed，不改原文）/);
  assert.match(md, /\| aa \| 维持 \| — \|/);
  assert.match(md, /\| bb \| 改变 \| 改成有条件做 \|/);
  assert.match(md, /\| cc \| unparsed \| — \|/);
  assert.ok(md.includes('我没有写立场行'), '认不出的也要保留原文');
});

// 安装目录含非 ASCII 字符或 URL 特殊字符时，默认线路表仍应从程序目录读取。
test('U316：中文与空格路径下示例场次可读取程序旁的线路表，显式指定仍优先', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-lines-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const app = path.join(tmp, '会商 台 #100%');
  const src = path.dirname(TOOL);
  // 2.x 同时依赖项目子目录及命令允许清单，按程序分发结构创建夹具。
  fs.cpSync(path.join(src, 'lib'), path.join(app, 'lib'), { recursive: true });
  for (const f of ['council.mjs', 'cmd-project.mjs', 'package.json']) fs.copyFileSync(path.join(src, f), path.join(app, f));
  const lines = path.join(app, 'providers.local.json');
  const override = path.join(tmp, 'override.json');
  fs.copyFileSync(path.join(src, 'providers.example.json'), lines);
  fs.writeFileSync(override, '{}');
  const demo = path.join(src, 'examples', 'demo-council');
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.toUpperCase() === 'COUNCIL_LINES') delete env[k];
  const status = (vars) => execFileSync(process.execPath, [path.join(app, 'council.mjs'), 'status', '--dir', demo],
    { cwd: tmp, env: vars, encoding: 'utf8', stdio: 'pipe' });
  const expected = status({ ...env, COUNCIL_LINES: lines });
  assert.ok(expected.trim().length > 0);
  assert.equal(status(env), expected);
  assert.throws(() => status({ ...env, COUNCIL_LINES: override }),
    (e) => e.status === 2 && e.stderr.includes('E_ROUTE_UNKNOWN'));
});
