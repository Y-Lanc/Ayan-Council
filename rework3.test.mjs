// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 1.25.0 的三块新能力回归：
//   A 签收簿跨进程锁 + 日志式两步提交（U16/U17）
//   B 原文多次尝试不覆盖（raw/<席>.rN.aK.txt）
//   C 席位两模式（host | direct）+ 一席一目录 + 隔离声明（U14 的可做部分）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');

function run(args, env = {}) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}
const rand = () => Math.random().toString(16).slice(2, 10);
function mkdir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-r3-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const outsideHome = (tag) => (process.platform === 'win32'
  ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-r3-${tag}`)
  : path.join('/tmp', `council-r3-${tag}`));

function mkPacket(dir, { privacy = '官方', routes = null, threshold = '3/4', ext = false } = {}) {
  const seats = [
    ['ds', 'deepseek/deepseek-v4-pro', 'direct', true],
    ['glm', 'zhipu/glm-5.3', 'direct', true],
    ['gpt', 'openai/gpt-6.2-sol', 'relay', true],
    ['claude', 'anthropic/claude-opus-5-5', 'relay', true],
    ...(ext ? [['ext', 'kimi/k3', 'relay', false]] : []),
  ].map(([s, k, r, standing]) => [s, k, routes?.[s] ?? r, standing]);
  const file = path.join(dir, 'packet.md');
  fs.writeFileSync(file, `---
id: council-r3-${rand()}
mode: evaluate
privacy: ${privacy}
question: R3 回归
rounds: 2
threshold: "${threshold}"
created: 2026-11-25T18:00+08:00
seats:
${seats.map(([s, k, r, standing]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: x/${s}\n    route: ${r}\n    standing: ${standing}`).join('\n')}
---
# R3
第一行。
第二行。
`);
  return file;
}

function mkRoster(dir, overrides = {}) {
  const base = {
    'deepseek/deepseek-v4-pro': { direct: 'deepseek/deepseek-v4-pro' },
    'zhipu/glm-5.3': { direct: 'zhipu-open/glm-5.3-flashx' },
    'openai/gpt-6.2-sol': { relay: 'relay/gpt-6.2-sol', thoughtLevel: 'enabled' },
    'anthropic/claude-opus-5-5': { relay: 'relay/claude-opus-5-5' },
    'kimi/k3': { relay: 'relay/kimi-k3' },
    ...overrides,
  };
  const file = path.join(dir, 'roster.local.json');
  fs.writeFileSync(file, JSON.stringify(base, null, 2));
  return file;
}

function freezeOk(t, opts = {}) {
  const dir = mkdir(t);
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => fs.rmSync(drop, { recursive: true, force: true }));
  const pkt = mkPacket(dir, opts);
  const roster = mkRoster(dir, opts.roster);
  const r = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], { COUNCIL_DROP_ROOT: drop });
  assert.equal(r.code, 0, r.err || r.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-')));
  const host = JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  return { dir, drop, cdir, host, dropDir: path.join(drop, host.drop), agents: path.join(dir, 'agents'), env: { COUNCIL_DROP_ROOT: drop } };
}

// ---------- A：签收簿锁 + 日志式两步提交 ----------

test('A1（U16）：登记簿被占着 → 明确拒收；僵尸锁能被拆掉', (t) => {
  const root = mkdir(t);
  fs.writeFileSync(path.join(root, 'doc.md'), '# 文档\n当前版本 v1-proposed\n');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1-proposed', '--to', 'v1', '--summary', 'x', '--by', '实施甲']).code, 0);
  const lock = path.join(root, '.council', 'signoffs.json.lock');
  // 活锁：占着不放 → 等不到就明确报错，不写坏登记簿
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, at: 'now' }));
  const busy = run(['signoff', '--root', root, '--accept', 'S01', '--by', '签收员'], { COUNCIL_LOCK_WAIT_MS: '120' });
  assert.equal(busy.code, 2);
  assert.match(busy.err, /被另一个进程占着/);
  // 僵尸锁（30s 没人动）：自动拆掉，签收照常完成
  const old = Date.now() / 1000 - 120;
  fs.utimesSync(lock, old, old);
  const ok = run(['signoff', '--root', root, '--accept', 'S01', '--by', '签收员']);
  assert.equal(ok.code, 0, ok.err || ok.out);
  const reg = JSON.parse(fs.readFileSync(path.join(root, '.council', 'signoffs.json'), 'utf8'));
  assert.equal(reg.entries[0].status, 'accepted');
  assert.ok(!fs.existsSync(lock), '锁要释放');
});

test('A2（U17）：文档已转正、登记簿没写上就崩 → 下次写入自动补齐', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1-proposed\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1-proposed', '--to', 'v1', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  // 模拟「写完日志、改完文档、写登记簿前崩掉」
  fs.writeFileSync(doc, '# 文档\n当前版本 v1\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1-proposed', version_to: 'v1', sha256_before: shaBefore,
    sha256_after: crypto.createHash('sha256').update(fs.readFileSync(doc)).digest('hex'),
    replaced: 1, replace_mode: null, residual_from: null, by: '签收员',
  }));
  // 下一次任意写操作（这里挂一条新签收）先把日志补完
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const s01 = reg.entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted', 'S01 应被日志恢复成已签');
  assert.match(s01.note ?? '', /崩溃后自动补齐/);
  assert.equal(s01.sha256_at_decision, crypto.createHash('sha256').update(fs.readFileSync(doc)).digest('hex'));
  assert.ok(!fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要撤掉');
});

test('A3（R8-4）：旧日志没有 sha256_after，文中残留 v1.9.1 也不能把「已转正」判成「没改」', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  // 声明行写 v1.9，另有一行历史提到 v1.9.1 —— 旧版全文子串判定会在这里误判
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n历史：v1.9.1 修过一处\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  // 模拟旧版（1.25.0 之前）的日志：没有 sha256_after
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.10\n历史：v1.9.1 修过一处\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const s01 = reg.entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted', '旧日志也要能补齐：声明行已经是 v1.10');
  assert.ok(!fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要撤掉');
});

test('A3b（R8-n1）：from 是 to 的前缀（v1.9 → v1.9.1）也能补齐', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.9.1', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9.1\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.9.1', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']).code, 0);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted');
});

test('A3c（R8-n1）：声明行同时提到旧版本也能补齐', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.10（由 v1.9 升级）\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']).code, 0);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted');
});

test('A3d（R8-n2）：声明写成「版本：v1.10」也能补齐', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n版本：v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n版本：v1.10\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']).code, 0);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted');
});

test('A3e（R8-C）：文档动过、但声明行还是旧版本 → 不许当已签', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  // 文档改了别处，但版本声明仍是 v1.9 —— 不能算「已转正」
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n附注：改了一处\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 2, p.out);
  assert.match(p.err, /未完成的签收|第三方改过/);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'pending', '状态不许被改成 accepted');
  assert.ok(fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要留着等人工核对');
});

test('A3f（R9-1）：声明行还是旧版本、别处提到新版本 → 不许当已签', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n附注：计划 v1.10 再补一段\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 2, p.out);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'pending');
  assert.ok(fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要留着等人工核对');
});

test('A3g（R9-2）：历史表里的 v2-proposed 行不能当成「已经转成 v2」', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v2-proposed\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n当前版本 v2-proposed\n| v2-proposed | 待签 |\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v2-proposed', version_to: 'v2', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v3-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v3-proposed', '--to', 'v3', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 2, p.out);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'pending');
  assert.ok(fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要留着等人工核对');
});

test('A3h（R9-n2）：`- 版本：v1.10` 这种写法由声明行分支认出来', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n- 版本：v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n- 版本：v1.10\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']).code, 0);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted');
});

test('A3i（R9-4）：`Version: v1.10.` 句末点号不影响补齐', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\nVersion: v1.9.\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\nVersion: v1.10.\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']).code, 0);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted');
});

test('A3j（R10-1）：只有版本历史表、没有声明行 → 不许自动补齐', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\nv1.9 版说明\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  // 只改别处 + 一张历史表（表里本来就列着 v1.9.1、v1.10），没有声明行
  fs.writeFileSync(doc, '# 文档\nv1.10 版说明\n| v1.9 | 旧 |\n| v1.9.1 | 旧 |\n| v1.10 | 拟 |\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 2, p.out);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'pending');
  assert.ok(fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要留着等人工核对');
});

test('A3k（R10-2）：版本号后面还跟着一句话，不算声明行', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n- 版本 v1.10：计划补一段\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 2, p.out);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'pending');
  assert.ok(fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要留着等人工核对');
});

test('A3l（R10-4）：`版本号：v1.10` 也算声明行', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n版本号：v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n版本号：v1.10\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']).code, 0);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted');
});

test('A3m（R11-1）：表格首格 `| 当前版本 | v1.10 |` 也算声明行', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n| 当前版本 | v1.9 |\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n| 当前版本 | v1.10 |\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']).code, 0);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'accepted');
  assert.ok(!fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), 'A3m 日志要撤掉');
});

test('A3n（R11-1）：别处小节标题写着新版本、主声明还是旧的 → 不许补齐', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n当前版本 v1.9\n\n## 版本 v1.10 发布计划\n下版再改。\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 2, p.out);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'pending');
  assert.ok(fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要留着等人工核对');
});

test('A3o（R12-1）：认不出的声明写法（文档版本：v1.9）+ 别处标题 → 不许补齐', (t) => {
  const root = mkdir(t);
  const doc = path.join(root, 'doc.md');
  fs.writeFileSync(doc, '# 文档\n文档版本：v1.9\n');
  const regFile = path.join(root, '.council', 'signoffs.json');
  assert.equal(run(['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1.9', '--to', 'v1.10', '--summary', 'x', '--by', '实施甲']).code, 0);
  const reg0 = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  const shaBefore = reg0.entries[0].sha256_at_propose;
  fs.writeFileSync(doc, '# 文档\n文档版本：v1.9\n\n## 版本 v1.10\n');
  fs.writeFileSync(path.join(root, '.council', 'signoffs.json.journal.json'), JSON.stringify({
    at: '2026-11-25T18:00+08:00', op: 'accept', id: 'S01', doc_abs: doc,
    version_from: 'v1.9', version_to: 'v1.10', sha256_before: shaBefore, by: '签收员',
  }));
  fs.writeFileSync(path.join(root, 'doc2.md'), '# 文档二\n当前版本 v2-proposed\n');
  const p = run(['signoff', '--root', root, '--doc', 'doc2.md', '--from', 'v2-proposed', '--to', 'v2', '--summary', 'y', '--by', '实施甲']);
  assert.equal(p.code, 2, p.out);
  const s01 = JSON.parse(fs.readFileSync(regFile, 'utf8')).entries.find((x) => x.id === 'S01');
  assert.equal(s01.status, 'pending');
  assert.ok(fs.existsSync(path.join(root, '.council', 'signoffs.json.journal.json')), '日志要留着等人工核对');
});

test('E4（L2）：手删 host.outputs 也躲不掉缺快照检查——raw 里出现过的轮次一样要快照', (t) => {
  const ctx = freezeOk(t);
  const all = ['ds', 'glm', 'gpt', 'claude'];
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const s of all) fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r1[s]), '# ' + s + '\n');
  for (const s of all) assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, host.outputs.r1[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  for (const s of all) {
    fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  }
  // 动手脚：删掉 outputs.r1（让旧的检查看不到这一轮），再删掉 r1 的快照
  delete host.outputs.r1;
  fs.writeFileSync(path.join(ctx.cdir, 'host.json'), JSON.stringify(host, null, 2));
  const idxFile = path.join(ctx.cdir, 'evidence-snapshot', 'index.json');
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  idx.rounds = idx.rounds.filter((r) => r.key !== 'r1');
  fs.writeFileSync(idxFile, JSON.stringify(idx, null, 2));
  fs.rmSync(path.join(ctx.cdir, 'evidence-snapshot', 'r1'), { recursive: true, force: true });
  // raw/<席>.r1.txt 还在 → 仍然必须报缺快照
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 2, tl.out);
  assert.match(tl.err, /E_EVIDENCE_SNAPSHOT/);
  assert.match(tl.err, /没有证据快照：.*r1/);
});

// ---------- B：原文多次尝试不覆盖 ----------

function runToVote(ctx, seats = ['ds', 'glm', 'gpt', 'claude']) {
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const s of seats) fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of seats) assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, host.outputs.r1[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  return { host, roster };
}

test('B1（U15）：投票轮先交坏 JSON、再交好票 → 两份原文都留着，tally 正常', (t) => {
  const ctx = freezeOk(t);
  const { host, roster } = runToVote(ctx);
  const sha = roster.packet_sha256;
  // 第一次：坏 JSON（不产出 votes）
  const bad = path.join(ctx.dropDir, host.outputs.r2.ds);
  fs.writeFileSync(bad, '这不是 JSON');
  const c1 = run(['collect', '--seat', 'ds', '--round', '2', '--from', bad, '--dir', ctx.cdir], ctx.env);
  assert.equal(c1.code, 2);
  // 第二次：好票
  const good = path.join(ctx.dropDir, host.outputs.r2.ds);
  fs.writeFileSync(good, JSON.stringify({
    seat: 'ds', provider_model: roster.seats.ds.provider_model, round: 2, packet_sha256: sha,
    votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
    preferred: 'K01', unresolved_fatal_objection: false,
  }));
  assert.equal(run(['collect', '--seat', 'ds', '--round', '2', '--from', good, '--dir', ctx.cdir], ctx.env).code, 0);
  // 第一次的原文还在（没被覆盖）
  const a1 = path.join(ctx.cdir, 'raw', 'ds.r2.txt');
  const a2 = path.join(ctx.cdir, 'raw', 'ds.r2.a2.txt');
  assert.ok(fs.existsSync(a1) && fs.existsSync(a2), '两次尝试都要留原文');
  assert.equal(fs.readFileSync(a1, 'utf8'), '这不是 JSON', '第一次的原文不许被盖掉');
  // 其余席补齐后 tally 能用第二份原文重推
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const s of ['glm', 'gpt', 'claude']) {
    const f = path.join(ctx.dropDir, host.outputs.r2[s]);
    fs.writeFileSync(f, JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', f, '--dir', ctx.cdir], ctx.env).code, 0);
  }
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
});

// ---------- C：两模式 + 一席一目录 + 隔离声明 ----------

test('C1（U14）：一席一目录 —— 输出落在各自的随机子目录，互不相同', (t) => {
  const ctx = freezeOk(t);
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const outs = Object.values(host.outputs.r1);
  const dirs = outs.map((o) => o.split('/')[0]);
  for (const o of outs) assert.match(o, /^[0-9a-f]{10}\/r1-[0-9a-f]{10}\.out$/);
  assert.equal(new Set(dirs).size, dirs.length, '每个席位要有自己的目录');
  for (const o of outs) assert.ok(fs.existsSync(path.join(ctx.dropDir, o.split('/')[0])), '席位目录要先建出来');
  assert.equal(host.isolation.mode, 'host');
  assert.equal(host.isolation.path_restriction, false, '宿主席位：路径限制默认未声明');
  assert.equal(host.isolation.runs.r1.ds, 'host', '实际运行模式按轮按席记');
});

test('C2：direct 模式 —— 脚本直调、脚本落盘，模型没有文件系统', (t) => {
  const ctx = freezeOk(t);
  const fake = JSON.stringify({ 'deepseek/deepseek-v4-pro': '# ds\n立场：够用\n' });
  const r = run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: fake });
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /direct 模式/);
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  assert.equal(host.isolation.mode, 'direct');
  // 声明值不许被 direct 改写（R3-1）：这是宿主能力，只能由人声明
  assert.equal(host.isolation.path_restriction, false, 'direct 不许把 path_restriction 改成 true');
  assert.equal(host.isolation.runs.r1.ds, 'direct', '实际运行模式要按轮按席记下来');
  // 宿主席位定义不应被写出来（direct 不需要）
  const agentDefs = fs.existsSync(ctx.agents) ? fs.readdirSync(ctx.agents).filter((f) => f.startsWith('cs-')) : [];
  assert.equal(agentDefs.length, 0, 'direct 模式不该写席位定义');
  // 原文与收票落盘了
  assert.ok(fs.existsSync(path.join(ctx.cdir, 'raw', 'ds.r1.txt')));
  // 提示词里不许出现本机路径与 WROTE 行（R3-8）
  const rawText = fs.readFileSync(path.join(ctx.cdir, 'raw', 'ds.r1.txt'), 'utf8');
  assert.ok(!rawText.includes('WROTE'), 'direct 的回复里不该有 WROTE');
});

// R3-1：先 direct 再 host 不能把闸门洗白
test('C5（R3-1）：本机档先 direct 跑一轮，再开宿主席位仍被 E_ISOLATION 拦住', (t) => {
  const localRoster = {
    'deepseek/deepseek-v4-pro': { local: 'ollama/ds' },
    'zhipu/glm-5.3': { local: 'ollama/glm' },
    'openai/gpt-6.2-sol': { local: 'ollama/gpt' },
    'anthropic/claude-opus-5-5': { local: 'ollama/claude' },
  };
  const ctx = freezeOk(t, { privacy: '本机', routes: { ds: 'local', glm: 'local', gpt: 'local', claude: 'local' }, roster: localRoster });
  const fake = JSON.stringify({ 'ollama/ds': '# ds\n本地\n' });
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: fake }).code, 0);
  const host = run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env);
  assert.equal(host.code, 2);
  assert.match(host.err, /E_ISOLATION/, 'direct 跑过不许代表宿主支持路径限制');
});

test('C3（U14）：本机场次 + 宿主席位未声明路径限制 → E_ISOLATION；direct 可跑', (t) => {
  const localRoster = {
    'deepseek/deepseek-v4-pro': { local: 'ollama/ds' },
    'zhipu/glm-5.3': { local: 'ollama/glm' },
    'openai/gpt-6.2-sol': { local: 'ollama/gpt' },
    'anthropic/claude-opus-5-5': { local: 'ollama/claude' },
  };
  const ctx = freezeOk(t, { privacy: '本机', routes: { ds: 'local', glm: 'local', gpt: 'local', claude: 'local' }, roster: localRoster });
  const host = run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env);
  assert.equal(host.code, 2);
  assert.match(host.err, /E_ISOLATION/);
  const fake = JSON.stringify({ 'ollama/ds': '# ds\n本地立场\n' });
  const direct = run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: fake });
  assert.equal(direct.code, 0, direct.err || direct.out);
});

test('C4：direct 模式审核席 —— 直调交卷、收卷落 record', (t) => {
  const ctx = freezeOk(t);
  runToVote(ctx);
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    const f = path.join(ctx.dropDir, host.outputs.r2[s]);
    fs.writeFileSync(f, JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', f, '--dir', ctx.cdir], ctx.env).code, 0);
  }
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 0);
  const fake = JSON.stringify({ 'relay/kimi-k3': JSON.stringify({ reviewer: 'review-1', verdict: 'pass', issues: [] }) });
  const r = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: fake });
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /pass/);
  const rec = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'reviews', 'review-1.json'), 'utf8'));
  assert.equal(rec.verdict, 'pass');
  assert.ok(rec.conclusion_sha256, 'direct 审核同样要绑结论');
});

// R3-3：不带 --from 的就地收件（投票轮）要能校验「已有的最新一份」，不能被尝试号顶掉
test('B2（R3-3）：就地收件（不带 --from）仍然可用', (t) => {
  const ctx = freezeOk(t);
  const { roster } = runToVote(ctx);
  // 直接把票写到 raw/ds.r2.txt，再不带 --from 收
  const rawFile = path.join(ctx.cdir, 'raw', 'ds.r2.txt');
  fs.writeFileSync(rawFile, JSON.stringify({
    seat: 'ds', provider_model: roster.seats.ds.provider_model, round: 2, packet_sha256: roster.packet_sha256,
    votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
    preferred: 'K01', unresolved_fatal_objection: false,
  }));
  const r = run(['collect', '--seat', 'ds', '--round', '2', '--dir', ctx.cdir], ctx.env);
  assert.equal(r.code, 0, r.err || r.out);
  assert.ok(fs.existsSync(path.join(ctx.cdir, 'votes', 'ds.json')), '就地收件应产出选票');
  assert.ok(!fs.existsSync(path.join(ctx.cdir, 'raw', 'ds.r2.a2.txt')), '就地收件不该多开一个尝试号');
});

// R3-13：direct 投票轮里「交了坏 JSON」不算交过——重跑要重试该席，不能当成已交静默放过
test('C6（R3-13）：direct 投票轮坏 JSON 失败 → 重跑会重试（不是静默跳过）', (t) => {
  const ctx = freezeOk(t);
  const { host, roster } = runToVote(ctx);
  const bad = JSON.stringify(Object.fromEntries(['ds', 'glm', 'gpt', 'claude'].map((s) => [roster.seats[s].provider_model, '这不是 JSON'])));
  const r1 = run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: bad });
  assert.notEqual(r1.code, 0, '全都交了坏 JSON，应当报错');
  for (const s of ['ds', 'glm', 'gpt', 'claude']) assert.ok(!fs.existsSync(path.join(ctx.cdir, 'votes', `${s}.json`)), `${s} 不该有票`);
  // 换成好 JSON 重跑：每一席都要被重试（旧实现会因 raw 已存在而跳过）
  const ballot = (s) => JSON.stringify({
    seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
    votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
    preferred: 'K01', unresolved_fatal_objection: false,
  });
  const good = JSON.stringify(Object.fromEntries(['ds', 'glm', 'gpt', 'claude'].map((s) => [roster.seats[s].provider_model, ballot(s)])));
  const r2 = run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: good });
  assert.equal(r2.code, 0, r2.err || r2.out);
  for (const s of ['ds', 'glm', 'gpt', 'claude']) assert.ok(fs.existsSync(path.join(ctx.cdir, 'votes', `${s}.json`)), `${s} 重跑后应有票`);
});

// R3-16：非投票轮重复收件 → E_ALREADY（不许悄悄落到 .a2）
test('C7（R3-16）：盲答轮重复收同一席 → E_ALREADY', (t) => {
  const ctx = freezeOk(t);
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const f = path.join(ctx.dropDir, host.outputs.r1.ds);
  fs.writeFileSync(f, '# ds\n第一份\n');
  assert.equal(run(['collect', '--seat', 'ds', '--round', '1', '--from', f, '--dir', ctx.cdir], ctx.env).code, 0);
  fs.writeFileSync(f, '# ds\n第二份\n');
  const again = run(['collect', '--seat', 'ds', '--round', '1', '--from', f, '--dir', ctx.cdir], ctx.env);
  assert.equal(again.code, 2);
  assert.match(again.err, /E_ALREADY/);
  assert.ok(!fs.existsSync(path.join(ctx.cdir, 'raw', 'ds.r1.a2.txt')), '不该多出一份 .a2');
  assert.equal(fs.readFileSync(path.join(ctx.cdir, 'raw', 'ds.r1.txt'), 'utf8'), '# ds\n第一份\n', '第一份原文不许被覆盖');
});

// R3-17：isolation.runs 按席合并，逐席补跑不丢记录
test('C8（R3-17）：先 host 跑 ds，再 direct 跑 glm → 两条记录都留着', (t) => {
  const ctx = freezeOk(t);
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--seat', 'ds', '--agents-dir', ctx.agents], ctx.env).code, 0);
  const fake = JSON.stringify({ 'zhipu-open/glm-5.3-flashx': '# glm\n' });
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--seat', 'glm', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: fake }).code, 0);
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  assert.equal(host.isolation.runs.r1.ds, 'host');
  assert.equal(host.isolation.runs.r1.glm, 'direct');
});

// R3-20：direct 的提示词里不许出现路径与 WROTE（直接调 prompts，不靠假模型回显）
test('C9（R3-8 断言补强）：direct 提示词不含 outPath / WROTE', async () => {
  const { buildSeatPrompt } = await import('./lib/prompts.mjs');
  const base = {
    packet: { id: 'council-x', mode: 'evaluate', rounds: 2, threshold: { text: '3/4' } },
    packetText: '# t\n正文\n', packetSha256: 'a'.repeat(64),
    seat: { seat: 'ds', provider_model: 'x/y', route: 'relay', standing: true },
    round: 1, candidates: null, advisories: null, peers: null, own: null,
    outPath: 'C:/Users/Public/drop/SECRET-path.out', respond: false,
  };
  const direct = buildSeatPrompt({ ...base, direct: true });
  assert.ok(!direct.includes('SECRET-path'), 'direct 提示词不许带输出路径');
  assert.ok(!direct.includes('WROTE'), 'direct 提示词不许带 WROTE 指令');
  assert.match(direct, /没有文件系统|不要写任何文件/);
  const host = buildSeatPrompt({ ...base, direct: false });
  assert.ok(host.includes('SECRET-path'), '宿主席位提示词仍应给出输出路径');
});

// ---------- U19 / U21（签收员 M12 确认后的口径） ----------

// 造一个「外席投不可以 + 文件证据」的场次，跑到投票轮收完票（不回应）
function sceneWithMustRespond(t) {
  const ctx = freezeOk(t, { ext: true });
  const all = ['ds', 'glm', 'gpt', 'claude', 'ext'];
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const s of all) fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of all) assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, host.outputs.r1[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const s of all) {
    const recommend = s !== 'ext';   // 外席投「不可以」，触发必须回应
    fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: recommend ? 'K01' : 'NONE', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  }
  return { ...ctx, roster };
}

// U19：回应必须能从原文重推；手改 responses/ 里的 json → tally 拒收（措辞写明「是回应」）
test('D1（U19）：手改 responses/<席>.json → tally 拒收 E_VOTE_RAW_MISMATCH（回应）', (t) => {
  const ctx = sceneWithMustRespond(t);
  const respFile = path.join(ctx.dir, 'resp.json');
  fs.writeFileSync(respFile, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '采纳', reason: '有理' }] }));
  assert.equal(run(['collect', '--seat', 'ds', '--respond', '--from', respFile, '--dir', ctx.cdir], ctx.env).code, 0);
  const p = path.join(ctx.cdir, 'responses', 'ds.json');
  const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
  obj.advisory_responses[0].response = '不采纳';
  fs.writeFileSync(p, JSON.stringify(obj, null, 2));
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 2);
  assert.match(tl.err, /E_VOTE_RAW_MISMATCH/);
  assert.match(tl.err, /回应/);
});

// U19：回应原文丢了 → 明确拒收（不许静默放行）
test('D2（U19）：缺 raw/<席>.response.txt → tally 拒收并说明无法复核', (t) => {
  const ctx = sceneWithMustRespond(t);
  const respFile = path.join(ctx.dir, 'resp.json');
  fs.writeFileSync(respFile, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '采纳', reason: '有理' }] }));
  assert.equal(run(['collect', '--seat', 'ds', '--respond', '--from', respFile, '--dir', ctx.cdir], ctx.env).code, 0);
  fs.unlinkSync(path.join(ctx.cdir, 'raw', 'ds.response.txt'));
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 2);
  assert.match(tl.err, /E_VOTE_RAW_MISMATCH/);
  assert.match(tl.err, /回应原文|无法复核/);
});

// U21：direct 能跑回应轮（签收员验收项第 1、2 条）
test('D3（U21）：seat --respond --mode direct 跑完，落 responses 并归档原文；tally 通过', (t) => {
  const ctx = sceneWithMustRespond(t);
  const fake = JSON.stringify(Object.fromEntries(['deepseek/deepseek-v4-pro', 'zhipu-open/glm-5.3-flashx', 'relay/gpt-6.2-sol', 'relay/claude-opus-5-5'].map((pm) => [pm, JSON.stringify({ advisory_responses: [{ advisory_id: 'A01', response: '采纳', reason: '这条成立' }] })])));
  const r = run(['seat', ctx.cdir, '--round', '2', '--respond', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: fake });
  assert.equal(r.code, 0, r.err || r.out);
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    assert.ok(fs.existsSync(path.join(ctx.cdir, 'responses', `${s}.json`)), `${s} 应有回应`);
    assert.ok(fs.existsSync(path.join(ctx.cdir, 'raw', `${s}.response.txt`)), `${s} 应有回应原文`);
  }
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const concl = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'conclusion.json'), 'utf8'));
  assert.equal(concl.status, 'ok', '四常驻席都回应了，状态应是 ok');
});

// ---------- U18 证据快照（签收员 M12 定：每轮开席都拍，tally 读最早一份；缺失报 E_EVIDENCE_SNAPSHOT） ----------

test('E1（U18）：票引用了第 5 行、文件当时只有 3 行 → 作废；事后补行重算，结论不变', (t) => {
  const ctx = freezeOk(t);
  // 先放好 notes.md（3 行），这样第 1 轮开席时快照里就是 3 行
  fs.writeFileSync(path.join(ctx.cdir, 'notes.md'), '第一行\n第二行\n第三行\n');
  const all = ['ds', 'glm', 'gpt', 'claude'];
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const s of all) fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of all) assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, host.outputs.r1[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  // 第 1 轮之后把文件补到 5 行（模拟「事后改证据」）
  fs.writeFileSync(path.join(ctx.cdir, 'notes.md'), '第一行\n第二行\n第三行\n第四行\n第五行\n');
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  const ev = [{ kind: 'file', ref: 'notes.md:5' }];
  for (const s of all) {
    fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  }
  const t1 = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(t1.code, 0, t1.err || t1.out);
  const c1 = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'conclusion.json'), 'utf8'));
  const sha1 = crypto.createHash('sha256').update(fs.readFileSync(path.join(ctx.cdir, 'conclusion.json'))).digest('hex');
  assert.deepEqual(c1.passed, [], 'r1 快照里 notes.md 只有 3 行，第 5 行越界 → 四票作废');
  // 再给文件补行（票与包一个字节没动），重算：必须与第一次完全一致
  fs.writeFileSync(path.join(ctx.cdir, 'notes.md'), '第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行\n');
  const t2 = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(t2.code, 0, t2.err || t2.out);
  const sha2 = crypto.createHash('sha256').update(fs.readFileSync(path.join(ctx.cdir, 'conclusion.json'))).digest('hex');
  assert.equal(sha2, sha1, '同一份票重算，结论必须逐字节一致（硬判据）');
  const detail = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  assert.deepEqual(detail.evidence_snapshot.rounds.slice(0, 2), ['r1', 'r2'], '每轮开席都拍，按轮次排');
});

test('E2（U18）：没有证据快照 → tally 拒收 E_EVIDENCE_SNAPSHOT', (t) => {
  const ctx = freezeOk(t);
  const all = ['ds', 'glm', 'gpt', 'claude'];
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const s of all) fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r1[s]), `# ${s}\n`);
  for (const s of all) run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, host.outputs.r1[s]), '--dir', ctx.cdir], ctx.env);
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  for (const s of all) {
    fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:3' }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  }
  fs.rmSync(path.join(ctx.cdir, 'evidence-snapshot'), { recursive: true, force: true });
  const r = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(r.code, 2);
  assert.match(r.err, /E_EVIDENCE_SNAPSHOT/);
});

test('E3（U18）：upgrade 给旧场次补拍快照（标 backfilled），tally 可用且照实记', (t) => {
  const ctx = freezeOk(t);
  fs.writeFileSync(path.join(ctx.cdir, 'notes.md'), '一\n二\n三\n四\n五\n');
  const all = ['ds', 'glm', 'gpt', 'claude'];
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents], ctx.env).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const s of all) fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r1[s]), `# ${s}\n`);
  for (const s of all) run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, host.outputs.r1[s]), '--dir', ctx.cdir], ctx.env);
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', ctx.agents], ctx.env).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  for (const s of all) {
    fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'notes.md:5' }] }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(ctx.dropDir, host.outputs.r2[s]), '--dir', ctx.cdir], ctx.env).code, 0);
  }
  // 模拟「1.26.0 之前建的场次」：快照被清掉
  fs.rmSync(path.join(ctx.cdir, 'evidence-snapshot'), { recursive: true, force: true });
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 2);          // 先拒
  const up = run(['upgrade', '--dir', ctx.cdir], ctx.env);                   // 显式补拍
  assert.equal(up.code, 0, up.err || up.out);
  const tl = run(['tally', '--dir', ctx.cdir], ctx.env);
  assert.equal(tl.code, 0, tl.err || tl.out);
  const detail = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'tally.json'), 'utf8'));
  assert.equal(detail.evidence_snapshot.backfilled, true, 'tally 要照实记「这是补拍的」');
  assert.ok((detail.candidates ?? []).some((c) => c.candidate_id === 'K01' && c.outcome === 'passed'), '补拍后票要真的有效（K01 通过），否则「tally 可用」是假的');
  assert.deepEqual(detail.void_votes, [], '补拍后不该有作废票');
});

// ---------- 1.27.9：direct 模式空回复算失败、不落空盘、重跑可补问 ----------

test('C10：direct 盲答轮空回复 → 失败不落盘、stderr 点名，换好回复重跑只补问该席', (t) => {
  const ctx = freezeOk(t);
  const emptyFake = JSON.stringify({ 'deepseek/deepseek-v4-pro': '' });
  const r1 = run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: emptyFake });
  assert.notEqual(r1.code, 0, 'ds 回空串，应当非零退出');
  assert.equal(r1.code, 2);
  assert.match(r1.out, /ds\s+失败：.*空/);
  assert.match(r1.err, /E_NO_RAW/);
  assert.match(r1.err, /ds/);
  const dsRaw = path.join(ctx.cdir, 'raw', 'ds.r1.txt');
  assert.ok(!fs.existsSync(dsRaw), '空回复不该落 raw/ds.r1.txt');
  for (const s of ['glm', 'gpt', 'claude']) {
    assert.ok(fs.existsSync(path.join(ctx.cdir, 'raw', `${s}.r1.txt`)), `其余席 ${s} 仍应正常落盘`);
  }
  // 换成好回复重跑：ds 被重问，已交过的其余三席跳过（给 __THROW__ 确认不会重调）
  const goodFake = JSON.stringify({
    'deepseek/deepseek-v4-pro': '# ds\n补问后的有效立场\n',
    'zhipu-open/glm-5.3-flashx': '__THROW__',
    'relay/gpt-6.2-sol': '__THROW__',
    'relay/claude-opus-5-5': '__THROW__',
  });
  const r2 = run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: goodFake });
  assert.equal(r2.code, 0, r2.err || r2.out);
  assert.match(r2.out, /ds\s+直调/);
  for (const s of ['glm', 'gpt', 'claude']) assert.match(r2.out, new RegExp(`${s}\\s+已交过，跳过`));
  assert.equal(fs.readFileSync(dsRaw, 'utf8'), '# ds\n补问后的有效立场\n');
});

test('C11：direct 盲答轮遗留空回复文件 raw/ds.r1.txt → 重跑重问并覆盖，非空席跳过不动', (t) => {
  const ctx = freezeOk(t);
  const rawDir = path.join(ctx.cdir, 'raw');
  fs.mkdirSync(rawDir, { recursive: true });
  const dsRaw = path.join(rawDir, 'ds.r1.txt');
  const glmRaw = path.join(rawDir, 'glm.r1.txt');
  fs.writeFileSync(dsRaw, '', 'utf8');
  fs.writeFileSync(glmRaw, '# glm\n已有正文\n', 'utf8');
  const fake = JSON.stringify({
    'deepseek/deepseek-v4-pro': '# ds\n重问后的新正文\n',
    'zhipu-open/glm-5.3-flashx': '__THROW__',
  });
  const r = run(['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents, '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: fake });
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /ds\s+直调/);
  assert.match(r.out, /glm\s+已交过，跳过/);
  assert.equal(fs.readFileSync(dsRaw, 'utf8'), '# ds\n重问后的新正文\n', '旧空壳应被新回复覆盖');
  assert.ok(!fs.existsSync(path.join(rawDir, 'ds.r1.a2.txt')), '盲答轮覆盖旧空壳不应多出 .a2 文件');
  assert.equal(fs.readFileSync(glmRaw, 'utf8'), '# glm\n已有正文\n', '已有非空原文一字节不许碰');
});

test('C12：direct 审核席空回复 → 失败不留记录，换好回复重跑由第二位交卷', (t) => {
  const ctx = freezeOk(t);
  runToVote(ctx);
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    const f = path.join(ctx.dropDir, host.outputs.r2[s]);
    fs.writeFileSync(f, JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', f, '--dir', ctx.cdir], ctx.env).code, 0);
  }
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 0);
  const emptyFake = JSON.stringify({ 'relay/kimi-k3': '' });
  const r1 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: emptyFake });
  assert.notEqual(r1.code, 0, '审核席回空串，应当非零退出');
  assert.equal(r1.code, 2);
  assert.match(r1.err, /E_NO_RAW/);
  assert.match(r1.err, /review-1/);
  assert.match(r1.err, /空/);
  const reviewsDir = path.join(ctx.cdir, 'reviews');
  assert.ok(!fs.existsSync(reviewsDir) || fs.readdirSync(reviewsDir).length === 0, '空回复时 reviews/ 下不应有记录');
  assert.ok(!fs.existsSync(path.join(ctx.cdir, 'raw', 'review-review-1.txt')), '空回复时不应落审核原文');
  // 换成有内容的回复重跑：第一位已登记在册，重跑由第二位交卷
  const goodFake = JSON.stringify({ 'relay/kimi-k3': JSON.stringify({ reviewer: 'review-2', verdict: 'pass', issues: [] }) });
  const r2 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: goodFake });
  assert.equal(r2.code, 0, r2.err || r2.out);
  assert.match(r2.out, /review-2.*pass/);
  const rec = JSON.parse(fs.readFileSync(path.join(reviewsDir, 'review-2.json'), 'utf8'));
  assert.equal(rec.verdict, 'pass');
  assert.ok(rec.conclusion_sha256, '第二位审核席交卷同样要绑结论');
});

// ---------- 1.27.9（续）：审核席没交卷后出不了终稿 ----------

function runToTally(ctx) {
  runToVote(ctx);
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const roster = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8'));
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    const f = path.join(ctx.dropDir, host.outputs.r2[s]);
    fs.writeFileSync(f, JSON.stringify({
      seat: s, provider_model: roster.seats[s].provider_model, round: 2, packet_sha256: roster.packet_sha256,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', f, '--dir', ctx.cdir], ctx.env).code, 0);
  }
  assert.equal(run(['tally', '--dir', ctx.cdir], ctx.env).code, 0);
}

test('C13：direct 审核席空回复没交卷自动记失败，重跑交卷后 status 通过且可 finalize', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const emptyFake = JSON.stringify({ 'relay/kimi-k3': '' });
  const r1 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: emptyFake });
  assert.notEqual(r1.code, 0);
  assert.equal(r1.code, 2);
  assert.match(r1.err, /E_NO_RAW/);
  assert.doesNotMatch(r1.err, /出终稿前要处理/);
  assert.match(r1.err, /已自动记失败/);
  const reviewsDir = path.join(ctx.cdir, 'reviews');
  assert.ok(!fs.existsSync(reviewsDir) || fs.readdirSync(reviewsDir).length === 0, '空回复不应留下交卷记录');
  const meta1 = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'review.json'), 'utf8'));
  const s1 = meta1.seats.find((s) => s.name === 'review-1');
  assert.ok(s1 && s1.failed, 'review-1 应自动记下 failed');
  assert.match(s1.failed.reason, /空/);
  assert.equal(s1.failed.reason, '空回复：模型回了空文、没有内容（未落盘）');
  assert.equal(s1.failed.by, '脚本');
  assert.ok(s1.failed.at);
  // 换成好回复重跑：交卷的是第二位
  const goodFake = JSON.stringify({ 'relay/kimi-k3': JSON.stringify({ reviewer: 'review-2', verdict: 'pass', issues: [] }) });
  const r2 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: goodFake });
  assert.equal(r2.code, 0, r2.err || r2.out);
  assert.ok(fs.existsSync(path.join(reviewsDir, 'review-2.json')));
  assert.ok(!fs.existsSync(path.join(reviewsDir, 'review-1.json')));
  // status 显示审核席交卷 ✔ 且写明有人没交卷
  const st = run(['status', '--dir', ctx.cdir], ctx.env);
  assert.equal(st.code, 0, st.err || st.out);
  assert.match(st.out, /✔\s+审核席交卷.*1 位没交卷，已记失败/);
  // finalize 成功，终稿 README 与 manifest 如实记录
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 0, fin.err || fin.out);
  const finalReadme = fs.readFileSync(path.join(ctx.cdir, 'final', 'README.md'), 'utf8');
  assert.match(finalReadme, /review-1.*→ 没交卷：.*记的失败/);
  assert.match(finalReadme, /review-2.*→ `reviews\/review-2\.json`/);
  const manifest = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'final', 'manifest.json'), 'utf8'));
  const m1 = manifest.reviews.find((x) => x.name === 'review-1');
  const m2 = manifest.reviews.find((x) => x.name === 'review-2');
  assert.equal(m1.status, 'failed');
  assert.equal(m2.status, 'delivered');
  assert.equal(run(['verify', path.join(ctx.cdir, 'final')], ctx.env).code, 0);
});

test('C14：direct 审核席回非 JSON 没交卷 → E_PARSE 且自动记失败', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const badFake = JSON.stringify({ 'relay/kimi-k3': '这不是 JSON，只是普通说明文本' });
  const r1 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: badFake });
  assert.notEqual(r1.code, 0);
  assert.equal(r1.code, 2);
  assert.match(r1.err, /E_PARSE/);
  assert.ok(!fs.existsSync(path.join(ctx.cdir, 'reviews', 'review-1.json')));
  const meta = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'review.json'), 'utf8'));
  const s1 = meta.seats.find((s) => s.name === 'review-1');
  assert.ok(s1 && s1.failed, '非 JSON 解析失败也应自动记下 failed');
  assert.equal(s1.failed.by, '脚本');
  assert.ok(s1.failed.reason && s1.failed.at);
});

test('C15：审核席全都没交卷 → finalize 仍然报 E_NOT_REVIEWED', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const r1 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: JSON.stringify({ 'relay/kimi-k3': '' }) });
  assert.equal(r1.code, 2);
  const r2 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: JSON.stringify({ 'relay/kimi-k3': '不是 JSON' }) });
  assert.equal(r2.code, 2);
  const st = run(['status', '--dir', ctx.cdir], ctx.env);
  assert.equal(st.code, 0, st.err || st.out);
  assert.match(st.out, /✗\s+审核席交卷；2 位没交卷，已记失败/);
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 2);
  assert.match(fin.err, /E_NOT_REVIEWED/);
  assert.match(fin.err, /review-1/);
  assert.match(fin.err, /review-2/);
});

test('C16：宿主审核席超时没交卷不记失败，review --abandon 放弃后再开席可 finalize', (t) => {
  const ctx = freezeOk(t);
  runToTally(ctx);
  const h1 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--agents-dir', ctx.agents, '--timeout', '1'], ctx.env);
  assert.equal(h1.code, 2);
  assert.match(h1.err, /E_NO_RAW/);
  assert.match(h1.err, /--abandon/);
  const meta1 = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'review.json'), 'utf8'));
  const s1 = meta1.seats.find((s) => s.name === 'review-1');
  assert.ok(s1 && !s1.failed, '宿主审核席超时不许自动记失败');
  // --abandon 不带原因 → E_USAGE
  const abNoReason = run(['review', '--dir', ctx.cdir, '--abandon', 'review-1'], ctx.env);
  assert.equal(abNoReason.code, 1);
  assert.match(abNoReason.err, /E_USAGE/);
  // 带原因 → rc 0
  const abOk = run(['review', '--dir', ctx.cdir, '--abandon', 'review-1', '--reason', '宿主会话超时未交卷'], ctx.env);
  assert.equal(abOk.code, 0, abOk.err || abOk.out);
  assert.match(abOk.out, /review-1/);
  assert.match(abOk.out, /宿主会话超时未交卷/);
  const meta2 = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'review.json'), 'utf8'));
  assert.equal(meta2.seats.find((s) => s.name === 'review-1').failed.reason, '宿主会话超时未交卷');
  // 再开一位 direct 审核席交卷 → finalize rc 0
  const goodFake = JSON.stringify({ 'relay/kimi-k3': JSON.stringify({ reviewer: 'review-2', verdict: 'pass', issues: [] }) });
  const r2 = run(['review', '--dir', ctx.cdir, '--model', 'relay/kimi-k3', '--mode', 'direct'], { ...ctx.env, COUNCIL_FAKE_MODEL: goodFake });
  assert.equal(r2.code, 0, r2.err || r2.out);
  const fin = run(['finalize', '--dir', ctx.cdir], ctx.env);
  assert.equal(fin.code, 0, fin.err || fin.out);
  // 对已交卷的那位 --abandon → E_ALREADY
  const abDelivered = run(['review', '--dir', ctx.cdir, '--abandon', 'review-2', '--reason', '试图放弃已交卷的席'], ctx.env);
  assert.equal(abDelivered.code, 2);
  assert.match(abDelivered.err, /E_ALREADY/);
});

// Q21：写操作显式署名，查询和模型替补保留各自的参数语义。
test('Q21 发起签收不能代填作者，查询免署名', (t) => {
  const root = mkdir(t);
  fs.writeFileSync(path.join(root, 'doc.md'), '当前版本 v1-proposed\n');
  const args = ['signoff', '--root', root, '--doc', 'doc.md', '--from', 'v1-proposed', '--to', 'v1', '--summary', '测试'];
  for (const extra of [[], ['--by', '　']]) {
    const bad = run([...args, ...extra]);
    assert.equal(bad.code, 1, bad.out);
    assert.match(bad.err, /E_USAGE.*--by/);
    assert(!fs.existsSync(path.join(root, '.council')));
  }
  assert.equal(run([...args, '--by', '实施乙']).code, 0);
  for (const cmd of ['signoff', 'mailbox']) assert.equal(run([cmd, '--root', root, '--list']).code, 0);
});

for (const cmd of ['freeze', 'run']) {
  test('Q21 ' + cmd + ' 处理议题包前拒绝缺失和不合格的签收人', (t) => {
    const dir = mkdir(t);
    const packet = path.join(dir, 'dummy.md');
    const bad = run([cmd, packet]);
    assert.equal(bad.code, 2);
    assert.match(bad.err, /没有签名人/);
    assert.match(run([cmd, packet, '--by', '实施乙']).err, /实现方不得代签/);
    assert.match(run([cmd, packet, '--by', ' 签收员 ']).err, /E_PACKET_READ/);
    assert.deepEqual(fs.readdirSync(dir), []);
  });
}

test('Q21 清理席位先验角色，缺署名不动席位文件', (t) => {
  const ctx = freezeOk(t);
  const args = ['seat', ctx.cdir, '--round', '1', '--agents-dir', ctx.agents];
  assert.equal(run(args, ctx.env).code, 0);
  const snapshot = () => fs.readdirSync(ctx.agents).sort().map(f => [f, fs.readFileSync(path.join(ctx.agents, f))]);
  const before = snapshot();
  assert(before.length > 0);
  for (const extra of [[], ['--by', '实现方']]) {
    const r = run([...args, '--clean', ...extra], ctx.env);
    assert.equal(r.code, 2);
    assert.match(r.err, /没有签名人|实现方不得代签/);
    assert.deepEqual(snapshot(), before);
  }
  assert.equal(run([...args, '--clean', '--by', '签收员'], ctx.env).code, 0);
  assert.deepEqual(snapshot(), []);
});

test('Q21 问题提出和关闭各自要求作者，查询不需要作者', (t) => {
  const root = mkdir(t);
  const args = ['issue', '--dir', root];
  const file = path.join(root, 'issues.json');
  const add = [...args, '--add', '--severity', 'medium', '--problem', '测试'];
  assert.equal(run(args).code, 0);
  assert.equal(run(add).code, 1);
  assert(!fs.existsSync(file));
  assert.equal(run([...add, '--by', '  实施乙 ']).code, 0);
  const before = fs.readFileSync(file);
  assert.equal(JSON.parse(before)[0].raised_by, '实施乙');
  assert.equal(run([...args, '--close', 'I01']).code, 1);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(run([...args, '--close', 'I01', '--by', ' 测试作者 ']).code, 0);
  assert.equal(JSON.parse(fs.readFileSync(file))[0].closed_by, '测试作者');
});

test('Q21 豁免只认 --reason，--note 不得代替，且只认决策人', (t) => {
  const root = mkdir(t);
  const args = ['issue', '--dir', root];
  const file = path.join(root, 'issues.json');
  assert.equal(run([...args, '--add', '--severity', 'high', '--problem', '待核', '--by', '实施乙']).code, 0);
  const before = fs.readFileSync(file);
  const waive = [...args, '--waive', 'I01'];
  for (const extra of [['裁定员', '--note', '不能代用'], ['裁定员', '--reason', '　'], ['签收员', '--reason', '不同权限']]) {
    const r = run([...waive, '--by', ...extra]);
    assert.equal(r.code, 2);
    assert.match(r.err, /E_ISSUE/);
    assert.deepEqual(fs.readFileSync(file), before);
  }
  assert.equal(run([...waive, '--by', ' 裁定员 ', '--reason', '注明依据']).code, 0);
  const [row] = JSON.parse(fs.readFileSync(file));
  assert.equal(row.status, 'waived');
  assert.equal(row.closed_by, '裁定员');
});

test('Q21 封存先校验说明，再校验签收人', (t) => {
  const root = mkdir(t);
  const args = ['seal', '--dir', root];
  assert.match(run(args).err, /E_USAGE.*--note/);
  const file = path.join(root, 'sealed.json');
  assert.equal(run([...args, '--note', '待复核']).code, 2);
  assert.equal(run([...args, '--note', '待复核', '--by', '实施乙']).code, 2);
  assert(!fs.existsSync(file));
  assert.equal(run([...args, '--note', '待复核', '--by', ' 裁定员 ']).code, 0);
  assert.equal(JSON.parse(fs.readFileSync(file)).by, '裁定员');
});

test('Q21 状态与帮助说明自报身份，替补仍按模型处理', (t) => {
  const ctx = freezeOk(t);
  const r = run(['status', '--dir', ctx.cdir], ctx.env);
  assert.equal(r.code, 0);
  assert.match(r.out, /身份是自报字符串，防误操作、不防冒充/);
  const help = run(['--help']).out;
  assert.match(help, /--by 必填，不默认/);
  for (const pattern of [/signoff .*--doc .*--by/, /mailbox .*--ask .*--by/, /mailbox .*--letter .*--by/, /substitute .*--by <model_key>/]) assert.match(help, pattern);
});
