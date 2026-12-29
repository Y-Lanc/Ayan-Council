// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 错误码目录回归：源码里出现的每个码都要有「下一步」，表里不能有死条目，ERRORS.md 不许漂。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HINTS } from './lib/hints.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, 'council.mjs');

const sources = () => {
  // 2.0 起源码带子目录（lib/project/）与根下其他入口（cmd-project.mjs）：递归扫，别再漏
  const out = [path.join(HERE, 'council.mjs'), path.join(HERE, 'cmd-project.mjs')];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (f.endsWith('.mjs') && path.basename(f) !== 'hints.mjs') out.push(f);
    }
  };
  walk(path.join(HERE, 'lib'));
  return out;
};

const codesInSource = () => {
  const set = new Set();
  for (const f of sources()) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/'(E_[A-Z0-9_]+)'/g)) set.add(m[1]);
  }
  return set;
};

test('错误码目录：源码里的每个码都有条目，表里没有死条目', () => {
  const src = codesInSource();
  const missing = [...src].filter((c) => !HINTS[c]);
  assert.deepEqual(missing, [], `这些码在源码里用了但没写「下一步」：${missing.join('、')}`);
  const dead = Object.keys(HINTS).filter((c) => !src.has(c));
  assert.deepEqual(dead, [], `这些条目没有对应源码：${dead.join('、')}`);
});

test('错误码目录：每条都得有「什么时候出现」和「下一步」，且下一步不是空话', () => {
  for (const [code, h] of Object.entries(HINTS)) {
    assert.ok(typeof h.when === 'string' && h.when.trim().length >= 4, `${code} 缺 when`);
    assert.ok(typeof h.next === 'string' && h.next.trim().length >= 8, `${code} 的 next 太短，等于没说`);
    assert.doesNotMatch(h.next, /^(请|自行)?(检查|确认)[。.]?$/, `${code} 的 next 是空话`);
  }
});

test('错误码目录：ERRORS.md 覆盖全部码且与表一致', () => {
  const md = fs.readFileSync(path.join(HERE, 'ERRORS.md'), 'utf8');
  for (const code of Object.keys(HINTS)) {
    assert.ok(md.includes(`| \`${code}\` |`), `ERRORS.md 缺 ${code}`);
  }
  const rows = (md.match(/^\| `E_[A-Z0-9_]+` \|/gm) ?? []).length;
  assert.equal(rows, Object.keys(HINTS).length, 'ERRORS.md 行数与表不一致（改表后跑 node gen-errors.mjs）');
});

test('错误码目录：CLI 拒收时真的会把下一步打进 stderr', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-err-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  let err = '';
  try {
    execFileSync(process.execPath, [TOOL, 'finalize', '--dir', path.join(tmp, 'nope')], { encoding: 'utf8' });
    assert.fail('应当拒收');
  } catch (e) {
    err = e.stderr ?? '';
  }
  assert.match(err, /拒收 \[E_NO_COUNCIL\]/);
  assert.match(err, /下一步：/);
});

test('错误码目录：消息自己写了「下一步」就不重复追加', (t) => {
  // E_ROSTER_MISSING 的消息里本来就带「下一步：」——用临时目录造一个缺映射的包
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-err2-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const pkt = path.join(tmp, 'packet.md');
  fs.writeFileSync(pkt, [
    '---', 'id: council-err-two', 'mode: evaluate', 'privacy: 官方', 'question: 错误提示不重复',
    'rounds: 2', 'threshold: "1/1"', 'created: 2026-11-24T10:00+08:00', 'seats:',
    '  - seat: aa', '    model_key: direct/aa', '    provider_model: direct/aa', '    route: direct', '    standing: true',
    '---', '正文', '',
  ].join('\n'));
  let err = '';
  try {
    execFileSync(process.execPath, [TOOL, 'freeze', pkt, '--by', '签收员'], { encoding: 'utf8', env: { ...process.env, COUNCIL_DROP_ROOT: path.join(tmp, 'drop') } });
    assert.fail('应当拒收');
  } catch (e) {
    err = e.stderr ?? '';
  }
  assert.match(err, /E_ROSTER_MISSING/);
  assert.equal((err.match(/下一步：/g) ?? []).length, 1, `「下一步」应当只出现一次，实际：\n${err}`);
});
