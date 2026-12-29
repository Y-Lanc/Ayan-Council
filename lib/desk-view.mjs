// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import { icon, landscape } from './desk-art.mjs';
import { deskPage, escapeText as esc } from './desk-shell.mjs';

const css = `
.hero-scene{position:relative;isolation:isolate;overflow:hidden;background:#f5f4ea;border:1px solid #e1e5d9;border-radius:22px;min-height:248px;padding:33px 36px;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;box-shadow:0 4px 14px #1a3a2803}.hero-scene .landscape{position:absolute;inset:0 0 0 auto;z-index:-2;width:min(100%,865px);height:100%;pointer-events:none}.hero-scene:after{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(90deg,#f5f4ea 0%,#f5f4eae8 24%,#f5f4ea00 63%)}
.hero-copy{max-width:53%}.mini-tag{font-size:13px;font-weight:600;color:#386657;letter-spacing:.06em;gap:8px}.mini-tag .glyph{color:#39715d}.hero-scene h1{font-size:clamp(27px,2.6vw,40px);font-weight:660;line-height:1.38;letter-spacing:-.03em;margin:9px 0 7px;color:#143d35}.hero-scene h1 em{font-style:normal;color:#a55723;padding-right:3px;font-weight:650}.hero-copy>p{font-size:14px;color:#48665c;margin:0;line-height:1.8}.action-row{align-items:stretch;gap:11px;flex-wrap:wrap;margin-top:23px}.hero-scene .action-link{min-height:42px;font-size:14px;padding:8px 17px;background:#105e50;border-color:#105e50}.hero-scene a.action-link:hover{background:#0c4c41}.hero-scene .action-link.ghost{background:#fffdf6db;border-color:#c4d0c1;color:#244f44}.hero-scene .action-link.ghost:hover{background:white}
.queue{margin-top:29px}.section-head{gap:15px;justify-content:space-between;flex-wrap:wrap;margin-bottom:14px}.section-head h2,.board-title h1,.formhead h2{margin:0;font-size:20px;line-height:1.45;letter-spacing:-.02em;color:#173833;font-weight:670}.section-head .icon-link{font-size:13px}.section-head h2 small,.board-title h1 small{font-size:14px;vertical-align:middle;color:var(--muted);font-weight:500;margin-left:10px}.board-title h1{font-size:29px;margin:0 0 6px}.board-title p{margin:0;color:var(--muted)}.board-title{margin:4px 0 24px}
.queue-box{border-radius:17px;background:white;border:1px solid var(--line);overflow:hidden}.task-row{display:grid;grid-template-columns:42px minmax(0,1fr) minmax(99px,16%) minmax(134px,19%) 23px;gap:16px;align-items:center;padding:17px 22px;color:var(--fg);border-top:1px solid #e9eeea}.task-row:first-child{border-top:0}.task-row:hover{background:#f8fbf9;color:var(--fg)}.task-row:focus-visible{outline-offset:-4px}.task-pic{width:42px;height:42px;display:grid;place-items:center;border-radius:13px;background:#eaf3ef;color:#176957}.task-pic.attention{background:#fff0db;color:#9e5b15}.task-pic.final{background:#deefe5;color:#1a7354}.task-pic.record{background:#edf0f5;color:#536e83}.task-copy{min-width:0}.task-copy strong{font-weight:620;font-size:15px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.task-copy small{display:flex;gap:9px;flex-wrap:wrap;font-size:12px;line-height:1.6;color:var(--muted);margin-top:3px}.task-copy small span+span:before{content:"·";padding-right:9px;color:#99ada1}.task-status,.chip{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;font-weight:540;white-space:nowrap;line-height:1.5}.task-status{padding:5px 10px;border-radius:8px;justify-self:start;color:#156443;background:#e6f4ea}.task-status.attention{color:#925311;background:#fff1dc}.task-status.record{background:#edf0f4;color:#506779}.task-status.working{color:#226556;background:#eef5f1}.task-next{font-size:13px;color:var(--muted)}.task-row>.glyph{color:#77918a}.board-empty{padding:28px 23px;background:white;border:1px solid var(--line);border-radius:15px;display:flex;gap:15px;align-items:flex-start}.board-empty>div{min-width:0}.board-empty p{margin:5px 0;color:var(--muted)}.board-empty code{word-break:break-word}
.councils{margin-top:30px}.finder{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.finder label{position:relative;color:#678079}.finder label>.glyph{position:absolute;left:12px;pointer-events:none}.finder input[type=search]{background:white;min-height:39px;padding-left:38px;border-radius:11px;border-color:#d7e2db;font-size:13px;width:276px;max-width:100%}.finder input[type=search]:focus{border-color:#3a836b;outline:3px solid #d7eadf}.finder input::placeholder{color:#657b72}.bucket{margin-top:22px;justify-content:space-between;gap:14px;flex-wrap:wrap}.bucket .finder{margin:0 0 14px}.desk .stats{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 15px}.desk .stats button{display:inline-flex;gap:9px;align-items:center;white-space:nowrap;font-size:13px;font-weight:500;line-height:1.6;min-height:36px;padding:5px 13px;background:transparent;color:var(--muted);border:1px solid transparent;border-radius:10px;box-shadow:none}.desk .stats button b{font-size:12px;font-weight:650;line-height:19px;color:#596e63;background:#e5ebe6;border-radius:6px;min-width:19px;padding:0 4px}.desk .stats button:hover:not(:disabled){color:#155749;background:#e6f1e9;border-color:transparent;box-shadow:none}.desk .stats button[aria-pressed=true]{color:#125849;background:#daeae0;font-weight:620}.desk .stats button[aria-pressed=true] b{color:#125a46;background:#fffc}
.case-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(330px,100%),1fr));gap:16px}.case-file{position:relative;min-width:0;border:1px solid var(--line);background:#fff;display:flex;flex-direction:column;border-radius:17px;padding:20px 21px 17px;transition:box-shadow .2s ease}.case-file:hover{box-shadow:0 6px 17px #17382e0b}.case-id{display:flex;gap:10px;align-items:center;justify-content:space-between;font-size:12px;color:#5a7069;line-height:1.6}.case-id .badge{flex:none}.case-file h3{font-size:17px;font-weight:630;margin:12px 0 8px;line-height:1.6;letter-spacing:-.006em}.case-file h3 a{color:#173732}.case-file h3 a:hover{color:var(--brand)}.case-meta{display:flex;align-items:center;gap:7px 11px;flex-wrap:wrap;font-size:12px;color:var(--muted)}.case-meta span{display:inline-flex;gap:5px;align-items:center}.case-foot{flex-wrap:wrap;justify-content:space-between;gap:6px;border-top:1px solid #e8edea;padding-top:13px;margin-top:auto;font-size:13px}.case-foot>a:not(.icon-link){color:#63786f}.case-foot>a:hover{color:#145747}.next-check{gap:7px;margin:13px 0 16px;font-size:13px;color:#4d695e}.next-check b{font-weight:500;color:#1a6050}.next-check time{font-size:12px}.case-file .pbar{margin-top:12px}.case-file .pbar span{height:4px}.case-file .pbar span.cur{background:#d7a468}
.folder-note{margin:20px 0 0;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px}.folder-note .badge{font-size:12px}.path-menu{min-width:0;max-width:100%;font-size:12px;color:var(--muted)}.path-menu summary{gap:6px}.path-menu[open] summary{margin-bottom:6px}.path-menu p{margin:4px 0}.finder .clear{min-height:38px}.new-form{margin:20px 0;border-radius:16px;padding:22px 24px;background:#fff;scroll-margin-top:12px}.new-form .formhead{justify-content:space-between}.new-form .row{margin-top:15px;padding:16px 0;align-items:flex-end;border-block:1px solid #e6eee9}.new-form label{font-size:13px;min-width:0;color:#526b62}.new-form label.field{flex:1 1 210px}.new-form label.packet{flex:2 1 295px}.new-form input,.new-form select{display:block;font-size:14px;width:100%;margin-top:4px}.new-form small{font-size:12px;color:var(--muted);display:block;margin-top:12px}.new-form .formhead button{padding:6px;border:0;background:transparent;color:#547367;min-height:30px}.new-form .formhead button:hover:not(:disabled){background:#e8f0eb;color:#2d5047}.new-form p{color:var(--muted);margin:5px 0}.formhead .glyph{vertical-align:middle}.hide-label{width:1px;height:1px;overflow:hidden;position:absolute;clip-path:inset(50%)}.desk .none{grid-column:1/-1;text-align:center;padding:22px;margin:0;color:#567066;border:1px dashed #ccd9d2;background:white;border-radius:14px}.desk .none button{margin:9px auto 0}.guide-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:14px}.guide-grid .pane{margin:0}.guide-grid p{color:var(--muted);margin-top:9px}.guide-grid h2{font-size:17px}.guide-grid pre{white-space:pre-wrap}
@media(min-width:1480px){.hero-scene{min-height:270px;padding:39px 44px}.hero-scene .landscape{width:920px}.hero-copy{max-width:55%}}
@media(max-width:1190px){.hero-scene{padding:29px 28px;min-height:232px}.hero-copy{max-width:57%}.hero-scene:after{background:linear-gradient(90deg,#f5f4ea 0%,#f5f4eacf 35%,#f5f4ea00 71%)}.task-row{padding:16px;gap:13px}.task-next{font-size:12px}.action-row{gap:8px}.hero-scene .action-link{padding:8px 13px}}
@media(max-width:795px){.hero-scene{min-height:230px;padding:24px 22px}.hero-scene h1{font-size:27px}.hero-copy{max-width:65%}.hero-scene .landscape{width:100%;height:auto;bottom:0;top:auto}.hero-scene{background:linear-gradient(0deg,#eee8d7,#eadfc3)}.hero-scene:after{background:linear-gradient(90deg,#f5f4ea 0%,#f5f4eaea 36%,#f5f4ea00 76%)}.task-next{display:none}.task-row{grid-template-columns:38px minmax(0,1fr) auto 20px;gap:12px}.task-pic{width:38px;height:38px}.finder input[type=search]{width:218px}.case-list{gap:13px}}
@media(max-width:650px){.hero-scene{padding:21px 20px clamp(96px,26vw,122px);border-radius:18px;justify-content:flex-start;min-height:246px;background:#f4f1e5}.hero-copy{max-width:100%;width:100%}.hero-scene .landscape{width:106%;max-width:none;right:-4%;mask-image:linear-gradient(0deg,#000 78%,transparent)}.hero-scene:after{background:linear-gradient(180deg,#f5f3e9 1%,#f4f1e6 39%,#f4f1e600 68%),linear-gradient(90deg,#f5f3e9 0%,#f5f3e900 76%)}.hero-scene h1{font-size:26px;margin:5px 0}.hero-copy>p{font-size:13px;max-width:95%}.hero-scene .action-link{font-size:13px;min-height:40px;padding:7px 12px;gap:6px}.action-row{gap:8px;margin-top:15px}.mini-tag{font-size:12px}.queue,.councils{margin-top:23px}.section-head h2,.formhead h2{font-size:18px}.section-head{gap:10px;margin-bottom:11px}.section-head .icon-link{font-size:12px}.section-head .finder,.bucket .finder,.finder label,.finder input[type=search]{width:100%;max-width:100%}.finder input[type=search]{font-size:16px}.task-row{grid-template-columns:33px 1fr 16px;grid-template-rows:auto auto;gap:7px 10px;padding:15px;align-items:center}.task-copy strong{line-height:1.6;font-size:14px;white-space:normal}.task-pic{width:33px;height:33px;border-radius:10px;align-self:start;grid-row:1/3}.task-pic svg{width:18px;height:18px}.task-copy{grid-column:2/3;grid-row:1}.task-status{grid-column:2/3;grid-row:2;padding:3px 8px;font-size:12px}.task-row>.glyph{grid-row:1/3;grid-column:3}.task-copy small{gap:5px}.task-copy small span+span:before{padding-right:5px}.desk .stats{gap:5px;margin:3px 0 12px}.desk .stats button{padding:4px 9px;font-size:12px;gap:6px}.section-head h2 small{font-size:13px}.case-file{padding:16px}.case-file h3{font-size:16px}.folder-note{margin-top:14px}.new-form{padding:16px}.new-form .row label{width:100%;flex-basis:100%}.new-form .row button{width:100%}.new-form input,.new-form select{font-size:16px}.board-title h1{font-size:24px}.board-title{margin:0 0 20px}.bucket{gap:0}.bucket .finder{order:-1}.folder-note{align-items:center}.guide-grid .pane{padding:17px}}
@media(max-width:375px){.hero-scene{padding:17px 15px 98px}.hero-scene h1{font-size:23px}.hero-scene .action-link{padding:7px 10px}.action-row{gap:7px}.desk .stats button{padding:4px 7px}.task-row{gap:7px 9px;padding:13px}.task-copy small{font-size:11px}.shell .hero-scene .action-link .glyph{width:15px}}
@media print{.action-row,.desk .stats,.finder,.folder-note,.icon-link,.new-form{display:none}.hero-scene{min-height:auto;padding:15px}.hero-copy{max-width:100%}.hero-scene .landscape{display:none}.case-list{display:block}.case-file,.task-row{break-inside:avoid}}
`;
const label = (key, text) => `<span class="mini-tag">${icon(key, 17)}${esc(text)}</span>`;
const route = (href, text) => `<a class="icon-link" href="${href}">${esc(text)}${icon('right',15)}</a>`;
const pick = (kind, title, count, selected) => `<button type="button" data-pick="${kind}" aria-pressed="${selected}"><span>${esc(title)}</span><b>${count}</b></button>`;
const finder = placeholder => `<div class="finder"><label>${icon('search',17)}<span class="hide-label">${esc(placeholder)}</span><input id="q" type="search" placeholder="${esc(placeholder)}" autocomplete="off"></label></div>`;
const none = `<div class="none" id="no-result" hidden><span>没有符合条件的记录</span><br><button type="button" class="ghost" id="clear-results">清除筛选</button></div>`;
const client = `<script>
(()=>{
  const search = document.querySelector('#q'), buttons = [...document.querySelectorAll('[data-pick]')];
  const cards = [...document.querySelectorAll('[data-search]')], empty = document.querySelector('#no-result');
  const notice = document.querySelector('#result-count');
  function refresh() {
    const q = (search?.value || '').normalize('NFKC').trim().toLowerCase();
    const kind = buttons.find(b => b.getAttribute('aria-pressed') === 'true')?.dataset.pick || 'all';
    let n = 0;
    for(const el of cards) {
      const pass = (kind === 'all' || el.dataset.kind === kind) && (!q || el.dataset.search.normalize('NFKC').toLowerCase().includes(q));
      el.hidden = !pass; if (pass) n++;
    }
    if(empty)empty.hidden = n > 0 || !cards.length;
    if(notice)notice.textContent = '当前显示 ' + n + ' 条';
  }
  function pick(btn) {
    for (const el of buttons) el.setAttribute('aria-pressed',String(el === btn));
    refresh();
  }
  buttons.forEach(el=>el.addEventListener('click',()=>pick(el)));
  search?.addEventListener('input',refresh);
  document.querySelector('#clear-results')?.addEventListener('click',()=>{
    if(search)search.value='';pick(buttons[0]);search?.focus();
  });
  const opener = document.querySelector('#start-meeting'), panel = document.querySelector('#new-meeting');
  if (panel && opener) {
    const open = state => {
      panel.hidden = !state;opener.setAttribute('aria-expanded',String(state));
      if(state) panel.querySelector('input[name=packet]')?.focus();
      else opener.focus();
    };
    opener.addEventListener('click',()=>open(panel.hidden));
    panel.querySelector('.close-panel').addEventListener('click',()=>open(false));
    panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();open(false)}});
  }
  refresh();
})();
</script>`;

function tasks(rows, filter = false) {
  return `<div class="queue-box">${rows.map(x => {
    const type = { final: 'sign', attention: 'info', working: 'task', record: 'archive' }[x.group];
    const tags = [x.id, x.project, x.task, x.delivered, x.version, x.mode === 'demo' ? '离线演练' : null].filter(Boolean);
    return `<a href="/tasks/${encodeURIComponent(x.id)}" class="task-row"${filter ? ' data-search="' + esc([x.question, ...tags, x.title, x.next].join(' ')) + '" data-kind="' + x.group + '"' : ''}>
      <span class="task-pic ${x.group}">${icon(type,21)}</span>
      <span class="task-copy"><strong>${esc(x.question)}</strong><small>${tags.map(tag => '<span>' + esc(tag) + '</span>').join('')}</small></span>
      <span class="task-status ${x.group}">${esc(x.title)}</span><span class="task-next">${esc(x.next)}</span>${icon('right',17)}
    </a>`;
  }).join('')}</div>`;
}

const countFinal = records => Array.isArray(records) ? records.filter(x => x.group === 'final').length : 0;
export function tasksPage(records, { base, filter = 'all', sample } = {}) {
  const count = countFinal(records);
  const groups = [['all','全部'],['final','待最终验收'],['attention','需要处理'],['working','处理中'],['record','已有结果']];
  const selected = groups.some(([k]) => k === filter) ? filter : 'all';
  const top = `<div class="board-title"><h1>任务追踪</h1><p>按任务日志列出进度。打开一张卡，再核对来源、原件和交付记录。这里不能代签或派发。</p></div>`;
  const empty = records === null ? `<strong>尚未指定任务目录</strong><p>启动时用 --task-root 指定包含 work 文件夹的运行根。只有明确指定的任务会显示在看板上。</p>
    <code>council serve --root . --task-root .</code>` :
    records === false ? '<strong>任务目录暂时不可读</strong><p>请核对启动时声明的任务根目录，保留原文件和记录。</p>' :
    '<strong>还没有任务卡</strong><p>项目通过一项决定后，可在终端按项目任务制卡。建卡后刷新此页。</p>';
  const view = records?.length ? `<div class="bucket"><div class="stats" role="group" aria-label="任务状态">
    ${groups.map(([k,t]) => pick(k,t,k === 'all' ? records.length : records.filter(r => r.group === k).length,k === selected)).join('')}</div>
    ${finder('搜索任务、卡号或项目')}</div>
    <span class="hide-label" aria-live="polite" id="result-count"></span>${tasks(records,true)}${none}` :
    `<div class="board-empty">${icon('task',26)}<div>${empty}<p>${route('/guide','查看使用指南')}</p></div></div>`;
  return deskPage('任务追踪',`<div class="desk">${top}${view}</div>${client}`, { section: 'task', count, base, extra: css, sample });
}

function banner(records, meetings) {
  const n = countFinal(records);
  const late = Array.isArray(records) ? records.filter(x => x.group === 'attention').length : 0;
  const title = n ? `有 <em>${n}</em> 份成果待你验收` : late ? `有 <em>${late}</em> 张任务卡需要核对` :
    records === false ? '请核对任务目录' : meetings ? '查看会商进展' : '开始第一场会商';
  const subtitle = n ? '核对交件、依据和未决项，再决定放行或退回。' :
    late ? '查看中断或退回记录，确认下一步再继续。' :
    records === false ? '任务暂不可读。原有会商仍可查看。' : meetings ? '核对已有决定，或为下一个议题发起会商。' : '准备一份议题包，或先用示例了解完整流程。';
  const url = n === 1 ? '/tasks/' + encodeURIComponent(records.find(x => x.group === 'final').id) :
    n ? '/tasks?filter=final' : late ? '/tasks?filter=attention' : '/tasks';
  const focus = !!(n || late || records === false);
  return `<div class="hero-scene">
    ${landscape}<div class="hero-copy">${label(focus ? 'task' : 'meeting', focus ? '今日待办' : '会商台')}
    <h1>${title}</h1><p>${subtitle}</p><div class="action-row">
      ${focus ? '<a class="action-link" href="' + url + '">' + (n ? '核对成果' : '查看任务') + icon('arrow',16) + '</a>' : ''}
      <button type="button" id="start-meeting" class="action-link${focus ? ' ghost' : ''}" aria-expanded="false" aria-controls="new-meeting">${icon('add',17)}发起议会</button>
      ${focus ? '' : meetings ? '<a class="action-link ghost" href="#meetings">' + icon('meeting',17) + '会商记录</a>' : '<a class="action-link ghost" href="/guide">' + icon('book',17) + '使用指南</a>'}
    </div></div></div>`;
}

function meetingForm(roots, signer) {
  return `<section class="new-form" id="new-meeting" hidden>
    <div class="formhead"><h2>发起议会</h2><button class="close-panel" type="button" aria-label="收起发起表单">${icon('close')}</button></div>
    <p>选择议题包并核对署名。提交后会先列出确认内容，你确认后才会创建新场次。</p>
    <form method="post" action="/new/action" class="row">
      ${roots.length > 1 ? '<label>扫描根<select name="root" title="议题包所在的扫描根">' + roots.map(r => '<option value="' + esc(r) + '">' + esc(r) + '</option>').join('') + '</select></label>' : '<input type="hidden" name="root" value="' + esc(roots[0] ?? '') + '">'}
      <label class="field packet">议题包路径<input name="packet" placeholder="例如 新议题/packet.md" required></label>
      <label class="field">本机映射（可选）<input name="roster" placeholder="使用默认映射"></label>
      ${signer}<button type="submit">冻结并进入向导</button>
    </form>
    <small>相对路径从所选扫描根开始。冻结会记录文件摘要、解析席位并新建会场。身份是自报字符串，防误操作、不防冒充。</small>
  </section>`;
}

function meetingKind(s) {
  if (s.attention) return 'attention';
  return s.sealed || s.dismissed ? 'closed' : s.status === 'ok' ? 'passed' : s.status ? 'draft' : 'open';
}

function meetingCard(s) {
  const url = '/' + encodeURIComponent(s.folder) + '?root=' + encodeURIComponent(s.dir);
  const kind = meetingKind(s);
  const label = { attention: '需核对', passed: '结论有效', closed: s.dismissed ? '已散席' : '已封存', draft: '建议稿', open: '未计票' }[kind];
  const tone = { attention: 'warn', passed: 'ok', closed: 'mut', draft: 'warn', open: 'cur' }[kind];
  const progress = s.doneSteps ? Array.from({ length: 7 }, (_, i) => '<span class="' +
    (i < s.doneSteps ? 'on' : i === s.doneSteps ? 'cur' : '') + '"></span>').join('') : '';
  return `<article class="case-file" data-kind="${kind}" data-search="${esc([s.id,s.question,s.privacy,label].join(' '))}">
    <div class="case-id"><span>${esc(s.id)}</span><span class="badge b-${tone}">${label}</span></div>
    <h3><a href="/w${url}">${esc(s.question)}</a></h3>
    <div class="case-meta"><span>${icon('shield',14)}${esc(s.privacy)}</span><span>${esc(s.rounds)} 轮</span>
    ${s.doneSteps ? '<span>向导 ' + esc(s.doneSteps) + '/7</span>' : ''}
    ${s.blocking ? '<span class="badge b-bad">未关高/中 ' + esc(s.blocking) + '</span>' : ''}
    ${s.updated ? '<span>更新 ' + esc(s.updated) + '</span>' : ''}</div>
    ${progress ? '<div class="pbar" aria-hidden="true">' + progress + '</div>' : ''}
    <div class="next-check">${s.next ? '下一步：<b>' + esc(s.next) + '</b>' : '<time>' + (kind === 'closed' ? '保留原会商记录' : '可查看会商详情') + '</time>'}</div>
    <div class="case-foot">${route('/w' + url,'进入向导')}<a href="/c${url}">只看详情</a></div>
  </article>`;
}

export function overviewPage({ roots, meetings, records, signer, flash, beatBadge, base, sample }) {
  const groups = { passed: 0, closed: 0, draft: 0, open: 0, attention: 0 };
  for (const meeting of meetings) groups[meetingKind(meeting)]++;
  const { passed, closed, draft, open, attention } = groups;
  const waiting = records?.length ? `<section class="queue">
    <div class="section-head"><h2>任务概览<small>${records.length}</small></h2>${route('/tasks','全部任务')}</div>
    ${tasks(records.slice(0,3))}</section>` : '';
  const tools = meetings.length ? `<div class="stats" role="group" aria-label="筛选场次">
    ${pick('all','全部场次',meetings.length,true)}
    ${attention ? pick('attention','需核对',attention,false) : ''}
    ${pick('passed','结论有效',passed,false)}
    ${pick('draft','建议稿',draft,false)}
    ${pick('open','未计票',open,false)}
    ${pick('closed','已封存或散席',closed,false)}
  </div>` : '';
  return deskPage('会商台 · 看板', `<div class="desk">${flash}
  ${banner(records, meetings.length)}
  ${meetingForm(roots, signer)}
  ${waiting}
  <section class="councils" id="meetings"><div class="section-head"><h2>会商记录</h2>${finder('搜索场次 / 议题 / 隐私等级')}</div>
    ${tools}<span class="hide-label" aria-live="polite" id="result-count"></span>
    <div class="case-list">${meetings.map(meetingCard).join('') || '<div class="board-empty">' + icon('meeting',25) + '<div><strong>还没有会商记录</strong><p>从上方发起议会，或先看看怎样准备议题和材料。</p>' + route('/guide','查看使用指南') + '</div></div>'}${none}</div>
  </section>
  <div class="folder-note"><details class="path-menu"><summary>${icon('project',15)}扫描根 · ${roots.length} 个位置${icon('down',13)}</summary>${roots.map(p=>'<p>'+esc(p)+'</p>').join('')}</details>${beatBadge}</div></div>
  ${client}`, { home: true, count: countFinal(records), base, extra: css, sample });
}

export { guidePage } from './guide-view.mjs';
