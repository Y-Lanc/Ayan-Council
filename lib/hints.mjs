// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 错误码目录：一个码 → 什么时候出现 + 下一步做什么。
// 这里是唯一来源：CLI 打到 stderr 时追加「下一步」，ERRORS.md 由同一张表生成，测试保证两边不漂。

export const HINTS = Object.freeze({
  E_USAGE: {
    when: '命令参数不对（缺必填、给了不认识的选项、值类型不对）',
    next: '`node council.mjs <命令> --help` 看这个命令要什么；不确定就先跑 `--help`。',
  },
  E_SCHEMA_NEWER: {
    when: '这个场次是更新版本写的（数据格式比你手上的工具高），硬读会读歪',
    next: '先备份，在独立目录使用已核对的新版本读取。',
  },
  E_PACKET_READ: {
    when: '议题包读不到（路径不存在 / 没权限 / 不是文件）',
    next: '确认路径指到 `packet.md` 本身（不是目录），文件是 UTF-8。',
  },
  E_PACKET_FIELD: {
    when: '议题包 frontmatter 缺字段或多字段',
    next: '照 README 的议题包样例：必填 8 个键（id/mode/privacy/question/rounds/threshold/created/seats），可选 `backup`。',
  },
  E_PACKET_VALUE: {
    when: '议题包字段值不合法',
    next: '`rounds` 取 1–3；`threshold` 写成 `"2/3"`；`created` 要带时区（如 `2026-11-25T09:00+08:00`）；席名小写字母开头。',
  },
  E_FRONTMATTER: {
    when: 'frontmatter 解析不了（Tab、多行标量、嵌套过深、格式错）',
    next: '只用 `key: value` 和 `- 列表`；缩进用空格；别用 Tab，别写多行 `|` 块。',
  },
  E_DROP_ROOT: {
    when: 'drop 根目录建不出来（父目录不存在 / 不可写）',
    next: '设 `COUNCIL_DROP_ROOT` 到可写目录（如 `C:/Users/Public/council-drop`），或确认磁盘还在。',
  },
  E_PRIVACY_PATH: {
    when: '中转席位的输出路径落在本机用户目录下（会把用户名带进提示词）',
    next: '把 `COUNCIL_DROP_ROOT` 指到不含用户名的目录（`C:/Users/Public/council-drop`），再重开席。',
  },
  E_ROSTER_MISSING: {
    when: '本机映射文件不存在，或某个 model_key / 替补解析不到',
    next: '`cp roster.example.json roster.local.json`，把议题包里的 model_key 一条条填上本机可用的线。',
  },
  E_ROSTER_FIELD: {
    when: '本机映射格式不对（键或值形状不合契约）',
    next: '照 `roster.example.json`：`{ "厂商/模型": { direct|relay|local: "provider_model" } }`，每条至少一条线。',
  },
  E_ROUTE_EXCLUDED: {
    when: '选择的正席、备席、审核席或解析后的实际服务属于已停用的火山线路',
    next: '改用明确允许的席位或线路，核对本机对应配置。旧记录仍可查看，系统不会自动改用其他付费服务。',
  },
  E_ROUTE_UNKNOWN: {
    when: '线路前缀不认识，或声明的 route 与解析到的实际线路不符',
    next: '在 `providers.local.json` 的 `_routePrefixes` 里声明这个前缀属于 direct / relay / local。',
  },
  E_ROUTE_PRIVACY: {
    when: '隐私等级与席位线路冲突（例如要求官方直连却给了中转席）',
    next: '要么换席走直连，要么把 `privacy` 调成与实际相符的等级；实在要中转，先把材料脱敏。',
  },
  E_EXISTS: {
    when: '目录/文件已存在（同一 id 重复 freeze、重复封存、回应重复）',
    next: '换一个 `id`；或先删掉旧的（确认里面没有要留的证据）。freeze 只对「缺映射中止」的现场允许续跑。',
  },
  E_NO_COUNCIL: {
    when: '给的不是会场目录（缺 packet.md / roster.json / host.json）',
    next: '确认路径指向 freeze 产出、含 `packet.md` + `roster.json` 的那个目录。',
  },
  E_SHA_MISMATCH: {
    when: '议题包字节与 roster 里记的 sha256 不符（包被改过）',
    next: '不要改已冻结的 `packet.md`；改了就是另一场，重新 freeze 一个新会场。',
  },
  E_CANDIDATES: {
    when: '候选表问题：这一轮没开席（无快照）、候选被改过、编号对不上',
    next: '先 `seat --round N` 记下候选快照；候选表定稿后不要再改，改了要重开一轮重投。',
  },
  E_UNKNOWN_CANDIDATE: {
    when: '引用了一个不存在的候选编号',
    next: '对照 `candidates.json` 里的编号（K01、K02…），别自造或改号。',
  },
  E_BALLOT_COUNT: {
    when: '票数与候选数不匹配（常驻席必须覆盖全部候选；外席恰好一条）',
    next: '对着 `candidates.json` 每条都投一票，`votes` 长度必须等于候选数。',
  },
  E_BALLOT_FIELD: {
    when: '选票 JSON 缺字段或多字段',
    next: '照席位提示词里的模板：seat / provider_model / round / packet_sha256 / votes / preferred / unresolved_fatal_objection，一个不多一个不少。',
  },
  E_BALLOT_VALUE: {
    when: '选票字段值不合法（身份字段与提示词不一致、recommend 不是布尔等）',
    next: '四个身份字段从提示词**原样照抄**；`recommend` 只能是 true / false。',
  },
  E_VOTE_RAW_MISMATCH: {
    when: '票与原文对不上：原文重推出来的票和 `votes/` 里存的不一致（票被改过）',
    next: '不要手改 `votes/`；要重投就重开这一轮（`seat` → 交卷 → `collect`）。',
  },
  E_NO_RAW: {
    when: '收不到某席的原文（文件不存在 / 席位没交卷）',
    next: '确认 `--from` 指到的文件存在；席位还没跑就先触发它（或 `--fail` 记一笔，别当没人反对）。审核席等不到交卷：还会交就 `review --collect <名>` 收；确定不会交就 `review --abandon <名> --reason "…"`。',
  },
  E_ALREADY: {
    when: '同一席同一轮已经交过票 / 已经记过失败 / 已经封过',
    next: '不覆盖是设计：要重来就换一轮或换一场；核对一下是不是重复执行了命令。',
  },
  E_FAIL_CLASS: {
    when: '`collect --fail` 的类别不在枚举里',
    next: '只能用 `429` / `502` / `timeout` / `no_vote`。',
  },
  E_SEAT_UNKNOWN: {
    when: '给的席名不在 roster 里',
    next: '核对议题包里的 `seat` 名与 `roster.json` 的键是否一致（大小写、连字符）。',
  },
  E_UNDECIDED: {
    when: '常驻席在投票轮既没有票、也没有失败记录',
    next: '`collect` 收它的票，或 `collect --fail <类别>` 记一笔——不许静默当成「没人反对」。',
  },
  E_ADVISORY_RESPONSE: {
    when: '外席咨询票的回应不合法（非常驻席回应、编号不存在、文件形状不对）',
    next: '回应只能由**常驻席**做：`collect --seat <常驻席> --respond --from <回应文件>`，文件里只有一个 JSON。',
  },
  E_RULING: {
    when: '裁定文件（rulings）格式不对',
    next: '裁定只能由决策人写，字段照契约；不写裁定就不用这个文件。',
  },
  E_NOT_TALLIED: {
    when: '还没计票就要做后面的事（审核 / 终稿）',
    next: '先 `tally --dir <会场>`。',
  },
  E_NOT_REVIEWED: {
    when: '还没审核就要出终稿',
    next: '`review --model <与作答席不同的模型>` 开审核席，等它交卷；直调失败的已自动记失败，宿主席确定不会交卷就 `review --abandon <名> --reason "…"`，再开一位不同模型的审核席。',
  },
  E_REVIEW_SAME_MODEL: {
    when: '审核席与某个作答席是同一个模型（只换了路由）',
    next: '换一个**不同模型**的审核席再收一次；同模型复核只能当参考，不能单独放行。',
  },
  E_EVIDENCE_SNAPSHOT: {
    when: '这场没有证据快照（evidence-snapshot 缺失或为空）：结论里的证据无法按投票时的样子复核',
    next: '新场次：重新 `seat` 开一次席（每轮开席都会拍）。旧场次：`council upgrade --dir <场次>` 补拍（会标 backfilled）。',
  },
  E_ISOLATION: {
    when: '本机场次要求一席一目录 + 路径限制，但宿主没声明支持（host.json 的 isolation.path_restriction 不是 true）',
    next: '两条路：宿主确实支持路径限制，就在 host.json 里写 `"isolation": {"mode":"host","path_restriction":true}`；或者改用 `--mode direct`（脚本直调模型、脚本落盘，模型没有文件系统）。',
  },
  E_REVIEW_FAIL: {
    when: '独立审核没有「对当前结论」的 pass：审核席判了 fail，或结论在审核之后又变过',
    next: '先处置它提的问题（`issue --close I01 --note "怎么修的"`，误报由决策人豁免），再 `review --model <不同模型>` 开一个新审核席对当前结论重审一次。',
  },
  E_ISSUES_OPEN: {
    when: '还有高/中问题没关，不能出终稿',
    next: '`issue --close I01 --note "怎么修的"`；确属误报由决策人 `--waive I01 --by 裁定员 --reason "…"`。',
  },
  E_ISSUE: {
    when: '问题操作不合法（编号不存在、已关闭、豁免人不对、缺理由）',
    next: '`issue --list` 看编号与状态；豁免只有决策人能签，且必须写理由。',
  },
  E_SEALED: {
    when: '这场已封存，封存的场次不再出终稿',
    next: '要恢复由决策人定：删掉 `sealed.json` 再继续。',
  },
  E_FINAL: {
    when: '终稿生成或核验失败（缺文件、manifest 对不上）',
    next: '按报错补齐文件后重新 `finalize`；不要手改 `final/` 里的东西——改了 `verify` 一定对不上。',
  },
  E_SIGNOFF: {
    when: '署名或签收流程不合要求（找不到条目、文档里没有该版本串、已经裁过、同一份文档同时留两条待签；或实现方想签自己负责的里程碑、想拿 signoff --accept/--reject 去碰里程碑签收）',
    next: '请先检查署名。文档签收、退回、冻结、清席和封存只认签收员或裁定员。文档签收：发起前确认文档里**确实有**那个版本串，同一份文档同时只留一条待签。里程碑签收只走 `project milestone propose` → `project milestone signoff --by <签收人>`，实现方不能签。',
  },
  E_MAILBOX: {
    when: '信箱请求/回执不合规（id 不匹配、签名是实现方、文档在期间被改过）',
    next: '核对 `message_id` 与 `doc_sha256_seen`；普通回信须署名，签收回执只认签收员或裁定员，文档自发起后不能再改。',
  },
  E_SUBSTITUTION: {
    when: '替补记录不合法（被替的席或替补人不在包里声明）',
    next: '替补必须在 freeze **之前**写进议题包的 `backup`（带 `model_key`），然后重新 freeze。',
  },
  E_NO_BACKUP: {
    when: '要用替补，但议题包里没有 `backup` 声明',
    next: '把替补写进 `packet.md` 的 `backup`（`for` + `model_key`）后重新 freeze。',
  },
  E_WIZARD: {
    when: '向导某一步的条件没满足',
    next: '看页面上「第 N 步还没解锁：…」那句话，把前一步做完再回来。',
  },
  E_PARSE: {
    when: '要解析的文件里没有合法 JSON（选票、审核结果、问题文件）',
    next: '确认文件里只有一个 JSON 对象、没有代码围栏和前后解释；思考型模型可能吃光预算，加大 `--max-calls` 对应的预算重试一次。',
  },
  // ── 2.0 项目档案层（M0）────────────────────────────
  E_PROJECT_ID: {
    when: 'project.json 的 id 格式不对，或与项目目录名不一致',
    next: '`id` 要匹配 ^[a-z0-9][a-z0-9-]{2,62}$ 且等于所在目录名；改 id 或改目录名，二选一对齐。',
  },
  E_ENTRY_UNKNOWN: {
    when: '项目目录里出现了七类入口之外的文件或目录',
    next: '七类入口只有：project.json、decisions/、tasks/、milestones/、deliverables/、certificates/、project-log.md。多余的东西删掉或挪走。',
  },
  E_FILENAME_BAD: {
    when: 'decisions/tasks/milestones/deliverables 下的文件名不符合编号模式',
    next: '只认 `D##.json` / `T##.json` / `M##.json` / `DL##.json`（编号至少两位）；把文件改名成合法编号。',
  },
  E_SCHEMA_MISSING: {
    when: '某个 JSON 对象缺必填字段',
    next: '按 README 的字段表补齐；字段名是稳定契约，别自创同义字段。',
  },
  E_SCHEMA_UNKNOWN: {
    when: 'JSON 对象里出现了未定义的字段',
    next: '删掉这个字段，或改成 `x-` 前缀（前向兼容保留位）；随手记放进 project-log.md。',
  },
  E_SCHEMA_TYPE: {
    when: '字段值类型错或超出枚举',
    next: '对照 README 字段表：枚举值照抄（如 privacy=官方/中转/本机），数字别写成字符串。',
  },
  E_STATUS_MISMATCH: {
    when: 'project.json 的 status 与项目内事件推导出的状态不一致',
    next: 'status 不许手填：由任务/里程碑签收/证书推导。把 status 改成 verify 输出里的 derived 值。',
  },
  E_DECISION_MISSING: {
    when: '引用的决策节点不存在（parent_decision / milestone.decision / superseded_by）',
    next: '先挂接一场真实会商生成 D##，再让任务/里程碑指向它；或改正引用的 id。',
  },
  E_HASH_MISMATCH: {
    when: '决策节点五件套（packet/conclusion/tally/evidence_snapshot/host）或交付物 content_sha256 与实际文件重算值不符',
    next: '核对引用的场次是不是被改过；decision 记录的 sha 必须来自挂接当时的真实文件，改了就重新挂接（不许手改 sha 凑数）。',
  },
  E_RAW_MISSING: {
    when: '场次目录里缺 raw/ 或 votes/ 的原始材料（删了原文就复核不了票）',
    next: '把删掉的 raw/<席>.rN.txt / votes/<席>.json 恢复；没有原文的场次不能作为决策节点引用。',
  },
  E_SNAPSHOT_COPY: {
    when: '证据快照副本（evidence-snapshot/<轮>/<文件>）或其 hashOnly 记录的当前源文件被改动',
    next: 'index.json 的哈希不变不代表副本没被动过——逐副本重算不符就是被改过；恢复副本或重新补拍并重新挂接决策。',
  },
  E_SUPERSEDE_CYCLE: {
    when: 'superseded_by 链成环',
    next: '推翻关系必须单向无环：把环上某一条的 superseded_by 置回 null。',
  },
  E_SUPERSEDE_DUP: {
    when: '一条决策被多条决策同时取代',
    next: 'superseded_by 是一对一：同一条旧决策只能被一条新决策指向。',
  },
  E_SUPERSEDE_GONE: {
    when: 'superseded_by 指向的决策不存在，或被取代的旧决策文件被删',
    next: '被取代的旧决策不许删（五个 sha 字段也不许改）；恢复文件或改正引用。',
  },
  E_ORPHAN_TASK: {
    when: '任务没有 parent_decision，或指向本项目不存在的决策',
    next: '每个任务必须挂在一条真实决策下；先把会商挂成决策节点，再建任务。',
  },
  E_TASK_STATUS: {
    when: '任务 status 枚举外的值，或与项目日志推导的不一致（没有事件、或不是最后一条事件推出来的值）',
    next: 'status 只能是 todo/doing/review/done/dropped，且只能由事件改：用 `project task status <T##> <状态>`（会记事件）；手写/手改的任务节点没有事件可核，用 `project task add` 重建。',
  },
  E_ACCEPTANCE_FORMAT: {
    when: '任务的 acceptance 既不是 `node council.mjs …` 命令，也不是 `sha256:<64位十六进制>`',
    next: '验收必须可执行或可核：写成命令，或写成交付物内容哈希；不收「做好了」这类描述。',
  },
  E_DEPENDENCY_MISSING: {
    when: 'depends_on 里出现了不存在的任务 id',
    next: '改正 id，或先创建被依赖的任务。',
  },
  E_DEPENDENCY_CYCLE: {
    when: '任务依赖图成环',
    next: '依赖必须无环：把环上某条的 depends_on 摘掉。',
  },
  E_MILESTONE_MIX: {
    when: '里程碑 tasks 里的任务不属于同一个 parent_decision，或引用了不存在的任务',
    next: '一个里程碑只挂一条决策下的任务；跨决策的目标拆成多个里程碑。',
  },
  E_DELIVERABLE_MISSING: {
    when: '交付物登记的 path 解析后不存在',
    next: '把文件放回登记的位置，或修正 path；登记不含糊，缺失就是缺失。',
  },
  E_DELIVERABLE_DRIFT: {
    when: '交付物内容与签收/证书绑定的 content_sha256 不一致（改稿未重签）',
    next: '改稿必须重新走验收与签收：重新登记并让标准侧重签，证书重出。',
  },
  E_LOG_CHAIN: {
    when: 'project-log.md 的哈希链对不上（删条、改字、改 prev）；或证书绑定的日志段被截短、改动——出证之后追加新事件不算（R45 前缀绑定）',
    next: '日志只追加不许改历史；坏了从最后一个完好条目起新链并在摘要里说明，不能伪造「没断过」。证书按「第 N 条」前缀绑定：追加不影响旧证书，删尾或改史必须恢复或重出证书。',
  },
  E_NOTHING_TO_VERIFY: {
    when: '项目里没有任何可验对象（零决策）——空目录 exit 0 是假绿，所以按失败处理',
    next: '先挂接至少一条真实会商决策，再跑 verify。',
  },
  E_CERT_BAD: {
    when: '完成证书结构不合法，或 --self 自洽校验失败',
    next: '证书由 `project certify` 生成，别手编；self_sha256 是除本字段外规范化 JSON 的哈希，字段顺序变了就重出。',
  },
  E_CERT_REVOKED: {
    when: '这张证书已被撤销（日志有 cert-revoke 事件 + 证书旁有 revoked sidecar，双向对上）',
    next: '被撤销的证书不再有效：里程碑重新 `project milestone propose` → `signoff` → `project certify` 出新证；撤销记录保留可查（谁、何时、为什么）。',
  },
  E_RUNTIME: {
    when: '台面读某个项目根时抛了未预期异常（该根被当成不可用根跳过，其余根照常显示）',
    next: '先对该根单独跑 `project verify --root <目录>` 看真实错误；异常本身按退出码 3 的规矩报，别猜。',
  },
  E_CANDIDATES_MISMATCH: {
    when: 'host.json 里登记的 candidates_sha256 与 candidates.json 实际内容不符（候选清单被换过）',
    next: '各席投票时看到的是登记那份候选：恢复 candidates.json 原样，或重新挂接（不许只改登记凑数）。',
  },
  E_TALLY_MISMATCH: {
    when: '只读重推票表与 tally.json/conclusion.json 不一致（R38–R43）：票或票表在挂接后被改过',
    next: '恢复 votes/ 与 tally.json 的原样；若确有正当改动，重新 tally 并重新挂接决策（sha 会一起变）。',
  },
  E_PATH_OUTSIDE_ROOT: {
    when: 'COUNCIL_PROJECT_ROOTS 声明了不存在的目录，或路径 realpath 后越出全部允许根',
    next: '声明根必须真实存在（junction 也会被 realpath 解析）；路径引用保持在项目根及其上两层，或声明且存在的根之内。',
  },
  E_NODE_OLD: {
    when: 'Node 版本低于 20，跑不了本项目',
    next: '升级 Node ≥ 20 再跑（`node -v` 看版本）。',
  },
  // ── 2.0 项目档案层（M1：命令层）──────────────────
  E_LOG_EVENT: {
    when: '项目日志里的事件与对象对不上：事件记过的任务/决策/里程碑/交付物文件不在了，或交付物登记与登记时的事件不一致',
    next: '项目里的对象只能由 project 命令增改，不许手删；确实是记事件后崩溃的，用对应命令重建（会另记事件）。改过的交付物用 `project deliver` 登记成新编号并重新签收，不许改旧登记。',
  },
  E_OBJECT_MISSING: {
    when: '按编号找不到对象（任务 / 里程碑 / 交付物在本项目里不存在）',
    next: '先 `project status` 看项目里有哪些编号；对象只能由 project 命令创建（task add / milestone add / deliver），不许手写文件。',
  },
  E_MILESTONE_NOT_READY: {
    when: '里程碑还不具备签收条件：有任务没 done/dropped、任务下没有交付物、交付物内容与登记不符、决策已被取代，或项目全量校验没过',
    next: '按报出的那几条逐项处理：做完任务（`project task status <T##> done`）、登记交付物（`project deliver`）、改稿的重新登记，再 `project verify` 到全绿，然后重新 `project milestone propose`。',
  },
  E_CMD_DENIED: {
    when: '验收命令、脚本位置或参数不符合当前平台清单，或请求通过 shell 执行',
    next: '核对 lib/cmd-allowlist.json。使用不带开关的只读命令，或把脚本放入卡内 out 并单独请求批准。路径从 out 开始写，不加 out/ 前缀。',
  },
  E_STATE: {
    when: '当前状态不允许该操作，或上一项操作尚未确认完成',
    next: '运行 task show 查看卡片和日志，依次收件、验收、复核。若上次执行结果不明，先人工核对，勿重复派发或运行脚本。',
  },
  E_NEED_APPROVAL: {
    when: '缺少有效的批卡、派发或重试确认，或输入来源无法交互',
    next: '复核甲和复核乙负责中间复核。发卡人不得自批，批卡人负责派活，其他人不能替签。用终端核对相应任务内容。',
  },
  E_NEED_FINAL_APPROVAL: {
    when: '当前候选没有匹配的最终验收，或版本、来源、署名、交付位置发生变化',
    next: '先看 task show。仅限真实项目卡，由 验收人 查看候选与完整交付目标后在终端决定。演练、独立任务和旧签名不能放行。',
  },
  E_NEED_APPLY_APPROVAL: {
    when: '另一位复核人还未单独确认候选文件或本次脚本',
    next: '请由批卡人以外的复核人核对当前字节。脚本用 task approve-script --index 序号 逐一确认，成果用 task apply 复核。最终放行留给 验收人。',
  },
  E_CARD_INVALID: {
    when: '工作单或任务卡缺字段、内容不合法、卡号重复，或现有记录不一致',
    next: '先核对卡号和工作目录。任务卡还要注明 council、status、created_by、created_at、材料字节数和摘要。历史卡可查看，缺少批准依据时请另建新卡。',
  },
  E_MATERIAL_DRIFT: {
    when: '工作单材料的 sha256 / bytes 与磁盘上的现文件不符（材料被改过或拿错了版本）',
    next: '重算材料的 sha256 再填卡（用 crypto 对文件算一次 sha256，别手改凑数）；拿不准是哪一版就问本体要。',
  },
  E_BUDGET_OVER_CAP: {
    when: '工作单预算超过上限：max_tokens > 400000 或 max_cny > 2 或当天累计 max_cny > 20',
    next: '预算上限是裁定员批的硬闸（2026-11-30）：超了停、留 partial + unknowns，要加预算得人点；改卡把预算降到上限内。',
  },
  E_ROUTE_RELAY: {
    when: '线路未获允许或 provider 与 provider_model 不匹配',
    next: '项目任务卡可用 official、local 或 relay。中转需显式配置 relay/模型名、HTTPS 目标、单价与凭据变量，核对脱敏预览。旧 work 单仍只接直连与本机。',
  },
  E_RESULT_SHAPE: {
    when: '产物结构、依据或收件后的文件内容不符合要求',
    next: '核对 conclusion、basis、unknowns、next。任务卡还要核对 out 下的 conclusion.md 和 result.json，引用行号不能超出材料。收件后有变动请退回或恢复原件。',
  },
  E_SIGNOFF_MISSING: {
    when: '里程碑没有签收记录：还没发起，或发起的那条还没被签',
    next: '实现方先 `project milestone propose <M##>`；再由签收人（不能是实现方）跑 `project milestone signoff <M##> --by <签收人>`。两步都要带同一个 --registry。',
  },
  E_SIGNOFF_STALE: {
    when: '签收（或签收发起）之后项目又变过：决策文件、交付物登记/内容、日志头与签收时绑定的不一致',
    next: '签收只认签收人看过的那一版：项目有改动就重新 `project milestone propose`（旧的待签条目自动作废），让签收人重签，再出证。',
  },
});

export const hintFor = (code) => HINTS[code] ?? null;
