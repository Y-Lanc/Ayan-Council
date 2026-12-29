// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// 2.0 M0/M1：project 子命令（verify / verify-cert / doctor / new / link / task / milestone / deliver / certify / status）。
// 退出码契约（v1.1 修正一，回归 1.x 惯例）：
//   0 = 全过且至少验 1 项（写命令：写成了）；1 = 用法错；2 = 业务失败（判据不成立 / 空项目 / 对象不存在 / 越界）；3 = 环境不满足或未预期。
// 写命令的拒收走 CouncilError（council.mjs 统一打印 + 定退出码）；带 --json 时在这里转成 { ok:false, failures:[…] }（R29 契约），退出码不变。
// 退出码一律用返回值（main.then 会覆盖 process.exitCode）。
import fs from 'node:fs';
import path from 'node:path';
import { cliArg, taskCommand } from './lib/task-guide.mjs';
import { verifyProject } from './lib/project/verify.mjs';
import { verifyCert } from './lib/project/cert.mjs';
import { hintFor } from './lib/hints.mjs';
import { doctor, renderDoctor } from './lib/doctor.mjs';
import { CouncilError } from './lib/error.mjs';
import { actorOf, usage } from './lib/project/store.mjs';
import {
  createProject, linkDecision, addTask, setTaskStatus, addMilestone, addDeliverable,
  proposeMilestone, signoffMilestone, issueCert, revokeCert, adoptProject, DECISION_MAKER,
} from './lib/project/commands.mjs';
import { projectStatus, registryFileFor, projectSummaries, projectDetail, pendingRulings, layerSchemaOf } from './lib/project/readonly.mjs';

const NODE_MIN = 20;
const fmtFailures = (failures) => failures.map((f) => `  [${f.code}] ${f.path}\n      期望 ${f.expected}｜实际 ${f.actual}\n      下一步：${f.next}`).join('\n');
const short = (h) => `${String(h ?? '').slice(0, 12)}…`;
const need = (cond, message) => { if (!cond) usage(message); };

const USAGE = `project 子命令（项目档案层，2.0）。除 new 外，都用 --root <项目目录> 指定项目（缺省 = 当前目录）。

  node council.mjs project new <项目id> --root <父目录> --goal "<一句话目标>" --privacy <官方|中转|本机> [--title <标题>] [--by <人>]
      建项目：七类入口 + 创始事件。项目 id = 目录名（小写字母/数字/连字符，3–63 位）。
  node council.mjs project link <D##> <场次目录> --spec-version <vX.Y> [--tool-version <X.Y.Z>] [--candidate <K##>] [--supersedes <D##>] [--by <人>]
      把一场跑完的会商挂成决策节点：六件套 sha256 + 活体检查 + 同版本就重推票表；过不了的不许挂。
      --tool-version 是跑这场会商的工具版本（不传 = 当前版本）；--supersedes 表示这条推翻了哪条旧决策（一对一）。
  node council.mjs project task add "<标题>" --under <D##> --acceptance "<命令|sha256:…>" [--owner <人>] [--depends-on <T##,…>] [--by <人>]
      建任务（必须挂在一条真实决策下）。验收只收 \`node council.mjs …\` 命令或内容哈希。
  node council.mjs project task status <T##> <todo|doing|review|done|dropped> [--by <人>]
      改任务状态：记事件后才生效（verify 按日志重算，手改 JSON 不算）。
  node council.mjs project milestone add <M##> --decision <D##> --tasks <T01,T02> --acceptance "<怎样算完成>" [--title <标题>] [--by <人>]
      建里程碑：任务必须都属于这条决策。
  node council.mjs project deliver [<DL##>] <文件> --task <T##> --dl-version <X.Y.Z> [--by <人>]
      登记交付物：算内容哈希。编号不给就顺延。登记不许改：改稿 = 新编号 + 重新签收。
  node council.mjs project milestone propose <M##> [--registry <签收簿>] [--note "…"] [--by <发起人>]
      发起里程碑签收：任务全 done、有交付物且没漂、全量校验绿才发得出来；绑定当时的决策/交付物/日志头。
  node council.mjs project milestone signoff <M##> --by <签收人> [--registry <签收簿>] [--witness <见证人>] [--note "…"]
      [--self-sign-reason "<为什么自己签>"]   只有决策人（${DECISION_MAKER}）能用：自签必须留痕（R47）。
      签收：实现方不能签自己；发起人不能签自己发起的；发起之后项目变过就作废（stale），要重新发起。签收簿缺省在项目目录上一层。
  node council.mjs project certify --milestone <M##> --deliverable <DL##> [--registry <签收簿>]
      出完成证书：没有针对当前这一版的签收记录（日志里要有那条签收事件）、或会商场次没有独立审核，都不出证。
  node council.mjs project adopt --root <项目目录> [--by <谁补的>] [--dry-run]
      给手搭对象补记创建事件（R48）：缺创建事件的各补一条 adopt 事件（带对象指纹）；幂等；dry-run 只列不写。
      verify 会放行补记的对象，但显式列出「N 个对象是补记的（不是命令建的）」。
  node council.mjs project status [--registry <签收簿>] [--json]
      只读汇总：项目/决策/任务/里程碑/交付物/证书/签收状态 + 最近事件。
  node council.mjs project verify --root <项目目录> [--json] [--no-retally]
      全量校验。证书按「前缀」绑日志（R45）：出证后追加不红，输出写「出证后追加 K 条（不影响本证书）」。
      有没算完的项（重推超时 / 版本不同 / --no-retally）且其余全过 → 退出码 0，但第一行必须是
      「校验通过（有 N 项未完成：<类别>）」（R46/E-2）——只打「通过」两个字不算过。
      退出码：0 全过且至少验 1 项 / 2 判据不成立（空项目也是 2）/ 1 用法错 / 3 环境。
  node council.mjs project verify-cert <cert.json> [--root <项目目录> | --self] [--json]
      完成证书双验法（R26）：--root 逐文件重算原文件；--self 只验内部自洽（输出注明未验原文件）。
  node council.mjs project doctor --root <项目目录>
      体检：项目层校验结果 + 下一步。

退出码：0 成功｜1 用法错｜2 业务失败｜3 环境/未预期。--by 缺省取环境变量 COUNCIL_ACTOR，再缺省记 unknown。`;

// 人读的状态汇总
const fmtOutcome = (o) => (o?.status === 'passed' && o.winner ? `passed → ${o.winner}` : String(o?.status ?? '—'));
const fmtSignoff = (s) => ({
  accepted: `已签（${s.id} ${s.by} ${s.at}${s.witness ? `，见证 ${s.witness}` : ''}${s.selfSigned ? `，自签：${s.selfSignReason ?? ''}` : ''}）`,
  pending: `待签（${s.id}，${s.by} ${s.at} 发起）`,
  stale: `已过期（${s.id}：发起之后项目变过）`,
  none: '未发起',
}[s?.status] ?? String(s?.status ?? '—'));

function renderStatus(r, root) {
  if (!r.project) return `${root} 不是项目目录（读不到 project.json）。下一步：project new <id> --goal "…" --privacy <官方|中转|本机>`;
  const L = [];
  L.push(`项目 ${r.project.id}「${r.project.title ?? ''}」  status=${r.project.status ?? '—'}${r.project.status !== r.status ? `（按事件推导应为 ${r.status}）` : ''}  隐私 ${r.project.privacy ?? '—'}`);
  L.push(`目标：${r.project.goal ?? '—'}`);
  L.push(`校验：${r.ok ? `通过（核了 ${r.checked} 项）` : `不通过（${r.failures.length} 条失败）`}${r.unfinished ? `｜有 ${r.unfinished} 项未完成` : ''}${r.retallySkipped?.length ? `｜⚠ ${r.retallySkipped.length} 条决策未重推（版本不同）` : ''}`);
  // 复核 M2C-4（Claude 增量确认）：项目校验没过时，「追加不影响本证书」的口径不许打——证书红着的时候那句话不成立
  for (const c of r.certificates ?? []) if (r.ok && c.log_appended > 0) L.push(`  ${c.file}：出证后追加 ${c.log_appended} 条（不影响本证书）`);
  for (const c of r.certificates ?? []) if (c.signed_at_drift_seconds) L.push(`  ⚠ ${c.file}：登记簿签收时刻与日志事件差 ${Math.abs(c.signed_at_drift_seconds)} 秒（以日志为准）`);
  if (r.adopted?.length) L.push(`⚠ ${r.adopted.length} 个对象是补记的（不是命令建的）：${r.adopted.map((x) => x.id).join('、')}`);
  if (r.selfSigned?.length) L.push(`⚠ 自签 ${r.selfSigned.length} 条：${r.selfSigned.map((x) => `${x.milestone}（${x.by}，${x.reason}）`).join('、')}`);
  for (const f of r.failures.slice(0, 5)) L.push(`  [${f.code}] ${f.path}：${f.actual}`);
  if (r.failures.length > 5) L.push(`  ……还有 ${r.failures.length - 5} 条，看 project verify`);
  L.push(`决策 ${r.counts.decision}：`);
  for (const d of r.decisions) L.push(`  ${d.id} ${d.outcome ? fmtOutcome(d.outcome) : '（结论缺失）'}｜工具 ${d.tool_version ?? '—'} / 规格 ${d.spec_version ?? '—'}｜任务 ${d.tasks.join(',') || '无'}${d.superseded_by ? `｜已被 ${d.superseded_by} 取代` : ''}`);
  const byStatus = {};
  for (const t of r.tasks) byStatus[t.status ?? '—'] = (byStatus[t.status ?? '—'] ?? 0) + 1;
  L.push(`任务 ${r.counts.task}：${Object.entries(byStatus).map(([k, n]) => `${k} ${n}`).join(' · ') || '无'}`);
  for (const t of r.tasks) L.push(`  ${t.id} [${t.status ?? '—'}] ${t.title ?? ''} ← ${t.parent_decision ?? '—'}`);
  L.push(`里程碑 ${r.counts.milestone}：`);
  for (const m of r.milestones) {
    const certs = r.certificates.filter((c) => c.milestone === m.id).length;
    L.push(`  ${m.id} ${m.title ?? ''} ← ${m.decision ?? '—'}，任务 ${m.tasks.join(',') || '无'}｜签收 ${fmtSignoff(m.signoff)}｜证书 ${certs}`);
    if (m.signoff?.signed_at_drift_seconds) L.push(`    ⚠ 登记簿签收时刻与日志事件差 ${Math.abs(m.signoff.signed_at_drift_seconds)} 秒（以日志为准）`);
  }
  L.push(`交付物 ${r.counts.deliverable}：`);
  for (const d of r.deliverables) L.push(`  ${d.id} v${d.version ?? '—'} ← ${d.task}${d.taskTitle ? `「${d.taskTitle}」` : ''}｜${d.path}｜${d.content}`);
  if (r.counts.certificate) L.push(`证书 ${r.counts.certificate}：${r.certificates.map((c) => `${c.file}${c.revoked ? `（已撤销：${c.revoked.by} ${c.revoked.at}「${c.revoked.reason}」）` : ''}`).join('、')}`);
  L.push(`日志 ${r.log.broken ? '链已断（事件不可信）' : `${r.log.length} 条，头 ${short(r.log.head_sha256)}`}`);
  for (const e of (r.log.events ?? []).slice(-5)) L.push(`  ${e.at} ${e.kind} ${e.actor} ${e.summary}`);
  if (r.registryError) L.push(`⚠ 签收簿读不出来：${r.registryError}`);
  if (r.brokenFiles.length) L.push(`⚠ 读不出 JSON 的文件：${r.brokenFiles.join('、')}`);
  return L.join('\n');
}

export function cmdProject(values, rest) {
  const [sub, ...subRest] = rest;
  // 环境判据（R30/R31 由测试与依赖扫描保证；这里只拦 Node 版本）
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (Number.isFinite(nodeMajor) && nodeMajor < NODE_MIN) {
    console.error(`拒收 [E_NODE_OLD] Node ${process.versions.node} 低于要求的 ${NODE_MIN}\n  下一步：${hintFor('E_NODE_OLD').next}`);
    return 3;
  }
  if (sub === undefined || sub === 'help' || sub === '--help') { console.log(USAGE); return 0; }
  const json = Boolean(values.json);
  const root = values.root ?? '.';
  const registry = values.registry;

  // 只读三条：verify / verify-cert / doctor / status
  if (sub === 'verify') {
    const dir = values.root ?? subRest[0];
    need(dir, '用法：project verify --root <项目目录> [--json] [--no-retally]');
    const noRetally = Boolean(values['no-retally']);
    const r = verifyProject(path.resolve(dir), { noRetally });
    if (json) {
      console.log(JSON.stringify({
        ok: r.ok, checked: r.checked, failures: r.failures, derived: r.derived,
        retally: r.retally, retallySkipped: r.retallySkipped, retallyTimeout: r.retallyTimeout, retallyOff: r.retallyOff,
        unchecked: r.unchecked, unfinished: r.unfinished, adopted: r.adopted, selfSigned: r.selfSigned, certificates: r.certificates,
      }, null, 2));
    } else {
      // R46/E-2：第一行不许只打「通过」——有未完成项（重推超时 / 版本不同 / --no-retally）时必须写明
      const cats = [];
      if (r.retallyTimeout?.length) cats.push('重推超时');
      if (r.retallySkipped?.length) cats.push('版本不同未重推');
      if (r.retallyOff) cats.push('本次未重推票表');
      const first = r.ok && r.unfinished
        ? `校验通过（有 ${r.unfinished} 项未完成：${cats.join('、')}）｜核了 ${r.checked} 项｜status 推导 ${r.derived ?? '—'}`
        : `项目校验：${r.ok ? '通过' : '不通过'}｜核了 ${r.checked} 项｜status 推导 ${r.derived ?? '—'}`;
      console.log(first);
      if (r.retallyOff) console.log('本次未重推票表（--no-retally）');
      if (r.retallyTimeout?.length) console.log(`⚠ ${r.retallyTimeout.length} 条决策重推超时（不影响 exit 0，但这一项没验）：${r.retallyTimeout.join('、')}`);
      if (r.retallySkipped?.length) console.log(`⚠ ${r.retallySkipped.length} 条决策未重推（版本不同）：${r.retallySkipped.map((x) => x.decision).join('、')}`);
      for (const c of r.certificates ?? []) if (c.log_appended > 0 && c.clean) console.log(`${c.file}：出证后追加 ${c.log_appended} 条（不影响本证书）`);
      // R49（v1.4）：签收时刻以日志事件为准——派生缓存与它不一致时不拉红，但这行必须看得见
      for (const c of r.certificates ?? []) if (c.signed_at_drift_seconds) console.log(`⚠ ${c.file}：登记簿签收时刻与日志事件差 ${Math.abs(c.signed_at_drift_seconds)} 秒（以日志为准）`);
      if (r.adopted?.length) console.log(`⚠ ${r.adopted.length} 个对象是补记的（不是命令建的）：${r.adopted.map((x) => x.id).join('、')}`);
      if (r.selfSigned?.length) console.log(`⚠ 自签 ${r.selfSigned.length} 条：${r.selfSigned.map((x) => `${x.milestone}（${x.by}，${x.reason}）`).join('、')}`);
      if (r.failures.length) console.log(`失败 ${r.failures.length} 条：\n${fmtFailures(r.failures)}`);
    }
    return r.ok ? 0 : 2;
  }
  if (sub === 'verify-cert') {
    const certFile = subRest[0];
    need(certFile, '用法：project verify-cert <cert.json> [--root <项目目录> | --self] [--json]');
    let cert;
    try {
      cert = JSON.parse(fs.readFileSync(path.resolve(certFile), 'utf8'));
    } catch (e) {
      console.error(`拒收 [E_CERT_BAD] 证书读不出 JSON：${e.message}`);
      return 2;
    }
    const selfOnly = Boolean(values.self);
    if (!selfOnly && !values.root) {
      console.error('验原文件要给 --root <项目目录>；只想验证书内部自洽用 --self（会注明未验原文件）');
      return 1;
    }
    const r = verifyCert(cert, { root: values.root ? path.resolve(values.root) : undefined, selfOnly, certFileName: path.basename(certFile) });
    if (json) {
      console.log(JSON.stringify({
        ok: r.ok, checked: r.checked, failures: r.failures, selfOnly: r.selfOnly, log_appended: r.log_appended ?? null,
        signed_at_drift_seconds: r.signed_at_drift_seconds ?? null,
        self_signed: cert.signer?.self_signed === true, self_sign_reason: cert.signer?.self_sign_reason ?? null,
      }, null, 2));
    } else {
      console.log(`证书校验：${r.ok ? '通过' : '不通过'}｜核了 ${r.checked} 项${r.selfOnly ? '｜⚠ --self 模式：未验原文件，只验了证书内部自洽' : '｜原文件已逐份重算'}`);
      // 复核 M2C-4（Claude 增量确认）：证书红了就不许说「不影响本证书」——那行只在证书本身无失败时打
      if (r.ok && r.log_appended > 0) console.log(`${path.basename(certFile)}：出证后追加 ${r.log_appended} 条（不影响本证书）`);
      // R49（v1.4）：签收时刻以日志事件为准——派生缓存与它不一致时不拉红，但这行必须看得见
      if (r.signed_at_drift_seconds) console.log(`⚠ 登记簿签收时刻与日志事件差 ${Math.abs(r.signed_at_drift_seconds)} 秒（以日志为准）`);
      if (cert.signer?.self_signed) console.log(`决策人自签：${cert.signer.self_sign_reason ?? '（未写原因）'}`);
      if (r.failures.length) console.log(`失败 ${r.failures.length} 条：\n${fmtFailures(r.failures)}`);
    }
    return r.ok ? 0 : 2;
  }
  if (sub === 'doctor') {
    const r = doctor({ roots: [], dir: path.resolve(root) });
    console.log(renderDoctor(r));
    return 0;
  }
  if (sub === 'status') {
    const r = projectStatus(root, { registry });
    r.root = path.resolve(root);
    if (json) {
      const { root: _root, ...out } = r;
      console.log(JSON.stringify(out, null, 2));
    } else {
      console.log(renderStatus(r, r.root));
    }
    return r.project ? 0 : 2;
  }

  // 写命令：拒收（CouncilError）在 --json 下转成 R29 契约的失败信封，退出码不变
  try {
    const emit = (obj, lines) => { if (json) console.log(JSON.stringify(obj, null, 2)); else console.log(lines.join('\n')); };
    const ok = (extra) => ({ ok: true, ...extra });
    const rootAbs = path.resolve(root);

    if (sub === 'new') {
      const [id] = subRest;
      need(id, '用法：project new <项目id> --root <父目录> --goal "<一句话目标>" --privacy <官方|中转|本机> [--title <标题>] [--by <人>]');
      const r = createProject({ parent: root, id, title: values.title, goal: values.goal, privacy: values.privacy, actor: actorOf(values.by) });
      emit(ok({ project: r.project, dir: r.dir, event: r.event }), [
        `已建项目 ${r.project.id}：${r.dir}`,
        `  目标    ${r.project.goal}｜隐私 ${r.project.privacy}`,
        '  日志    project-log.md（1 条，创始事件）',
        '  下一步  冻结并跑一场会商（freeze → seat → tally），再 project link D01 <场次目录> --spec-version <vX.Y>',
      ]);
      return 0;
    }
    if (sub === 'link') {
      const [id, councilPath] = subRest;
      need(id !== undefined && councilPath !== undefined, '用法：project link <D##> <场次目录> --root <项目目录> --spec-version <vX.Y> [--tool-version <X.Y.Z>] [--candidate <K##>] [--supersedes <D##>] [--by <人>]');
      const r = linkDecision({ projectDir: root, id, councilPath, specVersion: values['spec-version'], toolVersion: values['tool-version'], candidate: values.candidate, supersedes: values.supersedes, actor: actorOf(values.by) });
      const d = r.decision;
      emit(ok({ decision: d, supersedes: r.supersedes, status: r.status, retally: r.retally, retallySkipped: r.retallySkipped, retallyTimeout: r.retallyTimeout }), [
        `已挂接 ${d.id} → ${d.council_path}${r.supersedes ? `（取代 ${r.supersedes}）` : ''}`,
        `  结论    ${fmtOutcome(d.outcome)}`,
        `  绑定    六件套 sha256 已记｜工具 ${d.tool_version} / 规格 ${d.spec_version}`,
        `  重推    ${r.retallySkipped ? '未重推（版本不同，不计失败）' : r.retallyTimeout ? '超时（未算完，不计失败；verify 会显式列出）' : '一致'}`,
        ...(r.retally !== 'ok' ? [`  ⚠ ${r.retally}`] : []),
        `  status  ${r.statusBefore} → ${r.status}`,
        `  下一步  project task add "<标题>" --under ${d.id} --acceptance "<命令|sha256:…>"`,
      ]);
      return 0;
    }
    if (sub === 'task') {
      const [verb, a, b, ...more] = subRest;
      if (verb === 'add') {
        need(a !== undefined, '用法：project task add "<标题>" --under <D##> --acceptance "<命令|sha256:…>" [--owner <人>] [--depends-on <T##,…>] [--by <人>]');
        const r = addTask({ projectDir: root, title: [a, ...more].join(' '), under: values.under, acceptance: values.acceptance, owner: values.owner, dependsOn: values['depends-on'], actor: actorOf(values.by) });
        const t = r.task;
        emit(ok({ task: t }), [
          `已建任务 ${t.id}「${t.title}」← ${t.parent_decision}（${t.status}，${t.owner}）`,
          `  验收    ${t.acceptance}${t.depends_on ? `\n  依赖    ${t.depends_on.join('、')}` : ''}`,
          '  下一步  如由会商台办理，请先按 README 准备 template.json，再从已通过的决策制卡。',
          '  ' + taskCommand('from-project') + ' --root ' + cliArg(path.dirname(path.resolve(root))) +
            ' --project ' + cliArg(path.basename(path.resolve(root))) + ' --task ' + t.id + ' --card template.json',
          '  实际完成并核对后，再更新项目任务状态。',
        ]);
        return 0;
      }
      if (verb === 'status') {
        need(a !== undefined && b !== undefined, '用法：project task status <T##> <todo|doing|review|done|dropped> [--root <项目目录>] [--by <人>]');
        const r = setTaskStatus({ projectDir: root, id: a, to: b, actor: actorOf(values.by) });
        emit(ok({ task: r.task, changed: r.changed, from: r.from }), [
          r.changed ? `${r.task.id}：${r.from} → ${r.task.status}（已记事件）` : `${r.task.id} 已经是 ${r.task.status}（没改动，不记事件）`,
        ]);
        return 0;
      }
      usage('用法：project task add "<标题>" --under <D##> --acceptance "…"  ｜  project task status <T##> <状态>');
    }
    if (sub === 'milestone') {
      const [verb, m] = subRest;
      need(m !== undefined, '用法：project milestone add <M##> …  ｜  project milestone propose <M##> …  ｜  project milestone signoff <M##> --by <签收人>');
      if (verb === 'add') {
        const r = addMilestone({ projectDir: root, id: m, title: values.title, decision: values.decision, tasks: values.tasks, acceptance: values.acceptance, actor: actorOf(values.by) });
        const ms = r.milestone;
        emit(ok({ milestone: ms }), [
          `已建里程碑 ${ms.id}「${ms.title}」← ${ms.decision}，任务 ${ms.tasks.join(',')}`,
          `  验收口径 ${ms.acceptance}`,
        ]);
        return 0;
      }
      if (verb === 'propose') {
        const r = proposeMilestone({ projectDir: root, milestone: m, registry, note: values.note, by: values.by, actor: actorOf(values.by) });
        emit(ok({ entry: r.entry, registry: r.registry }), [
          `已发起签收 ${r.entry.id}：里程碑 ${m}（项目 ${r.entry.project}）`,
          `  绑定    决策 ${r.entry.bound.decision}（sha ${short(r.entry.bound.decision_file_sha256)}）｜${r.entry.bound.deliverables.map((d) => `${d.id} v${d.version}（sha ${short(d.content_sha256)}）`).join('、') || '无交付物'}｜日志 ${r.entry.bound.log_length} 条`,
          `  登记簿  ${r.registry}`,
          `  下一步  让签收人跑：project milestone signoff ${m} --by <签收人> --registry "${r.registry}"`,
        ]);
        return 0;
      }
      if (verb === 'signoff') {
        const r = signoffMilestone({ projectDir: root, milestone: m, registry, by: values.by, note: values.note, witness: values.witness, selfSignReason: values['self-sign-reason'] });
        const e = r.entry;
        emit(ok({ entry: e, registry: r.registry }), [
          `已签收 ${e.id}：里程碑 ${m}｜签收人 ${e.decided_by} ${e.decided_at}${e.witness ? `｜见证 ${e.witness}` : ''}${e.self_signed ? `｜⚠ 自签：${e.self_sign_reason}` : ''}`,
          `  绑定    决策 ${e.bound.decision}｜${e.bound.deliverables.map((d) => `${d.id} v${d.version}`).join('、')}｜日志 ${e.accepted_log_length} 条`,
          `  下一步  project certify --milestone ${m} --deliverable <DL##> --registry "${r.registry}"`,
        ]);
        return 0;
      }
      usage('project milestone 的动作只有 add / propose / signoff');
    }
    if (sub === 'deliver') {
      const [a, b] = subRest;
      need(a !== undefined, '用法：project deliver [<DL##>] <文件> --task <T##> --dl-version <X.Y.Z> [--root <项目目录>] [--by <人>]');
      const r = addDeliverable({ projectDir: root, id: b === undefined ? undefined : a, file: b ?? a, task: values.task, version: values['dl-version'], actor: actorOf(values.by) });
      const d = r.deliverable;
      emit(ok({ deliverable: d }), [
        `已登记交付物 ${d.id} v${d.version} ← ${d.task}`,
        `  路径    ${d.path}`,
        `  sha256  ${d.content_sha256}`,
        '  提醒    登记不许改：改稿用新编号重新登记，并重新签收',
      ]);
      return 0;
    }
    if (sub === 'certify') {
      // R50：certify revoke <证书文件名> --root <项目> --by <决策人|标准侧> --reason "…"
      if (subRest[0] === 'revoke') {
        const certName = subRest[1];
        need(certName, '用法：project certify revoke <证书文件名> --root <项目目录> --by <决策人|标准侧> --reason "<为什么撤销>"');
        const r = revokeCert({ projectDir: root, certFile: certName, by: values.by, reason: values.reason });
        if (r.already) {
          emit(ok(r), [`这张证书已经是撤销状态（首次撤销：${r.revoked.by} ${r.revoked.at}「${r.revoked.reason}」），本次未重复记事件。`]);
          return 0;
        }
        emit(ok(r), [
          `已撤销证书：certificates/${certName}`,
          `  撤销人 ${r.revoked.by}｜时间 ${r.revoked.at}｜原因「${r.revoked.reason}」`,
          `  证书本体一字节未动；证据 = 日志 cert-revoke 事件 ${String(r.event ?? '').slice(0, 12)}… + sidecar ${r.sidecar}`,
          '  下一步  project verify / verify-cert 会报 E_CERT_REVOKED；里程碑要重新 propose → signoff → certify 出新证',
        ]);
        return 0;
      }
      const r = issueCert({ projectDir: root, milestone: values.milestone, deliverableId: values.deliverable, registry });
      const c = r.cert;
      emit(ok({ file: r.file, cert: c }), [
        `已出证书：${r.file}`,
        `  里程碑 ${c.milestone}｜交付物 ${c.deliverable.id} v${c.deliverable.version}｜决策 ${c.decision.id}｜签收人 ${c.signer.signed_by} ${c.signer.signed_at}`,
        `  self_sha256 ${c.self_sha256}`,
        `  下一步  交给验收人核：project verify-cert "${path.basename(r.file)}" --root "<项目目录>"（或 --self 只验内部自洽）`,
      ]);
      return 0;
    }
    if (sub === 'adopt') {
      const r = adoptProject({ projectDir: root, actor: actorOf(values.by), dryRun: Boolean(values['dry-run']) });
      const head = r.dryRun ? 'dry-run（只列不写）' : '已补记';
      emit(ok({ adopted: r.adopted, dryRun: r.dryRun }), [
        r.adopted.length ? `${head} ${r.adopted.length} 个对象：${r.adopted.map((x) => `${x.kind}/${x.id}`).join('、')}` : '没有需要补记的对象',
        ...(r.adopted.length && !r.dryRun ? ['  下一步  project verify --root <项目目录> —— 输出会列出哪些是补记的（不许静默）'] : []),
      ]);
      return 0;
    }
    usage(`不认识的 project 子命令：${sub}\n\n${USAGE}`);
  } catch (e) {
    if (!json || !(e instanceof CouncilError)) throw e;
    // R29 契约：失败也是 { ok:false, failures:[{ code, path, expected, actual, next }] }；actual 放完整消息（自带「下一步」时 next 取消息里那句）
    console.log(JSON.stringify({ ok: false, checked: 0, failures: [{ code: e.code, path: '', expected: '', actual: e.message, next: hintFor(e.code)?.next ?? '' }] }, null, 2));
    return e.code === 'E_USAGE' ? 1 : 2;
  }
}
