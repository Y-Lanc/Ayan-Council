// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 看板与封存的回归：起一个真服务、抓页面、断言内容；封存后不许出终稿。
import { once as onServerEvent } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');
const rand = () => Math.random().toString(16).slice(2, 10);
const outsideHome = (r) => (process.platform === 'win32'
  ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-view-${r}`)
  : path.join('/tmp', `council-view-${r}`));

function run(args, env) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

// 造一场已计票的会商
function tallied(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-view-'));
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const seats = [['ds', 'deepseek/deepseek-v4-pro', 'relay/deepseek-v4-pro'], ['glm', 'zhipu/glm-5.3', 'relay/glm-5.3']];
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-view-${rand()}
mode: evaluate
privacy: 官方
question: 看板回归：这条议题要能在页面上看见
rounds: 2
threshold: "2/2"
created: 2026-11-24T15:00+08:00
seats:
${seats.map(([s, k, pm]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: ${pm}\n    route: relay\n    standing: true`).join('\n')}
---
# 看板回归
第一行正文。
`);
  const roster = path.join(dir, 'roster.local.json');
  fs.writeFileSync(roster, JSON.stringify(Object.fromEntries(seats.map(([, k, pm]) => [k, { relay: pm }])), null, 2));
  const env = { COUNCIL_DROP_ROOT: drop };
  assert.equal(run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env).code, 0);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const agents = path.join(dir, 'agents');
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
  return { dir, cdir, env };
}

test('看板：首页列出场次，详情页有票表/结论图/问题，图能单独取', async (t) => {
  const f = tallied(t);
  assert.equal(run(['issue', '--dir', f.cdir, '--add', '--severity', 'low', '--problem', '例句问题', '--location', 'K01', '--by', '实施甲'], f.env).code, 0);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [f.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();

  const index = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  assert.match(index, /会商台/);
  assert.match(index, /进入向导/);
  assert.match(index, /council-view-/);
  assert.match(index, /结论有效/);
  // 1.17.0：看板有统计条、搜索框、卡片上的「下一步」
  assert.match(index, /搜索场次/);
  assert.match(index, /class="stats"/);
  assert.match(index, /下一步：/);

  const name = path.basename(f.cdir);
  const detail = await (await fetch(`http://127.0.0.1:${port}/c/${name}?root=${encodeURIComponent(f.cdir)}`)).text();
  assert.match(detail, /票表/);
  assert.match(detail, /结论图/);
  assert.match(detail, /K01/);
  assert.match(detail, /问题（1 条未关）/);

  const svg = await fetch(`http://127.0.0.1:${port}/c/${name}/chart.svg?root=${encodeURIComponent(f.cdir)}`);
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get('content-type') ?? '', /svg/);

  // 白名单之外的文件不给看
  const denied = await fetch(`http://127.0.0.1:${port}/c/${name}/file?root=${encodeURIComponent(f.cdir)}&name=host.json`);
  assert.equal(denied.status, 403);

  // 扫描根之外的目录不给看
  const out = await fetch(`http://127.0.0.1:${port}/c/${name}?root=${encodeURIComponent(os.tmpdir())}`);
  assert.ok([403, 404].includes(out.status));
});

test('封存：记一笔、status 显示、finalize 拒收', (t) => {
  const f = tallied(t);
  const bad = run(['seal', '--dir', f.cdir], f.env);
  assert.equal(bad.code, 1, '封存没写 --note 应当按用法错误退出');
  const ok = run(['seal', '--dir', f.cdir, '--note', '决策人定：先封存，等世界项目再用', '--by', '裁定员'], f.env);
  assert.equal(ok.code, 0, ok.err || ok.out);
  const sealed = JSON.parse(fs.readFileSync(path.join(f.cdir, 'sealed.json'), 'utf8'));
  assert.equal(sealed.note, '决策人定：先封存，等世界项目再用');

  const st = run(['status', '--dir', f.cdir], f.env);
  assert.match(st.out, /已封存/);

  const fin = run(['finalize', '--dir', f.cdir], f.env);
  assert.equal(fin.code, 2);
  assert.match(fin.err, /E_SEALED/);

  const again = run(['seal', '--dir', f.cdir, '--note', '再来一次', '--by', '裁定员'], f.env);
  assert.equal(again.code, 2);
  assert.match(again.err, /E_EXISTS/);
});

// 1.12.0：主界面能直接发起议会；信件/签收台等子页面都有回主界面的路口
test('主界面发起议会：冻结成功直接进向导；失败带原因回首页', async (t) => {
  const f = tallied(t);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [f.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  // 首页：有发起入口，且首页自己不放「← 主界面」
  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /发起议会/);
  assert.match(home, /冻结并进入向导/);
  assert.doesNotMatch(home, /← 主界面/, '首页不该出现回首页的链接');

  // 新建一个包（相对路径要能按扫描根解析）
  const pkt = path.join(f.dir, 'new-pkt.md');
  fs.writeFileSync(pkt, `---
id: council-view-new-${rand()}
mode: evaluate
privacy: 官方
question: 从页面发起的一场
rounds: 2
threshold: "1/1"
created: 2026-11-24T15:40+08:00
seats:
  - seat: ds
    model_key: deepseek/deepseek-v4-pro
    provider_model: relay/deepseek-v4-pro
    route: relay
    standing: true
---
# 页面发起
正文。
`);
  const rosterFile = path.join(f.dir, 'roster.local.json');
  fs.writeFileSync(rosterFile, JSON.stringify({ 'deepseek/deepseek-v4-pro': { relay: 'relay/deepseek-v4-pro' } }));

  // Q23 之后冻结要带 confirm=1（二次确认）才能真执行
  const body = new URLSearchParams({ root: f.dir, packet: 'new-pkt.md', roster: 'roster.local.json', by: '签收员', confirm: '1' });
  const posted = await fetch(`${base}/new/action`, { method: 'POST', body, redirect: 'manual' });
  assert.equal(posted.status, 303, '发起应当 303 到向导');
  const loc = posted.headers.get('location') ?? '';
  assert.match(loc, /^\/w\//);
  assert.match(loc, /ok=/);

  // 新会场确实落在扫描根里，且向导页打得开
  const newDir = new URL(loc, 'http://x').searchParams.get('root') ?? '';
  assert.ok(fs.existsSync(path.join(newDir, 'roster.json')), '冻结没落盘');
  const wiz = await (await fetch(`${base}${loc}`)).text();
  assert.match(wiz, /← 主界面/, '向导页没有回主界面的路口');
  assert.match(wiz, /第 1 步/);

  // 包不存在：回首页并把原因带回来
  const bad = await fetch(`${base}/new/action`, { method: 'POST', body: new URLSearchParams({ root: f.dir, packet: 'no-such.md' }), redirect: 'manual' });
  assert.equal(bad.status, 303);
  const badLoc = bad.headers.get('location') ?? '';
  assert.match(badLoc, /^\/\?err=/);
  assert.match(decodeURIComponent(badLoc), /找不到议题包/);
});

test('信件页：列出信箱、每封能看、都有回主界面的路口；跨箱取文件被拒', async (t) => {
  const f = tallied(t);
  const box = path.join(f.dir, '03-共同', '信箱');
  fs.mkdirSync(path.join(box, '出'), { recursive: true });
  fs.mkdirSync(path.join(box, '入', '已处理'), { recursive: true });
  fs.writeFileSync(path.join(box, '出', 'M01.json'), JSON.stringify({
    id: 'M01', signoff_id: 'S01', doc: '03-共同/会商台.md', version_from: 'v1.9-proposed', version_to: 'v1.9',
    created_at: '2026-11-24T15:40+08:00', reply_file: '03-共同/信箱/入/M01-回执.json',
  }));
  fs.writeFileSync(path.join(box, '入', 'M01-回执.json'), JSON.stringify({ message_id: 'M01', signoff_id:'S01', verdict:'accept', by:'样例读者' }));
  fs.writeFileSync(path.join(box, '入', '已处理', 'M00-回执.json'), JSON.stringify({ message_id: 'M00' }));

  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [f.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const page = await (await fetch(`${base}/letters`)).text();
  assert.match(page, /← 主界面/);
  assert.match(page, /M01\.json/);
  assert.match(page, /已回信/, "出件没标回信状态");
  assert.match(page, /已处理/);

  // 回执被 mailbox 归档进「已处理」之后，出件仍要显示「已回信」（不能因为 入/ 里没了就退回「等回信」）
  fs.rmSync(path.join(box, '入', 'M01-回执.json'));
  fs.writeFileSync(path.join(box, '入', '已处理', 'M01-回执.json'), JSON.stringify({ message_id: 'M01', signoff_id:'S01', verdict:'accept', by:'样例读者' }));
  const page2 = await (await fetch(`${base}/letters`)).text();
  assert.match(page2, /已回信/, '回执归档后又被当成「等回信」');
  assert.doesNotMatch(page2, /等回信/, '不该同时出现等回信');

  const signoffs = await (await fetch(`${base}/signoffs`)).text();
  assert.match(signoffs, /← 主界面/);

  // 箱内文件能看；带路径的直接拒
  const one = await fetch(`${base}/letters/file?root=${encodeURIComponent(f.dir)}&box=out&name=M01.json`);
  assert.equal(one.status, 200);
  const traversal = await fetch(`${base}/letters/file?root=${encodeURIComponent(f.dir)}&box=out&name=..%2F..%2Fhost.json`);
  assert.equal(traversal.status, 403);
  const wrongBox = await fetch(`${base}/letters/file?root=${encodeURIComponent(f.dir)}&box=xx&name=M01.json`);
  assert.equal(wrongBox.status, 403);
});

// 1.17.1：看板要能看出「触发器还活着没有」——没有心跳就别让人以为自动轮在跑
test('看板：触发器心跳徽章（无心跳提示 / 有心跳显示在跑）', async (t) => {
  const f = tallied(t);
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [f.dir], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const before = await (await fetch(`${base}/`)).text();
  assert.match(before, /触发器未见心跳/, '没有心跳时应当提示');

  fs.writeFileSync(path.join(f.dir, '.trigger-heartbeat.json'), JSON.stringify({ at: new Date().toISOString(), pid: 1 }));
  const after = await (await fetch(`${base}/`)).text();
  assert.match(after, /触发器在跑/, '写了心跳应当显示在跑');
});

// ===== P1 安全面第一批（Q24 + Q25）新增用例，2026-12-10 =====
// 轻量夹具：不跑 CLI，只搭目录 + 起真服务。既有断言语义一律未动。

// Q25：/c/<name>/file 的 sheets 分支没有包含检查，[^/]+ 放行反斜杠 → 未鉴权任意 .md 读。
test('Q25：sheets 路径穿越三种形态都拒（裸反斜杠 / %5c 编码 / 目标真实存在也拒）', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q25-'));
  const cdir = path.join(root, 'council-sec');
  fs.mkdirSync(path.join(cdir, 'sheets'), { recursive: true });
  fs.writeFileSync(path.join(cdir, 'packet.md'), '# 占位\n');
  // 穿越目标真实存在：sheets/..\..\secret.md 从 cdir 解析到 root/secret.md（改前会 200 泄密）
  fs.writeFileSync(path.join(root, 'secret.md'), 'TOP-SECRET-Q25');
  // 三层形态 sheets/..\..\..\secret.md 解析到 os.tmpdir()/secret.md，也放一份真文件（改前 200 而非 404）
  const tmpSecret = path.join(os.tmpdir(), 'secret.md');
  fs.writeFileSync(tmpSecret, 'TOP-SECRET-Q25-TMP');
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(tmpSecret, { force: true }); });

  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [root], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  // 对照组：白名单文件与合法 sheets 文件名，改前改后都必须 200（防止修过头）
  fs.writeFileSync(path.join(cdir, 'sheets', 'S1.md'), '# S1\n');
  // 真实确认单名带中文：wizard.mjs:185 生成 `<key>-<stamp>-确认单.md`，共享盘现网场次里就有
  // （03-共同/会商-2.0升级方向/council-2026-11-27-21/sheets/freeze-2026-11-28T00-确认单.md）。
  // ASCII 白名单 [A-Za-z0-9._-] 会把这类合法单子全挡死，必须锁住它能读。
  const realSheet = 'freeze-2026-11-28T00-确认单.md';
  fs.writeFileSync(path.join(cdir, 'sheets', realSheet), '# 冻结确认单\n');
  await t.test('Q25-对照：合法 sheets/S1.md、中文确认单、白名单 packet.md 均可读', async () => {
    const okSheet = await fetch(`${base}/c/council-sec/file?root=${encodeURIComponent(cdir)}&name=${encodeURIComponent('sheets/S1.md')}`);
    assert.equal(okSheet.status, 200, '合法 sheets/S1.md 应当能看');
    const okCn = await fetch(`${base}/c/council-sec/file?root=${encodeURIComponent(cdir)}&name=${encodeURIComponent(`sheets/${realSheet}`)}`);
    assert.equal(okCn.status, 200, `真实中文确认单 ${realSheet} 应当能看——ASCII 白名单会误挡`);
    const okWl = await fetch(`${base}/c/council-sec/file?root=${encodeURIComponent(cdir)}&name=packet.md`);
    assert.equal(okWl.status, 200, '白名单 packet.md 应当能看');
  });

  // Q25-a：实施甲点名形态 sheets/..\..\..\secret.md（裸反斜杠）→ 必须 400/403
  await t.test('Q25-a：sheets/..\\..\\..\\secret.md 回 400/403', async () => {
    const a = await fetch(`${base}/c/council-sec/file?root=${encodeURIComponent(cdir)}&name=${encodeURIComponent('sheets/..\\..\\..\\secret.md')}`);
    assert.ok([400, 403].includes(a.status), `Q25-a 期望 400/403，实际 ${a.status}（200=泄密，404=只是文件没找到，都不算修好）`);
  });

  // Q25-b：实施甲点名形态 sheets/..%5c..%5csecret.md（URL 编码反斜杠，手拼原始 URL）→ 必须 400/403
  await t.test('Q25-b：sheets/..%5c..%5csecret.md 回 400/403', async () => {
    const b = await fetch(`${base}/c/council-sec/file?root=${encodeURIComponent(cdir)}&name=sheets/..%5c..%5csecret.md`);
    assert.ok([400, 403].includes(b.status), `Q25-b 期望 400/403，实际 ${b.status}`);
  });

  // Q25-c：即使目标文件真实存在（root/secret.md）也拒——证明不是靠「找不到文件」蒙对
  await t.test('Q25-c：目标真实存在也拒（不是靠 404 蒙对）', async () => {
    const c = await fetch(`${base}/c/council-sec/file?root=${encodeURIComponent(cdir)}&name=${encodeURIComponent('sheets/..\\..\\secret.md')}`);
    assert.ok([400, 403].includes(c.status), `Q25-c 期望 400/403，实际 ${c.status}`);
    assert.notEqual(await c.text(), 'TOP-SECRET-Q25', 'Q25-c 机密内容被读出');
  });

  // Q25-d：实施甲条件②第三类——sheets 下不许再嵌套目录。
  // 故意把文件真建出来：若形状判定失效（例如误写成 [^\\]+），它会落在本场目录内、能合法 200，
  // 所以这条能证明是「按形状拒」而不是「按存在拒」。
  fs.mkdirSync(path.join(cdir, 'sheets', 'a'), { recursive: true });
  fs.writeFileSync(path.join(cdir, 'sheets', 'a', 'b.md'), '# NESTED-Q25D\n');
  await t.test('Q25-d：sheets/a/b.md 嵌套路径被拒（文件真实存在仍 400/403）', async () => {
    const d = await fetch(`${base}/c/council-sec/file?root=${encodeURIComponent(cdir)}&name=${encodeURIComponent('sheets/a/b.md')}`);
    assert.ok([400, 403].includes(d.status), `Q25-d 期望 400/403，实际 ${d.status}`);
    assert.notEqual(await d.text(), '# NESTED-Q25D\n', 'Q25-d 嵌套文件被读出');
  });
});

// Q24：六处裸 startsWith + pickDir 无根分支，共七处。夹具：同前缀兄弟目录 scanroot-evil。
test('Q24：同前缀兄弟目录（裸 startsWith 越界）七处全拒', async (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q24-'));
  const root = path.join(parent, 'scanroot');
  const evil = path.join(parent, 'scanroot-evil'); // evil.startsWith(root) 为真、evil.startsWith(root+sep) 为假
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(evil, '03-共同', '信箱', '出'), { recursive: true });
  fs.writeFileSync(path.join(evil, 'packet.md'), '# evil\n');
  fs.writeFileSync(path.join(evil, 'pkt.md'), '# pkt\n');
  fs.writeFileSync(path.join(evil, '03-共同', '信箱', '出', 'M01.json'), JSON.stringify({ id: 'M01', secret: 'Q24-LEAK' }));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));

  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [root], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  // Q24-1（serve.mjs:622 /letters/file 的 root 检查）：改前 200 读出兄弟目录里的信，改后 403
  await t.test('Q24-1：/letters/file 同前缀兄弟根被拒（:622）', async () => {
    const r1 = await fetch(`${base}/letters/file?root=${encodeURIComponent(evil)}&box=out&name=M01.json`);
    assert.equal(r1.status, 403, `Q24-1 期望 403，实际 ${r1.status}`);
  });

  // Q24-2（serve.mjs:638 /new/action 的 root 检查）：改前放行到 freeze（303），改后 403
  await t.test('Q24-2：/new/action 同前缀兄弟根被拒（:638）', async () => {
    const r2 = await fetch(`${base}/new/action`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ root: evil, packet: 'packet.md' }) });
    assert.equal(r2.status, 403, `Q24-2 期望 403，实际 ${r2.status}`);
  });

  // Q24-3（serve.mjs:646 packet 包含检查）：root 合法，议题包指向同前缀兄弟目录
  await t.test('Q24-3：/new/action 议题包在兄弟目录被拒（:646）', async () => {
    const r3 = await fetch(`${base}/new/action`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ root, packet: path.join(evil, 'pkt.md') }) });
    assert.equal(r3.status, 303, `Q24-3 期望 303 带原因回首页，实际 ${r3.status}`);
    assert.match(decodeURIComponent(r3.headers.get('location') ?? ''), /议题包必须在扫描根之内/, 'Q24-3 应当以包含检查失败拒收，而不是别的错');
  });

  // Q24-4（serve.mjs:665 /signoffs/action 的 root 检查）
  await t.test('Q24-4：/signoffs/action 同前缀兄弟根被拒（:665）', async () => {
    const r4 = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ root: evil, act: 'propose' }) });
    assert.equal(r4.status, 403, `Q24-4 期望 403，实际 ${r4.status}`);
  });

  // Q24-5（serve.mjs:698 /w/<name>/action 的 dir 检查）
  await t.test('Q24-5：/w/<name>/action 同前缀兄弟根被拒（:698）', async () => {
    const r5 = await fetch(`${base}/w/x/action`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ root: evil, act: '不认识的动作' }) });
    assert.equal(r5.status, 403, `Q24-5 期望 403，实际 ${r5.status}`);
  });

  // Q24-6（serve.mjs:750 pickDir 有根分支）：改前拿兄弟目录渲染（非 404），改后 404
  await t.test('Q24-6：pickDir 有根分支同前缀兄弟根被拒（:750）', async () => {
    const r6 = await fetch(`${base}/c/x?root=${encodeURIComponent(evil)}`);
    assert.equal(r6.status, 404, `Q24-6 期望 404，实际 ${r6.status}`);
  });

  // Q24-7（serve.mjs:753 pickDir 无根分支）：名字段带 ..\ 逃出扫描根，改前放行，改后 404
  await t.test('Q24-7：pickDir 无根分支 ..\\ 逃出扫描根被拒（:753）', async () => {
    const r7 = await fetch(`${base}/w/${encodeURIComponent('..\\' + path.basename(evil))}`);
    assert.equal(r7.status, 404, `Q24-7 期望 404，实际 ${r7.status}`);
  });

  // Q24-8（实施甲 P1-补 裁定 b 的建议）：把「serve 故意不做大小写归一」的口径固化成断言。
  // 正向检查下大小写不一致只会**误拒**，绝不放行越界内容。若哪天有人给两侧加了 toLowerCase
  // 而把归一方向写歪，这里会先炸——所以它锁的是「不放宽」这个决定本身，不是某个行为分支。
  await t.test('Q24-8：大小写不一致的路径只会误拒、不会 200 越界', async () => {
    const upper = evil.toUpperCase();
    const r8 = await fetch(`${base}/letters/file?root=${encodeURIComponent(upper)}&box=out&name=M01.json`);
    assert.notEqual(r8.status, 200, `Q24-8 大写形态的兄弟根不该被放行，实际 ${r8.status}`);
    assert.ok(!(await r8.text()).includes('Q24-LEAK'), 'Q24-8 越界内容被读出');
    const r8b = await fetch(`${base}/c/x?root=${encodeURIComponent(upper)}`);
    assert.notEqual(r8b.status, 200, `Q24-8 pickDir 大写形态不该被放行，实际 ${r8b.status}`);
  });
});

// ===== P1 安全面第二批（Q26）新增用例，2026-12-13 =====

// Q26：readBody 旧实现超 1MB 只 req.destroy()，Promise 不 resolve 也不 reject →
// 请求永久挂着、客户端拿不到任何响应码。修法：只 reject（内部标记 BODY_TOO_LARGE），
// 调用方先发 413、发完再 destroy——顺序不能反。
test('Q26：>1MB 表单 → 413，发完关连接；小表单回归不受影响', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q26-'));
  fs.mkdirSync(path.join(root, '03-共同'), { recursive: true });
  fs.writeFileSync(path.join(root, '03-共同', '规格.md'), '# 规格\n\n> 当前版本 **v1.9-proposed**。\n');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [root], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  // Q26-a：>1MB body 必须拿到 413。改前：服务端直接 destroy，fetch 抛网络错误（或挂到超时），永远等不来响应码。
  await t.test('Q26-a：>1MB body 收到 413（改前：连接挂死/网络错误，无响应码）', async () => {
    const big = new URLSearchParams({ root, act: 'propose', doc: '03-共同/规格.md', summary: 'x'.repeat(1_100_000) });
    const r = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', body: big, signal: AbortSignal.timeout(10_000) });
    assert.equal(r.status, 413, `Q26-a 期望 413，实际 ${r.status}`);
  });

  // Q26-b：413 发完之后服务端主动关连接（不留挂死 socket）。
  // 用裸 http 客户端同时盯「响应读完」和「socket 关闭」两件事及其先后顺序。
  await t.test('Q26-b：413 发完后连接被关闭（无泄漏）', async () => {
    const http = await import('node:http');
    const body = 'act=propose&pad=' + 'y'.repeat(1_100_000);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Q26-b 超时：10s 内没等到「读完 413 响应 + 连接关闭」（改前行为是请求挂死或连接被直接掐断）')), 10_000);
      let gotResponse = false;
      const req = http.request({
        host: '127.0.0.1', port, path: '/signoffs/action', method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) },
      }, (res) => {
        try { assert.equal(res.statusCode, 413, `Q26-b 期望 413，实际 ${res.statusCode}`); } catch (e) { clearTimeout(timer); reject(e); return; }
        res.resume();
        res.on('end', () => { gotResponse = true; });
      });
      req.on('socket', (s) => s.on('close', () => {
        if (!gotResponse) return;   // 没读完响应就断开 = 改前的 destroy 行为，由 error 分支报红
        clearTimeout(timer);
        try { assert.ok(req.socket.destroyed, 'Q26-b socket 应当已被销毁'); } catch (e) { reject(e); return; }
        resolve();
      }));
      req.on('error', (e) => { clearTimeout(timer); reject(new Error(`Q26-b 请求出错（改前：直接 destroy 导致 ${e.code}）：${e.message}`)); });
      req.end(body);
    });
  });

  // Q26-c：正常小 body 仍走原逻辑（回归，改前改后都必须绿）
  await t.test('Q26-c：小表单仍走原逻辑（回归）', async () => {
    const r = await fetch(`${base}/signoffs/action`, {
      method: 'POST', redirect: 'manual',
      body: new URLSearchParams({ root, act: 'propose', doc: '03-共同/规格.md', from: 'v1.9-proposed', to: 'v1.9', summary: '小表单回归', by: '实施甲' }),
    });
    assert.equal(r.status, 303, `Q26-c 期望 303，实际 ${r.status}`);
    assert.match(decodeURIComponent(r.headers.get('location') ?? ''), /ok=/, 'Q26-c 小表单发起应当成功');
  });

  // ===== P1-补3（2026-12-17）：Q26-d / Q26-e =====
  // Q26-a/b 都带 content-length 或用 fetch 整块发；这里补 chunked 形态——
  // 不带 content-length、分块 write() 累积超 1MB，readBody 的按累积长度判超限必须同样拦住。
  await t.test('Q26-d：不带 content-length、分块 write() 发 >1MB（chunked）→ 413', async () => {
    const http = await import('node:http');
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Q26-d 超时：10s 内没等到响应码')), 10_000);
      const req = http.request({
        host: '127.0.0.1', port, path: '/signoffs/action', method: 'POST',
        // 故意不给 content-length：node 走 Transfer-Encoding: chunked
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      }, (res) => {
        clearTimeout(timer);
        try { assert.equal(res.statusCode, 413, `Q26-d 期望 413，实际 ${res.statusCode}`); } catch (e) { reject(e); return; }
        res.resume();
        res.on('end', resolve);
      });
      req.on('error', (e) => { clearTimeout(timer); reject(new Error(`Q26-d 请求出错：${e.message}`)); });
      req.write('act=propose&pad=');
      const chunk = 'z'.repeat(64 * 1024);
      for (let i = 0; i < 18; i++) req.write(chunk);   // 18 × 64KB ≈ 1.125MB > 1MB
      req.end();
    });
  });

  // Q26-e：413 的正文要把拒收原因写清楚（文案照 serve.mjs:590），不能只给个裸状态码。
  await t.test('Q26-e：413 正文 =「表单太大（上限 1MB），拒收」', async () => {
    const r = await fetch(`${base}/signoffs/action`, {
      method: 'POST', redirect: 'manual',
      body: new URLSearchParams({ root, act: 'propose', doc: '03-共同/规格.md', summary: 'x'.repeat(1_100_000) }),
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(r.status, 413, `Q26-e 期望 413，实际 ${r.status}`);
    assert.equal(await r.text(), '表单太大（上限 1MB），拒收', 'Q26-e 413 正文应当写明拒收原因与上限');
  });
});

// ===== P1 安全面第二批（Q23）新增用例，2026-12-13 =====

// Q23：三个 POST 动作口（/new/action、/signoffs/action、/w/<name>/action）裸收——
// 绑 127.0.0.1 挡不住本机其他进程、也挡不住浏览器里恶意页面的跨站表单。
// 修法（最小方案）：统一同源校验（Origin/Referer 有则必须同源，都没有则放行——
// 有意取舍，兼容本机 curl/脚本）+ 签收/冻结两个动作加二次确认。
test('Q23：POST 动作同源校验（跨源 403 / 同源与无 Origin 放行）+ 签收/冻结二次确认', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-q23-'));
  fs.mkdirSync(path.join(root, '03-共同'), { recursive: true });
  fs.writeFileSync(path.join(root, '03-共同', '规格.md'), '# 规格\n\n> 当前版本 **v1.9-proposed**。\n');
  // 冻结用的合法议题包 + 本机映射（照抄「主界面发起议会」用例的格式）
  fs.writeFileSync(path.join(root, 'pkt.md'), `---
id: council-q23-${rand()}
mode: evaluate
privacy: 官方
question: Q23 冻结二次确认用
rounds: 2
threshold: "1/1"
created: 2026-12-13T10:00+08:00
seats:
  - seat: ds
    model_key: deepseek/deepseek-v4-pro
    provider_model: relay/deepseek-v4-pro
    route: relay
    standing: true
---
# Q23
正文。
`);
  fs.writeFileSync(path.join(root, 'roster.local.json'), JSON.stringify({ 'deepseek/deepseek-v4-pro': { relay: 'relay/deepseek-v4-pro' } }));
  // Q23-f 用的真实形态夹具：中文文件名文档 + 中文议题包（真实仓库里就有
  // app/examples/lesson-dogfood/NOTE-cc-旧文本.md 这类非 ASCII 名，登记簿 doc / by 实际也是中文）
  fs.writeFileSync(path.join(root, '03-共同', 'NOTE-cc-旧文本.md'), '# 规格\n\n> 当前版本 **v1.9-proposed**（等签收）。\n');
  fs.writeFileSync(path.join(root, '议题包-Q23-中文.md'), fs.readFileSync(path.join(root, 'pkt.md'), 'utf8')
    .replace(/^id: .*$/m, `id: council-q23cn-${rand()}`));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [root], port: 0 });
  t.after(() => new Promise((r) => server.close(r)));
  await onServerEvent(server, 'listening');
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const regFile = path.join(root, '.council', 'signoffs.json');
  const entries = () => (fs.existsSync(regFile) ? JSON.parse(fs.readFileSync(regFile, 'utf8')).entries : []);
  const proposeBody = (summary) => new URLSearchParams({ root, act: 'propose', doc: '03-共同/规格.md', from: 'v1.9-proposed', to: 'v1.9', summary, by: '实施甲' });

  // Q23-a：跨源 Origin → 403，且动作确实没执行（改前：303 且登记簿真会多出一条）
  await t.test('Q23-a：Origin http://evil.example POST /signoffs/action → 403 且无副作用', async () => {
    const n0 = entries().length;
    const r = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', headers: { origin: 'http://evil.example' }, body: proposeBody('跨源攻击') });
    assert.equal(r.status, 403, `Q23-a 期望 403，实际 ${r.status}（303 = 跨源动作被执行了）`);
    assert.equal(entries().length, n0, 'Q23-a 跨源 propose 留下了记录 = 动作被执行');
  });

  // Q23-a2：无 Origin 但跨源 Referer → 同样 403
  await t.test('Q23-a2：无 Origin 但 Referer 跨源 → 403 且无副作用', async () => {
    const n0 = entries().length;
    const r = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', headers: { referer: 'http://evil.example/page.html' }, body: proposeBody('跨源 referer') });
    assert.equal(r.status, 403, `Q23-a2 期望 403，实际 ${r.status}`);
    assert.equal(entries().length, n0, 'Q23-a2 跨源 propose 留下了记录 = 动作被执行');
  });

  // Q23-a3：/new/action 跨源 → 403（带 confirm=1，证明挡在确认门之前的是同源校验）
  await t.test('Q23-a3：Origin 跨源 POST /new/action → 403', async () => {
    const r = await fetch(`${base}/new/action`, { method: 'POST', redirect: 'manual', headers: { origin: 'http://evil.example' }, body: new URLSearchParams({ root, packet: 'pkt.md', roster: 'roster.local.json', by: '签收员', confirm: '1' }) });
    assert.equal(r.status, 403, `Q23-a3 期望 403，实际 ${r.status}`);
  });

  // Q23-a4：/w/<name>/action 跨源 → 403 且文案是「跨源拒绝」（改前也会 403，但那是
  // 「不在扫描根之内」碰巧挡住——用文案断言证明改后是同源校验在挡）
  await t.test('Q23-a4：Origin 跨源 POST /w/<name>/action → 403（文案为跨源拒绝）', async () => {
    const r = await fetch(`${base}/w/x/action`, { method: 'POST', redirect: 'manual', headers: { origin: 'http://evil.example' }, body: new URLSearchParams({ root, act: 'confirm-project' }) });
    assert.equal(r.status, 403, `Q23-a4 期望 403，实际 ${r.status}`);
    assert.match(await r.text(), /跨源/, 'Q23-a4 应当由同源校验拒，而不是别的检查碰巧挡住');
  });

  // Q23-b：同源 Origin（127.0.0.1 与 localhost 两种写法）→ 正常执行（回归）
  // 用相对计数，不依赖前面用例有没有留下副作用
  await t.test('Q23-b：同源 Origin（127.0.0.1 / localhost）正常执行（回归）', async () => {
    const n0 = entries().length;
    const r1 = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', headers: { origin: `http://127.0.0.1:${port}` }, body: proposeBody('同源发起一') });
    assert.equal(r1.status, 303, `Q23-b 同源 127.0.0.1 期望 303，实际 ${r1.status}`);
    assert.equal(entries().length, n0 + 1, 'Q23-b 同源 propose 应当成功入账');
    const r2 = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', headers: { origin: `http://localhost:${port}` }, body: proposeBody('同源发起二') });
    assert.equal(r2.status, 303, `Q23-b 同源 localhost 期望 303，实际 ${r2.status}`);
    assert.equal(entries().length, n0 + 2);
  });

  // Q23-c：无 Origin 无 Referer（本机 curl/脚本模拟）→ 放行并执行（回归；取舍在代码注释里写明）
  await t.test('Q23-c：无 Origin/Referer（curl 模拟）→ 放行（回归，有意取舍）', async () => {
    const target = entries().at(-1);
    const r = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ root, act: 'reject', id: target.id, by: '签收员', requires: '第一条；第二条' }) });
    assert.equal(r.status, 303, `Q23-c 期望 303，实际 ${r.status}`);
    assert.equal(entries().find((e) => e.id === target.id)?.status, 'rejected', 'Q23-c 无 Origin 的退回应当执行');
  });

  // Q23-d：签收缺 confirm → 不执行、回确认页（写明以谁的名义签收）；带 confirm=1 → 正常执行
  await t.test('Q23-d：签收缺 confirm → 回确认页不执行；带 confirm=1 → 正常签收', async () => {
    const pending = entries().find((e) => e.status === 'pending');
    assert.ok(pending, 'Q23-d 夹具里应当还有一条待签');
    const docFile = path.join(root, '03-共同', '规格.md');
    const before = fs.readFileSync(docFile, 'utf8');
    const r1 = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ root, act: 'accept', id: pending.id, by: '签收员', note: '认' }) });
    assert.equal(r1.status, 200, `Q23-d 缺 confirm 的签收应当回确认页（200），实际 ${r1.status}（303 = 直接执行了）`);
    assert.match(await r1.text(), /以「签收员」名义签收/, 'Q23-d 确认页要写明以谁的名义签收');
    assert.equal(entries().find((e) => e.id === pending.id)?.status, 'pending', 'Q23-d 缺 confirm 不许执行签收');
    assert.equal(fs.readFileSync(docFile, 'utf8'), before, 'Q23-d 缺 confirm 不许改文档');
    const r2 = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ root, act: 'accept', id: pending.id, by: '签收员', note: '认', confirm: '1' }) });
    assert.equal(r2.status, 303, `Q23-d 带 confirm 应当 303，实际 ${r2.status}`);
    assert.equal(entries().find((e) => e.id === pending.id)?.status, 'accepted', 'Q23-d 带 confirm 应当签收成功');
    assert.match(fs.readFileSync(docFile, 'utf8'), /v1\.9/, 'Q23-d 签收后版本号应当转正');
  });

  // Q23-e：冻结缺 confirm → 不执行、回确认页；带 confirm=1 → 冻结并进向导（回归）
  await t.test('Q23-e：冻结缺 confirm → 回确认页不执行；带 confirm=1 → 冻结进向导', async () => {
    const councilsBefore = fs.readdirSync(root).filter((n) => n.startsWith('council-'));
    const mk = () => new URLSearchParams({ root, packet: 'pkt.md', roster: 'roster.local.json', by: '签收员' });
    const r1 = await fetch(`${base}/new/action`, { method: 'POST', redirect: 'manual', body: mk() });
    assert.equal(r1.status, 200, `Q23-e 缺 confirm 的冻结应当回确认页（200），实际 ${r1.status}（303 = 直接冻结了）`);
    assert.match(await r1.text(), /确认执行/, 'Q23-e 确认页要有确认执行按钮');
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('council-')), councilsBefore, 'Q23-e 缺 confirm 不许建场次');
    const b2 = mk();
    b2.set('confirm', '1');
    const r2 = await fetch(`${base}/new/action`, { method: 'POST', redirect: 'manual', body: b2 });
    assert.equal(r2.status, 303, `Q23-e 带 confirm 应当 303 进向导，实际 ${r2.status}`);
    assert.match(r2.headers.get('location') ?? '', /^\/w\//, 'Q23-e 带 confirm 冻结后应当进向导');
  });

  // Q23-f：非 ASCII 形态补强（2026-12-13）。真实使用中表单字段就是中文——
  // 登记簿 doc 是「NOTE-cc-旧文本.md」这类中文文件名、by 是「签收员」这类中文名。
  // 前面几条全用 ASCII 值，会掩盖「同源校验/确认页回显把真实中文挡死或撑破 HTML」这类回归。
  // 重点验 confirmPage 里回显 hidden input 的 esc()：中文原样可读，`< > & "` 必须转义、
  // 不能撑破 value 属性（撑破了就等于确认页可注入表单字段）。
  await t.test('Q23-f：中文 by / 中文 doc → 确认页 esc 正确、同源仍通、跨源仍 403', async () => {
    const cnDoc = '03-共同/NOTE-cc-旧文本.md';
    const cnBy = '签收员<复核>&"引号"';
    const sameOrigin = { origin: `http://127.0.0.1:${port}` };
    const cnDocFile = path.join(root, '03-共同', 'NOTE-cc-旧文本.md');

    // ① 同源 + 中文 doc / 中文 by → 正常入账（白名单没把中文名挡死）
    const n0 = entries().length;
    const rp = await fetch(`${base}/signoffs/action`, {
      method: 'POST', redirect: 'manual', headers: sameOrigin,
      body: new URLSearchParams({ root, act: 'propose', doc: cnDoc, from: 'v1.9-proposed', to: 'v1.9', summary: '中文名文档发起', by: cnBy }),
    });
    assert.equal(rp.status, 303, `Q23-f 中文 doc 的同源发起期望 303，实际 ${rp.status}`);
    assert.equal(entries().length, n0 + 1, 'Q23-f 中文 doc 的同源 propose 应当入账');
    const e = entries().at(-1);
    assert.equal(e.doc, cnDoc, 'Q23-f 登记簿里的中文 doc 应当原样保留');
    assert.equal(e.proposed_by, cnBy, 'Q23-f 含中文与特殊字符的 by 应当原样入账');

    // ② 缺 confirm → 200 确认页；回显 hidden input 里中文原样、< > & " 全转义、不执行
    const before = fs.readFileSync(cnDocFile, 'utf8');
    const r1 = await fetch(`${base}/signoffs/action`, {
      method: 'POST', redirect: 'manual', headers: sameOrigin,
      body: new URLSearchParams({ root, act: 'accept', id: e.id, by: '签收员', note: cnBy }),
    });
    assert.equal(r1.status, 200, `Q23-f 缺 confirm 应当回确认页（200），实际 ${r1.status}`);
    const html = await r1.text();
    const escBy = '签收员&lt;复核&gt;&amp;&quot;引号&quot;';
    assert.ok(html.includes(`以「签收员」名义签收 ${e.id}`), 'Q23-f 确认页要显示合法签收人');
    const byField = /<input type="hidden" name="by" value="([^"]*)">/.exec(html);
    assert.ok(byField, 'Q23-f 确认页应当回显 by 的 hidden input');
    assert.equal(byField[1], '签收员');
    const noteField = /<input type="hidden" name="note" value="([^"]*)">/.exec(html);
    assert.ok(noteField, 'Q23-f 确认页须回显附注');
    assert.equal(noteField[1], escBy, 'Q23-f 附注保留中文，特殊字符全部转义');
    assert.ok(!html.includes(cnBy), 'Q23-f 页面任何位置都不能包含未转义的附注');
    assert.equal(entries().find((x) => x.id === e.id)?.status, 'pending', 'Q23-f 缺 confirm 不许执行签收');
    assert.equal(fs.readFileSync(cnDocFile, 'utf8'), before, 'Q23-f 缺 confirm 不许改中文名文档');

    // ③ 跨源 + 同样的中文字段（带 confirm=1）→ 仍 403、无副作用
    const r2 = await fetch(`${base}/signoffs/action`, {
      method: 'POST', redirect: 'manual', headers: { origin: 'http://evil.example' },
      body: new URLSearchParams({ root, act: 'accept', id: e.id, by: '签收员', note: cnBy, confirm: '1' }),
    });
    assert.equal(r2.status, 403, `Q23-f 中文 by/doc 的跨源动作仍须 403，实际 ${r2.status}`);
    assert.equal(entries().find((x) => x.id === e.id)?.status, 'pending', 'Q23-f 跨源不许执行签收');

    // ④ 同源 + confirm=1 → 中文名文档正常签收、版本号转正
    const r3 = await fetch(`${base}/signoffs/action`, {
      method: 'POST', redirect: 'manual', headers: sameOrigin,
      body: new URLSearchParams({ root, act: 'accept', id: e.id, by: '签收员', note: cnBy, confirm: '1' }),
    });
    assert.equal(r3.status, 303, `Q23-f 同源带 confirm 应当 303，实际 ${r3.status}`);
    assert.equal(entries().find((x) => x.id === e.id)?.status, 'accepted', 'Q23-f 同源带 confirm 应当签收成功');
    assert.match(fs.readFileSync(cnDocFile, 'utf8'), /当前版本 \*\*v1\.9\*\*/, 'Q23-f 中文名文档的版本号应当转正');

    // ⑤ 冻结确认页同样要正确回显中文议题包路径；跨源仍 403
    const councilsBefore = fs.readdirSync(root).filter((n) => n.startsWith('council-'));
    const cnFreeze = () => new URLSearchParams({ root, packet: '议题包-Q23-中文.md', roster: 'roster.local.json', by: '签收员' });
    const r4 = await fetch(`${base}/new/action`, { method: 'POST', redirect: 'manual', headers: sameOrigin, body: cnFreeze() });
    assert.equal(r4.status, 200, `Q23-f 中文议题包缺 confirm 应当回确认页，实际 ${r4.status}`);
    assert.match(await r4.text(), /<input type="hidden" name="packet" value="议题包-Q23-中文\.md">/, 'Q23-f 中文议题包路径应当原样回显');
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('council-')), councilsBefore, 'Q23-f 缺 confirm 不许建场次');
    const r5 = await fetch(`${base}/new/action`, { method: 'POST', redirect: 'manual', headers: { origin: 'http://evil.example' }, body: cnFreeze() });
    assert.equal(r5.status, 403, `Q23-f 中文议题包的跨源冻结仍须 403，实际 ${r5.status}`);
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('council-')), councilsBefore, 'Q23-f 跨源不许建场次');
  });

  // ===== P1-补3（2026-12-17）：Q23-g / Q23-h =====
  // 沙箱页面（data:/file: 来源）发跨站表单时 Origin 是字面量 "null"；Referer 解析不出
  // origin 时实现按 'null' 处理（serve.mjs 同源校验）——两种畸形来源都必须按跨源拒。
  await t.test('Q23-g：Origin: null POST /signoffs/action → 403 且登记簿条数不变', async () => {
    const n0 = entries().length;
    const r = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', headers: { origin: 'null' }, body: proposeBody('null 源攻击') });
    assert.equal(r.status, 403, `Q23-g 期望 403，实际 ${r.status}（303 = Origin: null 被当同源放行了）`);
    assert.equal(entries().length, n0, 'Q23-g Origin: null 的 propose 留下了记录 = 动作被执行');
  });

  await t.test('Q23-h：Referer 解析不出 origin（not-a-url）→ 403 且登记簿条数不变', async () => {
    const n0 = entries().length;
    const r = await fetch(`${base}/signoffs/action`, { method: 'POST', redirect: 'manual', headers: { referer: 'not-a-url' }, body: proposeBody('畸形 referer') });
    assert.equal(r.status, 403, `Q23-h 期望 403，实际 ${r.status}（解析不出 origin 就该按跨源拒，不能放行）`);
    assert.equal(entries().length, n0, 'Q23-h 畸形 Referer 的 propose 留下了记录 = 动作被执行');
  });
});

// Q21 块 5，用独立的临时扫描根和操作系统分配的端口。
async function localBoard(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-by-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const doc = '03-共同/规格.md';
  const file = path.join(root, doc);
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, '# 规格\n\n> 当前版本 **v1.9-proposed**。\n');
  const { startServer } = await import('./lib/serve.mjs');
  const server = startServer({ roots: [root], port: 0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  await onServerEvent(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const get = async route => (await fetch(url + route)).text();
  const send = (route, fields) => fetch(url + route, {
    method: 'POST', body: new URLSearchParams({ root, ...fields }), redirect: 'manual',
  });
  const proposal = { act: 'propose', doc, from: 'v1.9-proposed', to: 'v1.9', summary: '测试' };
  const registry = path.join(root, '.council', 'signoffs.json');
  return { root, file, get, send, proposal, registry };
}

function checkMenu(html, values) {
  const menu = /<select name="by"([^>]*)>([\s\S]*?)<\/select>/.exec(html);
  assert.ok(menu, '缺少署名下拉');
  assert.match(menu[1], /\brequired\b/);
  assert.doesNotMatch(menu[0], /\bselected\b/);
  assert.deepEqual([...menu[2].matchAll(/<option value="([^"]*)"/g)].map(m => m[1]), ['', ...values]);
}

test('Q21 看板冻结、发起与签收下拉不预选，区分作者和签收人', async t => {
  const { get, send, proposal } = await localBoard(t);
  const home = await get('/');
  checkMenu(home, ['签收员', '裁定员']);
  assert.match(home, /身份是自报字符串，防误操作、不防冒充/);
  await send('/signoffs/action', { ...proposal, by: '实施乙' });
  const html = await get('/signoffs');
  const forms = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map(m => m[0]);
  checkMenu(forms.find(f => f.includes('value="propose"')), ['签收员', '裁定员', '实施甲', '实施乙', 'implementer-a', '实现方']);
  for (const act of ['accept', 'reject']) checkMenu(forms.find(f => f.includes('value="' + act + '"')), ['签收员', '裁定员']);
  assert.doesNotMatch(html, /<input name="by"/);
});

test('Q21 冻结在确认前和执行前都核对签收人', async t => {
  const { root, send } = await localBoard(t);
  const packet = 'packet.md';
  fs.writeFileSync(path.join(root, packet), '无效议题包');
  for (const by of ['', '　', '实施乙', '张三']) {
    for (const confirm of ['', '1']) {
      const r = await send('/new/action', { packet, by, confirm });
      assert.equal(r.status, 303);
      assert.match(decodeURIComponent(r.headers.get('location')), /err=.*(签名人|不得代签)/);
    }
  }
  const r = await send('/new/action', { packet, by: ' 签收员 ' });
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /以「签收员」名义冻结/);
  assert.match(html, /name="by" value="签收员"/);
  assert.deepEqual(fs.readdirSync(root).sort(), ['03-共同', packet]);
});

test('Q21 未署名发起不得产生登记簿', async t => {
  const { send, proposal, registry } = await localBoard(t);
  const r = await send('/signoffs/action', proposal);
  assert.equal(r.status, 303);
  assert.match(decodeURIComponent(r.headers.get('location')), /err=.*署名/);
  assert(!fs.existsSync(registry));
});

test('Q21 无效签收人不能进确认页，强传确认也不写文档或登记簿', async t => {
  const { send, proposal, registry, file } = await localBoard(t);
  await send('/signoffs/action', { ...proposal, by: '实施甲' });
  const before = fs.readFileSync(registry);
  const doc = fs.readFileSync(file);
  const id = JSON.parse(before).entries[0].id;
  for (const author of [{}, { by: '　' }, { by: '实施甲' }, { by: '张三' }]) {
    for (const action of [{ act: 'accept' }, { act: 'accept', confirm: '1' }, { act: 'reject', requires: '改' }]) {
      const r = await send('/signoffs/action', { id, ...action, ...author });
      assert.equal(r.status, 303);
      assert.match(decodeURIComponent(r.headers.get('location')), /err=.*(签名人|不得代签)/);
      assert.deepEqual(fs.readFileSync(registry), before);
      assert.deepEqual(fs.readFileSync(file), doc);
    }
  }
  const r = await send('/signoffs/action', { id, by: ' 裁定员 ', act: 'accept', confirm: '0' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /以「裁定员」名义签收/);
  assert.deepEqual(fs.readFileSync(registry), before);
  assert.deepEqual(fs.readFileSync(file), doc);
});

test('Q21 冻结确认只认 1，不能用 0 跳过确认页', async t => {
  const { root, send } = await localBoard(t);
  fs.writeFileSync(path.join(root, 'packet.md'), '无效议题包');
  const response = await send('/new/action', { packet: 'packet.md', by: '签收员', confirm: '0' });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /以「签收员」名义冻结/);
});

function fieldFrom(html, name) {
  const matches = [...html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)]
    .filter(m => m[1] === name);
  assert(matches.length && matches.every(m => m[2] === matches[0][2]), name);
  return matches[0][2];
}

test('SG01 空簿、无法读取、条目不完整、里程碑和普通签收分别显示', async t => {
  const { get, send, file, registry, proposal } = await localBoard(t);
  const first = await get('/signoffs');
  assert(first.includes('暂无文档签收记录') && first.includes('value="propose"'));
  assert(!fs.existsSync(registry));
  await send('/signoffs/action', { ...proposal, by: '实施甲' });
  const original = JSON.parse(fs.readFileSync(registry,'utf8')).entries[0];
  const before = fs.readFileSync(file);
  const broken = ['{','{}',JSON.stringify({ entries: [null] }),
    JSON.stringify({ entries: [original, original] }),
    JSON.stringify({ entries: [{ ...original, sha256_at_propose: 3 }] }),
    JSON.stringify({ entries: [{ ...original, status: 'unknown' }] })];
  for (const text of broken) {
    fs.writeFileSync(registry,text);
    const page = await get('/signoffs?ok=' + encodeURIComponent('已签收 S01'));
    assert(page.includes('无法读取签收簿'));
    assert.doesNotMatch(page, /暂无文档签收记录|已签收 S01|<form\b/);
    assert.equal(fs.readFileSync(registry,'utf8'), text);
  }
  const mile = { kind: 'milestone-signoff', id: 'S02', project: 'test', milestone: 'M01', status:'pending' };
  fs.writeFileSync(registry, JSON.stringify({ entries: [mile,original] }));
  const page = await get('/signoffs');
  assert(page.includes('1 条里程碑记录') && page.includes('href="/project"'));
  assert.equal((page.match(/class="paper-box paper-entry"/g) ?? []).length,1);
  assert(!page.includes('value="S02"'));
  for (const id of ['S02', 'S00']) {
    const r = await send('/signoffs/action',{ id,act:'accept',by:'签收员' });
    assert.equal(r.status,303);
    assert.match(decodeURIComponent(r.headers.get('location')), /err=.*未找到待签文档/);
  }
  assert.deepEqual(fs.readFileSync(file),before);
});

test('SG02 签收二次确认显示登记内容，署名、版本和摘要可核对，保留原文', async t => {
  const { get, send, file, registry, proposal } = await localBoard(t);
  const summary = '更新说明 <标签> & 版本 "A"';
  await send('/signoffs/action', { ...proposal, summary, by:'实施甲' });
  const before = fs.readFileSync(registry);
  const doc = fs.readFileSync(file);
  const e = JSON.parse(before.toString()).entries[0];
  const page = await get('/signoffs');
  assert(page.includes('更新说明 &lt;标签&gt; &amp; 版本 &quot;A&quot;'));
  const proposalId = fieldFrom(page,'proposal');
  assert.match(proposalId,/^[a-f0-9]{64}$/);
  const r = await send('/signoffs/action', { act:'accept', by:'签收员', id:e.id,
    unexpected:'无关字段不应回传', proposal:proposalId, note:'样例附注' });
  assert.equal(r.status,200);
  const html = await r.text();
  for (const part of [e.doc, e.version_from, e.version_to, e.proposed_by, e.sha256_at_propose,
    '以「签收员」名义签收 '+e.id, '更新说明 &lt;标签&gt;', '样例附注', '会改写文档', '返回签收台']) assert(html.includes(part),part);
  assert(!html.includes('无关字段不应回传'));
  assert.equal(fieldFrom(html, 'proposal'),proposalId);
  assert.equal(fieldFrom(html, 'confirm'),'1');
  assert.equal(fieldFrom(html, 'by'),'签收员');
  assert.deepEqual(fs.readFileSync(registry),before);
  assert.deepEqual(fs.readFileSync(file),doc);
});

test('SG03 确认前或确认后登记簿内容变化，旧签收和退回不影响新记录', async t => {
  const { get, send, file, registry, proposal } = await localBoard(t);
  await send('/signoffs/action',{ ...proposal,by:'实施乙' });
  const reg = JSON.parse(fs.readFileSync(registry,'utf8')), initial = reg.entries[0];
  const original = fs.readFileSync(file);
  const stamp = fieldFrom(await get('/signoffs'),'proposal');
  const form = { by:'签收员',act:'accept',id:initial.id,proposal:stamp };
  assert.equal((await send('/signoffs/action',form)).status,200);
  for (const field of ['doc','summary','version_from','version_to','proposed_by','proposed_at','sha256_at_propose']) {
    const value = field==='sha256_at_propose' ? 'a'.repeat(64) : initial[field]+' 新内容';
    const changed = JSON.stringify({ entries: [{ ...initial, [field]: value }] });
    fs.writeFileSync(registry,changed);
    for (const patch of [{},{confirm:'1'},{act:'reject',requires:'仅回退样例'}]) {
      const response = await send('/signoffs/action',{...form,...patch});
      assert.equal(response.status,303);
      assert.match(decodeURIComponent(response.headers.get('location')),/err=.*登记已变化/,field);
      assert.equal(fs.readFileSync(registry,'utf8'),changed);
      assert.deepEqual(fs.readFileSync(file),original);
    }
  }
  fs.writeFileSync(registry,JSON.stringify(reg));
  const confirm = await send('/signoffs/action',{...form,confirm:'1'});
  assert.match(decodeURIComponent(confirm.headers.get('location')),/ok=.*已签收/);
  const page = await get('/signoffs');
  assert.match(page,/data-status="accepted"/);
  assert(page.includes('签收时的 SHA-256'));
  assert(!page.includes('value="reject"') && !page.includes('value="accept"'));
});

test('SG04 同版本补记与文件发生变动分别给出提示，拒绝后留原件', async t => {
  const { get, send, file, registry, proposal } = await localBoard(t);
  await send('/signoffs/action',{ ...proposal,to:proposal.from,by:'实施甲' });
  const before = fs.readFileSync(registry);
  const id = JSON.parse(before.toString()).entries[0].id;
  const stamp = fieldFrom(await get('/signoffs'),'proposal');
  const form = { by:'签收员',act:'accept',id,proposal:stamp };
  const html = await (await send('/signoffs/action',form)).text();
  assert(html.includes('版本号保持不变') && !html.includes('会改写文档中的版本号'));
  fs.appendFileSync(file,'增加一段文字');
  const saved = fs.readFileSync(file);
  const r = await send('/signoffs/action',{...form,confirm:'1'});
  assert.match(decodeURIComponent(r.headers.get('location')),/err=.*文档在发起签收之后被改过/);
  assert.deepEqual(fs.readFileSync(registry),before);
  assert.deepEqual(fs.readFileSync(file),saved);
  fs.renameSync(file,file+'.saved');
  const missing = await send('/signoffs/action',{...form,confirm:'1'});
  assert.match(decodeURIComponent(missing.headers.get('location')),/err=.*文档不见了/);
  assert.deepEqual(fs.readFileSync(registry),before);
  assert.deepEqual(fs.readFileSync(file+'.saved'),saved);
});

test('SG05 发起议会确认列出所选议题包，材料变化后要重新核对', async t => {
  const { root, send } = await localBoard(t);
  const packet = '带 空格 & 符号的议题包.md', file = path.join(root,packet);
  fs.writeFileSync(file,'初稿');
  const start = { packet,by:'签收员',roster:'示例映射.json' };
  const page = await (await send('/new/action',start)).text();
  assert(page.includes('以「签收员」名义冻结') && page.includes('空格 &amp; 符号') &&
    page.includes('示例映射.json') && page.includes('返回工作概览'));
  const digest = fieldFrom(page,'packet_digest');
  assert.match(digest,/^[a-f0-9]{64}$/);
  fs.writeFileSync(file,'不同的第二稿');
  const before = fs.readdirSync(root,{recursive:true});
  const response = await send('/new/action',{...start,packet_digest:digest,confirm:'1'});
  assert.match(decodeURIComponent(response.headers.get('location')), /err=.*议题包在确认前发生变化/);
  assert.deepEqual(fs.readdirSync(root,{recursive:true}),before);
  assert.equal(fs.readFileSync(file,'utf8'),'不同的第二稿');
});

test('SG06 历史地址中的成功提示须与当前登记相符', async t => {
  const { get, send, registry, proposal } = await localBoard(t);
  const r = await send('/signoffs/action', { ...proposal, by:'实施甲' });
  const first = r.headers.get('location');
  const { id } = JSON.parse(fs.readFileSync(registry,'utf8')).entries[0];
  assert((await get(first)).includes('已发起 '+id));
  const old = await get('/signoffs?ok='+encodeURIComponent('已签收 '+id+'：v1.9-proposed → v1.9'));
  assert(!old.includes('已签收 '+id));
  const returned = await send('/signoffs/action',{id,by:'签收员',act:'reject',requires:'缺少版本说明；请修订'});
  assert((await get(returned.headers.get('location'))).includes('已退回 '+id+'（必改 2 条）'));
  assert(!(await get(first)).includes('已发起 '+id));
});
