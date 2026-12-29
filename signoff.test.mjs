// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 签收台回归：发起记哈希 → 文档被改过就拒签 → 通过时版本号自动转正 → 退回必须写必改项。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { propose, accept, reject, recoverJournal, registryPath } from './lib/signoff.mjs';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');
const run = (args) => {
  try { return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' }) }; }
  catch (e) { return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' }; }
};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-sign-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const doc = path.join(root, '03-共同', '会商台.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, '# 规格\n\n> 当前版本 **v1.9-proposed**（等签收）。\n\n正文。\n');
  return { root, doc };
}

const reg = (root) => JSON.parse(fs.readFileSync(path.join(root, '.council', 'signoffs.json'), 'utf8'));

test('发起 → 签收：版本号转正、两侧 sha256 都留痕', (t) => {
  const f = fixture(t);
  const p = run(['signoff', '--root', f.root, '--doc', '03-共同/会商台.md', '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', '新增七步向导一节', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  assert.match(p.out, /已发起签收 S01/);
  const e0 = reg(f.root).entries[0];
  assert.equal(e0.status, 'pending');

  const a = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员', '--note', '认']);
  assert.equal(a.code, 0, a.err || a.out);
  assert.match(a.out, /v1\.9-proposed → v1\.9/);
  const text = fs.readFileSync(f.doc, 'utf8');
  assert.match(text, /当前版本 \*\*v1\.9\*\*/);
  assert.doesNotMatch(text, /v1\.9-proposed/);
  const e1 = reg(f.root).entries[0];
  assert.equal(e1.status, 'accepted');
  assert.equal(e1.decided_by, '签收员');
  assert.notEqual(e1.sha256_at_propose, e1.sha256_at_decision);
});

test('签收只改版本声明，历史行原样保留（1.8.1）', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-sign2-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const doc = path.join(root, 'spec.md');
  fs.writeFileSync(doc, [
    '# 规格',
    '',
    '> 当前版本 **v1.9-proposed**（等签收）。',
    '',
    '## 版本表',
    '',
    '| 版本 | 日期 | 谁 | 改了什么 |',
    '|---|---|---|---|',
    '| v1.9-proposed | 2026-11-24 | 实施甲 | 本次改动 |',
    '| v1.5 | 2026-11-24 | 实施甲 | 历史里提到 v1.9-proposed 的说明不该被改 |',
    '',
  ].join(String.fromCharCode(10)));
  assert.equal(run(['signoff', '--root', root, '--doc', 'spec.md', '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', 'x', '--by', '实施甲']).code, 0);
  const a = run(['signoff', '--root', root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(a.code, 0, a.err || a.out);
  const text = fs.readFileSync(doc, 'utf8');
  assert.match(text, /当前版本 \*\*v1\.9\*\*/, '声明的版本要转正');
  assert.match(text, /^\| v1\.9 \| 2026-11-24 \| 实施甲 \| 本次改动 \|$/m, '版本表对应行要转正');
  assert.match(text, /历史里提到 v1\.9-proposed 的说明不该被改/, '历史正文必须原样');
  const reg = JSON.parse(fs.readFileSync(path.join(root, '.council', 'signoffs.json'), 'utf8'));
  assert.equal(reg.entries[0].replace_mode, undefined, '走的应当是精确替换，不是全局兜底');
});

test('文档在发起后被改过 → 拒签（不许签一份不是自己看到的版本）', (t) => {
  const f = fixture(t);
  assert.equal(run(['signoff', '--root', f.root, '--doc', '03-共同/会商台.md', '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', 'x', '--by', '实施甲']).code, 0);
  fs.appendFileSync(f.doc, '\n偷偷加一行\n');
  const a = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(a.code, 2);
  assert.match(a.err, /E_SIGNOFF/);
  assert.match(a.err, /被改过/);
  assert.equal(reg(f.root).entries[0].status, 'pending');
});

test('退回：必须逐条写必改项；空着不算退回', (t) => {
  const f = fixture(t);
  assert.equal(run(['signoff', '--root', f.root, '--doc', '03-共同/会商台.md', '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', 'x', '--by', '实施甲']).code, 0);
  const empty = run(['signoff', '--root', f.root, '--reject', 'S01', '--by', '签收员', '--requires', '  ']);
  assert.equal(empty.code, 1, '空必改项应当按用法错误退出');
  const r = run(['signoff', '--root', f.root, '--reject', 'S01', '--by', '签收员', '--requires', '第 5 节的目录注释还写着隔离靠它；补第 2 轮输入路径']);
  assert.equal(r.code, 0, r.err || r.out);
  const e = reg(f.root).entries[0];
  assert.equal(e.status, 'rejected');
  assert.equal(e.requires.length, 2);
  assert.match(fs.readFileSync(f.doc, 'utf8'), /v1\.9-proposed/, '退回不许改文档');
  // 退回后不能再签
  const again = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(again.code, 2);
});

test('越界：文档不在登记根之内 → 拒', (t) => {
  const f = fixture(t);
  const outside = path.join(os.tmpdir(), `council-outside-${Date.now()}.md`);
  fs.writeFileSync(outside, 'v1.9-proposed\n');
  t.after(() => fs.rmSync(outside, { force: true }));
  const r = run(['signoff', '--root', f.root, '--doc', outside, '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', 'x', '--by', '实施甲']);
  assert.equal(r.code, 2);
  assert.match(r.err, /E_SIGNOFF/);
});

// 1.13.0：版本号散在别的写法里（加粗行、括号里）也要一起转正；换不掉的要报出来，不能签出个「看起来签了」
test('签收：加粗/括号里的版本号也转正，换不掉的记 residual 并提示', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-sign2-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const doc = path.join(root, '规格.md');
  fs.writeFileSync(doc, [
    '# 规格',
    '',
    '> 当前版本 **v1.9**（旧）。',
    '> **v1.11-proposed**（补丁）：这条要转正。',
    '',
    '## 2.6',
    '审核席口径（v1.11-proposed，I04 补丁）：须不同模型。',
    '',
    '## 别处',
    '历史里还留着一处 v1.11-proposed 的引用。',
    '',
    '| 版本 | 谁 | 改了什么 |',
    '|---|---|---|',
    '| v1.11-proposed | 实施甲 | 补丁 |',
    '',
  ].join('\n'));

  const p = run(['signoff', '--root', root, '--doc', '规格.md', '--from', 'v1.11-proposed', '--to', 'v1.11', '--summary', '补丁转正', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  const id = reg(root).entries[0].id;
  const a = run(['signoff', '--root', root, '--accept', id, '--by', '签收员', '--note', '读过']);
  assert.equal(a.code, 0, a.err || a.out);

  const txt = fs.readFileSync(doc, 'utf8');
  assert.match(txt, /\*\*v1\.11\*\*（补丁）/, '加粗声明没转正');
  assert.match(txt, /口径（v1\.11，I04 补丁）/, '括号里的版本号没转正');
  assert.match(txt, /\| v1\.11 \| 实施甲 \| 补丁 \|/, '版本表行没转正');

  const e = reg(root).entries[0];
  assert.deepEqual(e.residual_from, { version: 'v1.11-proposed', count: 1 }, '残留没记账');
  assert.match(a.out, /还有 1 处/, '签收后没提示残留');
});

// 1.19.2：同版本补记（v1.13 → v1.13）不该被误报成「还有 N 处没换掉」
test('签收：同版本补记不误报 residual，且不改文档字节', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-sign3-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const doc = path.join(root, '规格.md');
  fs.writeFileSync(doc, '# 规格\n\n> 当前版本 **v1.13**。\n\n| 版本 | 谁 | 改了什么 |\n|---|---|---|\n| v1.13 | 实施甲 | 正文 |\n');
  const before = fs.readFileSync(doc, 'utf8');

  const p = run(['signoff', '--root', root, '--doc', '规格.md', '--from', 'v1.13', '--to', 'v1.13', '--summary', '版本表补记，条款未改', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  const id = reg(root).entries[0].id;
  const a = run(['signoff', '--root', root, '--accept', id, '--by', '签收员', '--note', '补记确认']);
  assert.equal(a.code, 0, a.err || a.out);

  const e = reg(root).entries[0];
  assert.equal(e.status, 'accepted');
  assert.equal(e.residual_from, undefined, '同版本补记不该记 residual');
  assert.doesNotMatch(a.out, /还有 \d+ 处/, '同版本补记不该提示残留');
  assert.equal(fs.readFileSync(doc, 'utf8'), before, '同版本补记不该改文档字节');
  assert.equal(e.sha256_at_decision, e.sha256_at_propose, '同版本补记签前签后 sha 应一致');
});

// ===== P1 安全面第二批（Q20）新增用例，2026-12-13 =====
// 登记簿（.council/signoffs.json）是跨机共享文件，doc 字段可能被人手改成 ..\..\ 或绝对路径越界。
// propose 走 resolveDoc 有包含断言；accept 复跑旧实现只有 existsSync——这组用例锁死
// accept 复跑 propose 同款包含检查。夹具故意让登记根在 base/a/b 两层深、外部文件真实存在
// 且 sha 与登记簿一致——必须靠包含检查拒，不能靠 404/ENOENT 蒙对（同 Q25-c 口径）。
function tamperedRegistry(t, mode, names = {}) {
  const inside = names.inside ?? 'spec.md';
  const outName = names.outside ?? 'outside.md';
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q20-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'a', 'b');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, inside), '# 规格\n\n> 当前版本 **v1.9-proposed**。\n');
  assert.equal(run(['signoff', '--root', root, '--doc', inside, '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', 'x', '--by', '实施甲']).code, 0);
  // 登记根之外的文件，真实存在、内容含版本串
  const outside = path.join(base, outName);
  fs.writeFileSync(outside, '# 外部机密\n\n> 当前版本 **v1.9-proposed**。\n');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(outside)).digest('hex');
  const regFile = path.join(root, '.council', 'signoffs.json');
  const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  // 手改登记簿：mode='rel' → "../../outside.md"；mode='abs' → 外部绝对路径。sha 对齐，改前 accept 会真去读写它。
  reg.entries[0].doc = mode === 'abs' ? outside : path.relative(root, outside).split(path.sep).join('/');
  reg.entries[0].sha256_at_propose = sha;
  fs.writeFileSync(regFile, JSON.stringify(reg, null, 2));
  return { base, root, outside, regFile };
}

test('Q20-a：登记簿 doc 被手改成 ../../ 越界（外部文件真实存在、sha 一致）→ accept 必须拒', (t) => {
  const f = tamperedRegistry(t, 'rel');
  const before = fs.readFileSync(f.outside, 'utf8');
  const a = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(a.code, 2, `越界 doc 应当拒签，实际 exit=${a.code}（0 = 改前行为：外部文件真被改写了）`);
  assert.match(a.err, /E_SIGNOFF/);
  assert.match(a.err, /越出根/, '报错文案要写明是登记簿里的 doc 越出根，而不是别的错');
  assert.equal(fs.readFileSync(f.outside, 'utf8'), before, '外部文件一个字节都不许被改');
  const reg = JSON.parse(fs.readFileSync(f.regFile, 'utf8'));
  assert.equal(reg.entries[0].status, 'pending', '越界签收不许把状态推进');
});

test('Q20-b：正常相对路径 doc 照签不误（回归）', (t) => {
  const f = fixture(t);
  const p = run(['signoff', '--root', f.root, '--doc', '03-共同/会商台.md', '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', '回归', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  const a = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员', '--note', '认']);
  assert.equal(a.code, 0, a.err || a.out);
  assert.match(fs.readFileSync(f.doc, 'utf8'), /当前版本 \*\*v1\.9\*\*/, '正常 doc 的版本号应当转正');
  assert.equal(reg(f.root).entries[0].status, 'accepted');
});

test('Q20-c：登记簿 doc 被手改成外部绝对路径 → accept 以包含检查拒（不是靠「文档不见了」蒙对）', (t) => {
  const f = tamperedRegistry(t, 'abs');
  const before = fs.readFileSync(f.outside, 'utf8');
  const a = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(a.code, 2, `绝对路径越界 doc 应当拒签，实际 exit=${a.code}`);
  assert.match(a.err, /E_SIGNOFF/);
  // 改前：path.join(root, 绝对路径) 拼出畸形路径 → 报「文档不见了」（碰巧挡住，不是包含检查）。
  // 改后：path.resolve 直接得到外部绝对路径 → 包含检查拒，文案写明越出根。
  assert.match(a.err, /越出根/, '应当由包含检查拒并写明越出根，而不是「文档不见了」碰巧挡住');
  assert.doesNotMatch(a.err, /文档不见了/);
  assert.equal(fs.readFileSync(f.outside, 'utf8'), before, '外部文件一个字节都不许被改');
  const reg = JSON.parse(fs.readFileSync(f.regFile, 'utf8'));
  assert.equal(reg.entries[0].status, 'pending');
});

// Q20-d / Q20-e：非 ASCII 文件名补强（2026-12-13）。
// 真实仓库里就有中文名文件（app/examples/lesson-dogfood/NOTE-cc-旧文本.md），
// 登记簿 doc 与签收人 by 在实际使用中也是「实施乙-xxx.md」「签收员」这类中文名。
// 上面 a/b/c 三条全用便利的 ASCII 名，会掩盖「包含断言把真实中文名挡死」这类回归，
// 故按真实形态补一条中文名正例、一条中文名越界负例。
test('Q20-d：doc 为根内中文文件名（NOTE-cc-旧文本.md）→ accept 仍能正常签（包含断言没把中文名挡死）', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q20cn-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const docRel = '03-共同/NOTE-cc-旧文本.md';
  const doc = path.join(root, '03-共同', 'NOTE-cc-旧文本.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, '# 规格\n\n> 当前版本 **v1.9-proposed**（等签收）。\n\n正文。\n');

  const p = run(['signoff', '--root', root, '--doc', docRel, '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', '中文名文档发起', '--by', '实施甲']);
  assert.equal(p.code, 0, `中文名 doc 应当能发起，实际 exit=${p.code}：${p.err || p.out}`);
  assert.equal(reg(root).entries[0].doc, docRel, '登记簿里的中文 doc 应当原样保留为相对路径');

  const a = run(['signoff', '--root', root, '--accept', 'S01', '--by', '签收员', '--note', '认']);
  assert.equal(a.code, 0, `中文名 doc 应当照签，实际 exit=${a.code}：${a.err || a.out}`);
  assert.doesNotMatch(a.err ?? '', /越出根|找不到文档|文档不见了/, '包含断言不该把中文名判成越界或找不到');
  assert.match(fs.readFileSync(doc, 'utf8'), /当前版本 \*\*v1\.9\*\*/, '中文名文档的版本号应当转正');
  assert.equal(reg(root).entries[0].status, 'accepted');
  assert.equal(reg(root).entries[0].decided_by, '签收员');
});

test('Q20-e：登记簿 doc 被手改成 ../../NOTE-cc-旧文本.md（外部中文名文件真实存在、sha 一致）→ accept 必须拒', (t) => {
  const f = tamperedRegistry(t, 'rel', { outside: 'NOTE-cc-旧文本.md' });
  const before = fs.readFileSync(f.outside, 'utf8');
  const reg0 = JSON.parse(fs.readFileSync(f.regFile, 'utf8'));
  assert.equal(reg0.entries[0].doc, '../../NOTE-cc-旧文本.md', '夹具应当造出 ../../<中文名>.md 这种越界 doc');
  const a = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(a.code, 2, `越界的中文名 doc 应当拒签，实际 exit=${a.code}（0 = 外部中文名文件真被改写了）`);
  assert.match(a.err, /E_SIGNOFF/);
  assert.match(a.err, /越出根/, '报错文案要写明是登记簿里的 doc 越出根');
  // 不许靠 ENOENT 蒙对：外部文件真实存在，若报「文档不见了/找不到文档」说明挡的不是包含检查
  assert.doesNotMatch(a.err, /文档不见了|找不到文档/, '应当由包含检查拒，不是靠文件不存在蒙对');
  assert.equal(fs.readFileSync(f.outside, 'utf8'), before, '外部中文名文件一个字节都不许被改');
  assert.equal(JSON.parse(fs.readFileSync(f.regFile, 'utf8')).entries[0].status, 'pending', '越界签收不许把状态推进');
});

test('空 by 先拒：没有签名人一律不许签/裁，空串不许落进 decided_by', (t) => {
  const f = fixture(t);
  const p = run(['signoff', '--root', f.root, '--doc', '03-共同/会商台.md', '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', 'x', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);

  // accept：空串 / 全空白都算没签名
  const a = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '']);
  assert.equal(a.code, 2, `空 by 应当拒签，实际 exit=${a.code}（0 = 无署名照样签成了）`);
  assert.match(a.err, /E_SIGNOFF/);
  assert.match(a.err, /没有签名人/);
  const e1 = reg(f.root).entries[0];
  assert.equal(e1.status, 'pending', '空署名不许把状态推进');
  assert.notEqual(e1.decided_by, '', 'decided_by 不许落成空串');
  assert.equal(e1.decided_by, undefined);
  assert.match(fs.readFileSync(f.doc, 'utf8'), /v1\.9-proposed/, '空署名不许改文档');

  const a2 = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '   ']);
  assert.equal(a2.code, 2, '全空白署名同样要拒');
  assert.equal(reg(f.root).entries[0].status, 'pending');

  // reject：空署名同样先拒，不推进状态
  const r = run(['signoff', '--root', f.root, '--reject', 'S01', '--by', '', '--requires', '补第 2 轮输入路径']);
  assert.equal(r.code, 2, `空 by 应当拒裁，实际 exit=${r.code}`);
  assert.match(r.err, /E_SIGNOFF/);
  assert.match(r.err, /没有签名人/);
  const e2 = reg(f.root).entries[0];
  assert.equal(e2.status, 'pending', '空署名退回也不许推进状态');
  assert.notEqual(e2.decided_by, '');

  // 有署名照签不误（回归）
  const ok = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(ok.code, 0, ok.err || ok.out);
  assert.equal(reg(f.root).entries[0].decided_by, '签收员');
});

// ===== P1-补3（2026-12-17）新增用例 =====

// Q20-f：Q20-c 锁了「根外绝对路径拒」，这里补另一侧边界——根内绝对路径必须放行。
// 登记簿跨机共享，doc 被手改成 path.join(root, ...) 这种根内绝对路径是合法形态，
// 包含检查（abs === rootAbs || abs.startsWith(rootAbs + sep)）不该把它误杀。
test('Q20-f：登记簿 doc 手改成根内绝对路径 → accept 放行照签（根外拒已有 Q20-c）', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q20f-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const doc = path.join(root, '03-共同', '规格.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, '# 规格\n\n> 当前版本 **v1.9-proposed**（等签收）。\n');
  assert.equal(run(['signoff', '--root', root, '--doc', '03-共同/规格.md', '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', 'x', '--by', '实施乙']).code, 0);

  // 手改登记簿：doc 由相对路径改成根内绝对路径
  const regFile = path.join(root, '.council', 'signoffs.json');
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  reg0.entries[0].doc = doc;
  fs.writeFileSync(regFile, JSON.stringify(reg0, null, 2));

  const a = run(['signoff', '--root', root, '--accept', 'S01', '--by', '签收员', '--note', '认']);
  assert.equal(a.code, 0, `根内绝对路径 doc 应当放行，实际 exit=${a.code}：${a.err || a.out}`);
  assert.equal(reg(root).entries[0].status, 'accepted', '根内绝对路径 doc 应当签收成功');
  assert.match(fs.readFileSync(doc, 'utf8'), /当前版本 \*\*v1\.9\*\*/, '版本号应当转正');
});

// B2-1：补2 只锁了 '' 与 '   '（ASCII 空格）两种形态；探针跑过不等于用例锁住。
// 这里把 \t、全角空格 \u3000、NBSP \u00A0、混合空白逐一锁死：accept / reject 各跑一遍，
// 断言与补2 空署名用例同款（exit 2、报「没有签名人」、status 仍 pending、decided_by 不落空串）。
test('B2-1：--by 各种空白形态（\\t / \\u3000 / \\u00A0 / 混合）→ accept 与 reject 都拒，状态不推进', (t) => {
  const f = fixture(t);
  const p = run(['signoff', '--root', f.root, '--doc', '03-共同/会商台.md', '--from', 'v1.9-proposed', '--to', 'v1.9', '--summary', 'x', '--by', '实施乙']);
  assert.equal(p.code, 0, p.err || p.out);

  const blanks = [
    ['\t', 'TAB'],
    ['\u3000', '全角空格'],
    ['\u00A0', 'NBSP'],
    [' \t\u3000', '混合空白'],
  ];
  for (const [blank, label] of blanks) {
    const a = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', blank]);
    assert.equal(a.code, 2, `accept：${label} 署名应当拒签，实际 exit=${a.code}（0 = 空白署名照样签成了）`);
    assert.match(a.err, /E_SIGNOFF/);
    assert.match(a.err, /没有签名人/, `accept：${label} 的拒签原因要写明没有签名人`);
    const e = reg(f.root).entries[0];
    assert.equal(e.status, 'pending', `accept：${label} 署名不许把状态推进`);
    assert.notEqual(e.decided_by, '', `accept：decided_by 不许落成空串（${label}）`);

    const r = run(['signoff', '--root', f.root, '--reject', 'S01', '--by', blank, '--requires', '补第 2 轮输入路径']);
    assert.equal(r.code, 2, `reject：${label} 署名应当拒裁，实际 exit=${r.code}`);
    assert.match(r.err, /E_SIGNOFF/);
    assert.match(r.err, /没有签名人/, `reject：${label} 的拒裁原因要写明没有签名人`);
    const e2 = reg(f.root).entries[0];
    assert.equal(e2.status, 'pending', `reject：${label} 署名不许把状态推进`);
    assert.notEqual(e2.decided_by, '', `reject：decided_by 不许落成空串（${label}）`);
  }
  assert.match(fs.readFileSync(f.doc, 'utf8'), /v1\.9-proposed/, '空白署名一律不许改文档');

  // 有署名照签不误（回归）
  const ok = run(['signoff', '--root', f.root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(ok.code, 0, ok.err || ok.out);
  assert.equal(reg(f.root).entries[0].decided_by, '签收员');
});

// Q21：直接测试签收接口，避免命令行默认值掩盖调用方缺失的署名。
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const proposal = { doc: 'spec.md', from: 'v2-draft', to: 'v2', summary: '测试版本' };
function signoffFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q21-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const file = path.join(root, proposal.doc);
  fs.writeFileSync(file, '当前版本 v2-draft\n');
  const registry = registryPath(root);
  const journal = registry + '.journal.json';
  const snapshot = () => [file, registry, journal].map(f => fs.existsSync(f) ? hash(fs.readFileSync(f)) : null);
  return { root, file, registry, journal, snapshot };
}
test('Q21 发起时缺作者、空白或非字符串都不能默认署名', (t) => {
  const { root, snapshot } = signoffFixture(t);
  const before = snapshot();
  for (const by of [undefined, null, '', ' \t　', 2, ['裁定员']]) {
    assert.throws(() => propose(root, { ...proposal, by }), { code: 'E_USAGE' });
    assert.deepEqual(snapshot(), before);
  }
  assert.equal(fs.existsSync(path.join(root, '.council')), false);
});

test('Q21 先报缺少的提案字段，签收和退回则先验角色再申请锁', (t) => {
  const { root } = signoffFixture(t);
  assert.throws(() => propose(root), { code: 'E_USAGE', message: /--doc/ });
  assert.throws(() => propose(root, { doc: 'spec.md' }), /--from/);
  assert.throws(() => propose(root, { ...proposal, summary: ' ' }), /--summary/);
  for (const action of [accept, reject]) {
    assert.throws(() => action(root, { by: '实施乙' }), { code: 'E_SIGNOFF', message: /实现方不得代签/ });
  }
  assert.equal(fs.existsSync(path.join(root, '.council')), false);
});
for (const [label, action] of [['签收', accept], ['退回', reject]]) {
  for (const by of ['张三', '标准侧', '实施甲', '实施乙', 'implementer-a', '实现方', ['签收员']]) {
    test('Q21 ' + label + '拒绝 ' + JSON.stringify(by) + ' 且不改变文档和登记簿', (t) => {
      const { root, snapshot } = signoffFixture(t);
      const { id } = propose(root, { ...proposal, by: '复核甲' });
      const before = snapshot();
      const expected = { code: 'E_SIGNOFF' };
      if (['实施甲', '实施乙', 'implementer-a', '实现方'].includes(by)) expected.message = /实现方不得代签/;
      assert.throws(() => action(root, { id, by, requires: '补齐说明' }), expected);
      assert.deepEqual(snapshot(), before);
    });
  }
}
test('Q21 合法落款去首尾空白，发起人允许非审批者', (t) => {
  const { root } = signoffFixture(t);
  const entry = propose(root, { ...proposal, by: '  复核甲　' });
  assert.equal(entry.proposed_by, '复核甲');
  assert.equal(accept(root, { id: entry.id, by: '\t签收员 ' }).decided_by, '签收员');
  const second = propose(root, { ...proposal, from: 'v2', to: 'v3', by: '实施乙' });
  assert.equal(reject(root, { id: second.id, by: ' 裁定员 ', requires: '补内容' }).decided_by, '裁定员');
});
for (const by of [undefined, '张三', '实施乙', '　', ['裁定员'], ' 签收员 ']) {
  test('Q21 恢复日志的原签名为 ' + JSON.stringify(by), (t) => {
    const { root, file, registry, journal, snapshot } = signoffFixture(t);
    const entry = propose(root, { ...proposal, by: '实施乙' });
    fs.writeFileSync(file, '当前版本 v2\n');
    fs.writeFileSync(journal, JSON.stringify({ id: entry.id, doc_abs: file, at: entry.proposed_at,
      sha256_before: entry.sha256_at_propose, sha256_after: hash(fs.readFileSync(file)), by }));
    const before = snapshot();
    if (by === ' 签收员 ') {
      assert.equal(recoverJournal(registry).recovered, true);
      assert.equal(JSON.parse(fs.readFileSync(registry)).entries[0].decided_by, '签收员');
      assert.equal(fs.existsSync(journal), false);
    } else {
      assert.throws(() => recoverJournal(registry), { code: 'E_SIGNOFF' });
      assert.deepEqual(snapshot(), before);
    }
  });
}

test('Q21 老日志按版本行恢复时也必须核验原签名，当前操作者不得代签', (t) => {
  const { root, file, journal, snapshot } = signoffFixture(t);
  const entry = propose(root, { ...proposal, by: '实施乙' });
  fs.writeFileSync(file, '当前版本 v2\n');
  fs.writeFileSync(journal, JSON.stringify({
    id: entry.id, doc_abs: file, at: entry.proposed_at, version_to: 'v2',
    sha256_before: entry.sha256_at_propose, by: '标准侧',
  }));
  const before = snapshot();
  assert.throws(() => accept(root, { id: entry.id, by: '签收员' }), { code: 'E_SIGNOFF', message: /恢复签收/ });
  assert.deepEqual(snapshot(), before);
});

test('Q21 日志显示文档未动时只清理日志，不生成签收记录', (t) => {
  const { root, file, registry, journal } = signoffFixture(t);
  const entry = propose(root, { ...proposal, by: '实施乙' });
  const before = fs.readFileSync(registry);
  fs.writeFileSync(journal, JSON.stringify({
    id: entry.id, doc_abs: file, sha256_before: entry.sha256_at_propose,
  }));
  assert.equal(recoverJournal(registry).recovered, false);
  assert.deepEqual(fs.readFileSync(registry), before);
  assert.equal(fs.existsSync(journal), false);
});

test('Q21 签收许可不授予裁定权，业务调用方可指定错误码', async () => {
  const { assertDecisionMaker, assertSigner, assertAuthor, SIGNERS, IMPLEMENTERS } = await import('./lib/identity.mjs');
  assert.deepEqual(SIGNERS, ['签收员', '裁定员']);
  assert.deepEqual(IMPLEMENTERS, ['实施甲', '实施乙', 'implementer-a', '实现方']);
  assert.ok(Object.isFrozen(SIGNERS) && Object.isFrozen(IMPLEMENTERS));
  assert.equal(assertSigner('签收员'), '签收员');
  assert.equal(assertSigner(' 裁定员 '), '裁定员');
  assert.equal(assertDecisionMaker(' 裁定员 '), '裁定员');
  for (const by of ['签收员', '实施乙', '决策人', ['裁定员'], undefined]) {
    assert.throws(() => assertDecisionMaker(by), { code: 'E_ISSUE' });
  }
  assert.throws(() => assertDecisionMaker('签收员', { code: 'E_RULING', action: '裁定' }), { code: 'E_RULING', message: /裁定/ });
  assert.throws(() => assertSigner('实施乙', { code: 'E_MAILBOX' }), { code: 'E_MAILBOX', message: /实现方不得代签/ });
  assert.throws(() => assertAuthor('　', { code: 'E_MAILBOX' }), { code: 'E_MAILBOX' });
  assert.equal(assertAuthor(' 实施乙 '), '实施乙');
});

test('2.x 交叉回归：文档日志恢复不能签里程碑，真实条目和日志须原样保留', t => {
  const { root, doc } = fixture(t);
  const registry = registryPath(root);
  fs.mkdirSync(path.dirname(registry), { recursive: true });
  const entries = [{ id: 'S01', status: 'pending', kind: 'milestone-signoff', milestone: 'M01' }];
  const file = registry + '.journal.json';
  const digest = crypto.createHash('sha256').update(fs.readFileSync(doc)).digest('hex');
  fs.writeFileSync(registry, JSON.stringify({ entries }));
  fs.writeFileSync(file, JSON.stringify({ op: 'accept', id: 'S01', by: '签收员',
    doc_abs: doc, sha256_before: digest, sha256_after: digest, at: new Date().toISOString() }));
  const before = [doc, registry, file].map(f => fs.readFileSync(f));
  for (const run of [
    () => recoverJournal(registry),
    () => accept(root, { id: 'S01', by: '签收员' }),
    () => reject(root, { id: 'S01', by: '裁定员', requires: ['修改'] }),
    () => propose(root, { by: '提案人', doc: '03-共同/会商台.md', from: 'v1.9-proposed', to: 'v1.9', summary: '新提案' }),
  ]) {
    assert.throws(run, { code: 'E_SIGNOFF', message: /里程碑/ });
    assert.deepEqual([doc, registry, file].map(f => fs.readFileSync(f)), before);
  }
});
