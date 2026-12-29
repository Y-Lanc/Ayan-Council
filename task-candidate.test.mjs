// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { digest } from './lib/task-paths.mjs';
import { zipFiles } from './lib/task-zip.mjs';
import { fixture, task, commands, fail, id, lead, second, actor, sampleBytes, text } from './task-fixture.mjs';

const { buildCandidate } = await import('./lib/task-candidate.mjs');
const denied = fn => fail(fn, 'E_RESULT_SHAPE');
const never = x => {
  assert(!fs.existsSync(x.handoff));
  assert(!fs.existsSync(path.join(x.root, 'reports')));
};
const stamp = file => [digest(fs.readFileSync(file)), fs.statSync(file, { bigint: true }).mtimeNs];
const ok = r => { assert.equal(r.status, 0, r.stderr || String(r.error)); return r.stdout; };

// Read the central directory back independently of the writer and compare
// its offsets, filenames, checksums and content with the local headers.
function contents(buf) {
  const at = buf.length - 22;
  const u16 = i => buf.readUInt16LE(i), u32 = i => buf.readUInt32LE(i);
  assert.equal(u32(at), 0x06054b50);
  const count = u16(at + 10), start = u32(at + 16);
  assert.equal(u16(at + 8), count);
  assert.equal(start + u32(at + 12), at);
  const out = new Map();
  let c = start, l = 0;
  for (let i = 0; i < count; i++) {
    assert.equal(u32(c), 0x02014b50);
    assert.equal(u32(c + 42), l);
    assert.equal(u32(l), 0x04034b50);
    assert.equal(u16(l + 6), 0x800);
    assert.equal(u16(l + 8), 0);
    assert.equal(u32(l + 18), u32(l + 22));
    assert.deepEqual(buf.subarray(c + 6, c + 32), buf.subarray(l + 4, l + 30));
    const n = u16(c + 28), name = buf.toString('utf8', c + 46, c + 46 + n);
    assert.equal(buf.toString('utf8', l + 30, l + 30 + n), name);
    assert(!out.has(name));
    const end = l + 30 + n + u32(l + 22);
    const bytes = buf.subarray(l + 30 + n, end);
    if (zlib.crc32) assert.equal(u32(l + 14), zlib.crc32(bytes));
    out.set(name, bytes);
    l = end;
    c += 46 + n;
  }
  assert.equal(c, at);
  assert.equal(l, start);
  return out;
}

test('B01 候选只含原回件和清单，中文、空文件、二进制及校验记录均可复读', () => {
  const x = fixture();
  fail(x.preview);
  x.send(); x.receive();
  fail(x.preview);
  assert(!fs.readdirSync(x.dir).some(n => n.endsWith('.zip')));
  assert(x.verify().ok);
  const p = x.preview(), buf = fs.readFileSync(p.file);
  assert.equal(p.candidate.scope, 'standalone');
  assert.equal(p.handoff, null);
  assert.equal(p.status, 'verified');
  assert.equal(p.approved_by, lead);
  assert.deepEqual(p.value.unknowns, ['缺少下一批日期']);
  assert.equal(p.conclusion, '# 成果\n样本已列明\r\n');
  assert.equal(p.value.basis[0].lines, '1-2');
  assert.equal(digest(buf), p.candidate.sha256);
  assert.equal(buf.length, p.candidate.bytes);
  assert(!buf.includes(Buffer.from(text)));
  assert(!buf.includes(Buffer.from(x.root)));
  const files = contents(buf);
  assert.deepEqual([...files.keys()], ['manifest.json', 'files/conclusion.md', 'files/result.json', 'files/数据/二进制 🐚.dat', 'files/数据/空白.dat']);
  assert.deepEqual(files.get('files/数据/二进制 🐚.dat'), sampleBytes);
  assert.equal(files.get('files/数据/空白.dat').length, 0);
  const meta = files.get('manifest.json');
  assert.equal(digest(meta), p.candidate.manifest_sha256);
  assert.deepEqual(JSON.parse(meta.toString()), p.manifest);
  assert.deepEqual(p.manifest.materials, [x.material]);
  const { card, journal } = x.show();
  assert.deepEqual(p.manifest.files, card.receipt.files);
  for (const f of p.manifest.files) assert.equal(digest(files.get('files/' + f.path)), f.sha256);
  assert.deepEqual(buf, buildCandidate(x.dir, card).bytes);
  assert.equal(journal.at(-1).candidate_sha256, digest(buf));
  assert.equal(card.attempts.at(-1).candidate.sha256, digest(buf));
  assert(x.audit().ok);
  never(x);
});

test('B02 成果复核绑定实际候选和本次日志，拒绝旧摘要、自批、换件和替签', () => {
  const x = fixture();
  x.prepare();
  const p = x.preview(), before = x.show(), mark = stamp(p.file);
  fail(() => x.move('applied', second, { candidateSha256: 'f'.repeat(64) }), 'E_NEED_APPLY_APPROVAL');
  fail(() => x.move('applied', second, { expectedHead: 'old' }));
  for (const signer of [lead, '验收人', 'writer', actor]) fail(() => x.move('applied', signer), 'E_NEED_APPLY_APPROVAL');
  assert.deepEqual(x.show(), before);
  assert.deepEqual(stamp(p.file), mark);
  assert.equal(x.apply(p), 'applied');
  const now = x.show();
  assert.equal(now.card.review.by, second);
  assert.equal(now.card.review.attempt_id, now.card.current_attempt_id);
  for (const r of [now.card.review, now.journal.at(-1), now.card.approvals.at(-1)]) {
    assert.equal(r.candidate_sha256, mark[0]);
  }
  assert.deepEqual(x.preview().review, now.card.review);
  assert.deepEqual(stamp(p.file), mark);
  fail(() => x.apply(p));
  assert.deepEqual(x.show(), now);
  assert.match(x.report(), /仅供本地核对/);
  assert.doesNotMatch(x.report(), /等待 验收人|task delivery/);
  assert(x.report().includes(mark[0]));
  assert(x.audit().ok);
  never(x);
});

test('B03 候选改动、丢失、换成链接和额外交件均不能通过，复核不自动重建', () => {
  const x = fixture();
  x.prepare();
  const p = x.preview(), before = x.show(), bytes = fs.readFileSync(p.file);
  const reject = () => {
    denied(x.preview);
    denied(() => x.apply(p));
    assert(!x.audit().ok);
    assert.deepEqual(x.show(), before);
    never(x);
  };
  const changed = Buffer.from(bytes);
  changed[changed.length - 3] ^= 1;
  fs.writeFileSync(p.file, changed);
  reject();
  assert.deepEqual(fs.readFileSync(p.file), changed);
  fs.unlinkSync(p.file);
  reject();
  assert(!fs.existsSync(p.file));
  const copy = path.join(x.root, '另存.zip');
  fs.writeFileSync(copy, bytes);
  fs.linkSync(copy, p.file);
  reject();
  fs.unlinkSync(p.file);
  fs.writeFileSync(p.file, bytes);
  fs.writeFileSync(path.join(x.out, '后来.md'), '新文件');
  reject();
  assert.deepEqual(fs.readFileSync(copy), bytes);
});

test('B04 项目候选只展示拟交付位置，项目任务失效时不可复核，原档案保持原状', () => {
  const x = fixture({ linked: true });
  const log = path.join(x.projectDir, 'project-log.md');
  const before = stamp(log);
  x.prepare();
  const p = x.preview();
  assert.equal(p.candidate.scope, 'project');
  assert.equal(p.handoff, 'handoff/work/' + id + '/delivery.zip');
  assert.equal(p.manifest.source.task, 'T01');
  assert.equal(p.manifest.source.decision, 'D01');
  assert.equal(p.manifest.acceptance, 'node council.mjs project verify --root .');
  assert.deepEqual(stamp(log), before);
  never(x);
  commands.setTaskStatus({ projectDir: x.projectDir, id: 'T01', to: 'dropped', actor });
  const closed = stamp(log);
  fail(x.preview, 'E_CARD_INVALID');
  fail(() => x.apply(p), 'E_CARD_INVALID');
  assert.equal(x.show().card.status, 'verified');
  assert.deepEqual(stamp(log), closed);
  never(x);
});

test('B05 查看候选不修改记录，终端以外不能批准或代签', () => {
  const x = fixture();
  x.prepare();
  const before = x.show(), p = x.preview();
  const print = ok(x.run('candidate'));
  assert.match(print, /缺少下一批日期/);
  assert.match(print, /不可作为项目成果入档/);
  assert(print.includes(p.candidate.sha256));
  assert.deepEqual(JSON.parse(ok(x.run('candidate', '--json'))), p);
  assert(ok(x.run('show')).includes(p.candidate.sha256));
  for (const args of [[], ['--by', second]]) {
    const r = x.run('apply', ...args);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /E_NEED_APPROVAL/);
  }
  assert.deepEqual(x.show(), before);
  never(x);
});

test('B06 候选写入中断只补同一前缀，已改内容或收件不同时不覆盖', () => {
  const x = fixture();
  x.send(); x.receive();
  const before = x.show(), attempt = before.card.current_attempt_id;
  const file = path.join(x.dir, 'candidate-' + attempt + '.zip');
  const orig = fs.writeFileSync;
  let expected;
  try {
    fs.writeFileSync = (f, body, ...rest) => {
      if (!expected && typeof f === 'number' && Buffer.isBuffer(body) && body.length > 100 && body.readUInt32LE(0) === 0x04034b50) {
        expected = body;
        orig(f, body.subarray(0, 87), ...rest);
        throw Error('模拟中断');
      }
      return orig(f, body, ...rest);
    };
    fail(x.verify);
  } finally { fs.writeFileSync = orig; }
  assert(expected);
  assert.equal(x.show().card.status, 'collected');
  const partial = fs.readFileSync(file);
  assert.deepEqual(partial, expected.subarray(0, 87));
  const info = task.recoveryInfo(x.root, id);
  assert.equal(info.to, 'verified');
  assert.equal(info.candidate_sha256, digest(expected));
  fail(x.preview);
  assert(!x.audit().ok);
  const recover = () => task.recoverWork(x.root, id, { by: lead, expected: info.sha256 });
  fs.appendFileSync(file, '变');
  const changed = stamp(file);
  denied(recover);
  assert.deepEqual(stamp(file), changed);
  fs.writeFileSync(file, partial);
  const extra = path.join(x.out, '新增项.txt');
  fs.writeFileSync(extra, '收件后变动');
  denied(recover);
  assert.deepEqual(fs.readFileSync(file), partial);
  fs.unlinkSync(extra);
  assert(recover().completed);
  assert.equal(x.show().card.status, 'verified');
  assert.deepEqual(fs.readFileSync(file), expected);
  assert.equal(x.show().journal.filter(j => j.to === 'verified').length, 1);
  assert.equal(x.preview().candidate.sha256, digest(expected));
  assert(x.audit().ok);
  never(x);
});

test('B07 未验证时预放同名文件不能被接收，候选位置冲突不产生待恢复事务', () => {
  const x = fixture();
  x.send(); x.receive();
  const file = path.join(x.dir, 'candidate-' + x.show().card.current_attempt_id + '.zip');
  fs.writeFileSync(file, '其他文件');
  denied(x.verify);
  assert.equal(fs.readFileSync(file, 'utf8'), '其他文件');
  assert.equal(x.show().card.status, 'collected');
  assert.equal(task.recoveryInfo(x.root, id), null);
  assert.equal(x.show().card.candidate, undefined);
  assert(task.verifyJournal(x.root, id).ok);
  never(x);
});

test('B08 失败后的新尝试重新核包且保留原包，旧件变动不能藏在新复核后', () => {
  const x = fixture();
  x.prepare();
  const first = x.preview(), mark = stamp(first.file);
  x.move('failed', lead, { note: '样本待补' });
  x.move('draft');
  assert(!x.show().card.candidate);
  fail(x.preview);
  x.prepare();
  const p = x.preview();
  assert.notEqual(p.file, first.file);
  assert.notEqual(p.candidate.sha256, first.candidate.sha256);
  assert.deepEqual(stamp(first.file), mark);
  assert.deepEqual(p.manifest.files, first.manifest.files);
  fail(() => x.apply(first));
  fail(() => x.move('applied', second, { candidateSha256: first.candidate.sha256 }), 'E_NEED_APPLY_APPROVAL');
  assert.equal(x.apply(p), 'applied');
  assert(x.audit().ok);
  fs.appendFileSync(first.file, '异动');
  const audit = x.audit();
  assert(!audit.ok);
  assert(audit.issues.some(r => r.id === first.candidate.attempt_id && /候选包/.test(r.reason)));
  assert.equal(x.run('audit').status, 2);
  never(x);
});

test('B09 项目演练的候选显式隔离，不得显示正式交付路径或预留费用', async () => {
  const x = fixture({ linked: true, demo: true });
  const p = task.previewDispatch(x.root, id);
  const options = { by: lead, mode: 'demo', expectedHead: p.head, planSha256: p.plan.sha256 };
  x.move('approved', lead, options);
  await task.executeWork(x.root, id, { ...options, expectedHead: x.show().card.journal_head });
  x.receive();
  assert(x.verify().ok);
  const preview = x.preview();
  assert.equal(preview.handoff, null);
  assert.equal(preview.candidate.scope, 'demo');
  assert.equal(preview.manifest.mode, 'demo');
  assert.equal(preview.manifest.scope, 'demo');
  assert.equal(x.apply(preview), 'applied');
  const output = ok(x.run('candidate'));
  assert.match(output, /离线演练/);
  assert(!output.includes('handoff/work/'));
  assert(!fs.existsSync(path.join(x.root, 'work', '.budget-daily.json')));
  never(x);
});

test('B10 复核批准写到一半时也要再核对 ZIP，改包不补记录，原包恢复后仅记一次', () => {
  const x = fixture();
  x.prepare();
  const p = x.preview();
  const append = fs.appendFileSync, journal = path.join(x.dir, 'journal.jsonl');
  let cut = false;
  try {
    fs.appendFileSync = (f, ...rest) => {
      if (f !== journal) return append(f, ...rest);
      cut = true;
      throw Error('模拟复核中断');
    };
    fail(() => x.apply(p));
  } finally { fs.appendFileSync = append; }
  assert(cut);
  const info = task.recoveryInfo(x.root, id);
  const recover = () => task.recoverWork(x.root, id, { by: second, expected: info.sha256 });
  assert.equal(info.candidate_sha256, p.candidate.sha256);
  const original = fs.readFileSync(p.file);
  fs.appendFileSync(p.file, '异常');
  denied(recover);
  assert.equal(x.show().card.status, 'verified');
  fs.writeFileSync(p.file, original);
  assert(recover().completed);
  assert.equal(x.show().card.review.by, second);
  assert.equal(x.show().journal.filter(j => j.to === 'applied').length, 1);
  assert(x.audit().ok);
  never(x);
});

test('B11 ZIP 名称不允许重复、上级路径或别名，CRC 与标准向量相符', () => {
  const one = name => ({ name, bytes: Buffer.from('123456789') });
  const sample = zipFiles([one('a.txt')]);
  assert.equal(sample.readUInt32LE(14), 0xcbf43926);
  assert.equal(contents(sample).size, 1);
  for (const files of [[], ['../out'], ['/file'], ['a\\b'], ['a/b', 'a/B'], ['café', 'cafe\u0301'], ['con.txt']]) {
    denied(() => zipFiles(files.map(one)));
  }
});

test('B12 验收只留执行结果摘要，命令输出与环境不进包，失败时不能提前生成候选', () => {
  for (const exit of [0, 4]) {
    const x = fixture({ checks: [['node', 'check.cjs']] });
    x.send();
    const secret = '仅验收流程可见-' + exit;
    fs.writeFileSync(path.join(x.out, 'check.cjs'), 'console.log(process.argv[0]);process.exit(' + exit + ');');
    x.receive();
    const { sha256 } = task.inspectScript(x.root, id, 0);
    task.approveScript(x.root, id, { index: 0, by: second, sha256 });
    const v = x.verify();
    assert.equal(v.results[0].status, exit, secret);
    if (exit === 0) {
      const p = x.preview();
      const bytes = fs.readFileSync(p.file);
      assert(v.results[0].out.trim().length > 0);
      assert(!bytes.includes(Buffer.from(v.results[0].out.trim())));
      const manifest = JSON.parse(contents(bytes).get('manifest.json').toString('utf8'));
      assert.deepEqual(manifest, p.manifest);
      assert.deepEqual(Object.keys(manifest).sort(), [
        'format', 'scope', 'id', 'attempt', 'mode', 'revision_sha256', 'council', 'source', 'question',
        'acceptance', 'materials', 'receipt_sha256', 'files', 'verified_at', 'checks',
      ].sort());
      assert.deepEqual(manifest.checks, [{ status: 0, output_sha256: v.results[0].output_sha256, plan_sha256: v.results[0].plan_sha256 }]);
      const includesOutput = item => typeof item === 'string' ? item.includes(v.results[0].out.trim()) :
        item && typeof item === 'object' ? Object.values(item).some(includesOutput) : false;
      assert(!includesOutput(manifest));
      assert.equal(p.manifest.checks[0].status, 0);
      assert.equal(p.manifest.checks[0].output_sha256, v.results[0].output_sha256);
      assert(!Object.hasOwn(p.manifest.checks[0], 'out'));
      assert.deepEqual(p.verification.results, v.results);
    } else {
      assert.equal(x.show().card.status, 'rejected');
      fail(x.preview);
      assert(!fs.readdirSync(x.dir).some(name => name.endsWith('.zip')));
    }
    never(x);
  }
});
