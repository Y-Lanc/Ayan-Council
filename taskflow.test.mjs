// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 1B 派活层：卡校验 / 沙箱目录 / 状态机与批准人 / 验收执行 / 产物回收。
// 依据签收员《1B验收项草案-v4》：一条一用例，反例必须挂。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  validateTaskCard, loadTaskCard, createWork, transition, runVerify, collectResult, listWorks, readWork, inspectScript, approveScript, APPROVERS, verifyJournal, unlock,
} from './lib/taskflow.mjs';
import { validateCard, runCard, CAP_TOKENS, CAP_CNY, DAY_CAP_CNY } from './lib/work.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'council-task-'));
const rmQuiet = (p) => { for (let i = 0; i < 6; i++) { try { fs.rmSync(p, { recursive: true, force: true }); return; } catch { Atomics.wait(new Int32Array(4), 0, 0, 80); } } };
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const codeOf = (fn) => { try { fn(); return null; } catch (e) { return e.code ?? e.name; } };

function fixture(t, over = {}) {
  const root = tmp();
  t.after(() => rmQuiet(root));
  const mat = path.join(root, 'a.md');
  fs.writeFileSync(mat, '# A\n第一行\n', 'utf8');
  const card = {
    id: 'T01', council: 'demo-council', status: 'draft', created_at: '2026-12-26T00:00:00Z',
    question: '这份材料说明什么？',
    materials: [{ path: 'a.md', sha256: sha(mat), bytes: fs.statSync(mat).size }],
    deliverable: { kind: 'conclusion+basis+unknowns+next' },
    budget: { max_tokens: 200000, max_cny: 2 },
    seat: { name: 'ds', provider: 'official', provider_model: 'deepseek/deepseek-flash' },
    verify_commands: [],
    created_by: '实施甲',
    ...over,
  };
  return { root, card };
}

function demoFiles(root, id, conclusion = 'x') {
  const out = path.join(root, 'work', id, 'out');
  fs.writeFileSync(path.join(out, 'conclusion.md'), conclusion + '\n');
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({
    conclusion, basis: [{ path: 'a.md', sha256: sha(path.join(root, 'a.md')), lines: '1-2' }], unknowns: [], next: '核对',
  }));
}

function receive(root, id) {
  demoFiles(root, id);
  collectResult(root, id);
  assert.equal(readWork(root, id).card.status, 'collected');
}

test('H1（卡校验）：缺字段 / 超预算 / 中转 / 材料漂移 / 席名非法 各自拒收', (t) => {
  const { root, card } = fixture(t);
  assert.equal(codeOf(() => validateTaskCard({ ...card, id: '../x' }, { baseDir: root })), 'E_CARD_INVALID');
  assert.equal(codeOf(() => validateTaskCard({ ...card, budget: { max_tokens: 500000, max_cny: 1 } }, { baseDir: root })), 'E_BUDGET_OVER_CAP');
  assert.equal(codeOf(() => validateTaskCard({ ...card, budget: { max_tokens: 1000, max_cny: 3 } }, { baseDir: root })), 'E_BUDGET_OVER_CAP');
  assert.equal(codeOf(() => validateTaskCard({ ...card, seat: { ...card.seat, provider: 'relay' } }, { baseDir: root })), 'E_ROUTE_RELAY');
  assert.equal(codeOf(() => validateTaskCard({ ...card, seat: { ...card.seat, name: 'a/b' } }, { baseDir: root })), 'E_CARD_INVALID');
  fs.appendFileSync(path.join(root, 'a.md'), 'x\n');
  assert.equal(codeOf(() => validateTaskCard(card, { baseDir: root })), 'E_MATERIAL_DRIFT');
});

test('H2（沙箱）：一卡一目录、材料进只读区、journal 有 created；重号拒', (t) => {
  const { root, card } = fixture(t);
  const r = createWork(root, card);
  assert.ok(fs.existsSync(path.join(r.dir, 'out')));
  assert.ok(fs.existsSync(path.join(r.dir, 'readonly-materials', 'a.md')));
  const j = fs.readFileSync(r.journalFile, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(j[0].kind, 'created');
  assert.equal(codeOf(() => createWork(root, card)), 'E_CARD_INVALID', '重号不覆盖');
  assert.ok(!fs.existsSync(path.join(root, 'reports')), '1B 不写 reports/');
});

test('H3（批准人）：发卡人不能批自己的卡；非批准人拒；派活人不能自批落地', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  assert.equal(codeOf(() => transition(root, 'T01', 'approved', { by: '实施甲' })), 'E_NEED_APPROVAL', '发卡人自批拒');
  assert.equal(codeOf(() => transition(root, 'T01', 'approved', { by: '路人' })), 'E_NEED_APPROVAL', '非批准人拒');
  assert.equal(transition(root, 'T01', 'approved', { by: '复核甲' }), 'approved');
  assert.equal(transition(root, 'T01', 'dispatched', { by: '复核甲' }), 'dispatched');
  // 走到 verified 再试自批落地：派活人（=批卡人）自己拒；非批准人（发卡人）也拒
  assert.equal(codeOf(() => transition(root, 'T01', 'collected', { by: 'system' })), 'E_STATE');
  receive(root, 'T01');
  assert.equal(codeOf(() => transition(root, 'T01', 'verified', { by: 'system' })), 'E_STATE');
  assert.ok(runVerify(root, 'T01').ok);
  assert.equal(codeOf(() => transition(root, 'T01', 'applied', { by: '复核甲' })), 'E_NEED_APPLY_APPROVAL', '派活人不能自批落地');
  assert.equal(codeOf(() => transition(root, 'T01', 'applied', { by: '实施甲' })), 'E_NEED_APPLY_APPROVAL', '非批准人不能批落地');
  assert.equal(transition(root, 'T01', 'applied', { by: '复核乙' }), 'applied');
  assert.equal(codeOf(() => transition(root, 'T01', 'dispatched', { by: '复核甲' })), 'E_STATE', 'applied 是终态');
});

test('H4（验收命令）：收件后空命令可 verified；非 0 → rejected；卡内 node 脚本要 A2 批准', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'dispatched', { by: '复核甲' });
  assert.equal(codeOf(() => runVerify(root, 'T01')), 'E_STATE', '没有收件不能验收');
  receive(root, 'T01');
  const empty = runVerify(root, 'T01');
  assert.equal(empty.ok, true);
  assert.equal(readWork(root, 'T01').card.status, 'verified');

  // 非 0 退出 → rejected
  const c2 = { ...card, id: 'T02', verify_commands: [['node', '-e', 'process.exit(2)']] };
  assert.equal(codeOf(() => createWork(root, c2)), 'E_CMD_DENIED', 'node -e 在卡校验就被拒');
  const c3 = { ...card, id: 'T03', verify_commands: [['node', 'fail.js']] };
  createWork(root, c3);
  // 验收命令的 cwd 是 work/<卡号>/out：脚本放那里（签收员 P3：按 spawn 的 cwd 解）
  fs.writeFileSync(path.join(root, 'work', 'T03', 'out', 'fail.js'), 'process.exit(3)\n');
  // 未派活即验收 → E_STATE。派发后仍须单独批准收到的实际脚本。
  assert.equal(codeOf(() => runVerify(root, 'T03')), 'E_STATE');
  transition(root, 'T03', 'approved', { by: '复核甲' });
  assert.equal(codeOf(() => transition(root, 'T03', 'dispatched', { by: '复核甲' })), 'E_STATE', '预放脚本不能冒充本次交件');
  const script = path.join(root, 'work', 'T03', 'out', 'fail.js');
  const sample = fs.readFileSync(script);
  fs.unlinkSync(script);
  transition(root, 'T03', 'dispatched', { by: '复核甲' });
  fs.writeFileSync(script, sample);
  receive(root, 'T03');
  assert.equal(codeOf(() => runVerify(root, 'T03')), 'E_NEED_APPLY_APPROVAL');
  const { sha256 } = inspectScript(root, 'T03', 0);
  approveScript(root, 'T03', { index: 0, by: '复核乙', sha256 });
  const r3 = runVerify(root, 'T03');
  assert.equal(r3.results[0].status, 3);
  assert.equal(r3.ok, false);
  assert.equal(readWork(root, 'T03').card.status, 'rejected');
  const failedReport = fs.readFileSync(path.join(root, 'work', 'T03', 'report.md'), 'utf8');
  assert.match(failedReport, /验收未通过.*exit=3.*journal\.jsonl 第 \d+ 条/);
  assert(failedReport.includes(r3.results[0].output_sha256));
  assert.match(failedReport, /退回原因.*fail\.js/);
});

test('H5（产物回收）：形状齐全才 collected；basis 指到材料外拒', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'dispatched', { by: '复核甲' });
  demoFiles(root, 'T01', '材料说明 A');
  const out = path.join(root, 'work', 'T01', 'out');
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({
    conclusion: '材料说明 A', basis: [{ path: 'a.md', sha256: card.materials[0].sha256, lines: '1-2' }], unknowns: [], next: '无',
  }), 'utf8');
  const res = collectResult(root, 'T01');
  assert.equal(res.conclusion, '材料说明 A');
  assert.equal(readWork(root, 'T01').card.status, 'collected');
  // 指到材料外
  const c2 = { ...card, id: 'T02' };
  createWork(root, c2);
  transition(root, 'T02', 'approved', { by: '复核甲' });
  transition(root, 'T02', 'dispatched', { by: '复核甲' });
  demoFiles(root, 'T02');
  fs.writeFileSync(path.join(root, 'work', 'T02', 'out', 'result.json'), JSON.stringify({
    conclusion: 'x', basis: [{ path: '../evil.md', sha256: card.materials[0].sha256, lines: 1 }], unknowns: [], next: '',
  }), 'utf8');
  assert.equal(codeOf(() => collectResult(root, 'T02')), 'E_RESULT_SHAPE');
  assert.equal(readWork(root, 'T02').card.status, 'dispatched', '拒收不改状态');
  // 列表
  assert.deepEqual(listWorks(root).map((w) => w.id), ['T01', 'T02']);
});

test('H6（满血审查 P1）：id 为点点 / 绝对路径材料 / 缺 created_by / 签收员（AI 名）不能批', (t) => {
  const { root, card } = fixture(t);
  assert.equal(codeOf(() => validateTaskCard({ ...card, id: '..' }, { baseDir: root })), 'E_CARD_INVALID', 'id=.. 拒');
  assert.equal(codeOf(() => validateTaskCard({ ...card, materials: [{ path: '/etc/passwd', sha256: 'x' }] }, { baseDir: root })), 'E_CARD_INVALID', '绝对路径材料拒');
  assert.equal(codeOf(() => validateTaskCard({ ...card, created_by: '' }, { baseDir: root })), 'E_CARD_INVALID', 'created_by 必填');
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  assert.ok(!APPROVERS.has('签收员'), 'APPROVERS 不含签收员（AI 席位名）');
  assert.equal(codeOf(() => transition(root, 'T01', 'dispatched', { by: '签收员' })), 'E_NEED_APPROVAL', '签收员不能派活（A2 批准人）');
  assert.equal(codeOf(() => { const c = { ...card, id: 'T09' }; createWork(root, c); transition(root, 'T09', 'approved', { by: '签收员' }); }), 'E_NEED_APPROVAL', '签收员不能当批准人');
});

test('H7（满血审查下半）：verified 卡不能重跑验收；basis 的 sha256 必须与材料一致', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'dispatched', { by: '复核甲' });
  receive(root, 'T01');
  const r1 = runVerify(root, 'T01');
  assert.equal(r1.ok, true);
  assert.equal(codeOf(() => runVerify(root, 'T01')), 'E_STATE', 'verified 卡重跑验收必须拒');

  const c2 = { ...card, id: 'T02' };
  createWork(root, c2);
  transition(root, 'T02', 'approved', { by: '复核甲' });
  transition(root, 'T02', 'dispatched', { by: '复核甲' });
  demoFiles(root, 'T02');
  const out2 = path.join(root, 'work', 'T02', 'out');
  fs.writeFileSync(path.join(out2, 'result.json'), JSON.stringify({
    conclusion: 'x', basis: [{ path: 'a.md', sha256: 'deadbeef'.repeat(8), lines: 1 }], unknowns: [], next: '',
  }), 'utf8');
  assert.equal(codeOf(() => collectResult(root, 'T02')), 'E_RESULT_SHAPE', 'basis sha 不符拒');
});

test('H8（必改 1）：派活人必须等于批卡人——复核甲批、复核乙派 → 拒', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  assert.equal(codeOf(() => transition(root, 'T01', 'dispatched', { by: '复核乙' })), 'E_NEED_APPROVAL', '不是批卡人不能派');
  assert.equal(readWork(root, 'T01').card.status, 'approved', '被拒不改状态');
  assert.equal(transition(root, 'T01', 'dispatched', { by: '复核甲' }), 'dispatched', '批卡人自己派可以');
});

test('H9（必改 2）：材料基准只有 root——loadTaskCard 必须显式 baseDir；readWork 读回的卡按 root 能过', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  assert.equal(codeOf(() => loadTaskCard(path.join(root, 'work', 'T01', 'card.json'))), 'E_CARD_INVALID', '不给 baseDir 直接拒');
  const back = loadTaskCard(path.join(root, 'work', 'T01', 'card.json'), { baseDir: root });
  assert.equal(back.id, 'T01');
  // 按卡目录当基准 → 在「卡目录」下找不到 a.md（exists 分支）→ E_MATERIAL_DRIFT；
  // 注意这不是 sha 漂移那条，只是结论一样（都拒）
  assert.equal(codeOf(() => loadTaskCard(path.join(root, 'work', 'T01', 'card.json'), { baseDir: path.join(root, 'work', 'T01') })), 'E_MATERIAL_DRIFT');
});

test('H10（basis 三处对齐）：card.json 记的 sha vs 只读副本现算 不符 → E_MATERIAL_DRIFT', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'dispatched', { by: '复核甲' });
  // 改卡上记的 sha（副本没动）——验的是「卡上记的 vs 副本现算」，不改只读文件
  const cf = path.join(root, 'work', 'T01', 'card.json');
  const cj = JSON.parse(fs.readFileSync(cf, 'utf8'));
  cj.materials[0].sha256 = 'deadbeef'.repeat(8);
  fs.writeFileSync(cf, JSON.stringify(cj, null, 2));
  demoFiles(root, 'T01');
  fs.writeFileSync(path.join(root, 'work', 'T01', 'out', 'result.json'), JSON.stringify({
    conclusion: 'x', basis: [{ path: 'a.md', sha256: card.materials[0].sha256, lines: '1-2' }], unknowns: [], next: '',
  }), 'utf8');
  assert.equal(codeOf(() => collectResult(root, 'T01')), 'E_MATERIAL_DRIFT', '卡与副本 sha 不一致');
});

test('H15（签收员补核）：真改只读副本字节 → E_MATERIAL_DRIFT；还原后能收', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'dispatched', { by: '复核甲' });
  const copy = path.join(root, 'work', 'T01', 'readonly-materials', 'a.md');
  // chmod 0444 在 Windows 上是真只读（直接覆盖 EPERM）；先清掉只读位，模拟有人拿到写权限
  try { fs.chmodSync(copy, 0o644); } catch { /* 平台不支持就跳过这一步 */ }
  fs.appendFileSync(copy, 'tampered\n');
  demoFiles(root, 'T01');
  fs.writeFileSync(path.join(root, 'work', 'T01', 'out', 'result.json'), JSON.stringify({
    conclusion: 'x', basis: [{ path: 'a.md', sha256: card.materials[0].sha256, lines: '1-2' }], unknowns: [], next: '',
  }), 'utf8');
  assert.equal(codeOf(() => collectResult(root, 'T01')), 'E_MATERIAL_DRIFT', '真改副本字节也要拒');
  // 还原副本（从原材复制）→ 正常回收
  fs.writeFileSync(copy, fs.readFileSync(path.join(root, 'a.md')));
  assert.equal(collectResult(root, 'T01').conclusion, 'x');
});

test('H16（GLM P1 复核）：basis 带 .. 或绝对路径 → 拒；卡上材料带 .. 也拒（手改卡兜底）', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'dispatched', { by: '复核甲' });
  demoFiles(root, 'T01');
  const rf = path.join(root, 'work', 'T01', 'out', 'result.json');
  // sub/../a.md 归一后等于 a.md：旧代码会放行，新代码按 .. 段拒
  fs.writeFileSync(rf, JSON.stringify({ conclusion: 'x', basis: [{ path: 'sub/../a.md', sha256: card.materials[0].sha256, lines: '1-2' }], unknowns: [], next: '' }), 'utf8');
  assert.equal(codeOf(() => collectResult(root, 'T01')), 'E_RESULT_SHAPE', 'basis 带 .. 拒');
  fs.writeFileSync(rf, JSON.stringify({ conclusion: 'x', basis: [{ path: path.resolve(root, 'a.md'), sha256: card.materials[0].sha256, lines: '1-2' }], unknowns: [], next: '' }), 'utf8');
  assert.equal(codeOf(() => collectResult(root, 'T01')), 'E_RESULT_SHAPE', 'basis 绝对路径拒');
  // 手改卡：材料路径写 ..，即使 basis 正常也在读卡后拒
  const cf = path.join(root, 'work', 'T01', 'card.json');
  const cj = JSON.parse(fs.readFileSync(cf, 'utf8'));
  cj.materials[0].path = '../a.md';
  fs.writeFileSync(cf, JSON.stringify(cj, null, 2));
  fs.writeFileSync(rf, JSON.stringify({ conclusion: 'x', basis: [{ path: 'a.md', sha256: card.materials[0].sha256, lines: '1-2' }], unknowns: [], next: '' }), 'utf8');
  assert.equal(codeOf(() => collectResult(root, 'T01')), 'E_CARD_INVALID', '卡上材料带 .. 拒');
});

test('H17（1B-D6 两次失败锁死）：第二次 failed → failed-locked；人工解锁才能回 draft', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'failed', { by: '复核甲', note: '原因一' });
  let w = readWork(root, 'T01');
  assert.equal(w.card.status, 'failed', '第一次只是 failed');
  assert.equal(w.card.failures.length, 1);
  transition(root, 'T01', 'draft', { by: '复核甲' });
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'failed', { by: '复核甲', note: '原因二' });
  w = readWork(root, 'T01');
  assert.equal(w.card.status, 'failed-locked', '第二次锁死');
  assert.equal(w.card.failures.length, 2);
  assert.match(w.card.failures[1].note, /原因二/);
  assert.equal(codeOf(() => transition(root, 'T01', 'draft', { by: '复核甲' })), 'E_STATE', '锁死后不许再转');
  assert.equal(codeOf(() => unlock(root, 'T01', { by: '路人' })), 'E_NEED_APPROVAL', '解锁也要批准人');
  assert.equal(unlock(root, 'T01', { by: '复核乙' }), 'draft');
  assert.equal(readWork(root, 'T01').card.status, 'draft');
  // 签收员 12-02 §四.1：解锁后再犯 → 再锁（她探针补过，用例要跟上）
  transition(root, 'T01', 'approved', { by: '复核甲' });
  assert.equal(transition(root, 'T01', 'failed', { by: '复核甲', note: '原因三' }), 'failed-locked', '解锁后再犯再锁');
  w = readWork(root, 'T01');
  assert.equal(w.card.status, 'failed-locked');
  assert.equal(w.card.failures.length, 3);
});

test('H18（1B-C3 日累计）：当天累计 max_cny ≤ 20；同卡重派替换不叠加；被拒不改状态', (t) => {
  const { root, card } = fixture(t);
  const mk = (id) => ({ ...card, id, budget: { max_tokens: 1000, max_cny: 2 } });
  // 前 10 张各 ¥2 = ¥20，全部放行
  for (let i = 1; i <= 10; i++) {
    const id = `C${String(i).padStart(2, '0')}`;
    createWork(root, mk(id));
    transition(root, id, 'approved', { by: '复核甲' });
    transition(root, id, 'dispatched', { by: '复核甲' });
  }
  // 第 11 张拒：20 + 2 > 20
  createWork(root, mk('C11'));
  transition(root, 'C11', 'approved', { by: '复核甲' });
  assert.equal(codeOf(() => transition(root, 'C11', 'dispatched', { by: '复核甲' })), 'E_BUDGET_OVER_CAP', '超日累计拒');
  assert.equal(readWork(root, 'C11').card.status, 'approved', '被拒不改状态');
  // 同卡重走再派：替换不叠加，总额还是 20
  transition(root, 'C01', 'failed', { by: '复核甲' });
  transition(root, 'C01', 'draft', { by: '复核甲' });
  transition(root, 'C01', 'approved', { by: '复核甲' });
  transition(root, 'C01', 'dispatched', { by: '复核甲' });
  const led = JSON.parse(fs.readFileSync(path.join(root, 'work', '.budget-daily.json'), 'utf8'));
  assert.equal(led.cards['C01'], 2, '同卡记一次');
  let sum = 0;
  for (const v of Object.values(led.cards)) sum += v;
  assert.equal(sum, 20, '重派不涨总额');
});

test('H19（1B-L1 journal 链）：删行 / 改行 / 删尾行 校验都挂；原样通过', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'failed', { by: '复核甲', note: 'x' });
  assert.ok(verifyJournal(root, 'T01').ok, '原样通过');
  const jf = path.join(root, 'work', 'T01', 'journal.jsonl');
  const lines = fs.readFileSync(jf, 'utf8').trim().split('\n');
  const bad = [...lines];
  bad[1] = bad[1].replace('"approved"', '"dispatched"');
  fs.writeFileSync(jf, bad.join('\n') + '\n', 'utf8');
  assert.ok(!verifyJournal(root, 'T01').ok, '改行要挂');
  fs.writeFileSync(jf, lines.filter((_, i) => i !== 1).join('\n') + '\n', 'utf8');
  assert.ok(!verifyJournal(root, 'T01').ok, '删中间行要挂');
  fs.writeFileSync(jf, lines.slice(0, -1).join('\n') + '\n', 'utf8');
  assert.ok(!verifyJournal(root, 'T01').ok, '删尾行要挂（head 对不上）');
  // 塞一条没链的野行也挂
  fs.writeFileSync(jf, lines.join('\n') + '\n' + JSON.stringify({ at: 'x', kind: 'hack' }) + '\n', 'utf8');
  assert.ok(!verifyJournal(root, 'T01').ok, '没链的行要挂');
});

test('H20（1B-L2 report.md）：建卡就出、随状态更新、独立卡完成复核后不要求项目验收', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  const rf = path.join(root, 'work', 'T01', 'report.md');
  assert.ok(fs.existsSync(rf), '建卡就出报告');
  assert.match(fs.readFileSync(rf, 'utf8'), /T01/);
  assert.match(fs.readFileSync(rf, 'utf8'), /draft/);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'dispatched', { by: '复核甲' });
  receive(root, 'T01');
  assert.ok(runVerify(root, 'T01').ok);
  transition(root, 'T01', 'applied', { by: '复核乙' });
  const rep = fs.readFileSync(rf, 'utf8');
  assert.match(rep, /applied/);
  assert.match(rep, /仅供本地核对/);
  assert.doesNotMatch(rep, /等待 验收人|task delivery/);
  assert.match(rep, /conclusion\.md/);
});

test('H21（1B-S1 同构）：预算字段与三道上限的数字与 mode:work 完全一致', (t) => {
  const { root, card } = fixture(t);
  const budget = { max_tokens: 1000, max_cny: 1 };
  // 同一个预算对象，两边校验都放行
  assert.equal(codeOf(() => validateTaskCard({ ...card, budget }, { baseDir: root })), null);
  assert.equal(codeOf(() => validateCard({ ...card, id: 'W90', budget, urgent: false, created_at: new Date().toISOString() }, { baseDir: root })), null);
  // 三道上限同一套数字
  assert.equal(CAP_TOKENS, 400000);
  assert.equal(CAP_CNY, 2);
  assert.equal(DAY_CAP_CNY, 20);
  // 签收员 12-02 §四.4（S1 边界）：taskflow 的三道上限必须来自 work.mjs（单一来源），边界两头都验——
  // 哪边把上限改松（2 → 3 之类），这里对应的「必拒」就红
  for (const [budget, want] of [
    [{ max_tokens: 400000, max_cny: 2 }, null],
    [{ max_tokens: 400001, max_cny: 2 }, 'E_BUDGET_OVER_CAP'],
    [{ max_tokens: 400000, max_cny: 2.01 }, 'E_BUDGET_OVER_CAP'],
  ]) {
    const tag = JSON.stringify(budget);
    assert.equal(codeOf(() => validateTaskCard({ ...card, budget }, { baseDir: root })), want, `taskflow ${tag}`);
    assert.equal(codeOf(() => validateCard({ ...card, id: 'W90', budget, urgent: false, created_at: new Date().toISOString() }, { baseDir: root })), want, `work ${tag}`);
  }
});

test('H22（1B-S2 反向）：mode:work dry-run 不碰 1B 的 work/（正向「1B 不写 reports/」H2 已锁）', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-s2-'));
  t.after(() => rmQuiet(dir));
  const mat = path.join(dir, 'a.md');
  fs.writeFileSync(mat, '# A\n', 'utf8');
  const wcard = {
    id: 'W01',
    question: 'q',
    materials: [{ path: 'a.md', sha256: sha(mat), bytes: fs.statSync(mat).size }],
    deliverable: { kind: 'conclusion+basis+unknowns+next' },
    budget: { max_tokens: 1000, max_cny: 1 },
    seat: { name: 'ds', provider: 'official', provider_model: 'deepseek/deepseek-flash' },
    urgent: false,
    created_by: 'implementer-a',
    created_at: new Date().toISOString(),
  };
  const r = await runCard(wcard, { root: dir, baseDir: dir, dry: true });
  assert.equal(r.dry, true);
  assert.ok(!fs.existsSync(path.join(dir, 'work')), 'dry 不建 work/');
  assert.ok(!fs.existsSync(path.join(dir, 'reports')), 'dry 不写 reports/');
});

test('H23（5.4 P1-1 台账 fail-closed）：台账损坏 → 拒派并点名文件，不静默归零', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  fs.writeFileSync(path.join(root, 'work', '.budget-daily.json'), '{broken', 'utf8');
  const before = readWork(root, 'T01').card.status;
  assert.equal(codeOf(() => transition(root, 'T01', 'dispatched', { by: '复核甲' })), 'E_BUDGET_OVER_CAP', '台账坏 → fail-closed');
  assert.equal(readWork(root, 'T01').card.status, before, '被拒不改状态');
});

test('H24（5.4 P1-3 半行自愈）：末行半写 → 追加自动截断留证并续链；中间行坏 → E 拒', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  const jf = path.join(root, 'work', 'T01', 'journal.jsonl');
  fs.appendFileSync(jf, '{"at":"20', 'utf8'); // 制造半行
  assert.ok(!verifyJournal(root, 'T01').ok, '半行当场校验挂');
  transition(root, 'T01', 'failed', { by: '复核甲', note: '半行后续链' }); // appendJournal 截断半行
  const j = readWork(root, 'T01').journal;
  assert.equal(j[j.length - 1].to, 'failed', '新条目落在完整行之后');
  assert.ok(verifyJournal(root, 'T01').ok, '截断后链恢复自洽');
  assert.equal(fs.readdirSync(path.join(root, 'work', 'T01')).filter((n) => n.startsWith('journal.jsonl.bad-')).length, 1, '半行留了 .bad- 证据');
  // 中间行坏：直接 E 拒，不许继续
  const lines = fs.readFileSync(jf, 'utf8').trim().split('\n');
  lines[1] = lines[1].slice(0, 8);
  fs.writeFileSync(jf, lines.join('\n') + '\n', 'utf8');
  assert.equal(codeOf(() => transition(root, 'T01', 'draft', { by: '复核甲' })), 'E_CARD_INVALID', '中间行坏拒续链');
});

test('H25（5.4 P2-1 滞后一条）：head 差一条 → 报「疑似半写」且下次追加自愈', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  // 手工把 head 拨回上一条，模拟「journal 追加了、卡半写没跟上」
  const cf = path.join(root, 'work', 'T01', 'card.json');
  const cj = JSON.parse(fs.readFileSync(cf, 'utf8'));
  const j = readWork(root, 'T01').journal;
  cj.journal_head = j[j.length - 2].sha;
  fs.writeFileSync(cf, JSON.stringify(cj, null, 2), 'utf8');
  const v = verifyJournal(root, 'T01');
  assert.equal(v.ok, false);
  assert.match(v.reason, /半写滞后/);
  transition(root, 'T01', 'failed', { by: '复核甲', note: 'x' }); // 再追加一次
  assert.ok(verifyJournal(root, 'T01').ok, '自愈');
});

test('H26（5.4 复核 P1-A 锚核）：journal 被清空但 head 有值 → 拒续链，不许从头伪装自洽', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  fs.writeFileSync(path.join(root, 'work', 'T01', 'journal.jsonl'), '', 'utf8'); // 模拟链被清
  assert.equal(codeOf(() => transition(root, 'T01', 'failed', { by: '复核甲' })), 'E_CARD_INVALID', '空链+head 拒续');
  assert.equal(readWork(root, 'T01').card.status, 'approved', '被拒不改状态');
});

test('H27（5.4 复核 P1-B 台账形状）：合法 JSON 但形状不对 → 拒；不是今天的 valid → 重置；台账超 20 → 拒', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  const bf = path.join(root, 'work', '.budget-daily.json');
  // 「今天」必须取本地当天：库侧按「day ≠ 今天」判跨天重置。原先这里写死 2026-12-02，
  // 过了那天两个「今天」用例都被当成跨天重置放行、断言拿不到 E_BUDGET_OVER_CAP（12-10 起基线即红）。
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  fs.writeFileSync(bf, '{}', 'utf8');
  assert.equal(codeOf(() => transition(root, 'T01', 'dispatched', { by: '复核甲' })), 'E_BUDGET_OVER_CAP', '空对象拒');
  fs.writeFileSync(bf, JSON.stringify({ day: today, cards: { C99: 'abc' } }), 'utf8');
  assert.equal(codeOf(() => transition(root, 'T01', 'dispatched', { by: '复核甲' })), 'E_BUDGET_OVER_CAP', 'cards 值非数字拒');
  fs.writeFileSync(bf, JSON.stringify({ day: '2026-12-01', cards: { C99: 19.5 } }), 'utf8'); // 过去的某天 + 合法形状 → 跨天重置
  assert.equal(transition(root, 'T01', 'dispatched', { by: '复核甲' }), 'dispatched', '跨天重置后放行');
  fs.writeFileSync(bf, JSON.stringify({ day: today, cards: { A: 11, B: 11 } }), 'utf8'); // 台账自超 20
  const c2 = { ...card, id: 'T02' };
  createWork(root, c2);
  transition(root, 'T02', 'approved', { by: '复核甲' });
  assert.equal(codeOf(() => transition(root, 'T02', 'dispatched', { by: '复核甲' })), 'E_BUDGET_OVER_CAP', '台账自超 20 拒');
});

test('H28（5.4 复核 P2-B 迁移对账）：状态动了、journal 没这条 → 校验挂', (t) => {
  const { root, card } = fixture(t);
  createWork(root, card);
  transition(root, 'T01', 'approved', { by: '复核甲' });
  assert.ok(verifyJournal(root, 'T01').ok);
  // 卡上硬塞一条没上链的 approval
  const cf = path.join(root, 'work', 'T01', 'card.json');
  const cj = JSON.parse(fs.readFileSync(cf, 'utf8'));
  cj.approvals.push({ to: 'dispatched', by: '复核甲', at: new Date().toISOString(), note: '没上链的迁移' });
  fs.writeFileSync(cf, JSON.stringify(cj, null, 2), 'utf8');
  const v = verifyJournal(root, 'T01');
  assert.equal(v.ok, false);
  assert.match(v.reason, /没上链/);
});

const trap = (fn) => { try { fn(); return null; } catch (e) { return e; } };

test('H29（签收员 12-02 必改 ①）：day 要是真实日历日期、不许是未来；合法过去日期一律重置；拒的时候台账一个字节不动', (t) => {
  const { root, card } = fixture(t);
  const mk = (id) => ({ ...card, id, budget: { max_tokens: 1000, max_cny: 2 } });
  createWork(root, mk('T01'));
  transition(root, 'T01', 'approved', { by: '复核甲' });
  const bf = path.join(root, 'work', '.budget-daily.json');
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const dayOf = (x) => `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  const today = dayOf(d);
  const tomorrow = dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
  const reject = (text, why, msg) => {
    fs.writeFileSync(bf, text, 'utf8');
    const e = trap(() => transition(root, 'T01', 'dispatched', { by: '复核甲' }));
    assert.equal(e?.code, 'E_BUDGET_OVER_CAP', why);
    if (msg) assert.match(e?.message ?? '', msg, `${why}：报错要点名原因`);
    assert.equal(fs.readFileSync(bf, 'utf8'), text, `${why}：台账一个字节不动`);
    assert.equal(readWork(root, 'T01').card.status, 'approved', `${why}：被拒不改状态`);
  };
  // 形状对、不是真实日期（手抄错日期的常见形态）
  const notReal = /不是真实日期.*核对完整账目再派/;
  reject(JSON.stringify({ day: '2026-02-30', cards: { Z: 19.9 } }), '2 月 30 日拒', notReal);
  reject(JSON.stringify({ day: '2026-13-01', cards: { Z: 19.9 } }), '13 月拒', notReal);
  reject(JSON.stringify({ day: '2026-99-99', cards: { Z: 19.9 } }), '99 月 99 日拒', notReal);
  reject(JSON.stringify({ day: '2025-02-29', cards: { Z: 19.9 } }), '平年 2 月 29 日拒（闰年也算）', notReal);
  // 未来日期：只可能是篡改或时钟错，不能当「昨天」重置
  reject(JSON.stringify({ day: tomorrow, cards: { Z: 19.9 } }), '未来日期拒', /未来日期.*核对完整账目再派/);
  // 四值里的第四个：台账自超 20
  reject(JSON.stringify({ day: today, cards: { A: 11, B: 11 } }), '台账自超 20 拒', /台账本身已超日上限/);
  // 合法过去日期（1 天还是 300 天、1899 年都一样）→ 重置放行，不设门槛、不报错
  for (const [id, day] of [['T02', '1899-01-01'], ['T03', '2024-02-29'], ['T04', dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 300))]]) {
    // A clean rollover has no dispatch yet today. Keep these three cases
    // independent. TX32 and TX33 separately restore old files after dispatch.
    const { root, card } = fixture(t, { id });
    createWork(root, card);
    transition(root, id, 'approved', { by: '复核甲' });
    const bf = path.join(root, 'work', '.budget-daily.json');
    fs.writeFileSync(bf, JSON.stringify({ day, cards: { Z: 19.9 } }), 'utf8');
    assert.equal(transition(root, id, 'dispatched', { by: '复核甲' }), 'dispatched', `${day} 是合法过去日期 → 重置放行`);
    const led = JSON.parse(fs.readFileSync(bf, 'utf8'));
    assert.equal(led.day, today, `${day}：台账换成今天`);
    assert.deepEqual(led.cards, { [id]: 2 }, `${day}：重置后只记本卡`);
  }
});

test('H30（签收员 12-02 §三.2 补）：日上限一位小数边界——正好 20 过、20.01 拒', (t) => {
  const { root, card } = fixture(t);
  const mk = (id) => ({ ...card, id, budget: { max_tokens: 1000, max_cny: 2 } });
  for (const id of ['T01', 'T02']) { createWork(root, mk(id)); transition(root, id, 'approved', { by: '复核甲' }); }
  const bf = path.join(root, 'work', '.budget-daily.json');
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  // 派活路径：已花 18.01 + 本卡 2 = 20.01 → 拒；已花 18 + 2 = 20 → 过
  fs.writeFileSync(bf, JSON.stringify({ day: today, cards: { Z: 18.01 } }), 'utf8');
  assert.equal(codeOf(() => transition(root, 'T01', 'dispatched', { by: '复核甲' })), 'E_BUDGET_OVER_CAP', '18.01 + 2 = 20.01 拒');
  assert.equal(readWork(root, 'T01').card.status, 'approved', '被拒不改状态');
  fs.writeFileSync(bf, JSON.stringify({ day: today, cards: { Z: 18 } }), 'utf8');
  assert.equal(transition(root, 'T01', 'dispatched', { by: '复核甲' }), 'dispatched', '18 + 2 = 20 过');
  // 台账自超路径：累计 20.01 读不过去（报「台账本身已超日上限」）；正好 20 读得过去（随后走派活路径的判定）
  fs.writeFileSync(bf, JSON.stringify({ day: today, cards: { A: 11, B: 9.01 } }), 'utf8');
  const e = trap(() => transition(root, 'T02', 'dispatched', { by: '复核甲' }));
  assert.equal(e?.code, 'E_BUDGET_OVER_CAP', '台账累计 20.01 拒');
  assert.match(e?.message ?? '', /台账本身已超日上限/);
  fs.writeFileSync(bf, JSON.stringify({ day: today, cards: { A: 11, B: 9 } }), 'utf8');
  const e2 = trap(() => transition(root, 'T02', 'dispatched', { by: '复核甲' }));
  assert.equal(e2?.code, 'E_BUDGET_OVER_CAP', '正好 20 的台账 + 本卡 2：按派活路径拒');
  assert.match(e2?.message ?? '', /当天累计/, '不是在「台账自超」那一关拒的');
});
