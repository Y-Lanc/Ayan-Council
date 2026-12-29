// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture, task, lead, second, id, project, text } from './task-fixture.mjs';
import { digest } from './lib/task-paths.mjs';
const { createTaskBoard } = await import('./lib/task-board.mjs');
const { journalDirection } = await import('./lib/task-trace.mjs');
const { overviewPage, tasksPage } = await import('./lib/desk-view.mjs');
const { startServer } = await import('./lib/serve.mjs');
const { candidateHtml } = await import('./lib/task-review-view.mjs');
const { withTaskWrite } = await import('./lib/task-write.mjs');

const stamp = root => fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(e => e.isFile()).map(e => {
    const p = path.join(e.parentPath, e.name);
    return [path.relative(root, p), digest(fs.readFileSync(p)), fs.statSync(p, { bigint: true }).mtimeNs];
  }).sort(([a], [b]) => a.localeCompare(b));
function final(x, decision = 'accept') {
  const p = task.previewDelivery(x.root, id, { version: '1.2.3' });
  const fields = decision === 'return' ? { candidateSha256: p.review.candidate.sha256 } :
    { version: '1.2.3', proposalSha256: p.sha256 };
  return task.decideDelivery(x.root, id, { decision, by: '验收人', expectedHead: p.plan.head, ...fields, note: '本例的私有备注' });
}
function applied() {
  const x = fixture({ linked: true });
  x.prepare(); x.apply(x.preview());
  return x;
}

const req = (port, pathname, { method = 'GET', host } = {}) =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: pathname, method, agent: false,
      headers: { connection: 'close', ...(host ? { host } : {}) }, timeout: 5000 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', s => { body += s; });
      res.on('error', reject);
      res.on('end', () => resolve({ code: res.statusCode, body, headers: res.headers }));
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('本机页面超时')));
    r.end();
  });
async function visit(root, taskBoard, fn) {
  const server = startServer({ roots: [root], projectRoots: [], port: 0, taskBoard });
  try {
    await once(server, 'listening');
    const port = server.address().port;
    await fn((url, opts) => req(port, url, opts), port);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

test('U01 看板与单卡追踪共用经办步骤，核卡、收件和最终验收不混淆', () => {
  const x = fixture({ linked: true }), board = createTaskBoard(x.root);
  const check = (group, title, code) => {
    const [entry] = board.list();
    assert.equal(entry.id, id);
    assert.equal(entry.project, project);
    assert.equal(entry.task, 'T01');
    assert.equal(entry.title, title);
    assert.equal(entry.group, group);
    assert.equal(board.detail(id).next.code, code);
    return entry;
  };
  assert(check('working', '待核卡', 'preview').next.includes(lead));
  x.move('approved'); check('working', '待派发', 'dispatch');
  x.move('dispatched'); check('working', '待收件', 'collect');
  x.supply(); x.receive(); check('working', '待验证', 'verify');
  x.verify(); assert(check('working', '待成果复核', 'review').next.includes(second));
  x.apply(x.preview());
  assert(check('final', '待最终验收', 'final').next.includes('验收人'));
  final(x);
  assert.equal(check('attention', '待续交付', 'archive').version, '1.2.3');
  task.archiveDelivery(x.root, id);
  const before = stamp(x.root);
  assert.equal(check('record', '已有回执', 'receipt').delivered, 'DL01');
  assert.deepEqual(stamp(x.root), before);
});

test('U02 退回、一次失败、锁定、重开和本机样例均不出现最终验收入口', async () => {
  const x = applied(), board = createTaskBoard(x.root);
  final(x, 'return');
  assert.equal(board.list()[0].title, '已退回');
  assert.equal(board.detail(id).next.code, 'revise');
  const y = fixture(), b = createTaskBoard(y.root);
  y.move('failed', lead, { note: '本次未完成' });
  assert.equal(b.list()[0].title, '失败待核对');
  y.move('draft'); y.move('failed', lead, { note: '第二次失败' });
  assert.equal(b.list()[0].title, '已锁定');
  task.unlock(y.root, id, { by: lead });
  assert.equal(b.list()[0].group, 'working');
  const z = fixture({ demo: true }), p = task.previewDispatch(z.root, id);
  z.move('approved', lead, { expectedHead: p.head, planSha256: p.plan.sha256 });
  await task.executeWork(z.root, id, { by: lead, mode: 'demo', expectedHead: z.show().card.journal_head, planSha256: p.plan.sha256 });
  z.receive(); z.verify(); z.apply(z.preview());
  const result = createTaskBoard(z.root);
  assert.equal(result.list()[0].group, 'record');
  assert.equal(result.list()[0].mode, 'demo');
  assert.equal(result.detail(id).next.code, 'local');
  const card = z.show().card;
  card.candidate.scope = 'project'; card.source = {};
  assert.equal(journalDirection(card).code, 'local');
  card.execution.mode = 'manual'; delete card.source;
  assert.equal(journalDirection(card).code, 'local');
  assert(!tasksPage(result.list()).includes('data-kind="final"'));
});

test('U03 发送情况未知优先提示对账，尝试对不上时检查原件', () => {
  const x = fixture();
  const card = x.show().card;
  card.status = 'dispatched'; card.approved_by = lead;
  card.execution.mode = 'live'; card.current_attempt_id = 'A01';
  assert.equal(journalDirection(card).code, 'inspect');
  card.attempts = [{ id: 'A01', mode: 'live', phase: 'sending' }];
  assert.equal(journalDirection(card).code, 'settle');
  card.attempts[0].phase = 'unresolved';
  assert.match(journalDirection(card).text, /禁止重发/);
  card.attempts[0].id = 'A02';
  assert.equal(journalDirection(card).code, 'inspect');
  card.execution.mode = '其他';
  card.attempts[0].id = 'A01';
  assert.equal(journalDirection(card).code, 'inspect');
});

test('U04 活动写锁、半写和变更均不显示为可验收，不在列表执行恢复', () => {
  const x = applied(), board = createTaskBoard(x.root);
  withTaskWrite(x.root, id, () => {
    assert.equal(board.list()[0].title, '写入中');
    assert.equal(board.detail(id).next.code, 'wait');
  });
  const y = fixture({ root: x.root, init: false, key: 'B02' });
  const rename = fs.renameSync;
  try {
    fs.renameSync = (a, b) => {
      if (b === path.join(y.dir, 'card.json')) throw Error('模拟中断');
      return rename(a, b);
    };
    assert.throws(() => y.move('approved'));
  } finally { fs.renameSync = rename; }
  const before = stamp(x.root);
  assert(board.list().every(r => r.group === 'attention'));
  assert.equal(board.detail(id).next.id, 'B02');
  assert.deepEqual(stamp(x.root), before);
  task.recoverWork(x.root, 'B02', { by: lead, expected: task.recoveryInfo(x.root, 'B02').sha256 });
  assert.equal(board.list()[0].id, id);
  const file = path.join(x.dir, 'card.json');
  const data = x.show().card;
  data.question = '不能显示的改动'; fs.writeFileSync(file, JSON.stringify(data));
  const [r] = board.list();
  assert.equal(r.group, 'attention');
  assert(!JSON.stringify(r).includes(data.question));
  assert(!board.detail(id).ok);
});

test('U05 首页一件直达，多件按状态筛选，列表优先验收而且不带材料正文', async () => {
  const x = applied(), board = createTaskBoard(x.root);
  const y = fixture({ root: x.root, init: false, key: 'A01' });
  y.move('failed', lead, { note: '仅供本卡回看' });
  fixture({ root: x.root, init: false, key: 'A02' });
  const before = stamp(x.root);
  assert.deepEqual(board.list().map(r => r.id), [id, 'A01', 'A02']);
  await visit(x.root, board, async get => {
    const home = await get('/');
    assert.equal(home.code, 200);
    assert.match(home.body, /有 <em>1<\/em> 份成果待你验收/);
    assert(home.body.includes('class="landscape"') && home.body.includes('href="/tasks/B01"'));
    assert(home.body.includes('aria-controls="new-meeting"') && home.body.includes('id="menuOpen"'));
    assert(!home.body.includes('仅供本卡回看'));
    const a = await get('/tasks?filter=final'), b = await get('/tasks/B01');
    for (const r of [a, b]) {
      assert.equal(r.code, 200);
      assert.equal(r.headers['cache-control'], 'no-store');
      assert.equal(r.headers['x-frame-options'], 'DENY');
      assert.equal(r.headers['referrer-policy'], 'no-referrer');
      assert(!r.body.includes(x.root) && !r.body.includes(text.split('\n')[0]) && !r.body.includes('样本已列明'));
      assert(!r.body.includes('缺少下一批日期') && !/<form\b/i.test(r.body));
    }
    assert.match(a.body, /data-pick="final" aria-pressed="true"/);
    assert.match(a.body, /aria-current="page"[^>]*>[\s\S]*?任务追踪/);
    assert.match(b.body, /等待最终验收/);
    assert.match(b.body, /href="\/tasks">← 返回任务追踪/);
    assert(b.body.includes('未决项') && !/<script\b/i.test(b.body));
    assert.equal((await get('/guide')).code, 200);
    const wiz = /href="(\/w\/[^"]+)"/.exec(home.body);
    assert(wiz);
    assert.match((await get(wiz[1])).body, /结论有效/);
  });
  assert.deepEqual(stamp(x.root), before);
  const item = board.list()[0];
  const m = overviewPage({ roots: ['.'], meetings: [], records: [item, { ...item, id: 'B02' }],
    signer: '', flash: '', beatBadge: '' });
  assert.match(m, /href="\/tasks\?filter=final"/);
  assert.match(m, /有 <em>2<\/em> 份成果待你验收/);
});

test('U06 任务根只由启动选项提供，空目录、未声明和读取异常分别提示', async () => {
  const x = fixture();
  await visit(x.root, undefined, async get => {
    assert.match((await get('/tasks?root=' + encodeURIComponent(x.root))).body, /尚未指定任务目录/);
    assert.equal((await get('/tasks/' + id)).code, 404);
    assert(!(await get('/')).body.includes('href="/tasks/B01"'));
  });
  const empty = path.join(x.root, '空目录');
  fs.mkdirSync(empty);
  await visit(x.root, createTaskBoard(empty), async get => {
    assert.match((await get('/tasks')).body, /还没有任务卡/);
    assert.equal((await get('/tasks/' + id)).code, 404);
    fs.rmdirSync(empty);
    assert.match((await get('/tasks')).body, /任务目录暂时不可读/);
    assert.match((await get('/')).body, /请核对任务目录/);
    assert(!fs.existsSync(empty));
  });
  const b = { list() { throw Error('不在网页展示的路径'); }, detail() { throw Error('不在网页展示的路径'); } };
  await visit(x.root, b, async get => {
    for (const page of ['/', '/tasks', '/tasks/B01']) assert(!(await get(page)).body.includes('不在网页展示的路径'));
  });
});

test('U07 任务路由只提供本机只读页面，额外参数不能更换任务或触发操作', async () => {
  const x = fixture(), board = createTaskBoard(x.root), before = stamp(x.root);
  const calls = [];
  await visit(x.root, {
    list: () => board.list(),
    detail(k) { calls.push(k); return board.detail(k); },
  }, async (get, port) => {
    for (const route of ['/tasks','/tasks/B01','/guide']) {
      assert.equal((await get(route, { method: 'POST' })).code, 405);
      assert.equal((await get(route, { method: 'PUT' })).code, 405);
      assert.equal((await get(route, { host: 'other.invalid:' + port })).code, 403);
      assert.equal((await get(route, { host: 'localhost:1' })).code, 403);
    }
    assert(!(await get('/', { host: 'other.invalid:' + port })).body.includes('/tasks/B01'));
    for (const path of ['/tasks/B01?root=x', '/tasks/B01?accept=yes', '/tasks/B01/archive', '/tasks/']) {
      assert.equal((await get(path)).code, 404);
    }
    assert.deepEqual(calls, []);
    assert.equal((await get('/tasks/B01', { host: 'localhost:' + port })).code, 200);
    assert.deepEqual(calls, [id]);
  });
  assert.deepEqual(stamp(x.root), before);
});

test('U08 目录索引只收录任务，保留损坏提示，失效卡不展示原始记录', () => {
  const x = fixture(), board = createTaskBoard(x.root);
  for (const k of ['empty', '.draft', '便笺', 'constructor']) {
    const dir = path.join(x.root, 'work', k);
    fs.mkdirSync(dir);
    if (k !== 'empty') fs.writeFileSync(path.join(dir, 'card.json'), '不展示');
    assert.equal(board.detail(k), null);
  }
  assert.deepEqual(board.list().map(r => r.id), [id]);
  assert.equal(board.detail('b01'), null);
  assert.equal(board.detail('B01').next.code, 'preview');
  fs.appendFileSync(path.join(x.dir, 'journal.jsonl'), '{');
  const item = board.list()[0];
  assert.equal(item.group, 'attention');
  assert(!item.question.includes('样本'));
  assert(!board.detail(id).ok);
});

test('U09 标题、项目名和卡片标签只显示文字，状态筛选不回显输入', () => {
  const field = '中文“样例”</a><img src=x> & "\u202e';
  const item = { id: 'B01', question: field, group: 'working', project: field, next: field, title: field };
  const html = tasksPage([item], { filter: '<bad>' });
  assert(!html.includes('<img') && !html.includes('<bad>') && !html.includes('\u202e'));
  assert.match(html, /&lt;\/a&gt;&lt;img src=x&gt; &amp; &quot;/);
  assert.match(html, /data-pick="all" aria-pressed="true"/);
  assert.match(html, /id="clear-results"/);
  assert.match(html, /href="#workspace"/);
});

test('U10 交件变动时从待验收移到待核查，详情提示核对，原卡状态和文件均保持原样', async () => {
  const x = applied();
  fs.appendFileSync(path.join(x.dir, x.show().card.candidate.path), '更改样本');
  const before = stamp(x.root), board = createTaskBoard(x.root);
  const [row] = board.list();
  assert.equal(row.group, 'attention');
  assert.equal(row.title, '待核查');
  assert(!row.next.includes('验收人'));
  assert(!board.detail(id).ok);
  await visit(x.root, board, async get => {
    const body = (await get('/tasks/B01')).body;
    assert.match(body, /需要核查/);
    assert(!body.includes('等待最终验收') && !body.includes('更改样本'));
  });
  assert.deepEqual(stamp(x.root), before);
});

test('U11 终端只接收一个任务根，明确声明后真实看板与示例卡一致', { timeout: 45000 }, async () => {
  const x = fixture(), cli = fileURLToPath(new URL('./council.mjs', import.meta.url));
  for (const args of [['serve', '--task-root', ' '], ['serve', '--task-root', x.root, '--task-root', '.'],
    ['task', 'show', '--id', id, '--task-root', x.root]]) {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: x.root, input: '', timeout: 7000, windowsHide: true, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /--task-root/);
  }
  const cp = spawn(process.execPath, [cli, 'serve', '--root', x.dir, '--task-root', x.root, '--port', '0'],
    { cwd: x.root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let log = '', err = '';
  cp.stdout.setEncoding('utf8'); cp.stderr.setEncoding('utf8');
  cp.stderr.on('data', s => { err += s; });
  const done = once(cp, 'exit');
  const limit = setTimeout(() => cp.kill(), 14000);
  try {
    const port = await new Promise((resolve, reject) => {
      cp.stdout.on('data', s => {
        log += s;
        const m = /任务追踪 http:\/\/127\.0\.0\.1:(\d+)\/tasks/.exec(log);
        if (m) resolve(Number(m[1]));
      });
      cp.once('error', reject);
      cp.once('exit', () => reject(Error('本机服务提前退出 ' + err)));
    });
    assert(port > 0 && port <= 65535);
    const r = await req(port, '/tasks');
    assert.equal(r.code, 200);
    assert.match(r.body, /href="\/tasks\/B01"/);
    assert.match((await req(port, '/tasks/B01')).body, /等待核卡/);
  } finally { clearTimeout(limit); cp.kill(); await done; }
});

test('U12 项目台和未启用的叫醒页只提供导航，项目卡与明细表保留标题、状态和本机检查结果', async () => {
  const x = fixture({ linked: true });
  const saved = stamp(x.root);
  const server = startServer({ roots: [x.root], projectRoots: [x.projectDir], port: 0 });
  try {
    await once(server, 'listening');
    const get = url => req(server.address().port, url);
    for (const route of ['/project', '/pending', '/wake']) {
      const r = await get(route);
      assert.equal(r.code, 200);
      assert.match(r.body, /href="#rail" class="menu-link"/);
      assert.match(r.body, /href="#menuOpen" class="menu-link"/);
      assert(!/<form|<button/i.test(r.body));
      if (route === '/project') {
        assert.match(r.body, /项目目录/);
        assert.match(r.body, /<h3>成果复核<\/h3>/);
        assert.match(r.body, /class="sr-only">项目状态<\/span>[\s\S]*?title="active">进行中/);
        assert.match(r.body, /class="sr-only">校验结果<\/span>[^<]*<span class="badge b-ok">通过/);
        const href = r.body.match(/class="pj-more" href="([^"]+)"/)?.[1];
        assert.equal(href, '/project/' + project + '?root=' + encodeURIComponent(x.projectDir));
        const detail = await get(href);
        assert.equal(detail.code, 200);
        assert(!/<form|<button/i.test(detail.body));
        assert.match(detail.body, /<table aria-label="任务"><thead><tr><th>编号<\/th><th>标题<\/th><th>状态/);
        assert.match(detail.body, /<td>T01<\/td><td>核对样本<\/td>/);
        assert.match(detail.body, /grid-label/);
        assert.match(detail.body, /key\.textContent=heads\[i\]\.textContent/);
      }
    }
    assert.deepEqual(stamp(x.root), saved);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('U13 列表读取期间另一张同号卡已经推进时，不把旧状态当成最新结果', () => {
  const x = fixture(), board = createTaskBoard(x.root);
  const before = x.show().card;
  x.move('approved');
  const read = fs.readFileSync, file = path.join(x.dir, 'card.json');
  let n = 0;
  try {
    fs.readFileSync = (f, ...args) => {
      if (file === f && ++n === 3) {
        const changed = JSON.stringify(before);
        return args[0] ? changed : Buffer.from(changed);
      }
      return read(f, ...args);
    };
    assert.equal(board.list()[0].group, 'attention');
  } finally { fs.readFileSync = read; }
  assert(n >= 3);
  assert.equal(board.list()[0].title, '待派发');
});

const readingPath = x => '/tasks/' + id + '/review/' + x.show().card.journal_head;

test('U14 正文默认关闭，查看任务和启用阅读仅显示本次明确选中的交件', async () => {
  const x = applied(), read = readingPath(x);
  const before = stamp(x.root), board = createTaskBoard(x.root);
  assert.equal(board.review(id, x.show().card.journal_head), null);
  await visit(x.root, board, async get => {
    const z = await get('/tasks/' + id);
    assert(!z.body.includes(read));
    assert.match(z.body, /--show-candidates/);
    assert.equal((await get(read)).code, 404);
  });
  await visit(x.root, createTaskBoard(x.root, { showCandidates: true }), async get => {
    for (const p of ['/', '/tasks', '/tasks/' + id]) {
      const r = await get(p);
      assert.equal(r.code, 200);
      assert(!r.body.includes('缺少下一批日期') && !r.body.includes('样本已列明'));
      if (p === '/tasks/' + id) assert(r.body.includes('href="' + read + '"'));
    }
    const r = await get(read);
    assert.equal(r.code, 200);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.match(r.body, /缺少下一批日期/);
    assert.match(r.body, /# 成果\n样本已列明/);
    assert(r.body.includes('href="/tasks/B01"'));
    assert(!r.body.includes(x.root) && !r.body.includes(text.split('\n')[0]));
    assert.equal((await get(read, { method: 'POST' })).code, 405);
    assert.equal((await get(read, { host: 'other.invalid:80' })).code, 403);
    assert.equal((await get(read + '?root=x')).code, 404);
  });
  assert.deepEqual(stamp(x.root), before);
});

test('U15 旧详情、未核实候选、已退回和已放行的记录不再展示待验收正文', async () => {
  const x = fixture({ linked: true });
  x.prepare();
  const read = readingPath(x), pack = x.preview();
  const board = createTaskBoard(x.root, { showCandidates: true });
  await visit(x.root, board, async get => {
    const r = await get(read);
    assert.equal(r.code, 200);
    assert.match(r.body, /待成果复核/);
    x.apply(pack);
    const stale = await get(read);
    assert.equal(stale.code, 409);
    assert(!stale.body.includes('样本已列明') && !stale.body.includes(x.root));
    const fresh = await get(readingPath(x));
    assert.equal(fresh.code, 200);
    assert.match(fresh.body, /已完成成果复核/);
    final(x, 'return');
    const last = await get(readingPath(x));
    assert.equal(last.code, 409);
    assert(!last.body.includes('本例的私有备注'));
    assert(!(await get('/tasks/' + id)).body.includes('class="review-link"'));
  });
  const y = applied(), b = createTaskBoard(y.root, { showCandidates: true });
  final(y);
  assert.equal(b.review(id, y.show().card.journal_head), null);
  task.archiveDelivery(y.root, id);
  assert.equal(b.review(id, y.show().card.journal_head), null);
});

test('U16 阅读时重核实物，候选已变化或有活动写锁时不返回原文', async () => {
  const x = applied(), board = createTaskBoard(x.root, { showCandidates: true });
  const read = readingPath(x), head = x.show().card.journal_head;
  withTaskWrite(x.root, id, () => assert.equal(board.review(id, head), null));
  fs.appendFileSync(path.join(x.dir, x.show().card.candidate.path), '改动样例');
  const before = stamp(x.root);
  await visit(x.root, board, async get => {
    assert(!(await get('/tasks/' + id)).body.includes('class="review-link"'));
    const r = await get(read);
    assert.equal(r.code, 409);
    assert(!r.body.includes('缺少下一批日期') && !r.body.includes('改动样例'));
  });
  assert.deepEqual(stamp(x.root), before);
});

test('U17 终端本机阅读副本展示引用、未决项和文件摘要，保留原始文件不变', () => {
  const x = applied(), before = stamp(x.root);
  const p = x.preview(), r = x.run('candidate', '--html');
  assert.equal(r.status, 0, r.stderr);
  const view = r.stdout;
  assert.match(view, /^<!doctype html>/);
  assert.match(view, /缺少下一批日期/);
  assert.match(view, /引用位置　1-2 行/);
  assert.match(view, /数据\/二进制 🐚\.dat/);
  assert.match(view, /未配置额外验收命令/);
  assert.match(view, /default-src 'none'/);
  assert(!/<(?:form|button|script|iframe|img|link|object)\b/i.test(view));
  assert(!view.includes(x.root) && !view.includes(text.split('\n')[0]));
  for (const m of view.matchAll(/\bhref="([^"]+)"/g)) {
    assert(m[1][0] === '#' && view.includes('id="' + m[1].slice(1) + '"'));
  }
  for (const h of [p.candidate.sha256, p.candidate.manifest_sha256, p.candidate.receipt_sha256,
    ...p.manifest.files.map(a => a.sha256), p.value.basis[0].sha256]) assert(view.includes(h));
  assert.deepEqual(stamp(x.root), before);
});

test('U18 原始回件仅作为文字显示，空清单和长文的展示边界明确', () => {
  const x = applied(), pack = x.preview();
  const line = '原文</pre><script>样例</script><form><img src="a">&\u001b\u202e';
  pack.conclusion = '# 测试\n' + line + '长'.repeat(25000) + '省略的末尾';
  pack.value.conclusion = line;
  pack.value.unknowns = [line, ...Array(106).fill('待确认')];
  pack.value.next = line;
  pack.value.basis[0].path = line;
  pack.manifest.files[0].path = line;
  pack.manifest.acceptance = line;
  pack.manifest.question = line;
  pack.verification.results.push({ output: '验收原始输出不显示' });
  pack.review = { note: '私人备注不显示' };
  const body = candidateHtml(pack);
  assert(!/<(?:script|form|img)\b|省略的末尾|验收原始输出不显示|私人备注不显示|\u001b|\u202e/i.test(body));
  assert.match(body, /&lt;script&gt;样例&lt;\/script&gt;/);
  assert.match(body, /后文已省略/);
  assert.match(body, /这里只显示前 100 项/);
  pack.value.unknowns = []; pack.value.basis = [];
  const none = candidateHtml(pack);
  assert.match(none, /未列出未决项/);
  assert.match(none, /没有列出引用/);
});

test('U19 阅读页不接收署名、派发选项或多种输出，未声明根不能开启正文', () => {
  const x = fixture();
  for (const args of [['candidate', '--html', '--json'], ['candidate', '--html', '--by', lead],
    ['candidate', '--html', 'extra'], ['apply', '--html'], ['candidate', '--html', '--live'],
    ['show', '--show-candidates']]) {
    const r = x.run(...args);
    assert.equal(r.status, 1, String(r.stderr));
    assert(!r.stdout.includes('<!doctype'));
  }
  const cli = fileURLToPath(new URL('./council.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [cli, 'serve', '--show-candidates'], {
    cwd: x.root, input: '', timeout: 7000, windowsHide: true, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--task-root/);
});
