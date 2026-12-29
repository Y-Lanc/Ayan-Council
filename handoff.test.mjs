// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 1B 命令白名单（四级判定）：反例 + 放行项。依据签收员 2026-12-01 裁定（D3 两点）与满血审查补洞。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkCommand, isScriptExec, loadAllowlist } from './lib/handoff.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'council-cmd-'));
const rmQuiet = (p) => { for (let i = 0; i < 6; i++) { try { fs.rmSync(p, { recursive: true, force: true }); return; } catch { Atomics.wait(new Int32Array(4), 0, 0, 80); } } };
const codeOf = (fn) => { try { fn(); return null; } catch (e) { return e.code ?? e.name; } };

test('D1（白名单数据）：按平台列，npx 在拒绝清单里，node 在可执行里', (t) => {
  const list = loadAllowlist();
  assert.ok(list.platforms.win32.executables.map((s) => s.toLowerCase()).some((s) => s.replace(/\.exe$/, '') === 'node'));
  assert.ok(list.denied.includes('npx'), 'npx 必须在拒绝清单');
  assert.ok(list.denied.includes('rm'));
  assert.ok(list.nodeForbiddenFlags.includes('-e'));
  assert.ok(list.forbiddenArgPatterns.includes('-exec'));
});

test('D2（反例）：npx / rm -rf / node -e / shell 拼接 / 路径跳出卡目录', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  fs.writeFileSync(path.join(dir, 'ok.js'), 'console.log(1)');
  assert.equal(codeOf(() => checkCommand(['npx', 'some-pkg'], { cardDir: dir, platform: 'win32' })), 'E_CMD_DENIED', 'npx 拒');
  assert.equal(codeOf(() => checkCommand(['rm', '-rf', 'x'], { cardDir: dir, platform: 'linux' })), 'E_CMD_DENIED', 'rm 拒');
  assert.equal(codeOf(() => checkCommand(['node', '-e', 'process.exit(0)'], { cardDir: dir, platform: 'win32' })), 'E_CMD_DENIED', 'node -e 拒');
  assert.equal(codeOf(() => checkCommand(['node', 'ok.js', '&&', 'dir'], { cardDir: dir, platform: 'win32' })), 'E_CMD_DENIED', 'shell 拼接拒');
  assert.equal(codeOf(() => checkCommand(['node', 'ok.js', '..\\..\\x'], { cardDir: dir, platform: 'win32' })), 'E_CMD_DENIED', '路径跳出拒');
  assert.equal(codeOf(() => checkCommand(['node', '..\\evil.js'], { cardDir: dir, platform: 'win32' })), 'E_CMD_DENIED', '脚本跳出拒');
});

test('D3（放行项）：卡内 node 脚本、只读系统命令、卡内相对路径', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  fs.writeFileSync(path.join(dir, 'ok.js'), 'console.log(1)');
  assert.deepEqual(checkCommand(['node', 'ok.js'], { cardDir: dir, platform: 'win32' }), { ok: true, platform: 'win32', exe: 'node' });
  assert.equal(checkCommand(['findstr', 'x', 'ok.js'], { cardDir: dir, platform: 'win32' }).ok, true);
  assert.equal(checkCommand(['where', 'node'], { cardDir: dir, platform: 'win32' }).ok, true);
  assert.equal(isScriptExec(['node', 'ok.js']), true);
  assert.equal(isScriptExec(['findstr']), false);
});

test('D4（入口校验）：命令必须是非空字符串数组，且必须给 cardDir', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  assert.equal(codeOf(() => checkCommand([], { cardDir: dir })), 'E_CMD_DENIED');
  assert.equal(codeOf(() => checkCommand('rm -rf x', { cardDir: dir })), 'E_CMD_DENIED', '字符串（要被 shell 解析的那种）拒');
  assert.equal(codeOf(() => checkCommand(['findstr'], {})), 'E_CMD_DENIED');
});

test('D5（满血审查补的洞）：find -exec 绕过 / --experimental-loader= 绕过 / cwd 不一致', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  fs.writeFileSync(path.join(dir, 'ok.js'), 'console.log(1)');
  fs.mkdirSync(path.join(dir, 'out'));
  fs.writeFileSync(path.join(dir, 'out', 'ok.js'), 'console.log(1)');
  assert.equal(codeOf(() => checkCommand(['find', '.', '-exec', 'sh', '-c', 'id', ';'], { cardDir: dir, platform: 'linux' })), 'E_CMD_DENIED', 'find 整个被拒');
  assert.equal(codeOf(() => checkCommand(['node', '--experimental-loader=/tmp/evil.mjs', 'ok.js'], { cardDir: dir, platform: 'win32' })), 'E_CMD_DENIED', 'loader 标志拒');
  assert.equal(codeOf(() => checkCommand(['node', '-i'], { cardDir: dir, platform: 'win32' })), 'E_CMD_DENIED', 'node -i 拒');
  assert.equal(codeOf(() => checkCommand(['findstr', 'x', '..\\..\\secret.txt'], { cardDir: dir, cwd: 'out', platform: 'win32' })), 'E_CMD_DENIED', '按 spawn cwd 判跳出');
  assert.equal(checkCommand(['node', 'ok.js'], { cardDir: dir, cwd: 'out', platform: 'win32' }).ok, true, 'cwd=out 时脚本按 out 解');
});

test('D6（签收员 P3）：node 脚本按 spawn 的 cwd 解；默认查存在、卡校验显式关', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  fs.mkdirSync(path.join(dir, 'out'));
  fs.writeFileSync(path.join(dir, 'out', 'check.mjs'), 'console.log(1)');
  assert.equal(checkCommand(['node', 'check.mjs'], { cardDir: dir, cwd: 'out', platform: 'win32' }).ok, true, 'out 下的脚本能过');
  assert.equal(codeOf(() => checkCommand(['node', 'out/check.mjs'], { cardDir: dir, cwd: 'out', platform: 'win32' })), 'E_CMD_DENIED', '按 out 解成 out/out/check.mjs，不存在 → 拒');
  assert.equal(codeOf(() => checkCommand(['node', 'check.mjs'], { cardDir: dir, cwd: 'missing', platform: 'win32' })), 'E_CMD_DENIED', 'cwd 目录不存在 → 脚本找不到');
  assert.equal(codeOf(() => checkCommand(['node', '--env-file=x.env', 'check.mjs'], { cardDir: dir, cwd: 'out', platform: 'win32' })), 'E_CMD_DENIED', '--env-file 拒');
  assert.equal(codeOf(() => checkCommand(['node', '--env-file-if-exists=x.env', 'check.mjs'], { cardDir: dir, cwd: 'out', platform: 'win32' })), 'E_CMD_DENIED', '--env-file-if-exists 拒');
});

test('D7（alpha.11 基准统一）：卡校验也按 out 解——不写 out/ 前缀、不判存在、跳出 root 仍拒', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  // 故意不建 out/：createWork 校验卡时它还不在
  assert.equal(codeOf(() => checkCommand(['node', 'check.mjs'], { cardDir: dir, cwd: 'out', checkExists: false, platform: 'win32' })), null, '卡校验不判存在');
  assert.equal(codeOf(() => checkCommand(['node', 'out/check.mjs'], { cardDir: dir, cwd: 'out', checkExists: false, platform: 'win32' })), 'E_CMD_DENIED', 'out/ 前缀在卡校验就拒（不等派活后）');
  assert.equal(codeOf(() => checkCommand(['node', '..\\..\\evil.js'], { cardDir: dir, cwd: 'out', checkExists: false, platform: 'win32' })), 'E_CMD_DENIED', '跳出 root 仍拒（从 out 上两级）');
  // 默认 = 给了 cwd 才查；这里给了 cwd，所以查存在
  assert.equal(codeOf(() => checkCommand(['node', 'check.mjs'], { cardDir: dir, cwd: 'out', platform: 'win32' })), 'E_CMD_DENIED', '查存在时找不到');
});

test('D8（GLM P0 复核）：node 带值加载选项一律拒；cwd 不许绝对路径或跳出卡目录', (t) => {
  const dir = tmp();
  t.after(() => rmQuiet(dir));
  fs.mkdirSync(path.join(dir, 'out'));
  fs.writeFileSync(path.join(dir, 'out', 'ok.mjs'), 'console.log(1)');
  for (const argv of [
    ['node', '-r', './x.mjs', 'ok.mjs'],
    ['node', '--require=./x.mjs', 'ok.mjs'],
    ['node', '--import', './x.mjs', 'ok.mjs'],
    ['node', '--loader', './x.mjs', 'ok.mjs'],
  ]) {
    assert.equal(codeOf(() => checkCommand(argv, { cardDir: dir, cwd: 'out', platform: 'win32' })), 'E_CMD_DENIED', `带值加载选项必须拒：${argv.join(' ')}`);
  }
  assert.equal(codeOf(() => checkCommand(['node', 'ok.mjs'], { cardDir: dir, cwd: path.join(dir, 'out'), platform: 'win32' })), 'E_CMD_DENIED', 'cwd 传绝对路径拒');
  assert.equal(codeOf(() => checkCommand(['node', 'ok.mjs'], { cardDir: dir, cwd: '../..', platform: 'win32' })), 'E_CMD_DENIED', 'cwd 跳出卡目录拒');
});
