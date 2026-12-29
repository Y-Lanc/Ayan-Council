// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 项目日志的事件词汇（2.0 M1）：写事件的命令与按事件重算的校验共用这一份解析，两边不许各写一套。
// 条目格式见 logchain.mjs：`- <时间> <kind> <actor> <摘要> prev=… sha=…`；本文件只管 <kind> 与 <摘要>。
// 摘要 = 机器可读的定长前缀 + 可选的自由文本：
//   project     | create <id>
//   decision    | link <D##> path=<相对项目根> outcome=<status>[/<winner>] [supersedes=<D##>] obj=<对象指纹>
//   task        | add <T##> under=<D##> obj=<对象指纹> | <标题>
//   task        | status <T##> <to> from=<from>
//   milestone   | add <M##> decision=<D##> tasks=<T01,T02> obj=<对象指纹>
//   milestone   | propose <M##> entry=<S##>
//   milestone   | signoff <M##> by=<签收人> entry=<S##> [witness=<见证人>] [self_signed=true reason="<为什么自己签>"]
//   deliverable | add <DL##> task=<T##> version=<X.Y.Z> path=<相对项目根> sha256=<内容哈希> obj=<对象指纹>
//   adopt       | <decision|task|milestone|deliverable> <编号> [status=<当前状态>|superseded_by=<D##>] obj=<对象指纹> adopted=true
// 对象指纹 = 创建时整份对象的规范化 JSON 的 sha256（见 objectHash）：verify 重算比对，对象文件里任何一个字段被手改都对不上。
// 含空白/引号/反斜杠/竖线的值一律 JSON 加引号（path="a b.md"），所以路径和名字里带空格也不会把前缀切坏。
import { sha256Text } from '../validate.mjs';
import { stableStringify } from './cert.mjs';
import { parseLines } from './logchain.mjs';

export const ID_RE = {
  decision: /^D\d{2,}$/,
  task: /^T\d{2,}$/,
  milestone: /^M\d{2,}$/,
  deliverable: /^DL\d{2,}$/,
};
const TASK_STATUSES = ['todo', 'doing', 'review', 'done', 'dropped'];
const OUTCOME_STATUSES = ['passed', 'failed', 'unresolved', 'abstained'];

// 自由文本压成一行：条目是「一行一条」。除 CR/LF/Tab 外，U+2028/U+2029/U+0085 也是行分隔符，
// 日志正则的 `.` 不认它们——不压掉就会写出一条自己读不回的日志（审查 A-18）。
const oneLine = (s) => String(s ?? '').replace(/[\r\n\t\u2028\u2029\u0085]+/g, ' ').trim();
// 对象里的文本（任务标题）：所有空白串压成一个空格。命令写对象与写事件共用它，两边才对得上。
export const oneText = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// 定长 token：遇到会切开分的字符就 JSON 加引号
const tok = (s) => {
  const v = String(s ?? '');
  return /^[^\s"\\|]+$/.test(v) ? v : JSON.stringify(v);
};
const kv = (k, v) => `${k}=${tok(v)}`;

// 允许由「后续事件」改的字段不进指纹（它们另有事件管）：任务的 status、决策的 superseded_by。其余字段一创建就钉死。
const VOLATILE = { task: ['status'], decision: ['superseded_by'], milestone: [], deliverable: [] };
export function objectHash(kind, obj) {
  const copy = { ...obj };
  for (const k of VOLATILE[kind] ?? []) delete copy[k];
  return sha256Text(stableStringify(copy));
}

// ---------- 写事件（命令层用）----------
export const evProjectCreate = (id) => `create ${tok(id)}`;
export const evDecisionLink = (d, supersedes = null) => `link ${d.id} ${kv('path', d.council_path)} ${kv('outcome', d.outcome.status + (d.outcome.winner ? '/' + d.outcome.winner : ''))}`
  + (supersedes ? ` ${kv('supersedes', supersedes)}` : '') + ` obj=${objectHash('decision', d)}`;
export const evTaskAdd = (t) => `add ${t.id} ${kv('under', t.parent_decision)} obj=${objectHash('task', t)} | ${oneText(t.title)}`;
export const evTaskStatus = (id, to, from) => `status ${id} ${to} from=${from}`;
export const evMilestoneAdd = (m) => `add ${m.id} ${kv('decision', m.decision)} tasks=${m.tasks.join(',')} obj=${objectHash('milestone', m)}`;
export const evMilestonePropose = (milestone, entry) => `propose ${milestone} ${kv('entry', entry)}`;
export const evMilestoneSignoff = (milestone, { by, entry, witness, selfSigned, reason }) => `signoff ${milestone} ${kv('by', by)} ${kv('entry', entry)}${witness ? ' ' + kv('witness', witness) : ''}${selfSigned ? ` self_signed=true ${kv('reason', reason)}` : ''}`;
export const evDeliverableAdd = (d) => `add ${d.id} ${kv('task', d.task)} version=${d.version} ${kv('path', d.path)} sha256=${d.content_sha256} obj=${objectHash('deliverable', d)}`;
// 补记（R48）：给没有创建事件的手搭对象补一条 adopt 事件。日志 kind = adopt，摘要以对象类型开头
// （deriveFromLog 的分派键 = 「adopt <对象类型>」），带对象指纹与 adopted=true；
// 任务带上补记当时的 status、决策带上 superseded_by——之后按日志重算仍然成立。
export const ADOPT_KINDS = ['decision', 'task', 'milestone', 'deliverable'];
export const evAdopt = (kind, obj) => {
  if (kind === 'task') return `task ${tok(obj.id)} ${kv('status', obj.status)} obj=${objectHash('task', obj)} adopted=true`;
  if (kind === 'decision') return `decision ${tok(obj.id)} obj=${objectHash('decision', obj)} adopted=true${obj.superseded_by ? ' ' + kv('superseded_by', obj.superseded_by) : ''}`;
  if (kind === 'milestone') return `milestone ${tok(obj.id)} obj=${objectHash('milestone', obj)} adopted=true`;
  return `deliverable ${tok(obj.id)} obj=${objectHash('deliverable', obj)} adopted=true`;
};

// 证书撤销（R50）：kind=cert-revoke，摘要 `revoke <证书文件名> by=<谁> | <规范化原因>`
// 证书本体一字节不动；撤销凭这条事件 + 证书旁的 sidecar 双向对上才算数。
export const evCertRevoke = (certFile, { by, reason }) => `revoke ${tok(certFile)} ${kv('by', by)} | ${oneText(reason)}`;

// ---------- 读事件（verify / status 用）----------
// 从 i 读一个 token：普通字符直读；中途遇到引号按 JSON 字符串读出、把值接上（`path="a b.md"` → `path=a b.md`）；到空白处结束。
// 引号没闭合 / 不是合法 JSON 字符串 → null（这条事件不算数）。
function readToken(s, i) {
  let out = '';
  let j = i;
  while (j < s.length && s[j] !== ' ') {
    if (s[j] === '"') {
      let k = j + 1;
      let esc = false;
      for (; k < s.length; k++) {
        const c = s[k];
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') break;
      }
      if (k >= s.length) return null;
      let v;
      try { v = JSON.parse(s.slice(j, k + 1)); } catch { return null; }
      if (typeof v !== 'string') return null;
      out += v;
      j = k + 1;
      continue;
    }
    out += s[j];
    j++;
  }
  return [out, j];
}

// 摘要切片：遇到单独的「|」之后是自由文本，不参与解析。
function tokenize(summary) {
  const s = String(summary);
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    while (s[i] === ' ') i++;
    if (i >= s.length) break;
    if (s[i] === '|' && (i + 1 === s.length || s[i + 1] === ' ')) {
      return { tokens, free: s.slice(i + 1).trim() };
    }
    const r = readToken(s, i);
    if (!r) return null;
    tokens.push(r[0]);
    i = r[1];
  }
  return { tokens, free: '' };
}

// 按 key=value 收集；同一个 key 出现多次以最后一次为准（事件是我们自己写的，不会有歧义）
function kvMap(tokens) {
  const m = {};
  for (const t of tokens) {
    if (typeof t !== 'string') continue;
    const eq = t.indexOf('=');
    if (eq > 0) m[t.slice(0, eq)] = t.slice(eq + 1);
  }
  return m;
}
const HEX64 = /^[0-9a-f]{64}$/;

// 从整份日志文本推出「事件说哪些对象存在、现在是什么状态」。
// 链断了（parseLines 不通过）返回 ok:false，调用方必须当作推不出来，不许拿半截结果去比对。
// 只认自己写的词汇；认不出的事件（新版本加的 kind、手写的摘要）跳过——但对象没有可认的创建事件本身就会被 verify 判不合格。
export function deriveFromLog(text) {
  const out = { ok: false, tasks: new Map(), decisions: new Map(), milestones: new Map(), deliverables: new Map(), supersededBy: new Map(), signoffRefs: new Set(), revocations: new Map() };   // revocations: 证书文件名 → 事件数组（R50：多条撤销不覆盖）
  const parsed = parseLines(text);
  if (!parsed.ok) return out;
  out.ok = true;
  for (const e of parsed.entries) {
    const t = tokenize(e.summary);
    if (!t) continue;
    const [verb, id, ...rest] = t.tokens;
    switch (`${e.kind} ${verb}`) {
      case 'task add': {
        if (typeof id !== 'string' || !ID_RE.task.test(id)) break;
        const m = kvMap(rest);
        out.tasks.set(id, { id, added: true, twice: out.tasks.has(id), status: 'todo', under: m.under, obj: HEX64.test(m.obj ?? '') ? m.obj : null, title: t.free });
        break;
      }
      case 'task status': {
        if (typeof id !== 'string' || !ID_RE.task.test(id)) break;
        const to = rest[0];
        if (!TASK_STATUSES.includes(to)) break;
        const prev = out.tasks.get(id);
        // from 必须等于这条事件之前推出来的状态；不然就是一条对不上账的状态事件。只看最后一条：
        // 前面有过对不上账的（比如手改后如实补记的 from=done）留在日志里给人看，不让项目永远红。
        const badFrom = Boolean(prev?.added) && prev.status !== mFrom(rest);
        // added 沿用上一条（add/adopt 起 true，status 事件不中断 from 链的核对）；复核 M2F-10 证明这个语义一直生效
        out.tasks.set(id, { id, ...(prev ?? {}), added: Boolean(prev?.added ?? false), badFrom, status: to });
        break;
      }
      case 'decision link': {
        if (typeof id !== 'string' || !ID_RE.decision.test(id)) break;
        const m = kvMap(rest);
        const slash = typeof m.outcome === 'string' ? m.outcome.indexOf('/') : -1;
        if (typeof m.supersedes === 'string' && ID_RE.decision.test(m.supersedes)) out.supersededBy.set(m.supersedes, id);
        out.decisions.set(id, {
          id, path: m.path, supersedes: m.supersedes, obj: HEX64.test(m.obj ?? '') ? m.obj : null,
          outcome: slash >= 0 ? { status: m.outcome.slice(0, slash), winner: m.outcome.slice(slash + 1) } : { status: m.outcome },
        });
        break;
      }
      case 'milestone add': {
        if (typeof id !== 'string' || !ID_RE.milestone.test(id)) break;
        const m = kvMap(rest);
        out.milestones.set(id, { id, decision: m.decision, tasks: typeof m.tasks === 'string' ? m.tasks.split(',') : [], obj: HEX64.test(m.obj ?? '') ? m.obj : null });
        break;
      }
      case 'milestone propose':
      case 'milestone signoff': {
        if (typeof id === 'string' && ID_RE.milestone.test(id)) out.signoffRefs.add(id);
        break;
      }
      case 'deliverable add': {
        if (typeof id !== 'string' || !ID_RE.deliverable.test(id)) break;
        const m = kvMap(rest);
        out.deliverables.set(id, { id, task: m.task, version: m.version, path: m.path, sha256: m.sha256, obj: HEX64.test(m.obj ?? '') ? m.obj : null });
        break;
      }
      case 'adopt task': {
        if (typeof id !== 'string' || !ID_RE.task.test(id)) break;
        const m = kvMap(rest);
        out.tasks.set(id, { id, added: true, twice: out.tasks.has(id), status: TASK_STATUSES.includes(m.status) ? m.status : 'todo', obj: HEX64.test(m.obj ?? '') ? m.obj : null, adopted: true, title: '' });
        break;
      }
      case 'adopt decision': {
        if (typeof id !== 'string' || !ID_RE.decision.test(id)) break;
        const m = kvMap(rest);
        if (typeof m.superseded_by === 'string' && ID_RE.decision.test(m.superseded_by)) out.supersededBy.set(id, m.superseded_by);
        out.decisions.set(id, { id, obj: HEX64.test(m.obj ?? '') ? m.obj : null, adopted: true });
        break;
      }
      case 'adopt milestone': {
        if (typeof id !== 'string' || !ID_RE.milestone.test(id)) break;
        const m = kvMap(rest);
        out.milestones.set(id, { id, obj: HEX64.test(m.obj ?? '') ? m.obj : null, adopted: true });
        break;
      }
      case 'adopt deliverable': {
        if (typeof id !== 'string' || !ID_RE.deliverable.test(id)) break;
        const m = kvMap(rest);
        out.deliverables.set(id, { id, obj: HEX64.test(m.obj ?? '') ? m.obj : null, adopted: true });
        break;
      }
      case 'cert-revoke revoke': {
        // R50：证书撤销事件。id = 证书文件名（certificates/ 下的 .json，不含路径）。
        // 存数组不覆盖：同证书多条撤销事件（重复/冲突）由 verify 报，不能压成最后一条混过去。
        if (typeof id !== 'string' || !id.endsWith('.json') || id.endsWith('.revoked.json') || id.includes('/') || id.includes('\\')) break;
        const m = kvMap(rest);
        const list = out.revocations.get(id) ?? [];
        list.push({ certFile: id, by: m.by, actor: e.actor, at: e.at, sha: e.sha, reason: t.free });
        out.revocations.set(id, list);
        break;
      }
      default:
        break;   // project create 不参与对象推导
    }
  }
  return out;
}
function mFrom(rest) {
  const m = kvMap(rest);
  return m.from;
}

// 读一条签收事件摘要（verify 列自签用）：必须与 evMilestoneSignoff 往返一致；不是 signoff 事件返回 null。
export function parseSignoffSummary(summary) {
  const t = tokenize(String(summary ?? ''));
  if (!t) return null;
  const [verb, milestone, ...rest] = t.tokens;
  if (verb !== 'signoff' || !ID_RE.milestone.test(String(milestone ?? ''))) return null;
  const m = kvMap(rest);
  return { milestone, by: m.by, entry: m.entry, witness: m.witness, selfSigned: m.self_signed === 'true', reason: m.reason };
}

export { TASK_STATUSES, OUTCOME_STATUSES, oneLine, tok };
