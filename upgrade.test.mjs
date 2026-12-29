// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 升级与体检回归：场次要带数据格式标记；旧场次能显式升级；更新格式的场次旧工具必须拒收。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');
const run = (args, env = {}) => {
  try { return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) }; }
  catch (e) { return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' }; }
};

function frozen(t) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'council-up-'));
  const drop = path.join(os.tmpdir(), `council-up-drop-${Date.now()}`);
  t.after(() => { fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(drop, { recursive: true, force: true }); });
  const pkt = path.join(work, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-up-2026-11-25
mode: evaluate
privacy: 官方
question: 升级回归
rounds: 2
threshold: "1/1"
created: 2026-11-24T10:00+08:00
seats:
  - seat: aa
    model_key: direct/aa
    provider_model: direct/aa
    route: direct
    standing: true
---
正文。
`);
  const roster = path.join(work, 'r.json');
  fs.writeFileSync(roster, JSON.stringify({ 'direct/aa': { direct: 'direct/aa' } }));
  const env = { COUNCIL_DROP_ROOT: drop };
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], env);
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(work, 'council-up-2026-11-25');
  return { work, cdir, env };
}

const hostOf = (cdir) => JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));

test('freeze 会在 host.json 写数据格式标记', (t) => {
  const f = frozen(t);
  assert.equal(hostOf(f.cdir).schema, 1);
});

test('升级：旧场次（没有 schema）能显式补标记，证据文件一个字节不动', (t) => {
  const f = frozen(t);
  // 造一个「旧场次」：删掉 schema 与升级记录
  const h = hostOf(f.cdir);
  delete h.schema;
  delete h.upgraded_at;
  delete h.upgraded_from;
  fs.writeFileSync(path.join(f.cdir, 'host.json'), JSON.stringify(h, null, 2) + '\n');

  const before = {
    packet: fs.readFileSync(path.join(f.cdir, 'packet.md'), 'utf8'),
    roster: fs.readFileSync(path.join(f.cdir, 'roster.json'), 'utf8'),
  };

  const dry = run(['upgrade', '--dir', f.cdir, '--dry-run'], f.env);
  assert.equal(dry.code, 0, dry.err || dry.out);
  assert.match(dry.out, /将升级/);
  assert.equal(hostOf(f.cdir).schema, undefined, '--dry-run 不该真的写');

  const up = run(['upgrade', '--dir', f.cdir], f.env);
  assert.equal(up.code, 0, up.err || up.out);
  assert.match(up.out, /已升级/);
  const after = hostOf(f.cdir);
  assert.equal(after.schema, 1);
  assert.equal(after.upgraded_from, 0);
  assert.equal(fs.readFileSync(path.join(f.cdir, 'packet.md'), 'utf8'), before.packet, 'packet.md 被改动了');
  assert.equal(fs.readFileSync(path.join(f.cdir, 'roster.json'), 'utf8'), before.roster, 'roster.json 被改动了');

  const again = run(['upgrade', '--dir', f.cdir], f.env);
  assert.match(again.out, /无需升级/);
});

test('版本防线：更新格式的场次，旧工具拒收（E_SCHEMA_NEWER）', (t) => {
  const f = frozen(t);
  const h = hostOf(f.cdir);
  fs.writeFileSync(path.join(f.cdir, 'host.json'), JSON.stringify({ ...h, schema: 99 }, null, 2) + '\n');

  const st = run(['status', '--dir', f.cdir], f.env);
  assert.equal(st.code, 2, st.out);
  assert.match(st.err, /E_SCHEMA_NEWER/);
  assert.match(st.err, /下一步：/);

  const up = run(['upgrade', '--dir', f.cdir], f.env);
  assert.equal(up.code, 2, '对更高版本应当拒绝而不是硬改');
  assert.match(up.out, /拒绝/);
});

test('体检：能看到旧格式场次并给出升级建议', (t) => {
  const f = frozen(t);
  const h = hostOf(f.cdir);
  delete h.schema;
  fs.writeFileSync(path.join(f.cdir, 'host.json'), JSON.stringify(h, null, 2) + '\n');

  const d = run(['doctor', '--root', f.work], f.env);
  assert.equal(d.code, 0, d.err || d.out);
  assert.match(d.out, /旧格式 1/);
  assert.match(d.out, /council upgrade --dir/);
  assert.match(d.out, /数据格式 v1/);
});

test('体检：时间显示用本地时间，不是 UTC', (t) => {
  const f = frozen(t);
  fs.writeFileSync(path.join(f.work, '.trigger-heartbeat.json'), JSON.stringify({ at: 'x', pid: 1 }));
  const d = run(['doctor', '--root', f.work], f.env);
  assert.match(d.out, /触发器最后心跳 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  // UTC 与本地差 8 小时：拿当前本地小时对一下，不该出现明显错位
  const hour = Number(d.out.match(/触发器最后心跳 \d{4}-\d{2}-\d{2} (\d{2}):/)?.[1] ?? '-1');
  const localHour = new Date().getHours();
  const diff = Math.min(Math.abs(hour - localHour), 24 - Math.abs(hour - localHour));
  assert.ok(diff <= 1, `心跳小时 ${hour} 与本地小时 ${localHour} 差太多，像用了 UTC`);
});
