// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const app = fileURLToPath(new URL('.', import.meta.url));
const cli = path.join(app, 'council.mjs');
const sample = name => path.join(app,'examples','first',name);
const text = file => fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const read = file => JSON.parse(text(file));

function trial(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'第一次使用 & 演练 #'));
  t.after(() => fs.rmSync(root,{ recursive:true, force:true, maxRetries:4 }));
  const env = {
    ...process.env, USERPROFILE:root, HOME:root, PUBLIC:root, TEMP:root, TMP:root,
    COUNCIL_LINES:path.join(app,'providers.example.json'),
    COUNCIL_PROVIDER_CONFIG:path.join(root,'unused-provider.json'),
    COUNCIL_DROP_ROOT:path.join(root,'临时演练席'), NO_COLOR:'1',
  };
  const run = (args, code = 0) => {
    const result = spawnSync(process.execPath,[cli,...args],{ cwd:app,env,windowsHide:true,encoding:'utf8',timeout:30000 });
    const output = result.stdout + result.stderr;
    assert.equal(result.status,code,output.slice(0,480));
    return output;
  };
  return { root, env, run };
}

test('FQ1 随包本机议题、说明中的原文和映射可以配套使用', t => {
  const { root, env, run } = trial(t);
  const quick = text(path.join(app,'QUICKSTART.md'));
  const guide = text(path.join(app,'README.md'));
  const packet = path.join(root, '手册议题.md');
  fs.copyFileSync(sample('packet.md'), packet);
  assert(guide.includes(text(packet).trim()));
  assert(!guide.includes('npx multi-model-council'));
  assert(quick.includes('COUNCIL_LINES') && quick.includes('等待核卡'));
  const help = run(['--help']);
  assert(help.includes('/guide') && help.includes('--show-candidates'));
  assert(!help.includes('本机只读看板'));
  // All names below belong to disposable fixtures, never a live request.
  run(['freeze',packet,'--roster',sample('seat-map.json'),'--by','签收员']);
  const dir = path.join(root,'council-spring-guide-2026-12-27');
  const roster = read(path.join(dir,'roster.json'));
  assert.deepEqual(Object.keys(roster.seats), ['aa','bb']);
  assert(Object.values(roster.seats).every(s => s.route === 'local' && s.standing));
  assert.deepEqual(roster.missing,[]);
  assert.equal(text(path.join(dir,'packet.md')),text(packet));
  assert.match(run(['status','--dir',dir]),/下一步：第 1 轮盲答/);
  assert(!fs.existsSync(env.COUNCIL_PROVIDER_CONFIG));
});

test('FQ2 历史示例停在审核前，中文路径可创建、预览和追踪练习卡，重号不覆盖', t => {
  const { root, env, run } = trial(t);
  assert.match(run(['status','--dir','examples/demo-council']),/下一步：审核席交卷/);
  const create = ['task','new','--root',root,'--card','examples/first/demo.json'];
  const made = run(create);
  assert(made.includes('已建工位 D01') && made.includes('离线演练'));
  const file = path.join(root,'work','D01','card.json');
  const current = fs.readFileSync(file);
  const draft = read(file);
  assert.equal(draft.execution.mode,'demo');
  assert.equal(draft.status,'draft');
  assert.deepEqual(draft.approvals,[]);
  const args = ['--root',root,'--id','D01'];
  assert.match(run(['task','preview',...args]),/离线演练/);
  assert.match(run(['task','trace',...args]),/等待核卡/);
  const dup = spawnSync(process.execPath,[cli,...create],{ cwd:app,env,windowsHide:true,encoding:'utf8',timeout:30000 });
  assert(dup.status > 0 && dup.stderr.includes('已存在'));
  assert.deepEqual(fs.readFileSync(file),current);
  assert(!fs.existsSync(path.join(root,'work','.budget-daily.json')));
  assert(!fs.existsSync(path.join(root,'handoff')));
});

test('FQ3 从程序目录按说明启动服务，入口和草稿可以直接查看', { timeout:45000 }, async t => {
  const { root, env, run } = trial(t);
  run(['task','new','--root',root,'--card','examples/first/demo.json']);
  const command = ['serve','--root','.\\examples','--task-root',root,'--port','0'];
  if (process.platform !== 'win32') command[2] = './examples';
  const proc = spawn(process.execPath,[cli,...command],{ cwd:app,env,windowsHide:true,stdio:['ignore','pipe','pipe'] });
  const closed = once(proc,'close');
  let output = '';
  for (const stream of [proc.stdout,proc.stderr]) stream.setEncoding('utf8').on('data',data=>{ output += data; });
  try {
    const started = Date.now();
    let url;
    while (!url && proc.exitCode === null && Date.now()-started < 18000) {
      await delay(40);
      url = /看板已起：(http:\/\/127\.0\.0\.1:[1-9]\d*\/)/.exec(output)?.[1];
    }
    assert(url,output.slice(0,300));
    for (const [route, word] of [['','demo-council'],['guide','跟着练习'],['tasks','D01'],['tasks/D01','等待核卡']]) {
      const response = await fetch(url+route,{ redirect:'error',signal:AbortSignal.timeout(5000) });
      assert.equal(response.status,200,route);
      assert((await response.text()).includes(word),route+' '+word);
    }
    assert.equal(read(path.join(root,'work','D01','card.json')).status,'draft');
  } finally {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill();
    await closed;
  }
});
