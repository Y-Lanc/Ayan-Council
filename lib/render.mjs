// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 结论渲染（conclusion.md）。纯函数、不读盘：只把 tally 的明细排成表，不写评语、建议或倾向。
// 七节标题文字固定（验收按标题找），要改 = 走契约变更。

const arr = (x) => (Array.isArray(x) ? x : []);
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
// 表格格子：竖线会切断列，换行会把表格顶断
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r\n|[\r\n]/g, ' ');
// 表外的自由文字（主张、理由、裁定）：压成一行，免得票里的文字顶出新的标题或列表
const flat = (s) => String(s ?? '').replace(/\r\n|[\r\n]/g, ' ');
const code = (s) => `\`${s}\``;

const MARK = { yes: '✓', no: '✗', void: '废', abstain: '弃', absent: '缺' };
// §9.1 的 reason → 结果文字。结果文字只用这几种，一个字不变；括号里写明依据。
const UNRESOLVED = {
  '平票，交裁定员': '未决（平票，交裁定员）',
  '只有作废票，判不了': '未决（只有作废票，判不了）',
  '常驻在场不足': '未决（常驻在场不足）',
};

// 席位实际走的线路（审核要能一眼看出「声明官方、其实全走中转」这类事）
function routeSummary(detail, packet) {
  const seats = Array.isArray(detail.seats) && detail.seats.length ? detail.seats : (packet.seats ?? []);
  const n = {};
  for (const s of seats) n[s.route] = (n[s.route] ?? 0) + 1;
  return Object.entries(n).map(([k, v]) => `${k}×${v}`).join(' / ') || '（无）';
}

function resultText(c, den, incomplete) {
  // §9.2：在场不足 = 全部候选只出建议稿、不出通过。按状态再卡一道，明细自相矛盾时也印不出「通过」。
  if (incomplete) return UNRESOLVED['常驻在场不足'];
  if (c.outcome === 'passed') return `通过（赞成 ${c.yes}/${den}）`;
  if (c.outcome === 'abstained') return '弃权（在场的都弃权）';
  if (c.outcome === 'failed') return c.reason === '多数反对' ? '不通过（多数反对）' : '不通过（未达门槛）';
  return own(UNRESOLVED, c.reason) ?? UNRESOLVED['平票，交裁定员'];
}

export function renderConclusion({ packet = {}, conclusion = {}, detail = {} } = {}) {
  const T = detail.threshold ?? packet.threshold ?? {};
  const seats = arr(detail.seats).length ? detail.seats : arr(packet.seats);
  const standing = seats.filter((s) => s.standing).map((s) => s.seat);
  const candidates = arr(detail.candidates);
  const advisories = arr(detail.advisory);
  // 裁定、证据索引在契约 §9.1 的明细里没有单列，所以退一步从 conclusion 取。
  const responses = arr(detail.advisory_responses ?? conclusion.advisory_responses);
  const index = arr(detail.evidence_index ?? conclusion.evidence_index);
  const failures = arr(detail.seat_failures ?? conclusion.seat_failures);
  const rulings = arr(detail.chair_rulings ?? conclusion.chair_rulings);
  const incomplete = detail.status === 'incomplete';
  const result = (c) => resultText(c, T.den ?? standing.length, incomplete);

  // 首选分布单独成节（签收员 2026-11-25 定）：通过=可接受，首选=最想要；互斥候选并列时靠这里看分歧。
  // 放在 §一 票表 之后；不占编号——七节标题被验收按标题找，插进中间会打乱编号。
  const prefSeats = seats.filter((x) => typeof x.preferred === 'string' && x.preferred && x.preferred !== 'NONE');
  const prefBlock = [];
  if (prefSeats.length) {
    const byPref = {};
    for (const x of prefSeats) (byPref[x.preferred] ??= []).push(x.seat);
    const keys = Object.keys(byPref).sort();
    prefBlock.push('', '## 各席首选（preferred）· 附加节（不占编号）', '',
      '| 首选 | 席数 | 谁 |', '|---|---|---|',
      ...keys.map((k) => `| ${code(k)} | ${byPref[k].length} | ${byPref[k].join('、')} |`),
      '');
    prefBlock.push(keys.length > 1
      ? `> 首选不一致（${keys.map((k) => `${k}×${byPref[k].length}`).join(' / ')}）：**通过票不等于「都同意同一条」**——候选之间可能是互斥方案，读结论要先看首选、再看通过数。`
      : `> 首选一致（都投 ${code(keys[0])}）：这一条是各席的共同第一选择。`);
  }

  const out = [
    `# 会商结论 · ${detail.id ?? packet.id ?? ''}`,
    '',
    `> 状态：${detail.status}${Array.isArray(detail.status_reasons) && detail.status_reasons.length ? `（${detail.status_reasons.join('；')}）` : ''}｜模式：${detail.mode ?? packet.mode}｜隐私等级：${detail.privacy ?? packet.privacy}｜席位线路：${routeSummary(detail, packet)}`
      + `｜门槛：${T.num}/${T.den}｜投票轮：${detail.voting_round}｜packet_sha256：${code(detail.packet_sha256 ?? conclusion.packet_sha256)}`,
    `> 生成：${detail.generated_at}。本文件由 \`council.mjs tally\` 生成，只含脚本计票结果，不含主席评语。`,
    '',
    '## 一、票表',
    '',
    `| 候选 | ${standing.join(' | ')} | 结果 |`,
    `|---|${standing.map(() => '---').join('|')}|---|`,
    ...candidates.map((c) => `| ${cell(`${c.candidate_id} ${c.title ?? ''}`)} | `
      + `${standing.map((n) => own(MARK, c.cells?.[n]?.mark) ?? '缺').join(' | ')} | ${result(c)} |`),
    '',
    '图例：✓ 赞成　✗ 反对　废 作废（计入分母，不计入赞成）　弃 弃权　缺 缺席',
    ...prefBlock,
    '',
    '## 二、计分明细',
    '',
    '| 候选 | 赞成 | 反对 | 作废 | 弃权 | 缺席 | 结果 | 理由 |',
    '|---|---|---|---|---|---|---|---|',
    ...candidates.map((c) => `| ${cell(c.candidate_id)} | ${cell(c.yes)} | ${cell(c.no)} | ${cell(c.void)} | `
      + `${cell(c.abstain)} | ${cell(c.absent)} | ${result(c)} | ${cell(c.reason)} |`),
  ];

  // 主席的归并说明：候选之间是什么关系（互斥？递进？）全在这里，不能让读者只能看到「全通过」。
  if (typeof detail.note === 'string' && detail.note.trim()) {
    out.push('', '**主席归并说明（不是评语，是候选之间的关系）**', '', flat(detail.note.trim()));
  }

  // 作废的格子逐个说明原因；没有作废就不写这段。
  for (const c of candidates) {
    for (const n of standing) {
      if (c.cells?.[n]?.mark !== 'void') continue;
      out.push('', code(`${c.candidate_id} · ${n}：作废 —— ${flat(c.cells[n].problem)}`));
    }
  }

  // 各席原话：结论只用脚本计票，但**不抹平**——每席对每条候选的理由与推翻条件原样列出。
  // 「某席只赞成原则本身」这种限定必须留在结论里，而不是只留一个 ✓（审核 I05）。
  const spoken = [];
  for (const c of candidates) {
    for (const n of standing) {
      const hit = c.cells?.[n];
      if (!hit || hit.mark === 'absent' || hit.mark === 'abstain') continue;
      if (typeof hit.reason !== 'string' || !hit.reason.trim()) continue;
      spoken.push(`- ${code(c.candidate_id)} · ${n}：${own(MARK, hit.mark) ?? hit.mark} —— ${flat(hit.reason)}`
        + `${typeof hit.falsifier === 'string' && hit.falsifier.trim() ? `（推翻条件：${flat(hit.falsifier)}）` : ''}`);
    }
  }
  if (spoken.length) out.push('', '**各席理由与推翻条件（原文，未合并）**', '', ...spoken);


  out.push('', '## 三、外席咨询票与回应', '');
  if (!advisories.length) out.push('（本场没有外席咨询票）');
  for (const a of advisories) {
    const state = a.valid === false ? '作废' : a.responded ? '已回应' : '未回应';
    // 每条证据解析到与否：咨询票自己不带这个标记，从证据索引按（席、候选、引用）查回来。
    const evidence = arr(a.evidence).map((e) => {
      const hit = index.find((x) => x.seat === a.seat && x.candidate_id === a.candidate_id && x.ref === e.ref);
      return `${code(flat(e.ref))}${hit ? (hit.ok ? '（可解析）' : '（解析不到）') : ''}`;
    });
    out.push(
      '',
      `### ${a.advisory_id} · 席「${a.seat}」· ${a.stance} · 针对 ${a.candidate_id} · ${state}`,
      '',
      `- 主张：${flat(a.claim)}`,
      `- 证据：${evidence.join(' / ') || '（无）'}`,
      ...responses.filter((r) => r.advisory_id === a.advisory_id)
        .map((r) => `- 回应：${r.responder_seat}：${r.response} —— ${flat(r.reason)}`),
    );
  }

  out.push('', '## 四、席位失败', '');
  // 失败表只收「没有有效选票」的席；先失败后补齐的席单独一段。
  // 两段都空才写「没有席位失败」——否则会出现「没有席位失败」下面紧接「先失败、后补齐」的自相矛盾（审核 I06）。
  const recoveredSeats = seats.filter((x) => x.recovered);
  if (!failures.length && !recoveredSeats.length) out.push('（没有席位失败）');
  else if (!failures.length) out.push('（没有未补齐的席位失败）', '', '先失败、后补齐的席：');
  else {
    out.push(
      '| 席 | 阶段 | 错误类别 | 原文 |',
      '|---|---|---|---|',
      ...failures.map((f) => `| ${cell(f.seat)} | ${cell(f.stage)} | ${cell(f.error_class)} | ${cell(f.raw)} |`),
    );
  }
  // 替补留痕（v1.7）：规格要求记「谁替谁、原因」
  for (const x of arr(detail.substitutions)) {
    out.push('', `替补：${x.model_key}（${x.provider_model}）顶替席「${x.seat}」——${x.reason}（${x.at}）`);
  }

  // 先失败、后补齐：说清为什么按在场算，别让复核的人猜规则。
  for (const s of recoveredSeats) {
    out.push('', `- 席「${s.seat}」先失败、后补齐：该席最终交出有效选票，按在场计入分子与分母（失败记录留在 \`raw/${s.seat}.error.txt\`；只有始终没有有效选票的席才进失败表、按缺席算）。`);
  }

  out.push('', '## 五、未决', '');
  const pending = [];
  if (incomplete) {
    const q = detail.quorum ?? {};
    pending.push(`常驻在场 ${q.present ?? 0} 席，不足门槛分子 ${q.required ?? T.num}：本场只出建议稿，不出通过。`);
  }
  for (const c of candidates) if (c.outcome === 'unresolved') pending.push(code(`${c.candidate_id}：${c.reason}`));
  // 未达门槛不是「未决」，但它意味着这条只能靠补票或决策人裁定才动得了——照实列出来，别让人漏看。
  for (const c of candidates) {
    if (c.outcome === 'failed' && c.reason === '未达门槛') {
      pending.push(code(`${c.candidate_id}：未达门槛（赞成 ${c.yes} / 反对 ${c.no} / 缺席 ${c.absent}，门槛 ${T.num}/${T.den}）——缺席不减分母，故未通过；这是投票结论，该候选的方案本身仍待定`));
    }
  }
  const fatal = Array.isArray(detail.fatal_objections)
    ? detail.fatal_objections
    : seats.filter((s) => s.fatal_objection);
  for (const f of fatal) pending.push(code(`席「${f.seat}」（preferred = ${f.preferred}）`));
  const unresponded = advisories.filter((a) => a.must_respond && !a.responded).map((a) => a.advisory_id);
  if (unresponded.length) pending.push(code(`${unresponded.join('、')}：外席「不可以 + 可复现证据」未被常驻席回应，结论降级为建议稿`));
  for (const v of arr(detail.void_votes)) {
    pending.push(code(`${v.seat} → ${v.candidate_id}（${arr(v.problems).join('；')}）`));
  }
  out.push(...(pending.length ? pending.map((p) => `- ${p}`) : ['（无）']));

  out.push('', '## 六、裁定员裁定', '');
  out.push(...(rulings.length ? rulings.map((r) => `- ${flat(r.decision)} —— ${flat(r.reason)}`) : ['（没有）']));

  out.push(
    '', '## 七、证据索引', '',
    '| 席 | 候选 | 类型 | 引用 | 解析 |',
    '|---|---|---|---|---|',
    ...index.map((e) => `| ${cell(e.seat)} | ${cell(e.candidate_id)} | ${cell(e.kind)} | ${cell(code(flat(e.ref)))} | `
      + `${e.ok ? '可解析 / 格式合法' : '解析不到'} |`),
    '',
  );

  // 质证轮（rounds=3 的第 2 轮）：原文照录。放在最后一节是为了不动前七节的编号（验收按标题找）。
  const cross = arr(detail.cross_exam);
  if (cross.length) {
    // 质证立场：尽力解析（签收员 2026-11-25 定）。认不出就标 unparsed，不报错、不拒收，原文照录在下面。
    const stanceOf = (t) => {
      const lines = String(t ?? '').split(/\r?\n/);
      const line = lines.reverse().find((l) => l.includes('立场：') || l.includes('立场:')) ?? '';
      const m = /立场\s*[：:]\s*(维持|不变|保持|改变)\s*(.*)$/.exec(line.trim());
      if (!m) return { stance: 'unparsed', note: '' };
      const tail = String(m[2] ?? '').replace(/^[→\-\s]+/, '').replace(/^[（(]/, '').replace(/[）)]\s*$/, '').trim();
      return { stance: m[1] === '改变' ? '改变' : '维持', note: tail };
    };
    const rows = cross.map((x) => ({ seat: x.seat, ...stanceOf(x.text) }));
    out.push('', '## 八、质证要点（第 2 轮，原文）', '');
    out.push('> 质证轮里，各席看到的是别人第 1 轮立场的**匿名版**（标签与席名无关），仍是只写不读。下面是原文，未合并、未总结。');
    out.push('', '**质证立场汇总（尽力解析；认不出的标 unparsed，不改原文）**', '',
      '| 席 | 立场 | 说明 |', '|---|---|---|',
      ...rows.map((r) => `| ${r.seat} | ${r.stance} | ${r.note ? r.note.replace(/\|/g, '\\|') : '—'} |`));
    for (const x of cross) {
      out.push('', `### 席「${x.seat}」`, '', String(x.text ?? '').replace(/\r\n/g, '\n'));
    }
    out.push('');
  }
  return out.join('\n');
}
