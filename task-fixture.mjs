// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { digest } from './lib/task-paths.mjs';

const base = fs.mkdtempSync(path.join(os.tmpdir(), '成果复核-'));
const pkg = fileURLToPath(new URL('.', import.meta.url));
const cli = path.join(pkg, 'council.mjs');
const env = ['COUNCIL_LINES', 'COUNCIL_PROVIDER_CONFIG', 'COUNCIL_DROP_ROOT', 'COUNCIL_RETALLY_TIMEOUT_MS', 'COUNCIL_PROJECT_ROOTS'];
const original = env.map(k => process.env[k]);
export const write = (file, o) => fs.writeFileSync(file, JSON.stringify(o, null, 2));
export const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const fail = (fn, code = 'E_STATE') => assert.throws(fn, { code });
process.env.COUNCIL_LINES = process.env.COUNCIL_PROVIDER_CONFIG = path.join(base, '合成线路.json');
write(process.env.COUNCIL_LINES, { _routePrefixes: { direct: ['vendor-a/'], relay: ['vendor-b/'] } });
delete process.env.COUNCIL_PROJECT_ROOTS;
delete process.env.COUNCIL_RETALLY_TIMEOUT_MS;
process.env.COUNCIL_DROP_ROOT = path.join(base, '合成收件');
fs.mkdirSync(process.env.COUNCIL_DROP_ROOT);
after(() => {
  env.forEach((k, i) => { if (original[i] === undefined) delete process.env[k]; else process.env[k] = original[i]; });
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

export const task = await import('./lib/taskflow.mjs');
export const commands = await import('./lib/project/commands.mjs');
const { finish } = await import('./lib/run.mjs');
const { bindProjectCard } = await import('./lib/task-source.mjs');

export const lead = '复核甲', second = '复核乙', actor = '样例起草员';
export const project = 'package-sample', id = 'B01';
export const sampleBytes = Buffer.from([255, 0, 128, 13, 10, 255, 3]);
export const text = '只读材料正文-不进入候选文件。\n第二行\n';

export function fixture({ linked = false, demo = false, checks = [], root, key = id, init = true } = {}) {
  root ??= fs.mkdtempSync(path.join(base, "中文 路径 ‘样例’ & #"));
  const scene = path.join(root, '原场次'), projectDir = path.join(root, project);
  if (linked && init) {
    fs.cpSync(path.join(pkg, 'examples/demo-council'), scene, { recursive: true });
    finish(scene, { chart: false });
    commands.createProject({ parent: root, id: project, title: '成果复核', goal: '核实清单', actor, privacy: '官方' });
    commands.linkDecision({ projectDir, id: 'D01', councilPath: scene, specVersion: 'v1.14', candidate: 'K01', actor });
    commands.addTask({ projectDir, under: 'D01', title: '核对样本', acceptance: 'node council.mjs project verify --root .', owner: '样例负责人', actor });
  }
  const material = { path: '说明.md', sha256: digest(text), bytes: Buffer.byteLength(text) };
  if (init) fs.writeFileSync(path.join(root, material.path), text);
  const template = {
    id: key, status: 'draft', created_by: actor, created_at: '2026-12-21T10:00:00+08:00',
    execution: { mode: demo ? 'demo' : 'manual' }, budget: { max_cny: 1, max_tokens: 6000 }, verify_commands: checks,
    seat: { name: 'writer', provider: 'local', provider_model: 'ollama/sample' },
    materials: [material], deliverable: { kind: 'conclusion+basis+unknowns+next' },
  };
  const card = linked ? bindProjectCard(root, template, { project, task: 'T01' }) :
    { ...template, council: '样例', question: '核对样本' };
  task.createWork(root, card);
  const dir = path.join(root, 'work', key), out = path.join(dir, 'out');
  const show = () => task.readWork(root, key);
  const move = (to, by = lead, extra = {}) => task.transition(root, key, to, { by, ...extra });
  const supply = () => {
    fs.mkdirSync(path.join(out, '数据'), { recursive: true });
    fs.writeFileSync(path.join(out, '数据/二进制 🐚.dat'), sampleBytes);
    fs.writeFileSync(path.join(out, '数据/空白.dat'), '');
    fs.writeFileSync(path.join(out, 'conclusion.md'), '# 成果\n样本已列明\r\n');
    write(path.join(out, 'result.json'), { conclusion: '样本已列明',
      basis: [{ path: material.path, sha256: material.sha256, lines: '1-2' }],
      unknowns: ['缺少下一批日期'], next: '核对日期' });
  };
  const send = () => { move('approved'); move('dispatched'); supply(); };
  const receive = () => task.collectResult(root, key);
  const verify = () => task.runVerify(root, key);
  const prepare = () => { send(); receive(); assert(verify().ok); };
  const preview = () => task.previewCandidate(root, key);
  const apply = p => move('applied', second, { expectedHead: p.head, candidateSha256: p.candidate.sha256 });
  const audit = () => task.auditWork(root, key);
  const run = (action, ...args) => spawnSync(process.execPath, [cli, 'task', action, '--root', root, '--id', key, ...args],
    { cwd: root, input: '', windowsHide: true, encoding: 'utf8', timeout: 20000 });
  return { root, scene, projectDir, dir, out, card, material, show, move, supply, send, receive, verify, prepare, preview,
    apply, audit, run, handoff: path.join(root, 'handoff'), report: () => fs.readFileSync(path.join(dir, 'report.md'), 'utf8') };
}
