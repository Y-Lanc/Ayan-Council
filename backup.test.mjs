// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// v1.7 替补（backup）回归：必须带 model_key、freeze 解析进 roster、解析不到整场不跑、替补留痕进结论。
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
  ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-bk-${r}`)
  : path.join('/tmp', `council-bk-${r}`));

function run(args, env) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

const SEATS = [
  ['ds', 'deepseek/deepseek-v4-pro', 'relay/deepseek-v4-pro', true],
  ['glm', 'zhipu/glm-5.3', 'relay/glm-5.3', true],
];
const BACKUP = { for: 'ds', model_key: 'deepseek/deepseek-v4-pro' };

function packetText({ backup }) {
  const bk = backup === null ? '' : `backup:\n  - for: ${backup.for}\n    model_key: ${backup.model_key}${backup.provider_model ? `\n    provider_model: ${backup.provider_model}` : ''}\n`;
  return `---
id: council-bk-${rand()}
mode: evaluate
privacy: 官方
question: 替补回归
rounds: 2
threshold: "2/2"
created: 2026-11-24T13:00+08:00
seats:
${SEATS.map(([s, k, pm]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: ${pm}\n    route: relay\n    standing: true`).join('\n')}
${bk}---
# 替补回归
第一行正文。
`;
}

function fixture(t, { backup = BACKUP, rosterExtra = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-bk-'));
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, packetText({ backup }));
  const roster = path.join(dir, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(
    SEATS.map(([, k, pm]) => [k, { relay: pm }]),
  )));
  if (Object.keys(rosterExtra).length) {
    const m = JSON.parse(fs.readFileSync(roster, 'utf8'));
    fs.writeFileSync(roster, JSON.stringify({ ...m, ...rosterExtra }, null, 2));
  }
  return { dir, drop, pkt, roster, env: { COUNCIL_DROP_ROOT: drop } };
}

test('backup 缺 model_key → 包校验拒收', (t) => {
  const f = fixture(t, { backup: { for: 'ds', model_key: 'not-a-model-key' } });
  const r = run(['freeze', f.pkt, '--roster', f.roster, '--by', '签收员'], f.env);
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /E_PACKET_VALUE|E_PACKET_FIELD/);
});

test('backup 解析成功 → 写进 roster（含 route 与本地 provider_model）', (t) => {
  const f = fixture(t);
  const r = run(['freeze', f.pkt, '--roster', f.roster, '--by', '签收员'], f.env);
  assert.equal(r.code, 0, r.err || r.out);
  const cdir = path.join(f.dir, fs.readdirSync(f.dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(f.dir, n)).isDirectory()));
  const roster = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8'));
  assert.equal(roster.backup.length, 1);
  assert.deepEqual(roster.backup[0], { for: 'ds', model_key: 'deepseek/deepseek-v4-pro', provider_model: 'relay/deepseek-v4-pro', route: 'relay' });
});

test('backup 的 model_key 本地解析不到 → 整场不跑（E_ROSTER_MISSING）', (t) => {
  const f = fixture(t, {
    backup: { for: 'ds', model_key: 'moonshot/kimi-k3.1-pro' },   // 本地映射里没有这条
  });
  const r = run(['freeze', f.pkt, '--roster', f.roster, '--by', '签收员'], f.env);
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /E_ROSTER_MISSING/);
  assert.match(r.err, /替补:ds/);
});

test('substitute 记一行 → 结论里出现「谁替谁、原因」', (t) => {
  const f = fixture(t);
  assert.equal(run(['freeze', f.pkt, '--roster', f.roster, '--by', '签收员'], f.env).code, 0);
  const cdir = path.join(f.dir, fs.readdirSync(f.dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(f.dir, n)).isDirectory()));
  // 没写原因 → 拒
  const bad = run(['substitute', '--seat', 'ds', '--dir', cdir], f.env);
  assert.equal(bad.code, 1, bad.out);
  // 正常记一条
  const ok = run(['substitute', '--seat', 'ds', '--reason', '原线 502，按 roster 预登记换替补', '--dir', cdir], f.env);
  assert.equal(ok.code, 0, ok.err || ok.out);
  const subs = JSON.parse(fs.readFileSync(path.join(cdir, 'substitutions.json'), 'utf8'));
  assert.equal(subs.length, 1);
  assert.equal(subs[0].model_key, 'deepseek/deepseek-v4-pro');
  // 跑完一场，结论里要能看到
  const agents = path.join(f.dir, 'agents');
  assert.equal(run(['seat', cdir, '--round', '1', '--agents-dir', agents], f.env).code, 0);
  const host = JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  const dropDir = path.join(f.drop, host.drop);
  for (const [s] of SEATS) fs.writeFileSync(path.join(dropDir, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const [s] of SEATS) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(dropDir, host.outputs.r1[s]), '--dir', cdir], f.env).code, 0);
  }
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', cdir, '--round', '2', '--agents-dir', agents], f.env).code, 0);
  const h2 = JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  const sha = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8')).packet_sha256;
  for (const [s, , pm] of SEATS) {
    fs.writeFileSync(path.join(dropDir, h2.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm, round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(dropDir, h2.outputs.r2[s]), '--dir', cdir], f.env).code, 0);
  }
  const tl = run(['tally', '--dir', cdir, '--no-chart'], f.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const md = fs.readFileSync(path.join(cdir, 'conclusion.md'), 'utf8');
  assert.match(md, /替补：deepseek\/deepseek-v4-pro.*顶替席「ds」/);
  const detail = JSON.parse(fs.readFileSync(path.join(cdir, 'tally.json'), 'utf8'));
  assert.equal(detail.substitutions.length, 1);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(cdir, 'conclusion.json'), 'utf8'))).includes('substitutions'), false, '交换件不许加字段');
});
