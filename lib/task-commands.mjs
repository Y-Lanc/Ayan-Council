// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assert } from './error.mjs';
import { checkCommand, isScriptExec } from './handoff.mjs';
import { checkedPath, digest } from './task-paths.mjs';

function interpreter(exe) {
  if (exe === 'node') return fs.realpathSync(process.execPath);
  const names = process.platform === 'win32'
    ? [path.join(process.env.SystemRoot, 'System32', exe + '.exe')]
    : ['/usr/bin/' + exe, '/bin/' + exe];
  const file = names.find(f => fs.existsSync(f));
  assert(file, 'E_CMD_DENIED', '系统中未找到白名单命令：' + exe);
  return fs.realpathSync(file);
}

// On Windows libuv inserts profile and logon variables even with a custom
// environment. Set explicit, non-user values so the preview matches the child.
function verificationEnv(cwd) {
  const env = { PATH: cwd, HOME: cwd, TEMP: cwd, TMP: cwd, TMPDIR: cwd };
  if (process.platform === 'win32') {
    const sys = process.env.SystemRoot;
    Object.assign(env, { USERPROFILE: cwd, HOMEDRIVE: path.parse(cwd).root.slice(0, 2), HOMEPATH: cwd.slice(2),
      LOGONSERVER: 'local', USERDOMAIN: 'local', USERNAME: 'review', SystemRoot: sys, WINDIR: sys,
      SYSTEMDRIVE: path.parse(sys).root.slice(0, 2) });
  }
  return env;
}

export function commandPlan(dir, card, index) {
  assert(Number.isSafeInteger(index) && index >= 0 && index < card.verify_commands.length, 'E_CMD_DENIED', '命令编号不存在');
  const argv = card.verify_commands[index];
  const cwd = checkedPath(dir, 'out', { kind: 'dir', code: 'E_CMD_DENIED' });
  const { exe } = checkCommand(argv, { cardDir: dir, cwd: 'out' });
  const program = interpreter(exe);
  const script = isScriptExec(argv) ? checkedPath(cwd, argv[1], { code: 'E_CMD_DENIED' }) : null;
  assert(!process.env.NODE_V8_COVERAGE, 'E_CMD_DENIED', '当前进程开启了外部覆盖率输出，请在干净终端重新验收');
  const env = verificationEnv(cwd);
  const spec = {
    id: card.id, revision: card.revision ?? 1, approved_at: card.approved_at,
    receipt: card.receipt.sha256, material_hashes: card.materials.map(m => [m.path, m.sha256, m.bytes]),
    index, argv, cwd, program, program_sha256: digest(fs.readFileSync(program)),
    script_sha256: script ? digest(fs.readFileSync(script)) : null, env, timeout: 30000, maxBuffer: 1024 * 1024,
  };
  return { ...spec, sha256: digest(JSON.stringify(spec)) };
}

export function runCommand(plan) {
  const { program, argv, cwd, timeout, maxBuffer, env } = plan;
  const r = spawnSync(program, argv.slice(1), {
    cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env,
    encoding: 'utf8', timeout, maxBuffer, killSignal: 'SIGKILL',
  });
  const output = (r.stdout ?? '') + (r.stderr ?? '') + (r.error?.message ?? '');
  return { argv, status: r.error ? null : r.status, signal: r.signal ?? null, out: output.slice(0, 2000),
    output_sha256: digest(output), truncated: output.length > 2000, plan_sha256: plan.sha256 };
}
