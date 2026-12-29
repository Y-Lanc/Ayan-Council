// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { rehearsal } from './lib/guide-practice.mjs';
import { guidePage } from './lib/desk-view.mjs';

const flow = line => rehearsal(line ? line.split(' ') : []);
const ready = 'start choose link approve';
const inbox = ready + ' send';
const review = inbox + ' verify';
const final = review + ' review';
const accepted = final + ' accept';
const buttons = model => [...model.step.actions, ...model.step.options].map(item => item.action);

test('N01 八步演练从一张明确的需求开始，只有演练完成才有回执', () => {
  const route = (accepted + ' archive').split(' ');
  const expected = ['brief', 'meeting', 'decision', 'card', 'ready', 'inbox', 'review', 'final', 'archive', 'receipt'];
  for (let i = 0; i < expected.length; i++) {
    const model = rehearsal(route.slice(0, i));
    assert.equal(model.screen, expected[i]);
    assert.deepEqual(model.steps, ['需求','会商','任务卡','派发','验证','复核','验收','回执']);
    assert.equal(model.log.length, i);
    assert.equal(model.attempts, i >= 5 ? 1 : 0);
    assert.equal(model.failures, 0);
    if (i < expected.length - 1) assert.equal(model.receipt, null);
  }
  const last = rehearsal(route);
  assert.deepEqual(last.receipt, { id: 'DL01', card: 'W01', version: '1.0.0', simulated: true });
  assert.deepEqual(buttons(last), []);
  assert.equal(rehearsal([...route, 'archive']), null);
});

test('N02 缺少依据的意见不能立项，重新选择仍需独立审核', () => {
  const model = flow('start guess');
  assert.equal(model.screen, 'gap');
  assert.deepEqual(buttons(model), ['rethink']);
  assert.equal(flow('start guess link'), null);
  const passed = flow('start guess rethink choose');
  assert.equal(passed.screen, 'decision');
  assert.match(JSON.stringify(passed.step.entries), /独立审核/);
  assert.deepEqual(buttons(passed), ['link']);
  assert.equal(passed.log.length, 4);
});

test('N03 回执未明仅可凭据对账，两种结论都保留原尝试且不自动重发', () => {
  const stuck = ready + ' unknown';
  const model = flow(stuck);
  assert.equal(model.screen, 'uncertain');
  assert.equal(model.attempts, 1);
  assert.equal(model.failures, 0);
  assert.deepEqual(buttons(model), ['unsent','charged']);
  for (const action of ['send','retry','unlock','verify','approve','accept']) assert.equal(flow(stuck + ' ' + action), null);
  for (const reason of ['unsent', 'charged']) {
    const result = flow(stuck + ' ' + reason);
    assert.equal(result.screen, 'failed');
    assert.equal(result.attempts, 1);
    assert.equal(result.failures, 1);
    assert.match(result.log.at(-1).context, /W01 · A01/);
    assert.deepEqual(buttons(result), ['retry']);
    assert.equal(flow(stuck + ' ' + reason + ' retry').screen, 'card');
  }
});

test('N04 执行失败两次就锁定，解锁后也不能跳过核卡', () => {
  for (const a of ['fail','unknown charged','unknown unsent']) {
    for (const b of ['fail','unknown charged','unknown unsent']) {
      const path = ready + ' ' + a + ' retry approve ' + b;
      const locked = flow(path);
      assert.equal(locked.screen, 'locked');
      assert.equal(locked.attempts, 2);
      assert.equal(locked.failures, 2);
      assert.deepEqual(buttons(locked), ['unlock']);
      assert.equal(flow(path + ' unlock send'), null);
      const next = flow(path + ' unlock approve fail');
      assert.equal(next.screen, 'locked');
      assert.equal(next.attempts, 3);
      assert.equal(next.failures, 3);
    }
  }
});

test('N05 材料、已收件、候选内容变化后暂停，原确认不能给新版复用', () => {
  for (const [path, number] of [[ready+' change',4], [inbox+' replace',5], [final+' mismatch',7]]) {
    const old = flow(path);
    assert.equal(old.screen, 'stale');
    assert.equal(old.step.i, number);
    assert.equal(old.receipt, null);
    assert.deepEqual(buttons(old), ['revise']);
    const fresh = flow(path + ' revise');
    assert.equal(fresh.revision, 2);
    assert.equal(fresh.screen, 'card');
    assert.equal(fresh.attempts, old.attempts);
    assert.equal(fresh.failures, 0);
    assert.deepEqual(buttons(fresh), ['approve']);
    assert.match(JSON.stringify(fresh.step.entries), /W02/);
    assert.equal(flow(path + ' revise accept'), null);
  }
});

test('N06 两次中间确认和最终验收逐一演练，任一退回都须另建卡', () => {
  assert.match(flow('start choose link').step.who, /复核甲/);
  assert.match(flow(review).step.who, /复核乙/);
  assert.match(flow(final).step.who, /验收人/);
  assert.equal(flow(review + ' accept'), null);
  assert.equal(flow(final + ' archive'), null);
  for (const [path, step] of [[inbox+' invalid',5],[review+' reject',6],[final+' return',7]]) {
    const end = flow(path);
    assert.equal(end.screen, 'returned');
    assert.equal(end.step.i, step);
    if (step === 5) {
      assert.match(JSON.stringify(end.step.entries), /退出码为 2/);
      assert.equal(end.failures, 0);
      assert.equal(flow(path + ' retry'), null);
    }
    assert.deepEqual(buttons(end), ['revise']);
    assert.equal(end.receipt, null);
    const later = flow(path + ' revise approve send verify review accept archive');
    assert.equal(later.receipt.card, 'W02');
    assert.equal(later.attempts, 2);
    assert.match(JSON.stringify(later.log), /W01.*W02/);
  }
});

test('N07 登记中断只能续同一编号，不重复计次或要求再放行', () => {
  const end = flow(accepted + ' interrupt');
  assert.deepEqual(buttons(end), ['resume']);
  assert.match(JSON.stringify(end.step.entries), /DL01/);
  assert.equal(end.receipt, null);
  assert.equal(flow(accepted + ' interrupt accept'), null);
  const again = flow(accepted + ' interrupt resume');
  assert.equal(again.attempts, end.attempts);
  assert.deepEqual(again.receipt, flow(accepted + ' archive').receipt);
});

test('N08 非法进度、未知动作、乱序跳步和超长记录均不可恢复', () => {
  for (const invalid of [null, 'start', {}, [null], ['start','accept'], ['start','review'], [{}], [[]],
    ['START'], ['__proto__'], ['constructor'], ['<b>'], ['start', {action:'choose'}], [true]]) {
    assert.equal(rehearsal(invalid), null);
  }
  const list = ['start', ...Array(63).fill(['guess','rethink']).flat(), 'choose'];
  assert.equal(list.length, 128);
  assert.equal(rehearsal(Object.freeze(list)).screen, 'decision');
  assert.equal(rehearsal([...list, 'link']), null);
  const changed = rehearsal(['start']);
  changed.step.actions[0].to = 'receipt';
  assert.equal(rehearsal(['start','choose']).screen, 'decision');
});

test('N09 所有演练页面可达、按钮不重复，只有明确的终点可以结束', () => {
  const next = [[]], visited = new Set(), explored = new Set();
  while (next.length) {
    const history = next.shift();
    const page = rehearsal(history);
    assert(page?.step);
    const branch = [page.screen, Math.min(page.failures, 2), page.revision > 1, page.step.i].join(':');
    if (explored.has(branch)) continue;
    explored.add(branch);
    visited.add(page.screen);
    const actions = buttons(page);
    assert.equal(new Set(actions).size, actions.length);
    assert.equal(actions.length === 0, !!page.receipt);
    assert(page.step.i >= 1 && page.step.i <= page.steps.length);
    for (const action of actions) {
      assert.match(action, /^[a-z]+$/);
      next.push([...history, action]);
    }
  }
  assert.deepEqual(visited, new Set(['brief','meeting','gap','decision','card','ready','uncertain','failed',
    'locked','inbox','review','final','stale','returned','archive','recover','receipt']));
});

test('N10 指南有导航、键盘焦点、离线说明和独立需求纸，不包含提交表单', () => {
  const html = guidePage('');
  for (const tab of ['learn','draft','real']) {
    assert(html.includes('aria-controls="panel-' + tab + '"'));
    assert(html.includes('id="panel-' + tab + '" aria-labelledby="tab-' + tab + '"'));
  }
  assert.equal((html.match(/role="tab"/g) || []).length, 3);
  assert.equal((html.match(/role="tabpanel"/g) || []).length, 3);
  assert.equal((html.match(/<textarea data-name="/g) || []).length, 4);
  assert.equal((html.match(/spellcheck="false" required/g) || []).length, 2);
  for (const word of ['跟着练习','需求草稿','实际操作','离线练习','<noscript>','开始示例会商',
    'aria-current="step"','tabindex="-1"','ArrowRight','ArrowLeft','Escape','按原编号移交']) assert(html.includes(word), word);
  assert.doesNotMatch(html, /<form\b|<script[^>]*\bsrc=|<iframe\b|\bfetch\(|\bXMLHttpRequest\b|sendBeacon\(|\blocalStorage\b|indexedDB/);
  assert.match(html, /sessionStorage\.setItem\(key, JSON\.stringify\(history\)\)/);
  assert.equal((html.match(/sessionStorage\.setItem/g) || []).length, 1);
  assert.match(html, /text\/plain;charset=utf-8/);
  assert.match(html, /navigator\.clipboard\.writeText\(value\)/);
});

test('N11 实际操作页标明前提、只展示操作指引，不能将草稿或演练当签收', () => {
  const html = guidePage('');
  const body = html.slice(html.indexOf('<section class="command-block">'), html.indexOf('</section></div>', html.indexOf('<section class="command-block">')));
  assert.equal((body.match(/<details\b/g) || []).length, 8);
  for (const part of ['不能直接用作议题包','演练交件不能正式入档','另需线路和费用授权','验收人 亲自确认',
    'project --help','task from-project','task preview','task show','task trace','task candidate',
    'task delivery --root . --id W02 --dl-version 1.0.0','task receipt']) assert(body.includes(part), part);
  assert.doesNotMatch(body, /<button\b|--live\b|--by 验收人|task accept\b/);
});

test('N12 空的中文目录也能打开指南，页面禁用联网和表单提交，不更改运行根', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '空目录 & 演练 #'));
  const own = ['COUNCIL_LINES','COUNCIL_PROVIDER_CONFIG','COUNCIL_DROP_ROOT','COUNCIL_PROJECT_ROOTS'];
  const before = own.map(k => process.env[k]);
  const missing = path.join(root, '未配置.json');
  process.env.COUNCIL_LINES = process.env.COUNCIL_PROVIDER_CONFIG = missing;
  process.env.COUNCIL_DROP_ROOT = path.join(root, '未启用');
  delete process.env.COUNCIL_PROJECT_ROOTS;
  let server;
  t.after(async () => {
    if (server?.listening) {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
    own.forEach((key, i) => {
      if (before[i] === undefined) delete process.env[key]; else process.env[key] = before[i];
    });
    fs.rmSync(root, { recursive: true, force: true });
  });
  const { startServer } = await import('./lib/serve.mjs');
  server = startServer({ roots: [root], projectRoots: [], port: 0 });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const open = await fetch(base + '/guide', { signal: AbortSignal.timeout(6000) });
  assert.equal(open.status, 200);
  const policy = open.headers.get('content-security-policy') || '';
  for (const key of ['default-src','connect-src','form-action','base-uri','frame-ancestors']) assert(policy.includes(key + " 'none'"), key);
  assert.equal(open.headers.get('cache-control'), 'no-store');
  const content = await open.text();
  assert(content.includes('开始示例会商'));
  const blocked = await fetch(base + '/guide', { method: 'POST', signal: AbortSignal.timeout(6000) });
  assert.equal(blocked.status, 405);
  await blocked.text();
  assert.deepEqual(fs.readdirSync(root), []);
});
