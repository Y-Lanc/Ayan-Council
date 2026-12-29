// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 2.1 满血处理层（mode: work）：带材料的工作单 → 裸模型直调 → 结构化产物落 reports/。
// 原则（签收员提案 + 裁定员 2026-11-30 批）：
//   · 计算留在会商台（裸模型、直调、可复算），判断留在本体；
//   · 产物是 conclusion + basis + unknowns + next，unknowns 必填；
//   · 预算双闸（max_tokens / max_cny）超了停、留 partial + unknowns，不自动加预算；
//   · 派活只走 official / local，中转一票否决；
//   · 不进 tally、不写 votes/，与投票完全分离。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { assert } from './error.mjs';
import { callModel, assertActiveSeat } from './providers.mjs';

export const CAP_TOKENS = 400_000;
export const CAP_CNY = 2;
export const DAY_CAP_CNY = 20;
export const ROUTES = new Set(['official', 'local']);
export const REPORT_DIR = 'reports';
const CNY_PER_1K = Number(process.env.COUNCIL_CNY_PER_1K ?? 0.002);
const MAX_MATERIAL_CHARS = 20_000;
const MAX_TOTAL_CHARS = 60_000;

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const isText = (s) => typeof s === 'string' && s.trim().length > 0;

// ---------- 卡校验 ----------
export function validateCard(card, { baseDir = '.' } = {}) {
  assert(card && typeof card === 'object' && !Array.isArray(card), 'E_CARD_INVALID', '工作单必须是 JSON 对象');
  for (const k of ['id', 'question']) assert(isText(card[k]), 'E_CARD_INVALID', `工作单缺 ${k}`);
  assert(/^[A-Za-z0-9._-]+$/.test(card.id), 'E_CARD_INVALID', 'id 只能有字母数字 . _ -');
  assert(Array.isArray(card.materials), 'E_CARD_INVALID', 'materials 必须是数组（可以是空数组）');
  assert(card.deliverable && typeof card.deliverable === 'object', 'E_CARD_INVALID', 'deliverable 必须是对象');
  assert(card.deliverable.kind === 'conclusion+basis+unknowns+next', 'E_CARD_INVALID', 'deliverable.kind 只认 conclusion+basis+unknowns+next');
  assert(card.budget && typeof card.budget === 'object', 'E_CARD_INVALID', 'budget 必须是对象');
  const mt = Number(card.budget.max_tokens);
  const mc = Number(card.budget.max_cny);
  assert(Number.isFinite(mt) && mt > 0, 'E_CARD_INVALID', 'budget.max_tokens 必须是正数');
  assert(Number.isFinite(mc) && mc > 0, 'E_CARD_INVALID', 'budget.max_cny 必须是正数');
  assert(mt <= CAP_TOKENS, 'E_BUDGET_OVER_CAP', `max_tokens ${mt} 超过上限 ${CAP_TOKENS}`);
  assert(mc <= CAP_CNY, 'E_BUDGET_OVER_CAP', `max_cny ${mc} 超过单卡上限 ${CAP_CNY}`);
  assert(card.seat && typeof card.seat === 'object', 'E_CARD_INVALID', 'seat 必须是对象');
  assertActiveSeat(card.seat.provider_model, card.seat);
  assert(ROUTES.has(card.seat.provider), 'E_ROUTE_RELAY', `seat.provider=${card.seat.provider}：只允许 official / local`);
  assert(isText(card.seat.provider_model), 'E_CARD_INVALID', 'seat.provider_model 必填');
  // 席名要拼进报告文件名：必填，只收字母数字 . _ -（2026-12-01 签收员裁定：不许有第二个来源）
  assert(isText(card.seat.name) && /^[A-Za-z0-9._-]+$/.test(card.seat.name), 'E_CARD_INVALID', 'seat.name 必填，且只能有字母数字 . _ -（它会拼进 reports/<卡号>-<席>.json）');

  // 材料指纹：存在、sha、bytes 都要对
  for (const m of card.materials) {
    assert(m && isText(m.path) && isText(m.sha256), 'E_CARD_INVALID', 'materials 每项要有 path 与 sha256');
    const p = path.resolve(baseDir, m.path);
    assert(fs.existsSync(p), 'E_MATERIAL_DRIFT', `材料不存在：${m.path}`);
    const buf = fs.readFileSync(p);
    const got = sha(buf);
    assert(got === m.sha256, 'E_MATERIAL_DRIFT', `材料 ${m.path} 的 sha256 对不上（卡上 ${m.sha256.slice(0, 12)}… / 现文件 ${got.slice(0, 12)}…）`);
    if (m.bytes !== undefined) assert(Number(m.bytes) === buf.length, 'E_MATERIAL_DRIFT', `材料 ${m.path} 的 bytes 对不上（卡上 ${m.bytes} / 现文件 ${buf.length}）`);
  }
  return card;
}

export function loadCard(file, { root } = {}) {
  const abs = path.resolve(file);
  let j;
  try { j = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { assert(false, 'E_CARD_INVALID', `工作单读不出或不是 JSON：${file}`); }
  return validateCard(j, { baseDir: root ? path.resolve(root) : path.dirname(abs) });
}

// ---------- 当天预算账 ----------
const ledgerFile = (root) => path.join(path.resolve(root), REPORT_DIR, '_budget.json');
const today = () => new Date().toISOString().slice(0, 10);
function readLedger(root) {
  try {
    const j = JSON.parse(fs.readFileSync(ledgerFile(root), 'utf8'));
    return j.date === today() ? j : { date: today(), cny: 0, tokens: 0 };
  } catch { return { date: today(), cny: 0, tokens: 0 }; }
}
function writeLedger(root, l) {
  fs.mkdirSync(path.dirname(ledgerFile(root)), { recursive: true });
  fs.writeFileSync(ledgerFile(root), JSON.stringify(l, null, 2), 'utf8');
}

// ---------- 提示词 ----------
function buildPrompt(card, baseDir) {
  let total = 0;
  const blocks = [];
  for (const m of card.materials) {
    const p = path.resolve(baseDir, m.path);
    let text = '';
    try { text = fs.readFileSync(p, 'utf8'); } catch { text = '（读不出，按二进制材料处理）'; }
    if (text.length > MAX_MATERIAL_CHARS) text = text.slice(0, MAX_MATERIAL_CHARS) + '\n（材料过长，已截断）';
    if (total + text.length > MAX_TOTAL_CHARS) { blocks.push(`### ${m.path}（超出总量上限，未展开）`); continue; }
    total += text.length;
    blocks.push(`### ${m.path}（sha256 ${m.sha256.slice(0, 12)}…）\n${text}`);
  }
  return [
    `【问题】${card.question}`,
    '',
    '【材料】',
    ...blocks,
    '',
    '【产出要求】只输出一个 JSON 对象，不要代码围栏、不要多余文字：',
    '{"conclusion":"结论","basis":[{"path":"材料路径","sha256":"材料 sha256","lines":"行号或小节"}],"unknowns":["还没验的（必填，可为空数组）"],"next":"建议下一步"}',
    card.materials.length
      ? 'basis 里只能引用上面列出的材料路径；不确定的都放进 unknowns，不要编。'
      : '本卡没有材料：basis 必须是空数组 []；不确定的都放进 unknowns，不要编。',
  ].join('\n');
}

const SYSTEM = '你是会商台的席位（裸模型，没有文件系统）。只按给的材料回答，不编造材料外的内容；不确定的写进 unknowns。';

function parseResult(text) {
  const t = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

function checkResultShape(res, card) {
  const paths = new Set(card.materials.map((m) => path.normalize(m.path)));
  const ok = res && isText(res.conclusion) && Array.isArray(res.basis) && Array.isArray(res.unknowns) && typeof res.next === 'string';
  assert(ok, 'E_RESULT_SHAPE', '产物缺 conclusion / basis[] / unknowns[] / next');
  if (card.materials.length === 0) assert(res.basis.length === 0, 'E_RESULT_SHAPE', '本卡没有材料：basis 必须是空数组');
  for (const b of res.basis) {
    assert(b && isText(b.path) && isText(b.sha256), 'E_RESULT_SHAPE', 'basis 每项要有 path 与 sha256');
    assert(paths.has(path.normalize(b.path)), 'E_RESULT_SHAPE', `basis 指到材料外：${b.path}`);
  }
  return res;
}

// ---------- 跑一张卡 ----------
export async function runCard(card, { root = '.', baseDir, dry = false, now = new Date() } = {}) {
  const dir = path.resolve(root);
  const base = path.resolve(baseDir ?? dir);
  validateCard(card, { baseDir: base });
  const led = readLedger(dir);
  const plannedCny = Number(card.budget.max_cny);
  const spent = Number(led.actual_cny ?? led.cny ?? 0);
  assert(spent + plannedCny <= DAY_CAP_CNY, 'E_BUDGET_OVER_CAP', `今天已用 ¥${spent.toFixed(2)}，再加 ¥${plannedCny} 会超过日上限 ¥${DAY_CAP_CNY}`);

  const plan = {
    id: card.id,
    provider: card.seat.provider,
    provider_model: card.seat.provider_model,
    budget: { max_tokens: Number(card.budget.max_tokens), max_cny: plannedCny },
    materials: card.materials.map((m) => m.path),
  };
  if (dry) return { dry: true, plan };

  const out = await callModel({
    providerModel: card.seat.provider_model,
    system: SYSTEM,
    user: buildPrompt(card, base),
    maxTokens: Math.min(8000, Number(card.budget.max_tokens)),
    timeoutMs: 180_000,
  });
  const usage = out.usage ?? {};
  const hasUsage = usage.input_tokens !== undefined || usage.prompt_tokens !== undefined || usage.output_tokens !== undefined || usage.completion_tokens !== undefined;
  const tokens = Number(usage.input_tokens ?? usage.prompt_tokens ?? 0) + Number(usage.output_tokens ?? usage.completion_tokens ?? 0);
  const cny = (tokens / 1000) * CNY_PER_1K;
  const exceeded = tokens > plan.budget.max_tokens || cny > plan.budget.max_cny;

  let res = parseResult(out.text);
  let shapeError = null;
  if (!res) shapeError = '模型产出不是合法 JSON';
  else {
    try { checkResultShape(res, card); } catch (e) { shapeError = e.message; }
  }
  if (shapeError) {
    res = {
      conclusion: String(out.text ?? '').slice(0, 2000),
      basis: [],
      unknowns: [`产出形状不合格：${shapeError}`],
      next: '人工看原文或重跑',
    };
  }
  if (!hasUsage) {
    res.unknowns = [...(res.unknowns ?? []), '模型没回 usage：费用按 0 记，这一卡不算通过，需人工核'];
  }
  if (exceeded) {
    res.unknowns = [...(res.unknowns ?? []), `预算用尽：tokens ${tokens} / ${plan.budget.max_tokens}，cny ${cny.toFixed(3)} / ${plan.budget.max_cny}（超了不再续，等人点）`];
  }

  const report = {
    id: card.id,
    seat: card.seat.name,
    conclusion: res.conclusion,
    basis: res.basis ?? [],
    unknowns: res.unknowns ?? [],
    next: res.next ?? '',
    usage: {
      input_tokens: Number(usage.input_tokens ?? usage.prompt_tokens ?? 0),
      output_tokens: Number(usage.output_tokens ?? usage.completion_tokens ?? 0),
      cny: Number(cny.toFixed(4)),
      cny_per_1k: CNY_PER_1K,
      pricing: 'estimate',
      ...(hasUsage ? { verdict: 'ok' } : { missing: true, verdict: 'unverified' }),
    },
    budget: { ...plan.budget, exceeded },
    urgent: Boolean(card.urgent),
    at: now.toISOString(),
  };

  fs.mkdirSync(path.join(dir, REPORT_DIR), { recursive: true });
  const baseName = `${report.id}-${report.seat}`;
  let n = 1;
  let jsonFile = path.join(dir, REPORT_DIR, `${baseName}.json`);
  while (fs.existsSync(jsonFile)) { n += 1; jsonFile = path.join(dir, REPORT_DIR, `${baseName}-v${n}.json`); }
  fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2), 'utf8');
  const mdFile = jsonFile.replace(/\.json$/, '.md');
  fs.writeFileSync(mdFile, [
    `# 工作单 ${report.id} · 席位 ${report.seat}`,
    '',
    `- 时间：${report.at}`,
    `- 预算：tokens ${report.usage.input_tokens + report.usage.output_tokens} / ${report.budget.max_tokens}，cny ${report.usage.cny} / ${report.budget.max_cny}${exceeded ? '（**超了，已停**）' : ''}`,
    `- 卡片：${card.question}`,
    '',
    '## 结论',
    '',
    report.conclusion,
    '',
    '## 依据',
    '',
    ...(report.basis.length ? report.basis.map((b) => `- \`${b.path}\`（${b.sha256.slice(0, 12)}…）${b.lines ? ` 行 ${b.lines}` : ''}`) : ['- （无）']),
    '',
    '## 不确定',
    '',
    ...(report.unknowns.length ? report.unknowns.map((u) => `- ${u}`) : ['- （无）']),
    '',
    '## 下一步',
    '',
    report.next || '（无）',
    '',
  ].join('\n'), 'utf8');

  writeLedger(dir, {
    date: today(),
    planned_cny: Number(((led.planned_cny ?? led.cny ?? 0) + plannedCny).toFixed(4)),
    actual_cny: Number(((led.actual_cny ?? led.cny ?? 0) + cny).toFixed(4)),
    tokens: (led.tokens ?? 0) + tokens,
  });
  return { dry: false, report, jsonFile, mdFile, shapeError };
}

// ---------- 读报告 ----------
export function listReports(root) {
  const d = path.join(path.resolve(root), REPORT_DIR);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .map((f) => {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
        return { file: f, id: j.id, seat: j.seat, urgent: Boolean(j.urgent), at: j.at };
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

export function showReport(root, id) {
  const hit = listReports(root).filter((r) => r.id === id);
  assert(hit.length > 0, 'E_USAGE', `没有这个工作单的报告：${id}`);
  return hit.map((r) => ({ ...r, path: path.join(path.resolve(root), REPORT_DIR, r.file) }));
}
