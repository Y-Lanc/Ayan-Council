// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import { emblem, landscape } from './desk-art.mjs';

const clean = value => String(value ?? '').replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ');
const esc = value => clean(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const time = value => value && Number.isFinite(Date.parse(value)) ?
  new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(new Date(value)) : '未记录';
const money = x => x == null ? '未核定' : '¥' + x;
const states = { todo: '待办', doing: '处理中', review: '复核中', done: '已完成', dropped: '已撤销',
  accepted: '簿载已签收', pending: '簿载待签收', stale: '原提案已过时', none: '默认簿无记录' };
const labels = { preview: '等待核卡', dispatch: '等待派发', collect: '等待收件', verify: '等待验收',
  review: '等待成果复核', final: '等待最终验收', archive: '待续交付', receipt: '交付已核对',
  local: '仅供本地查看', revise: '已退回', settle: '发出情况待核对', retry: '处理失败', locked: '已锁定',
  wait: '正在写入', recover: '写入中断', inspect: '需要核查' };
const attention = x => !x.ok || ['settle', 'retry', 'locked', 'revise', 'recover', 'inspect'].includes(x.next.code);
const heading = x => labels[x.next.code] ?? labels.inspect;
const item = (name, rows) => ({ name, rows: rows.filter(Boolean) });

function sections(x) {
  if (!x.journal) return [];
  const s = x.source, a = x.dispatch, c = x.candidate, d = x.delivery, last = x.final;
  const by = a => a ? a.by + ' · ' + time(a.at) : null;
  const budget = x.mode === 'demo' ? '无实际派发费用，不占用项目预算' :
    '本卡上限 ' + money(x.budget.cny) + ' · ' + x.budget.tokens + ' token';
  return [
    item('需求和会商', [
      ['场次', x.council],
      ['任务', x.question],
      x.acceptance && ['验收条件', x.acceptance],
      s && ['来源', s.projectTitle + ' · ' + s.project],
      s && ['原始议题', s.packet],
      s && ['已选方案', s.decision + ' / ' + s.winner + ' · ' + s.title],
      s?.replacedBy && ['注意', '原决定已被 ' + s.replacedBy + ' 取代'],
      s && ['项目任务', s.task + ' · ' + (states[s.taskState] ?? s.taskState) + ' · ' + s.owner],
      !s && ['项目', x.ok ? '独立卡，不能正式入档' : '未确认，请先核对来源'],
    ]),
    item('材料和费用', [
      ['制卡', x.createdBy + ' · ' + time(x.createdAt)],
      ['方式', x.modeName + ' · ' + x.seat + ' / ' + x.model],
      ['预算', budget],
      ['材料', x.materials.length + ' 份 · 只读副本保存在 work/' + x.id + '/readonly-materials/'],
      ...x.materials.map((m, i) => ['材料 ' + (i + 1), m.path + (m.bytes != null ? ' · ' + m.bytes + ' 字节' : '')]),
      ['批卡', by(x.approval) ?? '待确认 · 建议由' + x.approvers.first + '核卡'],
    ]),
    item('派发和收件', [
      ['次数', '共 ' + x.attempts + ' 次尝试 · ' + x.failures + ' 次失败'],
      ['本次尝试', a ? a.id : '尚未派发'],
      a && ['派活人', a.by],
      a?.unsettled && ['待核对', '可能已计费，先查服务记录，禁止重发'],
      a && x.mode === 'live' && ['服务用量', a.input != null ? '输入 ' + a.input + ' · 输出 ' + a.output + ' · 估算 ' + money(a.cost) :
        a.outcome === 'not-sent' ? '已核对未发出' : '尚未核定'],
      ['收件', x.collected ? '已记录收件清单' : '尚无收件记录'],
      ['验收', x.verifiedAt ? time(x.verifiedAt) + (x.checks ? ' · ' + x.checks + ' 条命令通过' : ' · 已核对结构和材料，无附加命令') :
        '尚无通过记录 · ' + x.checks + ' 条验收命令'],
    ]),
    item('候选和决定', [
      ['候选', c ? 'work/' + x.id + '/' + c.path : x.ok ? '尚未生成' : '未核实'],
      c && ['包内交件', c.files + ' 个文件 · ZIP 共 ' + c.bytes + ' 字节 · 未决项 ' + c.unknowns + ' 条'],
      ['成果复核', by(x.review) ?? '待复核 · 由' + x.approvers.second + '处理'],
      ['最终验收', last ? (last.decision === 'accept' ? '已放行' : '已退回') + ' · ' + by(last) :
        x.mode === 'demo' || (!s && x.ok) ? '仅供练习或本地查看' : '尚无 验收人 的决定'],
      last?.target && ['确认目标', last.target + ' · ' + last.version],
    ]),
    item('交付和签收', [
      ['交付', d ? d.id + ' · ' + d.version + ' · ' + d.bytes + ' 字节' :
        s?.registrationPending ? '项目事件已写入，仍缺登记文件' : '尚未核实交付回执'],
      d && ['移交位置', d.handoff], d && ['项目登记', d.registration],
      s && !s.milestones.length && ['里程碑', '未关联里程碑'],
      ...(s?.milestones ?? []).map(m => ['里程碑 ' + m.id, m.name + ' · ' +
        (states[m.registryState] ?? '待核对') + (m.entry ? ' · ' + m.entry : '')]),
      s && ['关联证书', s.certificates.length ? s.certificates.map(c => c.file + (c.revoked ? '（已撤销）' : '')).join('、') : '未查到本交付的证书'],
      ['核对范围', '里程碑仅列默认签收簿的记录。交付不自动签收、出证、安装或发布。'],
    ]),
  ];
}

function proofs(x) {
  if (!x.journal) return [];
  return [
    ['任务日志 · ' + x.journal.length + ' 项', x.journal.head], ['原场次结论', x.source?.basis],
    ['当前项目日志', x.source?.projectLog], ...x.materials.map(m => [m.path, m.sha256]),
    ['本次请求', x.dispatch?.request], ['收件清单', x.collected], ['候选 ZIP', x.candidate?.sha256],
    ['包内清单', x.candidate?.manifest], ['移交 ZIP', x.delivery?.file], ['交付事件', x.delivery?.event],
    ['交付回执', x.delivery?.sha256],
  ].filter(([, v]) => v);
}

export function traceText(x, command) {
  const out = ['任务 ' + x.id + ' · ' + heading(x) + ' · ' + time(x.at), ...x.issues,
    '下一步由' + x.next.who + '处理。' + x.next.text];
  if (command) out.push(command);
  for (const group of [...sections(x), item('核对摘要 · SHA-256', proofs(x))]) {
    if (!group.rows.length) continue;
    out.push('', group.name, ...group.rows.map(([a, b]) => '  ' + a + '  ' + b));
  }
  return out.map(clean).join('\n');
}

const css = [
  ':root{color-scheme:light;--ink:#183b34;--muted:#52665f;--accent:#116555;--soft:#e6f2ec;--line:#d7e1da;--paper:#fbfcf8}',
  '*{box-sizing:border-box}body{margin:0;background:#f0f3ee;color:var(--ink);font:15px/1.72 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}',
  'body.warn{--accent:#894416;--soft:#fcf0df}main{max-width:1032px;margin:auto;padding:30px 38px 40px}a{color:inherit}p,h1,h2,dl,dd{margin:0}',
  '.brand,.row,header,nav,footer,.pill{display:flex;align-items:center;gap:12px}.row,header,footer{justify-content:space-between;flex-wrap:wrap}',
  'header{padding-bottom:18px;border-bottom:1px solid #bfcfc5}.brand{font-size:17px;font-weight:700;letter-spacing:.04em}.emblem{background:#103e36;border-radius:10px;padding:4px;width:34px;height:34px;flex:none}',
  'header .brand>span{line-height:1.5}.backline{display:flex;gap:14px;align-items:center;justify-content:space-between}.brand span{font-size:13px;font-weight:500;color:var(--muted);border-left:1px solid var(--line);padding-left:14px}',
  'time,small,footer{font-size:13px;color:var(--muted)}.hero{padding:31px 0 25px}.pill{font-size:14px;font-weight:680;gap:8px;color:var(--accent)}.pill:before{content:"";width:9px;height:9px;border-radius:50%;background:currentColor}',
  'h1{font-size:clamp(25px,3.5vw,37px);line-height:1.38;letter-spacing:-.025em;margin:10px 0}.id,code,pre,.evidence dd{font-family:Consolas,ui-monospace,monospace;font-variant-numeric:tabular-nums}',
  '.metrics{display:flex;flex-wrap:wrap;column-gap:28px;row-gap:6px;margin-top:17px}.metrics span{font-size:13px;color:var(--muted)}.metrics b{font-size:15px;font-weight:650;color:var(--ink);padding-left:9px}.metrics span:last-child{white-space:normal}',
  '.review-link{display:inline-flex;align-items:center;min-height:40px;margin:12px 0 0;gap:10px;padding:6px 14px;border-radius:10px;background:#f3f4e5;text-decoration:none;color:#103d34;font-weight:640;font-size:14px}.review-link:hover{background:white}.next .reading-note{font-size:13px;margin-top:9px;color:#d0e7dc}@media print{.review-link,.reading-note{display:none}}',
  '.back{display:inline-block;font-size:14px;margin-bottom:18px;text-decoration:none;font-weight:580;color:#126453}.back:hover{text-decoration:underline}@media print{.back{display:none}}',
  '.id{font-size:14px;color:var(--muted)}.sub{color:var(--muted)}.next{padding:20px 24px;background:#123f37;color:#fff;border-radius:16px;display:grid;grid-template-columns:136px minmax(0,1fr);gap:20px;align-items:start}.warn .next{background:#663718}',
  '.next span{font-size:13px;opacity:.8}.next strong{display:block;font-size:19px;margin-top:1px}.next p{font-size:16px}.next p+p{margin-top:6px}.next code{display:block;margin-top:7px;color:#e2f2ea;font-size:14px;white-space:pre-wrap}.next div{min-width:0}.warn .next code{color:#ffe7ce}',
  'nav{flex-wrap:wrap;gap:8px;margin:18px 0 22px}nav a{font-size:13px;text-decoration:none;padding:6px 11px;border:1px solid var(--line);border-radius:7px;background:var(--paper)}nav a:hover{background:var(--soft);color:var(--accent)}:focus-visible{outline:3px solid #bd743b;outline-offset:3px}',
  '.sections{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}section,details{min-width:0;border-radius:15px;border:1px solid var(--line);background:var(--paper);padding:20px 22px;scroll-margin-top:18px}section:last-child{grid-column:1/-1}section:target{border-color:var(--accent)}',
  'h2,summary{font-size:17px;font-weight:700}h2{display:flex;align-items:center;gap:12px;line-height:1.5;margin-bottom:12px}h2 span{display:inline-block;font:600 13px/27px ui-monospace,monospace;text-align:center;min-width:29px;background:var(--soft);color:var(--accent);border-radius:7px}',
  'dl div{display:grid;grid-template-columns:6.2em minmax(0,1fr);gap:12px;border-top:1px solid #e3e9e3;padding:9px 0;align-items:baseline}dl div:last-child{padding-bottom:0}dt{color:var(--muted);font-size:13px}dd{font-size:14px;min-width:0}',
  'details{margin-top:15px}summary{cursor:pointer}summary small{margin-left:8px;font-weight:400}.evidence dl{margin-top:12px}.evidence dl div{grid-template-columns:minmax(0,1fr) minmax(0,3fr)}.evidence dd{font-size:13px;word-break:break-all}',
  'footer{padding:21px 0 0}footer a{color:var(--accent)}.notes{margin-top:15px;color:var(--muted);font-size:13px}',
  '@media screen and (max-width:750px){main{padding:21px 18px 30px}.hero{padding:22px 0}.sections{grid-template-columns:minmax(0,1fr);gap:12px}.next{grid-template-columns:1fr;gap:8px;padding:17px 18px}.next strong{display:inline;margin-left:10px;font-size:17px}.next p{font-size:15px}nav{gap:6px;margin:14px 0}nav a{padding:6px 9px}.evidence dl div{display:block}section,details{padding:17px 18px}header{gap:5px}.evidence dd{margin-top:4px}dl div{grid-template-columns:5.4em minmax(0,1fr);gap:9px}footer{gap:8px}}',
  '@media screen and (max-width:375px){main{padding:14px 12px 24px}.brand{gap:9px}.brand span{padding-left:9px}time{font-size:12px}section,details{padding:15px}.next{padding:15px}nav a{padding:6px 8px;font-size:12px}}',
  '.hero{position:relative;isolation:isolate}.hero .landscape{position:absolute;pointer-events:none;z-index:-2;bottom:0;right:0;width:100%;height:auto;max-height:100%;mask-image:linear-gradient(to left,#000,transparent 47%)}',
  '.hero .id{font-weight:600;background:#f4f7f1d9;padding:3px 9px;border:1px solid var(--line);border-radius:7px;line-height:1.45}.hero .sub{font-size:14px}.metrics{max-width:76%}.metrics b{color:#123d32}.metrics .uncertain b{color:#8f490f}',
  '@media screen{body{background:#f5f7f5}.sections section,.evidence{background:white;border-color:#dee7e1}.next{position:relative}.hero{margin:19px 0 13px;background:#f6f4ea;border:1px solid #e1e5d9;padding:24px 26px 25px;overflow:hidden;border-radius:19px}.hero:before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(90deg,#f6f4ea 39%,#f6f4eade 60%,#f6f4ea00 97%),linear-gradient(180deg,#f6f4ea 0%,#f6f4ea00 25%)}.hero h1{font-size:clamp(26px,2.56vw,35px);max-width:81%}.hero .sub{max-width:66%}.back{padding:4px 0}header{padding-bottom:14px;border-color:var(--line)}}',
  '@media screen and (max-width:840px){.hero .landscape{width:83%;mask-image:linear-gradient(to left,#000,transparent 42%)}.hero .metrics{max-width:100%;gap:7px 16px}.metrics b{padding-left:6px}.hero:before{background:linear-gradient(90deg,#f6f4ea 44%,#f6f4ead9 71%,#f6f4ea44 100%),linear-gradient(180deg,#f6f4ea 12%,#f6f4ea00 44%)}}',
  '@media screen and (max-width:750px){.hero{padding:17px 18px 18px;margin:14px 0 10px;border-radius:16px}.hero h1{font-size:23px;max-width:100%}.hero .sub{max-width:100%;font-size:13px}.hero .landscape{display:none}.hero .metrics{margin-top:12px;gap:5px 12px}.hero .metrics b,.hero .id,.pill{font-size:13px}.metrics span{font-size:12px}.back{font-size:13px;margin-bottom:11px}.emblem{width:30px;height:30px}.brand{font-size:16px}header{flex-wrap:wrap}}',
  '@media print{.landscape{display:none}.emblem{width:22px;height:22px;padding:1px}.emblem path{fill:#15453b}.hero .id{border:0;padding:0}.hero .metrics{max-width:none}}',
  '@media print{@page{size:A4;margin:14mm 15mm}body{background:white;font-size:10pt;line-height:1.42}main{padding:0;max-width:none}nav,footer a{display:none}header{padding-bottom:6pt}.hero{padding:10pt 0}.metrics{margin-top:6pt}.next,.warn .next{background:white;border:1px solid #888;color:#111;margin-bottom:9pt;padding:7pt 10pt;gap:10pt;grid-template-columns:84pt 1fr;break-inside:avoid;border-radius:4pt}.next p{font-size:10pt}.next strong{font-size:12pt}.next code,.warn .next code{margin-top:3pt;color:#111;font-size:9pt}.sections{display:block}section,details{border-radius:4pt;padding:6pt 10pt;margin:0 0 7pt;break-inside:avoid}h1{font-size:19pt;margin:4pt 0}h2,summary{font-size:12pt;line-height:1.4}h2{margin-bottom:3pt}h2 span{line-height:18pt}.evidence dl{margin-top:5pt}dl div{padding:2.5pt 0;break-inside:avoid;grid-template-columns:77pt minmax(0,1fr)}dd,dt{font-size:9.5pt}.evidence dd{font-size:8.6pt}.notes,footer{font-size:9pt;margin-top:6pt;padding-top:0;break-inside:avoid}details:not([open])>dl{display:block}details::details-content{content-visibility:visible!important;display:block!important}}',
].join('\n');

const rows = data => '<dl>' + data.map(([a, b]) =>
  '<div><dt>' + esc(a) + '</dt><dd>' + esc(b) + '</dd></div>').join('') + '</dl>';

export function traceHtml(x, { inBoard = false, showCandidates = false } = {}) {
  const groups = sections(x), evidence = proofs(x);
  const next = x.next;
  const reviewable = inBoard && x.ok && x.candidate && x.journal?.head && ['review', 'final', 'local'].includes(next.code);
  const command = next.command ? 'council task ' + next.command + ' --id ' + (next.id ?? x.id) + ' --root .' : null;
  const nav = groups.map((g, i) => '<a href="#stage-' + i + '">' + esc(g.name) + '</a>').join('');
  const detail = groups.map((g, i) => '<section id="stage-' + i + '"><h2><span>0' + (i + 1) +
    '</span>' + esc(g.name) + '</h2>' + rows(g.rows) + '</section>').join('');
  const intro = [x.modeName, x.source?.projectTitle, x.source?.task].filter(Boolean).map(esc).join(' · ');
  const metrics = x.ok && x.candidate ? [
    x.final?.target && ['交付号', x.final.target + ' · ' + x.final.version],
    ['包内文件', x.candidate.files + ' 份'], ['未决项', x.candidate.unknowns + ' 条'],
    ['ZIP 大小', new Intl.NumberFormat('zh-CN').format(x.candidate.bytes) + ' 字节'],
  ].filter(Boolean) : [];
  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';base-uri \'none\';form-action \'none\'">',
    '<title>' + esc(x.id) + ' · ' + esc(heading(x)) + ' · 会商台</title><style>' + css + '</style></head>',
    '<body' + (attention(x) ? ' class="warn"' : '') + '><main id="top">',
    inBoard ? '<a class="back" href="/tasks">← 返回任务追踪</a>' : '',
    '<header><div class="brand">' + emblem + '会商台<span>任务追踪</span></div>',
    '<time datetime="' + esc(x.at) + '">' + (inBoard ? '本次核对' : '本机快照') + ' · ' + esc(time(x.at)) + '</time></header>',
    '<div class="hero">' + landscape + '<div class="row"><div class="pill">' + esc(heading(x)) + '</div><div class="id">' + esc(x.id) + '</div></div>',
    '<h1>' + esc(x.question ?? '请先核对任务记录') + '</h1><p class="sub">' + intro + '</p>',
    metrics.length ? '<div class="metrics">' + metrics.map(([label, value]) => '<span' + (label === '未决项' && x.candidate.unknowns ? ' class="uncertain"' : '') + '>' + esc(label) + '<b>' + esc(value) + '</b></span>').join('') + '</div>' : '',
    '</div>',
    '<aside class="next" aria-label="下一步"><div><span>下一步</span><strong>' + esc(next.who) + '</strong></div><div>',
    ...x.issues.map(s => '<p>' + esc(s) + '</p>'), '<p>' + esc(next.text) + '</p>',
    command ? '<code>' + esc(command) + '</code>' : '',
    reviewable && showCandidates ? '<a class="review-link" href="/tasks/' + encodeURIComponent(x.id) +
      '/review/' + encodeURIComponent(x.journal.head) + '">查看交件与未决项　→</a>' : '',
    reviewable && !showCandidates ? '<p class="reading-note">当前只显示摘要。正文可在本机终端按上方命令查看，或启动看板时另加 --show-candidates。</p>' : '',
    '</div></aside>',
    nav ? '<nav aria-label="查阅记录">' + nav + '<a href="#evidence">核对摘要</a></nav>' : '',
    '<div class="sections">' + detail + '</div>',
    evidence.length ? '<details class="evidence" id="evidence" open><summary>核对摘要<small>SHA-256</small></summary>' + rows(evidence) + '</details>' : '',
    '<p class="notes">这份快照不会自动更新。命令示例从运行根目录执行，未安装命令时请用 node 加本机的 council.mjs 路径替换开头的 council。实际操作前重新核实当前状态。</p>',
    '<footer><span>仅供本机核对，含任务信息。请勿将快照当作批准凭证。</span><a href="#top">回到顶部 ↑</a></footer></main></body></html>',
  ].join('\n');
}
