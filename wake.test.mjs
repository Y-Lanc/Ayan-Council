// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 2.1 叫醒（W 系列）：信号文件只写不启动；两侧各写各的；未配置时给用法且不出现写入口。
// 依据：裁定员 2026-11-30「在会商台点一下哪方工作台的手动叫醒，那一方自动开会话回复，倒计时清零重算」。
import { once as onServerEvent } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeSignal, readSignals, signalFile, readSettings, writeSettings } from './lib/wake.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'council-wake-'));
const rmQuiet = (p) => { for (let i = 0; i < 6; i++) { try { fs.rmSync(p, { recursive: true, force: true }); return; } catch { Atomics.wait(new Int32Array(4), 0, 0, 80); } } };

test('W1（本侧）：writeSignal 落 wake-manual.json，字段齐全；readSignals 能读回', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  const r = writeSignal(dir, 'self', { by: '实施甲', note: '看板点了一下' });
  assert.equal(r.file, path.join(dir, 'wake-manual.json'));
  const j = JSON.parse(fs.readFileSync(r.file, 'utf8'));
  assert.equal(j.kind, 'wake');
  assert.equal(j.side, 'self');
  assert.equal(j.by, '实施甲');
  assert.equal(j.note, '看板点了一下');
  assert.match(j.at, /^\d{4}-\d{2}-\d{2}T/);
  const s = readSignals(dir);
  assert.equal(s.self.by, '实施甲', '读回本侧信号');
  assert.equal(s.peer, null, '对侧没有文件时是 null');
  assert.ok(!fs.existsSync(path.join(dir, 'wake-manual.json.tmp')), '原子写不许留 .tmp');
});

test('W2（对侧）：默认写 wake-manual-peer.json；给了 peerFile 就写到那里', (t) => {
  const dir = tmp();
  const other = tmp();
  t.after(() => { rmQuiet(dir); rmQuiet(other); });
  const r1 = writeSignal(dir, 'peer', { note: '默认路径' });
  assert.equal(r1.file, path.join(dir, 'wake-manual-peer.json'));
  assert.equal(readSignals(dir).peer.note, '默认路径');

  const peerFile = path.join(other, '共享台面', 'wake-peer.json');
  const r2 = writeSignal(dir, 'peer', { note: '指定路径', peerFile });
  assert.equal(r2.file, peerFile, 'peerFile 优先');
  assert.equal(readSignals(dir, { peerFile }).peer.note, '指定路径');
  assert.ok(!fs.existsSync(path.join(dir, 'wake-manual-peer.json.tmp')));
});

test('W3（拒绝）：side 只认 self/peer；note 超 500 字拒绝且不落文件', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  assert.throws(() => writeSignal(dir, 'boss'), /unknown side/);
  assert.throws(() => signalFile(dir, 'x'), /unknown side/);
  assert.throws(() => writeSignal(dir, 'self', { note: '字'.repeat(501) }), /note 太长/);
  assert.deepEqual(fs.readdirSync(dir), [], '被拒绝时目录里不许有任何文件');
});

test('W4（未配置）：/wake 给启用方法，且没有任何写入口', async (t) => {
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: ['.'], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const html = await (await fetch(`http://127.0.0.1:${port}/wake`)).text();
  assert.match(html, /未启用/);
  assert.match(html, /--wake-dir/, '未配置时要给用法');
  assert.ok(!/<form|<button/i.test(html), '未配置时不许出现写入口');
});

test('W5（按钮）：两枚按钮各写一个信号文件；页面回显最近一次；对侧写指定路径', async (t) => {
  const { startServer } = await import('./lib/serve.mjs');
  const dir = tmp();
  const peerDir = tmp();
  const peerFile = path.join(peerDir, 'wake-manual-peer.json');
  const server = startServer({ roots: ['.'], port: 0, wakeDir: dir, wakePeerFile: peerFile });
  t.after(async () => { await new Promise((r) => server.close(r)); rmQuiet(dir); rmQuiet(peerDir); });
  await onServerEvent(server, 'listening');
  const { port } = server.address();

  const page = await (await fetch(`http://127.0.0.1:${port}/wake`)).text();
  assert.match(page, /action="\/wake\/action"/, '要有 POST 表单');
  assert.equal([...page.matchAll(/name="side" value="self"/g)].length, 1, '本侧按钮 1 个');
  assert.equal([...page.matchAll(/name="side" value="peer"/g)].length, 1, '对侧按钮 1 个');
  assert.ok(page.includes(esc(dir)), '页面要显示本侧信号文件路径');

  // 本侧
  const post = await fetch(`http://127.0.0.1:${port}/wake/action`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ side: 'self', note: '先叫我这侧', by: '裁定员' }).toString(),
  });
  assert.equal(post.status, 303);
  const self = JSON.parse(fs.readFileSync(path.join(dir, 'wake-manual.json'), 'utf8'));
  assert.equal(self.note, '先叫我这侧');
  assert.equal(self.by, '裁定员');

  // 对侧
  await fetch(`http://127.0.0.1:${port}/wake/action`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ side: 'peer', note: '叫签收员' }).toString(),
  });
  const peer = JSON.parse(fs.readFileSync(peerFile, 'utf8'));
  assert.equal(peer.note, '叫签收员');
  assert.equal(peer.side, 'peer');

  const after = await (await fetch(`http://127.0.0.1:${port}/wake`)).text();
  assert.ok(after.includes('先叫我这侧'), '页面要回显本侧最近一次信号');
  assert.ok(after.includes('叫签收员'), '页面要回显对侧最近一次信号');
});

test('W6（只读门不回退）：同一个 serve 上 /project 仍无 form/button，/wake 有；项目台不出现叫醒表单', async (t) => {
  const { startServer } = await import('./lib/serve.mjs');
  const dir = tmp();
  const server = startServer({ roots: ['.'], port: 0, wakeDir: dir });
  t.after(async () => { await new Promise((r) => server.close(r)); rmQuiet(dir); });
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const proj = await (await fetch(`http://127.0.0.1:${port}/project`)).text();
  assert.ok(!/<form|<button/i.test(proj), '项目台必须仍然没有写入口（2A-R5）');
  const pend = await (await fetch(`http://127.0.0.1:${port}/pending`)).text();
  assert.ok(!/<form|<button/i.test(pend), '待裁定页必须仍然没有写入口');
  const wake = await (await fetch(`http://127.0.0.1:${port}/wake`)).text();
  assert.match(wake, /<form/, '叫醒页是控制台，不是只读项目台');
});

function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

test('W7（设置读写）：默认值齐全；超界被夹回；原子写不留 .tmp', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  const d = readSettings(dir);
  assert.equal(d.enabled, true);
  assert.equal(d.weekdayStart, 18);
  assert.equal(d.weekdayEnd, 6);
  assert.equal(d.weekend, true);
  assert.equal(d.intervalSec, 60);
  const r = writeSettings(dir, { weekdayStart: 99, weekdayEnd: -3, intervalSec: 5, enabled: false });
  assert.equal(r.settings.weekdayStart, 23);
  assert.equal(r.settings.weekdayEnd, 0);
  assert.equal(r.settings.intervalSec, 30);
  assert.equal(r.settings.enabled, false);
  assert.equal(readSettings(dir).intervalSec, 30);
  assert.ok(!fs.existsSync(path.join(dir, 'wake-settings.json.tmp')), '原子写不留 .tmp');
});

test('W8（设置页）：/wake 有设置表单；POST 后落文件、页面反映', async (t) => {
  const { startServer } = await import('./lib/serve.mjs');
  const dir = tmp();
  const server = startServer({ roots: ['.'], port: 0, wakeDir: dir });
  t.after(async () => { await new Promise((r) => server.close(r)); rmQuiet(dir); });
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const page = await (await fetch(`http://127.0.0.1:${port}/wake`)).text();
  assert.match(page, /action="\/wake\/settings"/, '要有设置表单');
  assert.match(page, /总开关/);
  assert.match(page, /周末全天/);
  const post = await fetch(`http://127.0.0.1:${port}/wake/settings`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ weekdayStart: '19', weekdayEnd: '7', intervalSec: '120', weekend: '1' }).toString(),
  });
  assert.equal(post.status, 303);
  const saved = readSettings(dir);
  assert.equal(saved.weekdayStart, 19);
  assert.equal(saved.weekdayEnd, 7);
  assert.equal(saved.intervalSec, 120);
  assert.equal(saved.enabled, false, '复选框没勾 = 关（表单语义：勾了才有 1）');
  const after = await (await fetch(`http://127.0.0.1:${port}/wake`)).text();
  assert.match(after, /工作日 19:00–次日 7:00/);
});

test('W9（设置与按钮互不影响）：设置关了，手动按钮照写信号', async (t) => {
  const { startServer } = await import('./lib/serve.mjs');
  const dir = tmp();
  writeSettings(dir, { enabled: false });
  const server = startServer({ roots: ['.'], port: 0, wakeDir: dir });
  t.after(async () => { await new Promise((r) => server.close(r)); rmQuiet(dir); });
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const post = await fetch(`http://127.0.0.1:${port}/wake/action`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ side: 'self', note: '关了也要能叫' }).toString(),
  });
  assert.equal(post.status, 303);
  assert.equal(readSignals(dir).self.note, '关了也要能叫', '手动按钮不受总开关限制');
});

test('W10（同源闸）：跨站 Origin 的 POST 拒 403；本机同源与无 Origin 放行', async (t) => {
  const { startServer } = await import('./lib/serve.mjs');
  const dir = tmp();
  const server = startServer({ roots: ['.'], port: 0, wakeDir: dir });
  t.after(async () => { await new Promise((r) => server.close(r)); rmQuiet(dir); });
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const body = () => new URLSearchParams({ side: 'self', note: 'x' }).toString();
  const evil = await fetch(`http://127.0.0.1:${port}/wake/action`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://evil.example' },
    body: body(),
  });
  assert.equal(evil.status, 403, '跨站 Origin 必须拒');
  assert.ok(!fs.existsSync(path.join(dir, 'wake-manual.json')), '被拒时不许落文件');
  const ok = await fetch(`http://127.0.0.1:${port}/wake/action`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: `http://127.0.0.1:${port}` },
    body: body(),
  });
  assert.equal(ok.status, 303);
  assert.ok(fs.existsSync(path.join(dir, 'wake-manual.json')));
});

test('W11（时间窗纯函数）：跨午夜 / 起止相同=全天 / 周末 / 总开关', async (t) => {
  const { readSettings, isWithinWindow, DEFAULT_SETTINGS } = await import('./lib/wake.mjs');
  const at = (iso) => new Date(iso);
  const st = { ...DEFAULT_SETTINGS };
  assert.equal(isWithinWindow(st, at('2026-11-30T17:59:00')), false, '周一 17:59 关');
  assert.equal(isWithinWindow(st, at('2026-11-30T18:00:00')), true, '周一 18:00 开');
  assert.equal(isWithinWindow(st, at('2026-12-01T05:59:00')), true, '周二 05:59 还开');
  assert.equal(isWithinWindow(st, at('2026-12-01T06:00:00')), false, '周二 06:00 关');
  assert.equal(isWithinWindow(st, at('2026-12-05T03:00:00')), true, '周六全天');
  assert.equal(isWithinWindow({ ...st, weekdayStart: 0, weekdayEnd: 0 }, at('2026-12-01T12:00:00')), true, '起止相同=全天');
  assert.equal(isWithinWindow({ ...st, weekend: false }, at('2026-12-05T12:00:00')), false, '周末关时按工作日判（周六 12:00 关）');
  assert.equal(isWithinWindow({ ...st, enabled: false }, at('2026-11-30T20:00:00')), false, '总开关关');
  // 读写与判定同源：读回来的设置能直接被判定
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  writeSettings(dir, { weekdayStart: 19, weekdayEnd: 7 });
  assert.equal(isWithinWindow(readSettings(dir), at('2026-11-30T18:59:00')), false);
  assert.equal(isWithinWindow(readSettings(dir), at('2026-11-30T19:00:00')), true);
});

test('W12（同源闸·设置页）：/wake/settings 跨站 Origin 也拒 403，文件不被写', async (t) => {
  const { startServer } = await import('./lib/serve.mjs');
  const dir = tmp();
  const server = startServer({ roots: ['.'], port: 0, wakeDir: dir });
  t.after(async () => { await new Promise((r) => server.close(r)); rmQuiet(dir); });
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const post = (origin) => fetch(`http://127.0.0.1:${port}/wake/settings`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(origin ? { origin } : {}) },
    body: new URLSearchParams({ weekdayStart: '3', weekdayEnd: '4' }).toString(),
  });
  assert.equal((await post('http://evil.example')).status, 403);
  assert.ok(!fs.existsSync(path.join(dir, 'wake-settings.json')), '跨站被拒时不许落设置');
  assert.equal((await post(null)).status, 303, '无 Origin（curl）放行');
  assert.ok(fs.existsSync(path.join(dir, 'wake-settings.json')));
});

async function signalView(t, same = false) {
  const { startServer } = await import('./lib/serve.mjs');
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  const server = startServer({ roots:[dir], port:0, wakeDir:dir,
    wakePeerFile:same ? signalFile(dir, 'self') : undefined });
  t.after(() => new Promise(resolve => server.close(resolve)));
  await onServerEvent(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = async (where = '/wake') => {
    const res = await fetch(origin + where);
    assert.equal(res.status, 200);
    return res.text();
  };
  const post = async (name, fields) => {
    const res = await fetch(origin + '/wake/' + name, { method:'POST', redirect:'manual',
      headers:{ 'content-type':'application/x-www-form-urlencoded', origin }, body:new URLSearchParams(fields) });
    assert.equal(res.status, 303);
    const loc = res.headers.get('location');
    assert(loc.startsWith('/wake?'));
    return loc;
  };
  return { dir, get, post, self:signalFile(dir), settings:path.join(dir, 'wake-settings.json') };
}

test('WK01 日间时间窗只有起点含、终点不含，关闭周末全天时沿用工作日规则', async t => {
  const { DEFAULT_SETTINGS, isWithinWindow } = await import('./lib/wake.mjs');
  for (const [start,end] of [[9,17], [0,1], [22,6], [13,13]]) {
    const st = { ...DEFAULT_SETTINGS, weekdayStart:start, weekdayEnd:end, weekend:false };
    for (const day of [1, 5, 6]) {
      for (let h = 0; h < 24; h++) {
        const time = new Date(2026,11,day,h,20);
        assert.equal(isWithinWindow(st,time), (h + 24 - start) % 24 < ((end + 24 - start) % 24 || 24), [start,end,day,h].join('/'));
      }
    }
  }
  const { dir, get } = await signalView(t);
  writeSettings(dir, { weekdayStart:9, weekdayEnd:17, weekend:false });
  const page = await get();
  assert.match(page, /工作日 9:00–17:00/);
  assert.doesNotMatch(page, /工作日 9:00–次日/);
  writeSettings(dir, { weekdayStart:9, weekdayEnd:9 });
  assert.match(await get(), /工作日全天/);
});

test('WK02 信号目录内的缺失、未读全、内容不符和等待接收分开提示，不擅自覆盖', async t => {
  const { dir, self, get, post } = await signalView(t);
  const page = await get('/wake?ok=已成功开会话');
  assert.doesNotMatch(page, /已成功开会话|≤60 秒|点一下，那侧自己开会话/);
  assert.match(page, /未见信号文件/);
  assert.deepEqual(fs.readdirSync(dir), []);
  for (const data of ['{','null','{}',JSON.stringify({ kind:'wake',side:'peer',at:new Date().toISOString(),note:'别处内容',by:'样例' }),
    JSON.stringify({ kind:'wake',side:'self',at:'待定',note:'未核对内容',by:'样例' })]) {
    fs.writeFileSync(self, data);
    const broken = await get();
    assert.match(broken, /信号文件需核对/);
    assert.doesNotMatch(broken, /name="side" value="self"|别处内容|未核对内容/);
    assert.match(broken, /name="side" value="peer"/);
    const result = await post('action', { side:'self',note:'试写' });
    assert.match(await get(result), /未写入/);
    assert.equal(fs.readFileSync(self, 'utf8'), data);
  }
  fs.unlinkSync(self);
  const way = await post('action', { side:'self',note:'示例内容',by:'样例' });
  assert.match(await get(way), /信号文件已写入/);
  assert.match(await get(), /文件仍在/);
  fs.unlinkSync(self);
  assert.doesNotMatch(await get(way), /信号文件已写入|已接走|已经启动/);
});

test('WK03 设置损坏时不显示可提交的默认值，不把空值或非整数保存成新时间窗', async t => {
  const { dir, get, settings, post } = await signalView(t);
  const fields = { enabled:1,weekdayStart:8,weekdayEnd:20,intervalSec:120 };
  for (const data of ['{','null','[]','{"enabled":"false"}','{"weekdayEnd":35}','{"intervalSec":0}']) {
    fs.writeFileSync(settings, data);
    const page = await get();
    assert.match(page, /设置文件需核对/);
    assert.doesNotMatch(page, /action="\/wake\/settings"/);
    assert.match(page, /action="\/wake\/action"/);
    await post('settings', fields);
    assert.equal(fs.readFileSync(settings,'utf8'), data);
  }
  fs.unlinkSync(settings);
  for (const bad of [{ intervalSec:'' }, { intervalSec:3601 }, { weekdayStart:23.4 }, { weekdayEnd:24 }, { weekend:'no' }]) {
    const url = await post('settings', { ...fields, ...bad });
    assert.match(await get(url), /未写入/);
    assert(!fs.existsSync(settings));
  }
  const saved = await post('settings', fields);
  assert.match(await get(saved), /设置已保存/);
  assert.equal(readSettings(dir).weekdayStart, 8);
  writeSettings(dir, { weekdayStart:14 });
  assert.doesNotMatch(await get(saved), /设置已保存/);
});

test('WK04 显示后信号或设置变化，旧页面不可替换新文件，空白侧别也不默认本侧', async t => {
  const { dir, self, settings, get, post } = await signalView(t);
  const before = await get();
  const revisions = [...before.matchAll(/name="revision" value="([a-f0-9]{64})"/g)].map(a => a[1]);
  assert.equal(revisions.length, 3);
  assert.equal(new Set(revisions).size, 3);
  for (const fields of [{}, {side:'other'}, {side:''}]) await post('action',fields);
  assert.deepEqual(fs.readdirSync(dir), []);
  writeSignal(dir,'self',{ note:'新信号' });
  writeSettings(dir,{ intervalSec:345 });
  const original = [self,settings].map(f => fs.readFileSync(f));
  for (const [target,fields] of [['action',{side:'self',note:'较早',revision:revisions[0]}],
    ['settings',{enabled:1,weekdayStart:8,weekdayEnd:17,intervalSec:80,revision:revisions[2]}]]) {
    const route = await post(target,fields);
    assert.match(await get(route), /页面打开后文件已变化/);
    assert.deepEqual([self,settings].map(f => fs.readFileSync(f)), original);
  }
  const fresh = (await get()).match(/name="revision" value="([a-f0-9]{64})"/)[1];
  assert.match(await get(), /替换本侧信号/);
  await post('action',{side:'self',note:'明确替换',revision:fresh});
  assert.equal(readSignals(dir).self.note, '明确替换');
});

test('WK05 同一文件不能同时代表本侧和对侧', async t => {
  const { self, get, post } = await signalView(t, true);
  const page = await get();
  assert.match(page, /文件路径重合/);
  assert.doesNotMatch(page, /action="\/wake\/action"/);
  for (const side of ['self','peer']) await post('action',{side});
  assert(!fs.existsSync(self));
});

test('WK06 保留外部设置项，按实际文件辨认结果，不把未识别原件当成默认值', async t => {
  const { get, post, settings } = await signalView(t);
  const payload = { enabled:1,weekdayStart:9,weekdayEnd:17,weekend:1,intervalSec:180 };
  for (const value of [{ kind:'other' },{ kind:'wake',side:'self',enabled:true }]) {
    fs.writeFileSync(settings, JSON.stringify(value));
    assert.match(await get(), /设置文件需核对/);
    await post('settings',payload);
    assert.deepEqual(JSON.parse(fs.readFileSync(settings,'utf8')),value);
  }
  fs.writeFileSync(settings,JSON.stringify({enabled:false,extension:{ topic:'示例' }}));
  const page = await get(await post('settings',payload));
  assert.match(page,/设置已保存/);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings,'utf8')).extension,{topic:'示例'});
  assert.doesNotMatch(await get('/wake?saved=settings&ref=bad'),/设置已保存/);
  assert.doesNotMatch(await get('/wake?ok=已签发&err=已签发'),/已签发/);
});
