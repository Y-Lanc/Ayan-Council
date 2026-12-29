// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 2.1 满血处理层（mode: work）：卡校验 / 直调落盘 / 预算双闸 / 重跑不覆盖 / 目录隔离 / 汇报可扫。
// 全部离线：用 COUNCIL_FAKE_MODEL 假响应，不烧真线路。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateCard, runCard, listReports, CAP_TOKENS } from './lib/work.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'council-work-'));
const rmQuiet = (p) => { for (let i = 0; i < 6; i++) { try { fs.rmSync(p, { recursive: true, force: true }); return; } catch { Atomics.wait(new Int32Array(4), 0, 0, 80); } } };
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const codeOf = (fn) => { try { fn(); return null; } catch (e) { return e.code ?? e.name; } };

function fixture(t, { budget = {}, seat = {}, urgent = false } = {}) {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  const mat = path.join(dir, 'a.md');
  fs.writeFileSync(mat, '# 材料 A\n\n第一行\n', 'utf8');
  const card = {
    id: 'W01',
    question: '这份材料说明什么？',
    materials: [{ path: 'a.md', sha256: sha(mat), bytes: fs.statSync(mat).size }],
    deliverable: { kind: 'conclusion+basis+unknowns+next' },
    budget: { max_tokens: 200000, max_cny: 2, ...budget },
    seat: { name: 'ds', provider: 'official', provider_model: 'deepseek/deepseek-flash', ...seat },
    urgent,
    created_by: '实施甲',
    created_at: new Date().toISOString(),
  };
  return { dir, card };
}

const FAKE = JSON.stringify({
  'deepseek/deepseek-flash': '{"conclusion":"材料写的是 A 的第一行","basis":[{"path":"a.md","sha256":"__SHA__","lines":"1-2"}],"unknowns":[],"next":"不用下一步"}',
});

test('WK1（卡校验）：缺字段 / 材料漂移 / 超预算 / 中转线路 各自拒收', (t) => {
  const { dir, card } = fixture(t);
  // 缺 question
  assert.equal(codeOf(() => validateCard({ ...card, question: '' }, { baseDir: dir })), 'E_CARD_INVALID');
  // 材料改了 → 漂移
  fs.appendFileSync(path.join(dir, 'a.md'), '多一行\n');
  assert.equal(codeOf(() => validateCard(card, { baseDir: dir })), 'E_MATERIAL_DRIFT');
  fs.writeFileSync(path.join(dir, 'a.md'), '# 材料 A\n\n第一行\n', 'utf8');
  // 超预算
  const over = { ...card, budget: { max_tokens: CAP_TOKENS + 1, max_cny: 2 } };
  assert.equal(codeOf(() => validateCard(over, { baseDir: dir })), 'E_BUDGET_OVER_CAP');
  const overCny = { ...card, budget: { max_tokens: 1000, max_cny: 3 } };
  assert.equal(codeOf(() => validateCard(overCny, { baseDir: dir })), 'E_BUDGET_OVER_CAP');
  // 中转
  const relay = { ...card, seat: { ...card.seat, provider: 'relay' } };
  assert.equal(codeOf(() => validateCard(relay, { baseDir: dir })), 'E_ROUTE_RELAY');
});

test('WK2（正常跑）：产物形状四件齐、basis 指回材料、落 reports/ 一对文件', async (t) => {
  const { dir, card } = fixture(t);
  const prev = process.env.COUNCIL_FAKE_MODEL;
  process.env.COUNCIL_FAKE_MODEL = FAKE.replace('__SHA__', card.materials[0].sha256);
  t.after(() => { if (prev === undefined) delete process.env.COUNCIL_FAKE_MODEL; else process.env.COUNCIL_FAKE_MODEL = prev; });
  const r = await runCard(card, { root: dir, baseDir: dir });
  assert.equal(r.report.id, 'W01');
  assert.equal(r.report.seat, 'ds');
  assert.ok(r.report.conclusion.length > 0);
  assert.equal(r.report.basis[0].path, 'a.md');
  assert.deepEqual(r.report.unknowns, []);
  assert.equal(typeof r.report.next, 'string');
  assert.equal(r.report.budget.exceeded, false);
  assert.ok(fs.existsSync(r.jsonFile));
  assert.ok(fs.existsSync(r.mdFile));
  // 目录隔离：只写 reports/
  assert.ok(fs.existsSync(path.join(dir, 'reports')));
  assert.ok(!fs.existsSync(path.join(dir, 'votes')));
  assert.ok(!fs.existsSync(path.join(dir, 'work')));
  // 汇报可扫
  const rows = listReports(dir);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'W01');
});

test('WK3（预算闸）：超 tokens 就停——exceeded=true、留 partial、unknowns 注明预算用尽、不自动加', async (t) => {
  const { dir, card } = fixture(t, { budget: { max_tokens: 5, max_cny: 2 } });
  const prev = process.env.COUNCIL_FAKE_MODEL;
  process.env.COUNCIL_FAKE_MODEL = FAKE.replace('__SHA__', card.materials[0].sha256);
  t.after(() => { if (prev === undefined) delete process.env.COUNCIL_FAKE_MODEL; else process.env.COUNCIL_FAKE_MODEL = prev; });
  const r = await runCard(card, { root: dir, baseDir: dir });
  assert.equal(r.report.budget.exceeded, true);
  assert.ok(r.report.unknowns.some((u) => u.includes('预算用尽')), JSON.stringify(r.report.unknowns));
  // 报告照写（partial），任务停住
  assert.ok(fs.existsSync(r.jsonFile));
});

test('WK4（重跑不覆盖）：同一席第二次出 -v2，第一份一字节不动', async (t) => {
  const { dir, card } = fixture(t);
  const prev = process.env.COUNCIL_FAKE_MODEL;
  process.env.COUNCIL_FAKE_MODEL = FAKE.replace('__SHA__', card.materials[0].sha256);
  t.after(() => { if (prev === undefined) delete process.env.COUNCIL_FAKE_MODEL; else process.env.COUNCIL_FAKE_MODEL = prev; });
  const r1 = await runCard(card, { root: dir, baseDir: dir });
  const before = fs.readFileSync(r1.jsonFile, 'utf8');
  const r2 = await runCard(card, { root: dir, baseDir: dir });
  assert.notEqual(r2.jsonFile, r1.jsonFile);
  assert.match(path.basename(r2.jsonFile), /-v2\.json$/);
  assert.equal(fs.readFileSync(r1.jsonFile, 'utf8'), before, '第一份不许被覆盖');
  assert.equal(listReports(dir).length, 2);
});

test('WK5（形状闸）：模型产出不是 JSON → partial 落盘并写进 unknowns，不静默当成功', async (t) => {
  const { dir, card } = fixture(t);
  const prev = process.env.COUNCIL_FAKE_MODEL;
  process.env.COUNCIL_FAKE_MODEL = JSON.stringify({ 'deepseek/deepseek-flash': '这不是 JSON，只是一段话。' });
  t.after(() => { if (prev === undefined) delete process.env.COUNCIL_FAKE_MODEL; else process.env.COUNCIL_FAKE_MODEL = prev; });
  const r = await runCard(card, { root: dir, baseDir: dir });
  assert.ok(r.shapeError);
  assert.ok(r.report.unknowns.some((u) => u.includes('产出形状不合格')));
  assert.ok(fs.existsSync(r.jsonFile), 'partial 也要落盘');
});

test('WK6（urgent 透传）：卡上 urgent=true → 报告带 urgent，汇报层据此才叫醒', async (t) => {
  const { dir, card } = fixture(t, { urgent: true });
  const prev = process.env.COUNCIL_FAKE_MODEL;
  process.env.COUNCIL_FAKE_MODEL = FAKE.replace('__SHA__', card.materials[0].sha256);
  t.after(() => { if (prev === undefined) delete process.env.COUNCIL_FAKE_MODEL; else process.env.COUNCIL_FAKE_MODEL = prev; });
  await runCard(card, { root: dir, baseDir: dir });
  const rows = listReports(dir);
  assert.equal(rows[0].urgent, true);
});

test('WK7（空材料卡）：提示词要求 basis 为空数组；回空数组通过，回非空即拒', async (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  const card = {
    id: 'W02', question: '不需要材料，直接说结论', materials: [],
    deliverable: { kind: 'conclusion+basis+unknowns+next' },
    budget: { max_tokens: 100000, max_cny: 2 },
    seat: { name: 'ds', provider: 'official', provider_model: 'deepseek/deepseek-flash' },
    urgent: false,
  };
  const prev = process.env.COUNCIL_FAKE_MODEL;
  process.env.COUNCIL_FAKE_MODEL = JSON.stringify({ 'deepseek/deepseek-flash': '{"conclusion":"ok","basis":[],"unknowns":[],"next":"无"}' });
  t.after(() => { if (prev === undefined) delete process.env.COUNCIL_FAKE_MODEL; else process.env.COUNCIL_FAKE_MODEL = prev; });
  const r = await runCard(card, { root: dir, baseDir: dir });
  assert.equal(r.shapeError, null);
  assert.deepEqual(r.report.basis, []);
  // 模型硬给一条 basis → 拒
  process.env.COUNCIL_FAKE_MODEL = JSON.stringify({ 'deepseek/deepseek-flash': '{"conclusion":"ok","basis":[{"path":"x","sha256":"y"}],"unknowns":[],"next":"无"}' });
  const r2 = await runCard({ ...card, id: 'W03' }, { root: dir, baseDir: dir });
  assert.ok(r2.shapeError && r2.shapeError.includes('没有材料'));
});

test('WK8（命名与席名）：报告按 <卡号>-<席>；席名带斜杠之类直接拒', async (t) => {
  const { dir, card } = fixture(t);
  assert.equal(codeOf(() => validateCard({ ...card, seat: { ...card.seat, name: '../evil' } }, { baseDir: dir })), 'E_CARD_INVALID');
  const prev = process.env.COUNCIL_FAKE_MODEL;
  process.env.COUNCIL_FAKE_MODEL = FAKE.replace('__SHA__', card.materials[0].sha256);
  t.after(() => { if (prev === undefined) delete process.env.COUNCIL_FAKE_MODEL; else process.env.COUNCIL_FAKE_MODEL = prev; });
  const r = await runCard(card, { root: dir, baseDir: dir });
  assert.match(path.basename(r.jsonFile), /^W01-ds\.json$/);
  const r2 = await runCard(card, { root: dir, baseDir: dir });
  assert.match(path.basename(r2.jsonFile), /^W01-ds-v2\.json$/);
});

test('WK9（预算口径）：报告带单价与 estimate；账本记 planned/actual', async (t) => {
  const { dir, card } = fixture(t);
  const prev = process.env.COUNCIL_FAKE_MODEL;
  process.env.COUNCIL_FAKE_MODEL = FAKE.replace('__SHA__', card.materials[0].sha256);
  t.after(() => { if (prev === undefined) delete process.env.COUNCIL_FAKE_MODEL; else process.env.COUNCIL_FAKE_MODEL = prev; });
  const r = await runCard(card, { root: dir, baseDir: dir });
  assert.equal(r.report.usage.pricing, 'estimate');
  assert.ok(Number(r.report.usage.cny_per_1k) > 0);
  const led = JSON.parse(fs.readFileSync(path.join(dir, 'reports', '_budget.json'), 'utf8'));
  assert.ok(led.planned_cny >= 2);
  assert.ok(led.actual_cny >= 0);
  assert.ok(Number.isFinite(led.tokens));
});

test('WK10（席名必填）：不写 seat.name 直接拒——不再回落到 provider_model 拼出带斜杠的路径', (t) => {
  const { dir, card } = fixture(t);
  const noName = { ...card, seat: { provider: 'official', provider_model: 'deepseek/deepseek-flash' } };
  assert.equal(codeOf(() => validateCard(noName, { baseDir: dir })), 'E_CARD_INVALID');
});
