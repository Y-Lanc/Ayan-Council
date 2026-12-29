// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 1B CLI 接线：council task new/list/show 的落盘；approve/dispatch/apply 无终端一律拒（含 --by 被无视）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { transition } from './lib/taskflow.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COUNCIL = path.join(HERE, 'council.mjs');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-taskcli-'));
  t.after(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* win lock */ } });
  const mat = path.join(root, 'a.md');
  fs.writeFileSync(mat, '# A\nfirst line\n', 'utf8');
  const card = {
    id: 'T01', council: 'demo-council', status: 'draft', created_at: '2026-12-26T00:00:00Z',
    question: 'what does the material say?',
    materials: [{ path: 'a.md', sha256: sha(mat), bytes: fs.statSync(mat).size }],
    deliverable: { kind: 'conclusion+basis+unknowns+next' },
    budget: { max_tokens: 200000, max_cny: 2 },
    seat: { name: 'ds', provider: 'official', provider_model: 'deepseek/deepseek-flash' },
    verify_commands: [],
    created_by: 'implementer-a',
  };
  const cardFile = path.join(root, 'card.json');
  fs.writeFileSync(cardFile, JSON.stringify(card, null, 2), 'utf8');
  return { root, cardFile };
}

// stdio: pipe => stdin is not a TTY, exactly what headless/dumb callers look like
const run = (root, args) => spawnSync(process.execPath, [COUNCIL, 'task', ...args, '--root', root], { encoding: 'utf8', stdio: 'pipe' });

test('H11（task new）：建 work/<id>/ 沙箱，材料进只读区，journal 首行 created；重号拒', (t) => {
  const { root, cardFile } = fixture(t);
  const r = run(root, ['new', '--card', cardFile]);
  assert.equal(r.status, 0, r.stderr);
  const w = path.join(root, 'work', 'T01');
  assert.ok(fs.existsSync(path.join(w, 'card.json')));
  assert.ok(fs.existsSync(path.join(w, 'out')));
  assert.ok(fs.existsSync(path.join(w, 'readonly-materials', 'a.md')));
  const j = fs.readFileSync(path.join(w, 'journal.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(j[0].kind, 'created');
  assert.equal(JSON.parse(fs.readFileSync(path.join(w, 'card.json'), 'utf8')).status, 'draft');
  const again = run(root, ['new', '--card', cardFile]);
  assert.equal(again.status, 2, 'duplicate id must be refused');
});

test('H12（无终端）：approve/dispatch/apply 一律拒；--by 被无视；状态留在 draft', (t) => {
  const { root, cardFile } = fixture(t);
  assert.equal(run(root, ['new', '--card', cardFile]).status, 0);
  for (const sub of ['approve', 'dispatch', 'apply']) {
    const plain = run(root, [sub, '--id', 'T01']);
    assert.equal(plain.status, 2, `${sub} must refuse without a terminal`);
    const withBy = run(root, [sub, '--id', 'T01', '--by', 'baba']);
    assert.equal(withBy.status, 2, `${sub} must still refuse when --by is passed`);
  }
  const card = JSON.parse(fs.readFileSync(path.join(root, 'work', 'T01', 'card.json'), 'utf8'));
  assert.equal(card.status, 'draft');
  assert.deepEqual(card.approvals, []);
});

test('H13（task list/show）：输出卡号与状态，show 带 journal 摘要', (t) => {
  const { root, cardFile } = fixture(t);
  assert.equal(run(root, ['new', '--card', cardFile]).status, 0);
  const list = run(root, ['list']);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /T01\s+draft/);
  const show = run(root, ['show', '--id', 'T01']);
  assert.equal(show.status, 0, show.stderr);
  assert.match(show.stdout, /T01\s+draft/);
  assert.match(show.stdout, /created/);
});

test('H14（task new 的材料基准）：材料被改过 → 拒建，连 work 目录都不出现', (t) => {
  const { root, cardFile } = fixture(t);
  fs.appendFileSync(path.join(root, 'a.md'), 'tampered\n');
  const r = run(root, ['new', '--card', cardFile]);
  assert.equal(r.status, 2);
  assert.ok(!fs.existsSync(path.join(root, 'work', 'T01')));
});

test('H31（无终端 unlock，签收员 12-02 §四.2）：task unlock 没有 TTY → exit 2 + E_NEED_APPROVAL；--by 被无视；卡不动', (t) => {
  const { root, cardFile } = fixture(t);
  assert.equal(run(root, ['new', '--card', cardFile]).status, 0);
  // CLI 的 approve 没有终端过不去；锁死态先用库函数推到位，再拿 CLI 去解
  transition(root, 'T01', 'approved', { by: '复核甲' });
  transition(root, 'T01', 'failed', { by: '复核甲', note: '一' });
  transition(root, 'T01', 'draft', { by: '复核甲' });
  transition(root, 'T01', 'approved', { by: '复核甲' });
  assert.equal(transition(root, 'T01', 'failed', { by: '复核甲', note: '二' }), 'failed-locked');
  const cf = path.join(root, 'work', 'T01', 'card.json');
  const before = fs.readFileSync(cf, 'utf8');
  for (const args of [['unlock', '--id', 'T01'], ['unlock', '--id', 'T01', '--by', '复核乙']]) {
    const r = run(root, args);
    assert.equal(r.status, 2, `${args.join(' ')}：没有终端必须拒`);
    assert.match(r.stderr, /E_NEED_APPROVAL/);
  }
  assert.equal(fs.readFileSync(cf, 'utf8'), before, '卡一个字节不动');
  assert.equal(JSON.parse(before).status, 'failed-locked', '还在锁死态');
});
