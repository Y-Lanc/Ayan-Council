#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 会商台 CLI。规格：共享文件夹 03-共同/会商台.md（v1.6）；契约：总包 _shared/接口契约.md。
// 命令：run（一键一轮）/ freeze / seat / collect / tally / chart。
import fs from 'node:fs';
import path from 'node:path';
import { createInterface as createRl } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { CONTRACT } from './lib/contract.mjs';
import { CouncilError, assert, loadCouncil, localStamp } from './lib/validate.mjs';
import { hintFor } from './lib/hints.mjs';
import { doctor, renderDoctor, upgradeCouncil, renderUpgrade } from './lib/doctor.mjs';
import { freeze } from './lib/roster.mjs';
import { assertAuthor, assertSigner, assertDecisionMaker } from './lib/identity.mjs';
import { openSeats, cleanSeats } from './lib/seat.mjs';
import { collect } from './lib/collect.mjs';
import { runRound, finish } from './lib/run.mjs';
import { substitute } from './lib/substitute.mjs';
import { SEVERITIES, stageOf, openReview, collectReview, failReview, addIssue, closeIssue, waiveIssue, finalize, verifyFinal, verifyClosure, loadIssues, sealCouncil } from './lib/pipeline.mjs';
import { traceTask, traceCommand } from './lib/task-trace.mjs';
import { createTaskBoard } from './lib/task-board.mjs';
import { traceText, traceHtml } from './lib/task-trace-view.mjs';
import { candidateHtml } from './lib/task-review-view.mjs';
import { startServer } from './lib/serve.mjs';
// 2.1 满血处理层：工作单
import { loadCard, runCard, listReports, showReport } from './lib/work.mjs';
// 1B 派活层：任务卡（一卡一目录 work/<卡号>/）
import { cliArg, taskCommand, checkTaskOptions, settlementArgs, executionNotice, planText } from './lib/task-guide.mjs';
import { liveStep, liveSummary } from './lib/task-live.mjs';
import { localAdvice, singleLine } from './lib/task-direction.mjs';
import { deliveryReceipt, archiveDelivery, previewDelivery, decideDelivery, previewCandidate, previewDispatch, executeWork, settleAttempt, loadTaskCard, createWork, transition, runVerify, collectResult, listWorks, readWork, verifyJournal, unlock, inspectScript, approveScript, recoveryInfo, recoverWork, lockInfo, APPROVERS, auditWork } from './lib/taskflow.mjs';
import { cmdProject } from './cmd-project.mjs';
import { propose as signoffPropose, accept as signoffAccept, reject as signoffReject, list as signoffList, registryPath } from './lib/signoff.mjs';
import { ask as mailAsk, letter as mailLetter, sync as mailSync, status as mailStatus, boxPaths } from './lib/mailbox.mjs';
import { tick as triggerTick, runForever as triggerRun } from './lib/trigger.mjs';
import { linesSummary, callModel } from './lib/providers.mjs';

// 版本号从 package.json 读，避免两处各写一份、迟早不一致（R3-9）
const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '0.0.0-unknown';
  }
})();

const OPTIONS = {
  version: { type: 'boolean', short: 'v' },
  help: { type: 'boolean', short: 'h' },
  roster: { type: 'string' },
  'agents-dir': { type: 'string' },
  round: { type: 'string' },
  seat: { type: 'string' },
  from: { type: 'string' },
  fail: { type: 'string' },
  detail: { type: 'string' },
  respond: { type: 'boolean' },
  clean: { type: 'boolean' },
  mode: { type: 'string' },
  'max-tokens': { type: 'string' },
  dir: { type: 'string' },
  timeout: { type: 'string' },
  'no-tally': { type: 'boolean' },
  'no-chart': { type: 'boolean' },
  by: { type: 'string' },
  model: { type: 'string' },
  thought: { type: 'string' },
  name: { type: 'string' },
  add: { type: 'boolean' },
  close: { type: 'string' },
  waive: { type: 'string' },
  list: { type: 'boolean' },
  severity: { type: 'string' },
  problem: { type: 'string' },
  location: { type: 'string' },
  evidence: { type: 'string' },
  note: { type: 'string' },
  'no-wait': { type: 'boolean' },
  collect: { type: 'string' },
  doc: { type: 'string' },
  from2: { type: 'string' },
  to: { type: 'string' },
  summary: { type: 'string' },
  accept: { type: 'string' },
  reject: { type: 'string' },
  requires: { type: 'string' },
  registry: { type: 'string' },
  ask: { type: 'string' },
  sync: { type: 'boolean' },
  watch: { type: 'boolean' },
  interval: { type: 'string' },
  once: { type: 'boolean' },
  'max-calls': { type: 'string' },
  'review-model': { type: 'string' },
  'call-timeout': { type: 'string' },
  port: { type: 'string' },
  root: { type: 'string' },
  card: { type: 'string' },   // 2.1：work new 的工作单文件
  index: { type: 'string' },  // 指定一条需单独批准的脚本，按展示顺序从 1 开始
  id: { type: 'string' },     // 2.1：work run/show 的工作单编号
  'dry-run': { type: 'boolean' },
  letter: { type: 'boolean' },
  'no-auto-reply': { type: 'boolean' },
  subject: { type: 'string' },
  'body-file': { type: 'string' },
  reason: { type: 'string' },
  abandon: { type: 'string' },
  json: { type: 'boolean' },
  html: { type: 'boolean' },
  self: { type: 'boolean' },
  // ── 2.0 项目档案层（project 子命令）──
  goal: { type: 'string' },
  title: { type: 'string' },
  privacy: { type: 'string' },
  under: { type: 'string' },
  acceptance: { type: 'string' },
  owner: { type: 'string' },
  'depends-on': { type: 'string' },
  task: { type: 'string' },
  project: { type: 'string' },
  demo: { type: 'boolean' },
  live: { type: 'boolean' },
  attempt: { type: 'string' },
  outcome: { type: 'string' },
  'input-tokens': { type: 'string' },
  'output-tokens': { type: 'string' },
  decision: { type: 'string' },
  tasks: { type: 'string' },
  candidate: { type: 'string' },
  'tool-version': { type: 'string' },
  'spec-version': { type: 'string' },
  supersedes: { type: 'string' },
  witness: { type: 'string' },
  'dl-version': { type: 'string' },
  deliverable: { type: 'string' },
  milestone: { type: 'string' },
  'no-retally': { type: 'boolean' },
  'self-sign-reason': { type: 'string' },
  'task-root': { type: 'string', multiple: true },
  'show-candidates': { type: 'boolean' },
  'project-root': { type: 'string', multiple: true },   // M3：项目台扫描面（可重复；逗号分隔也认）
  'wake-dir': { type: 'string' },        // 2.1：叫醒信号目录（本侧写 wake-manual.json）
  'wake-peer-file': { type: 'string' },  // 2.1：对侧信号文件（默认同目录 wake-manual-peer.json）
};

const USAGE = `会商台 council ${VERSION}（零依赖）

  身份是自报字符串，防误操作、不防冒充。人工署名用 --by，标明 --by 的写操作中 --by 必填，不默认。
  签收、退回、冻结、清席、封存只认签收员或裁定员。查询和自动同步无需署名。替补的 --by 表示模型。
  node council.mjs run <packet.md|council 目录> [--round N] [--timeout 秒] [--agents-dir 目录]
                      [--no-tally] [--no-chart]
      传入议题包时须加 --by <签收人>，已有场次目录无需重复署名。
      一条命令跑一轮：冻结（给的是包）→ 开席 → 等席位交卷 → 自动收票；
      投票轮末尾自动计票并出图。席位要由宿主开新会话触发（CLI 不调模型）。
  node council.mjs chart [--dir <council 目录>]
      重出结论图 conclusion.svg（同时刷新 conclusion.md/.json）。
  node council.mjs freeze <packet.md> --by <签收人> [--roster <本机映射.json>]
      算 sha256、写 roster、建席目录。缺 model_key 的本地映射 → 整场拒收。
  node council.mjs seat <council 目录> [--round N] [--seat 席名] [--agents-dir 目录] [--respond | --clean --by <签收人>]
        [--mode host|direct]
        host：开宿主席位（写席位定义 + 调度词）；direct：脚本直调模型、脚本落盘（模型没有文件系统）。
      开席：把冻结包字节原文写进席位定义，并生成调度提示词。--clean 清掉本场次的席位定义。
  node council.mjs collect --seat <席名> [--round N] [--from <席位输出文件>] [--dir <council 目录>]
      收一席原文 → 解析 → 校验 → 写 votes/。
  node council.mjs collect --seat <席名> --fail <429|502|timeout|no_vote> [--detail "…"]
      席位失败：留一条失败记录（只追加），不静默当成「没人反对」。
  node council.mjs collect --seat <常驻席名> --respond --from <回应文件>
      收常驻席对咨询票的回应。
  node council.mjs substitute --seat <被替的席> [--by <model_key>] --reason "为什么换" [--dir <council 目录>]
      记一行「替补：谁替谁、原因」。替补本身必须在 freeze 前写进议题包并解析成功。
  node council.mjs doctor [--root <目录>[,<目录>]] [--dir <场次>]
      体检：Node 版本、两份配置、drop 目录、各场次的数据格式版本、触发器心跳——每条给下一步。
  node council.mjs upgrade --dir <场次> [--dry-run]（也可给多个路径）
      给旧场次补数据格式标记（只动 host.json 的 schema 字段，不改任何证据文件）。
  node council.mjs status [--dir <council 目录>]
      看流水线走到哪一步、下一步缺什么。
  node council.mjs review [--dir <council 目录>] --model <模型 id> [--thought high] [--timeout 秒] [--no-wait]
      决策完之后自动交接审核：开审核席 → 等交卷 → 把审核提的问题写进 issues.json。
  node council.mjs review [--dir <council 目录>] --abandon <审核席名> [--by <记录人>] --reason "为什么放弃"  记宿主席没交卷（不再挡门）
  node council.mjs issue [--dir <council 目录>] [--list]
      --add --by <作者> --severity high|medium|low --problem "…" [--location "…"] [--evidence "…"]   提一个问题
      --close I01 --by <作者> [--note "…"]                                                           关掉（写清怎么修的）
      --waive I01 --by 裁定员 --reason "…"                                                 决策人豁免
  node council.mjs finalize [--dir <council 目录>]
      门禁：计过票 + 审核交过卷 + 高/中问题全关或豁免 → 生成 final/ 终稿（含 manifest 与 sha256）。
  node council.mjs project new <项目id> --root <父目录> --goal "<目标>" --privacy <官方|中转|本机>
      项目档案层（2.0）：建项目 → link 挂接一场真实会商为决策节点 → task / milestone / deliver → 签收 → certify 出完成证书。
      另有 project adopt（给手搭对象补记创建事件，R48）；全部子命令看 project --help。
  node council.mjs project status [--root <项目目录>] [--json]
      只读汇总：决策/任务/里程碑/交付物/证书/签收 + 最近事件。
  node council.mjs project verify --root <项目目录> [--json] [--no-retally]
      项目档案层全量校验（R01–R48）：六件套哈希、重推票表、快照三层重算、孤儿/环/依赖、按日志重算任务状态、日志链、status 推导。
      证书按「前缀」绑日志：出证后追加不红，输出写明；有没算完的项时第一行是「校验通过（有 N 项未完成：…）」（R46）。
      退出码：0 全过且至少验 1 项 / 1 用法错 / 2 判据不成立（空项目也是 2，R28）/ 3 环境不满足。
  node council.mjs project verify-cert <cert.json> [--root <项目目录> | --self] [--json]
      完成证书双验法（R26）：--root 逐文件重算原文件；--self 只验内部自洽（输出注明未验原文件）。
  node council.mjs seal [--dir <council 目录>] --by <签收人> --note "为什么中止、什么时候再拿出来"
      封存：不改结论、不销问题，只记一笔。封存后不再出终稿。
  node council.mjs serve [--root <扫描目录>] [--port 8799] [--task-root <任务运行根> [--show-candidates]]
      使用指南在 /guide。--port 0 由系统分配端口，以本次打印地址为准。
      任务追踪仅显示明确指定的运行根。首页列出待验收卡和近期任务，在终端确认。
      --show-candidates 另允许本机查看待复核、待验收或仅限本机的候选正文。请只在可信设备上启用。
      场次详情、任务和信件供查阅。冻结、向导提交、文档签收和已启用的叫醒会写入文件。
  node council.mjs work new --card <工作单.json> --root <运行根>
  node council.mjs work run --id W01 --root <运行根> [--dry-run]
  node council.mjs work list --root <运行根>   /   work show --id W01 --root <运行根>
      2.1 满血处理层：带材料的工作单 → 裸模型直调 → reports/ 结构化产物
      （conclusion + basis + unknowns + next；预算双闸 max_tokens / max_cny，超了停不自动加）。
  node council.mjs task new --card <任务卡.json> --root <运行根>
  node council.mjs task from-project --project <项目编号> --task <T##> --card <模板.json> --root <运行根>
  node council.mjs task preview --id <卡号> --root <运行根> [--json]
  node council.mjs task candidate --id <卡号> --root <运行根> [--json | --html]
      --html 输出本机阅读副本，含交件正文、依据与未决项。
  node council.mjs task delivery --id <项目卡号> --root <运行根> --dl-version <X.Y.Z> [--json]
  node council.mjs task accept --id <项目卡号> --root <运行根> --dl-version <X.Y.Z> [--note "说明"]
  node council.mjs task return --id <项目卡号> --root <运行根> --reason "退回原因"
  node council.mjs task archive|receipt --id <项目卡号> --root <运行根> [--json]
      delivery 只读预览。accept 放行入档或 return 退回均由 验收人 在终端决定。
      archive 只继续已经放行的原目标。receipt 复查原交件及项目记录，不改变已有文件。
  node council.mjs task approve|dispatch|apply --id <卡号> --root <运行根> [--note "…"]
  node council.mjs task dispatch --demo --id <演练卡号> --root <运行根>
  node council.mjs task dispatch --live --id <实际执行卡号> --root <运行根>（须先取得授权，可能计费）
  node council.mjs task settle --id <卡号> --root <运行根> --attempt <尝试号> --evidence "依据"
        --outcome not-sent  或  --outcome sent --input-tokens <输入> --output-tokens <输出>
  node council.mjs task collect|verify --id <卡号> --root <项目根> [--json]
  node council.mjs task reject --id <卡号> --root <项目根> --reason "为什么退"
  node council.mjs task approve-script --id <卡号> --root <项目根> --index <命令序号，从 1 开始>
  node council.mjs task fail --id <卡号> --root <项目根> --reason "为什么失败"
  node council.mjs task recover|retry|unlock --id <卡号> --root <项目根>
      recover 核对并补齐被中断的本地写入，不重派。retry 封存失败尝试并回到待核卡。
      同一卡 failed 两次 → 锁死 failed-locked（1B-D6），唯一出口是 unlock 人工解锁回 draft（批准人终端输入）。
  node council.mjs task trace --id <卡号> --root <运行根> [--json | --html]
      从议题和任务核对到收件、候选、签收记录与交付。只读，--html 输出离线快照。
  node council.mjs task audit --id <卡号> --root <项目根> [--json]
      只读检查日志与历次封存清单。旧文件缺失、更改或多出，都会列明并返回失败。
  node council.mjs task list [--root <项目根>]   /   task show --id <卡号> --root <项目根> [--json]
      1B 派活层：一卡一目录 work/<卡号>/，材料进只读区；状态机 draft→approved→dispatched→
      collected→verified→applied|rejected。approve/dispatch/apply/reject 的批准人只能在终端交互输入
      （不提供 --by，管道/无头一律拒）；复核甲和复核乙分别核卡、核成果。派活人必须为批卡人。脚本一次一批。最终结果由 验收人 验收。
      journal 哈希链防删改（task show 给校验结果）；当天累计 max_cny > ¥20 拒派。手工同卡重派按替换计，实际执行逐次保留预留。
  node council.mjs signoff --root <目录> --doc <相对路径> --from <v1.9-proposed> --to <v1.9> --summary "改了什么" --by <作者>
      发起一条签收（记文档 sha256）。
  node council.mjs signoff --root <目录> --accept S01 --by 签收员 [--note "…"]
      签收：先比对 sha256（文档被改过就拒签），通过后把版本号从 proposed 改成正式号。
  node council.mjs signoff --root <目录> --reject S01 --by 签收员 --requires "第 1 条；第 2 条"
      退回：必须逐条写必改项。
  node council.mjs mailbox --root <共享根> --letter --subject "这封信说什么" --body-file <正文.md> --by <作者> [--to 签收员] [--note "附言"] [--no-auto-reply]
      普通信件（不需要签收簿）：正文复制进信箱，对方回信写到 reply_file，sync 时代为归档。--no-auto-reply = 这封要人看，别让自动桥回。
  node council.mjs mailbox --root <共享根> --ask S02 --by <作者> [--note "附言"]
      把一条待签的签收发到共享信箱（出/），并写一份人读版；不替任何人签。
  node council.mjs mailbox --root <共享根> --sync [--registry <签收簿>]
      自动收取回执（入/）：校验签收人和文档，收取与同步用 system:receipt 留痕，然后记账；收完移到 已处理/。
  node council.mjs mailbox --root <共享根> --watch [--interval 10]
      常驻盯信箱：入/ 里一出现回执就自动记账（我这边不用人守着）。
  node council.mjs trigger <运行目录> [--once] [--interval 10] [--max-calls 64] [--call-timeout 180] [--review-model <模型>]
      触发器：事件落盘就自动干活。E1 逐席直调模型跑完所有非投票轮（盲答 / 质证）+ E2 收齐；E3 计票后自动审核；E4 只算门禁。投票轮与终稿永远留人。
      --once 扫一遍就退；不给就常驻。四道闸：幂等 / 上限 / 失败不补位 / 一席一份材料。
  node council.mjs mailbox --root <共享根> [--list]
      看信箱状态：发了什么、回执到了没、签了没。
  node council.mjs signoff --root <目录> [--list] [--registry <签收簿路径>]
      看签收簿。共享用的登记簿可以用 --registry 指到共享文件夹。
  node council.mjs verify <final 目录>
      核对终稿原件，单独查看收尾记录请用下一条。
  node council.mjs verify-closure <场次目录>
      另核逐次散席附录、清席备份和原终稿摘要。
  node council.mjs tally [--dir <council 目录>] [--no-chart]
      校验隐私/线路 → 计票 → 写 conclusion.md / conclusion.json / tally.json / conclusion.svg。

拒收退出码 2（stderr 以「拒收 [错误码]」开头）；用法错误 1；其它异常 3。`;

const rel = (p) => {
  const r = path.relative(process.cwd(), p);
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p;
};
const intOr = (v) => (v === undefined ? undefined : Number(v));
const usage = (message) => new CouncilError('E_USAGE', message);

function resolveCouncil(values, positional) {
  if (values.dir) return path.resolve(values.dir);
  if (positional.length) return path.resolve(positional[0]);
  if (fs.existsSync(path.join(process.cwd(), 'roster.json'))) return process.cwd();
  throw new CouncilError('E_NO_COUNCIL', '不知道是哪一场：请在 council 目录里运行，或用 --dir <council 目录>');
}

function printTally(dir, conclusion, detail, svg) {
  const list = (xs) => (xs.length ? xs.join(' ') : '无');
  const lines = [
    `计票完成：${conclusion.status === 'ok' ? '结论有效' : `建议稿（不出通过）——${(detail.status_reasons ?? []).join('；') || '见结论'}`}`,
    `  通过    ${list(conclusion.passed)}`,
    `  不通过  ${list(conclusion.failed)}`,
    `  未决    ${list(conclusion.unresolved)}`,
    `  弃权    ${list(conclusion.abstained)}`,
    `  常驻在场 ${detail.quorum.present}/${detail.quorum.present + detail.quorum.absent.length}；作废票 ${detail.void_votes.length}；席位失败 ${conclusion.seat_failures.length}；咨询票 ${conclusion.advisory.length}（未回应 ${detail.unresponded.length}）`,
    `  → ${rel(path.join(dir, 'conclusion.md'))}`,
  ];
  if (svg) lines.push(`  → ${rel(svg)}`);
  console.log(lines.join('\n'));
}

// freeze 和 run <packet.md> 共用同一条冻结入口，run <场次目录> 不再冻结。
function freezePacket(packet, values) {
  const by = assertSigner(values.by, { action: '冻结' });
  return freeze(path.resolve(packet), { by, rosterFile: values.roster ? path.resolve(values.roster) : undefined });
}

function cmdFreeze(values, rest) {
  if (rest.length !== 1) throw usage('用法：freeze <packet.md> --by <签收人> [--roster <本机映射.json>]');
  const r = freezePacket(rest[0], values);
  const out = [
    `已冻结 ${r.packetSha256}`,
    `  包      ${rel(path.resolve(rest[0]))}`,
    `  目录    ${rel(r.councilDir)}`,
    `  席位    ${r.seats.join(', ') || '（无）'}`,
  ];
  if (r.remapped.length) out.push(`  重映射  ${r.remapped.join(', ')}（包里写的是对侧 id，已按本地 roster 解析）`);
  if (r.overSoftLimit) out.push(`  提醒    席位超过软上限 ${CONTRACT.softSeatLimit}，规格要求先跟决策人说一句为什么`);
  // 议题包的 created 在未来 = 记录链时间顺序不成立（自用试跑时审核席抓到的 I03）
  const frozenPacket = (() => { try { return loadCouncil(r.councilDir).packet; } catch { return null; } })();
  const createdMs = Date.parse(frozenPacket?.created ?? '');
  if (Number.isFinite(createdMs) && createdMs > Date.now() + 10 * 60 * 1000) {
    out.push(`  提醒    议题包的 created（${frozenPacket.created}）在未来：结论时间会早于"包创建时间"，复核时会被当成记录链矛盾`);
  }
  out.push(`  下一步  node council.mjs run "${rel(r.councilDir)}" --round 1`);
  console.log(out.join('\n'));
}

async function cmdSeat(values, rest) {
  const dir = resolveCouncil(values, rest);
  const agentsDir = values['agents-dir'];
  if (values.clean) {
    const by = assertSigner(values.by, { action: '清理席位' });
    const r = cleanSeats(dir, { by, round: intOr(values.round), agentsDir });
    console.log(`已清理 ${rel(dir)} 的席位定义：删了 ${r.removed.length} 个${r.skipped.length ? `，跳过 ${r.skipped.length} 个（不是本场次的，没动）` : ''}`);
    return;
  }
  const mode = values.mode ?? 'host';
  // direct 直调的参数先校验：NaN 会静默传给 callModel（R3-11）
  const directMaxTokens = values['max-tokens'] === undefined ? 6000 : Number(values['max-tokens']);
  const directTimeoutSec = values.timeout === undefined ? 180 : Number(values.timeout);
  if (mode === 'direct') {
    assert(Number.isInteger(directMaxTokens) && directMaxTokens > 0, 'E_USAGE', `--max-tokens 要是正整数：${values['max-tokens']}`, { got: values['max-tokens'] });
    assert(Number.isFinite(directTimeoutSec) && directTimeoutSec > 0, 'E_USAGE', `--timeout 要是正数（秒）：${values.timeout}`, { got: values.timeout });
  }
  const r = openSeats(dir, { round: intOr(values.round), seat: values.seat, agentsDir, respond: values.respond, mode });
  if (r.direct) {
    // 直调：模型只回文本，落盘由这里做——它没有文件系统，也就不存在「写到别处」。
    // 逐席容错：一席失败（调用错/交的 JSON 不合法/空回复）不影响其他席；已经交过的跳过，重跑不重复烧调用（R3-4）。
    const roster = JSON.parse(fs.readFileSync(path.join(dir, 'roster.json'), 'utf8'));
    const failed = [];
    for (const p of r.plan) {
      // 已交判定按轮次分：回应轮看 responses/，投票轮看 votes/（坏 JSON 留下的原文不算交过，R3-13），盲答轮看非空原文
      const rawPath = path.join(dir, 'raw', `${p.seat}.r${r.round}.txt`);
      const done = values.respond
        ? fs.existsSync(path.join(dir, 'responses', `${p.seat}.json`))
        : r.isVoteRound
          ? fs.existsSync(path.join(dir, 'votes', `${p.seat}.json`))
          : fs.existsSync(rawPath) && fs.readFileSync(rawPath, 'utf8').trim().length > 0;
      if (done) { console.log(`${p.seat.padEnd(8)} 已交过，跳过`); continue; }
      const pm = roster.seats[p.seat].provider_model;
      try {
        const res = await callModel({ providerModel: pm, system: '', user: p.body, maxTokens: directMaxTokens, timeoutMs: directTimeoutSec * 1000 });
        if (!String(res?.text ?? '').trim()) {
          const reason = '空回复：模型没有回内容';
          failed.push({ seat: p.seat, reason });
          console.log(`${p.seat.padEnd(8)} 失败：${reason}（其余席继续）`);
          continue;
        }
        fs.mkdirSync(path.dirname(p.outPath), { recursive: true });
        fs.writeFileSync(p.outPath, res.text, 'utf8');
        if (!values.respond && !r.isVoteRound && fs.existsSync(rawPath) && fs.readFileSync(rawPath, 'utf8').trim().length === 0) {
          fs.rmSync(rawPath);
        }
        const c = collect(dir, { seat: p.seat, round: r.round, from: p.outPath, respond: Boolean(values.respond) });
        const got = values.respond ? `回应 ${c.responses} 条 → ${c.stored}` : `${c.stored ?? c.votes ?? ''}${c.votes ? `（选票 ${c.count} 条）` : ''}`;
        console.log(`${p.seat.padEnd(8)} 直调 ${pm}：${res.text.length} 字 → ${got}`);
      } catch (e) {
        failed.push({ seat: p.seat, reason: e.code ?? e.message });
        console.log(`${p.seat.padEnd(8)} 失败：${e.code ?? e.message}（其余席继续）`);
      }
    }
    console.log('direct 模式：隔离记录写在 host.json 的 isolation.runs（模型没有文件系统，不改路径限制声明）。');
    if (failed.length) {
      throw new CouncilError('E_NO_RAW', `direct 有 ${failed.length} 席没成：${failed.map((x) => `${x.seat}=${x.reason}`).join('、')}；修好后重跑（已交过的席会跳过）`, { failed });
    }
    return;
  }
  for (const g of r.generated) {
    console.log(`${g.seat.padEnd(8)} ${g.name}${g.changed ? '（内容有变，已覆盖）' : ''}\n         输出 ${g.out}`);
  }
  console.log(`调度提示词：${rel(r.dispatchFile)}\n  新开一个会话，把这份文件的全文作为第一条消息发出去（里面没有议题内容）。`);
}

function cmdCollect(values) {
  if (!values.seat) throw usage('collect 必须带 --seat <席名>');
  const dir = resolveCouncil(values, []);
  const r = collect(dir, {
    seat: values.seat,
    round: intOr(values.round),
    from: values.from ? path.resolve(values.from) : undefined,
    fail: values.fail,
    detail: values.detail,
    respond: values.respond,
  });
  if (r.failed) {
    console.log(`已记失败：席「${r.seat}」第 ${r.round} 轮 ${r.failed} → ${r.error}`);
  } else if (r.responses) {
    console.log(`已收回应：席「${r.seat}」${r.responses} 条 → ${r.stored}`);
  } else if (r.votes) {
    const warn = r.errors.length ? `\n  作废预警 ${r.errors.length} 条（计票时不计入赞成）：${r.errors.map((e) => `${e.candidate_id}（${e.problems.join('；')}）`).join('，')}` : '';
    console.log(`已收选票：席「${r.seat}」第 ${r.round} 轮 ${r.count} 票 → ${r.votes}${warn}`);
  } else {
    console.log(`已收原文：席「${r.seat}」第 ${r.round} 轮 → ${r.stored}`);
  }
}

function cmdTally(values, rest) {
  const dir = resolveCouncil(values, rest);
  // 先确认这是会场（loadCouncil 会重算 sha256）：不是会场就一个字节都不动。
  // 原来先删后验证，曾在普通目录里误删同名文件（审查 R7）。
  loadCouncil(dir);
  // 确认过身份再清旧结论：计票失败时不留上一版的结论冒充本次结果。
  for (const f of ['conclusion.json', 'conclusion.md', 'tally.json', 'conclusion.svg']) {
    fs.rmSync(path.join(dir, f), { force: true });
  }
  const { conclusion, detail, svg } = finish(dir, { chart: !values['no-chart'] });
  printTally(dir, conclusion, detail, svg);
}

// 一条命令跑一轮。席位由宿主开新会话触发；这里等落盘、自动收票、投票轮顺带计票出图。
async function cmdRun(values, rest) {
  let dir;
  let round = intOr(values.round);
  if (rest.length && rest[0].endsWith('.md')) {
    const r = freezePacket(rest[0], values);
    dir = r.councilDir;
    console.log(`已冻结 ${r.packetSha256}\n  目录 ${rel(dir)}`);
    if (round === undefined) round = 1;
  } else {
    dir = resolveCouncil(values, rest);
  }
  const res = await runRound(dir, {
    round,
    agentsDir: values['agents-dir'],
    timeoutMs: values.timeout ? Number(values.timeout) * 1000 : undefined,
    onProgress: (line) => console.log(line),
  });
  const ok = res.collected.map((c) => c.seat);
  const bad = res.failed.map((f) => `${f.seat}(${f.error_class})`);
  console.log(`\n本轮收齐：${ok.length ? ok.join('、') : '无'}${bad.length ? `；未收：${bad.join('、')}` : ''}`);
  if (res.isVoteRound && !values['no-tally']) {
    const { conclusion, detail, svg } = finish(dir, { chart: !values['no-chart'] });
    printTally(dir, conclusion, detail, svg);
  } else if (!res.isVoteRound) {
    console.log(`\n下一步：读 raw/*.r${res.round}.txt 归并出 candidates.json，再跑：`);
    console.log(`  node council.mjs run "${rel(dir)}" --round ${res.round + 1}`);
  }
}

function cmdSubstitute(values) {
  if (!values.seat) throw usage('substitute 必须带 --seat <被替的席>');
  const dir = resolveCouncil(values, []);
  const r = substitute(dir, { seat: values.seat, modelKey: values.by, reason: values.reason });
  console.log(`已记替补：席「${r.record.seat}」← ${r.record.model_key}（${r.record.provider_model}）`);
  console.log(`  原因：${r.record.reason}`);
  console.log(`  共 ${r.count} 条 → substitutions.json（计票时会写进结论「席位失败」节）`);
}

function cmdChart(values, rest) {
  const dir = resolveCouncil(values, rest);
  const { detail, svg } = finish(dir, { chart: true });
  const standing = detail.seats.filter((s) => s.standing).length;
  console.log(`图已写出：${rel(svg)}（${detail.candidates.length} 候选 × ${standing} 常驻席）`);
}


function cmdDoctor(values, rest) {
  const roots = (values.root ?? rest[0] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const r = doctor({ roots, dir: values.dir ? path.resolve(values.dir) : null });
  console.log(renderDoctor(r));
}

function cmdUpgrade(values, rest) {
  const targets = [];
  if (values.dir) targets.push(path.resolve(values.dir));
  for (const x of rest) targets.push(path.resolve(x));
  if (!targets.length) throw usage('upgrade 要给场次目录：upgrade --dir <场次> [--dry-run]（批量：给多个路径或对 --root 里的每个场次逐个跑）');
  const results = targets.map((d) => upgradeCouncil(d, { dryRun: Boolean(values['dry-run']) }));
  console.log(renderUpgrade(results));
  return results.some((x) => x.action === 'refuse') ? 2 : 0;
}

function cmdStatus(values, rest) {
  const dir = resolveCouncil(values, rest);
  const st = stageOf(dir);
  console.log('身份是自报字符串，防误操作、不防冒充。');
  console.log(`场次 ${st.dir}`);
  for (const x of st.stages) {
    if (x.key === 'sealed' && !x.done) continue;
    const label = x.key === 'finalized' ? '终稿清单 final/manifest.json' : x.label;
    console.log(`  ${x.done ? '✔' : '✗'} ${label}`);
  }
  const open = st.open;
  if (open.length) {
    console.log('');
    console.log('未关的问题：');
    for (const i of open) console.log(`  ${i.id} [${i.severity}] ${i.problem}（${i.location}）`);
  }
  console.log('');
  if (st.sealed) {
    console.log('场次已封存，保留现有记录。');
    return;
  }
  const next = st.stages.find(x => !x.done && x.key !== 'sealed');
  if (next) {
    console.log(`下一步：${next.key === 'finalized' ? '生成终稿并核对清单' : next.label}`);
    return;
  }
  try {
    const proof = verifyClosure(dir);
    console.log(`终稿和 ${proof.count} 份散席附录已联合核验。`);
  } catch (error) {
    console.log(`下一步：核对终稿和散席记录。${error.message}`);
    console.log('请先用 verify 核对原终稿。已有散席附录时再用 verify-closure 联合核验。');
  }
}

function cmdIssue(values, rest) {
  const dir = resolveCouncil(values, rest);
  if (values.close) {
    const by = assertAuthor(values.by, { action: '关闭问题' });
    const r = closeIssue(dir, { id: values.close, note: values.note, by });
    console.log(`已关闭 ${r.id}${values.note ? `：${values.note}` : ''}`);
    return;
  }
  if (values.waive) {
    const by = assertDecisionMaker(values.by, { action: '豁免问题' });
    const r = waiveIssue(dir, { id: values.waive, by, reason: values.reason });
    console.log(`已豁免 ${r.id}（决策人）${values.reason ? `：${values.reason}` : ''}`);
    return;
  }
  if (values.add) {
    assert(SEVERITIES.includes(values.severity), 'E_ISSUE', 'severity 只能是 ' + SEVERITIES.join(' / '), { severity: values.severity });
    assert(values.problem?.trim(), 'E_ISSUE', 'problem 不能为空（说不出问题就不算问题）', {});
    const by = assertAuthor(values.by, { action: '提出问题' });
    const r = addIssue(dir, {
      severity: values.severity, problem: values.problem, location: values.location, evidence: values.evidence, raisedBy: by,
    });
    console.log(`已提问题 ${r.id}（共 ${r.total} 条）`);
    return;
  }
  const arr = loadIssues(dir);
  if (!arr.length) { console.log('还没有问题记录。'); return; }
  for (const i of arr) {
    console.log(`${i.id} [${i.severity}/${i.status}] ${i.problem}（${i.location}）— ${i.raised_by}${i.note ? `；${i.note}` : ''}`);
  }
}

async function cmdReview(values, rest) {
  const dir = resolveCouncil(values, rest);
  // 只收不新开：审核席由别处触发（或手工交卷）时用
  if (values.collect) {
    const r = collectReview(dir, { name: values.collect, from: values.from ? path.resolve(values.from) : undefined });
    console.log(`审核结果：${r.verdict}，提了 ${r.issues.length} 条问题${r.issues.length ? `（${r.issues.join('、')}）` : ''}`);
    return;
  }
  // 宿主审核席确定不会交卷：由人写清原因记失败，不再挡「审核席交卷」
  if (values.abandon) {
    const r = failReview(dir, { name: values.abandon, reason: values.reason ?? values.note, by: values.by?.trim() || undefined });
    console.log(`已记审核席「${r.seat}」没交卷（${r.already ? '沿用之前那条记录，' : ''}原因：${r.failed.reason}）`);
    console.log('这一位不再挡「审核席交卷」；要独立审核请再开一位与作答席不同模型的审核席。');
    return;
  }
  if (!values.model) throw usage('review 必须给 --model（换线路的审核模型 id，例如 relay/another-model）');
  // --timeout 先验再用：NaN 会让「Date.now() - t0 > NaN」永远为假，等待循环变成死等（R2G-1-9）；
  // 校验放在开席之前，免得报用法错误前先污染 review.json 和席位定义（FIX-10）
  const timeoutSec = values.timeout === undefined ? 600 : Number(values.timeout);
  assert(Number.isFinite(timeoutSec) && timeoutSec > 0, 'E_USAGE', `--timeout 要是正数（秒）：${values.timeout}`, { got: values.timeout });
  const seat = openReview(dir, {
    agentsDir: values['agents-dir'], model: values.model, name: values.name, thought: values.thought ?? 'high',
    mode: values.mode ?? 'host',
  });
  if (seat.mode === 'direct') {
    // 直调审核：模型只回文本，落盘与收卷都由脚本做；任一步失败都自动记失败，原错照旧抛出
    let r;
    // 空回复这种失败，failed.reason 只写原因本身（会被终稿「三、审核」和 finalize 报错原样引用）；
    // 报错消息不变（带后半截指点），其余失败（调用出错、非 JSON 等）照旧用报错消息当原因
    let emptyReplyReason;
    try {
      const res = await callModel({ providerModel: values.model, system: '', user: seat.body, maxTokens: 8000, timeoutMs: timeoutSec * 1000 });
      if (!String(res?.text ?? '').trim()) {
        emptyReplyReason = '空回复：模型回了空文、没有内容（未落盘）';
        throw new CouncilError(
          'E_NO_RAW',
          `审核席 ${seat.seat}（direct）空回复：模型回了空文、没有内容（未落盘）；这一位已自动记失败、不再挡出终稿；重跑同一条命令会再开一位审核席`,
          { seat: seat.seat },
        );
      }
      fs.mkdirSync(path.dirname(seat.outPath), { recursive: true });
      fs.writeFileSync(seat.outPath, res.text, 'utf8');
      r = collectReview(dir, { name: seat.seat, from: seat.outPath });
    } catch (e) {
      try {
        failReview(dir, { name: seat.seat, reason: emptyReplyReason ?? String(e?.message || e || '审核失败'), by: '脚本' });
      } catch { /* failReview 自身出错不许盖住原来的错 */ }
      throw e;
    }
    console.log(`审核席 ${seat.seat}（direct）交卷：${r.verdict}，提了 ${r.issues.length} 条问题${r.issues.length ? `（${r.issues.join('、')}）` : ''}`);
    return;
  }
  console.log(`审核席 ${seat.seat}（${seat.agentType}）已开`);
  if (seat.same_model) {
    console.log(`  ⚠ 同模型：${values.model} 与席「${seat.same_model_seats.join('/')}」是同一个模型（只换了路由）。`);
    console.log('     按规格 §2.6 / v1.11，这算「同模型复核」，能提意见但不能当独立审核、不能单独放门。');
  }
  console.log(`  输出 ${seat.outPath}`);
  console.log(`  调度 ${rel(seat.dispatchFile)}`);
  console.log('把调度文件全文发到一个新会话触发它；席位交卷后它会自动落盘。');
  if (values['no-wait']) return;
  const timeoutMs = timeoutSec * 1000;
  const t0 = Date.now();
  while (!fs.existsSync(seat.outPath)) {
    if (Date.now() - t0 > timeoutMs) throw new CouncilError('E_NO_RAW', `等 ${Math.round(timeoutMs / 1000)}s 审核席 ${seat.seat} 还没交卷（它还会交：落盘后用 review --collect ${seat.seat} 收；确定不会交：review --abandon ${seat.seat} --reason "为什么"）`, { seat: seat.seat });
    await new Promise((r) => setTimeout(r, 2000));
  }
  const r = collectReview(dir, { name: seat.seat, from: seat.outPath });
  console.log(`审核结果：${r.verdict}，提了 ${r.issues.length} 条问题${r.issues.length ? `（${r.issues.join('、')}）` : ''}`);
  if (r.issues.length) console.log('用 council.mjs status 看未关项；关完才能 finalize。');
}

function cmdFinalize(values, rest) {
  const dir = resolveCouncil(values, rest);
  const r = finalize(dir);
  console.log(`终稿已提交：${rel(r.finalDir)}`);
  console.log(`  结论 ${r.manifest.conclusion_status}｜通过 ${r.manifest.passed.join(' ') || '无'}｜未决 ${r.manifest.unresolved.join(' ') || '无'}`);
  console.log(`  文件 ${r.files} 个，manifest sha256 ${r.manifestSha.slice(0, 16)}…`);
  console.log('核验：node council.mjs verify ' + rel(r.finalDir));
}

function cmdVerify(values, rest) {
  if (!rest.length) throw usage('用法：verify <final 目录>');
  const r = verifyFinal(rest[0]);
  if (r.ok) {
    console.log(`终稿核验通过：${r.files} 个文件，sha256 全部与 manifest 一致（manifest ${r.manifest_sha256.slice(0, 16)}…）`);
    return;
  }
  console.error(`终稿核验失败：${r.problems.length} 处`);
  for (const p of r.problems) console.error(`  ${p.path}：${p.problem}${p.expected ? `（期望 ${p.expected.slice(0, 12)}… 实际 ${p.actual.slice(0, 12)}…）` : ''}`);
  throw new CouncilError('E_FINAL', '终稿核验没通过', { problems: r.problems });
}


function cmdSeal(values, rest) {
  const dir = resolveCouncil(values, rest);
  const note = values.note ?? values.reason;
  if (!note?.trim()) throw usage('封存必须写 --note：为什么中止、什么时候再拿出来');
  const by = assertSigner(values.by, { action: '封存' });
  const r = sealCouncil(dir, { note, by });
  console.log(`已封存：${rel(dir)}`);
  console.log(`  ${r.note}`);
  console.log('  封存的场次不再出终稿；要恢复由决策人定。');
}

// 2.1 满血处理层：工作单（mode: work）——直调模型、脚本落盘、产物进 reports/
async function cmdWork(values, rest) {
  const sub = rest[0];
  const root = path.resolve(values.root ?? '.');
  if (sub === 'new') {
    assert(values.card, 'E_USAGE', 'work new 要给 --card <工作单.json>');
    const card = loadCard(values.card, { root });
    const dir = path.join(root, 'work-cards');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `${card.id}.json`);
    assert(!fs.existsSync(dest), 'E_USAGE', `工作单已存在：${dest}（要改就换 id，不覆盖）`);
    fs.writeFileSync(dest, JSON.stringify(card, null, 2), 'utf8');
    console.log(`已登记工作单 ${card.id}：${rel(dest)}`);
    console.log(`  预算 ${card.budget.max_tokens} tokens / ¥${card.budget.max_cny}；席位 ${card.seat.provider_model}`);
    return;
  }
  if (sub === 'run') {
    assert(values.id, 'E_USAGE', 'work run 要给 --id <工作单编号>');
    const file = path.join(root, 'work-cards', `${values.id}.json`);
    assert(fs.existsSync(file), 'E_USAGE', `没有这张工作单：${file}（先 work new）`);
    const card = loadCard(file, { root });
    const r = await runCard(card, { root, baseDir: root, dry: Boolean(values['dry-run']) });
    if (r.dry) { console.log(JSON.stringify(r.plan, null, 2)); return; }
    console.log(`已出报告 ${r.report.id} · ${r.report.seat}：${rel(r.jsonFile)}`);
    console.log(`  用量 ${r.report.usage.input_tokens + r.report.usage.output_tokens} tokens / ¥${r.report.usage.cny}${r.report.budget.exceeded ? '（超预算，已停）' : ''}`);
    if (r.shapeError) console.log(`  ⚠ 产出形状：${r.shapeError}（已按 partial 落盘）`);
    return;
  }
  if (sub === 'list') {
    const rows = listReports(root);
    if (!rows.length) { console.log('reports/ 还没有工作单报告'); return; }
    for (const r of rows) console.log(`${r.id}\t${r.seat}\t${r.at}${r.urgent ? '\tURGENT' : ''}`);
    return;
  }
  if (sub === 'show') {
    assert(values.id, 'E_USAGE', 'work show 要给 --id <工作单编号>');
    for (const r of showReport(root, values.id)) console.log(`${r.path}\t${r.seat}\t${r.at}`);
    return;
  }
  throw usage('work 只认 new / run / list / show');
}

// 1B 派活层 CLI：task new / approve / dispatch / collect / verify / apply / reject / fail / recover / retry / unlock / audit / list / show
// 批准人只能由人在终端输入（RELEASING：不提供 --by，不许从卡/产物/模型输出取）。
async function cmdTask(values, rest) {
  const sub = rest[0];
  const root = path.resolve(values.root ?? '.');
  const id = values.id;
  checkTaskOptions(sub, rest, values);
  const needId = () => assert(id, 'E_USAGE', `task ${sub} 要给 --id <卡号>`);
  const byFromTerminal = async () => {
    assert(process.stdin.isTTY, 'E_NEED_APPROVAL', '批准人只能由人在终端输入：stdin 不是终端（管道/无头），拒绝自动批准');
    const rl = createRl({ input: process.stdin, output: process.stdout });
    try {
      const ans = (await rl.question('中间复核人（复核甲 / 复核乙）：')).trim();
      assert(ans.length > 0, 'E_NEED_APPROVAL', '没输入批准人（空输入不批）');
      return ans;
    } finally { rl.close(); }
  };
  if (sub === 'new' || sub === 'from-project') {
    assert(values.card, 'E_USAGE', '请给 --card <任务卡或模板.json>');
    const linked = sub === 'from-project';
    assert(linked ? values.project && values.task : values.project === undefined && values.task === undefined,
      'E_USAGE', '关联项目请用 task from-project --project <项目编号> --task <T##> --card <模板.json> --root <运行根>');
    const selection = linked ? { project: values.project, task: values.task } : undefined;
    let card;
    try { card = loadTaskCard(values.card, { baseDir: root, selection }); }
    catch (e) {
      if (e.code === 'E_CARD_INVALID') e.exitCode = 1;
      throw e;
    }
    const r = createWork(root, card);
    if (values.json) { console.log(JSON.stringify({ id: card.id, dir: r.dir, source: card.source ?? null })); return 0; }
    if (card.source) console.log('已核对 ' + card.source.project + ' / ' + card.source.decision +
      ' / ' + card.source.task + ' · ' + card.council + ' · ' + card.source.winner + ' ' + card.source.title);
    console.log(`已建工位 ${card.id}：${r.dir}`);
    if (card.execution?.mode === 'demo') console.log('  离线演练，不占费用预留，不能作为真实成果入档');
    console.log(`  材料 ${card.materials.length} 份（只读区）｜验收命令 ${card.verify_commands.length} 条｜状态 draft`);
    if (card.execution?.mode === 'live') {
      console.log('  实际执行卡 · 尚未发送。请先查看目标、材料与计费估算');
      console.log('  ' + taskCommand('preview') + ' --id ' + card.id + ' --root ' + cliArg(root));
    } else {
      console.log('  下一步  请复核人打开终端，核对任务后确认。');
      console.log('  ' + taskCommand('approve') + ' --id ' + card.id + ' --root ' + cliArg(root));
    }
    return 0;
  }
  if (sub === 'preview') {
    needId();
    const preview = previewDispatch(root, id);
    if (values.json) console.log(JSON.stringify(preview, null, 2));
    else {
      console.log(executionNotice(preview.mode));
      console.log(JSON.stringify(preview.card, null, 2));
      if (preview.plan) console.log(planText(preview.plan));
    }
    return 0;
  }
  const printReceipt = r => {
    console.log('已核对交付物 ' + r.target.id + ' · ' + r.target.version + ' · ' + r.project + '/' + r.task);
    console.log('  交件 ' + r.handoff + ' · ' + r.bytes + ' 字节 · ' + r.target.content_sha256);
    console.log('  登记 ' + r.registration + ' · 项目日志 ' + r.event_sha256);
    console.log('  回执 ' + r.sha256 + '。没有自动完成任务、里程碑签收、出证或发布。');
  };
  const finishDelivery = () => {
    try { return archiveDelivery(root, id); }
    catch (e) {
      console.error('未确认交付完成，保留原件和编号。先看 ' + taskCommand('show') + ' --id ' + cliArg(id) + ' --root ' + cliArg(root));
      throw e;
    }
  };
  if (sub === 'archive' || sub === 'receipt') {
    needId();
    if (sub === 'receipt') {
      const receipt = deliveryReceipt(root, id);
      if (values.json) console.log(JSON.stringify(receipt, null, 2));
      else printReceipt(receipt);
    } else {
      const result = finishDelivery();
      if (values.json) console.log(JSON.stringify(result, null, 2));
      else {
        if (result.reused) console.log('已登记，本次只核对原回执。');
        printReceipt(result.receipt);
      }
    }
    return 0;
  }
  if (sub === 'delivery' || sub === 'accept' || sub === 'return') {
    needId();
    const back = sub === 'return';
    if (sub !== 'delivery') {
      assert(process.stdin.isTTY && process.stdout.isTTY, 'E_NEED_FINAL_APPROVAL',
        '最终验收须由 验收人 在可见的交互终端核对和确认，不接受管道或无头操作');
    }
    const note = back ? values.reason : values.note ?? '';
    let details;
    if (back) {
      assert(note?.trim(), 'E_USAGE', '请使用 --reason 说明退回原因');
      const { card } = readWork(root, id);
      assert(!card.final && card.status === 'applied' && card.candidate?.scope === 'project' &&
        !lockInfo(root) && !recoveryInfo(root, id) && verifyJournal(root, id).ok,
        'E_NEED_FINAL_APPROVAL', '当前没有可退回的完整项目记录，请先看 task show');
      console.log('请核对上次复核的原记录。退回只保留原因，不凭此确认当前文件正确，不移交。');
      console.log(JSON.stringify({ id, source: card.source, candidate: card.candidate, review: card.review, note }, null, 2));
      details = { decision: 'return', expectedHead: card.journal_head, candidateSha256: card.candidate.sha256, note };
    } else {
      const version = values['dl-version'];
      const proposal = previewDelivery(root, id, { version });
      if (values.json) { console.log(JSON.stringify(proposal, null, 2)); return 0; }
      const { review, plan, sha256 } = proposal;
      console.log('请打开候选 ZIP 检验最终成果，核对引用、未决事项和验收内容。');
      console.log(JSON.stringify(review, null, 2));
      console.log('项目 ' + plan.project + ' · 决策 ' + plan.decision + ' · 任务 ' + plan.target.task);
      console.log('拟交付 ' + plan.target.id + ' · 版本 ' + plan.target.version + ' · ' + plan.handoff);
      console.log('交件摘要 ' + plan.target.content_sha256 + '\n本次验收范围摘要 ' + sha256);
      if (sub === 'delivery') {
        console.log('仅预览。没有签字、移交或登记。');
        return 0;
      }
      console.log('仅放行本次文件与目标，不代表批准发布、部署、安装、里程碑签收或出证。');
      if (note) console.log('说明 ' + JSON.stringify(note));
      details = { decision: 'accept', expectedHead: plan.head, proposalSha256: sha256, note, version };
    }
    const rl = createRl({ input: process.stdin, output: process.stdout });
    try {
      const by = await rl.question(back ? '本人同意退回时输入 验收人，回车取消 > ' : '本人验收通过并放行入档时输入 验收人，回车取消 > ');
      if (!by) { console.log('已取消，没有记录决定。'); return 0; }
      const final = decideDelivery(root, id, { ...details, by });
      console.log(id + (back ? ' 已退回，保留原记录。' : ' 已记录放行，正在移交并登记。'));
      if (!back) console.log('  已确认 ' + final.plan.target.id + ' · ' + final.plan.target.version);
    } finally { rl.close(); }
    if (!back) printReceipt(finishDelivery().receipt);
    return 0;
  }
  if (sub === 'candidate' || sub === 'apply') {
    needId();
    const apply = sub === 'apply';
    if (apply) assert(process.stdin.isTTY, 'E_NEED_APPROVAL', '成果复核只能由另一位复核人在终端核对并确认');
    const review = previewCandidate(root, id);
    if (!apply && values.html) { console.log(candidateHtml(review)); return 0; }
    if (!apply && values.json) { console.log(JSON.stringify(review, null, 2)); return 0; }
    console.log(review.handoff ? '项目候选包 · 请先打开 ZIP 核对文件清单和实际内容。' :
      (review.candidate.scope === 'demo' ? '离线演练' : '独立任务') + ' · 仅限本机查看，不可作为项目成果入档。');
    console.log('候选文件 ' + JSON.stringify(review.file));
    console.log('本次摘要 ' + review.candidate.sha256);
    console.log('核对任务、依据、未知项和验收结果。请勿直接运行交件中的程序或脚本。');
    console.log(JSON.stringify(review, null, 2));
    if (!apply) return 0;
    assert(review.status === 'verified', 'E_STATE', '本次中间复核已结束，请查看任务状态');
    console.log('本次仅确认所示候选，不写入交付目录或项目档案。');
    const by = await byFromTerminal();
    transition(root, id, 'applied', { by, note: values.note ?? '', expectedHead: review.head,
      candidateSha256: review.candidate.sha256 });
    console.log(id + ' 已完成中间复核，摘要 ' + review.candidate.sha256);
    console.log(review.handoff ? '等待 验收人 最终验收。尚未入档。' : '本次仅供本地查看，不进入正式档案。');
    return 0;
  }
  if (sub === 'approve' || sub === 'dispatch') {
    needId();
    const to = sub === 'approve' ? 'approved' : 'dispatched';
    const preview = previewDispatch(root, id);
    const { card, plan } = preview;
    if (sub === 'dispatch') {
      const selected = values.live ? 'live' : values.demo ? 'demo' : 'manual';
      assert(selected === preview.mode, 'E_USAGE',
        '演练卡请用 --demo，实际执行卡须明确使用 --live，手工卡不加这两个选项');
    }
    if (process.stdin.isTTY) {
      console.log('请核对实际卡片。中间复核不会代替 验收人 最终签收。');
      console.log(JSON.stringify(card, null, 2));
      if (plan) {
        console.log(executionNotice(preview.mode));
        console.log(planText(plan));
        if (preview.mode === 'live') console.log(sub === 'dispatch'
          ? '确认前请核实外发与计费授权。已有尝试只显示原记录。' : '批卡不会发送，派发须另行明确确认。');
      }
    }
    const by = await byFromTerminal();
    const opts = { by, note: values.note ?? '', expectedHead: card.journal_head, planSha256: plan?.sha256 };
    if (sub === 'dispatch' && plan) {
      const result = await executeWork(root, id, { ...opts, mode: preview.mode });
      const live = result.mode === 'live';
      const description = result.reused ? '本次已处理，未重派。' : live ? '实际执行 · ' : '离线演练已生成回件。';
      console.log(description + '尝试 ' + result.attempt_id + ' · ' + result.status + ' · ' + result.phase);
      if (result.status === 'dispatched' && result.phase === 'ready') {
        console.log('  请核对回件，随后运行 ' + taskCommand('collect') + ' --id ' + id + ' --root ' + cliArg(root));
      } else if (live) {
        const current = readWork(root, id).card;
        console.log('  ' + (liveStep(current) || '请查看任务状态与处理记录'));
        console.log('  ' + taskCommand('show') + ' --id ' + id + ' --root ' + cliArg(root));
      }
      return result.phase === 'ready' && !['failed', 'failed-locked', 'rejected'].includes(result.status) ? 0 : 2;
    }
    transition(root, id, to, opts);
    console.log('已过 ' + id + '，状态 ' + to + '（复核人 ' + by + '）');
    if (sub === 'approve' && plan) console.log('  由本次批卡人运行 ' + taskCommand('dispatch') + ' --' + preview.mode + ' --id ' + id + ' --root ' + cliArg(root));
    if (sub === 'dispatch') console.log('  已登记本次派活。卡内脚本仍须逐条另批，没有自动执行');
    return 0;
  }
  if (sub === 'settle') {
    needId();
    const details = settlementArgs(values);
    assert(process.stdin.isTTY, 'E_NEED_APPROVAL', '对账须由复核人在终端核对本次尝试与服务记录');
    const { card } = readWork(root, id);
    const attempt = card.attempts?.at(-1);
    assert(card.status === 'dispatched' && card.current_attempt_id === details.attemptId &&
      attempt?.id === details.attemptId && attempt.mode === 'live' && ['sending', 'unresolved'].includes(attempt.phase),
      'E_STATE', '请核对当前待对账的卡号和尝试号');
    console.log('请核对服务方记录与输入。只记为失败，保留本次预留及已有回件，不再发送。');
    console.log(JSON.stringify({ id, attempt, details }, null, 2));
    const by = await byFromTerminal();
    const result = settleAttempt(root, id, { ...details, expectedHead: card.journal_head, by });
    console.log(id + ' 本次对账已登记，状态 ' + result.status + '，未重发');
    return 0;
  }
  if (sub === 'approve-script') {
    needId();
    assert(process.stdin.isTTY, 'E_NEED_APPROVAL', '脚本须由复核人在终端逐条核对后另批');
    assert(/^[1-9]\d*$/.test(values.index ?? ''), 'E_USAGE', '请给 --index <命令序号，从 1 开始>');
    const index = Number(values.index) - 1;
    const plan = inspectScript(root, id, index);
    console.log('请打开脚本核读，确认下列文件、参数和输入。脚本拥有当前进程的读写与联网权限。');
    console.log(JSON.stringify(plan, null, 2));
    const by = await byFromTerminal();
    approveScript(root, id, { index, by, sha256: plan.sha256 });
    console.log('本次仅批准第 ' + (index + 1) + ' 条脚本执行一次，尚未执行');
    return 0;
  }
  if (sub === 'collect') {
    needId();
    const res = collectResult(root, id);
    console.log(`已回收 ${id}：conclusion ${res.conclusion.length} 字｜basis ${res.basis.length} 条｜unknowns ${res.unknowns.length} 条`);
    if (values.json) console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  if (sub === 'verify') {
    needId();
    const r = runVerify(root, id);
    for (const x of r.results) {
      console.log(`${x.status === 0 ? 'PASS' : 'FAIL'} ${x.argv.join(' ')}${x.status === 0 ? '' : `（exit ${x.status}）`}`);
      if (x.status !== 0 && x.out) console.log(`  ${x.out.trim().slice(0, 500)}`);
    }
    if (!r.ok) { console.log(`验收失败 ${id}：已记 rejected，请保留旧卡并另建修订卡`); return 2; }
    console.log(`验收通过 ${id}（collected → verified）`);
    console.log('  核对候选包 ' + taskCommand('candidate') + ' --id ' + id + ' --root ' + cliArg(root));
    return 0;
  }
  if (sub === 'reject') {
    needId();
    const reason = values.reason ?? values.note;
    assert(reason, 'E_USAGE', 'task reject 要给 --reason "为什么退"');
    const by = await byFromTerminal();
    transition(root, id, 'rejected', { by, note: reason });
    console.log(`已退回 ${id}：rejected（${by}）`);
    return 0;
  }
  if (sub === 'audit') {
    needId();
    const result = auditWork(root, id);
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else if (result.ok) {
      console.log(id + ' 日志与封存核验通过。封存尝试 ' + result.count + ' 次');
      if (result.unsettled) console.log('  本次仍待对账，核验通过不代表派发成功。尝试 ' + result.unsettled.id);
      if (result.pendingDelivery) console.log('  尚未取得交付回执，先查 task show。原交付号 ' + result.pendingDelivery);
      if (result.delivery) console.log('  原交付物及回执核验通过 ' + result.delivery.id + ' · ' + result.delivery.sha256);
    }
    else console.error('核验未通过，请保留现场。' + JSON.stringify(result.issues));
    return result.ok ? 0 : 2;
  }
  if (sub === 'recover') {
    needId();
    assert(process.stdin.isTTY, 'E_NEED_APPROVAL', '恢复须由复核人在终端确认');
    const pending = recoveryInfo(root, id);
    if (pending) {
      assert(id === pending.id, 'E_STATE', '待恢复的是卡 ' + pending.id + '，请先核对对应任务');
      console.log('仅补齐这条已确认的本地写入，不执行脚本、不请求模型、不再派发。');
      console.log(JSON.stringify(pending, null, 2));
    } else {
      console.log('卡 ' + id + ' 没有待写记录。只复核此卡及遗留写锁，不自动重做操作。');
    }
    const by = await byFromTerminal();
    const result = recoverWork(root, id, { by, expected: pending?.sha256 ?? null });
    console.log(id + (result.completed ? ' 已恢复本地记录，状态 ' : ' 已核对，没有待写记录，状态 ') + result.status);
    return 0;
  }
  if (sub === 'retry' || sub === 'fail') {
    needId();
    assert(process.stdin.isTTY, 'E_NEED_APPROVAL', '重试或标记失败须由复核人在终端确认');
    const { card } = readWork(root, id);
    const note = values.reason ?? values.note ?? '';
    if (sub === 'fail') assert(note.trim(), 'E_USAGE', 'task fail 要给 --reason 说明失败原因');
    console.log(JSON.stringify(card, null, 2));
    console.log(sub === 'retry' ? '封存旧回包，退回草稿。需要重新核卡，不自动派发。' : '记录失败原因 ' + JSON.stringify(note));
    const by = await byFromTerminal();
    assert(APPROVERS.has(by), 'E_NEED_APPROVAL', '需要中间复核人');
    const target = sub === 'retry' ? 'draft' : 'failed';
    const status = transition(root, id, target, { by, note, expectedHead: card.journal_head });
    console.log(id + ' → ' + status);
    return 0;
  }
  if (sub === 'unlock') {
    // 1B-D6：failed-locked 唯一出口，人工解锁（批准人终端输入）
    needId();
    const { card } = readWork(root, id);
    if (process.stdin.isTTY) console.log(JSON.stringify(card, null, 2));
    const by = await byFromTerminal();
    unlock(root, id, { by, expectedHead: card.journal_head });
    console.log(`已解锁 ${id}：failed-locked → draft（${by}）。两次失败历史留在 card.failures 与 journal 里。`);
    return 0;
  }
  if (sub === 'list') {
    const rows = listWorks(root);
    if (!rows.length) { console.log('work/ 还没有卡'); return 0; }
    for (const r of rows) console.log(`${r.id}\t${r.status}\t${r.mode === 'demo' ? '【离线演练】' : r.mode === 'live' ? '【实际执行 ' + (r.phase ?? '未派发') + '】' : ''}${singleLine(r.question)}`);
    return 0;
  }
  if (sub === 'trace') {
    needId();
    const trace = traceTask(root, id);
    if (values.json) console.log(JSON.stringify(trace, null, 2));
    else if (values.html) console.log(traceHtml(trace));
    else console.log(traceText(trace, traceCommand(root, trace)));
    return trace.ok ? 0 : 2;
  }
  if (sub === 'show') {
    needId();
    const { card, journal } = readWork(root, id);
    const pending = recoveryInfo(root, id);
    const lock = lockInfo(root);
    const archiveAudit = auditWork(root, id);
    if (values.json) { console.log(JSON.stringify({ card, journal, pending, lock, archiveAudit }, null, 2)); return 0; }
    // A readable journal alone cannot confirm that the live source, receipt
    // and candidate still belong to the same task. Check the current head too.
    const snapshot = pending || lock ? null : traceTask(root, id);
    const ready = snapshot?.ok && snapshot.journal?.head === card.journal_head && archiveAudit.ok;
    const recoverId = lock?.id ?? pending?.id ?? id;
    if (lock?.unknown) console.log('存在来源未明的写锁，先人工核对。请勿删除锁或重新派发。');
    else if (lock?.pid && !lock.gone) console.log('写入进程 ' + lock.pid + ' 仍在或未确认退出，请等待。');
    else if (pending || lock) console.log('本地记录未完成。核对后运行 ' + taskCommand('recover') + ' --id ' + cliArg(recoverId) + ' --root ' + cliArg(root));
    if (card.execution?.mode === 'demo') console.log('  离线演练，无计费预留，不用于实际交付');
    if (card.current_attempt_id) console.log('  本次尝试 ' + card.current_attempt_id);
    if (card.candidate) {
      console.log('  候选包 ' + card.candidate.path + ' · ' + card.candidate.sha256);
      if (ready && ['verified', 'applied'].includes(card.status)) {
        console.log('  查看已核对的内容 ' + taskCommand('candidate') + ' --id ' + id + ' --root ' + cliArg(root));
      }
      if (card.review) console.log('  成果复核 ' + card.review.by + ' · ' + card.review.candidate_sha256);
    }
    if (card.final) {
      const f = card.final;
      console.log('  最终验收 ' + f.by + ' · ' + f.at + (f.decision === 'return' ? ' · 已退回' : ' · 已放行'));
      if (f.note) console.log('  说明 ' + JSON.stringify(f.note));
      if (f.plan) console.log('  目标 ' + f.plan.target.id + ' · ' + f.plan.target.version + ' · ' + f.plan.handoff);
      if (f.plan && ready) {
        console.log('  ' + (card.delivery ? '核对原交付回执 ' : '尚无交付回执。核实后续完原移交 ') +
          taskCommand(card.delivery ? 'receipt' : 'archive') + ' --id ' + id + ' --root ' + cliArg(root));
      }
    }
    if (ready) {
      const { next } = snapshot;
      console.log('  下一步由' + next.who + '处理。' + localAdvice(card, next));
    } else if (snapshot) {
      console.log('  暂停办理。' + (snapshot.issues[0] || '记录已变化，请复查当前任务。'));
      if (snapshot.dispatch?.unsettled) console.log('  可能已经计费，核对服务记录，禁止重发。');
    }
    if (card.execution?.mode === 'live') {
      const a = card.attempts?.at(-1);
      console.log('  ' + (a && card.current_attempt_id ? singleLine(liveSummary(a)) : '实际执行 · 本轮尚未派发'));
    }
    console.log(`${card.id}  ${singleLine(card.status)}  发卡人 ${singleLine(card.created_by)}｜派活人 ${singleLine(card.dispatched_to ?? '-')}`);
    console.log(`  问题：${singleLine(card.question)}`);
    console.log(`  材料 ${card.materials.length} 份｜验收命令 ${card.verify_commands.length} 条`);
    console.log('  查看来源、确认和下一步 ' + taskCommand('trace') + ' --id ' + cliArg(id) + ' --root ' + cliArg(root));
    const jv = verifyJournal(root, id);
    console.log(`  journal ${jv.ok ? `校验通过（${journal.length} 条）` : `校验失败：${jv.reason}`}`);
    if (!pending && jv.ok) {
      if (!archiveAudit.ok) console.log('  封存核验失败，请保留现场。' + JSON.stringify(archiveAudit.issues));
      else if (archiveAudit.count) console.log('  封存核验通过，共 ' + archiveAudit.count + ' 次');
    }
    for (const f of card.failures ?? []) console.log(`  [失败] ${f.at} ${singleLine(f.by)}${f.note ? `：${singleLine(f.note)}` : ''}`);
    for (const a of card.approvals ?? []) console.log(`  ${a.at}  →${a.to}  ${singleLine(a.by)}${a.note ? `（${singleLine(a.note)}）` : ''}`);
    for (const j of journal.slice(-5)) console.log(`  [journal] ${j.at} ${j.kind}${j.status !== undefined ? ` status=${j.status}` : ''}`);
    return 0;
  }
  throw usage('task 只认 new / from-project / preview / candidate / approve / dispatch / settle / collect / approve-script / verify / apply / delivery / accept / return / archive / receipt / reject / fail / recover / retry / unlock / audit / trace / list / show');
}

function cmdServe(values, rest) {
  const roots = (values.root ?? (rest[0] || '.')).split(',').map((s) => s.trim()).filter(Boolean);
  const port = values.port ? Number(values.port) : 8799;
  // M3：项目台扫描面 = 显式 --project-root（可重复/逗号分隔）；不给时 cwd 是项目才显示它，否则空页
  const prRaw = values['project-root'] ?? values.projectRoot ?? [];
  const prList = (Array.isArray(prRaw) ? prRaw : [prRaw]).flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter(Boolean);
  const projectRoots = prList.length ? prList : (fs.existsSync(path.resolve('project.json')) ? ['.'] : []);
  // 2.1：叫醒信号目录（不给则 /wake 显示启用方法，不写任何文件）
  const wakeDir = values['wake-dir'] ? path.resolve(values['wake-dir']) : undefined;
  const wakePeerFile = values['wake-peer-file'] ? path.resolve(values['wake-peer-file']) : undefined;
  const server = startServer({
    roots, port, registry: values.registry || undefined, projectRoots, wakeDir, wakePeerFile,
    taskBoard: values['task-root'] ? createTaskBoard(values['task-root'][0], { showCandidates: values['show-candidates'] }) : undefined,
    onListen: (url) => {
      console.log(`看板已起：${url}`);
      console.log(`  扫描根 ${roots.map((r) => path.resolve(r)).join('、')}`);
      console.log(projectRoots.length ? `  项目台 ${projectRoots.map((r) => path.resolve(r)).join('、')}（${url}project）` : '  项目台：未声明 --project-root（/project 显示空页与用法）');
      console.log(wakeDir ? `  叫醒 ${wakeDir}${wakePeerFile ? `（对侧 ${wakePeerFile}）` : ''}（${url}wake）` : '  叫醒：未声明 --wake-dir（/wake 显示启用方法）');
      console.log(values['task-root'] ? '  任务追踪 ' + url + 'tasks（只读）' : '  任务追踪尚未启用。可在启动时指定 --task-root');
      if (values['show-candidates']) console.log('  已启用候选正文查看。本机其他使用者也可能访问，请核对运行环境。');
      console.log('  任务和信件可查阅，冻结、签收和散席会写入记录。Ctrl+C 停止。');
    },
  });
  process.on('SIGINT', () => { server.close(() => process.exit(0)); });
  return new Promise(() => {});   // 一直跑
}


// 签收台：一次流程，留下带 sha256 的记录
function cmdSignoff(values, rest) {
  const root = values.root ? path.resolve(values.root) : process.cwd();
  const reg = values.registry;
  const by = values.by;
  if (values.accept) {
    const e = signoffAccept(root, { id: values.accept, by, note: values.note ?? values.reason, registry: reg });
    console.log(`已签收 ${e.id}：${e.doc}  ${e.version_from} → ${e.version_to}`);
    console.log(`  签收后 sha256 ${e.sha256_at_decision.slice(0, 16)}…（签前 ${e.sha256_at_propose.slice(0, 16)}…）`);
    if (e.residual_from) {
      console.log(`  ⚠ 文档里还有 ${e.residual_from.count} 处「${e.residual_from.version}」没换掉（写法不在版本声明位置上）：版本号前后不一致，请人工看一眼`);
    }
    return;
  }
  if (values.reject) {
    const e = signoffReject(root, { id: values.reject, by, requires: values.requires ?? values.reason, registry: reg });
    console.log(`已退回 ${e.id}：${e.doc}`);
    for (const r of e.requires) console.log(`  必改：${r}`);
    return;
  }
  if (values.doc) {
    const fromV = values.from2 ?? values.from;
    const e = signoffPropose(root, { doc: values.doc, from: fromV, to: values.to, summary: values.summary, by, registry: reg });
    console.log(`已发起签收 ${e.id}：${e.doc}  ${e.version_from} → ${e.version_to}`);
    console.log(`  文档 sha256 ${e.sha256_at_propose.slice(0, 16)}…（签收时要比对这个值）`);
    console.log(`  登记簿 ${registryPath(root, reg)}`);
    return;
  }
  const entries = signoffList(root, { registry: reg });
  if (!entries.length) { console.log('签收簿还是空的。'); return; }
  for (const e of entries) {
    // 里程碑签收条目（2.0 M1）：没有版本串，按它自己的字段打印
    if (e.kind === 'milestone-signoff') {
      console.log(`${e.id} [${e.status}] 里程碑 ${e.milestone}（项目 ${e.project}）`);
      console.log(`    ${e.summary}`);
      console.log(`    发起 ${e.proposed_by} ${e.proposed_at}｜绑定 决策 ${e.bound?.decision}、${(e.bound?.deliverables ?? []).map((d) => `${d.id} v${d.version}`).join('、') || '无交付物'}`);
      if (e.decided_at) console.log(`    签收 ${e.decided_by} ${e.decided_at}${e.witness ? `（见证 ${e.witness}）` : ''}${e.note ? `：${e.note}` : ''}`);
      continue;
    }
    console.log(`${e.id} [${e.status}] ${e.doc}  ${e.version_from} → ${e.version_to}`);
    console.log(`    ${e.summary}`);
    console.log(`    发起 ${e.proposed_by} ${e.proposed_at}｜文档 sha256 ${e.sha256_at_propose.slice(0, 12)}…`);
    if (e.decided_at) console.log(`    裁定 ${e.decided_by} ${e.decided_at}${e.note ? `：${e.note}` : ''}`);
    for (const r of e.requires ?? []) console.log(`    必改：${r}`);
  }
}


// 信箱：跨侧交接自动跑（只记账，不代签）
async function cmdMailbox(values, rest) {
  const root = values.root ? path.resolve(values.root) : null;
  if (!root) throw usage('mailbox 必须给 --root <共享根>（例如 E:/shared/council）');
  const reg = values.registry;
  if (values.ask) {
    const r = mailAsk(root, { signoffId: values.ask, registry: reg, note: values.note ?? values.summary, by: values.by });
    console.log(`已发到信箱：${r.id}`);
    console.log(`  请求 ${rel(r.requestFile)}`);
    console.log(`  人读 ${rel(r.readable)}`);
    console.log(`  回执请写到 ${r.replyFile}（文档 sha256 ${r.doc_sha256.slice(0, 16)}…）`);
    console.log('她回执一落盘，跑 mailbox --sync 就会自动记账（仅接受签收名单中的署名）。');
    return;
  }
  if (values.letter) {
    const r = mailLetter(root, { subject: values.subject, bodyFile: values['body-file'], to: values.to, by: values.by, note: values.note, autoReply: !values['no-auto-reply'] });
    console.log(`信件已发出：${r.id}「${r.subject}」`);
    console.log(`  正文 ${rel(r.bodyFile)}（sha256 ${r.body_sha256.slice(0, 16)}…）`);
    console.log(`  人读 ${rel(r.readable)}`);
    console.log(`  回信写到 ${r.replyFile}`);
    console.log('对方回信一落盘，跑 mailbox --sync 就会归档并打印（信件不改任何记录）。');
    return;
  }

  if (values.watch) {
    const sec = Math.max(2, Number(values.interval ?? 10));
    const p = boxPaths(root);
    console.log(`盯信箱中：${rel(p.in)}（每 ${sec}s 一次，Ctrl+C 停）`);
    let seen = new Set();
    const tick = () => {
      // 去重键 = 文件名 + 大小 + mtime：同名文件被重发（改好后重试）也要处理，
      // 只按文件名去重会让「第一次不合格、第二次合格」的那封永远收不到（自用试跑抓到的）。
      // 签名在 sync 之前一次性抓全（stat 失败的跳过本轮）：sync 会把文件归档走，
      // 归档之后再 stat 旧路径就是 ENOENT——02:02 那次真的把盯信箱进程崩掉过（R2G-1-8）。
      const sig = (f) => {
        try {
          const st = fs.statSync(path.join(p.in, f));
          return `${f}:${st.size}:${st.mtimeMs}`;
        } catch { return null; }
      };
      const fresh = fs.readdirSync(p.in)
        .filter((f) => f.endsWith('-回执.json') || f.endsWith('-回信.json'))
        .map((f) => [f, sig(f)])
        .filter(([f, s]) => s !== null && !seen.has(s));
      if (!fresh.length) return;
      // 一个 tick 只 sync 一次：sync 是全箱处理，逐文件调用既重复又互相踩（一批多封时会移走后面循环要处理的文件）
      let r;
      try {
        r = mailSync(root, { registry: reg, by: 'system:receipt', markSeen: false });
      } catch (e) {
        // 单次 sync 失败不许把常驻进程带走：报一行，下一 tick 再来（FIX-14）
        console.log(`[${new Date().toLocaleTimeString()}] sync 失败：${e.message}`);
        return;
      }
      for (const a of r.applied) {
        console.log(a.kind === 'letter'
          ? `[${new Date().toLocaleTimeString()}] 收到回信 ${a.message}（${a.by ?? '未署名'}）→ 已归档 ${a.archived}`
          : `[${new Date().toLocaleTimeString()}] 已记账 ${a.message} → ${a.signoff} ${a.verdict}（签名 ${a.by}）`);
      }
      // 只报本 tick 新到的文件：留在信箱里的旧退件每 tick 重报一遍会刷屏（FIX-14）
      const freshNames = new Set(fresh.map(([f]) => f));
      for (const k of r.skipped) if (freshNames.has(k.file)) console.log(`[${new Date().toLocaleTimeString()}] 跳过 ${k.file}：${k.reason}`);
      for (const [, s] of fresh) seen.add(s);
    };
    tick();
    await new Promise((resolve) => {
      const timer = setInterval(tick, sec * 1000);
      process.on('SIGINT', () => { clearInterval(timer); resolve(); });
    });
    return;
  }
  if (values.sync) {
    const r = mailSync(root, { registry: reg, by: 'system:receipt' });
    if (!r.applied.length && !r.skipped.length && !(r.seen ?? []).length) { console.log('入/ 里没有回执/回信，出/ 里也没有未收取的信，什么也没做。'); return; }
    for (const a of r.applied) {
      console.log(a.kind === 'letter'
        ? `收到回信 ${a.message}（${a.by ?? '未署名'}）→ 归档 ${a.archived}`
        : `已记账 ${a.message} → ${a.signoff} ${a.verdict}（签名 ${a.by}）`);
    }
    for (const s of (r.seen ?? [])) {
      console.log(`看到新信 ${s.id}「${s.subject}」（${s.auto_reply ? '可自动回' : '要人看'}）`);
    }
    for (const k of r.skipped) console.log(`跳过 ${k.file}：${k.reason}`);
    console.log(`\n还留在入/ 的回执/回信：${r.pendingInbox}`);
    return;
  }
// received_at 可能是本地格式（我们写的）或 ISO/UTC（对方桥写的）：显示时统一成本地时间
function showStamp(s) {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? localStamp(t) : s;
}

  const rows = mailStatus(root, { registry: reg });
  if (!rows.length) { console.log('信箱是空的。'); return; }
  for (const x of rows) {
    if (x.kind === 'letter') {
      console.log(`${x.message} 信件「${x.subject}」｜发 ${x.sent_at}｜对方 ${x.received_at ? `已收取（${showStamp(x.received_at)}）` : '未收取'}｜回信 ${x.reply_state === 'check' ? '待核对' : x.replied ? '已到' : x.reply_rejected ? '被退回（不合格）' : '未到'}${x.auto_reply === false ? '｜要人看' : ''}`);
      continue;
    }
    console.log(`${x.message} ${x.signoff} ${x.doc} ${x.version}｜发 ${x.sent_at}｜回执 ${x.reply_state === 'check' ? '待核对' : x.replied ? '已到' : '未到'}｜签收 ${x.signoff_status}${x.witness ? `（见证 ${x.witness}）` : ''}`);
  }
  const p = boxPaths(root);
  console.log(`\n信箱：${rel(p.base)}`);
}


// 触发器：事件驱动，不靠宿主会话（宿主开会话要人点批准，等于没自动）
async function cmdTrigger(values, rest) {
  const root = values.dir ?? rest[0];
  if (!root) throw usage('trigger 必须给运行目录：trigger <运行目录> [--once]');
  const opts = {
    interval: values.interval ? Number(values.interval) : 10,
    maxCallsPerCouncil: values['max-calls'] ? Number(values['max-calls']) : 64,
    timeoutMs: (values['call-timeout'] ? Number(values['call-timeout']) : 180) * 1000,
    reviewModel: values['review-model'] || undefined,
    log: (line) => console.log(line),
  };
  if (values.once) {
    const actions = await triggerTick(root, opts);
    if (!actions.length) console.log('这一遍没有要干的事。');
    console.log(`\n本遍动作 ${actions.length} 个；线路：${linesSummary().join('、')}`);
    return;
  }
  await triggerRun(root, opts);
}

async function main() {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({ options: OPTIONS, allowPositionals: true }));
  } catch (e) {
    // 未知选项/缺值：按用法错误退出 1，不打印栈（审查 R10）
    throw usage(e.message.replace(/^.*?:\s*/, ''));
  }
  const [cmd, ...rest] = positionals;
  if (values['task-root'] !== undefined && (cmd !== 'serve' || values['task-root'].length !== 1 || !values['task-root'][0].trim())) {
    throw usage('--task-root 只供 serve 指定一个非空任务根');
  }
  if (values['show-candidates'] && (cmd !== 'serve' || !values['task-root'])) {
    throw usage('--show-candidates 只用于 serve，须明确指定 --task-root');
  }
  if (values.html && (cmd !== 'task' || !['trace', 'candidate'].includes(rest[0]))) {
    throw usage('--html 只用于 task trace 或 task candidate 的只读副本');
  }
  if (cmd !== 'task' && (values.live || values.demo)) throw usage('--live 与 --demo 只用于 task dispatch');
  if (values.version) {
    console.log(`council ${VERSION}`);
    return 0;
  }
  if (values.help || !cmd) {
    // `project --help` 给项目层自己的帮助（子命令多，塞不进总帮助）
    if (cmd === 'project') return cmdProject(values, rest);
    console.log(USAGE);
    return 0;
  }
  switch (cmd) {
    case 'run': await cmdRun(values, rest); return 0;
    case 'freeze': cmdFreeze(values, rest); return 0;
    case 'seat': await cmdSeat(values, rest); return 0;
    case 'collect': cmdCollect(values); return 0;
    case 'tally': cmdTally(values, rest); return 0;
    case 'chart': cmdChart(values, rest); return 0;
    case 'substitute': cmdSubstitute(values); return 0;
    case 'status': cmdStatus(values, rest); return 0;
    case 'doctor': cmdDoctor(values, rest); return 0;
    case 'upgrade': return cmdUpgrade(values, rest);
    case 'issue': cmdIssue(values, rest); return 0;
    case 'review': await cmdReview(values, rest); return 0;
    case 'finalize': cmdFinalize(values, rest); return 0;
    case 'verify-closure': {
      if (rest.length !== 1) throw usage('用法：verify-closure <场次目录>');
      const result = verifyClosure(path.resolve(rest[0]));
      console.log('终稿及散席附录核验通过，记录 ' + result.count + ' 条，末次清单 SHA256 ' + result.last);
      return 0;
    }
    case 'verify': cmdVerify(values, rest); return 0;
    case 'seal': cmdSeal(values, rest); return 0;
    case 'project': return cmdProject(values, rest);
    case 'serve': await cmdServe(values, rest); return 0;
    case 'work': await cmdWork(values, rest); return 0;
    case 'task': return await cmdTask(values, rest);
    case 'signoff': cmdSignoff(values, rest); return 0;
    case 'mailbox': await cmdMailbox(values, rest); return 0;
    case 'trigger': await cmdTrigger(values, rest); return 0;
    default: throw usage(`不认识的命令：${cmd}\n\n${USAGE}`);
  }
}

main().then((code) => {
  process.exitCode = code;
}).catch((e) => {
  if (e instanceof CouncilError) {
    console.error(`拒收 [${e.code}] ${e.message}`);
    if (e.detail !== undefined) console.error(`  细节：${JSON.stringify(e.detail)}`);
    // 每个错误码后面都跟一句「下一步做什么」；消息自己已经写了就不重复（2.3 错误码目录）
    const hint = hintFor(e.code);
    if (hint && !String(e.message).includes('下一步')) console.error(`  下一步：${hint.next}`);
    process.exitCode = e.code === 'E_USAGE' || e.exitCode === 1 ? 1 : 2;
  } else {
    console.error(`未预期错误：${e?.stack || e}`);
    process.exitCode = 3;
  }
});
