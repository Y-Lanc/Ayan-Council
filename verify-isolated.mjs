// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Isolate the example credentials, drop directory and profile from the developer's home.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--relay')) {
  console.error('用法为 node verify-isolated.mjs [--relay]');
  process.exit(2);
}
const target = args.length
  ? ['task-relay.test.mjs', 'gray-score.test.mjs']
  : fs.readdirSync(root).filter(name => name.endsWith('.test.mjs')).sort();
if (!target.length || !target.every(name => /^[a-z0-9-]+\.test\.mjs$/.test(name) &&
    fs.lstatSync(path.join(root, name)).isFile())) throw Error('没有找到可用的测试文件');
const base = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(base, 'council-check-'));
const created = fs.realpathSync(dir);
if (path.dirname(created) !== base || !path.basename(created).startsWith('council-check-')) {
  throw Error('测试目录位置异常');
}
try {
  const [home,tmp,pub] = ['user','tmp','public'].map(name => {
    const p = path.join(created,name);
    fs.mkdirSync(p);
    return p;
  });
  const env = { HOME:home, USERPROFILE:home, TMP:tmp, TEMP:tmp, TMPDIR:tmp, PUBLIC:pub,
    COUNCIL_TEST_TARGET:root, NODE_COMPILE_CACHE:path.join(tmp,'cache'), NO_COLOR:'1' };
  for (const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const system = env.SystemRoot;
  env.PATH = [path.dirname(process.execPath), ...(system ? [path.join(system,'System32'),system]
    : ['/usr/bin','/bin'])].join(path.delimiter);
  const test = spawnSync(process.execPath,
    ['--test','--test-reporter=spec','--test-concurrency=3',...target],
    { cwd:root, env, windowsHide:true, stdio:'inherit' });
  if (test.error) throw test.error;
  process.exitCode = test.status ?? 1;
} finally {
  if (fs.lstatSync(dir).isDirectory() && fs.realpathSync(dir) === created &&
      path.dirname(created) === base && path.basename(created).startsWith('council-check-')) {
    fs.rmSync(created, { recursive:true, force:true, maxRetries:5 });
  }
}
