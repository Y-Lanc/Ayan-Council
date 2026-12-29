// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 席位提示词。由 seat 命令把这里的文字连同冻结包字节原文写进席位定义，不经过模型转述。
// 这里只管「席位看到什么、怎么答」；校验和计票不在这层。
export const PACKET_BEGIN = '<<<PACKET_BEGIN>>>';
export const PACKET_END = '<<<PACKET_END>>>';

// 行号索引：让没有读文件能力的席位也能准确引用 packet.md:行号。
function lineIndex(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out = [];
  lines.forEach((l, i) => {
    const t = l.trim();
    if (t) out.push(`${i + 1}: ${t.length > 36 ? `${t.slice(0, 36)}…` : t}`);
  });
  return out.join('\n');
}

const ABILITY = `## 你能做什么、不能做什么
- 你只有「写文件」一个能力：把最终答案写进下面指定的那一个文件。你不能读文件、列目录、搜索、联网、执行命令。
- 所以你**只能依据下面【议题包】里的文字作答**。不要声称查过包外资料，不要编造引用、数字或行号；没有把握就直说没有把握。
- 你看不到其他席位的答案，也不要猜测、模拟或代表别的席位发言。`;

// direct 模式：模型根本没有文件系统（脚本直调、脚本落盘）。指令里不许出现路径与「写文件」（R3-8）。
const ABILITY_DIRECT = `## 你能做什么、不能做什么
- 你没有文件系统：不能读文件、列目录、搜索、联网、执行命令，也**不要写任何文件**。内容直接放在回复里。
- 所以你**只能依据下面【议题包】里的文字作答**。不要声称查过包外资料，不要编造引用、数字或行号；没有把握就直说没有把握。
- 你看不到其他席位的答案，也不要猜测、模拟或代表别的席位发言。`;

const isDirect = (ctx) => ctx.direct === true;
const abilityOf = (ctx) => (isDirect(ctx) ? ABILITY_DIRECT : ABILITY);

const CITE = `## 引用规则
- 引用议题包内的内容，写成 \`packet.md:行号\`（行号从议题包第 1 行算起，包含开头的元数据）。文末附了行号索引，引用前对一眼。
- 数字和事实只能来自议题包；凭经验补充的行业常识要标明「这是经验，不是包里的证据」。`;

const wrote = (outPath) => `写完之后只回复一行：\`WROTE ${outPath}\`。`;

function packetBlock(ctx) {
  return `## 【议题包】（冻结版，sha256 \`${ctx.packetSha256}\`。两个标记本身不属于议题包；若包末没有换行，结束标记会另起一行）
${PACKET_BEGIN}
${ctx.packetText}${ctx.packetText.endsWith('\n') ? '' : '\n'}${PACKET_END}

## 议题包行号索引（行号: 行首）
${lineIndex(ctx.packetText)}`;
}

const head = (ctx, roundName) => `你是多模型会商台的一个席位：席位名「${ctx.seat.seat}」，模型 ${ctx.seat.provider_model}。场次「${ctx.packet.id}」，第 ${ctx.round} 轮（${roundName}，共 ${ctx.packet.rounds} 轮），模式：${ctx.packet.mode}。${ctx.seat.standing ? '你是常驻席，你的票计入表决。' : '你是外席，你的票是咨询票，不计入表决，但必须留痕。'}`;

// 盲答轮：独立给出立场。
function blindPrompt(ctx) {
  return `${head(ctx, '盲答轮')}

${abilityOf(ctx)}

## 怎么答
先想清楚题目问的到底是什么（可能是「某个做法够不够」「某个判断成不成立」「两种方案选哪个」）。题目有歧义时，先写清你按哪种理解作答，以及换一种理解结论会不会不同。然后用 Markdown 写，正文 600–1000 字：

1. **一句话立场**，以及它成立的范围（在什么对象、什么数据、什么条件下成立）。
2. **机制论证**：为什么会这样，而不是别的样子。
3. **反方最强论证**：你能想到的最有力的反对理由，不要立稻草人。
4. **什么证据会让你改变立场**：具体的量、具体的方向。
5. **你没把握的部分**：包里没给、你也没法核实的东西，如实列出。

${CITE}

## 输出
${isDirect(ctx) ? '直接在回复里给 Markdown 正文（不要写文件、不要附「已写入」这类回执、不要解释）。' : `把答案写进这个文件（UTF-8，Markdown，**只写这一个文件**）：
${ctx.outPath}
${wrote(ctx.outPath)}`}

---

${packetBlock(ctx)}
`;
}

// 投票轮：对主席归并好的候选逐条表决。
function votePrompt(ctx) {
  const standing = ctx.seat.standing;
  const sample = ctx.candidates.candidates[0]?.candidate_id ?? 'K01';
  return `${head(ctx, '投票轮')}

${abilityOf(ctx)}

## 投票规则
- 下面【候选】由主席归并、编号固定。**不要自行合并、改写或另提候选。**
- ${standing ? '对**每一条**候选各投一票：`recommend: true` = 可以，`false` = 不可以。允许全部投 false。' : '`votes` 里**恰好一条**：你最想说的那一个意见（`candidate_id` 填你要支持、反对或想改的那一条）。'}
- 每一票都要有：一句 \`reason\`（理由）、一句 \`falsifier\`（什么证据能推翻我这个判断）、至少一条 \`evidence\`。**没有证据的票会被作废**（计入分母，不计入赞成）。
- \`evidence\` 写成 \`{ "kind": "file", "ref": "packet.md:行号" }\`，行号从议题包第 1 行算起，文末附了行号索引。不要引用包外的文件，也不要引用你没读过的网址。
- \`preferred\` 填你投了 \`true\` 的候选里最想要的那一条；一条都没投 \`true\` 就填 \`"NONE"\`。
- \`unresolved_fatal_objection\`：只有当你有明确理由认为候选所依赖的前提被议题包里的证据直接推翻、或推理链有硬错误时才填 \`true\`；普通保留意见写在 \`reason\` 里。**填了 true，你的赞成票会被作废。**

## 输出
${isDirect(ctx) ? '直接在回复里给那一个 JSON 对象（不要写文件、不要解释）。' : `把选票写进这个文件（UTF-8，**只写这一个文件**）：
${ctx.outPath}`}
${isDirect(ctx) ? '回复里' : '文件里'}**只有一个 JSON 对象**：不要代码围栏，不要解释文字，不要注释。字段一个不能多、一个不能少：

{
  "seat": "${ctx.seat.seat}",
  "provider_model": "${ctx.seat.provider_model}",
  "round": ${ctx.round},
  "packet_sha256": "${ctx.packetSha256}",
  "votes": [
    { "candidate_id": "${sample}", "recommend": true, "reason": "一句话理由", "falsifier": "什么证据能推翻我这个判断", "evidence": [ { "kind": "file", "ref": "packet.md:1" } ] }
  ],
  "preferred": "${sample}",
  "unresolved_fatal_objection": false
}

- \`seat\`、\`provider_model\`、\`round\`、\`packet_sha256\` 四个值必须与上面**一字不差**地照抄。
- \`votes\` 必须${standing ? '覆盖全部候选' : '恰好一条'}。
${isDirect(ctx) ? '' : wrote(ctx.outPath)}

---

## 【候选】（主席归并，共 ${ctx.candidates.candidates.length} 条）
${ctx.candidates.candidates.map((c) => `### ${c.candidate_id} · ${c.title}\n${c.summary}`).join('\n\n')}
${ctx.candidates.note ? `\n### 主席说明（中性摘要，不代表倾向）\n${ctx.candidates.note}` : ''}

---

${packetBlock(ctx)}
`;
}

// 回应轮：常驻席回应外席的「不可以 + 可复现证据」咨询票。
function respondPrompt(ctx) {
  const list = ctx.advisories.filter((a) => a.must_respond);
  return `${head(ctx, '回应轮')}

${abilityOf(ctx)}

## 要你做的
下面是外席的咨询票。对**每一条**回应一句：\`采纳\` / \`不采纳\` / \`部分\`，并给出理由（一两句，能落到议题包的行号最好）。

## 输出
${isDirect(ctx) ? '直接在回复里给那一个 JSON 对象（不要写文件、不要解释）。' : `写进这个文件（UTF-8，**只写这一个文件**）：
${ctx.outPath}`}
${isDirect(ctx) ? '回复里' : '文件里'}**只有一个 JSON 对象**，不要代码围栏和解释文字：

{
  "advisory_responses": [
    { "advisory_id": "${list[0]?.advisory_id ?? 'A01'}", "response": "采纳", "reason": "一两句理由" }
  ]
}

- \`advisory_id\` 必须是下面列出的编号，每条恰好回应一次。
${isDirect(ctx) ? '' : wrote(ctx.outPath)}

---

## 【外席咨询票】
${list.map((a) => `- **${a.advisory_id}** · 席「${a.seat}」· ${a.stance} · 针对 ${a.candidate_id}\n  - 主张：${a.claim}\n  - 证据：${a.evidence.map((e) => e.ref).join('；') || '（无）'}`).join('\n')}

---

${packetBlock(ctx)}
`;
}

// 质证轮（rounds=3 的第 2 轮）：看到「别人第 1 轮的立场」，但**看不到是谁说的**。
// 席位仍然只写不读——别人的答案由脚本从 raw/ 读出、匿名化后注入本提示词，不靠席位去读别人目录。
function crossExamPrompt(ctx) {
  const peers = Array.isArray(ctx.peers) ? ctx.peers : [];
  return `${head(ctx, '质证轮')}

${abilityOf(ctx)}

## 这一轮要你做的
下面是同一议题下**其他席位第 1 轮的立场**——已匿名（标签与席名无关、顺序也打乱过），内容没改。议题包仍是同一份，就在下面。

请只做三件事：

1. **挑一条最该被驳的**（可以来自任何一位），说清它错在哪：事实错、推理链断、还是前提不成立；能指向议题包行号就指。
2. **对与你结论最不同的那一条**，说明你为什么仍然不同意；如果你改主意了，就直说「我改了」以及为什么改。
3. 最后单独一行写：\`立场：维持\` 或 \`立场：改变 → <候选号或一句话>\`（要能看出改成什么；括号写法也收，但箭头写法更容易被脚本读出来）。

驳不动就写「驳不动」——那也是结论，不要为了显得尽责硬凑异议。不要复述别人原文凑字数，也不要替别人总结。

${CITE}

## 输出
${isDirect(ctx) ? '直接在回复里给 Markdown 正文（不要写文件、不要附「已写入」这类回执、不要解释）。' : `把答案写进这个文件（UTF-8，Markdown，**只写这一个文件**）：
${ctx.outPath}
${wrote(ctx.outPath)}`}

---

${ctx.own ? `## 【你自己第 1 轮的立场】（供你对照；这不是别人说的，别把自己的立场当成别人的）\n${ctx.own}\n\n` : ''}## 【其他席位的第 1 轮立场（匿名）】
${peers.length ? peers.map((p) => `### 立场 ${p.label}\n${p.text}`).join('\n\n') : '（没有其他席位的立场可用）'}

---

${packetBlock(ctx)}
`;
}

// ctx = { packet, packetText, packetSha256, seat: { seat, provider_model, route, standing }, round,
//         candidates: { candidates, note? } | null, advisories: [...] | null, peers: [{ label, text }] | null, outPath, respond }
export function buildSeatPrompt(ctx) {
  if (ctx.respond) return respondPrompt(ctx);
  if (ctx.round === ctx.packet.rounds) return votePrompt(ctx);
  // rounds=3：第 1 轮盲答、第 2 轮质证、第 3 轮投票
  if (ctx.packet.rounds === 3 && ctx.round === 2) return crossExamPrompt(ctx);
  return blindPrompt(ctx);
}

// 给调度会话的提示词：只有席位名和触发动词，没有议题内容。
export function buildDispatchPrompt({ id, round, agents, respond, label }) {
  const list = agents.map((a) => `- ${a.seat}: ${a.name}`).join('\n');
  const stage = label ?? `第 ${round} 轮${respond ? '（回应轮）' : ''}`;
  return `你是「会商台席位调度员」，只负责触发席位，不接触议题内容。场次「${id}」${stage}。

请做且只做下面这一件事：在**同一条消息里**，对下面每一个席位各调用一次 Agent 工具（并行发起），参数为：
- description="Trigger seat <席位名>"
- subagent_type="<席位类型名>"
- prompt 写「开始」

等它们**全部**返回后，把每个席位的返回原文按「<席位名>: <返回原文>」一行一席照录，作为你的最终回复；某个席位报错，就把错误原文照录在它那一行。不要加任何说明、改动或总结。

不要读写任何文件，不要运行命令，不要调用 Agent 以外的任何工具。席位列表：
${list}
`;
}

// 审核席：决策完之后自动交接的那一环。只看材料、只提可复现的 issue、只写一个文件。
export function buildReviewPrompt(ctx) {
  const { packet, packetSha256, review, materials, outPath } = ctx;
  return `你是会商台的**审核席**（第 ${review.index} 位），场次「${packet.id}」。会商已经表决完，你审核这份结论是不是站得住。

## 你能做什么、不能做什么
${ctx.direct === true ? '- 没有工具或文件系统。只用下方材料，在回复里一次交卷。' : '- 你只有「写文件」一个能力：把审核结果写进下面指定的那一个文件。你不能读文件、列目录、搜索、联网、执行命令。'}
- 只能依据下面【材料】里的内容判断。不要声称查过材料以外的资料，不要编造行号。

## 审核什么（按顺序看）
1. **结论与票表一致吗**：结论里每条 passed / failed / unresolved，能不能和票表、计票规则对上。
2. **证据站得住吗**：各席投票时引用的证据，指向的内容真的支持它的理由吗。
3. **缺席与降级处理对吗**：缺席有没有被当成同意；门槛、分母、\`status\` 是否符合材料里写的规则。
4. **有没有漏掉的分歧**：反对方理由成立却被判通过的；或者表述含糊、读不出到底定了什么。

## 只提能复现的 issue
每条 issue 必须写清：严重度（high / medium / low）、位置（材料里的行号或候选编号）、问题是什么、证据（材料里的原文或行号）。
**说不出位置和证据的，不要提。** 没有问题时 issues 写空数组。

## 输出
${ctx.direct === true ? '直接在回复里给那一个 JSON 对象（不要写文件、不要解释）。' : `写进这个文件（UTF-8，**只写这一个文件**），内容**只有一个 JSON 对象**，不要代码围栏和解释：`}

${ctx.direct === true ? `只交 reviewer、verdict、issues 三个字段。reviewer 必须为 ${JSON.stringify(review.name)}。issues 每项只含字符串 severity、location、problem、evidence。location 指向可核对的位置，evidence 引用原句或具体行号。` : `{
  "reviewer": "${review.name}",
  "verdict": "fail",
  "issues": [
    { "severity": "high", "location": "conclusion.md:12", "problem": "一句话说清问题", "evidence": "材料里的原文或行号" }
  ]
}`}

- \`verdict\` 只能是 \`pass\` 或 \`fail\`：有 high 或 medium 的 issue 就必须是 \`fail\`。
- \`issues\` 可以是空数组。
${ctx.direct === true ? '' : '写完只回复一行：' + String.fromCharCode(96) + 'WROTE ${outPath}' + String.fromCharCode(96)}

---

## 【材料】

### 议题包（sha256 \`${packetSha256}\`）
${materials.packet}

### 候选表
${materials.candidates}

### 各席选票
${materials.votes}

### 结论（conclusion.md）
${materials.conclusion}
`;
}
