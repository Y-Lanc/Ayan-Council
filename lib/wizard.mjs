// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 七步向导：绑定工作台 → 确认项目 → 商议成员 → 决策出表 → 各阶段确认单 → 终稿 → 散席。
// 状态落 wizard.json（只追加记录，不删历史）；每步「确认」生成一张确认单（留痕），并在 state 里记 sha256。
import { assertAuthor, assertSigner } from './identity.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assert, loadCouncil, loadCandidates, readJson, writeJson, sha256File, nowStamp } from './validate.mjs';
import { stageOf, finalize, verifyFinal, isSealed } from './pipeline.mjs';
import { cleanSeats } from './seat.mjs';

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const has = (dir, f) => fs.existsSync(path.join(dir, f));

export const STEPS = [
  { n: 1, key: 'bind', title: '绑定工作台', hint: '选宿主（ZCode / DSH / 其他）与席位定义目录，确认可写' },
  { n: 2, key: 'project', title: '确认项目', hint: '确认这场会商的议题包身份：id、问题、隐私等级、门槛、sha256' },
  { n: 3, key: 'members', title: '进入商议成员', hint: '确认席位：谁常驻、走哪条线、替补是谁' },
  { n: 4, key: 'decision', title: '决策商议 → 出表格', hint: '看票表与结论；确认这一步的表就是决策依据' },
  { n: 5, key: 'sheets', title: '各阶段表格与确认单', hint: '为每个阶段生成确认单/留痕单，逐张盖章' },
  { n: 6, key: 'final', title: '终稿', hint: '门禁通过后生成 final/，并核验每个文件的 sha256' },
  { n: 7, key: 'dismiss', title: '确认无误，团队散席', hint: '收走席位定义（里面有议题包原文），记一笔散席' },
];

function statePath(dir) { return path.join(dir, 'wizard.json'); }

export function loadState(dir) {
  const f = statePath(dir);
  if (!fs.existsSync(f)) return { step_done: {}, sheets: [] };
  return readJson(f);
}

export function saveState(dir, st) {
  writeJson(statePath(dir), st);
  return st;
}

// 当前进度：已连续确认到哪一步
export function progress(dir) {
  const st = loadState(dir);
  let done = 0;
  for (const s of STEPS) {
    if (st.step_done?.[s.key]) done = s.n;
    else break;
  }
  return { done, state: st };
}

// 每步能不能做：除了上一步确认过，还要磁盘上的产物齐
export function gate(dir, stepN) {
  const st = loadState(dir);
  const step = STEPS.find((s) => s.n === stepN);
  assert(step, 'E_USAGE', `没有第 ${stepN} 步`, {});
  const prev = STEPS.find((s) => s.n === stepN - 1);
  if (prev) {
    assert(st.step_done?.[prev.key], 'E_WIZARD', `第 ${stepN} 步还没解锁：先把第 ${prev.n} 步「${prev.title}」确认掉`, { need: prev.key });
  }
  const need = [];
  if (step.key === 'bind') {
    // 没有磁盘前提
  } else if (step.key === 'project') {
    need.push(['议题包 packet.md', has(dir, 'packet.md')]);
    need.push(['roster.json（已冻结）', has(dir, 'roster.json')]);
  } else if (step.key === 'members') {
    need.push(['候选表 candidates.json', has(dir, 'candidates.json')]);
  } else if (step.key === 'decision') {
    need.push(['tally.json（已计票）', has(dir, 'tally.json')]);
    need.push(['conclusion.json', has(dir, 'conclusion.json')]);
  } else if (step.key === 'sheets') {
    need.push(['tally.json（已计票）', has(dir, 'tally.json')]);
  } else if (step.key === 'final') {
    need.push(['审核已交卷', (() => { try { return stageOf(dir).stages.find((x) => x.key === 'reviewed').done; } catch { return false; } })()]);
    need.push(['高/中问题已清零或豁免', (() => { try { return stageOf(dir).blocking.length === 0; } catch { return false; } })()]);
  } else if (step.key === 'dismiss') {
    need.push(['终稿已生成并核验通过', (() => {
      try { return has(dir, path.join('final', 'manifest.json')) && verifyFinal(path.join(dir, 'final')).ok; } catch { return false; }
    })()]);
  }
  const missing = need.filter(([, ok]) => !ok).map(([label]) => label);
  assert(!missing.length, 'E_WIZARD', `第 ${stepN} 步还缺：${missing.join('、')}`, { missing });
  return { step, state: st, missing };
}

// 第 1 步：绑定工作台
export function bindHost(dir, { kind, root, agentsDir, by }) {
  assert(['zcode', 'dsh', 'other'].includes(kind), 'E_USAGE', 'kind 只能是 zcode / dsh / other', { kind });
  assert(isText(root), 'E_USAGE', '必须给工作台根目录', {});
  const rootAbs = path.resolve(process.cwd(), root);
  // ZCode 有约定俗成的 .zcode/agents（相对工作台根）；DSH/其他必须自己给
  const raw = isText(agentsDir) ? agentsDir : (kind === 'zcode' ? path.join(rootAbs, '.zcode', 'agents') : '');
  assert(isText(raw), 'E_USAGE', 'DSH / 其他工作台必须自己给席位定义目录（agents dir）', { kind });
  const author = assertAuthor(by, { action: '绑定工作台' });
  const agents = path.resolve(process.cwd(), raw);
  fs.mkdirSync(agents, { recursive: true });
  // 真写一次，确认可写（绑定不是嘴上说）
  const probe = path.join(agents, `.council-write-probe-${Date.now()}`);
  fs.writeFileSync(probe, 'ok', 'utf8');
  fs.rmSync(probe, { force: true });

  const st = loadState(dir);
  st.host = { kind, root: rootAbs, agents_dir: agents, bound_at: nowStamp(), bound_by: author };
  st.step_done = { ...(st.step_done ?? {}), bind: nowStamp() };
  saveState(dir, st);
  return st.host;
}

// 确认类步骤：项目 / 成员 / 决策 / 终稿
export function confirmStep(dir, stepKey, { by, note, facts }) {
  assert(['project', 'members', 'decision', 'sheets'].includes(stepKey), 'E_USAGE', '该步骤需要执行专用动作', {});
  const author = assertAuthor(by, { action: '确认步骤' });
  const step = STEPS.find((s) => s.key === stepKey);
  assert(step, 'E_USAGE', `没有这一步：${stepKey}`, {});
  const st = loadState(dir);
  // 第 5 步「确认」= 声明「该出的单子都出齐了」——必须真的出齐（审核单缺就是缺，不许跳）。
  // 1.27.8 的漏洞：只查 tally.json 就放行，审核确认单可以悄悄缺席（2026-11-28 裁定员实测抓到）。
  if (stepKey === 'sheets') {
    const have = new Set((st.sheets ?? []).map((s) => s.stage));
    const missingStages = SHEET_STAGES.filter((s) => !have.has(s.key))
      .map((s) => `${s.title}（未生成${s.key === 'review' ? '：先跑 council review 出审核记录' : ''}）`);
    assert(!missingStages.length, 'E_WIZARD', `该出的确认单还没出齐：${missingStages.join('、')}`, { missing: missingStages });
  }
  st.step_done = { ...(st.step_done ?? {}), [stepKey]: nowStamp() };
  st.confirmations = [...(st.confirmations ?? []), {
    step: stepKey, title: step.title, at: nowStamp(), by: author,
    note: isText(note) ? note.trim() : '', facts: facts ?? null,
  }];
  saveState(dir, st);
  return st;
}

// 第 5 步：各阶段确认单（每张单子自己也有 sha256，且被记进 state）
const SHEET_STAGES = [
  { key: 'freeze', title: '冻结确认单', needs: ['packet.md', 'roster.json'] },
  { key: 'round1', title: '第 1 轮盲答确认单', needs: ['raw', 'candidates.json'] },
  { key: 'vote', title: '投票与计票确认单', needs: ['tally.json', 'conclusion.md'] },
  { key: 'review', title: '审核确认单', needs: ['issues.json', 'reviews'] },
];

export function sheetStages() { return SHEET_STAGES.map((s) => ({ key: s.key, title: s.title })); }

function digest(dir, rels) {
  return rels.filter((r) => fs.existsSync(path.join(dir, r)))
    .map((r) => {
      const abs = path.join(dir, r);
      if (fs.statSync(abs).isDirectory()) return { rel: r, sha256: null, note: '目录' };
      return { rel: r, bytes: fs.statSync(abs).size, sha256: sha256File(abs) };
    });
}

export function makeSheet(dir, stageKey, { by, note } = {}) {
  const author = assertAuthor(by, { action: '出确认单' });
  const def = SHEET_STAGES.find((s) => s.key === stageKey);
  assert(def, 'E_USAGE', `没有这个阶段：${stageKey}`, { have: SHEET_STAGES.map((s) => s.key).join(' / ') });
  const st = loadState(dir);
  assert(st.step_done?.decision, 'E_WIZARD', '先确认第 4 步「决策商议」再出确认单', {});
  const missing = def.needs.filter((n) => !fs.existsSync(path.join(dir, n)));
  assert(!missing.length, 'E_WIZARD', `${def.title} 还缺：${missing.join('、')}`, { missing });

  const C = loadCouncil(dir);
  const files = digest(dir, def.needs);
  const issues = has(dir, 'issues.json') ? readJson(path.join(dir, 'issues.json')) : [];
  const tally = has(dir, 'tally.json') ? readJson(path.join(dir, 'tally.json')) : null;

  const lines = [
    `# ${def.title} · ${C.packet.id}`,
    '',
    `> 会商台自动生成。确认即留痕：这张单子的 sha256 会记进 \`wizard.json\`，任何人改动它都能被发现。`,
    '',
    '| 项 | 值 |',
    '|---|---|',
    `| 阶段 | ${def.title}（${def.key}） |`,
    `| 会商 | \`${C.packet.id}\` |`,
    `| 议题 | ${C.packet.question} |`,
    `| 隐私等级 | ${C.packet.privacy} |`,
    `| 门槛 | ${C.packet.threshold.text} |`,
    `| packet sha256 | \`${C.packetSha256}\` |`,
    `| 确认人 | ${author} |`,
    `| 时间 | ${nowStamp()} |`,
  ];
  if (tally) {
    lines.push(`| 结论状态 | ${tally.status} |`,
      `| 通过 | ${tally.candidates.filter((c) => c.outcome === 'passed').map((c) => c.candidate_id).join(' ') || '无'} |`,
      `| 不通过 | ${tally.candidates.filter((c) => c.outcome === 'failed').map((c) => c.candidate_id).join(' ') || '无'} |`,
      `| 未决 | ${tally.candidates.filter((c) => c.outcome === 'unresolved').map((c) => c.candidate_id).join(' ') || '无'} |`);
  }
  if (issues.length) {
    lines.push(`| 问题 | 共 ${issues.length} 条：未关 ${issues.filter((i) => i.status === 'open').length}、已关 ${issues.filter((i) => i.status === 'closed').length}、豁免 ${issues.filter((i) => i.status === 'waived').length} |`);
  }
  lines.push('', '## 本单引用的文件', '', '| 文件 | 字节 | sha256 |', '|---|---|---|');
  for (const f of files) lines.push(`| \`${f.rel}\` | ${f.bytes ?? '—'} | ${f.sha256 ? `\`${f.sha256}\`` : '（目录）'} |`);
  if (isText(note)) lines.push('', '## 确认附注', '', note.trim());
  lines.push('', '---', '', `签名：${author}　${nowStamp()}`, '');

  const outDir = path.join(dir, 'sheets');
  fs.mkdirSync(outDir, { recursive: true });
  // 同阶段可重复生成，每张单据单独留存，不覆盖已登记或旧版文件。
  const stamp = nowStamp().replace(/[:+]/g, '').slice(0, 15) + '-' + randomUUID();
  const file = path.join(outDir, `${def.key}-${stamp}-确认单.md`);
  fs.writeFileSync(file, lines.join('\n'), { encoding: 'utf8', flag: 'wx' });
  const sha = sha256File(file);

  const st2 = loadState(dir);
  st2.sheets = [...(st2.sheets ?? []), { stage: def.key, title: def.title, file: path.relative(dir, file).replace(/\\/g, '/'), sha256: sha, at: nowStamp(), by: author }];
  saveState(dir, st2);
  return { file, rel: path.relative(dir, file).replace(/\\/g, '/'), sha256: sha };
}

// 第 6 步：生成终稿并核验
export function makeFinal(dir, { by } = {}) {
  const author = by == null || by === '' ? null : assertAuthor(by, { action: '生成终稿' });
  const r = finalize(dir);
  const v = verifyFinal(r.finalDir);
  assert(v.ok, 'E_FINAL', '终稿核验没通过：文件与 manifest 对不上', { problems: v.problems });
  const st = loadState(dir);
  st.step_done = { ...(st.step_done ?? {}), final: nowStamp() };
  st.final = { at: nowStamp(), by: author, manifest_sha256: r.manifestSha, files: r.files, verified: true };
  saveState(dir, st);
  return { ...r, verify: v };
}

// 第 7 步：散席（收走席位定义 + 记一笔）
export function dismiss(dir, { by, note, agentsDir } = {}) {
  const signer = assertSigner(by, { action: '散席' });
  const { state } = gate(dir, 7);
  const agents = agentsDir ?? state.host?.agents_dir;
  assert(isText(agents), 'E_WIZARD', '还没绑定工作台：先做第 1 步，才有地方收席位定义', {});
  assert(state.final?.manifest_sha256 === sha256File(path.join(dir, 'final', 'manifest.json')),
    'E_WIZARD', '终稿与向导上次核验的清单不一致，停止散席', {});
  // cleanSeats 统一追加历史，向导只引用这一次实际完成的记录。
  const record = cleanSeats(dir, {
    agentsDir: agents, by: signer, note: isText(note) ? note.trim() : '确认无误，散席',
  });
  const st2 = loadState(dir);
  st2.step_done = { ...(st2.step_done ?? {}), dismiss: nowStamp() };
  st2.dismissed = record;
  saveState(dir, st2);
  return record;
}

// 向导总览：七步各自状态 + 各步要点
export function overview(dir) {
  const st = loadState(dir);
  const out = [];
  let reached = true;
  for (const s of STEPS) {
    const done = !!st.step_done?.[s.key];
    let status = done ? 'done' : reached ? 'current' : 'locked';
    if (!done && reached) reached = false;   // 只有第一个未完成的是 current
    out.push({ ...s, status, at: st.step_done?.[s.key] ?? null, blocked: (() => { try { gate(dir, s.n); return null; } catch (e) { return e.message; } })() });
  }
  return { steps: out, state: st, sheets: st.sheets ?? [], host: st.host ?? null, final: st.final ?? null, dismissed: st.dismissed ?? null };
}
