// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 审查返工回归（R2/R3/R4/R5/R7/R8）：每条对应 `_shared/审查-R1-gpt.md` 的一个 issue。
// 全部在系统临时目录里跑真实 CLI；relay 相关用例把 COUNCIL_DROP_ROOT 指到本机用户目录之外。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'council.mjs');
const HOME = os.homedir();

// relay 席位的输出根不能在本机用户目录下：win 用 Public，其它系统用 /tmp。
function outsideHome(rand) {
  return process.platform === 'win32'
    ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', `council-test-${rand}`)
    : path.join('/tmp', `council-test-${rand}`);
}

function run(args, env = {}) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) };
  } catch (e) {
    return { code: e.status, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

const rand = () => Math.random().toString(16).slice(2, 10);

function mkdir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-reg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 四席：两直连两中转，门槛 3/4，两轮。
function mkPacket(dir, { privacy = '官方', routes = null } = {}) {
  const seats = [
    ['ds', 'deepseek/deepseek-v4-pro', 'direct'],
    ['glm', 'zhipu/glm-5.3', 'direct'],
    ['gpt', 'openai/gpt-6.2-sol', 'relay'],
    ['claude', 'anthropic/claude-opus-5-5', 'relay'],
  ].map(([s, k, r]) => [s, k, routes?.[s] ?? r]);
  const text = `---
id: council-reg-${rand()}
mode: evaluate
privacy: ${privacy}
question: 回归用例
rounds: 2
threshold: "3/4"
created: 2026-11-24T10:00+08:00
seats:
${seats.map(([s, k, r]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: x/${s}\n    route: ${r}\n    standing: true`).join('\n')}
---
# 回归用议题包
第一行正文。
第二行正文。
`;
  const file = path.join(dir, 'packet.md');
  fs.writeFileSync(file, text);
  return file;
}

function mkRoster(dir, overrides = {}) {
  const base = {
    'deepseek/deepseek-v4-pro': { direct: 'deepseek/deepseek-v4-pro' },
    'zhipu/glm-5.3': { direct: 'zhipu-open/glm-5.3-flashx' },
    'openai/gpt-6.2-sol': { relay: 'relay/gpt-6.2-sol', thoughtLevel: 'enabled' },
    'anthropic/claude-opus-5-5': { relay: 'relay/claude-opus-5-5' },
    ...overrides,
  };
  const file = path.join(dir, 'roster.local.json');
  fs.writeFileSync(file, JSON.stringify(base, null, 2));
  return file;
}

const envFor = (drop) => ({ COUNCIL_DROP_ROOT: drop });

function freezeOk(t, opts = {}) {
  const dir = mkdir(t);
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => fs.rmSync(drop, { recursive: true, force: true }));
  const pkt = mkPacket(dir, opts);
  const roster = mkRoster(dir, opts.roster);
  const r = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], envFor(drop));
  assert.equal(r.code, 0, r.err || r.out);
  const council = fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory());
  const cdir = path.join(dir, council);
  const host = JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  return { dir, drop, cdir, pkt, roster, host, dropDir: path.join(drop, host.drop) };
}

function blindAnswers(ctx, seats) {
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const seat of seats) {
    fs.writeFileSync(path.join(ctx.dropDir, host.outputs.r1[seat]), `# ${seat}\n立场：够用（packet.md:3）\n`);
  }
}

// R7：tally 在普通目录里不许删同名文件
test('R7：非会场目录里的同名文件不被删，退出 2 且报 E_NO_COUNCIL', (t) => {
  const dir = mkdir(t);
  for (const f of ['conclusion.json', 'conclusion.md', 'tally.json']) fs.writeFileSync(path.join(dir, f), 'x');
  const r = run(['tally', '--dir', dir]);
  assert.equal(r.code, 2);
  assert.match(r.err, /E_NO_COUNCIL/);
  for (const f of ['conclusion.json', 'conclusion.md', 'tally.json']) {
    assert.ok(fs.existsSync(path.join(dir, f)), `${f} 被误删`);
  }
});

// R5a：中转席位的输出路径落在家目录下 → 拒绝开席
test('R5a：relay 席且 drop 在用户目录下 → E_PRIVACY_PATH', (t) => {
  // drop 根必须在 freeze 时就定下（host.json 只记目录名），所以这一场用家目录里的 drop 冻结
  const dir = mkdir(t);
  const homeDrop = fs.mkdtempSync(path.join(HOME, 'council-home-'));
  t.after(() => fs.rmSync(homeDrop, { recursive: true, force: true }));
  const pkt = mkPacket(dir);
  const roster = mkRoster(dir);
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], envFor(homeDrop));
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const r = run(['seat', cdir, '--round', '1', '--agents-dir', path.join(dir, 'agents')], envFor(homeDrop));
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /E_PRIVACY_PATH/);
});

// R5b：声明 local 却解析到 relay 模型 → 冻结拒收
test('R5b：声明 local、本地映射却是中转模型 → E_ROUTE_UNKNOWN', (t) => {
  const dir = mkdir(t);
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => fs.rmSync(drop, { recursive: true, force: true }));
  const pkt = mkPacket(dir, { routes: { gpt: 'local', claude: 'local' } });
  // 本地映射里给这两席配了 local 线，但配的模型其实是中转家的 → 类别不符
  const roster = mkRoster(dir, {
    'openai/gpt-6.2-sol': { local: 'relay/gpt-6.2-sol' },
    'anthropic/claude-opus-5-5': { local: 'relay/claude-opus-5-5' },
  });
  const r = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], envFor(drop));
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /E_ROUTE_UNKNOWN/);
});

// R5c：家目录的「小写形态」仍是家目录（Windows 路径大小写不敏感）→ 不许因为大小写差异被放行
// 用例取真实形态：小写盘符 + 小写 users + 真实用户名段，不是编一个大写串凑数。
test('R5c：drop 根是家目录的小写形态 → 仍判 E_PRIVACY_PATH', (t) => {
  // 这条只在 Windows 成立：POSIX 路径大小写敏感，小写形态是另一个目录，不构成绕过。
  if (process.platform !== 'win32') { t.skip('仅 Windows：POSIX 路径大小写敏感，无此绕过形态'); return; }
  const lowerHome = HOME.toLowerCase();          // 例如 c:\users\<用户>
  // 本机家目录本来就没有大小写差异时无从复现，如实跳过，不做空转绿。
  if (lowerHome === HOME) { t.skip('本机 homedir 全小写，无大小写差异可复现'); return; }
  // 样本自检：物理上确实在家目录之下，但字面（大小写敏感）前缀比不成立——这正是绕过形态。
  assert.ok(lowerHome.startsWith(HOME.toLowerCase()), '样本前提失效');
  const dir = mkdir(t);
  const homeDrop = path.join(lowerHome, `council-lower-${rand()}`);
  fs.mkdirSync(homeDrop, { recursive: true });
  t.after(() => fs.rmSync(homeDrop, { recursive: true, force: true }));
  assert.ok(!homeDrop.startsWith(HOME + path.sep), '样本应当与 home 只差大小写');
  assert.ok(homeDrop.toLowerCase().startsWith(lowerHome + path.sep), '样本应当真在家目录之下');
  const pkt = mkPacket(dir);
  const roster = mkRoster(dir);
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], envFor(homeDrop));
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const r = run(['seat', cdir, '--round', '1', '--agents-dir', path.join(dir, 'agents')], envFor(homeDrop));
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /E_PRIVACY_PATH/);
});

// R5d：同前缀的兄弟目录不在家目录之下 → 不该被误拒（假阳性）
// 家目录本身由 USERPROFILE/HOME 指到真实临时目录（C:\Users 不可写，建不出真兄弟目录），
// 兄弟目录是磁盘上真实存在的目录，形态与 `<用户名>-public` 一致。
test('R5d：drop 根是家目录的同前缀兄弟目录（-public）→ 不误拒，正常开席', (t) => {
  const dir = mkdir(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-sib-'));
  const fakeHome = path.join(root, `council-home-${rand()}`);
  const sibling = `${fakeHome}-public`;                    // 字面以 fakeHome 开头，但不在它之下
  const drop = path.join(sibling, 'drop');
  fs.mkdirSync(fakeHome, { recursive: true });
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // 样本自检：同前缀成立、分隔符边界不成立——这正是裸 startsWith 会误伤的形态。
  assert.ok(sibling.startsWith(fakeHome), '样本应当与 home 同前缀');
  assert.ok(!sibling.startsWith(fakeHome + path.sep), '样本不应当在 home 之下');
  const homeEnv = { USERPROFILE: fakeHome, HOME: fakeHome };
  const pkt = mkPacket(dir);
  const roster = mkRoster(dir);
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], { ...envFor(drop), ...homeEnv });
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const r = run(['seat', cdir, '--round', '1', '--agents-dir', path.join(dir, 'agents')], { ...envFor(drop), ...homeEnv });
  assert.equal(r.code, 0, r.err || r.out);
});

// R5e：同前缀兄弟目录的第二种形态（`<用户名>4`，纯字母数字紧接）→ 同样不该误拒
test('R5e：drop 根是家目录的同前缀兄弟目录（数字后缀）→ 不误拒，正常开席', (t) => {
  const dir = mkdir(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'council-sib-'));
  const fakeHome = path.join(root, `council-home-${rand()}`);
  const sibling = `${fakeHome}4`;                          // 对应 `<用户名>4`
  const drop = path.join(sibling, 'drop');
  fs.mkdirSync(fakeHome, { recursive: true });
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.ok(sibling.startsWith(fakeHome), '样本应当与 home 同前缀');
  assert.ok(!sibling.startsWith(fakeHome + path.sep), '样本不应当在 home 之下');
  const homeEnv = { USERPROFILE: fakeHome, HOME: fakeHome };
  const pkt = mkPacket(dir);
  const roster = mkRoster(dir);
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], { ...envFor(drop), ...homeEnv });
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const r = run(['seat', cdir, '--round', '1', '--agents-dir', path.join(dir, 'agents')], { ...envFor(drop), ...homeEnv });
  assert.equal(r.code, 0, r.err || r.out);
});

// R4：候选快照记过之后，改候选再重开一席不能把旧票洗白
test('R4：改候选后重开投票席 → E_CANDIDATES，不许覆盖快照', (t) => {
  const ctx = freezeOk(t);
  const agents = path.join(ctx.dir, 'agents');
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', agents], envFor(ctx.drop)).code, 0);
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({
    candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }, { candidate_id: 'K02', title: '乙', summary: 'b' }],
  }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', agents], envFor(ctx.drop)).code, 0);
  // 改候选标题后只重开一席
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({
    candidates: [{ candidate_id: 'K01', title: '甲（被改）', summary: 'a' }, { candidate_id: 'K02', title: '乙', summary: 'b' }],
  }));
  const r = run(['seat', ctx.cdir, '--round', '2', '--seat', 'ds', '--agents-dir', agents], envFor(ctx.drop));
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /E_CANDIDATES/);
});

// R4 后半：没有开席记录的投票轮不许计票
test('R4b：没开过投票席（无快照）→ tally E_CANDIDATES', (t) => {
  const ctx = freezeOk(t);
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({
    candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }],
  }));
  const r = run(['tally', '--dir', ctx.cdir], envFor(ctx.drop));
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /E_CANDIDATES/);
});

// R2：选票里整个省略 evidence 键 → 收下但作废；且允许用新原文重试
test('R2：省略 evidence 键 → 收下（作废），不是拒收；坏原文允许重试', (t) => {
  const ctx = freezeOk(t);
  const agents = path.join(ctx.dir, 'agents');
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', agents], envFor(ctx.drop)).code, 0);
  blindAnswers(ctx, ['ds', 'glm']);
  for (const s of ['ds', 'glm']) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8')).outputs.r1[s]), '--dir', ctx.cdir], envFor(ctx.drop)).code, 0);
  }
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({
    candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }],
  }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', agents], envFor(ctx.drop)).code, 0);
  const host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const sha = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8')).packet_sha256;
  const out = path.join(ctx.dropDir, host.outputs.r2.ds);
  // 第一版：畸形（缺 evidence 键 + 缺几个必填字段）→ 拒收，但不锁死
  fs.writeFileSync(out, JSON.stringify({ seat: 'ds', provider_model: 'deepseek/deepseek-v4-pro', round: 2, packet_sha256: sha, votes: [{ candidate_id: 'K01', recommend: true }] }));
  const bad = run(['collect', '--seat', 'ds', '--round', '2', '--from', out, '--dir', ctx.cdir], envFor(ctx.drop));
  assert.equal(bad.code, 2, bad.out);
  // 第二版：合法但省略 evidence 键 → 必须收下
  fs.writeFileSync(out, JSON.stringify({
    seat: 'ds', provider_model: 'deepseek/deepseek-v4-pro', round: 2, packet_sha256: sha,
    votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f' }],
    preferred: 'K01', unresolved_fatal_objection: false,
  }));
  const retry = run(['collect', '--seat', 'ds', '--round', '2', '--from', out, '--dir', ctx.cdir], envFor(ctx.drop));
  assert.equal(retry.code, 0, retry.err || retry.out);
  assert.match(retry.out, /作废预警/);
});

// R8：证据引用里带换行 → 单票判无效，不许抛异常
test('R8：evidence.ref 含换行 → 不崩（退出 0），该票作废', (t) => {
  const ctx = freezeOk(t);
  const agents = path.join(ctx.dir, 'agents');
  assert.equal(run(['seat', ctx.cdir, '--round', '1', '--agents-dir', agents], envFor(ctx.drop)).code, 0);
  blindAnswers(ctx, ['ds', 'glm']);
  let host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  for (const s of ['ds', 'glm']) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(ctx.dropDir, host.outputs.r1[s]), '--dir', ctx.cdir], envFor(ctx.drop)).code, 0);
  }
  fs.writeFileSync(path.join(ctx.cdir, 'candidates.json'), JSON.stringify({
    candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }],
  }));
  assert.equal(run(['seat', ctx.cdir, '--round', '2', '--agents-dir', agents], envFor(ctx.drop)).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'host.json'), 'utf8'));
  const sha = JSON.parse(fs.readFileSync(path.join(ctx.cdir, 'roster.json'), 'utf8')).packet_sha256;
  const out = path.join(ctx.dropDir, host.outputs.r2.ds);
  fs.writeFileSync(out, JSON.stringify({
    seat: 'ds', provider_model: 'deepseek/deepseek-v4-pro', round: 2, packet_sha256: sha,
    votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: [{ kind: 'file', ref: 'packet.md:\n1' }] }],
    preferred: 'K01', unresolved_fatal_objection: false,
  }));
  const r = run(['collect', '--seat', 'ds', '--round', '2', '--from', out, '--dir', ctx.cdir], envFor(ctx.drop));
  assert.equal(r.code, 0, r.err || r.out);
  assert.match(r.out, /作废预警/);
});

// R3：常驻缺席 ≥2 席 → 只出建议稿（门槛按规格 2.3 写 3/4；非严格多数的门槛在 freeze 就被拒，见 rework2 R2C-1）
test('R3：四常驻缺席两席且门槛 3/4 → status incomplete，不出通过', (t) => {
  const dir = mkdir(t);
  const drop = outsideHome(rand());
  fs.mkdirSync(drop, { recursive: true });
  t.after(() => fs.rmSync(drop, { recursive: true, force: true }));
  const pkt = path.join(dir, 'packet.md');
  fs.writeFileSync(pkt, `---
id: council-reg-${rand()}
mode: evaluate
privacy: 官方
question: 缺席规则
rounds: 2
threshold: "3/4"
created: 2026-11-24T10:00+08:00
seats:
${[['ds', 'deepseek/deepseek-v4-pro', 'direct'], ['glm', 'zhipu/glm-5.3', 'direct'], ['gpt', 'openai/gpt-6.2-sol', 'relay'], ['claude', 'anthropic/claude-opus-5-5', 'relay']]
      .map(([s, k, r]) => `  - seat: ${s}\n    model_key: ${k}\n    provider_model: x/${s}\n    route: ${r}\n    standing: true`).join('\n')}
---
正文
`);
  const roster = mkRoster(dir);
  const fz = run(['freeze', pkt, '--roster', roster, '--by', '签收员'], envFor(drop));
  assert.equal(fz.code, 0, fz.err || fz.out);
  const cdir = path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith('council-') && fs.statSync(path.join(dir, n)).isDirectory()));
  const agents = path.join(dir, 'agents');
  assert.equal(run(['seat', cdir, '--round', '1', '--agents-dir', agents], envFor(drop)).code, 0);
  let host = JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  const dropDir = path.join(drop, host.drop);
  for (const s of ['ds', 'glm', 'gpt', 'claude']) fs.writeFileSync(path.join(dropDir, host.outputs.r1[s]), `# ${s}\n立场\n`);
  for (const s of ['ds', 'glm', 'gpt', 'claude']) {
    assert.equal(run(['collect', '--seat', s, '--round', '1', '--from', path.join(dropDir, host.outputs.r1[s]), '--dir', cdir], envFor(drop)).code, 0);
  }
  fs.writeFileSync(path.join(cdir, 'candidates.json'), JSON.stringify({ candidates: [{ candidate_id: 'K01', title: '甲', summary: 'a' }] }));
  assert.equal(run(['seat', cdir, '--round', '2', '--agents-dir', agents], envFor(drop)).code, 0);
  host = JSON.parse(fs.readFileSync(path.join(cdir, 'host.json'), 'utf8'));
  const sha = JSON.parse(fs.readFileSync(path.join(cdir, 'roster.json'), 'utf8')).packet_sha256;
  const ev = [{ kind: 'file', ref: 'packet.md:3' }];
  for (const [s, pm] of [['ds', 'deepseek/deepseek-v4-pro'], ['glm', 'zhipu-open/glm-5.3-flashx']]) {
    fs.writeFileSync(path.join(dropDir, host.outputs.r2[s]), JSON.stringify({
      seat: s, provider_model: pm, round: 2, packet_sha256: sha,
      votes: [{ candidate_id: 'K01', recommend: true, reason: 'r', falsifier: 'f', evidence: ev }],
      preferred: 'K01', unresolved_fatal_objection: false,
    }));
    assert.equal(run(['collect', '--seat', s, '--round', '2', '--from', path.join(dropDir, host.outputs.r2[s]), '--dir', cdir], envFor(drop)).code, 0);
  }
  for (const s of ['gpt', 'claude']) assert.equal(run(['collect', '--seat', s, '--fail', '429', '--round', '2', '--dir', cdir], envFor(drop)).code, 0);
  const tl = run(['tally', '--dir', cdir], envFor(drop));
  assert.equal(tl.code, 0, tl.err || tl.out);
  const concl = JSON.parse(fs.readFileSync(path.join(cdir, 'conclusion.json'), 'utf8'));
  assert.equal(concl.status, 'incomplete');
  assert.deepEqual(concl.passed, []);
  assert.deepEqual(concl.unresolved, ['K01']);
});
