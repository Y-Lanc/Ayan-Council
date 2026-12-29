#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 从 lib/hints.mjs 生成 ERRORS.md（单一来源，别手改 ERRORS.md）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HINTS } from './lib/hints.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const codes = Object.keys(HINTS).sort();

const md = [
  '# 错误码目录',
  '',
  '> 每个错误码后面都有一句「下一步做什么」。运行时直接打在 stderr 上：',
  '>',
  '> ```',
  '> 拒收 [E_ROSTER_MISSING] 没有本机映射文件：roster.local.json',
  '>   下一步：cp roster.example.json roster.local.json，把议题包里的 model_key 一条条填上本机可用的线。',
  '> ```',
  '>',
  '> 退出码：`E_USAGE` = 1，其余拒收 = 2，未预期异常 = 3。',
  '>',
  '> 这张表由 `lib/hints.mjs` 生成（`node gen-errors.mjs`），**不要手改本文件**；测试保证表与源码里的错误码不漂。',
  '',
  '| 错误码 | 什么时候出现 | 下一步 |',
  '|---|---|---|',
  ...codes.map((c) => `| \`${c}\` | ${HINTS[c].when} | ${HINTS[c].next} |`),
  '',
].join('\n');

fs.writeFileSync(path.join(HERE, 'ERRORS.md'), md, 'utf8');
console.log(`ERRORS.md 已生成：${codes.length} 个错误码`);
