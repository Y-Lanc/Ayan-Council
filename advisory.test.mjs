// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// R9 回归：外席给了「不可以 + 可复现证据」，常驻席没回应 → 结论降级为建议稿；
// 回应之后 → 恢复正常。决策人 2026-11-24 拍板。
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
  ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-adv-${r}`)
  : path.join('/tmp', `council-adv-${r}`));

function run(args, env) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

// ds 审查 R4：外席既没交票也没失败记录 → 按缺席算，不整场拒收
test('ds-R4：外席没交票也没记失败 → 不拒收，按缺席算', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-abs-'));
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-abs-${rand()}
mode: evaluate
privacy: 官方
question: 外席缺席不拒收
rounds: 2
threshold: "2/2"
created: 2026-11-24T13:30+08:00
seats:
  - seat: ds
    model_key: deepseek/deepseek-v4-pro
    provider_model: relay/deepseek-v4-pro
    route: relay
    standing: true
  - seat: glm
    model_key: zhipu/glm-5.3
    provider_model: relay/glm-5.3
    route: relay
    standing: true
  - seat: grok
    model_key: xai/grok-4.6
    provider_model: relay/grok-4.6
    route: relay
    standing: false
---
# 外席缺席
第一行正文。
`);
  const roster = path.join(dir, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify({
    'deepseek/deepseek-v4-pro': { relay: 'relay/deepseek-v4-pro' },
    'zhipu/glm-5.3': { relay: 'relay/glm-5.3' },
    'xai/grok-4.6': { relay: 'relay/grok-4.6' },
  }, null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };
  assert.equal(run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env).code, 0);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const agents = path.join(dir, 'agents');
  const hostOf = () => JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  assert.equal(run(['seat', cdir, '--round', '1', '--agents-dir', agents], env).code, 0);
  let host = hostOf();
  const dropDir = path.join(drop, host.drop);
  for (const s of ['ds', 'glm', 'grok']) fs.writeFileSync(path.join(dropDir, host.outputs.r1[s]), `# ${s}
立場
`);
  for (const s of ['ds', 'glm', 'grok']) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(dropDir, host.outputs.r1[s]), '--dir', cdir], env).code, 0);
  }
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', cdir, '--round', '2', '--agents-dir', agents], env).code, 0);
  host = hostOf();
  const sha = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8')).packet_sha256;
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const [s, pm] of [['ds', 'relay/deepseek-v4-pro'], ['glm', 'relay/glm-5.3']]) {
    fs.writeFileSync(path.join(dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm, round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(dropDir, host.outputs.r2[s]), '--dir', cdir], env).code, 0);
  }
  // 外席 grok 既不交票也不记失败
  const tl = run(['tally', '--dir', cdir, '--no-chart'], env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const detail = JSON.parse(fs.readFileSync(path.join(cdir, 'tally.json'), 'utf8'));
  assert.deepEqual(detail.absent_external, ['grok']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cdir, 'conclusion.json'), 'utf8')).status, 'ok');
});

test('R9：外席「不可以 + 证据」没人回应 → incomplete；回应后 → ok', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-adv-'));
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });

  const seats = [
    ['ds', 'deepseek/deepseek-v4-pro', 'relay/deepseek-v4-pro', true],
    ['glm', 'zhipu/glm-5.3', 'relay/glm-5.3', true],
    ['gpt', 'openai/gpt-6.2-sol', 'relay/gpt-6.2-sol', true],
    ['grok', 'xai/grok-4.6', 'relay/grok-4.6', false],   // 外席
  ];
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-adv-${rand()}
mode: evaluate
privacy: 官方
question: 咨询票未回应的降级
rounds: 2
threshold: "2/3"
created: 2026-11-24T12:00+08:00
seats:
${seats.map(([s, k, pm, st]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: ${pm}\n    route: relay\n    standing: ${st}`).join('\n')}
---
# 咨询票回归
第一行正文。
`);
  const roster = path.join(dir, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(
    seats.map(([, k, pm]) => [k, { relay: pm, ...(k === 'openai/gpt-6.2-sol' ? { thoughtLevel: 'enabled' } : {}) }]),
  ), null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };

  assert.equal(run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env).code, 0);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const agents = path.join(dir, 'agents');
  const hostOf = () => JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));

  // 第 1 轮
  assert.equal(run(['seat', cdir, '--round', '1', '--agents-dir', agents], env).code, 0);
  let host = hostOf();
  const dropDir = path.join(drop, host.drop);
  for (const [s] of seats) fs.writeFileSync(path.join(dropDir, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const [s] of seats) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(dropDir, host.outputs.r1[s]), '--dir', cdir], env).code, 0);
  }
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));

  // 投票轮：三常驻赞成；外席反对并给可解析证据
  assert.equal(run(['seat', cdir, '--round', '2', '--agents-dir', agents], env).code, 0);
  host = hostOf();
  const sha = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8')).packet_sha256;
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  const pmOf = Object.fromEntries(seats.map(([s, , pm]) => [s, pm]));
  for (const [s] of seats) {
    const recommend = s !== 'grok';
    fs.writeFileSync(path.join(dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pmOf[s], round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend, reason: recommend ? '同意' : '这条会卡在门口', falsifier: '实测门口能过就改判', evidence: ev }],
      preferred: recommend ? 'K01' : 'NONE', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(dropDir, host.outputs.r2[s]), '--dir', cdir], env).code, 0);
  }

  // ① 没回应 → 降级
  const t1 = run(['tally', '--dir', cdir, '--no-chart'], env);
  assert.equal(t1.code, 0, t1.err || t1.out);
  let concl = JSON.parse(fs.readFileSync(path.join(cdir, 'conclusion.json'), 'utf8'));
  assert.equal(concl.status, 'incomplete');
  assert.deepEqual(concl.passed, [], '降级后不应有 passed');
  const md1 = fs.readFileSync(path.join(cdir, 'conclusion.md'), 'utf8');
  assert.match(md1, /A01.*未被常驻席回应/);
  assert.doesNotMatch(md1, /通过（赞成/, '降级后票表不应印「通过」');

  // ② 回一句 → 恢复
  const replyFile = path.join(dir, 'reply.json');
  fs.writeFileSync(replyFile, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '部分', reason: '门口单独加验收' }] }));
  assert.equal(run(['collect', '--seat', 'gpt', '--respond', '--from', replyFile, '--dir', cdir], env).code, 0);
  const t2 = run(['tally', '--dir', cdir, '--no-chart'], env);
  assert.equal(t2.code, 0, t2.err || t2.out);
  concl = JSON.parse(fs.readFileSync(path.join(cdir, 'conclusion.json'), 'utf8'));
  assert.equal(concl.status, 'ok');
  assert.deepEqual(concl.passed, ['K01']);
  assert.equal(concl.advisory_responses.length, 1);
});
