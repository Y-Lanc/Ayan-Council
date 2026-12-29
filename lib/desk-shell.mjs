// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import { emblem, icon } from './desk-art.mjs';

export const escapeText = s => String(s ?? '').replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, ' ')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const esc = escapeText;
const css = `
:root{--fg:#183631;--muted:#5c716d;--line:#e0e7e3;--bg:#f5f7f5;--ok:#176247;--bad:#a2382e;--warn:#865110;--card:#fff;--brand:#116759;--rail:212px;--pine:#103e36;--cloud:#edf5f1;--ink:#123c34}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.65 system-ui,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere;-webkit-font-smoothing:antialiased}
[hidden]{display:none!important}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}a{color:var(--brand);text-decoration:none}button,input,select,textarea{font:inherit;min-width:0;max-width:100%}a,button,summary,input,select,textarea{touch-action:manipulation}:focus-visible{outline:3px solid #d89541;outline-offset:3px}button{font-weight:550}button:disabled{opacity:.55}a:hover{text-decoration:none;color:#06483d}
.glyph{display:inline-block;flex:none;vertical-align:middle;overflow:visible}.skip{position:absolute;z-index:12;left:-1000px;top:10px;color:white;background:#113c35;padding:8px 15px;border-radius:10px}.skip:focus{left:16px;color:white}
.rail{position:fixed;inset:0 auto 0 0;z-index:8;width:var(--rail);display:flex;flex-direction:column;gap:12px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;background:linear-gradient(155deg,#123e36,#0f342e 82%,#123d36);color:#eff6ef;padding:31px 17px 22px}
.brand-link,.nav-item,.rail small,.nav-side,.local,.action-link,.icon-link,.crumbs,.screen-top,.action-row,.finder label,.formhead,.section-head,.bucket,.switch,.chip,.case-foot,.folder-note,.next-check,.path-menu summary,.mini-tag,.rail-brand{display:flex;align-items:center}
.brand-link,.brand-link:hover{gap:10px;color:#fffaf0;font-size:21px;font-weight:700;letter-spacing:.105em;padding:0 10px;line-height:1.25}.brand-link .emblem{flex:none}.brand-link span{display:block}.rail h2{font-size:11px;font-weight:550;margin:22px 14px 10px;letter-spacing:.14em;color:#99b7aa}.nav-side{display:block;min-height:0}.nav-item{position:relative;border-radius:10px;gap:14px;min-height:44px;margin:3px 0;padding:9px 14px 9px 15px;font-size:14px;letter-spacing:.028em;color:#d4e5df;transition:background-color .16s ease,color .16s ease}.nav-item:hover{color:#fff;background:#ffffff12}.nav-item[aria-current]{background:#f5f9f118;color:#fff;font-weight:650}.nav-item[aria-current] .glyph{color:#f4c481}.nav-item[aria-current]:before{content:"";position:absolute;height:18px;width:3px;left:0;background:#eab46c;border-radius:2px}
.rail-bottom{margin-top:auto;padding:24px 4px 0}.rail small{gap:9px;color:#bfd3ca;padding:14px 10px 0;border-top:1px solid #ffffff26;font-size:12px}.rail .nav-tip{background:#ffffff0c;border:1px solid #ffffff1f}.rail .nav-tip .glyph{color:#efd4a1}.nav-n{font:600 12px/20px system-ui,sans-serif;text-align:center;background:#fae0ad;color:#614321;border-radius:11px;min-width:21px;padding:0 5px;margin-left:auto}
.shell{margin-left:var(--rail);min-width:0}.shell main{width:100%;max-width:1460px;margin:auto;padding:0 clamp(24px,3.6vw,60px) 38px}.screen-top{height:82px;justify-content:space-between;gap:16px;padding:0;border:0;background:transparent}.crumbs{gap:10px;color:#66807a;font-size:13px}.crumbs b{font-weight:620;color:var(--fg);font-size:14px}.crumbs a{color:var(--muted)}.crumbs a:hover{color:var(--brand)}.crumbs svg{opacity:.7}.local{gap:8px;color:#526b63;font-size:13px}.dot{display:inline-block;flex:none;background:#3d9472;box-shadow:0 0 0 3px #dfeee6;width:7px;height:7px;border-radius:50%}.local .date{padding-right:17px;margin-right:10px;border-right:1px solid #d5e1d9}
.mobile-bar,.shade{display:none}.main-end{font-size:12px;color:var(--muted);border-top:1px solid #dde5df;padding-top:17px;margin-top:32px;line-height:1.85}.main-end p{margin:0}.shell button,.action-link{min-height:39px;padding:8px 16px;border-radius:10px;line-height:1.55;justify-content:center;gap:9px;border:1px solid var(--brand);background:var(--brand);color:white;font-weight:580;cursor:pointer;transition:background-color .15s ease,box-shadow .15s ease,border-color .15s ease}.shell button:hover:not(:disabled),.action-link:hover{background:#0c5549;border-color:#0c5549;color:white;box-shadow:0 3px 9px #14493b1c}.shell .ghost,.action-link.ghost{background:white;color:var(--ink);border:1px solid #ccd9d2}.shell .ghost:hover:not(:disabled),.action-link.ghost:hover{background:#edf5f0;border-color:#a9cbbd;color:#135c4d}.icon-link{gap:5px;font-weight:550;white-space:nowrap}.icon-link:hover{color:#08392d;text-decoration:underline;text-underline-offset:4px}
input,select,textarea{border:1px solid #ccd9d2;min-height:38px;padding:7px 10px;color:var(--fg);border-radius:9px;background:white}input::placeholder,textarea::placeholder{color:#768781}.shell .card,.pane,.new-form{background:#fff;border:1px solid var(--line);border-radius:16px;box-shadow:0 3px 8px #16322e03;padding:21px 22px;margin:15px 0;min-width:0}.card:hover{box-shadow:0 3px 13px #1f463909;border-color:#d4e0d9}.card h2{font-size:17px;line-height:1.45}.meta{font-size:13px;color:var(--muted)}pre,code{font-family:Consolas,SFMono-Regular,monospace}pre{border-radius:11px;background:#f3f6f4;font-size:13px}summary{cursor:pointer}table{font-size:13px}th,td{padding:10px 11px}thead th{background:#f3f6f4;color:#425e54}tbody tr:hover{background:#f7faf8}.shell .grid{grid-template-columns:repeat(auto-fill,minmax(min(320px,100%),1fr))}
.step.cur .num,.b-cur,.step.done .num,.b-ok{background:#e6f4ed;border-color:#d5ebdf;color:#12664c}.step.cur{border-color:#79b5a1;box-shadow:0 0 0 3px #e0f1e9}.step.locked{opacity:.8}.pbar span.on{background:#348c76}.pbar span.cur{background:#9acbb7}.b-warn{background:#fff1dc;border-color:#f5e4c6;color:#865110}.b-bad{background:#fff0ec;border-color:#f3dad4;color:#953427}.b-mut{background:#f1f4f2;border-color:#e7ece9;color:#52665e}.badge{font-size:12px;line-height:1.55;padding:3px 9px;border-radius:7px}.flash{margin:0 0 16px;padding:15px;border-radius:13px}.empty{border:1px dashed #ccdad1;border-radius:14px;background:#fff;padding:28px}.pane h2,.pane p{margin:0}
@media(max-width:1150px){:root{--rail:184px}.rail{padding:26px 12px 18px}.shell main{padding-left:26px;padding-right:26px}.brand-link{font-size:20px}.nav-item{gap:11px;padding-left:13px}.screen-top{height:74px}}
@media(max-width:940px){:root{--rail:0px}.rail{display:none;inset:0 auto 0 0;width:min(284px,86vw);padding:24px 18px}.mobile-bar{height:61px;padding:0 20px;display:flex;align-items:center;gap:10px;justify-content:space-between;background:#103c34;color:white;border:0}.mobile-bar .brand-link{font-size:18px;padding:0;gap:8px}.mobile-bar .emblem{width:32px;height:32px}.mobile-bar .menu-link,.rail .menu-link{background:transparent;border:1px solid #ffffff36;border-radius:8px;display:grid;place-items:center;color:white;min-height:37px;padding:6px 8px;cursor:pointer}.rail-brand{justify-content:space-between}.menu-open .rail{display:flex}.menu-open .shade{display:block;position:fixed;inset:0;z-index:7;background:#081e1da6}.menu-open{overflow:hidden}.shell main{padding-left:22px;padding-right:22px}.screen-top{height:61px}.shell .card{padding:17px}.local{font-size:12px}.crumbs{font-size:12px}}
@media(min-width:941px){.rail .menu-link{display:none}}.menu-link:hover{text-decoration:none}.menu-link:focus-visible{outline-color:#fac27c}
@media(max-width:650px){.shell main{padding:0 15px 26px}.mobile-bar{padding:0 16px;height:57px}.screen-top{height:auto;min-height:52px;padding:12px 1px;align-items:flex-start;gap:12px}.crumbs{min-width:0;gap:6px}.crumbs b{font-size:13px}.local{flex:none;line-height:21px}.local .date{display:none}.shell .card,.pane{padding:16px 15px;border-radius:13px}.card h2{font-size:16px}.step{gap:9px}.step>div{min-width:0}.step .num{flex:0 0 25px}.shell .card table{display:block;max-width:100%;overflow-x:auto;scrollbar-width:thin}input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:16px;width:100%}.row{max-width:100%;row-gap:9px}.row>*{max-width:100%}.row label{min-width:0}.row form,.row input{min-width:0}.shell .row>label:has(>select){flex:1 1 170px}td,th{padding:8px 7px}.main-end{margin-top:25px}.meta{font-size:12px}.shell .step{padding-left:12px;padding-right:12px}.step h2{font-size:15px}.main-end p+p{margin-top:5px}}

.shell .card .meta a{display:inline-block;max-width:100%}.grid-label{display:none}.grid-value{min-width:0}.shell .card th{overflow-wrap:anywhere}.shell .card{min-width:0}.shell .card table.wide-grid{display:block;overflow-x:auto;max-width:100%}.shell .card table .badge{max-width:100%;white-space:normal}
.shell .card thead th{font-size:13px;padding:11px;vertical-align:middle;min-width:4em;max-width:20em;word-break:normal}
.shell .card h3{color:#244f43;font-size:16px;line-height:1.5;margin:26px 0 11px}.shell .card h2+.meta{margin:6px 0 12px;line-height:1.85}
.shell .card .grid-table{margin:13px 0 3px}.grid-table td{line-height:1.7}.grid-table thead th:first-child{border-top-left-radius:9px}.grid-table thead th:last-child{border-top-right-radius:9px}
.shell .card .grid-table .grid-value a{font-weight:600;text-decoration:underline;text-decoration-color:#bfd6cb;text-underline-offset:4px}.grid-value a:hover{text-decoration-color:currentColor}
.grid-block .grid-value form{max-width:100%}
@media screen and (max-width:810px),screen and (min-width:941px) and (max-width:1060px){
 .shell .card table.grid-table{display:block;position:relative;overflow:visible;font-size:14px;width:100%}
 .grid-table>thead{position:absolute;clip-path:inset(50%);overflow:hidden;width:1px;height:1px;white-space:nowrap}
 .grid-table>tbody{display:grid;grid-template-columns:minmax(0,1fr);gap:13px}
 .grid-table>tbody>tr{display:grid;grid-template-columns:minmax(0,1fr);padding:4px 15px;border:1px solid #dfe8e2;border-radius:13px;min-width:0;background:#fff}
 .grid-table>tbody>tr:hover{background:white}.grid-table>tbody>tr.grid-blank{background:#f6f8f6;border:0}
 .grid-table>tbody>tr>td{display:grid;grid-template-columns:minmax(4.4em,24%) minmax(0,1fr);gap:12px;align-items:start;padding:10px 0;border-bottom:1px solid #ebf0ec;line-height:1.7;min-width:0;overflow-wrap:anywhere}
 .grid-table>tbody>tr>td:last-child{border:0}.grid-table .grid-label{display:block;font-size:13px;color:#536e63;font-weight:500;line-height:1.75}
 .grid-table .grid-value{font-size:14px}.grid-table .meta .grid-value{color:#465e57;font-size:13px}
 .grid-table>tbody>tr>td.grid-block,.grid-table>tbody>tr>td[colspan]{grid-template-columns:minmax(0,1fr);gap:6px}
 .grid-table .grid-block .row{display:flex;flex-wrap:wrap;gap:9px}.grid-table .grid-block .row>*{max-width:100%;min-width:0}
 .grid-table .grid-block form{margin:0}.grid-table td .badge{border-radius:7px;font-size:12px}
 .grid-table td:first-child:not([colspan]) .grid-value{font-weight:635;color:#174936}
 .shell .card table:not(.grid-table) th{min-width:5.8em}
}
@media screen and (max-width:420px){.grid-table>tbody>tr{padding:2px 12px}.grid-table>tbody>tr>td{padding:9px 0;gap:9px}.grid-table .grid-label{font-size:12px}.grid-table .grid-value{font-size:13px}.shell .card h3{margin:21px 0 9px}}
@media screen and (max-width:370px){.grid-table .grid-value,.grid-table .meta .grid-value{font-size:13px}.grid-table>tbody>tr{padding:2px 10px}.grid-table>tbody>tr>td{gap:7px}}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
@media print{.shell{margin:0}.rail,.shade,.mobile-bar,.skip{display:none}.screen-top{height:auto;padding-bottom:1em}.shell main{max-width:none;padding:0}body{background:white}.card,.pane{break-inside:avoid}}
`;

const nav = [
  ['home', '/', '工作概览'], ['task', '/tasks', '任务追踪'], ['project', '/project', '项目台'],
  ['pending', '/pending', '待裁定'], ['sign', '/signoffs', '签收台'], ['mail', '/letters', '信件'], ['wake', '/wake', '叫醒'],
];

function activeSection(title) {
  if (title.startsWith('项目 ')) return 'project';
  return nav.find(row => row[2] === title)?.[0] ?? 'home';
}

const brand = `<a class="brand-link" href="/" aria-label="会商台首页">${emblem}<span>会商台</span></a>`;
const menu = `<script>
(()=>{
  // Keep a single set of real controls and the native header associations.
  // At narrow widths each row becomes a labelled card without duplicating forms.
  for(const table of document.querySelectorAll('main .card table')){
    if(!table.tHead || table.tHead.rows.length!==1)continue;
    const heads=[...table.tHead.rows[0].cells];
    const rows=[...table.tBodies].flatMap(body=>[...body.rows]);
    if(!heads.length || rows.some(row=>row.cells.length!==heads.length && !(row.cells.length===1 && row.cells[0].colSpan===heads.length)))continue;
    if(heads.length>7)table.classList.add('wide-grid');
    table.classList.add('grid-table');table.setAttribute('role','table');
    for(const part of [table.tHead,...table.tBodies])part.setAttribute('role','rowgroup');
    for(const row of table.rows)row.setAttribute('role','row');
    for(const head of heads){head.scope='col';head.setAttribute('role','columnheader')}
    for(const row of rows){
      if(row.cells.length===1 && row.cells[0].colSpan>1){
        row.classList.add('grid-blank');row.cells[0].setAttribute('role','cell');continue;
      }
      for(const [i,cell] of [...row.cells].entries()){
        const key=document.createElement('span'),content=document.createElement('div');
        key.className='grid-label';key.setAttribute('aria-hidden','true');
        key.textContent=heads[i].textContent.trim()||'操作';
        content.className='grid-value';
        if(cell.querySelector('form,textarea,input,select,button'))cell.classList.add('grid-block');
        while(cell.firstChild)content.appendChild(cell.firstChild);
        cell.setAttribute('role','cell');cell.append(key,content);
      }
    }
  }
  const opener=document.querySelector('#menuOpen'),closer=document.querySelector('#menuClose');
  const rail=document.querySelector('#rail'), shade=document.querySelector('#shade'), shell=document.querySelector('.shell');
  const change=(open,focus=true)=>{
    document.body.classList.toggle('menu-open',open);
    opener.setAttribute('aria-expanded',String(open));
    shell.inert=open;
    document.querySelector('.mobile-bar').inert=open;
    document.querySelector('.skip').inert=open;
    if(focus)(open?closer:opener).focus({preventScroll:true});
  };
  for(const [link,open] of [[opener,true],[closer,false]]){
    link.addEventListener('click',e=>{e.preventDefault();change(open)});
    link.addEventListener('keydown',e=>{if(e.key===' '){e.preventDefault();if(!e.repeat)change(open)}});
  }
  shade.addEventListener('click',()=>change(false));
  document.addEventListener('keydown',ev=>{
    if(!document.body.classList.contains('menu-open'))return;
    if(ev.key==='Escape'){ev.preventDefault();change(false);return}
    if(ev.key!=='Tab')return;
    const nodes=[...rail.querySelectorAll('a[href],button')].filter(el=>el.offsetWidth);
    const head=nodes[0],end=nodes.at(-1);
    if(ev.shiftKey&&document.activeElement===head){ev.preventDefault();end.focus()}
    if(!ev.shiftKey&&document.activeElement===end){ev.preventDefault();head.focus()}
  });
  matchMedia('(min-width:941px)').addEventListener('change',e=>{if(e.matches)change(false,false)});
  window.addEventListener('pageshow',()=>change(false,false));
})();
</script>`;

export function deskPage(title, content, { home = false, base = '', extra = '', count = 0, section, sample = false } = {}) {
  // Forms need the browser's origin on local POSTs. Suppressing it here
  // makes the server reject even its own pages. Read-only views stay private.
  const policy = !sample && /<form\b/i.test(content) ? 'same-origin' : 'no-referrer';
  const active = section ?? (home ? 'home' : activeSection(title));
  const link = ([key, url, text]) => `<a class="nav-item" href="${url}"${key === active ? ' aria-current="page"' : ''}>${icon(key,19)}<span>${text}</span>${key === 'task' && count > 0 ? '<span class="nav-n" aria-label="待最终验收 ' + count + ' 份">' + count + '</span>' : ''}</a>`;
  const date = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date());
  const crumbs = home ? '<span>本机工作区</span>'+icon('right',14)+'<b>工作概览</b>' :
    '<a href="/">← 主界面</a>'+icon('right',14)+'<b>'+esc(title)+'</b>';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="referrer" content="${policy}">
<title>${esc(title)}${home ? '' : ' · 会商台'}</title><style>${base}
${css}
${extra}</style><noscript><style>@media(max-width:940px){.rail:target{display:flex}.rail:target~.shell{display:none}}</style></noscript></head>
<body><a class="skip" href="#workspace">跳至正文</a><div class="shade" id="shade"></div>
<aside class="rail" id="rail" aria-label="会商台导航">
  <div class="rail-brand">${brand}<a href="#menuOpen" class="menu-link" role="button" id="menuClose" aria-label="关闭菜单">${icon('close',20)}</a></div>
  <nav aria-label="工作区"><h2>工作区</h2>${nav.slice(0,4).map(link).join('')}<h2>协作</h2>${nav.slice(4).map(link).join('')}</nav>
  <div class="rail-bottom"><a href="/guide" class="nav-item nav-tip"${active === 'book' ? ' aria-current="page"' : ''}>${icon('book',19)}使用指南</a>
    <small>${icon('shield',16)}${sample ? '离线示例' : '仅本机访问'}</small>
  </div>
</aside>
<div class="mobile-bar">${brand}<a href="#rail" class="menu-link" role="button" id="menuOpen" aria-controls="rail" aria-expanded="false" aria-label="打开菜单">${icon('menu',20)}</a></div>
<div class="shell"><main id="workspace" tabindex="-1">
<header class="screen-top"><div class="crumbs">${crumbs}</div><div class="local"><span class="date">${date}</span><span class="dot" aria-hidden="true"></span>${sample ? '离线示例' : '本机运行'}</div></header>
${content}
<footer class="main-end"><p>身份是自报字符串，防误操作、不防冒充。请由署名本人核对后操作。</p><p>查阅任务和信件不会派发。冻结会新建场次，签收会改写文档，散席会归档并移除本场席位定义。</p></footer>
</main></div>${menu}</body></html>`;
}
