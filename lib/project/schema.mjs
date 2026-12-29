// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 项目档案层（2.0 M0）：六类对象的 schema 定义与逐字段校验。
// 依据：《2026-11-28-会商台2.0-1A验收标准-v1.md》R01–R22；判据只认命令输出。
// 校验不抛异常，返回 failures 数组：{ code, path, expected, actual, next }。
import fs from 'node:fs';
import path from 'node:path';
import { CouncilError } from '../error.mjs';

export const PRIVACY_VALUES = ['官方', '中转', '本机'];
export const PROJECT_STATUSES = ['planning', 'active', 'delivered', 'archived'];
export const TASK_STATUSES = ['todo', 'doing', 'review', 'done', 'dropped'];
export const OUTCOME_STATUSES = ['passed', 'failed', 'unresolved', 'abstained'];

// 各类 id / 版本 / 时间戳的形状。导出给命令层：命令行收到的编号、版本先过同一份正则，别再抄一份出去。
export const RE = {
  projectId: /^[a-z0-9][a-z0-9-]{2,62}$/,
  decisionId: /^D\d{2,}$/,
  taskId: /^T\d{2,}$/,
  milestoneId: /^M\d{2,}$/,
  deliverableId: /^DL\d{2,}$/,
  sha256: /^[0-9a-f]{64}$/,
  semver: /^\d+\.\d+\.\d+$/,
  toolSemver: /^\d+\.\d+\.\d+(?:-[\w.]+)?$/,   // 工具版本允许预发布号（alpha 档也要能登记自己）
  specVersion: /^v\d+\.\d+$/,
  isodate: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/,
  acceptanceCommand: /^node council\.mjs /,
  acceptanceSha: /^sha256:[0-9a-f]{64}$/,
};

// 各对象必填字段（严格：多出的未定义字段 → E_SCHEMA_UNKNOWN；x- 前缀豁免）
export const FIELDS = {
  project: ['id', 'title', 'goal', 'privacy', 'status', 'created', 'layer_schema'],
  decision: ['id', 'council_path', 'packet_sha256', 'conclusion_sha256', 'tally_sha256', 'evidence_snapshot_sha256', 'host_sha256', 'tool_version', 'spec_version', 'outcome', 'superseded_by', 'created'],
  task: ['id', 'title', 'parent_decision', 'status', 'acceptance', 'owner'],
  taskOptional: ['depends_on'],
  milestone: ['id', 'title', 'decision', 'tasks', 'acceptance'],
  deliverable: ['id', 'path', 'content_sha256', 'version', 'task'],
};

const isText = (v, min = 1, max = Infinity) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const isHex64 = (v) => typeof v === 'string' && RE.sha256.test(v);

// 通用字段校验器：spec = { 字段: { check(v) → true|错误消息, optional? } }
function checkFields(kind, obj, spec, file, failures) {
  const missing = spec.filter(([k, s]) => !s.optional && obj[k] === undefined).map(([k]) => k);
  for (const k of missing) failures.push({ code: 'E_SCHEMA_MISSING', path: `${file}:${k}`, expected: '必填字段存在', actual: '缺失', next: '按 README 字段表补齐必填字段' });
  const defined = new Set(spec.map(([k]) => k));
  for (const k of Object.keys(obj)) {
    if (!defined.has(k) && !k.startsWith('x-')) {
      failures.push({ code: 'E_SCHEMA_UNKNOWN', path: `${file}:${k}`, expected: '未定义字段不存在（x- 前缀豁免）', actual: k, next: '删掉该字段或改成 x- 前缀；随手记放 project-log.md' });
    }
  }
  for (const [k, s] of spec) {
    if (obj[k] === undefined) continue; // 缺失已在上面报过
    const bad = s.check(obj[k]);
    if (bad !== true) failures.push({ code: s.code ?? 'E_SCHEMA_TYPE', path: `${file}:${k}`, expected: s.expected ?? '类型/取值合法', actual: bad, next: s.next ?? '对照 README 字段表修正' });
  }
}

const enumCheck = (values) => ({
  check: (v) => values.includes(v) ? true : JSON.stringify(v),
  expected: `枚举 ${values.join(' / ')}`,
});
const hexCheck = (what) => ({ check: (v) => isHex64(v) ? true : '不是 64 位小写十六进制', expected: what });
const isoCheck = { check: (v) => typeof v === 'string' && RE.isodate.test(v) ? true : '不是带时区的 ISO8601', expected: 'YYYY-MM-DDTHH:MM(+08:00|Z)' };

export const OBJECT_SPECS = {
  project: [
    ['id', { check: (v) => RE.projectId.test(v) ? true : '不匹配 ^[a-z0-9][a-z0-9-]{2,62}$', expected: '小写字母/数字/连字符，3–63 位' }],
    ['title', { check: (v) => isText(v, 1, 120) ? true : `长度 ${isText(v) ? '超' : '不足'} 1–120`, expected: '1–120 字' }],
    ['goal', { check: (v) => isText(v, 1, 400) ? true : '长度须在 1–400 字', expected: '1–400 字' }],
    ['privacy', enumCheck(PRIVACY_VALUES)],
    ['status', enumCheck(PROJECT_STATUSES)],
    ['created', isoCheck],
    ['layer_schema', { check: (v) => v === 1 ? true : '1A 层只认 1（数字）', expected: '1（整数）' }],
  ],
  decision: [
    ['id', { check: (v) => RE.decisionId.test(v) ? true : '要形如 D01', expected: 'D##' }],
    ['council_path', { check: (v) => isText(v) && !path.isAbsolute(v) ? true : '必须是相对路径', expected: '相对项目根的路径' }],
    ['packet_sha256', hexCheck('packet.md 的 sha256')],
    ['conclusion_sha256', hexCheck('conclusion.json 的 sha256')],
    ['tally_sha256', hexCheck('tally.json 的 sha256')],
    ['evidence_snapshot_sha256', hexCheck('evidence-snapshot/index.json 的 sha256')],
    ['host_sha256', hexCheck('host.json 的 sha256')],
    ['roster_sha256', hexCheck('roster.json 的 sha256（R16-6：roster 决定席位集合，不绑就是开关）')],
    ['tool_version', { check: (v) => RE.toolSemver.test(v) ? true : '要形如 X.Y.Z 或 X.Y.Z-后缀', expected: 'X.Y.Z(-suffix)' }],
    ['spec_version', { check: (v) => RE.specVersion.test(v) ? true : '要形如 v1.14', expected: 'vX.Y' }],
    ['outcome', {
      check: (v) => (v && typeof v === 'object' && !Array.isArray(v)
        && OUTCOME_STATUSES.includes(v.status)
        && (v.winner === undefined || typeof v.winner === 'string')) ? true : 'outcome.status 超枚举或形状不对',
      expected: '{ status: passed|failed|unresolved|abstained, winner?: string }',
    }],
    ['superseded_by', { check: (v) => v === null || (typeof v === 'string' && RE.decisionId.test(v)) ? true : 'null 或 D##', expected: 'null | D##' }],
    ['created', isoCheck],
  ],
  task: [
    ['id', { check: (v) => RE.taskId.test(v) ? true : '要形如 T01', expected: 'T##' }],
    ['title', { check: (v) => isText(v, 1, 200) ? true : '长度须在 1–200 字', expected: '1–200 字' }],
    ['parent_decision', { check: (v) => RE.decisionId.test(v) ? true : '要形如 D01', expected: 'D##' }],
    ['status', { ...enumCheck(TASK_STATUSES), code: 'E_TASK_STATUS', next: 'status 只能是 todo/doing/review/done/dropped，改动走 project-log.md 记事件' }],
    ['acceptance', {
      check: (v) => (typeof v === 'string' && (RE.acceptanceCommand.test(v) || RE.acceptanceSha.test(v))) ? true : '既不是 node council.mjs 命令也不是 sha256:<64hex>',
      expected: '`node council.mjs …` 或 `sha256:<64hex>`',
      code: 'E_ACCEPTANCE_FORMAT',
      next: '验收必须可执行或可核（R15）：写成命令或内容哈希，不收「做好了」这类描述',
    }],
    ['owner', { check: (v) => isText(v, 1, 40) ? true : '1–40 字', expected: '1–40 字' }],
    ['depends_on', { optional: true, check: (v) => (Array.isArray(v) && v.every((x) => RE.taskId.test(x))) ? true : '要是由 T## 组成的数组', expected: '["T##", …]' }],
  ],
  milestone: [
    ['id', { check: (v) => RE.milestoneId.test(v) ? true : '要形如 M01', expected: 'M##' }],
    ['title', { check: (v) => isText(v, 1, 200) ? true : '长度须在 1–200 字', expected: '1–200 字' }],
    ['decision', { check: (v) => RE.decisionId.test(v) ? true : '要形如 D01', expected: 'D##' }],
    ['tasks', { check: (v) => (Array.isArray(v) && v.length > 0 && v.every((x) => RE.taskId.test(x))) ? true : '要是由 T## 组成的非空数组', expected: '["T##", …] 非空' }],
    ['acceptance', { check: (v) => isText(v, 1, 400) ? true : '1–400 字', expected: '1–400 字' }],
  ],
  deliverable: [
    ['id', { check: (v) => RE.deliverableId.test(v) ? true : '要形如 DL01', expected: 'DL##' }],
    ['path', { check: (v) => isText(v) && !path.isAbsolute(v) ? true : '必须是相对路径', expected: '相对项目根的路径' }],
    ['content_sha256', hexCheck('交付物内容的 sha256')],
    ['version', { check: (v) => RE.semver.test(v) ? true : '要形如 2.0.0', expected: 'X.Y.Z' }],
    ['task', { check: (v) => RE.taskId.test(v) ? true : '要形如 T01', expected: 'T##' }],
  ],
  cert: [
    ['cert_format', { check: (v) => v === 1 ? true : '本版只认 1（数字）', expected: '1（整数）' }],
    ['created_at', isoCheck],
    ['project', { check: (v) => (v && typeof v === 'object' && isText(v.id) && isText(v.title)) ? true : '要含 { id, title }', expected: '{ id, title }' }],
    ['milestone', { check: (v) => RE.milestoneId.test(v) ? true : '要形如 M01', expected: 'M##' }],
    ['decision', {
      check: (v) => (v && typeof v === 'object'
        && RE.decisionId.test(v.id ?? '')
        && isHex64(v.packet_sha256) && isHex64(v.conclusion_sha256) && isHex64(v.tally_sha256)
        && isHex64(v.evidence_snapshot_sha256) && isHex64(v.host_sha256)
        && RE.toolSemver.test(v.tool_version ?? '') && RE.specVersion.test(v.spec_version ?? '')) ? true : '九件不全（id+五 sha+tool/spec）',
      expected: '{ id, outcome, packet/conclusion/tally/evidence_snapshot/host sha256, tool_version, spec_version }',
    }],
    ['deliverable', { check: (v) => (v && typeof v === 'object' && isText(v.id) && isText(v.path) && isHex64(v.content_sha256) && RE.semver.test(v.version ?? '')) ? true : '要含 { id, path, version, content_sha256 }', expected: '{ id, path, version, content_sha256 }' }],
    ['audit', { check: (v) => v !== undefined && v !== null && typeof v === 'object' ? true : '审核记录摘要（结论 review 字段原样）', expected: '对象（原样抄结论）' }],
    ['signer', { check: (v) => (v && typeof v === 'object' && isText(v.signed_by) && typeof v.signed_at === 'string') ? true : '要含 { signed_by, signed_at, witness? }', expected: '{ signed_by, signed_at, witness }' }],
    ['log', { check: (v) => (v && typeof v === 'object' && isHex64(v.head_sha256) && Number.isInteger(v.length) && v.length > 0) ? true : '要含 { head_sha256, length }', expected: '{ head_sha256, length }' }],
    ['provenance', { check: (v) => (v && typeof v === 'object' && RE.toolSemver.test(v.tool_version ?? '') && RE.specVersion.test(v.spec_version ?? '')) ? true : '要含 { tool_version, spec_version }', expected: '{ tool_version, spec_version }' }],
    ['manifest', { check: (v) => (Array.isArray(v) && v.length > 0 && v.every((e) => e && isText(e.path) && isHex64(e.sha256) && Number.isInteger(e.bytes))) ? true : '要是由 { path, sha256, bytes } 组成的非空数组', expected: '[{ path, sha256, bytes }] 非空' }],
    ['self_sha256', hexCheck('证书自身（除本字段）规范化 JSON 的 sha256')],
  ],
};

// 读 JSON 对象并逐字段校验。返回 { obj, failures }；读不了 JSON 由调用方处理。
export function validateProjectObject(kind, obj, file) {
  const spec = OBJECT_SPECS[kind];
  if (!spec) throw new CouncilError('E_USAGE', `未知的对象类型：${kind}`);
  const failures = [];
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    failures.push({ code: 'E_SCHEMA_TYPE', path: file, expected: 'JSON 对象', actual: Array.isArray(obj) ? '数组' : String(obj), next: '该文件顶层必须是一个 JSON 对象' });
    return { obj, failures };
  }
  checkFields(kind, obj, spec, file, failures);
  // outcome 内部字段也按严格口径（不认 x- 之外的多余键）
  if (kind === 'decision' && obj.outcome && typeof obj.outcome === 'object') {
    const allowed = new Set(['status', 'winner']);
    for (const k of Object.keys(obj.outcome)) {
      if (!allowed.has(k) && !k.startsWith('x-')) {
        failures.push({ code: 'E_SCHEMA_UNKNOWN', path: `${file}:outcome.${k}`, expected: '未定义字段不存在（x- 前缀豁免）', actual: k, next: 'outcome 只认 status / winner' });
      }
    }
  }
  return { obj, failures };
}

// 路径安全：相对、不越出允许根。allowedRoots = [项目根, 项目根上两层, COUNCIL_PROJECT_ROOTS]
export function allowedRootsFor(projectDir) {
  const roots = [path.resolve(projectDir)];
  const parent = path.resolve(projectDir, '..');
  const grand = path.resolve(parent, '..');
  roots.push(parent, grand);
  const env = process.env.COUNCIL_PROJECT_ROOTS;
  if (env) for (const r of env.split(';')) if (r.trim()) roots.push(path.resolve(r.trim()));
  return [...new Set(roots)];
}

const realPathSafe = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

// R04/R35–R37：允许根 = 项目根 + 其上两层（写死，不许再往上）+ COUNCIL_PROJECT_ROOTS 显式声明。
// 比较前一律 realpath：共享根可能是 junction（指向别盘），只看字面路径会被绕过。
export function pathWithin(rootAbs, rel) {
  if (typeof rel !== 'string' || rel.trim() === '') return { ok: false, reason: '路径为空' };
  if (path.isAbsolute(rel)) return { ok: false, reason: '绝对路径' };
  const roots = allowedRootsFor(rootAbs);
  const realRoots = [];
  for (const r of roots.slice(2)) {   // COUNCIL_PROJECT_ROOTS 声明的根：必须真实存在（R36）
    if (!fs.existsSync(r)) return { ok: false, reason: `COUNCIL_PROJECT_ROOTS 声明了不存在的根：${r}` };
    const rp = realPathSafe(r);
    if (rp) realRoots.push(rp);
  }
  for (const r of roots.slice(0, 2)) { const rp = realPathSafe(r); if (rp) realRoots.push(rp); }
  const realProject = realPathSafe(rootAbs);
  if (realProject) realRoots.push(realProject);
  const abs = path.resolve(rootAbs, rel);
  const realAbs = realPathSafe(abs) ?? (() => {
    // 目标不存在（引用还没落盘）：对最近的存在祖先做 realpath，残余段原样拼回
    let cur = abs;
    const tail = [];
    while (cur !== path.parse(cur).root) {
      cur = path.dirname(cur);
      const rp = realPathSafe(cur);
      if (rp) return path.join(rp, ...tail.reverse());
      tail.push(path.basename(cur));
    }
    return abs;
  })();
  const inside = realRoots.some((r) => realAbs === r || realAbs.startsWith(r + path.sep));
  if (!inside) return { ok: false, reason: `realpath 后越出允许根（${realAbs}）` };
  return { ok: true, abs };
}
