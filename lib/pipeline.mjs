// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 会商流水线：决策完 → 自动交接审核 → 问题在软件里提 → 关完才准出终稿。
// 状态推进只看磁盘事实（文件在不在、校验过没过），不靠人记。
import fs from 'node:fs';
import { assertActiveSeat } from './providers.mjs';
import { assertAuthor, assertSigner, assertDecisionMaker } from './identity.mjs';
import { prepareSeatArchive, archiveSeats, dismissalHistory } from './seat.mjs';
import { wizardEvidence, dismissalAnchor, closureState, previousDismissals } from './evidence.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  CouncilError, assert, loadCouncil, loadCandidates, readJson, writeJson, sha256File, sha256Bytes, nowStamp, dropRoot, exactKeys, routeClassOf, SNAPSHOT_DIR,
} from './validate.mjs';
import { CONTRACT, RE } from './contract.mjs';
import { loadLocalLines } from './providers.mjs';
import { buildReviewPrompt, buildDispatchPrompt } from './prompts.mjs';

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const has = (dir, f) => fs.existsSync(path.join(dir, f));
export const SEVERITIES = ['high', 'medium', 'low'];
export const ISSUE_STATUSES = ['open', 'closed', 'waived'];

// ---------- 问题（issues） ----------
export function loadIssues(dir) {
  const f = path.join(dir, 'issues.json');
  if (!fs.existsSync(f)) return [];
  const arr = readJson(f);
  assert(Array.isArray(arr), 'E_ISSUE', 'issues.json 必须是数组', {});
  for (const x of arr) {
    exactKeys(x, ['id', 'severity', 'location', 'problem', 'evidence', 'status', 'raised_by', 'at'], 'E_ISSUE', 'issues.json 的条目', ['closed_by', 'note']);
    assert(SEVERITIES.includes(x.severity), 'E_ISSUE', `问题 ${x.id} 的严重度不合法：${x.severity}`, { id: x.id });
    assert(ISSUE_STATUSES.includes(x.status), 'E_ISSUE', `问题 ${x.id} 的状态不合法：${x.status}`, { id: x.id });
  }
  return arr;
}

function saveIssues(dir, arr) {
  writeJson(path.join(dir, 'issues.json'), arr);
  return arr;
}

export function addIssue(dir, { severity, location, problem, evidence, raisedBy }) {
  assert(SEVERITIES.includes(severity), 'E_ISSUE', `severity 只能是 ${SEVERITIES.join(' / ')}`, { severity });
  assert(isText(problem), 'E_ISSUE', 'problem 不能为空（说不出问题就不算问题）', {});
  const author = assertAuthor(raisedBy, { action: '提出问题' });
  const arr = loadIssues(dir);
  const id = `I${String(arr.length + 1).padStart(2, '0')}`;
  arr.push({
    id, severity, location: isText(location) ? location.trim() : '（未给位置）',
    problem: problem.trim(), evidence: isText(evidence) ? evidence.trim() : '（未给证据）',
    status: 'open', raised_by: author, at: nowStamp(),
  });
  saveIssues(dir, arr);
  return { id, total: arr.length };
}

export function closeIssue(dir, { id, note, by }) {
  const author = assertAuthor(by, { action: '关闭问题' });
  const arr = loadIssues(dir);
  const it = arr.find((x) => x.id === id);
  assert(it, 'E_ISSUE', `没有这个问题：${String(id)}`, { id });
  assert(it.status === 'open', 'E_ISSUE', `问题 ${id} 不是 open（现在是 ${it.status}）`, { id, status: it.status });
  it.status = 'closed';
  it.closed_by = author;
  it.note = isText(note) ? note.trim() : '（未写说明）';
  saveIssues(dir, arr);
  return { id, status: 'closed' };
}

// 只有决策人能豁免；豁免必须写理由，且会一直留在终稿里
export function waiveIssue(dir, { id, by, reason }) {
  const decider = assertDecisionMaker(by, { action: '豁免问题', code: 'E_ISSUE' });
  assert(isText(reason), 'E_ISSUE', '豁免必须写理由', {});
  const arr = loadIssues(dir);
  const it = arr.find((x) => x.id === id);
  assert(it, 'E_ISSUE', `没有这个问题：${String(id)}`, { id });
  assert(it.status === 'open', 'E_ISSUE', `问题 ${id} 不是 open（现在是 ${it.status}）`, { id, status: it.status });
  it.status = 'waived';
  it.closed_by = decider;
  it.note = reason.trim();
  saveIssues(dir, arr);
  return { id, status: 'waived' };
}

// ---------- 审核席 ----------
function reviewMetaPath(dir) { return path.join(dir, 'review.json'); }

export function loadReviewMeta(dir) {
  const f = reviewMetaPath(dir);
  return fs.existsSync(f) ? readJson(f) : null;
}

// 审核席独立性（规格 v1.11 / I04）：只换路由、底层同一个模型 = 同模型复核。
// 这里按「模型名本体」比：`relay/model-x` 与 `vendor-a/model-x` 是同一个模型，前缀（供应商/线路）不参与比较。
const modelBase = (m) => String(m ?? '').split('/').pop().trim().toLowerCase();

export function sameModelSeats(C, model) {
  const b = modelBase(model);
  if (!b) return [];
  return C.packet.seats.filter((s) => {
    const resolved = C.roster?.seats?.[s.seat];
    return modelBase(s.provider_model) === b || modelBase(s.model_key) === b || modelBase(resolved?.provider_model) === b;
  }).map((s) => s.seat);
}

// 审核席的输入：把材料拼成一段给席位看的文字（席位没有读能力）
// 导出：触发器 E3 直调模型时复用同一份拼装，保证「人开的审核席」和「自动开的审核席」看到的一样。
export function reviewMaterials(dir) {
  const C = loadCouncil(dir);
  const cands = loadCandidates(dir);
  const voteLines = [];
  for (const s of C.packet.seats) {
    const f = path.join(dir, 'votes', `${s.seat}.json`);
    if (!fs.existsSync(f)) {
      const errF = path.join(dir, 'raw', `${s.seat}.error.txt`);
      const err = fs.existsSync(errF) ? fs.readFileSync(errF, 'utf8').trim().split(/\r?\n/).pop() : '';
      voteLines.push(`- 席「${s.seat}」（${s.standing ? '常驻' : '外席'}）：没有选票${err ? `；失败记录：${err}` : ''}`);
      continue;
    }
    const b = readJson(f);
    voteLines.push(`- 席「${s.seat}」（${s.standing ? '常驻' : '外席'}），preferred=${b.preferred}${b.unresolved_fatal_objection ? '，有未决致命异议' : ''}`);
    for (const v of b.votes) {
      const refs = (v.evidence ?? []).map((e) => `${e.kind}:${e.ref}`).join('；') || '（无证据 → 作废）';
      voteLines.push(`    · ${v.candidate_id} ${v.recommend ? '赞成' : '反对'}｜理由：${v.reason}｜推翻条件：${v.falsifier}｜证据：${refs}`);
    }
  }
  const conclFile = path.join(dir, 'conclusion.md');
  return {
    packet: C.packetText,
    candidates: cands.candidates.map((c) => `- ${c.candidate_id} · ${c.title}：${c.summary}`).join('\n') + (cands.note ? `\n（主席说明：${cands.note}）` : ''),
    votes: voteLines.join('\n'),
    conclusion: fs.existsSync(conclFile) ? fs.readFileSync(conclFile, 'utf8') : '（还没有 conclusion.md：先 tally）',
  };
}

// Hash the exact files behind the view as well as the rendered text. A line
// ending, discarded vote field, or changed candidate must not disappear when
// reviewMaterials parses JSON. No response can supply its own binding.
function reviewFiles(dir) {
  const C = loadCouncil(dir);
  const names = ['packet.md', 'roster.json', 'candidates.json', 'conclusion.md', 'conclusion.json', 'tally.json'];
  if (has(dir, SNAPSHOT_DIR + '/index.json')) names.push(SNAPSHOT_DIR + '/index.json');
  for (const { seat } of C.packet.seats) {
    const ballot = 'votes/' + seat + '.json';
    names.push(has(dir, ballot) ? ballot : 'raw/' + seat + '.error.txt');
  }
  return Object.fromEntries(names.map(f => [f, f.startsWith('raw/') && !has(dir, f) ? null :
    sha256File(path.join(dir, f))]));
}

export function snapshotReview(dir) {
  const files = reviewFiles(dir);
  const materials = reviewMaterials(dir);
  assert(JSON.stringify(files) === JSON.stringify(reviewFiles(dir)), 'E_SHA_MISMATCH',
    '准备审核时材料发生变化，请核实后重新开席');
  return { materials, binding: {
    conclusion_sha256: files['conclusion.json'],
    tally_sha256: files['tally.json'],
    materials_sha256: sha256Bytes(JSON.stringify([files, materials])),
  } };
}

// Trigger-created seats must retain all three hashes. A legacy manual
// review only recorded conclusion and tally, so the absence of both
// materials fields cannot be used to infer that the seat was manual.
export function triggerSeat(meta, seat) {
  return !!seat && (seat.opened_by === 'trigger' || seat.outPath === '（触发器直调）' ||
    (meta?.opened_by === 'trigger' && meta.seats?.[0]?.name === seat.name));
}

export function checkReviewBinding(seat, current, { allowLegacy = false } = {}) {
  assert(seat?.tally_sha256 === current.tally_sha256 &&
    seat?.conclusion_sha256 === current.conclusion_sha256 &&
    ((allowLegacy && seat.materials_sha256 === undefined) || seat.materials_sha256 === current.materials_sha256),
  'E_SHA_MISMATCH', '审核期间材料或原有摘要发生变化，请核实后重新开席');
}

export function assertReviewRoute(C, model) {
  assertActiveSeat(model);
  const cls = routeClassOf(model, loadLocalLines()._routePrefixes ?? {});
  assert(cls !== null, 'E_ROUTE_UNKNOWN', '审核模型「' + model + '」的线路类别未知，须明确声明线路类别', { model });
  assert(CONTRACT.allowedRoutes[C.packet.privacy].includes(cls), 'E_ROUTE_PRIVACY',
    'privacy=' + C.packet.privacy + ' 不允许审核席走 ' + cls + '，审核材料与议题包同等敏感',
    { privacy: C.packet.privacy, route: cls, model });
}

// 开审核席：写席位定义 + 调度提示词，记下期望的输出文件
export function openReview(dir, { agentsDir, model, name, thought = 'high', mode = 'host' } = {}) {
  const C = loadCouncil(dir);
  assert(has(dir, 'tally.json'), 'E_NOT_TALLIED', '还没计票：先 tally 再审核', {});
  assert(isText(model), 'E_USAGE', '审核席必须给 --model（换线路的审核模型 id，例如 relay/another-model）', {});
  // 审核席拿到的材料与作答席同等敏感，隔离要求也一致（U14）：本机档 + 宿主没声明路径限制 → 拒开
  const iso = C.host.isolation ?? { mode: 'host', path_restriction: false };
  assert(!(mode === 'host' && C.packet.privacy === '本机' && iso.path_restriction !== true), 'E_ISOLATION',
    '本机场次的审核席要一席一目录 + 路径限制，但 host.json 没声明宿主支持：改用 `review --mode direct`（脚本直调、脚本落盘），或在 host.json 的 isolation.path_restriction 里声明宿主能力', {});
  assertReviewRoute(C, model);
  const meta0 = loadReviewMeta(dir) ?? { seats: [] };
  const index = meta0.seats.length + 1;
  const seatName = isText(name) ? name : `review-${index}`;
  // 显示名会拼进文件路径（<agents>/<agentType>.md、raw/review-<name>.txt）：不校验就能 ../ 越界（R2G-2-10）
  assert(RE.agentName.test(seatName), 'E_USAGE', `审核席名不合法（只许字母数字、-、_）：${seatName}`, { name: seatName });
  assert(!meta0.seats.some((s) => s.name === seatName), 'E_EXISTS', `审核席「${seatName}」已经开过`, { name: seatName });

  const host = C.host;
  const drop = path.join(dropRoot(), host.drop);
  // 与 seat 同样的处理：drop 目录可能被系统清理掉，重建即可（真没冻结完的场次在 loadCouncil 就挂了）
  try { fs.mkdirSync(drop, { recursive: true }); } catch { /* 建不出来按原错误报 */ }
  assert(fs.existsSync(drop), 'E_NO_COUNCIL', 'drop 目录不存在（这场没有 freeze 完）', {});
  const out = `review-${index}-${crypto.randomBytes(5).toString('hex')}.out`;
  const outPath = path.join(drop, out);
  const agentType = `cs-${C.packet.id}-review-${index}`;
  const body = buildReviewPrompt({
    packet: C.packet, packetSha256: C.packetSha256,
    review: { index, name: seatName },
    materials: reviewMaterials(dir),
    outPath, direct: mode === 'direct',   // 直调：提示词里不提路径、不提「写文件」
  });
  const text = '---\n'
    + `name: ${agentType}\n`
    + `description: "会商台审核席 ${seatName}（${C.packet.id}）。只写不读；由 council.mjs 生成，勿手改。"\n`
    + `model: ${model}\n`
    + `thoughtLevel: ${thought}\n`
    + 'tools: [Write]\n'
    + '---\n'
    + body;
  const agents = path.resolve(process.cwd(), isText(agentsDir) ? agentsDir : (host.agents_dir ?? '.zcode/agents'));
  const file = path.join(agents, `${agentType}.md`);
  const dispatchFile = path.join(dir, 'dispatch-review.md');
  if (mode !== 'direct') {
    // 宿主席位：写席位定义 + 调度词。direct 模式不写——模型只被脚本调用，没有文件系统可碰。
    fs.mkdirSync(agents, { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
    host.seat_dirs = { ...host.seat_dirs, [agentType]: agents };
    writeJson(path.join(dir, 'host.json'), host);
    fs.writeFileSync(dispatchFile, buildDispatchPrompt({
      id: C.packet.id, label: `审核（第 ${index} 位）`, agents: [{ seat: seatName, name: agentType }],
    }), 'utf8');
  } else {
    // 只登记「这次是 direct 跑的」，不动 path_restriction 声明（那是宿主能力，只能由人声明，R3-1）
    const runs = (C.host.isolation && typeof C.host.isolation === 'object' && C.host.isolation.runs && typeof C.host.isolation.runs === 'object')
      ? C.host.isolation.runs : {};
    C.host.isolation = {
      mode: 'direct',
      path_restriction: C.host.isolation?.path_restriction === true,
      runs: { ...runs, [`review-${index}`]: { [seatName]: 'direct' } },
      note: '本轮由脚本直调、脚本落盘：模型没有文件系统',
    };
    writeJson(path.join(dir, 'host.json'), C.host);
  }

  // 独立性在开席时就记下来（规格 v1.11）：同模型复核仍可提意见，但不能当独立审核用。
  const clash = sameModelSeats(C, model);
  // 材料绑定也在开席时记：审核人看到的是「这一份」结论与明细。收卷时只复制、并与当前值比对；
  // 开席后补票重算 → 收卷直接拒，免得把没审过的新结论绑成已审（FIX-1）。
  const meta = {
    seats: [...meta0.seats, {
      name: seatName, agentType, model, out, outPath,
      same_model: clash.length > 0, same_model_seats: clash,
      conclusion_sha256: sha256File(path.join(dir, 'conclusion.json')),
      tally_sha256: sha256File(path.join(dir, 'tally.json')),
    }],
    dispatchFile, opened_at: nowStamp(),
  };
  writeJson(reviewMetaPath(dir), meta);
  return { seat: seatName, agentType, file, outPath, dispatchFile, body, mode, same_model: clash.length > 0, same_model_seats: clash };
}

function reviewIssuesMatch(record, ids) {
  const keys = record?.issue_ids;
  return Array.isArray(keys) && keys.every(id => isText(id) && ids.has(id)) &&
    (record.verdict === 'pass' || (record.verdict === 'fail' && keys.length > 0));
}

// The wizard cites an actual issue list on its review sheet. A clean review
// used to leave no file for it. Never overwrite an existing ledger, or infer
// that prior issues disappeared just because a file went missing.
function ensureReviewIssues(dir, meta) {
  const file = path.join(dir, 'issues.json');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  assert(!stat || stat.isFile(), 'E_ISSUE', '问题清单不是普通文件，请先核查原件', {});
  const list = loadIssues(dir);
  const ids = new Set(list.map(issue => issue.id));
  for (const seat of meta.seats) {
    assert(isText(seat?.name) && RE.agentName.test(seat.name), 'E_ISSUE', '审核席登记无法核对', {});
    const record = path.join(dir, 'reviews', seat.name + '.json');
    if (!fs.existsSync(record)) continue;
    const old = readJson(record);
    assert(reviewIssuesMatch(old, ids), 'E_ISSUE',
      '以往审核记录与问题清单不符，请先核对原件，不会自动补写空清单', { name: seat.name });
  }
  if (!stat) fs.writeFileSync(file, '[]\n', { flag: 'wx' });
}

// 收审核结果：解析 JSON、把 issue 追加进 issues.json、留原文。
// 先完整校验、后落盘：原文在解析成功之前不许覆盖上一份（R2G-2-5 的审核半边）。
// Automated reviews must have exactly one answer. Never add a partial issue
// list or treat a copied example as review evidence.
function verifyAutoReview(obj, name, before, after) {
  const requireValue = (ok, reason) => assert(ok, 'E_ISSUE', reason, {});
  const shape = (item, fields) => item && typeof item === 'object' && !Array.isArray(item) &&
    Object.keys(item).length === fields.length && fields.every(k => Object.hasOwn(item, k));
  requireValue((!before && !after) || (/^```(?:json)?$/i.test(before) && after === '```'),
    '自动审核必须只交一份 JSON 答卷');
  requireValue(shape(obj, ['reviewer', 'verdict', 'issues']) && obj.reviewer === name,
    '审核席名或答卷字段与本次请求不一致');
  const keys = ['severity', 'location', 'problem', 'evidence'];
  for (const it of obj.issues) {
    requireValue(shape(it, keys) && keys.every(k => isText(it[k])),
      '自动审核须写明严重度、位置、问题和证据');
    requireValue(it.problem.trim() !== '一句话说清问题' && it.evidence.trim() !== '材料里的原文或行号',
      '审核问题或证据仍是示例文字，不能登记为实际问题');
    requireValue(obj.verdict !== 'pass' || !['high', 'medium'].includes(it.severity),
      '存在高、中严重度问题，审核结论不能为通过');
  }
}

export function collectReview(dir, { name, from, strictLocal = false, strictAuto = false, expectedMetaSha }) {
  const meta = loadReviewMeta(dir);
  if (expectedMetaSha) assert(sha256File(reviewMetaPath(dir)) === expectedMetaSha, 'E_SHA_MISMATCH', '开席记录已经变化');
  assert(meta, 'E_NOT_REVIEWED', '这场还没开过审核席', {});
  const seat = meta.seats.find((s) => s.name === name);
  assert(seat, 'E_USAGE', `没有这个审核席：${String(name)}`, { have: meta.seats.map((s) => s.name) });
  const triggered = strictAuto || triggerSeat(meta, seat);
  const automated = strictLocal || triggered;
  const src = from ? path.resolve(from) : seat.outPath;
  assert(fs.existsSync(src), 'E_NO_RAW', `收不到审核结果：${path.basename(src)} 不存在`, {});
  const rawBytes = fs.readFileSync(src);
  const raw = rawBytes.toString('utf8');

  // 从原文里取第一个 JSON 对象
  const start = raw.indexOf('{');
  assert(start >= 0, 'E_PARSE', '审核结果里没有 JSON 对象', {});
  let depth = 0;
  let end = -1;
  let inStr = false;
  let esc = false;
  for (let i = start; i < raw.length; i++) {
    const c = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  assert(end > 0, 'E_PARSE', '审核结果的 JSON 没有闭合', {});
  let obj;
  try {
    obj = JSON.parse(raw.slice(start, end + 1));
  } catch (e) {
    if (automated) throw new CouncilError('E_PARSE', '自动审核结果不是合法 JSON', {});
    throw new CouncilError('E_PARSE', `审核结果不是合法 JSON：${e.message}`, {});
  }
  assert(['pass', 'fail'].includes(obj.verdict), 'E_ISSUE', 'verdict 只能是 pass / fail', { got: obj.verdict });
  assert(Array.isArray(obj.issues), 'E_ISSUE', 'issues 必须是数组（没有就写 []）', {});
  if (automated) verifyAutoReview(obj, name, raw.slice(0, start).trim(), raw.slice(end + 1).trim());
  // 判 fail 又说不出问题在哪 = 空否决：门禁没法核，直接拒收（R2G-2-4 的收集半边）
  assert(!(obj.verdict === 'fail' && obj.issues.length === 0), 'E_ISSUE',
    '审核判了 fail 但一条问题都没给：要么把问题列出来（severity/location/problem/evidence），要么改 verdict 为 pass', {});

  // 材料绑定：审核人拿到的是开席时那一份结论/明细。开席之后它们变过（补票、重算）→ 拒收，重开审核席（FIX-1）。
  const nowConclusion = sha256File(path.join(dir, 'conclusion.json'));
  const nowTally = sha256File(path.join(dir, 'tally.json'));
  assert(seat.conclusion_sha256 === nowConclusion, 'E_SHA_MISMATCH',
    '审核席开席之后结论变过（重算或补票）：这份交卷对不上它该审的结论，拒收；重新 tally 后重开审核席', {});
  assert(seat.tally_sha256 === nowTally, 'E_SHA_MISMATCH',
    '审核席开席之后明细变过：这份交卷对不上它该审的明细，拒收；重开审核席', {});

  if (automated || seat.materials_sha256 !== undefined) {
    checkReviewBinding(seat, snapshotReview(dir).binding, { allowLegacy: !triggered });
  }

  // 先把所有问题校验完，再统一入库：中途一条不合法时，issues.json 不许留下半批（FIX-9）
  for (const it of obj.issues) {
    assert(it !== null && typeof it === 'object' && !Array.isArray(it), 'E_ISSUE', '审核问题必须是对象', { got: typeof it });
    assert(SEVERITIES.includes(it.severity) && isText(it.problem), 'E_ISSUE',
      `审核问题不合法（severity 只能是 ${SEVERITIES.join('/')}，problem 不能空）`, { got: it.severity });
  }
  ensureReviewIssues(dir, meta);
  const added = [];
  for (const it of obj.issues) {
    const r = addIssue(dir, {
      severity: it.severity, location: it.location, problem: it.problem, evidence: it.evidence,
      raisedBy: `审核席 ${name}`,
    });
    added.push(r.id);
  }
  // 记录里的绑定哈希 = 开席时记的那两个（与当前值已经比对过一致）
  const record = {
    reviewer: name, model: seat.model, verdict: obj.verdict, issue_ids: added, at: nowStamp(),
    conclusion_sha256: seat.conclusion_sha256,
    tally_sha256: seat.tally_sha256,
    ...(seat.materials_sha256 ? { materials_sha256: seat.materials_sha256 } : {}),
  };
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'raw', `review-${name}.txt`), rawBytes);
  fs.mkdirSync(path.join(dir, 'reviews'), { recursive: true });
  writeJson(path.join(dir, 'reviews', `${name}.json`), record);
  return { seat: name, verdict: obj.verdict, issues: added, record };
}

// 记审核席失败：direct 调模型/收卷出错时自动记，宿主席确定不会交卷时由人 --abandon 记。
// 只认第一条（已有 failed 不覆盖）；已经交卷的不能再记失败。
export function failReview(dir, { name, reason, by } = {}) {
  const meta = loadReviewMeta(dir);
  assert(meta, 'E_NOT_REVIEWED', '这场还没开过审核席', {});
  const seat = meta.seats.find((s) => s.name === name);
  assert(seat, 'E_USAGE', `没有这个审核席：${String(name)}`, { have: meta.seats.map((s) => s.name) });
  assert(isText(reason), 'E_USAGE', '记审核席失败要写清原因', {});
  assert(!has(dir, path.join('reviews', `${name}.json`)), 'E_ALREADY', `审核席「${name}」已经交过卷，不能再记失败`, { name });
  if (seat.failed) return { seat: name, failed: seat.failed, already: true };
  seat.failed = { at: nowStamp(), reason: reason.trim(), by: isText(by) ? by.trim() : null };
  writeJson(reviewMetaPath(dir), meta);
  return { seat: name, failed: seat.failed, already: false };
}

// ---------- 流水线状态 ----------
function standingSeats(C) { return C.packet.seats.filter((s) => s.standing).map((s) => s.seat); }

// 失败记录要按轮次对：error.txt 是跨轮共用的追加日志，不能「第 1 轮失败过」就算第 2 轮交了卷（R2G-2-8）
function failedInRound(dir, seat, round) {
  const f = path.join(dir, 'raw', `${seat}.error.txt`);
  if (!fs.existsSync(f)) return false;
  try {
    return fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim())
      .some((l) => { try { return Number(JSON.parse(l).round) === round; } catch { return false; } });
  } catch { return false; }
}

function seatAnswered(dir, seat, round) {
  return fs.existsSync(path.join(dir, 'raw', `${seat}.r${round}.txt`))
    || failedInRound(dir, seat, round)
    || fs.existsSync(path.join(dir, 'votes', `${seat}.json`));
}

export function stageOf(dir) {
  const C = loadCouncil(dir);
  const R = C.packet.rounds;
  const standing = standingSeats(C);
  const stages = [];

  const round1Done = R === 1 ? true : C.packet.seats.every((s) => seatAnswered(dir, s.seat, 1));
  stages.push({ key: 'round1', label: R === 1 ? '第 1 轮（无）' : '第 1 轮盲答收齐', done: round1Done });

  // rounds=3：第 2 轮是质证轮（看别人第 1 轮立场的匿名版，仍然只写不读）
  if (R === 3) {
    const crossDone = standing.every((s) => fs.existsSync(path.join(dir, 'raw', `${s}.r2.txt`))
      || fs.existsSync(path.join(dir, 'raw', `${s}.error.txt`)));
    stages.push({ key: 'cross', label: '质证轮（第 2 轮）收齐常驻席', done: crossDone });
  }

  const candsDone = has(dir, 'candidates.json');
  stages.push({ key: 'candidates', label: '候选表 candidates.json', done: candsDone });

  const round2Done = standing.every((s) => fs.existsSync(path.join(dir, 'votes', `${s}.json`)) || fs.existsSync(path.join(dir, 'raw', `${s}.error.txt`)));
  stages.push({ key: 'round2', label: `投票轮（${R}）收齐常驻席`, done: round2Done });

  const tallied = has(dir, 'tally.json') && has(dir, 'conclusion.json');
  stages.push({ key: 'tallied', label: '计票出结论', done: tallied });

  const meta = loadReviewMeta(dir);
  const reviewSeats = meta?.seats ?? [];
  const delivered = reviewSeats.filter((s) => has(dir, path.join('reviews', `${s.name}.json`)));
  const undelivered = reviewSeats.filter((s) => !has(dir, path.join('reviews', `${s.name}.json`)));
  const failedReviews = undelivered.filter((s) => Boolean(s.failed));
  const waitingReviews = undelivered.filter((s) => !s.failed);
  const pendingReviews = undelivered.map((s) => s.name);
  const reviewed = !!(meta && reviewSeats.length && waitingReviews.length === 0 && delivered.length > 0);
  // 独立性按模型本体重算（规格 v1.11 / I04）：老场次 review.json 里没记 same_model 也能判。
  const clashOf = (s) => (Array.isArray(s.same_model_seats) ? s.same_model_seats : sameModelSeats(C, s.model));
  const sameModelReviews = delivered.filter((s) => clashOf(s).length > 0).map((s) => ({ name: s.name, model: s.model, seats: clashOf(s) }));
  const independentReviewed = delivered.some((s) => clashOf(s).length === 0);
  const reviewedBase = reviewed ? (independentReviewed ? '审核席交卷（独立）' : '审核席交卷（同模型复核）') : '审核席交卷';
  const failedNote = failedReviews.length ? `；${failedReviews.length} 位没交卷，已记失败` : '';
  stages.push({
    key: 'reviewed',
    label: `${reviewedBase}${failedNote}`,
    done: reviewed,
  });
  stages.push({ key: 'independent_review', label: independentReviewed ? '独立审核（与作答席不同模型）' : '独立审核（还没有，需换模型）', done: independentReviewed });

  // 审核结论本身也要过门（R2G-2-3 / R2G-2-4）：独立审核必须「对当前结论」有效——
  // pass；或 fail 且它提的每条问题都已关/豁免（fail 的价值就在问题清单里，问题清零即视为已处置）。
  // 空的 fail（不给问题）在 collectReview 就拒收，进不了这里。对着旧结论做的审核一律不算。
  const conclusionSha = tallied ? sha256File(path.join(dir, 'conclusion.json')) : null;
  const independentSeats = delivered.filter((s) => clashOf(s).length === 0);
  const readRecord = (name) => { try { return readJson(path.join(dir, 'reviews', `${name}.json`)); } catch { return null; } };
  const reviewIssues = tallied ? loadIssues(dir) : [];
  const tallySha = tallied ? sha256File(path.join(dir, 'tally.json')) : null;
  let currentMaterials;
  const reviewOk = (r, registered) => {
    if (!r) return false;
    // 绑定哈希缺失 = 旧版本记录（或手改过）：对任何结论都「有效」，等于门禁没上锁。fail-closed：要求重审（FIX-12）
    if (!r.conclusion_sha256 || !r.tally_sha256) return false;
    if (r.conclusion_sha256 !== conclusionSha) return false;
    // tally.json 里有 generated_at：重新计票（哪怕结论字节不变）也视为「审核之后又算过」，要重审
    if (r.tally_sha256 !== tallySha) return false;
    if (triggerSeat(meta, registered) || registered?.materials_sha256 !== undefined || r.materials_sha256 !== undefined) {
      if (!registered || registered.name !== r.reviewer || registered.model !== r.model ||
          registered.materials_sha256 !== r.materials_sha256 ||
          registered.tally_sha256 !== r.tally_sha256 || registered.conclusion_sha256 !== r.conclusion_sha256) return false;
      try { currentMaterials ??= snapshotReview(dir).binding.materials_sha256; }
      catch { return false; }
      if (r.materials_sha256 !== currentMaterials) return false;
    }
    if (r.verdict === 'pass') return true;
    if (r.verdict !== 'fail') return false;
    // fail 的审核：它提的每条问题（含低危）都要关/豁免，才算「已处置」
    return (r.issue_ids ?? []).every((id) => {
      const it = reviewIssues.find((x) => x.id === id);
      return it && it.status !== 'open';
    });
  };
  const issueIds = new Set(reviewIssues.map(issue => issue.id));
  // A second clean verdict must not mask a missing earlier finding.
  const issuesMatch = delivered.every(s => reviewIssuesMatch(readRecord(s.name), issueIds));
  const freshIndependentPass = issuesMatch && independentSeats.some((s) => reviewOk(readRecord(s.name), s));
  const failedIndependentReviews = independentSeats.filter((s) => readRecord(s.name)?.verdict === 'fail')
    .map((s) => ({ name: s.name, model: s.model }));
  stages.push({
    key: 'review_verdict',
    label: !issuesMatch ? '审核记录与问题清单不符，先核对原件' : !independentReviewed ? '独立审核结论（还没有独立审核）'
      : freshIndependentPass ? '独立审核已处置（pass 或问题全关，且对当前结论）'
        : '独立审核没有对当前结论的有效放行：处置问题后重审，或换审核席',
    done: freshIndependentPass,
  });

  const issues = reviewIssues;
  const open = issues.filter((x) => x.status === 'open');
  // 没有独立审核时，同模型复核提的问题只作参考、不卡门（规格 v1.11 / I04）；有了独立审核就按普通问题算。
  const sameModelNames = new Set(sameModelReviews.map((x) => x.name));
  const referenceOnly = independentReviewed ? [] : open.filter((x) => [...sameModelNames].some((n) => String(x.raised_by ?? '').includes(n)));
  const blocking = open.filter((x) => x.severity !== 'low' && !referenceOnly.includes(x));
  stages.push({
    key: 'issues',
    label: `问题清零（未关 ${open.length} 条，其中高/中 ${blocking.length} 条${referenceOnly.length ? `；同模型复核的 ${referenceOnly.length} 条只作参考、不卡门` : ''}）`,
    done: blocking.length === 0,
  });

  stages.push({ key: 'finalized', label: '终稿已提交 final/', done: has(dir, path.join('final', 'manifest.json')) });
  const sealed = isSealed(dir);
  stages.push({ key: 'sealed', label: sealed ? '已封存（中止，留待以后）' : '未封存', done: sealed });

  return {
    dir, stages, issues, open, blocking, referenceOnly, reviewMeta: meta, sealed,
    reviewed, independentReviewed, sameModelReviews, reviewPassed: freshIndependentPass, issuesMatch, failedIndependentReviews,
    pendingReviews,
    conclusion: tallied ? readJson(path.join(dir, 'conclusion.json')) : null,
  };
}

// ---------- 封存 ----------
// 会商暂时中止、留待以后：不改结论、不销问题，只记一笔「为什么停、谁停的」。
export function sealCouncil(dir, { note, by } = {}) {
  assert(isText(note), 'E_USAGE', '封存必须写 --note：为什么中止、什么时候再拿出来', {});
  const signer = assertSigner(by, { action: '封存' });
  const file = path.join(dir, 'sealed.json');
  assert(!fs.existsSync(file), 'E_EXISTS', '这场已经封存过了', {});
  writeJson(file, { at: nowStamp(), by: signer, note: note.trim() });
  return readJson(file);
}

export function isSealed(dir) { return fs.existsSync(path.join(dir, 'sealed.json')); }

// ---------- 终稿 ----------
function copyInto(dir, relFrom, finalDir) {
  const src = path.join(dir, relFrom);
  if (!fs.existsSync(src)) return null;
  const dst = path.join(finalDir, relFrom);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return relFrom;
}

// 兼容旧场次。先核实记录，再替换旧终稿，归档的内容使用同一份字节。
function freezeEvidence(dir, packetSha256) {
  const file = path.join(dir, 'freeze.json');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  assert(stat.isFile() && stat.nlink === 1, 'E_FINAL', '冻结记录必须是独立文件', {});
  const bytes = fs.readFileSync(file);
  let record;
  try {
    record = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new CouncilError('E_FINAL', '冻结记录不是有效 JSON', {});
  }
  exactKeys(record, ['by', 'at', 'packet_sha256', 'unverified_identity'], 'E_FINAL', '冻结记录');
  assert(record.unverified_identity === true && record.packet_sha256 === packetSha256 &&
    isText(record.at) && Number.isFinite(Date.parse(record.at)), 'E_FINAL', '冻结记录与议题包不符或时间无效', {});
  if (record.by !== null) {
    const signer = assertSigner(record.by, { action: '冻结', code: 'E_FINAL' });
    assert(record.by === signer, 'E_FINAL', '冻结记录中的署名格式异常', {});
  }
  return bytes;
}

export function finalize(dir) {
  const st = stageOf(dir);
  assert(!st.sealed, 'E_SEALED', '这场已封存：封存的场次不再出终稿（要出先删 sealed.json，由决策人定）', {});
  assert(st.stages.find((s) => s.key === 'tallied').done, 'E_NOT_TALLIED', '还没计票：先 tally', {});
  if (!st.stages.find((s) => s.key === 'reviewed').done) {
    const seats = st.reviewMeta?.seats ?? [];
    const waiting = seats.filter((s) => !has(dir, path.join('reviews', `${s.name}.json`)) && !s.failed);
    const failed = seats.filter((s) => !has(dir, path.join('reviews', `${s.name}.json`)) && s.failed);
    const parts = [];
    if (waiting.length) parts.push(`还在等：${waiting.map((s) => s.name).join('、')}`);
    if (failed.length) parts.push(`已记失败：${failed.map((s) => `${s.name}（${s.failed.reason}）`).join('；')}`);
    const msg = parts.length
      ? `审核还没交接完（${parts.join('；')}）。下一步：再开一位审核席并收结果；宿主席确定不会交卷就 \`review --abandon <名> --reason "…"\``
      : '审核还没交接完：先 review 开审核席并收结果';
    throw new CouncilError('E_NOT_REVIEWED', msg, {
      pending: st.pendingReviews,
      waiting: waiting.map((s) => s.name),
      failed: failed.map((s) => ({ name: s.name, reason: s.failed.reason })),
    });
  }
  // 规格 v1.11（I04）：审核席须与作答席不同模型；只换路由的同模型复核不能当独立审核。
  assert(st.independentReviewed, 'E_REVIEW_SAME_MODEL',
    `审核席与作答席同模型（${st.sameModelReviews.map((x) => `${x.name}=${x.model} 撞 ${x.seats.join('/')}`).join('；')}）：同模型复核不算独立审核，不能出终稿。换一个不同模型的审核席再收一次。`,
    { same_model_reviews: st.sameModelReviews });
  // 先报「问题没关」（E_ISSUES_OPEN 最具体、最可操作）；问题清零后，再看审核结论对当前结论是否有效
  if (st.blocking.length) {
    throw new CouncilError('E_ISSUES_OPEN', `还有 ${st.blocking.length} 条高/中问题没关，不能提交终稿：${st.blocking.map((x) => x.id).join('、')}`, {
      open: st.blocking.map((x) => ({ id: x.id, severity: x.severity, problem: x.problem })),
      hint: '关掉用 `issue --close I01 --note "..."`；决策人可 `--waive I01 --by 裁定员 --reason "..."`',
    });
  }
  // 独立审核必须「对当前结论」有效：pass，或 fail 且其问题（含低危）全部关闭/豁免（R2G-2-4；空 fail 在收集时已拒）
  assert(st.issuesMatch, 'E_REVIEW_FAIL', '审核记录与问题清单不符，请核对原审核记录及问题编号', {});
  assert(st.reviewPassed, 'E_REVIEW_FAIL',
    '独立审核没有「对当前结论」的有效放行：要么它提的问题（含低危）还有没关的（issue --close / 决策人 --waive），要么结论/明细在审核之后变过（重审），要么这是旧版本记录没有绑定哈希（重审）',
    { failed_independent_reviews: st.failedIndependentReviews });

  const C = loadCouncil(dir);
  // 计票之后的输入绑定：票面/候选/roster/包任一在 tally 之后变过，旧结论就不再对应当前输入，先重计再出终稿（R2G-2-3 / FIX-2）
  const tallyDetail = readJson(path.join(dir, 'tally.json'));
  const inputs = tallyDetail?.inputs ?? null;
  assert(inputs, 'E_FINAL', '这份 tally.json 没有计票输入快照（旧版本计过票）：先重新 tally 再 finalize', {});
  {
    const nowVotes = {};
    for (const s of C.packet.seats) {
      const f = path.join(dir, 'votes', `${s.seat}.json`);
      if (fs.existsSync(f)) nowVotes[s.seat] = sha256File(f);
    }
    const nowResp = {};
    for (const s of C.packet.seats) {
      const f = path.join(dir, 'responses', `${s.seat}.json`);
      if (fs.existsSync(f)) nowResp[s.seat] = sha256File(f);
    }
    const voteDrift = [
      ...Object.keys(nowVotes).filter((k) => inputs.votes[k] !== nowVotes[k]),
      ...Object.keys(inputs.votes).filter((k) => !(k in nowVotes)),
    ];
    const respDrift = [
      ...Object.keys(nowResp).filter((k) => (inputs.responses ?? {})[k] !== nowResp[k]),
      ...Object.keys(inputs.responses ?? {}).filter((k) => !(k in nowResp)),
    ];
    const fileDrift = [
      ['packet.md', inputs.packet],
      ['roster.json', inputs.roster],
      ['candidates.json', inputs.candidates],
    ].filter(([rel, want]) => sha256File(path.join(dir, rel)) !== want).map(([rel]) => rel);
    // 证据快照索引也算输入：被删、被重拍都会让结论对不上（R4-1）
    {
      const snapIdx = path.join(dir, SNAPSHOT_DIR, 'index.json');
      const nowSnap = fs.existsSync(snapIdx) ? sha256File(snapIdx) : null;
      if (inputs.evidence_index === undefined) {
        // 1.26.0 及更早计的票没有这个字段：不是被改过，是版本升级（R4F-7）
        fileDrift.push(`${SNAPSHOT_DIR}/index.json（这份 tally.json 是旧版本计的票，没有绑定快照）`);
      } else if ((inputs.evidence_index ?? null) !== nowSnap) {
        fileDrift.push(`${SNAPSHOT_DIR}/index.json`);
      }
    }
    // rulings / substitutions 也进结论：tally 之后改它们，同样要求重新计票（FIX2-1）
    for (const rel of ['rulings.json', 'substitutions.json']) {
      const p = path.join(dir, rel);
      const now = fs.existsSync(p) ? sha256File(p) : null;
      if ((inputs[rel.replace('.json', '')] ?? null) !== now) fileDrift.push(rel);
    }
    const drift = [
      ...voteDrift.map((k) => `votes/${k}.json`),
      ...respDrift.map((k) => `responses/${k}.json`),
      ...fileDrift,
    ];
    assert(drift.length === 0, 'E_FINAL',
      `计票之后输入有变动（${drift.join('、')}）：conclusion.json 已经不对应当前输入。重新 tally（结论变了还要重审），再 finalize`,
      { drift, recorded_at: tallyDetail.generated_at });
  }
  const frozen = freezeEvidence(dir, C.packetSha256);
  const seatPlan = prepareSeatArchive(dir);
  const wizardFiles = wizardEvidence(dir, C.packetSha256);
  const history = dismissalHistory(dir);
  if (history.length && fs.existsSync(path.join(dir, 'final', 'manifest.json'))) {
    closureState(dir, history);
  }
  const anchor = dismissalAnchor(history);
  if (history.length) wizardFiles.push(['dismissed.json', previousDismissals(history, seatPlan)]);
  const finalDir = path.join(dir, 'final');
  fs.rmSync(finalDir, { recursive: true, force: true });
  fs.mkdirSync(finalDir, { recursive: true });

  // 原文可能有多份尝试（投票轮重投，raw/<席>.r<N>.aK.txt）：全部归档，第一次交了什么也要能查
  const rawAttempts = (seat, round) => {
    const out = [];
    const legacy = `raw/${seat}.r${round}.txt`;
    if (has(dir, legacy)) out.push(legacy);
    for (let i = 2; i <= 20; i++) {
      const f = `raw/${seat}.r${round}.a${i}.txt`;
      if (!has(dir, f)) break;
      out.push(f);
    }
    return out;
  };
  const wanted = [
    'packet.md', 'roster.json', 'candidates.json',
    'conclusion.md', 'conclusion.json', 'conclusion.svg', 'tally.json', 'issues.json',
    'substitutions.json', 'rulings.json',
    // 常驻席与外席的票/原文都归档：复核者拿到 final/ 要能核对结论里的每一条意见，包括外席咨询票（R2G-2-6）
    // 注意 seats 里的元素是对象：先取 seat 名，否则会拼出 votes/[object Object].json，被 copyInto 静默跳过
    ...C.packet.seats.map((s) => s.seat).flatMap((s) => [`votes/${s}.json`, ...rawAttempts(s, C.packet.rounds), `raw/${s}.error.txt`]),
    // 常驻席对咨询票的回应件与回应原文也归档（回应能改变结论状态，必须可复核）
    ...standingSeats(C).flatMap((s) => [`responses/${s}.json`, `raw/${s}.response.txt`]),
  ];
  const copied = wanted.map((rel) => copyInto(dir, rel, finalDir)).filter(Boolean);
  for (const [rel, bytes] of wizardFiles) {
    const dest = path.join(finalDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, bytes, { flag: 'wx' });
    copied.push(rel);
  }
  if (frozen) {
    fs.writeFileSync(path.join(finalDir, 'freeze.json'), frozen, { flag: 'wx' });
    copied.push('freeze.json');
  }
  copied.push(...archiveSeats(seatPlan, finalDir));
  // 证据快照一并进终稿：复核者用快照独立复算，不依赖现文件（U18）
  const snapRoot = path.join(dir, SNAPSHOT_DIR);
  if (fs.existsSync(snapRoot)) {
    const walkSnap = (abs, rel) => {
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) { walkSnap(path.join(abs, e.name), r); continue; }
        const dst = path.join(finalDir, SNAPSHOT_DIR, r);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(path.join(abs, e.name), dst);
        copied.push(`${SNAPSHOT_DIR}/${r}`);
      }
    };
    walkSnap(snapRoot, '');
  }
  for (const r of (st.reviewMeta?.seats ?? [])) {
    copied.push(...[`reviews/${r.name}.json`, `raw/review-${r.name}.txt`].map((rel) => copyInto(dir, rel, finalDir)).filter(Boolean));
  }

  const files = copied.map((rel) => {
    const abs = path.join(finalDir, rel);
    return { path: rel, bytes: fs.statSync(abs).size, sha256: sha256File(abs) };
  });

  const conclusion = st.conclusion;
  const issues = st.issues;
  const issueSummary = {
    total: issues.length,
    closed: issues.filter((x) => x.status === 'closed').length,
    waived: issues.filter((x) => x.status === 'waived').length,
    open_low: issues.filter((x) => x.status === 'open').length,
  };
  // 时间只取一次：README 的「提交于」与 manifest 的 finalized_at 必须是同一个值（FIX2-5）
  const finalizedAt = nowStamp();
  const lines = [
    `# 终稿 · ${C.packet.id}`,
    '',
    `> 提交于 ${finalizedAt}。这份目录是自包含的：议题包、候选、各席选票与原文、结论、图、审核记录、问题清单、以及每个文件的 sha256（\`manifest.json\`）。`,
    '',
    '> 身份是自报字符串，防误操作、不防冒充。',
    '',
    `## 一、结论`,
    '',
    `- 状态：**${conclusion.status}**（门槛 ${C.packet.threshold.text}）`,
    `- 通过：${conclusion.passed.join(' ') || '无'}`,
    `- 不通过：${conclusion.failed.join(' ') || '无'}`,
    `- 未决：${conclusion.unresolved.join(' ') || '无'}`,
    `- 弃权：${conclusion.abstained.join(' ') || '无'}`,
    '',
    `## 二、谁在场`,
    '',
    ...C.packet.seats.map((s) => `- ${s.seat}（${s.standing ? '常驻' : '外席'}，${s.route}，\`${s.model_key}\`）`),
    '',
    `## 三、审核`,
    '',
    ...(st.reviewMeta?.seats ?? []).map((s) => (has(dir, path.join('reviews', `${s.name}.json`))
      ? `- ${s.name}（\`${s.model}\`）→ \`reviews/${s.name}.json\``
      : `- ${s.name}（\`${s.model}\`）→ 没交卷：${s.failed?.reason ?? '未知原因'}（${s.failed?.at ?? '未知时间'} 记的失败，${s.failed?.by ?? '未知'}）`)),
    '',
    `问题共 ${issues.length} 条：已关 ${issueSummary.closed}、决策人豁免 ${issueSummary.waived}、仍开放的低危 ${issueSummary.open_low}。`,
    '',
    `## 四、产物`,
    '',
    '| 文件 | 字节 | sha256 |',
    '|---|---|---|',
    '| `README.md` | — | 本文件（自身的 sha256 在 manifest.json 里） |',
    '| `manifest.json` | — | 逐文件 sha256 清单（核验基准） |',
    ...files.map((f) => `| \`${f.path}\` | ${f.bytes} | \`${f.sha256.slice(0, 16)}…\` |`),
    '',
    `## 五、怎么核`,
    '',
    '```bash',
    '# 重算每个文件的 sha256，和 manifest.json 对一遍',
    'node council.mjs verify <这份 final 目录>',
    '```',
    '',
  ];
  fs.writeFileSync(path.join(finalDir, 'README.md'), lines.join('\n'), 'utf8');
  // README 里写着通过名单：它必须自己也进 manifest，否则被改了名字没人知道（R2G-2-7）
  files.push({ path: 'README.md', bytes: fs.statSync(path.join(finalDir, 'README.md')).size, sha256: sha256File(path.join(finalDir, 'README.md')) });

  const manifest = {
    dismissal_anchor: anchor,
    unverified_identity: true,
    waived_detail: issues.filter(x => x.status === 'waived').map(x => ({ id: x.id, reason: x.note, by: x.closed_by })),
    council_id: C.packet.id,
    packet_sha256: C.packetSha256,
    finalized_at: finalizedAt,
    conclusion_status: conclusion.status,
    threshold: C.packet.threshold.text,
    passed: conclusion.passed,
    failed: conclusion.failed,
    unresolved: conclusion.unresolved,
    abstained: conclusion.abstained,
    seats: C.packet.seats.map((s) => ({ seat: s.seat, standing: s.standing, model_key: s.model_key, route: s.route })),
    reviews: (st.reviewMeta?.seats ?? []).map((s) => ({
      name: s.name,
      model: s.model,
      status: has(dir, path.join('reviews', `${s.name}.json`)) ? 'delivered' : 'failed',
    })),
    issues: issueSummary,
    files,
  };
  writeJson(path.join(finalDir, 'manifest.json'), manifest);

  // 终稿自己的校验和也记一笔，方便对外只说一个值
  const manifestSha = sha256File(path.join(finalDir, 'manifest.json'));
  writeJson(path.join(dir, 'final.json'), { finalized_at: manifest.finalized_at, final_dir: 'final', manifest_sha256: manifestSha, files: files.length });
  return { finalDir, manifest, manifestSha, files: files.length };
}

// 核验一份终稿：每个文件的 sha256 与 manifest 对得上、且没有多余文件
export function verifyFinal(finalDir) {
  const dir = path.resolve(finalDir);
  const mf = path.join(dir, 'manifest.json');
  assert(fs.existsSync(mf), 'E_FINAL', `不是终稿目录（缺 manifest.json）：${path.basename(dir)}`, {});
  const m = readJson(mf);
  const problems = [];
  const listed = new Set((m.files ?? []).map((f) => f.path));
  const walk = (d, base = '') => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = base + e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), rel + '/');
      else if (rel !== 'manifest.json' && !listed.has(rel)) problems.push({ path: rel, problem: '终稿目录里有 manifest 没登记的文件' });
    }
  };
  walk(dir);
  for (const f of m.files ?? []) {
    const abs = path.join(dir, f.path);
    if (!fs.existsSync(abs)) { problems.push({ path: f.path, problem: '文件缺失' }); continue; }
    const sha = sha256File(abs);
    if (sha !== f.sha256) problems.push({ path: f.path, problem: 'sha256 不符', expected: f.sha256, actual: sha });
  }
  return { ok: problems.length === 0, files: (m.files ?? []).length, problems, manifest_sha256: sha256File(mf) };
}

// 收尾核验必须在含散席记录的场次目录中执行，不改变既有 verify 的独立终稿语义。
export function verifyClosure(dir) {
  assert(!fs.existsSync(path.join(dir, 'dismissed-pending.json')), 'E_FINAL', '散席尚未完成', {});
  const state = closureState(dir, dismissalHistory(dir));
  assert(state?.count > 0, 'E_FINAL', '没有可核对的定稿后散席附录', {});
  const final = verifyFinal(path.join(dir, 'final'));
  assert(final.ok && final.manifest_sha256 === state.finalSha, 'E_FINAL', '原终稿校验失败', {});
  return { count: state.count, final: state.finalSha, last: state.previous };
}
