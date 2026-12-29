// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
import { deskPage, escapeText as esc } from './desk-shell.mjs';
import { icon } from './desk-art.mjs';

const labels = { out:'出件原档', in:'收件', done:'已处理' };
const states = {
  inbox:['inbox','已回信 · 待处理'], archived:['archived','已回信 · 已归档'],
  waiting:['waiting','等回信'], returned:['check','回信被退回'],
  invalid:['check','出件待核对'], check:['check','回件待核对'],
};
const filters = { all:'全部', inbox:'待处理', waiting:'等回复', check:'需核对', archived:'已归档' };
const stamp = iso => {
  const time = typeof iso === 'string' && new Date(iso);
  if (!time || !Number.isFinite(time.getTime())) return '时间未记录';
  const two = n => String(n).padStart(2,'0');
  return `${time.getFullYear()}-${two(time.getMonth()+1)}-${two(time.getDate())} ${two(time.getHours())}:${two(time.getMinutes())}`;
};
const line = value => typeof value === 'string' ? value.trim() : '';
function link(root, file, label) {
  const params = new URLSearchParams({ root, box:file.key, name:file.name });
  return `<a href="/letters/file?${esc(params)}" aria-label="${esc(label + ' ' + file.name)}">${esc(label)}</a>`;
}

function messageRow(root, { file, msg, state, counts, reply }, sample) {
  // 只显示主题和往来信息，正文、附言和退回内容留在原文件中。
  const [group, label] = states[state];
  const known = state !== 'invalid';
  const letter = known && msg.kind === 'letter';
  const id = known ? msg.id : file.name;
  const heading = !known ? '出件格式或编号异常' : letter ? msg.subject : (line(msg.doc) || '文档签收');
  const purpose = !known ? '无法确认内容' : letter ? '信件' : '签收请求';
  const meta = [stamp(known ? msg.created_at : file.mtime)];
  if (letter) {
    if (line(msg.to)) meta.push('收件人 ' + msg.to);
    if (msg.auto_reply === false) meta.push('需人工回复');
    if (line(msg.received_at) && Number.isFinite(Date.parse(msg.received_at))) meta.push('有收取记录');
  } else if (known) {
    meta.push(msg.signoff_id);
    if (line(msg.version_from) && line(msg.version_to)) meta.push(msg.version_from+' → '+msg.version_to);
  }
  if (state === 'check') meta.push('请比对编号、内容和文件位置');
  if (counts?.returned && state !== 'returned') meta.push('另有 '+counts.returned+' 份退回记录');
  const actions = sample ? `<span class="mb-preview">${esc(file.name)}</span>`
    : link(root, file, '查看出件') + (reply ? link(root, reply, state === 'returned' ? '查看退件' : '查看回件') : '');
  return `<li data-message="${esc(id)}" data-group="${group}">
    <div class="mb-main"><div class="mb-symbol${letter ? '' : ' sign'}">${icon(!known ? 'info' : letter ? 'mail' : 'sign',21)}</div>
      <div><div class="mb-label"><b>${esc(id)}</b>${purpose}<span class="mb-state ${group}">${label}</span></div>
      <h3 class="mb-title">${esc(heading)}</h3><div class="mb-sub">${meta.map(s => '<span>'+esc(s)+'</span>').join('')}</div></div>
    </div>
    <div class="mb-links">${actions}</div></li>`;
}

function fileList(root, key, { files, incomplete }, sample) {
  const rows = files.map(f => `<div class="mb-file">
    ${sample ? '<span>'+esc(f.name)+'</span>' : link(root,f,f.name)}
    <small>${esc(stamp(f.mtime))} · ${esc(f.size.toLocaleString('zh-CN'))} B</small>
  </div>`).join('');
  return `<details><summary>${icon(key === 'done' ? 'archive' : key === 'in' ? 'mail' : 'list',18)}${labels[key]}
    <span>${incomplete ? '未能读全' : files.length+' 个文件'}</span>${icon('down',15)}</summary>
    ${rows || '<div class="mb-file">'+(incomplete ? '请核对目录' : '暂无文件')+'</div>'}</details>`;
}

function sourceMarkup(source, i, sample) {
  const { root, groups, messages, missing, incomplete } = source;
  const head = `<header><h2>信箱 ${String(i+1).padStart(2,'0')}</h2><bdi>${esc(root)}</bdi></header>`;
  const rows = messages.map(item => messageRow(root,item,sample)).join('');
  const caution = incomplete ? '<p class="mb-warning">信箱未能读全，请核对出件、收件和已处理目录。这里只列出能看到的文件。</p>' : '';
  const empty = missing ? '尚未建立信箱。请核对启动时指定的扫描根与 03-共同/信箱/ 目录。'
    : !incomplete ? '暂无出件，可展开下方目录核对收件。' : '';
  const fileLists = missing ? '' : '<div class="mb-files">'+Object.keys(labels).map(k => fileList(root,k,groups[k],sample)).join('')+'</div>';
  return `<section class="mb-source" aria-label="信箱 ${i+1}">${head}${caution}
    ${rows ? '<ul class="mb-rows">'+rows+'</ul>' : empty ? '<p class="mb-zero">'+empty+'</p>' : ''}
    ${fileLists}</section>`;
}

const filterScript = `<script>(function(){
  const tools=document.querySelector('.mb-tools');
  if(!tools)return;
  const search=tools.querySelector('input'),out=document.querySelector('.mb-output');
  const keys=Array.from(tools.querySelectorAll('button'));
  const rows=Array.from(document.querySelectorAll('li[data-message]'));
  const normalize=s=>s.normalize('NFKC').toLocaleLowerCase();
  const labels=rows.map(r=>normalize(r.querySelector('.mb-main').textContent));
  function show(key){
    const q=normalize(search.value.trim());
    let count=0;
    rows.forEach((r,i)=>{const yes=(!q||labels[i].includes(q))&&(key==='all'||r.dataset.group===key);r.hidden=!yes;if(yes)count++});
    document.querySelectorAll('.mb-rows').forEach(ul=>{ul.hidden=!ul.querySelector('li:not([hidden])')});
    out.hidden=!q && key==='all';
    out.textContent=count?'显示 '+count+' / '+rows.length+' 封出件':'没有符合条件的出件。试试其他状态或关键词。';
    keys.forEach(k=>k.setAttribute('aria-pressed',String(k.dataset.filter===key)));
  }
  let selected='all';
  keys.forEach(k=>k.addEventListener('click',()=>{selected=k.dataset.filter;show(selected)}));
  search.addEventListener('input',()=>show(selected));
  tools.hidden=false;show(selected);
})();</script>`;

export function mailboxLayout(base, sources, { sample = false } = {}) {
  const all = sources.flatMap(source => source.messages);
  const choices = Object.entries(filters).map(([key,title]) => {
    const n = key === 'all' ? all.length : all.filter(x => states[x.state][0] === key).length;
    return `<button type="button" data-filter="${key}" aria-pressed="${key==='all'}">${title}<span>${n}</span></button>`;
  }).join('');
  const tools = !all.length ? '' : `<div class="mb-tools" hidden><div role="group" aria-label="按回件状态筛选出件">${choices}</div>
    <label>${icon('search',18)}<input type="search" placeholder="查主题、编号或收件人" aria-label="查主题、编号或收件人"></label></div>
    <div class="mb-output" role="status" hidden></div>`;
  const intro = sample ? '离线示例，信箱与内容均为虚构。' : '只读查看出件与回件。查看时不会发信或登记收取。';
  const body = `<div class="mail-area"><div class="mail-top"><div><h1>信件</h1><p>${intro}</p></div>
    <a href="/signoffs">查看签收台 ${icon('arrow',16)}</a></div>${tools}
    ${sources.map((s,i) => sourceMarkup(s,i,sample)).join('')}
    <p class="mb-note">时间按本机时间显示。收取记录只说明系统登记了收取。回件状态按文件位置与内容核对，签收结论请到签收台查看。</p>
    </div>${all.length ? filterScript : ''}`;
  return deskPage('信件', body, { base, extra:mailCss, sample });
}

const mailCss = `
.mail-area{--pale:#ecf4ef;--text:#193d35;--gray:#526b64;overflow-wrap:anywhere}
.mail-top,.mb-source>header,.mb-files summary,.mb-file,.mb-main,.mb-sub,.mb-label,.mb-tools{display:flex;align-items:center;gap:12px}
.mail-top{justify-content:space-between;margin:20px 0 26px;flex-wrap:wrap}
.mail-top h1{font-size:30px;letter-spacing:.02em;line-height:1.35;margin:0 0 5px}
.mail-top p,.mb-source p,.mb-note{margin:0;font-size:14px;color:var(--gray);line-height:1.85}
.mail-top a,.mb-links a,.mb-sub>span{display:inline-flex;gap:6px;align-items:center;justify-content:center}
.mail-top a{padding:10px 16px;border-radius:10px;background:white;border:1px solid #c8ddd5;color:#155e50;min-height:42px;font-size:14px;font-weight:600}
.mail-top a:hover,.mb-file a:hover,.mb-links a:hover{background:#eff8f2;color:#083e33}
.mb-tools{justify-content:space-between;gap:14px 22px;margin:0 0 24px;flex-wrap:wrap;background:#fff;padding:15px 18px;border:1px solid var(--line);border-radius:16px}
.mb-tools [role=group]{display:flex;gap:4px;flex-wrap:wrap}
.mb-tools button{display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:9px;color:#35564c;padding:9px 15px;min-height:40px;font-size:14px;background:transparent;border:none}
.mb-tools button span{font:600 13px 'Segoe UI',system-ui;font-variant-numeric:tabular-nums;color:inherit}
.mb-tools button:hover{background:var(--pale)}.mb-tools button[aria-pressed=true]{color:#fffdf4;background:var(--pine)}
.mb-tools label{background:#f5f8f6;display:flex;gap:8px;align-items:center;min-width:0;border:1px solid var(--line);padding:0 12px;border-radius:9px;color:var(--gray)}
.mb-tools input[type=search]{width:220px;min-width:0;font-size:14px;color:var(--text);background:none;border:0;min-height:40px;padding:7px 0}
.mb-tools label:focus-within{outline:3px solid #d89541;outline-offset:2px}.mb-tools input[type=search]:focus{outline:none}
.mb-source{margin:0 0 32px}.mb-source>header{padding:0;background:none;border:0;align-items:baseline;flex-wrap:wrap;gap:5px 16px;margin-bottom:12px}
.mb-source h2{font-size:19px;line-height:1.45;margin:0;color:#173e36}
.mb-source>header bdi{font-size:13px;color:var(--gray);flex:1 1 180px}
.mb-source .mb-warning,.mb-source .mb-zero{margin:9px 0;padding:16px 18px;background:#fff4df;color:#79470e;border:1px solid #f0dbbc;border-radius:12px}
.mb-source .mb-zero{border:1px solid var(--line);color:#45645b;background:#fff}
.mb-rows{border:1px solid var(--line);background:#fff;border-radius:17px;list-style:none;padding:0;margin:0}
.mb-rows li{padding:21px 23px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;align-items:center}
.mb-rows li:not([hidden])~li{border-top:1px solid var(--line)}
.mb-main{align-items:flex-start;gap:16px}
.mb-main>div:last-child{flex:1;min-width:0}
.mb-symbol{width:42px;height:42px;background:var(--pale);color:#166454;border-radius:13px;display:grid;place-items:center;flex-shrink:0}
.mb-symbol.sign{background:#f2efe5;color:#855516}
.mb-title{color:var(--text);font-size:17px;line-height:1.55;font-weight:650;margin:0 0 6px}
.mb-label,.mb-sub{flex-wrap:wrap;gap:6px 12px}
.mb-label{margin:0 0 5px;font-size:13px;font-weight:500;line-height:1.55;color:var(--gray)}
.mb-label b{font:600 13px 'Segoe UI',system-ui;letter-spacing:.02em}
.mb-sub,.mb-file small,.mb-files summary span,.mb-output{font-size:13px;line-height:1.7;color:var(--gray)}
.mb-state{font-size:12px;font-weight:600;color:#77501b;background:#fff2dc;display:inline-flex;padding:3px 9px;border-radius:7px;line-height:1.6}
.mb-state.archived{color:#13553f;background:#e3f2ea}
.mb-state.check{color:#943c2c;background:#fff0ea}
.mb-state.waiting{background:#f1f4f3;color:#4e635d}
.mb-links{display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:flex-end}
.mb-links a,.mb-preview{min-height:40px;padding:9px 11px;font-size:13px;line-height:1.45;font-weight:600;border-radius:9px;border:1px solid #d7e5de}
.mb-preview{color:var(--gray);border:0;padding-inline:0;font-weight:400}
.mb-files{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:12px;margin-top:14px}
.mb-files details{margin:0;background:#fff;border:1px solid var(--line);border-radius:13px}
.mb-files summary{font-size:14px;min-height:54px;padding:12px 17px;cursor:pointer;gap:9px;font-weight:600;color:var(--text)}
.mb-files summary::-webkit-details-marker{display:none}
.mb-files summary span{font-weight:400;margin-left:auto}
.mb-files summary svg:last-child{transition:transform .15s}
.mb-files details[open] summary svg:last-child{transform:rotate(180deg)}
.mb-file{padding:11px 17px;border-top:1px solid var(--line);align-items:start;flex-direction:column;gap:3px;font-size:14px;line-height:1.5}
.mb-file a{color:#155e50;text-decoration:underline;text-underline-offset:3px}
.mb-file small{font-variant-numeric:tabular-nums}
.mb-output{margin:0 0 12px}
.mb-note{background:#e9f1ec;padding:15px 19px;border-radius:12px}
@media(max-width:1160px){.mb-tools label{flex:1 1 190px}.mb-tools input[type=search]{width:100%}}
@media(max-width:850px){.mb-tools label{flex-basis:100%}.mb-files{grid-template-columns:1fr}.mb-file{flex-direction:row;justify-content:space-between;gap:12px;flex-wrap:wrap}.mb-rows li{grid-template-columns:1fr}.mb-links{justify-content:start;margin-left:58px}}
@media(max-width:610px){.mail-top{margin:8px 0 20px}.mail-top h1{font-size:25px}.mail-top p{font-size:13px}
.mb-tools{padding:10px;gap:10px;margin-bottom:18px}
.mb-tools [role=group]{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2px;flex:1 1 100%}
.mb-tools button{font-size:13px;padding:6px 2px;gap:1px;flex-direction:column;min-width:0;line-height:1.55}
.mb-tools button span{font-size:12px}
.mb-rows li{padding:17px 15px;gap:11px}.mb-symbol{display:none}.mb-links{margin:0}.mb-title{font-size:16px}
.mb-source>header bdi{flex-basis:100%;font-size:12px}.mb-sub{font-size:12px;gap:4px 10px}
.mb-label{gap:5px 9px}.mb-preview{min-height:0;padding:0}.mb-files{gap:9px}.mb-file{flex-direction:column;gap:3px}
.mb-tools input[type=search]{font-size:16px}.mb-note{padding:13px 15px;font-size:13px}}
@media(max-width:370px){.mb-tools button{font-size:12px;padding:6px 0}.mb-rows li{padding-inline:13px}}
@media print{.mb-tools,.mail-top a,.mb-links{display:none}.mb-rows li{break-inside:avoid}}
`;
