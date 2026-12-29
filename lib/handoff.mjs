// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 1B 命令白名单（四级判定）：白名单落成数据文件，代码只读它。
//   ① 可执行白名单（按平台；npx 一律拒——会联网取包）
//   ② 不走 shell（禁 && | > < 反引号 $() 等拼接）
//   ③ 路径锁卡内（所有像路径的参数解析后必须在 work/<卡号>/ 内）
//   ④ 禁 node -e / -p / --eval / --require / --import
// 注意：白名单只防明文拼接与误操作，**不是安全边界**——卡内 node 脚本一旦被批准执行，
// 拥有进程全部权限（读全盘、能联网）；所以「跑卡内脚本」单独要一次 A2 同级人工批准。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkedPath, relativeParts } from './task-paths.mjs';
import { assert } from './error.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIST_FILE = path.join(HERE, 'cmd-allowlist.json');

export function loadAllowlist(file = LIST_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const normExe = (s) => String(s ?? '').trim().toLowerCase().replace(/\.exe$/, '');
const METACHARS = /(?:&&|\|\||[|<>;`]|\$\(|\$\{|%[A-Za-z_]+%)/;

// Narrow, data-driven commands. File arguments are relative to the process
// working directory. Resolve links again before launch, not only at card entry.
export function checkCommand(argv, { cardDir, cwd, platform = process.platform, list = loadAllowlist(),
  checkExists = cwd !== undefined, shell = false } = {}) {
  const deny = (ok, message) => assert(ok, 'E_CMD_DENIED', message);
  deny(Array.isArray(argv) && argv.length > 0 && argv.every(a => typeof a === 'string' && a.trim()), '命令必须是非空字符串数组');
  deny(cardDir && shell === false, '必须给卡目录，禁止通过 shell 执行');
  const policy = Object.hasOwn(list.platforms, platform) && list.platforms[platform];
  deny(policy, '没有当前平台的命令清单');
  const exe = normExe(argv[0]);
  const allowed = [...policy.executables, ...policy.readonly].map(normExe);
  deny(allowed.includes(exe) && !list.denied.map(normExe).includes(exe) && argv[0].trim() === argv[0], '命令不在当前平台允许范围');
  const root = path.resolve(cardDir);
  const base = cwd === undefined || cwd === '.' ? root :
    checkedPath(root, cwd, { code: 'E_CMD_DENIED', kind: 'dir', missing: !checkExists });
  for (const a of argv) {
    deny(!METACHARS.test(a) && !/[\x00-\x1f&]/.test(a), '禁止拼接、重定向或控制符');
    deny(!(list.forbiddenArgPatterns ?? []).includes(a), '参数含子命令开关');
  }
  if (exe === 'node') {
    deny(argv.length >= 2 && !argv[1].startsWith('-') && /\.(?:[cm]?js)$/i.test(argv[1]), 'node 必须直接带卡内 js、mjs 或 cjs 脚本，不允许解释器开关');
    const segments = relativeParts(argv[1], 'E_CMD_DENIED');
    if (cwd !== undefined && cwd !== '.') {
      deny(segments[0].toLowerCase() !== path.basename(base).toLowerCase(), '脚本路径已按 ' + cwd + ' 解析，不要重复目录前缀');
    }
    for (const a of argv.slice(1)) deny(!list.nodeForbiddenFlags.includes(a.split('=')[0]), 'node 内联或加载参数一律拒');
  }
  for (const [index, arg] of argv.slice(1).entries()) {
    // Reject switches that can hide a filename or change a utility's mode.
    deny(!arg.startsWith('-') && !arg.includes('='), '这里只支持直接参数，不支持开关和赋值');
    relativeParts(arg, 'E_CMD_DENIED');
    if (checkExists) {
      const required = exe === 'node' && index === 0;
      checkedPath(base, arg, { code: 'E_CMD_DENIED', missing: !required });
    }
  }
  return { ok: true, platform, exe };
}

export function isScriptExec(argv) {
  const exe = normExe(argv[0]);
  return exe === 'node' || exe === 'node.exe';
}
