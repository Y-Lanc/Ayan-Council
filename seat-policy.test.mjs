// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// All routes and credentials below are synthetic. No service is contacted.
const top = fs.mkdtempSync(path.join(os.tmpdir(), '退役线路-'));
const routes = path.join(top, 'lines.json');
const setRoutes = (lines = {}) => fs.writeFileSync(routes, JSON.stringify(lines));
const names = ['COUNCIL_LINES', 'COUNCIL_PROVIDER_CONFIG', 'COUNCIL_FAKE_MODEL', 'COUNCIL_DROP_ROOT'];
const saved = names.map(k => process.env[k]);
Object.assign(process.env, { COUNCIL_LINES: routes, COUNCIL_PROVIDER_CONFIG: path.join(top, 'empty.json'),
  COUNCIL_FAKE_MODEL: '{}', COUNCIL_DROP_ROOT: path.join(top, 'drop') });
setRoutes();
test.after(() => {
  names.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 4 });
});
const { freeze } = await import('./lib/roster.mjs');
const { openSeats } = await import('./lib/seat.mjs');
const { openReview } = await import('./lib/pipeline.mjs');
const { substitute } = await import('./lib/substitute.mjs');
const { tick } = await import('./lib/trigger.mjs');
const { validateCard } = await import('./lib/work.mjs');
const { createWork, transition, readWork } = await import('./lib/taskflow.mjs');
const { routeClassOf, loadCouncil } = await import('./lib/validate.mjs');
const { excludedEndpoint, excludedModel, excludedLine } = await import('./lib/seat-policy.mjs');
const { resolveProvider, linesSummary, callModel, assertActiveSeat } = await import('./lib/providers.mjs');

const old = 'ark-plan/test-model';
const addr = 'https://ark.cn-beijing.volces.com/api/coding/v3';
const blocked = fn => assert.throws(fn, { code: 'E_ROUTE_EXCLUDED' });

function packet({ model = 'deepseek/one', key = 'fixture/one', mapped = 'deepseek/one',
  backup = 'zhipu-open/two', mappedBackup = 'zhipu-open/two' } = {}) {
  const dir = fs.mkdtempSync(path.join(top, 'sample-'));
  const source = path.join(dir, 'packet.md');
  const rosterFile = path.join(dir, 'map.json');
  fs.writeFileSync(source, [
    '---', 'id: council-sample', 'mode: evaluate', 'privacy: 官方', 'question: 核对交付', 'rounds: 2',
    'threshold: "1/1"', 'created: 2026-12-25T00:00+08:00', 'seats:',
    '  - seat: aa', '    model_key: ' + key, '    provider_model: ' + model, '    route: direct', '    standing: true',
    'backup:', '  - for: aa', '    model_key: fixture/two', '    provider_model: ' + backup, '---', '只用示例材料。',
  ].join('\n'));
  fs.writeFileSync(rosterFile, JSON.stringify({ [key]: { direct: mapped }, 'fixture/two': { direct: mappedBackup } }));
  return { dir, council: path.join(dir, 'council-sample'), start: () => freeze(source, { rosterFile, by: '签收员' }) };
}

test('R01 退役线路在活动名单不可见，额外前缀不能重新打开。近似名称不误伤', () => {
  for (const id of [old, 'ARK-PLAN/x', 'ark/x', 'volcengine/model', 'direct/doubao-x', '火山引擎/aa', 'direct/ark-code-latest']) {
    assert.ok(excludedModel(id), id);
    assert.equal(routeClassOf(id, { direct: ['ark-plan/', 'volcengine/'] }), null);
  }
  for (const host of [addr, 'https://ARK.CN-BEIJING.VOLCES.COM.:443/api/v3', 'console.volcengine.com']) assert.ok(excludedEndpoint(host));
  for (const id of ['deepseek/benchmark', 'openai/mark', 'ollama/arkanoid', 'direct/kimi']) assert.equal(excludedModel(id), false);
  assert.equal(excludedEndpoint('https://notvolces.com'), false);
  assert.equal(routeClassOf('deepseek/one'), 'direct');
});

test('R02 新冻结检查议题正席、备席、稳定名与本机映射。拒绝时不建会场', () => {
  for (const change of [{ model: old }, { key: old }, { mapped: old }, { backup: old }, { mappedBackup: old }]) {
    const f = packet(change);
    blocked(f.start);
    assert.equal(fs.existsSync(f.council), false);
  }
  const active = packet();
  assert.equal(active.start().councilDir, active.council);
});

test('R03 历史名册可读。禁止重开停用席、选停用替补、邀请停用审核员和自动触发', async () => {
  const x = packet();
  x.start();
  const roster = path.join(x.council, 'roster.json');
  const body = JSON.parse(fs.readFileSync(roster));
  body.seats.aa.provider_model = old;
  body.backup[0].provider_model = old;
  fs.writeFileSync(roster, JSON.stringify(body));
  const raw = fs.readFileSync(roster);
  assert.equal(loadCouncil(x.council).roster.seats.aa.provider_model, old);
  const host = path.join(x.council, 'host.json');
  const before = fs.readFileSync(host);
  for (const mode of ['host', 'direct']) blocked(() => openSeats(x.council, { round: 1, mode, agentsDir: path.join(x.dir, 'agents') }));
  blocked(() => substitute(x.council, { seat: 'aa', reason: '检查替补' }));
  assert.equal(fs.existsSync(path.join(x.council, 'substitutions.json')), false);
  assert.deepEqual(fs.readFileSync(host), before);
  fs.writeFileSync(path.join(x.council, 'tally.json'), '{}\n');
  for (const mode of ['host', 'direct']) blocked(() => openReview(x.council, { model: old, mode }));
  const log = [];
  const actions = await tick(x.dir, { reviewModel: old, log: s => log.push(s) });
  assert.equal(actions.some(a => a.event === 'E1' || a.event === 'E3'), false);
  assert.ok(log.some(s => s.includes('停用席位')));
  assert.ok(log.some(s => s.includes('停用审核席')));
  assert.deepEqual(fs.readFileSync(roster), raw);
  assert.equal(fs.existsSync(path.join(x.council, 'review.json')), false);
});

test('R04 工作单和任务卡排除旧线路。配置在批卡后指向停用服务也不得派发', () => {
  const root = fs.mkdtempSync(path.join(top, 'card-'));
  const draft = { id: 'W1', status: 'draft', council: '例', question: '核验', created_at: '2026-12-26T12:00:00Z', created_by: '制卡员',
    seat: { name: 'ds', provider: 'official', provider_model: old }, materials: [], budget: { max_cny: 1, max_tokens: 1000 },
    deliverable: { kind: 'conclusion+basis+unknowns+next' }, verify_commands: [] };
  blocked(() => validateCard(draft, { baseDir: root }));
  blocked(() => createWork(root, draft));
  draft.seat.provider_model = 'deepseek/one';
  createWork(root, draft);
  transition(root, draft.id, 'approved', { by: '复核甲' });
  try {
    setRoutes({ 'deepseek/one': { baseUrl: addr } });
    blocked(() => transition(root, draft.id, 'dispatched', { by: '复核甲' }));
    assert.equal(readWork(root, draft.id).card.status, 'approved');
    assert.equal(fs.existsSync(path.join(root, 'work', '.budget-daily.json')), false);
  } finally { setRoutes(); }
});

test('R05 别名、隐藏的实际地址和旧配置回落均在取凭据前拒绝，无自动改线', async () => {
  const aliases = { 'deepseek/one': { baseUrl: addr }, 'direct/custom': { provider: 'ark-plan' },
    'direct/plain': { model: 'doubao-1.5-pro' }, _routePrefixes: { direct: ['ark-plan/'] } };
  try {
    setRoutes(aliases);
    for (const key of [old, 'deepseek/one', 'direct/custom', 'direct/plain']) {
      blocked(() => resolveProvider(key, { rules: [] }));
      await assert.rejects(callModel({ providerModel: key }), { code: 'E_ROUTE_EXCLUDED' });
    }
    const f = packet();
    blocked(f.start);
    const named = { id: 'ark-plan', config: { api: { baseUrl: 'https://other.example.invalid' }, modelOrder: ['same'] } };
    blocked(() => resolveProvider('direct/same', { rules: [named] }));
    const rules = [addr, 'https://safe.example.invalid'].map(baseUrl => ({ config: { api: { baseUrl }, modelOrder: ['same'] } }));
    blocked(() => resolveProvider('direct/same', { rules }));
    assert.deepEqual(linesSummary({ rules }), ['example']);
    assert.equal((await callModel({ providerModel: 'direct/example' })).fake, true);
  } finally { setRoutes(); }
});

test('R06 按请求客户端实际解析的主机识别停用地址，拒绝代号、隐式回落和假响应', async () => {
  const key = 'deepseek/one';
  const samples = [
    'https:\\ark.cn-beijing.volces.com\\api\\v3',
    'https:\\\\ark.cn-beijing.volces.com\\api\\v3',
    'https:/ark.cn-beijing.volces.com/api/v3',
    'https:\\\\api.doubao.com\\v1',
    'https:api.doubao.com/v1',
    'HttpS:\t/A%50I.DOUbao.COM.:443/v1',
    'https://safe.example.invalid@ark.cn-beijing.volces.com./api/v3',
    'https://console.volcengine。com/api/v3',
  ];
  try {
    for (const baseUrl of samples) {
      for (const api of ['/chat/completions', '/v1/messages']) {
        const host = new URL(baseUrl + api).hostname;
        assert.match(host, /(?:^|\.)(?:volces|doubao|volcengine)\.com\.?$/i, baseUrl);
      }
      assert.equal(excludedEndpoint(baseUrl), true, baseUrl);
      assert.equal(excludedLine(key, { api: { baseUrl } }), true, baseUrl);
      setRoutes({ [key]: { baseUrl } });
      blocked(() => assertActiveSeat(key));
      blocked(() => resolveProvider(key, { rules: [] }));
      await assert.rejects(callModel({ providerModel: key }), { code: 'E_ROUTE_EXCLUDED' });
      const rules = [{ id: 'direct', config: { api: { baseUrl }, modelOrder: ['two'] } }];
      blocked(() => resolveProvider('direct/two', { rules }));
    }
    for (const baseUrl of ['//console.volcengine.com:443', 'api.doubao.com:443/v1', [addr]]) {
      assert.equal(excludedEndpoint(baseUrl), true, String(baseUrl));
      blocked(() => assertActiveSeat(key, null, { [key]: { baseUrl } }));
    }
    for (const baseUrl of ['https://volces.com.example.invalid', 'http://127.0.0.1:11434/v1',
      'https://example.invalid/ark.cn-beijing.volces.com', 'https://notvolces.com', 'https://api.deepseek.com',
      'https://api.doubao.com@ok.example.invalid/v1', 'https://open.bigmodel.cn/api/paas/v4']) {
      assert.equal(excludedEndpoint(baseUrl), false, baseUrl);
      setRoutes({ [key]: { baseUrl } });
      assert.equal(resolveProvider(key, { rules: [] }).baseUrl, baseUrl);
    }
  } finally { setRoutes(); }
});

test('R07 常见英文别名、全角字形和不可见格式字符不能恢复停用席位', () => {
  for (const id of ['volcano/deepseek-v3', 'volcano-engine/deepseek-v3', 'volcano_engine/model',
    'ar\u200bk-plan/x', 'vo\u200blcengine/x', 'ＤＯＵＢＡＯ／x', '火\u2060山/one', 'arkCodingPlan/example']) {
    assert.ok(excludedModel(id), id);
    blocked(() => assertActiveSeat(id, null, {}));
  }
  for (const id of ['desktop/lark', 'direct/arkanoid', 'example/volcanology', 'direct/volcanos']) {
    assert.equal(excludedModel(id), false, id);
  }
});
