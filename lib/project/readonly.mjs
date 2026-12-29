// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 项目层纯只读聚合层（M3）：台面（serve/dashboard）唯一允许 import 的项目层模块。
// 红线（M3-5/M3-6）：本文件不出现任何写函数——不 import commands.mjs / cmd-project.mjs / store.mjs，
// 不调 appendEvent / writeObject；验收用例静态扫描锁死。
import fs from 'node:fs';
import path from 'node:path';
import { KINDS } from './kinds.mjs';
import { verifyProject } from './verify.mjs';
import { parseLines, verifyLogChain } from './logchain.mjs';
import { deriveFromLog, parseSignoffSummary, evMilestonePropose, evMilestoneSignoff } from './events.mjs';
import { pathWithin } from './schema.mjs';
import { sha256File } from '../validate.mjs';

// 交付物内容核对（自 commands.mjs 迁入，只读）
const contentState = (rootAbs, d) => {
  const w = pathWithin(rootAbs, String(d.path ?? ''));
  if (!w.ok) return '路径越界';
  if (!fs.existsSync(w.abs)) return '文件缺失';
  try { return sha256File(w.abs) === d.content_sha256 ? '一致' : '内容已变（改稿要重新登记）'; }
  catch { return '读不了'; }
};

// —— 签收簿只读件（自 signoff.mjs 迁入：loadRegistry 只读不写；signoff.mjs re-export 保兼容）——
export function loadRegistry(file) {
  if (!fs.existsSync(file)) return { entries: [] };
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`签收簿不是合法 JSON：${String(e.message).slice(0, 80)}`); }
  if (!Array.isArray(raw.entries)) throw new Error('签收簿格式不对：要有 entries 数组');
  return raw;
}

export function registryFileFor(rootAbs, override) {
  return override ? path.resolve(String(override)) : path.join(path.dirname(path.resolve(rootAbs)), '.council', 'signoffs.json');
}

export const isMilestoneEntry = (e, projectId, milestone) => e?.kind === 'milestone-signoff' && e.project === projectId && e.milestone === milestone;

// 一份签收簿可由多个目录共用。带项目位置的记录按绝对目录归属。
// 兼容没有位置字段的旧记录时，只认本项目日志中确有其事的发起。
export function milestoneEntries(entries, projectId, milestone, root, events) {
  const order = new Map(events.map((event,index) => [event.sha,index]));
  const belongs = e => {
    if (!isMilestoneEntry(e,projectId,milestone)) return false;
    if (e.project_dir !== undefined) {
      return typeof e.project_dir === 'string' && path.isAbsolute(e.project_dir) &&
        path.relative(root,e.project_dir) === '';
    }
    const proposed = events[order.get(e.event_sha256)];
    return proposed?.kind === 'milestone' && proposed.summary === evMilestonePropose(milestone, e.id);
  };
  const rank = e => order.get(e.status === 'accepted' ? e.signoff_event_sha256 : e.event_sha256) ?? -1;
  return entries.filter(belongs).sort((a,b)=>rank(a)-rank(b));
}

// —— R50 撤销权限（定义在 kinds.mjs，这里 re-export 给台面用；verify 也从 kinds 直接拿，无环）——
export { REVOKERS, isRevoker } from './kinds.mjs';

export function projectStatus(projectDir, { registry } = {}) {
  const rootAbs = path.resolve(projectDir);
  const v = verifyProject(rootAbs);
  const certChecks = new Map((v.certificates ?? []).map(c => [c.file, c]));
  const readSafe = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const listSafe = (dir) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return []; } };
  const project = readSafe(path.join(rootAbs, 'project.json'));
  let log = null;
  let logText = '';
  try { logText = fs.readFileSync(path.join(rootAbs, 'project-log.md'), 'utf8'); log = verifyLogChain(logText); } catch { /* 没有/读不了 */ }
  const objs = Object.fromEntries(Object.entries(KINDS).map(([kind, k]) => [
    kind,
    listSafe(path.join(rootAbs, k.dir)).map((file) => ({ file, data: readSafe(path.join(rootAbs, k.dir, file)) })),
  ]));
  const okData = (kind) => objs[kind].filter((x) => x.data && typeof x.data === 'object').map((x) => x.data);
  const decisions = okData('decision');
  const tasks = okData('task');
  const milestones = okData('milestone');
  const deliverables = okData('deliverable');
  const derivedLog = log?.ok ? deriveFromLog(logText) : null;
  const revocations = derivedLog?.revocations ?? new Map();
  const certificates = listSafe(path.join(rootAbs, 'certificates')).filter((f) => !f.endsWith('.revoked.json')).map((file) => {
    const c = readSafe(path.join(rootAbs, 'certificates', file));
    // R50：撤销状态（sidecar 人读副本；证据在日志 cert-revoke 事件，verify 会双向核对）
    let revoked = null;
    try { revoked = readSafe(path.join(rootAbs, 'certificates', `${file.replace(/\.json$/, '')}.revoked.json`))?.revoked ?? null; } catch { /* 坏 sidecar 由 verify 报 */ }
    // 复核 M2-7：把 verify 已算好的「出证后追加 K 条」并进来——status 的显示分支才不是死代码
    const logRevoked = (revocations.get(file) ?? []).length > 0;   // 日志有 cert-revoke 事件（复核 M3E #5）
    const proof = certChecks.get(file);
    const recorded = proof?.recorded_revocation ?? null;
    const matchesRecord = recorded && revoked?.by === recorded.by && revoked?.at === recorded.at && revoked?.reason === recorded.reason;
    const decision = decisions.find(d => d.id === c?.decision?.id);
    return {
      file, revoked, log_revoked: logRevoked, recorded_revocation: recorded,
      revocationMismatch: recorded ? !matchesRecord : !!revoked || logRevoked,
      milestone: c?.milestone ?? null, deliverable: c?.deliverable?.id ?? null,
      version: c?.deliverable?.version ?? null, signed_by: c?.signer?.signed_by ?? null,
      log_appended: proof?.log_appended ?? null, signed_at_drift_seconds: proof?.signed_at_drift_seconds ?? null,
      clean: proof?.clean === true, supersededDecision: decision?.superseded_by ?? null,
    };
  });
  const regFile = registryFileFor(rootAbs, registry);
  let entries;
  let registryError = null;
  try { entries = fs.existsSync(regFile) ? loadRegistry(regFile).entries : []; }
  catch (e) { entries = []; registryError = String(e.message).slice(0, 120); }
  const logEvents = log?.ok ? parseLines(logText).entries : [];   // R49：登记簿时刻与日志事件比对用（链坏了不比，verify 会另报）
  const latest = new Map();
  for (const ev of logEvents) {
    if (ev.kind !== 'milestone') continue;
    const milestone = parseSignoffSummary(ev.summary)?.milestone ?? /^propose (M\d{2,}) /.exec(ev.summary)?.[1];
    if (milestone) latest.set(milestone,ev);
  }
  const signoffOf = m => {
    if (registryError) return { status:'unreadable' };
    const mine = milestoneEntries(entries, project?.id, m.id, rootAbs, logEvents);
    const event = latest.get(m.id);
    const clash = { status:'unmatched' };
    if (!event) return mine.length ? clash : { status:'none', registry:fs.existsSync(regFile) ? regFile : null };
    const matches = mine.filter(e => (e.status === 'accepted' ? e.signoff_event_sha256 : e.event_sha256) === event.sha);
    if (matches.length !== 1) return clash;
    const last = matches[0];
    if (!['accepted','pending','stale'].includes(last.status)) return clash;
    const summary = last.status === 'accepted'
      ? evMilestoneSignoff(m.id,{by:last.decided_by,entry:last.id,witness:last.witness,
        selfSigned:last.self_signed===true,reason:last.self_sign_reason})
      : evMilestonePropose(m.id,last.id);
    if (summary !== event.summary) return clash;
    // R49：登记簿时间允许存在可见偏差，签收身份和事件则必须与日志相符。
    let signed_at_drift_seconds = null;
    if (last.status === 'accepted') {
      const a = Date.parse(last.decided_at ?? '');
      const b = Date.parse(event.at ?? '');
      if (Number.isFinite(a) && Number.isFinite(b)) signed_at_drift_seconds = Math.round((a-b)/1000);
    }
    return { status: last.status, id: last.id, by: last.decided_by ?? last.proposed_by, at: last.decided_at ?? last.proposed_at, witness: last.witness ?? null, selfSigned: last.self_signed === true, selfSignReason: last.self_sign_reason ?? null, registry: regFile, signed_at_drift_seconds };
  };
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const signed = milestones.map(m => ({ id: m.id ?? null, title: m.title ?? null, decision: m.decision ?? null,
    tasks: Array.isArray(m.tasks) ? m.tasks : [], signoff: signoffOf(m) }));
  return {
    ok: v.ok, checked: v.checked, failures: v.failures, retallySkipped: v.retallySkipped,
    retally: v.retally, retallyTimeout: v.retallyTimeout, retallyOff: v.retallyOff, unchecked: v.unchecked, unfinished: v.unfinished,
    adopted: v.adopted, selfSigned: v.selfSigned,
    project: project && typeof project === 'object' ? { id: project.id ?? null, title: project.title ?? null, goal: project.goal ?? null, privacy: project.privacy ?? null, status: project.status ?? null, created: project.created ?? null } : null,
    status: v.derived,
    registryError, registryMismatch: signed.some(m => m.signoff.status === 'unmatched'),
    log: log?.ok
      ? {
        length: log.length, head_sha256: log.head_sha256,
        events: parseLines(logText).entries.map((e) => ({ at: e.at, kind: e.kind, actor: e.actor, summary: e.summary })),
      }
      : { broken: true },
    counts: { decision: decisions.length, task: tasks.length, milestone: milestones.length, deliverable: deliverables.length, certificate: certificates.length },
    decisions: decisions.map((d) => ({
      id: d.id ?? null, outcome: d.outcome ?? null, superseded_by: d.superseded_by ?? null,
      tool_version: d.tool_version ?? null, spec_version: d.spec_version ?? null, council_path: d.council_path ?? null,
      tasks: tasks.filter((t) => t.parent_decision === d.id).map((t) => t.id),
    })),
    tasks: tasks.map((t) => ({ id: t.id ?? null, title: t.title ?? null, status: t.status ?? null, parent_decision: t.parent_decision ?? null, owner: t.owner ?? null })),
    milestones: signed,
    deliverables: deliverables.map((d) => ({ id: d.id ?? null, path: d.path ?? null, version: d.version ?? null, task: d.task ?? null, taskTitle: byId.get(d.task)?.title ?? null, content: contentState(rootAbs, d) })),
    certificates,
    brokenFiles: Object.values(objs).flat().filter((x) => !x.data).map((x) => x.file),
  };
}

// —— M3 新增：台面三视图（只读）——
// 列表页：多项目一行概览；roots 来自 --project-root 显式声明（不扫盘）
export function projectSummaries(roots, { registry } = {}) {
  return (roots ?? []).map((root) => {
    // M3-18（复核 M3-1）：先查数据格式——比工具新的项目只给拒读行，**不读半数据**（verify / 元数据 / 证书数全不给）
    const layer = layerSchemaOf(root);
    if (!layer.ok) {
      // 拒读行：只给路由用的目录名（root 的 basename，不是从 project.json 读的）——元数据 / 校验 / 证书数全不给（半读泄漏即挂）
      return { root, id: path.basename(root), title: null, status: null, privacy: null, ok: false, checked: 0,
        failuresCount: 1, failuresTop: [{ code: 'E_SCHEMA_NEWER', path: 'project.json:layer_schema', actual: `layer_schema=${layer.value}` }],
        unfinished: 0, retally: null, certCount: null, pendingCount: 0, layerSchema: layer.value, layerNewer: true };
    }
    let v;
    try { v = projectDetail(root,{registry}); }
    catch { v = { ok:false, checked:0, failures:[{code:'E_RUNTIME',path:root,actual:'项目读取失败'}] }; }
    if (v.layerNewer) return { root, id:path.basename(root),layerNewer:true,layerSchema:v.layerSchema };
    const project = v.project;
    const certs = v.certificates ?? [];
    return {
      root, id: project?.id ?? null, title: project?.title ?? null, status: project?.status ?? null,
      privacy: project?.privacy ?? null, ok: v.ok, checked: v.checked,
      failuresCount: (v.failures ?? []).length, failuresTop: (v.failures ?? []).slice(0, 3),
      unfinished: v.unfinished ?? 0, retally: v.retally ?? null,
      certCount: certs.length, pendingCount: (v.milestones ?? []).filter(m => m.signoff?.status === 'pending').length,
      registryError: !!v.registryError, registryMismatch: (v.milestones ?? []).some(m => m.signoff?.status === 'unmatched'),
      layerSchema: layer.ok ? project?.layer_schema ?? 1 : layer.value,
      layerNewer: !layer.ok,
    };
  });
}

// layer_schema 防线（M3-18）：字段存在且 ≠ 1 → 拒读；缺省视为 1（旧项目兼容）
export function layerSchemaOf(root) {
  let project = null;
  try { project = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8')); } catch { project = null; }
  const v = project?.layer_schema;
  if (v === undefined) return { ok: true, value: 1 };
  if (Number.isInteger(v) && v === 1) return { ok: true, value: 1 };
  return { ok: false, value: v };
}

// 匹配声明过的目录，只读路由需要的编号。详情内容在确定根目录后再校验一次。
export function projectRouteId(root) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8'));
    if (p?.layer_schema !== undefined && p.layer_schema !== 1) return path.basename(root);
    return typeof p?.id === 'string' && p.id ? p.id : null;
  } catch { return null; }
}

export function projectDetail(root, { registry } = {}) {
  const layer = layerSchemaOf(root);
  if (!layer.ok) return { root, layerSchema:layer.value, layerNewer:true };
  const st = projectStatus(root, { registry });
  const current = layerSchemaOf(root);
  if (!current.ok) return { root, layerSchema:current.value, layerNewer:true };
  return { ...st, root, layerSchema:current.value, layerNewer:false };
}

// 保留原来的四类待办接口。网页额外列出没有读全的目录，避免把读取失败说成零待办。
export function pendingRulings(roots, options = {}) {
  return pendingSnapshot(roots, options).items;
}

export function pendingSnapshot(roots, { registry } = {}) {
  const out = [], issues = [];
  const distinct = [...new Set(roots ?? [])];
  for (const root of distinct) {
    let st;
    try { st = projectDetail(root, { registry }); }
    catch { issues.push({ root, reason:'项目无法读取' }); continue; }
    if (st.layerNewer) { issues.push({ root, reason:'数据格式更新，请先核对程序版本' }); continue; }
    const pid = st.project?.id ?? null;
    if (!pid || typeof pid !== 'string') { issues.push({ root, reason:'项目编号无法读取' }); continue; }
    const issue = reason => issues.push({ root, project:pid, reason });
    if (st.registryError) issue('签收簿无法读取');
    else if (st.milestones.some(m => m.signoff?.status === 'unmatched')) issue('日志与签收簿不一致');
    if (st.brokenFiles.length || st.log?.broken) issue('部分原件或日志无法核对');
    for (const m of st.milestones ?? []) {
      const so = m.signoff ?? {};
      // R50（复核 M3-5）：已撤销的证书不算「已出证」——撤销后签收还在但没新证的，要进待裁定
      const hasLiveCert = (st.certificates ?? []).some((c) => c.milestone === m.id && !c.revoked && !c.log_revoked);
      if (so.status === 'pending') out.push({ project: pid, root, kind: '发起未签', who: '等标准侧', since: so.at ?? null, item: `${m.id} ${m.title ?? ''}`, hint: `project milestone signoff ${m.id} --by <签收人>` });
      if (so.status === 'accepted' && !hasLiveCert) out.push({ project: pid, root, kind: '签后未出证', who: '等实现方', since: so.at ?? null, item: `${m.id} ${m.title ?? ''}`, hint: `project certify --milestone ${m.id} --deliverable <DL##>` });
    }
    // 第四类：rulings 平票 / 等裁定员（决策结论 status=unresolved 且未被取代）
    for (const d of st.decisions ?? []) {
      if (d.superseded_by) continue;
      const os = d.outcome?.status;
      if (os === 'unresolved') out.push({ project: pid, root, kind: 'rulings 等裁定员', who: '等裁定员', since: null, item: `${d.id} 平票/未决（${d.outcome?.reason ?? '未决'}）`, hint: '看结论后补 rulings 或由决策人裁定' });
    }
    if (!st.ok && !st.failures?.length) issue('校验没有得到完整结果');
    if (st.ok === false && (st.failures ?? []).length) out.push({ project: pid, root, kind: '校验红或未完成', who: '等实现方', since: null, item: `${st.failures.length} 条失败 / ${st.unfinished ?? 0} 项未完成`, hint: 'project verify --root <项目目录>' });
    else if ((st.unfinished ?? 0) > 0) out.push({ project: pid, root, kind: '校验红或未完成', who: '等实现方', since: null, item: `${st.unfinished} 项未完成（重推超时/版本不同）`, hint: 'project verify --root <项目目录>' });
  }
  const time = x => { const t=Date.parse(x.since); return Number.isFinite(t) ? t : Infinity; };
  out.sort((a,b) => time(a)-time(b));
  return { items:out, issues, roots:distinct.length };
}
