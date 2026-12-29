// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 信箱回归：发请求 → 她回执 → 自动记账；实现方签名的回执必须拒收；文档被改过不许签。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { ask, letter, status, sync } from './lib/mailbox.mjs';
import { propose, loadRegistry, registryPath } from './lib/signoff.mjs';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');
const run = (args) => {
  try { return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' }) }; }
  catch (e) { return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' }; }
};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-mail-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const doc = path.join(root, '03-共同', '规格.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, ['# 规格', '', '> 当前版本 **v2.0-proposed**（等签收）。', ''].join(String.fromCharCode(10)));
  const reg = path.join(root, '03-共同', '签收台.json');
  const p = run(['signoff', '--root', root, '--doc', '03-共同/规格.md', '--from', 'v2.0-proposed', '--to', 'v2.0', '--summary', '补一节信箱', '--registry', reg, '--by', '实施甲']);
  assert.equal(p.code, 0, p.err || p.out);
  return { root, doc, reg };
}

const box = (root, ...rest) => path.join(root, '03-共同', '信箱', ...rest);

test('发请求 → 她回执 → 自动记账（含见证）', (t) => {
  const f = fixture(t);
  const ask = run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']);
  assert.equal(ask.code, 0, ask.err || ask.out);
  assert.match(ask.out, /已发到信箱：M01/);

  // 人读版存在，且写着回执怎么放
  const md = fs.readFileSync(box(f.root, '出', 'M01.md'), 'utf8');
  assert.match(md, /请签收 S01/);
  assert.match(md, /doc_sha256_seen/);

  // 还没回执时：sync 什么都不做
  const empty = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
  assert.match(empty.out, /没有回执/);

  // 她写回执
  const req = JSON.parse(fs.readFileSync(box(f.root, '出', 'M01.json'), 'utf8'));
  fs.writeFileSync(box(f.root, '入', 'M01-回执.json'), JSON.stringify({
    message_id: 'M01', signoff_id: 'S01', verdict: 'accept', by: '签收员', note: '读过了', doc_sha256_seen: req.doc_sha256,
  }));

  const sync = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
  assert.equal(sync.code, 0, sync.err || sync.out);
  assert.match(sync.out, /已记账 M01 → S01 accepted（签名 签收员）/);

  const reg = JSON.parse(fs.readFileSync(f.reg, 'utf8'));
  const e = reg.entries[0];
  assert.equal(e.status, 'accepted');
  assert.equal(e.decided_by, '签收员');
  assert.equal(e.witness.message_id, 'M01');
  assert.match(e.witness.reply_sha256, /^[0-9a-f]{64}$/);
  assert.match(fs.readFileSync(f.doc, 'utf8'), /当前版本 \*\*v2\.0\*\*/);
  // 回执已归档
  assert.ok(fs.existsSync(box(f.root, '入', '已处理', 'M01-回执.json')));
  assert.equal(fs.readdirSync(box(f.root, '入')).filter((n) => n.endsWith('.json')).length, 0);
});

test('watch：回执一落盘就自动记账（不用人再跑 --sync）', async (t) => {
  const f = fixture(t);
  assert.equal(run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']).code, 0);
  const req = JSON.parse(fs.readFileSync(box(f.root, '出', 'M01.json'), 'utf8'));
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [TOOL, 'mailbox', '--root', f.root, '--watch', '--interval', '2', '--registry', f.reg], { encoding: 'utf8' });
  t.after(() => child.kill());
  let out = '';
  child.stdout.on('data', (d) => { out += d.toString(); });
  await new Promise((r) => setTimeout(r, 1500));
  fs.writeFileSync(box(f.root, '入', 'M01-回执.json'), JSON.stringify({
    message_id: 'M01', signoff_id: 'S01', verdict: 'accept', by: '签收员', doc_sha256_seen: req.doc_sha256,
  }));
  await new Promise((r) => setTimeout(r, 4000));
  child.kill();
  assert.match(out, /已记账 M01 → S01 accepted/, out);
  assert.equal(JSON.parse(fs.readFileSync(f.reg, 'utf8')).entries[0].status, 'accepted');
});

test('实现方签名的回执 → 拒收，签收仍是 pending', (t) => {
  const f = fixture(t);
  assert.equal(run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']).code, 0);
  const req = JSON.parse(fs.readFileSync(box(f.root, '出', 'M01.json'), 'utf8'));
  fs.writeFileSync(box(f.root, '入', 'M01-回执.json'), JSON.stringify({
    message_id: 'M01', signoff_id: 'S01', verdict: 'accept', by: '实施甲', doc_sha256_seen: req.doc_sha256,
  }));
  const sync = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
  assert.match(sync.out, /跳过 M01-回执\.json/);
  assert.match(sync.out, /实现方不得代签/);
  const reg = JSON.parse(fs.readFileSync(f.reg, 'utf8'));
  assert.equal(reg.entries[0].status, 'pending');
  // 回执没被吞掉：还在入/ 里，等人看一眼
  assert.ok(fs.existsSync(box(f.root, '入', 'M01-回执.json')));
});

test('文档在发请求后被改过 → 回执不能用来签', (t) => {
  const f = fixture(t);
  assert.equal(run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']).code, 0);
  const req = JSON.parse(fs.readFileSync(box(f.root, '出', 'M01.json'), 'utf8'));
  fs.appendFileSync(f.doc, String.fromCharCode(10) + '偷偷加一行' + String.fromCharCode(10));
  fs.writeFileSync(box(f.root, '入', 'M01-回执.json'), JSON.stringify({
    message_id: 'M01', signoff_id: 'S01', verdict: 'accept', by: '签收员', doc_sha256_seen: req.doc_sha256,
  }));
  const sync = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
  assert.match(sync.out, /跳过/);
  assert.match(sync.out, /文档在发出请求之后被改过/);
  assert.equal(JSON.parse(fs.readFileSync(f.reg, 'utf8')).entries[0].status, 'pending');
});

test('退回：回执里必须带必改项', (t) => {
  const f = fixture(t);
  assert.equal(run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']).code, 0);
  const req = JSON.parse(fs.readFileSync(box(f.root, '出', 'M01.json'), 'utf8'));
  fs.writeFileSync(box(f.root, '入', 'M01-回执.json'), JSON.stringify({
    message_id: 'M01', signoff_id: 'S01', verdict: 'reject', by: '签收员', requires: ['第 3 条要写清谁判', '补一个反例'], doc_sha256_seen: req.doc_sha256,
  }));
  const sync = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
  assert.match(sync.out, /已记账 M01 → S01 rejected/);
  const e = JSON.parse(fs.readFileSync(f.reg, 'utf8')).entries[0];
  assert.equal(e.status, 'rejected');
  assert.equal(e.requires.length, 2);
  assert.match(fs.readFileSync(f.doc, 'utf8'), /v2\.0-proposed/, '退回不许改文档');
});

// 1.22.0：普通信件通道——不走签收簿，正文复制进信箱，回信自动归档
test('信件：发出 → 对方回信 → sync 自动归档并留人读版', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const body = path.join(root, 'body.md');
  fs.writeFileSync(body, '# 试一封信\n\n看这条能不能走通。\n');

  const sent = run(['mailbox', '--root', root, '--letter', '--subject', '信箱通道试用', '--body-file', body, '--by', '实施甲', '--to', '签收员']);
  assert.equal(sent.code, 0, sent.err || sent.out);
  assert.match(sent.out, /信件已发出：M01/);
  const out = path.join(root, '03-共同', '信箱', '出');
  assert.ok(fs.existsSync(path.join(out, 'M01.json')));
  assert.ok(fs.existsSync(path.join(out, 'M01-正文.md')), '正文没复制进信箱');
  const msg = JSON.parse(fs.readFileSync(path.join(out, 'M01.json'), 'utf8'));
  assert.equal(msg.kind, 'letter');
  assert.equal(msg.subject, '信箱通道试用');
  assert.equal(msg.reply_file, '03-共同/信箱/入/M01-回信.json');

  // 她回信（内联 body）
  const inDir = path.join(root, '03-共同', '信箱', '入');
  fs.writeFileSync(path.join(inDir, 'M01-回信.json'), JSON.stringify({ message_id: 'M01', by: '签收员', body: '收到了，通道可用。' }));
  const synced = run(['mailbox', '--root', root, '--sync']);
  assert.equal(synced.code, 0, synced.err || synced.out);
  assert.match(synced.out, /收到回信 M01（签收员）/);
  const done = path.join(inDir, '已处理');
  assert.ok(fs.existsSync(path.join(done, 'M01-回信.md')), '没生成人读版');
  assert.match(fs.readFileSync(path.join(done, 'M01-回信.md'), 'utf8'), /收到了，通道可用/);
  assert.ok(!fs.existsSync(path.join(inDir, 'M01-回信.json')), '回信没有被收走');
});

test('信件：实现方（实施甲）的回信要能收——IMPLEMENTERS 只管签收回执', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter-impl-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const body = path.join(root, 'body.md');
  fs.writeFileSync(body, '# 一封信\n\n等你回。\n');
  const sent = run(['mailbox', '--root', root, '--letter', '--subject', '实现方回信', '--body-file', body, '--by', '签收员', '--to', '实施甲']);
  assert.equal(sent.code, 0, sent.err || sent.out);
  const inDir = path.join(root, '03-共同', '信箱', '入');
  fs.mkdirSync(inDir, { recursive: true });
  fs.writeFileSync(path.join(inDir, 'M01-回信.json'), JSON.stringify({ message_id: 'M01', by: '实施甲', body: '收到，这封是正常回信。' }));
  const synced = run(['mailbox', '--root', root, '--sync']);
  assert.equal(synced.code, 0, synced.err || synced.out);
  assert.match(synced.out, /收到回信 M01（实施甲）/);
  assert.ok(fs.existsSync(path.join(inDir, '已处理', 'M01-回信.md')), '实现方的回信也要归档');
  assert.match(fs.readFileSync(path.join(inDir, '已处理', 'M01-回信.md'), 'utf8'), /收到，这封是正常回信。/, '归档的人读版要含回信正文');
  assert.ok(!fs.existsSync(path.join(inDir, 'M01-回信.json')), '回信没有被收走');
});

test('信件：message_id 对不上、或把签收当信件，都要拒收而不是硬收', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter2-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const body = path.join(root, 'b.md');
  fs.writeFileSync(body, '正文\n');
  assert.equal(run(['mailbox', '--root', root, '--letter', '--subject', 'x', '--body-file', body, '--by', '实施甲']).code, 0);

  const inDir = path.join(root, '03-共同', '信箱', '入');
  fs.writeFileSync(path.join(inDir, 'M99-回信.json'), JSON.stringify({ message_id: 'M99', by: '签收员', body: '不存在的一封' }));
  const r1 = run(['mailbox', '--root', root, '--sync']);
  assert.match(r1.out, /跳过 M99-回信\.json/);
  assert.match(r1.out, /找不到对应的信件/);
});

test('信件：拿签收请求冒充回信（实现方署名）→ 拒收「不是信件」', (t) => {
  const f = fixture(t);
  assert.equal(run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']).code, 0);
  assert.ok(fs.existsSync(path.join(f.root, '03-共同', '信箱', '出', 'M01.json')), '--ask 应当生成 M01（下面的回信按 M01 拼名）');
  const inDir = path.join(f.root, '03-共同', '信箱', '入');
  fs.writeFileSync(path.join(inDir, 'M01-回信.json'), JSON.stringify({ message_id: 'M01', by: '实施甲', body: '想拿这封当签收回执。' }));
  const r = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /跳过 M01-回信\.json/);
  assert.match(r.out, /不是信件/);
  const reg = JSON.parse(fs.readFileSync(f.reg, 'utf8'));
  assert.equal(reg.entries.find((x) => x.id === 'S01').status, 'pending', '签收不许被这封信改掉');
  assert.ok(fs.existsSync(path.join(inDir, 'M01-回信.json')), '被拒的回信要留在入箱，不能先归档再报错');
  assert.ok(!fs.existsSync(path.join(inDir, '已处理', 'M01-回信.md')), '被拒的回信不许出现在已处理');
});

test('信件：reply_md 指向的文件也能收，并一起归档', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter3-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const body = path.join(root, 'b.md');
  fs.writeFileSync(body, '正文\n');
  assert.equal(run(['mailbox', '--root', root, '--letter', '--subject', '用 md 回信', '--body-file', body, '--by', '实施甲']).code, 0);
  const inDir = path.join(root, '03-共同', '信箱', '入');
  fs.writeFileSync(path.join(inDir, '回复正文.md'), '这是长回信，写在 md 里。\n');
  fs.writeFileSync(path.join(inDir, 'M01-回信.json'), JSON.stringify({ message_id: 'M01', by: '签收员', reply_md: '回复正文.md' }));
  const r = run(['mailbox', '--root', root, '--sync']);
  assert.equal(r.code, 0, r.err || r.out);
  const done = path.join(inDir, '已处理');
  assert.ok(fs.existsSync(path.join(done, 'M01-回信.md')));
  assert.ok(fs.existsSync(path.join(done, '回复正文.md')), 'reply_md 原件没归档');
  assert.match(fs.readFileSync(path.join(done, 'M01-回信.md'), 'utf8'), /这是长回信/);
});

// 1.23.0：auto_reply 字段 + 「收件留痕」（不是「已读」，是「已收取、未处理」）
test('信件：--no-auto-reply 写进消息；收件方 sync 会留痕「已收取」', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter4-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const body = path.join(root, 'b.md');
  fs.writeFileSync(body, '正文\n');

  const a = run(['mailbox', '--root', root, '--letter', '--subject', '要人看', '--body-file', body, '--no-auto-reply', '--by', '实施甲']);
  const b = run(['mailbox', '--root', root, '--letter', '--subject', '可自动回', '--body-file', body, '--by', '实施甲']);
  assert.equal(a.code, 0, a.err || a.out);
  assert.equal(b.code, 0, b.err || b.out);

  const out = path.join(root, '03-共同', '信箱', '出');
  const m1 = JSON.parse(fs.readFileSync(path.join(out, 'M01.json'), 'utf8'));
  const m2 = JSON.parse(fs.readFileSync(path.join(out, 'M02.json'), 'utf8'));
  assert.equal(m1.auto_reply, false);
  assert.equal(m2.auto_reply, true);
  assert.match(fs.readFileSync(path.join(out, 'M01.md'), 'utf8'), /这封要人看，别自动回/);

  // 收件方跑 sync：两封都记「已收取」，并打印「看到新信」
  const s = run(['mailbox', '--root', root, '--sync']);
  assert.equal(s.code, 0, s.err || s.out);
  assert.match(s.out, /看到新信 M01「要人看」（要人看）/);
  assert.match(s.out, /看到新信 M02「可自动回」（可自动回）/);
  const m1b = JSON.parse(fs.readFileSync(path.join(out, 'M01.json'), 'utf8'));
  assert.ok(m1b.received_at, '没有记 received_at');

  // 发件方自己的 watch 不该把信标成已收取
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter5-'));
  t.after(() => fs.rmSync(root2, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root2, 'b.md'), '正文\n');
  assert.equal(run(['mailbox', '--root', root2, '--letter', '--subject', 'x', '--body-file', path.join(root2, 'b.md'), '--by', '实施甲']).code, 0);
  const { sync } = await import('./lib/mailbox.mjs');
  const r = sync(root2, { markSeen: false });
  assert.equal(r.seen.length, 0, 'markSeen:false 不该产生收件留痕');
  const j = JSON.parse(fs.readFileSync(path.join(root2, '03-共同', '信箱', '出', 'M01.json'), 'utf8'));
  assert.equal(j.received_at, undefined);
});

test('信件：列表能看出「对方已收取 / 未收取」', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter6-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const body = path.join(root, 'b.md');
  fs.writeFileSync(body, '正文\n');
  assert.equal(run(['mailbox', '--root', root, '--letter', '--subject', '看状态', '--body-file', body, '--by', '实施甲']).code, 0);

  const before = run(['mailbox', '--root', root, '--list']);
  assert.match(before.out, /对方 未收取/);
  assert.equal(run(['mailbox', '--root', root, '--sync']).code, 0);
  const after = run(['mailbox', '--root', root, '--list']);
  assert.match(after.out, /对方 已收取（\d{4}-\d{2}-\d{2} \d{2}:\d{2}）/);
});

// 1.23.1：自动桥可能回「思考内容/被截断」的垃圾——必须退回，不能当答复归档
test('信件：思考内容/被截断的回信要退回（.bad），短但正常的回信要收', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter7-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const body = path.join(root, 'b.md');
  fs.writeFileSync(body, '正文\n');
  assert.equal(run(['mailbox', '--root', root, '--letter', '--subject', '甲', '--body-file', body, '--by', '实施甲']).code, 0);
  assert.equal(run(['mailbox', '--root', root, '--letter', '--subject', '乙', '--body-file', body, '--by', '实施甲']).code, 0);

  const inDir = path.join(root, '03-共同', '信箱', '入');
  // 甲：推理草稿 + 截断标记
  fs.writeFileSync(path.join(inDir, 'M01-回信.json'), JSON.stringify({
    message_id: 'M01', by: '签收员',
    body: '[只出了思考内容，正文被 max_tokens 截断] We need answer. Need craft Chinese reply under 200 chars, direct respond to points',
  }));
  // 乙：短但正常
  fs.writeFileSync(path.join(inDir, 'M02-回信.json'), JSON.stringify({ message_id: 'M02', by: '签收员', body: '收到，照办。' }));

  const r = run(['mailbox', '--root', root, '--sync']);
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /回信不合格（开头是思考内容标记）/);
  assert.match(r.out, /收到回信 M02/);

  const done = path.join(inDir, '已处理');
  assert.ok(fs.existsSync(path.join(done, 'M01-回信.bad.json')), '垃圾回信没被标 .bad');
  assert.ok(fs.existsSync(path.join(done, 'M01-回信.bad.md')), '没写退回原因');
  assert.match(fs.readFileSync(path.join(done, 'M01-回信.bad.md'), 'utf8'), /这不是对方的答复/);
  assert.ok(fs.existsSync(path.join(done, 'M02-回信.md')), '正常短回信被误伤');
});

// 1.23.2：引用信里关键词的正常回信不能被误退（M08 真被误退过）
test('信件：正常回信里引用 max_tokens/thinking 这些词，不能判成推理草稿', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-letter8-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const body = path.join(root, 'b.md');
  fs.writeFileSync(body, '正文\n');
  assert.equal(run(['mailbox', '--root', root, '--letter', '--subject', '甲', '--body-file', body, '--by', '实施甲']).code, 0);
  assert.equal(run(['mailbox', '--root', root, '--letter', '--subject', '乙', '--body-file', body, '--by', '实施甲']).code, 0);

  const inDir = path.join(root, '03-共同', '信箱', '入');
  // 甲：开头就是方括号标记 → 拒
  fs.writeFileSync(path.join(inDir, 'M01-回信.json'), JSON.stringify({
    message_id: 'M01', by: '签收员', body: '[只出了思考内容，正文被 max_tokens 截断] 后面还有一点字',
  }));
  // 乙：正常回信，但引用了这些词 → 收
  fs.writeFileSync(path.join(inDir, 'M02-回信.json'), JSON.stringify({
    message_id: 'M02', by: '签收员',
    body: '你信里说的 thinking 被截断、max_tokens 调大，我这边都改了；回信前会先自检，回 M08 验收。',
  }));

  const r = run(['mailbox', '--root', root, '--sync']);
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /回信不合格（开头是思考内容标记）/);
  assert.match(r.out, /收到回信 M02/, `引用关键词的正常回信被误退了：\n${r.out}`);
  assert.ok(fs.existsSync(path.join(inDir, '已处理', 'M01-回信.bad.json')));
  assert.ok(fs.existsSync(path.join(inDir, '已处理', 'M02-回信.md')));
});

// P1-补2：空署名回执不能签成（`''` 不在 IMPLEMENTERS 名单里，旧代码直接放行）
test('空署名回执（by 为空串）→ 拒收，不许签成，签收仍是 pending', (t) => {
  const f = fixture(t);
  assert.equal(run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']).code, 0);
  const req = JSON.parse(fs.readFileSync(box(f.root, '出', 'M01.json'), 'utf8'));
  fs.writeFileSync(box(f.root, '入', 'M01-回执.json'), JSON.stringify({
    message_id: 'M01', signoff_id: 'S01', verdict: 'accept', by: '', note: '没署名也想签', doc_sha256_seen: req.doc_sha256,
  }));
  const sync = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
  assert.match(sync.out, /跳过 M01-回执\.json/, `空署名回执被放行了：\n${sync.out}`);
  assert.match(sync.out, /没有签名/, `跳过原因要说清是缺签名：\n${sync.out}`);
  const reg = JSON.parse(fs.readFileSync(f.reg, 'utf8'));
  assert.equal(reg.entries[0].status, 'pending', `空署名回执真的签成了（status=${reg.entries[0].status}）`);
  assert.match(fs.readFileSync(f.doc, 'utf8'), /v2\.0-proposed/, '空署名回执不许改文档');
  // 回执没被吞掉：还在入/ 里，等人看一眼
  assert.ok(fs.existsSync(box(f.root, '入', 'M01-回执.json')));
});

// P1-补2：decided_by 为空的条目，任何回执都不许匹配上（旧 byOk 把空 decided_by 当万能匹配）。
// 空串正是空署名洞的真实残留值：signoff 的 `by ?? '标准侧'` 不兜空串，decided_by='' 会原样落进登记簿。
test('登记簿 decided_by 为空串 → 回执不许顶名补见证', (t) => {
  const f = fixture(t);
  assert.equal(run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']).code, 0);
  const req = JSON.parse(fs.readFileSync(box(f.root, '出', 'M01.json'), 'utf8'));
  // 手工把登记簿改成「已裁但没有签名人」：模拟空署名签收留下的脏条目
  const reg0 = JSON.parse(fs.readFileSync(f.reg, 'utf8'));
  reg0.entries[0].status = 'accepted';
  reg0.entries[0].decided_by = '';
  fs.writeFileSync(f.reg, JSON.stringify(reg0, null, 2));
  fs.writeFileSync(box(f.root, '入', 'M01-回执.json'), JSON.stringify({
    message_id: 'M01', signoff_id: 'S01', verdict: 'accept', by: '签收员', doc_sha256_seen: req.doc_sha256,
  }));
  const sync = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
  assert.equal(sync.code, 0, sync.err || sync.out);
  assert.match(sync.out, /跳过 M01-回执\.json/);
  const reg = JSON.parse(fs.readFileSync(f.reg, 'utf8'));
  assert.equal(reg.entries[0].witness, undefined,
    `空 decided_by 的条目被回执「签收员」顶名补了见证：${JSON.stringify(reg.entries[0].witness)}`);
});

// ===== P1-补3（2026-12-17）：B2-2 回执空白署名形态锁死 =====
// 补2 只锁了 by 为空串 `''`；探针跑过不等于用例锁住。这里把 ASCII 空格 '   '、\t、
// 全角空格 \u3000、NBSP \u00A0、混合空白逐一锁死：各跳过、输出含「没有签名」、status 仍 pending。
// 断言照补2「空署名回执」用例同款写法。
test('B2-2：回执 by 各种空白形态（空格 / \\t / \\u3000 / \\u00A0 / 混合）→ 都跳过，签收仍是 pending', (t) => {
  const blanks = [
    ['   ', 'ASCII 空格'],
    ['\t', 'TAB'],
    ['\u3000', '全角空格'],
    ['\u00A0', 'NBSP'],
    [' \t\u3000', '混合空白'],
  ];
  for (const [blank, label] of blanks) {
    const f = fixture(t);
    assert.equal(run(['mailbox', '--root', f.root, '--ask', 'S01', '--registry', f.reg, '--by', '实施甲']).code, 0);
    const req = JSON.parse(fs.readFileSync(box(f.root, '出', 'M01.json'), 'utf8'));
    fs.writeFileSync(box(f.root, '入', 'M01-回执.json'), JSON.stringify({
      message_id: 'M01', signoff_id: 'S01', verdict: 'accept', by: blank, note: '空白署名也想签', doc_sha256_seen: req.doc_sha256,
    }));
    const sync = run(['mailbox', '--root', f.root, '--sync', '--registry', f.reg]);
    assert.match(sync.out, /跳过 M01-回执\.json/, `${label} 回执被放行了：\n${sync.out}`);
    assert.match(sync.out, /没有签名/, `${label} 跳过原因要说清是缺签名：\n${sync.out}`);
    const reg = JSON.parse(fs.readFileSync(f.reg, 'utf8'));
    assert.equal(reg.entries[0].status, 'pending', `${label} 回执真的签成了（status=${reg.entries[0].status}）`);
    assert.match(fs.readFileSync(f.doc, 'utf8'), /v2\.0-proposed/, `${label} 回执不许改文档`);
    // 回执没被吞掉：还在入/ 里，等人看一眼
    assert.ok(fs.existsSync(box(f.root, '入', 'M01-回执.json')), `${label} 回执不该被吞掉`);
  }
});

// Q21 只在临时夹具内验证。内外文件字节相同，防止读错文件靠哈希不符碰巧过关。
function mailCase(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q21-mail-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 4 }));
  const root = path.join(base, 'a', 'b');
  fs.mkdirSync(root, { recursive: true });
  const text = '当前版本 v2-proposed\n';
  const doc = path.join(root, '规格.md');
  const outside = path.join(base, 'outside.md');
  for (const file of [doc, outside]) fs.writeFileSync(file, text);
  const { id } = propose(root, { doc: '规格.md', by: '样例作者', from: 'v2-proposed', to: 'v2', summary: '测试' });
  const registry = registryPath(root);
  const out = box(root, '出', 'M01.json');
  const entry = () => loadRegistry(registry).entries[0];
  const message = () => JSON.parse(fs.readFileSync(out, 'utf8'));
  const send = (kind, by) => kind === 'ask'
    ? ask(root, { signoffId: id, by })
    : letter(root, { subject: '测试信件', bodyFile: doc, by });
  function reply(kind, by) {
    const sign = kind === 'ask';
    const data = sign ? { signoff_id: id, verdict: 'accept', doc_sha256_seen: message().doc_sha256 }
      : { body: '已收到本次演练材料。' };
    const file = box(root, '入', sign ? 'M01-回执.json' : 'M01-回信.json');
    fs.writeFileSync(file, JSON.stringify({ ...data, message_id: 'M01', by }));
    return file;
  }
  return { root, base, doc, outside, text, registry, out, entry, message, send, reply };
}

for (const kind of ['ask', 'letter']) {
  test('Q21 ' + kind + ' 拒绝无效署名，写入去空白的真实输入', (t) => {
    const f = mailCase(t);
    for (const by of [undefined, null, '　 ', ['签收员']]) {
      assert.throws(() => f.send(kind, by), { code: 'E_USAGE' });
      assert(!fs.existsSync(box(f.root)));
    }
    const sent = f.send(kind, '  样例作者　');
    assert.equal(f.message().from, '样例作者');
    if (kind === 'letter') assert.match(fs.readFileSync(sent.readable, 'utf8'), /寄件：样例作者　/);
  });
}

test('Q21 命令行请签和发信缺 --by 不得代填寄件人', (t) => {
  const { root, doc } = mailCase(t);
  for (const args of [['--letter', '--subject', '测试', '--body-file', doc], ['--ask', 'S01']]) {
    const r = run(['mailbox', '--root', root, ...args]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /E_USAGE/);
    assert.match(r.err, /--by/);
    assert(!fs.existsSync(box(root)));
  }
});

test('Q21 普通回信必须署名，允许实现方，归档显示去空白的作者', (t) => {
  const f = mailCase(t);
  f.send('letter', '样例作者');
  for (const by of [undefined, '　', ['签收员']]) {
    const file = f.reply('letter', by);
    const result = sync(f.root, { markSeen: false });
    assert.equal(result.applied.length, 0);
    assert.match(result.skipped[0].reason, /署名/);
    assert(fs.existsSync(file));
    assert.deepEqual(fs.readdirSync(box(f.root, '入', '已处理')), []);
  }
  f.reply('letter', ' 实施乙　');
  const result = sync(f.root, { markSeen: false });
  assert.equal(result.applied[0].by, '实施乙');
  assert.match(fs.readFileSync(box(f.root, '入', '已处理', result.applied[0].archived), 'utf8'), /回信（实施乙）/);
  assert.equal(f.message().received_by, undefined);
});

test('Q21 回执先验签收人再核文档，不能将数组转成签名', (t) => {
  const f = mailCase(t);
  f.send('ask', '样例作者');
  const before = f.entry();
  fs.writeFileSync(f.doc, '已经改动');
  for (const by of ['实施乙', '张三', ['签收员']]) {
    const file = f.reply('ask', by);
    const result = sync(f.root);
    assert.equal(result.applied.length, 0);
    assert.match(result.skipped[0].reason, by === '实施乙' ? /实现方不得代签/ : /不在签名人名单|没有签名人/);
    assert.deepEqual(f.entry(), before);
    assert(fs.existsSync(file));
  }
});

for (const by of [undefined, '样例操作员']) {
  test('Q21 收取和同步用机器标签，保留人工签收人 ' + String(by), (t) => {
    const f = mailCase(t);
    f.send('ask', '实施乙');
    f.reply('ask', ' 签收员　');
    f.send('letter', '样例作者');
    const result = sync(f.root, { by });
    assert.equal(result.applied.length, 1);
    assert.equal(result.seen.length, 1);
    assert.equal(f.entry().decided_by, '签收员');
    assert.equal(f.entry().witness.synced_by, 'system:receipt');
    assert.equal(JSON.parse(fs.readFileSync(box(f.root, '出', 'M02.json'))).received_by, 'system:receipt');
    assert.equal(sync(f.root).seen.length, 0);
  });
}

function editJson(file, change) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(data);
  fs.writeFileSync(file, JSON.stringify(data));
}

test('Q21 请签拒绝登记簿越出根，不能生成请求', (t) => {
  const f = mailCase(t);
  editJson(f.registry, data => { data.entries[0].doc = '../../outside.md'; });
  const r = run(['mailbox', '--root', f.root, '--ask', 'S01', '--by', '样例作者']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /E_MAILBOX/);
  assert.match(r.err, /越出根/);
  assert.doesNotMatch(r.err, /文档不见了|找不到文档|ENOENT/);
  assert.equal(fs.readFileSync(f.outside, 'utf8'), f.text);
  assert(!fs.existsSync(f.out));
});

test('Q21 同步拒绝请求越出根，原回执与待签状态保留', (t) => {
  const f = mailCase(t);
  f.send('ask', '样例作者');
  editJson(f.out, data => { data.doc = '../../outside.md'; });
  const file = f.reply('ask', '签收员');
  const before = f.entry();
  const r = run(['mailbox', '--root', f.root, '--sync']);
  assert.equal(r.code, 0);
  assert.match(r.out, /越出根/);
  assert.doesNotMatch(r.out, /文档不见了|找不到文档|ENOENT/);
  assert.deepEqual(f.entry(), before);
  assert.equal(f.entry().status, 'pending');
  assert(fs.existsSync(file));
  for (const file of [f.outside, f.doc]) assert.equal(fs.readFileSync(file, 'utf8'), f.text);
});

test('Q21 状态拒绝根外回执路径及缺失字段', (t) => {
  const f = mailCase(t);
  f.send('letter', '样例作者');
  for (const value of ['../../outside.md', f.outside, undefined, ' ']) {
    editJson(f.out, data => { data.reply_file = value; });
    assert.throws(() => status(f.root), { code: 'E_MAILBOX' });
  }
});

test('Q21 根内绝对路径可正常请签、查状态和同步', (t) => {
  const f = mailCase(t);
  editJson(f.registry, data => { data.entries[0].doc = f.doc; });
  f.send('ask', '样例作者');
  const file = f.reply('ask', '裁定员');
  editJson(f.out, data => { data.reply_file = file; });
  assert.equal(status(f.root)[0].replied, true);
  assert.equal(sync(f.root).applied.length, 1);
  assert.equal(f.entry().status, 'accepted');
  assert.equal(f.entry().decided_by, '裁定员');
});

test('Q21 信箱文档不能经目录链接落到登记根之外', (t) => {
  const f = mailCase(t);
  const other = path.join(f.base, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'doc.md'), f.text);
  const link = path.join(f.root, 'alias');
  try {
    fs.symlinkSync(other, link, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (e) {
    if (['EPERM', 'EACCES', 'ENOSYS'].includes(e.code)) return t.skip('当前文件系统不支持目录链接');
    throw e;
  }
  editJson(f.registry, data => { data.entries[0].doc = 'alias/doc.md'; });
  assert.throws(() => f.send('ask', '样例作者'), { code: 'E_MAILBOX', message: /越出根/ });
  assert(!fs.existsSync(f.out));
});

async function mailView(t, roots) {
  const { once } = await import('node:events');
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots, port:0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (suffix = '', options) => fetch(base + '/letters' + suffix, options);
  const html = async (suffix = '') => {
    const res = await get(suffix);
    assert.equal(res.status, 200);
    return (await res.text()).split('<main ')[1].split('</main>')[0];
  };
  return { get, html };
}

test('ML01 退回回信和同名前缀的附件不能表示已经收到答复，重回后保留退回历史', async t => {
  const f = mailCase(t);
  f.send('letter', '样例作者');
  const { html } = await mailView(t, [f.root]);
  fs.writeFileSync(box(f.root, '入', '已处理', 'M01-附件.md'), '会前材料');
  assert.doesNotMatch(await html(), /已回信/);
  const file = f.reply('letter', '样例读者');
  editJson(file, j => { j.body = '好'; });
  const result = sync(f.root, { markSeen:false });
  assert.equal(result.applied.length, 0);
  assert.equal(status(f.root)[0].reply_rejected, true);
  const rejected = await html();
  assert.match(rejected, /回信被退回/);
  assert.doesNotMatch(rejected, /已回信/);
  f.reply('letter', '样例读者');
  assert.match(await html(), /已回信 · 待处理/);
  assert.equal(sync(f.root, { markSeen:false }).applied.length, 1);
  const after = await html();
  assert.match(after, /已回信 · 已归档/);
  assert.match(after, /另有 1 份退回记录/);
  assert.equal(f.message().received_at, undefined);
});

test('ML02 信箱按编号和回执内容核对，支持重复归档，签收结论仍归签收簿', async t => {
  const f = mailCase(t);
  f.send('ask', '样例作者');
  const { html } = await mailView(t, [f.root]);
  const file = f.reply('ask', '裁定员');
  const original = fs.readFileSync(file);
  for (const changes of [{ message_id:'M02' }, { signoff_id:'S02' }, { by:' ' },
    { doc_sha256_seen:'a'.repeat(64) }, { verdict:'skip' }, { verdict:'reject' }]) {
    fs.writeFileSync(file, original);
    editJson(file, j => Object.assign(j, changes));
    assert.equal(status(f.root)[0].replied, false);
    assert.match(await html(), /回件待核对/);
  }
  fs.writeFileSync(file, original);
  const saved = box(f.root, '入', '已处理', 'M01-回执-1780000000000.json');
  fs.renameSync(file, saved);
  assert.equal(status(f.root)[0].replied, true);
  assert.match(await html(), /已回信 · 已归档/);
  assert.doesNotMatch(await html(), /已签收/);
  assert.equal(f.entry().status, 'pending');
  assert.deepEqual(fs.readFileSync(saved), original);
});

test('ML03 信箱只读，不显示地址带来的成功提示，分清未建、空箱和读取异常', async t => {
  const f = mailCase(t);
  const { html, get } = await mailView(t, [f.root, f.root]);
  assert.match(await html(), /尚未建立信箱/);
  assert(!fs.existsSync(box(f.root)));
  f.send('letter', '样例作者');
  const out = fs.readFileSync(f.out);
  const oldTime = fs.statSync(f.out).mtimeMs;
  const page = await html('?ok=已经代办');
  assert.doesNotMatch(page, /已经代办|<form\b/);
  assert.equal((page.match(/data-message="M01"/g) ?? []).length, 1);
  assert.match(page, /本机时间/);
  assert.equal((await get('', { method:'POST' })).status, 405);
  const url = '/file?root=' + encodeURIComponent(f.root) + '&box=out&name=M01.json';
  assert.equal((await get(url, { method:'POST' })).status, 405);
  assert.deepEqual(Buffer.from(await (await get(url)).arrayBuffer()), out);
  assert.deepEqual(fs.readFileSync(f.out), out);
  assert.equal(fs.statSync(f.out).mtimeMs, oldTime);
  fs.writeFileSync(f.out, '{');
  assert.match(await html(), /出件待核对/);
  fs.unlinkSync(f.out);
  assert.match(await html(), /暂无出件/);
  fs.renameSync(box(f.root, '入'), box(f.root, '备份'));
  fs.writeFileSync(box(f.root, '入'), '目录误成文件');
  assert.match(await html(), /<p class="mb-warning">信箱未能读全/);
});

test('ML04 多个信箱同一编号独立显示，收取记录不能代替回信，正文和注记不进入概览', async t => {
  const a = mailCase(t), b = mailCase(t);
  for (const f of [a,b]) f.send('letter', '样例作者');
  editJson(a.out, j => {
    j.subject = '书名<第二版> & 特刊';
    j.received_at = '2026-12-01T16:01:02+08:00';
    j.auto_reply = false;
    j.note = '仅限原信注记';
  });
  const file = b.reply('letter', '样例读者');
  editJson(file, j => { j.body = '仅限回信正文'; });
  const { html } = await mailView(t, [a.root, b.root]);
  const page = await html();
  assert.match(page, /书名&lt;第二版&gt; &amp; 特刊/);
  assert.match(page, /需人工回复/);
  assert.match(page, /有收取记录/);
  assert.doesNotMatch(page, /仅限回信正文|仅限原信注记/);
  assert.equal((page.match(/已回信 · 待处理/g) ?? []).length, 1);
  assert.equal((page.match(/等回信/g) ?? []).length, 1);
  fs.writeFileSync(file, '{');
  assert.match(await html(), /回件待核对/);
  assert.equal(status(b.root)[0].replied, false);
});

test('ML05 收件正文指向缺失文件、只剩错误类型回执或归档中只有备注都需核对', async t => {
  const f = mailCase(t);
  f.send('letter', '样例作者');
  const { html } = await mailView(t, [f.root]);
  const file = f.reply('letter', '样例读者');
  editJson(file, j => { j.reply_md = '补充.md'; });
  assert.equal(status(f.root)[0].replied, false);
  assert.match(await html(), /回件待核对/);
  fs.writeFileSync(box(f.root, '入', '补充.md'), '新的完整材料稍后发给你。');
  assert.equal(status(f.root)[0].replied, true);
  const other = box(f.root, '入', 'M01-回执.json');
  fs.renameSync(file, other);
  assert.equal(status(f.root)[0].replied, false);
  assert.match(await html(), /回件待核对/);
  fs.unlinkSync(other);
  fs.writeFileSync(box(f.root, '入', '已处理', 'M01-回信.md'), '归档只有附注');
  assert.doesNotMatch(await html(), /已回信/);
});

test('ML06 出件清理后不复用回件或残留正文的编号，不覆盖旧内容', async t => {
  const f = mailCase(t);
  f.send('letter','样例作者');
  const prev = f.reply('letter','样例读者');
  assert.equal(sync(f.root, { markSeen:false }).applied.length, 1);
  assert(!fs.existsSync(prev));
  for (const file of [f.out,box(f.root,'出','M01.md'),box(f.root,'出','M01-正文.md')]) fs.unlinkSync(file);
  const oldBody = box(f.root,'出','M02-正文.md');
  fs.writeFileSync(oldBody, '历史正文');
  const next = f.send('letter','样例作者');
  assert.equal(next.id, 'M03');
  assert.equal(fs.readFileSync(oldBody,'utf8'), '历史正文');
  assert.equal(status(f.root)[0].replied, false);
  assert.deepEqual(fs.readdirSync(box(f.root,'入','已处理')).sort(), ['M01-回信.json','M01-回信.md']);
  const inbox = box(f.root,'入','M04-回执.json');
  fs.writeFileSync(inbox, '{}');
  const newer = f.send('ask','样例作者');
  assert.equal(newer.id, 'M05');
  assert.equal(fs.readFileSync(inbox,'utf8'),'{}');
  assert.equal(status(f.root).find(x => x.message === newer.id).reply_state, 'waiting');
});

test('ML07 回件名、消息编号和出件记录不一致时保留文件，不办理别的请求', t => {
  for (const kind of ['ask','letter']) {
    const f = mailCase(t);
    f.send(kind,'样例作者');
    const original = f.reply(kind,'裁定员');
    const wrong = original.replace('M01-', 'M02-');
    fs.renameSync(original,wrong);
    const keep = (file, reason = /回件文件名、消息编号和原出件编号不一致/) => {
      const saved = fs.readFileSync(file);
      const result = sync(f.root,{markSeen:false});
      assert.equal(result.applied.length,0);
      assert.match(result.skipped[0].reason,reason);
      assert.equal(f.entry().status,'pending');
      assert.deepEqual(fs.readFileSync(file), saved);
      assert.deepEqual(fs.readdirSync(box(f.root,'入','已处理')),[]);
    };
    keep(wrong);
    fs.renameSync(wrong,original);
    editJson(f.out,j=>{ j.id = 'M02'; });
    keep(original);
    editJson(f.out,j=>{ j.id = 'M01'; j.reply_file = '03-共同/信箱/入/M02-回信.json'; });
    keep(original, /回件位置与原出件的约定不一致/);
  }
});

test('ML08 CLI 与只读页一致，文件内容不足时提示核对并保留原信', async t => {
  const f = mailCase(t);
  f.send('letter','样例作者');
  const file = f.reply('letter','样例读者');
  editJson(file,j=>{ j.body = '　'; });
  const old = fs.readFileSync(file);
  const r = run(['mailbox','--root',f.root]);
  assert.equal(r.code,0);
  assert.match(r.out,/回信 待核对/);
  assert.equal(status(f.root)[0].reply_state,'check');
  assert.deepEqual(fs.readFileSync(file),old);
  const { html } = await mailView(t,[f.root]);
  const page = await html();
  assert.match(page,/回件待核对/);
  assert.doesNotMatch(page,/已回信/);
});
