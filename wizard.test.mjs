// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 七步向导的回归：从绑定工作台一路走到散席，每步的确认单与终稿都要真落盘。
import { once as onServerEvent } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');
const rand = () => Math.random().toString(16).slice(2, 10);
const outsideHome = (r) => (process.platform === 'win32'
  ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-wiz-${r}`)
  : path.join('/tmp', `council-wiz-${r}`));

function run(args, env) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

// 造一场已计票、已审核（模拟审核席交卷）、问题已清零的会商
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-wiz-'));
  const drop = outsideHome(rand());
  const agents = path.join(dir, 'agents');
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const seats = [['ds', 'deepseek/deepseek-v4-pro', 'relay/deepseek-v4-pro'], ['glm', 'zhipu/glm-5.3', 'relay/glm-5.3']];
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-wiz-${rand()}
mode: evaluate
privacy: 官方
question: 向导回归：七步要能走通
rounds: 2
threshold: "2/2"
created: 2026-11-24T16:00+08:00
seats:
${seats.map(([s, k, pm]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: ${pm}\n    route: relay\n    standing: true`).join('\n')}
---
# 向导回归
第一行正文。
`);
  const roster = path.join(dir, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(seats.map(([, k, pm]) => [k, { relay: pm }])), null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };
  assert.equal(run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env).code, 0);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const hostOf = () => JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));

  assert.equal(run(['seat', cdir, '--round', '1', '--agents-dir', agents], env).code, 0);
  let host = hostOf();
  const dropDir = path.join(drop, host.drop);
  for (const [s] of seats) fs.writeFileSync(path.join(dropDir, host.outputs.r1[s]), `# ${s}\n立场：够用\n`);
  for (const [s] of seats) assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(dropDir, host.outputs.r1[s]), '--dir', cdir], env).code, 0);
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲方案', summary: 'a' }] }));
  assert.equal(run(['seat', cdir, '--round', '2', '--agents-dir', agents], env).code, 0);
  host = hostOf();
  const sha = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8')).packet_sha256;
  for (const [s, , pm] of seats) {
    fs.writeFileSync(path.join(dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm, round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: '同意', falsifier: '反例出现就改判', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(dropDir, host.outputs.r2[s]), '--dir', cdir], env).code, 0);
  }
  assert.equal(run(['tally', '--dir', cdir], env).code, 0);

  // 模拟审核席交卷（真实场景里由 review 命令开席并收，这里直接落记录）。
  // 绑定哈希要与 review 命令一致：开席时记、记录里复制（1.24.1 起缺哈希的记录不再当有效审核）
  const shaOf = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(cdir, f))).digest('hex');
  const bind = { conclusion_sha256: shaOf('conclusion.json'), tally_sha256: shaOf('tally.json') };
  fs.writeFileSync(path.join(cdir, 'review.json'), JSON.stringify({
    seats: [{ name: 'review-1', agentType: 'cs-x-review-1', model: 'relay/claude-opus-5-5', out: 'x.out', outPath: path.join(dropDir, 'x.out'), ...bind }],
    dispatchFile: path.join(cdir, 'dispatch-review.md'), opened_at: '2026-11-24T16:01+08:00',
  }));
  fs.mkdirSync(path.join(cdir, 'reviews'), { recursive: true });
  fs.writeFileSync(path.join(cdir, 'reviews', 'review-1.json'), JSON.stringify({ reviewer: 'review-1', model: 'relay/claude-opus-5-5', verdict: 'pass', issue_ids: [], at: '2026-11-24T16:02+08:00', ...bind }));
  fs.writeFileSync(path.join(cdir, 'issues.json'), JSON.stringify([]));

  return { dir, cdir, drop, agents, env };
}

async function post(base, dir, fields) {
  const body = new URLSearchParams({ root: dir, ...fields });
  const res = await fetch(`${base}/w/${encodeURIComponent(path.basename(dir))}/action`, {
    method: 'POST', body, redirect: 'manual',
  });
  return { status: res.status, location: res.headers.get('location') ?? '' };
}

test('七步向导：绑定 → 项目 → 成员 → 决策 → 确认单 → 终稿 → 散席', async (t) => {
  const f = fixture(t);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [f.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const pageUrl = `${base}/w/${encodeURIComponent(path.basename(f.cdir))}?root=${encodeURIComponent(f.cdir)}`;

  const p0 = await (await fetch(pageUrl)).text();
  for (const title of ['绑定工作台', '确认项目', '进入商议成员', '决策商议 → 出表格', '各阶段表格与确认单', '终稿', '确认无误，团队散席']) {
    assert.ok(p0.includes(title), `向导缺步骤：${title}`);
  }

  // 1 绑定：DSH 不给 agents 应当报错（ZCode 有默认目录，不报）
  const noAgents = await post(base, f.cdir, { by: '实施甲', act: 'bind', kind: 'dsh', wroot: f.dir, agents: '' });
  assert.equal(noAgents.status, 303);
  assert.match(decodeURIComponent(noAgents.location), /err=/, 'DSH 不给 agents 目录应当被拒');

  const bind = await post(base, f.cdir, { by: '实施甲', act: 'bind', kind: 'zcode', wroot: f.dir, agents: f.agents });
  assert.match(decodeURIComponent(bind.location), /ok=/);
  assert.match(bind.location, /#step-1$/);
  const wiz1 = JSON.parse(fs.readFileSync(path.join(f.cdir, 'wizard.json'), 'utf8'));
  assert.equal(wiz1.host.kind, 'zcode');
  assert.ok(fs.existsSync(wiz1.host.agents_dir));

  // 2/3/4 确认
  assert.match(decodeURIComponent((await post(base, f.cdir, { by: '实施甲', act: 'confirm-project', note: '项目确认' })).location), /ok=/);
  assert.match(decodeURIComponent((await post(base, f.cdir, { by: '实施甲', act: 'confirm-members' })).location), /ok=/);
  assert.match(decodeURIComponent((await post(base, f.cdir, { by: '实施甲', act: 'confirm-decision', note: 'K01 通过' })).location), /ok=/);

  // 5 确认单：逐张生成
  for (const stage of ['freeze', 'round1', 'vote', 'review']) {
    const r = await post(base, f.cdir, { by: '实施甲', act: 'sheet', stage });
    assert.match(decodeURIComponent(r.location), /ok=/, `${stage} 确认单没生成：${decodeURIComponent(r.location)}`);
  }
  const sheets = fs.readdirSync(path.join(f.cdir, 'sheets')).filter((n) => n.endsWith('.md'));
  assert.equal(sheets.length, 4, '应当有 4 张确认单');
  const wiz2 = JSON.parse(fs.readFileSync(path.join(f.cdir, 'wizard.json'), 'utf8'));
  assert.equal(wiz2.sheets.length, 4);
  for (const sh of wiz2.sheets) assert.ok(fs.existsSync(path.join(f.cdir, sh.file)), `确认单文件不见了：${sh.file}`);
  assert.match(decodeURIComponent((await post(base, f.cdir, { by: '实施甲', act: 'confirm-sheets' })).location), /ok=/);

  // 6 终稿
  const fin = await post(base, f.cdir, { act: 'final' });
  assert.match(decodeURIComponent(fin.location), /ok=/, decodeURIComponent(fin.location));
  assert.ok(fs.existsSync(path.join(f.cdir, 'final', 'manifest.json')));

  // 7 散席（会删掉本场次的席位定义）
  const before = fs.readdirSync(f.agents).length;
  assert.ok(before > 0, '绑定目录里应当有席位定义');
  const dis = await post(base, f.cdir, { by: '签收员', act: 'dismiss', note: '确认无误' });
  assert.match(decodeURIComponent(dis.location), /ok=/);
  const after = fs.readdirSync(f.agents).length;
  assert.ok(after < before, `散席后席位定义应减少：${before} → ${after}`);
  const rec = JSON.parse(fs.readFileSync(path.join(f.cdir, 'dismissed.json'), 'utf8'));
  assert.equal(rec.note, '确认无误');
  assert.ok(rec.removed.length > 0);

  // 终稿和记录都还在
  assert.ok(fs.existsSync(path.join(f.cdir, 'final', 'manifest.json')));
  const wiz3 = JSON.parse(fs.readFileSync(path.join(f.cdir, 'wizard.json'), 'utf8'));
  assert.equal(Object.keys(wiz3.step_done).length, 7);
});

test('第 5 步确认前必须四张单出齐：审核单缺 → 拒，且不许记「已完成」（2026-11-28 裁定员实测抓到的 1.27.8 漏洞）', async (t) => {
  const f = fixture(t);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [f.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  await post(base, f.cdir, { by: '实施甲', act: 'bind', kind: 'zcode', wroot: f.dir, agents: f.agents });
  await post(base, f.cdir, { by: '实施甲', act: 'confirm-project' });
  await post(base, f.cdir, { by: '实施甲', act: 'confirm-members' });
  await post(base, f.cdir, { by: '实施甲', act: 'confirm-decision' });
  // 只出三张（故意漏 review）——fixture 的 reviews 在模拟审核后存在，删掉使 review 单出不了
  fs.rmSync(path.join(f.cdir, 'reviews'), { recursive: true, force: true });
  for (const stage of ['freeze', 'round1', 'vote']) {
    const r = await post(base, f.cdir, { by: '实施甲', act: 'sheet', stage });
    assert.match(decodeURIComponent(r.location), /ok=/, stage + ' 应能生成');
  }
  // 确认第 5 步 → 必须被拒，错误里点名缺审核确认单
  const r = await post(base, f.cdir, { by: '实施甲', act: 'confirm-sheets' });
  const loc = decodeURIComponent(r.location);
  assert.match(loc, /err=/, '缺审核单时确认第 5 步必须被拒');
  assert.match(loc, /审核确认单/, '错误要点名缺的是哪张');
  assert.match(loc, /#step-5$/, '退回到第 5 步，错误信息在 URL 查询参数里');
  // 状态不许记「已完成」
  const wiz = JSON.parse(fs.readFileSync(path.join(f.cdir, 'wizard.json'), 'utf8'));
  assert.equal(wiz.step_done.sheets, undefined, '第 5 步不许被记成已完成');
});
test('门禁：没审核完时点终稿要被拦，且留下可读的错误', async (t) => {
  const f = fixture(t);
  fs.rmSync(path.join(f.cdir, 'reviews'), { recursive: true, force: true });   // 把审核记录抹掉 = 没审过
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [f.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  await post(base, f.cdir, { by: '实施甲', act: 'bind', kind: 'zcode', wroot: f.dir, agents: f.agents });
  await post(base, f.cdir, { by: '实施甲', act: 'confirm-project' });
  await post(base, f.cdir, { by: '实施甲', act: 'confirm-members' });
  await post(base, f.cdir, { by: '实施甲', act: 'confirm-decision' });
  await post(base, f.cdir, { by: '实施甲', act: 'confirm-sheets' });
  const r = await post(base, f.cdir, { act: 'final' });
  assert.match(decodeURIComponent(r.location), /err=/);
  assert.ok(!fs.existsSync(path.join(f.cdir, 'final', 'manifest.json')), '被拦时不许偷偷生成终稿');
});

// Q21 块 5，直接调用和 HTTP 两条路径都验。
import * as wizard from './lib/wizard.mjs';
import { verifyFinal } from './lib/pipeline.mjs';

async function wizardBoard(t) {
  const f = fixture(t);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [f.dir], port: 0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  await onServerEvent(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const page = async () => (await fetch(base + '/w/' + path.basename(f.cdir) + '?root=' + encodeURIComponent(f.cdir))).text();
  const submit = async fields => {
    const result = await post(base, f.cdir, fields);
    assert.equal(result.status, 303);
    return decodeURIComponent(result.location);
  };
  return { ...f, page, submit };
}

test('Q21 向导作者在探针、更新与制单前必填', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wiz-by-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const by of [undefined, '　', ['签收员']]) {
    assert.throws(() => wizard.bindHost(root, { kind: 'zcode', root, by }), { code: 'E_USAGE' });
    assert.throws(() => wizard.confirmStep(root, 'project', { by }), { code: 'E_USAGE' });
    assert.throws(() => wizard.makeSheet(root, 'freeze', { by }), { code: 'E_USAGE' });
    assert.throws(() => wizard.dismiss(root, { by }), { code: 'E_SIGNOFF' });
    assert.deepEqual(fs.readdirSync(root), []);
  }
  assert.throws(() => wizard.dismiss(root, { by: '实施甲' }), { code: 'E_SIGNOFF' });
  assert.throws(() => wizard.confirmStep(root, 'dismiss', { by: '甲' }), { code: 'E_USAGE' });
  assert.deepEqual(fs.readdirSync(root), []);
});

test('Q21 直调向导没有终稿不得散席', t => {
  const { cdir, agents, dir } = fixture(t);
  const before = fs.readdirSync(agents);
  wizard.bindHost(cdir, { kind: 'zcode', root: dir, agentsDir: agents, by: ' 甲 ' });
  assert.equal(wizard.loadState(cdir).host.bound_by, '甲');
  assert.throws(() => wizard.dismiss(cdir, { by: '签收员' }), { code: 'E_WIZARD' });
  assert.deepEqual(fs.readdirSync(agents), before);
});

test('Q21 向导每类表单按角色列名，逐步提交才留痕', async t => {
  const { dir, cdir, agents, page, submit } = await wizardBoard(t);
  const steps = [
    { act: 'bind', kind: 'zcode', wroot: dir, agents },
    { act: 'confirm-project' }, { act: 'confirm-members' }, { act: 'confirm-decision' },
    ...wizard.sheetStages().map(({ key }) => ({ act: 'sheet', stage: key })), { act: 'confirm-sheets' }, { act: 'final' }, { act: 'dismiss' },
  ];
  for (const fields of steps) {
    const forms = [...(await page()).matchAll(/<form\b[\s\S]*?<\/form>/g)]
      .map(m => m[0]).filter(form => form.includes('name="act" value="' + fields.act + '"'));
    assert.ok(forms.length, fields.act);
    for (const form of forms) {
      const menu = /<select name="by"([^>]*)>([\s\S]*?)<\/select>/.exec(form);
      assert.ok(menu, fields.act);
      assert.doesNotMatch(menu[0], /\bselected\b/);
      assert.equal(menu[1].includes('required'), fields.act !== 'final');
      const names = [...menu[2].matchAll(/<option value="([^"]*)"/g)].map(m => m[1]);
      assert.deepEqual(names, ['', '签收员', '裁定员', ...(fields.act === 'dismiss' ? [] : ['实施甲', '实施乙', 'implementer-a', '实现方'])]);
    }
    if (fields.act !== 'final') {
      const before = wizard.loadState(cdir);
      assert.match(await submit(fields), /err=.*(署名|签名人)/);
      assert.deepEqual(wizard.loadState(cdir), before);
    }
    const by = fields.act === 'dismiss' ? ' 签收员 ' : ' 实施乙 ';
    assert.match(await submit({ ...fields, by }), /ok=/);
  }
  const state = wizard.loadState(cdir);
  assert.equal(state.host.bound_by, '实施乙');
  assert.deepEqual(state.confirmations.map(c => c.by), Array(4).fill('实施乙'));
  assert.equal(state.sheets[0].by, '实施乙');
  const sheet = fs.readFileSync(path.join(cdir, state.sheets[0].file), 'utf8');
  assert.match(sheet, /确认人 \| 实施乙 \|/);
  assert.match(sheet, /签名：实施乙/);
  assert.equal(state.final.by, '实施乙');
  assert.equal(state.dismissed.by, '签收员');
});

test('Q21 散席拒签不删，重复散席不覆盖首条签名、归档与摘要', async t => {
  const { dir, cdir, agents, submit } = await wizardBoard(t);
  const before = new Map(fs.readdirSync(agents).map(name => [name, fs.readFileSync(path.join(agents, name))]));
  assert.ok(before.size > 0);
  wizard.bindHost(cdir, { kind: 'zcode', root: dir, agentsDir: agents, by: '甲' });
  for (const step of ['project', 'members', 'decision']) wizard.confirmStep(cdir, step, { by: '甲' });
  for (const { key } of wizard.sheetStages()) wizard.makeSheet(cdir, key, { by: '甲' });
  wizard.confirmStep(cdir, 'sheets', { by: '甲' });
  const { finalDir, manifestSha } = wizard.makeFinal(cdir);
  const recordFile = path.join(cdir, 'dismissed.json');
  for (const fields of [{}, { by: '实施乙' }, { by: '  ' }]) {
    assert.match(await submit({ act: 'dismiss', ...fields }), /err=/);
    for (const [name, bytes] of before) assert.deepEqual(fs.readFileSync(path.join(agents, name)), bytes);
    assert(!fs.existsSync(recordFile));
  }
  assert.match(await submit({ act: 'dismiss', by: ' 签收员 ', note: ' 核完 ' }), /ok=/);
  const first = wizard.loadState(cdir).dismissed;
  assert.equal(first.by, '签收员');
  assert.equal(first.note, '核完');
  assert.equal(first.removed.length, before.size);
  for (const row of first.removed) {
    const bytes = before.get(row.name + '.md');
    assert.equal(row.sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
    assert.deepEqual(fs.readFileSync(path.join(cdir, row.archived)), bytes);
    assert.deepEqual(fs.readFileSync(path.join(finalDir, '席位定义归档', row.name + '.md')), bytes);
  }
  assert.match(await submit({ act: 'dismiss', by: '裁定员' }), /ok=/);
  const log = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  assert.deepEqual(log.history, [first, wizard.loadState(cdir).dismissed]);
  assert.equal(log.history[1].by, '裁定员');
  assert.deepEqual(log.history[1].removed, []);
  assert.equal(verifyFinal(finalDir).ok, true);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(finalDir, 'manifest.json'))).digest('hex'), manifestSha);
});

test('Q21 终稿清单变动不得散席，原件保留', t => {
  const { dir, cdir, agents } = fixture(t);
  wizard.bindHost(cdir, { kind: 'zcode', root: dir, agentsDir: agents, by: '甲' });
  for (const step of ['project', 'members', 'decision']) wizard.confirmStep(cdir, step, { by: '甲' });
  for (const { key } of wizard.sheetStages()) wizard.makeSheet(cdir, key, { by: '甲' });
  wizard.confirmStep(cdir, 'sheets', { by: '甲' });
  const { finalDir } = wizard.makeFinal(cdir);
  const manifest = path.join(finalDir, 'manifest.json');
  const before = fs.readdirSync(agents);
  assert.ok(before.length > 0);
  fs.appendFileSync(manifest, ' ');
  assert.throws(() => wizard.dismiss(cdir, { by: '签收员' }), { code: 'E_WIZARD' });
  assert.deepEqual(fs.readdirSync(agents), before);
  assert(!fs.existsSync(path.join(cdir, 'dismissed.json')));
});

// 同一阶段重开确认单时，前一份仍是历史记录的原件。
test('Q13：连续生成同阶段确认单可逐张复核原文与摘要', (t) => {
  const { cdir, agents, dir } = fixture(t);
  wizard.bindHost(cdir, { kind: 'zcode', root: dir, agentsDir: agents, by: '甲' });
  for (const step of ['project', 'members', 'decision']) wizard.confirmStep(cdir, step, { by: '甲' });
  const first = wizard.makeSheet(cdir, 'freeze', { by: '甲', note: '第一次确认' });
  const original = fs.readFileSync(first.file);
  const second = wizard.makeSheet(cdir, 'freeze', { by: '乙', note: '再次确认' });
  assert.notEqual(first.rel, second.rel);
  assert.deepEqual(fs.readFileSync(first.file), original);
  assert.match(original.toString('utf8'), /第一次确认/);
  assert.match(fs.readFileSync(second.file, 'utf8'), /再次确认/);
  const history = wizard.loadState(cdir).sheets;
  assert.deepEqual(history.map(s => [s.file, s.by]), [[first.rel, '甲'], [second.rel, '乙']]);
  for (const s of history) {
    const data = fs.readFileSync(path.join(cdir, s.file));
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'), s.sha256);
  }
});

function p2Scene(t) {
  const ctx = fixture(t), { cdir, dir, agents } = ctx;
  wizard.bindHost(cdir, { kind: 'zcode', root: dir, agentsDir: agents, by: '甲' });
  for (const step of ['project', 'members', 'decision']) wizard.confirmStep(cdir, step, { by: '甲', note: dir, facts: { dir } });
  const sheet = wizard.makeSheet(cdir, 'freeze', { by: '核验员' });
  for (const { key } of wizard.sheetStages().slice(1)) wizard.makeSheet(cdir, key, { by: '核验员' });
  wizard.confirmStep(cdir, 'sheets', { by: '甲' });
  return { ...ctx, sheet };
}
const p2Sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
test('P2 终稿只收向导公开字段和原字节确认单', t => {
  const { cdir, agents, sheet } = p2Scene(t);
  const { finalDir, manifest } = wizard.makeFinal(cdir, { by: '甲' });
  for (const f of ['wizard.json', sheet.rel]) {
    assert.equal(manifest.files.find(x => x.path === f)?.sha256, p2Sha(path.join(finalDir, f)));
  }
  const evidence = JSON.parse(fs.readFileSync(path.join(finalDir, 'wizard.json')));
  assert.equal(evidence.host.bound_by, '甲');
  assert.deepEqual(Object.keys(evidence.host).sort(), ['bound_at', 'bound_by', 'kind']);
  assert(!JSON.stringify(evidence).includes(JSON.stringify(agents).slice(1, -1)));
  assert(evidence.confirmations.every(x => !('facts' in x || 'note' in x)));
  assert.equal(evidence.sheets[0].sha256, sheet.sha256);
  assert.equal(evidence.sheets[0].by, '核验员');
  assert.deepEqual(fs.readFileSync(path.join(finalDir, sheet.rel)), fs.readFileSync(sheet.file));
});
test('P2 确认单改字节、缺失、错人、重复、越界时保留原终稿', t => {
  const { cdir, sheet } = p2Scene(t);
  const { finalDir, manifestSha } = wizard.makeFinal(cdir);
  const bytes = fs.readFileSync(sheet.file), st = wizard.loadState(cdir);
  for (const change of [
    () => fs.appendFileSync(sheet.file, 'x'), () => fs.unlinkSync(sheet.file),
    s => { s.sheets[0].by = '其他人'; }, s => s.sheets.push(s.sheets[0]),
    s => { s.sheets[0].file = 'sheets/../packet.md'; },
    s => { s.host.bound_by = path.resolve('不合法署名'); },
  ]) {
    const copy = structuredClone(st);
    change(copy);
    wizard.saveState(cdir, copy);
    assert.throws(() => wizard.makeFinal(cdir), { code: 'E_FINAL' });
    assert.equal(p2Sha(path.join(finalDir, 'manifest.json')), manifestSha);
    fs.writeFileSync(sheet.file, bytes);
  }
});
test('P2 附注含本机目录的确认单不得打包', t => {
  const { cdir } = p2Scene(t);
  wizard.makeSheet(cdir, 'freeze', { by: '甲', note: '保存到 D:\\内部\\场次' });
  assert.throws(() => wizard.makeFinal(cdir), { code: 'E_FINAL' });
  assert(!fs.existsSync(path.join(cdir, 'final')));
});
test('P2 散席附录按次追加，命令复核关联且原终稿不变', t => {
  const { cdir, agents, env } = p2Scene(t);
  const { manifestSha, finalDir } = wizard.makeFinal(cdir);
  const verify = () => run(['verify-closure', cdir], env);
  assert.notEqual(verify().code, 0);
  wizard.dismiss(cdir, { by: '签收员', note: agents });
  const root = path.join(cdir, 'closure', manifestSha);
  const first = path.join(root, '1', 'manifest.json');
  const digest = p2Sha(first);
  const text = fs.readFileSync(path.join(root, '1', 'dismissed.json'), 'utf8');
  assert.equal(JSON.parse(text).by, '签收员');
  assert(!text.includes('agents_dir') && !text.includes('note'));
  wizard.dismiss(cdir, { by: '裁定员' });
  assert.equal(p2Sha(first), digest);
  const last = JSON.parse(fs.readFileSync(path.join(root, '2', 'manifest.json')));
  assert.equal(last.previous_sha256, digest);
  assert.equal(last.final_manifest_sha256, manifestSha);
  assert.equal(p2Sha(path.join(finalDir, 'manifest.json')), manifestSha);
  assert.equal(verify().code, 0);
  for (const f of [first, path.join(root, '2', 'dismissed.json'), path.join(finalDir, 'wizard.json')]) {
    const original = fs.readFileSync(f);
    fs.appendFileSync(f, ' ');
    assert.notEqual(verify().code, 0);
    fs.writeFileSync(f, original);
  }
  fs.unlinkSync(path.join(root, '2', 'manifest.json'));
  assert.notEqual(verify().code, 0);
  assert.throws(() => wizard.dismiss(cdir, { by: '裁定员' }), { code: 'E_FINAL' });
});
test('P2 附录目标已占用时保留所有席位', t => {
  const { cdir, agents } = p2Scene(t);
  const { manifestSha } = wizard.makeFinal(cdir);
  const before = fs.readdirSync(agents);
  fs.mkdirSync(path.join(cdir, 'closure', manifestSha, '1'), { recursive: true });
  assert.throws(() => wizard.dismiss(cdir, { by: '签收员' }), { code: 'E_FINAL' });
  assert.deepEqual(fs.readdirSync(agents), before);
});

test('P2 清席前复核原终稿全部文件，记录与历史首尾一致', t => {
  const { cdir, agents } = p2Scene(t);
  const { finalDir } = wizard.makeFinal(cdir);
  const original = fs.readdirSync(agents);
  const file = path.join(finalDir, 'wizard.json'), saved = fs.readFileSync(file);
  fs.appendFileSync(file, ' ');
  assert.throws(() => cleanForTest(cdir, agents), { code: 'E_FINAL' });
  assert.deepEqual(fs.readdirSync(agents), original);
  fs.writeFileSync(file, saved);
  cleanForTest(cdir, agents);
  const log = path.join(cdir, 'dismissed.json');
  const changed = JSON.parse(fs.readFileSync(log));
  changed.by = '裁定员';
  fs.writeFileSync(log, JSON.stringify(changed));
  assert.throws(() => cleanForTest(cdir, agents), { code: 'E_FINAL' });
});
import { cleanSeats as cleanP2 } from './lib/seat.mjs';
function cleanForTest(cdir, agents) { return cleanP2(cdir, { agentsDir: agents, by: '签收员' }); }

test('P2 定稿前的清席记录以脱敏历史纳入原清单', t => {
  const { cdir, agents } = p2Scene(t);
  cleanForTest(cdir, agents);
  const { manifest, finalDir } = wizard.makeFinal(cdir);
  const saved = path.join(finalDir, 'dismissed.json');
  assert(manifest.files.some(f => f.path === 'dismissed.json' && f.sha256 === p2Sha(saved)));
  const history = JSON.parse(fs.readFileSync(saved)).history;
  assert.equal(history[0].by, '签收员');
  assert(!('agents_dir' in history[0]));
  assert(history[0].removed.length > 0);
});
