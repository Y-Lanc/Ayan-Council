// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import { deskPage, escapeText as esc } from './desk-shell.mjs';
import { icon } from './desk-art.mjs';

// The renderer only receives display data. A sample has no form or write action.
const css = `
.paper-desk{--thin:#dbe6df;--sub:#546f64;--ink:#133f36;--green:#116956;--soft:#e7f4ec;color:var(--ink);max-width:1190px;margin-inline:auto;overflow-wrap:anywhere}
.paper-desk :is(h1,h2,p,dl,dd){margin:0}
.paper-desk :where(.paper-lead,.paper-head,.paper-meta,.edition,.paper-info,.paper-choices,.paper-choices button,.paper-result,.check-actions,.paper-title,.side-title,.return-box summary,.sign-line,.source-line summary,.paper-links){display:flex;align-items:center}
.paper-desk .paper-head{justify-content:space-between;gap:20px;margin-bottom:23px}
.paper-desk .paper-lead{gap:17px;min-width:0}
.paper-desk .paper-sigil{flex:none;display:grid;place-items:center;height:56px;width:54px;border:1px solid #c5ded1;border-radius:17px;background:#e1efe7;color:#105e4c}
.paper-desk h1{font-size:29px;line-height:1.35;letter-spacing:-.03em;font-weight:675;color:#123f35}
.paper-desk .intro{color:var(--sub);font-size:14px;line-height:1.7;margin-top:6px}
.paper-desk .paper-body{display:grid;grid-template-columns:minmax(0,1fr) minmax(310px,32%);align-items:start;gap:21px}
.paper-column,.paper-side,.paper-new,.entry-stack{min-width:0}
.paper-side,.entry-stack{display:grid;gap:15px}
.paper-desk .paper-box{min-width:0;padding:22px 23px;background:#fff;border:1px solid var(--thin);border-radius:17px;box-shadow:0 3px 11px #0d392d03}
.paper-desk .paper-choices{gap:6px;flex-wrap:wrap;margin-bottom:15px}
.paper-desk .paper-choices button{justify-content:center;gap:7px;min-height:38px;padding:7px 12px;font-size:13px;font-weight:540;color:#3a5e53;border:1px solid transparent;background:transparent;border-radius:10px}
.paper-desk .paper-choices b{font-size:12px;color:#496e5e;min-width:20px;text-align:center;border-radius:6px;background:#e7efe9;padding:1px 4px}
.paper-desk .paper-choices button:hover{background:#eaf2ed}
.paper-desk .paper-choices [aria-pressed=true]{background:#fff;color:#0e604d;border-color:#bddbcb;font-weight:650}
.paper-desk .paper-choices [aria-pressed=true] b{background:#14715d;color:white}
.paper-desk [hidden]{display:none!important}
.paper-desk .paper-meta{gap:12px;flex-wrap:wrap;font-size:13px;color:var(--sub);line-height:1.5}
.paper-desk .paper-meta .doc-num{font-size:14px;font-weight:650;color:#275846;letter-spacing:.03em}
.paper-desk .paper-meta time{margin-left:auto;font-variant-numeric:tabular-nums}
.paper-desk .paper-title{font-size:19px;line-height:1.5;font-weight:660;margin:15px 0 6px;letter-spacing:-.013em;color:#113e34}
.paper-desk .paper-desc{font-size:14px;line-height:1.8;color:#39584e;white-space:pre-line}
.paper-desk .edition{border-radius:11px;gap:10px 13px;padding:13px 16px;font-size:14px;line-height:1.4;margin:17px 0 14px;flex-wrap:wrap;background:#f6f8f5}
.paper-desk .edition>span{min-width:0;font-weight:600}
.paper-desk .edition small{display:block;color:var(--sub);font-size:12px;font-weight:440;line-height:1.55;margin-bottom:2px}
.paper-desk .edition>.glyph{color:#688275;margin-inline:4px}.paper-desk .edition .target-ver{color:#126951}
.paper-desk .paper-info{gap:7px 17px;color:var(--sub);line-height:1.65;font-size:13px;flex-wrap:wrap}
.paper-desk .paper-info>span{min-width:0}
.paper-desk summary{color:var(--green);font-weight:540;cursor:pointer;line-height:1.7}
.paper-desk .paper-info summary{padding:5px 0;font-size:13px}
.paper-desk details[open] .paper-hash{margin:5px 0 7px}
.paper-desk .paper-hash{display:block;max-width:100%;font:13px/1.7 Consolas,monospace;overflow-wrap:anywhere;word-break:break-all;color:#355649;white-space:normal}
.paper-desk .source-line{display:block;margin-top:16px;gap:8px;color:var(--sub);font-size:13px}
.paper-desk .source-line summary,.paper-desk .return-box summary{list-style:none;gap:6px}
.paper-desk .source-line summary::-webkit-details-marker,.paper-desk .return-box summary::-webkit-details-marker{display:none}
.paper-desk details[open]>summary>.glyph:last-child{transform:rotate(180deg)}
.paper-desk .return-box summary{display:inline-flex;font-size:13px;color:#81521f;padding:10px 2px;min-height:38px}
.paper-desk .sign-line{gap:12px;align-items:flex-end;margin-top:16px;padding-top:16px;border-top:1px solid #e6eee8}
.paper-desk .sign-line label{flex:1 1 160px;max-width:215px}
.paper-desk .sign-line button{flex:none}
.paper-desk .return-box{margin-top:3px}
.paper-desk .return-box form{background:#fcf8f0;border:1px solid #f1e3cd;border-radius:11px;padding:15px;display:grid;gap:12px}
.paper-desk .return-box button{justify-self:start;background:#fffdf9;border:1px solid #d5b489;color:#794513}
.paper-desk label{display:flex;flex-direction:column;align-items:stretch;gap:6px;font-size:13px;color:#375b4d;font-weight:590;min-width:0;line-height:1.55}
.paper-desk :is(input,select,textarea){min-width:0;width:100%;max-width:100%;background:#fdfefc;border:1px solid #cfded4;border-radius:9px;min-height:42px;padding:8px 11px;color:#173d32;font-size:14px;line-height:1.6;font-weight:420}
.paper-desk textarea{resize:vertical;min-height:90px}.paper-desk textarea::placeholder,.paper-desk input::placeholder{color:#677c70}
.paper-desk button[type=submit],.paper-desk .action-link{min-height:42px;line-height:1.45;font-size:14px;font-weight:590;padding:10px 17px;border-radius:10px}
.paper-desk .paper-side .paper-box{padding:21px}
.paper-desk .side-title{gap:9px;font-size:18px;line-height:1.45;letter-spacing:-.02em;font-weight:660}
.paper-desk .side-title>.glyph{color:var(--green)}
.paper-desk .paper-note{color:var(--sub);font-size:13px;margin-top:9px;line-height:1.75}
.paper-desk .new-request{display:grid;gap:15px;margin-top:17px}
.paper-desk .versions{display:grid;gap:10px;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)}
.paper-desk .source-line code{display:block;font-size:12px;padding-top:8px;line-height:1.65;white-space:normal;overflow-wrap:anywhere;color:var(--sub)}
.paper-desk .paper-help{margin-top:12px;padding-top:15px;border-top:1px solid #e1eae3}
.paper-desk .paper-result{border-radius:12px;align-items:flex-start;gap:10px;line-height:1.75;font-size:14px;margin:0 0 18px;background:var(--soft);color:#155943;padding:14px 17px;min-width:0}
.paper-desk .paper-result[tabindex]:focus{outline:0;box-shadow:inset 3px 0 #438361}
.paper-desk .paper-result.bad[tabindex]:focus{box-shadow:inset 3px 0 #a2452a}
.paper-desk .paper-result .glyph{flex:none;margin-top:3px}.paper-desk .paper-result.warn{background:#fff3e4;color:#754617}
.paper-desk .paper-result.bad{background:#fff0e9;color:#942f21}
.paper-desk .paper-entry .paper-result{margin:15px 0 0}
.paper-desk .paper-result ol{padding-left:1.4em;margin:5px 0 0}
.paper-desk .paper-empty{text-align:center;padding:45px 22px}.paper-empty .paper-sigil{margin:0 auto 18px}
.paper-empty h2{font-size:19px;line-height:1.6}
.paper-desk .paper-links{gap:16px;margin-top:14px;flex-wrap:wrap}
.paper-desk .paper-links a,.paper-desk .check-actions a:not(.action-link){color:#105b48;font-weight:560;text-decoration:underline;text-decoration-color:#a6c9ba;text-underline-offset:5px}
.paper-desk.check-view{max-width:840px}
.paper-desk .check-body{padding:29px 33px}
.paper-desk .check-body .check-call{font-weight:620;font-size:19px;line-height:1.55;margin-bottom:12px}
.paper-desk .check-body dl{margin-bottom:20px}
.paper-desk .check-body dl>div{display:grid;grid-template-columns:8.25em minmax(0,1fr);gap:14px;padding:14px 0;border-bottom:1px solid #edf1ed;font-size:14px;line-height:1.75}
.paper-desk .check-body dt{color:var(--sub)}
.paper-desk .check-body dd{color:var(--ink);white-space:pre-line;overflow-wrap:anywhere}
.paper-desk .check-body .check-hash{word-break:break-all;font:13px/1.7 Consolas,monospace}
.paper-desk .check-actions{gap:23px;flex-wrap:wrap}
.paper-desk .new-jump{display:none}.paper-desk .paper-new{scroll-margin-top:20px}
.paper-desk .paper-new:target{border-color:#7baa96;box-shadow:0 0 0 3px #dbeee4}
@media(max-width:1150px){.paper-desk .paper-body{grid-template-columns:minmax(0,1fr) minmax(287px,35%);gap:15px}.paper-desk .paper-choices{gap:5px}.paper-desk .paper-choices button{padding:7px 8px}.paper-desk .paper-box,.paper-desk .paper-side .paper-box{padding:18px}}
@media(max-width:810px),(min-width:941px) and (max-width:1010px){
 .paper-desk .paper-body{grid-template-columns:1fr;gap:18px}
 .paper-desk .paper-sigil{width:44px;height:46px;border-radius:14px}
 .paper-desk .paper-lead{gap:12px}.paper-desk h1{font-size:25px}.paper-desk .intro{font-size:13px}
 .paper-desk .paper-meta{gap:8px}.paper-desk .paper-meta time{font-size:12px}
 .paper-desk .paper-side{grid-template-columns:minmax(0,1fr)}
 .paper-desk .new-jump{display:inline-flex;align-items:center;gap:7px;min-height:38px;padding:6px 12px;border:1px solid #c0d9cc;border-radius:9px;background:white;font-size:14px;font-weight:580;margin-bottom:7px}
 .paper-desk .new-jump:hover{background:#ecf6ef;text-decoration:none}
}
@media(max-width:620px){
 .paper-desk .paper-lead{align-items:flex-start}.paper-desk .paper-head{margin-bottom:16px}
 .paper-desk .paper-box,.paper-desk .paper-side .paper-box{padding:17px}
 .paper-desk .paper-choices{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;margin:11px 0 14px}
 .paper-desk .paper-choices button{padding:8px 3px;gap:4px;line-height:1.6;font-size:13px}
 .paper-desk .paper-choices b{min-width:16px;padding:1px 3px;font-size:11px}
 .paper-desk .paper-title{font-size:17px}.paper-desk .edition{gap:10px;padding:13px;font-size:13px}
 .paper-desk .sign-line{flex-wrap:wrap;gap:11px}.paper-desk .sign-line label{flex:1 1 110px}
 .paper-desk .return-box button{justify-self:stretch}
 .paper-desk .check-body dl>div{grid-template-columns:1fr;gap:4px;padding:12px 0}
 .paper-desk .check-body dt{font-size:13px}.paper-desk .check-body .check-call{font-size:17px}
 .paper-desk .check-actions{align-items:center;gap:14px;text-align:center}
 .paper-desk .check-actions button{flex:1;min-width:106px}
 .paper-desk .check-actions a{padding:9px}
}
@media(max-width:370px){
 .paper-desk .paper-choices{grid-template-columns:repeat(2,minmax(0,1fr))}.paper-desk .versions{grid-template-columns:1fr}
 .paper-desk .sign-line{display:grid;grid-template-columns:1fr}.paper-desk .sign-line label{max-width:none}
 .paper-desk .paper-head .paper-sigil{display:none}.paper-desk .paper-entry .paper-meta time{margin-left:0}
}
@media print{.paper-desk .paper-side,.paper-desk .paper-choices,.paper-desk .check-actions,.paper-desk form,.paper-desk .return-box{display:none}.paper-desk .paper-body{display:block}.paper-desk .paper-entry{break-inside:avoid}}
`;

const status = { pending: ['待签收', 'warn'], accepted: ['已签收', 'ok'], rejected: ['已退回', 'bad'] };
const when = t => `<time title="${esc(t)}">${esc(String(t ?? '').replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?:\:\d\d(?:\.\d+)?)?\+08:00$/, '$1 $2'))}</time>`;
const key = (n,v) => `<input type="hidden" name="${esc(n)}" value="${esc(v)}">`;
const head = (title, intro, glyph) =>
  `<div class="paper-head"><div class="paper-lead"><span class="paper-sigil">${icon(glyph,26)}</span><div>
    <h1>${esc(title)}</h1><p class="intro">${esc(intro)}</p></div></div></div>`;
const message = (text, tone = '', active = false) => text ?
  `<div class="paper-result ${tone}"${active ? ' tabindex="-1" role="' + (tone === 'bad' ? 'alert' : 'status') + '"' : ''}>
    ${icon(tone ? 'info' : 'check',17)}<span>${esc(text)}</span></div>` : '';
const hash = value => `<code class="paper-hash">${esc(value)}</code>`;

function acceptForms(e, { root, signer, sample, checkLink }) {
  if (sample) return checkLink ? `<div class="paper-links"><a href="${esc(checkLink)}">预览签收确认页</a></div>` : '';
  const fields = key('root',root) + key('id',e.id) + key('proposal',e.proposal);
  return `<form method="post" action="/signoffs/action" class="sign-line" aria-label="核对 ${esc(e.id)}">${fields}
      ${signer}<button type="submit" name="act" value="accept">核对后签收</button>
    </form>
    <details class="return-box"><summary>需要退回修改${icon('down',15)}</summary>
      <form method="post" action="/signoffs/action" aria-label="退回 ${esc(e.id)}">${fields}
        ${signer}<label>必改项<textarea name="requires" required rows="3" placeholder="每行写一项，也可用分号分隔"></textarea></label>
        <p class="paper-note">提交后立即记为退回，原文档不变。修订后须重新发起。</p>
        <button type="submit" name="act" value="reject">退回并记录必改项</button>
      </form>
    </details>`;
}

function entry(e, options) {
  const [label, tone] = status[e.status];
  const action = e.status === 'pending' ? acceptForms(e, options) :
    `<div class="paper-info paper-help"><span>${esc(label)} · ${esc(e.decided_by)}</span>${when(e.decided_at)}</div>`;
  const required = Array.isArray(e.requires) && e.requires.length ?
    `<div class="paper-result warn">${icon('list',17)}<div><b>必改项</b><ol>${e.requires.map(v=>`<li>${esc(v)}</li>`).join('')}</ol></div></div>` : '';
  return `<article class="paper-box paper-entry" data-status="${esc(e.status)}">
    <div class="paper-meta"><b class="doc-num">${esc(e.id)}</b><span class="badge b-${tone}">${label}</span>${when(e.proposed_at)}</div>
    <h2 class="paper-title">${esc(e.doc)}</h2>
    <p class="paper-desc">${esc(e.summary)}</p>
    <div class="edition"><span><small>文档版本</small>${esc(e.version_from)}</span>${icon('arrow',17)}
      <span class="target-ver"><small>${e.status === 'accepted' ? '签收版本' : '拟签版本'}</small>${esc(e.version_to)}</span></div>
    <div class="paper-info"><span>发起人　${esc(e.proposed_by)}</span>
      <details><summary>查看文件摘要</summary>发起时的 SHA-256${hash(e.sha256_at_propose)}
      ${e.sha256_at_decision ? '签收时的 SHA-256'+hash(e.sha256_at_decision) : ''}</details></div>
    ${action}${required}
    ${e.note ? `<p class="paper-note">附注　${esc(e.note)}</p>` : ''}
    ${e.replace_mode === 'global-fallback' ? message('本次按全文替换版本号，请复查引用和示例文字。','warn') : ''}
    ${e.residual_from ? message('仍有 '+e.residual_from.count+' 处旧版本号，请核对文档。','warn') : ''}
  </article>`;
}

function proposeForm({ root, author, sample }) {
  if (sample) return `<section class="paper-box"><h2 class="side-title">${icon('book',18)}如何核对</h2>
    <p class="paper-note">先看文件和版本变化，再看发起人和修改依据。可在示例里打开确认页，不会发生签收。</p>
    <div class="paper-links"><a href="/guide">去练习</a></div></section>`;
  return `<section class="paper-box paper-new" id="new-sign" tabindex="-1"><h2 class="side-title">${icon('add',19)}发起一条签收</h2>
    <p class="paper-note">登记文档的当前版本和摘要。此时不会修改文档。</p>
    <form method="post" action="/signoffs/action" class="new-request">
      ${key('root',root)}${key('act','propose')}
      <label>文档相对路径<input name="doc" required placeholder="例如 03-共同/会商台.md"></label>
      <div class="versions"><label>原版本<input name="from" required placeholder="v1.9-proposed"></label>
        <label>签收后版本<input name="to" required placeholder="v1.9"></label></div>
      <label>修改说明<textarea name="summary" rows="3" required placeholder="改了哪些内容，签收人需要核对什么"></textarea></label>
      ${author}<button type="submit">发起签收</button>
    </form>
  </section>`;
}

function filterEntries() {
  const group = document.querySelector('.paper-choices');
  const notice = document.querySelector('.paper-result[tabindex]');
  if (notice) notice.focus();
  if (!group) return;
  const buttons = [...group.querySelectorAll('button')];
  const cards = [...document.querySelectorAll('.paper-entry')];
  const report = document.querySelector('.paper-summary');
  const empty = document.querySelector('.paper-none');
  const filter = button => {
    const pick = button.dataset.status;
    for (const item of buttons) item.setAttribute('aria-pressed', String(item === button));
    let count = 0;
    for (const card of cards) {
      card.hidden = pick !== 'all' && pick !== card.dataset.status;
      if (!card.hidden) count++;
    }
    report.textContent = '显示 ' + count + ' 条签收记录';
    empty.hidden = count !== 0;
  };
  for (const button of buttons) button.addEventListener('click', () => filter(button));
  group.hidden = false;
}

export function signoffLayout(base, options) {
  const { entries, milestones, regFile, sample = false, failed, err, ok } = options;
  const failedNotice = '无法读取签收簿。请核对登记簿路径和文件格式，保留原件。当前不开放签收、退回或发起。';
  const feedback = failed ? message(failedNotice,'bad',true) : err ? message(err,'bad',true) : message(ok,'',true);
  const shows = !failed && entries.length;
  const filters = [['all','全部'],['pending','待签'],['accepted','已签'],['rejected','退回']];
  const nav = !shows ? '' : `<div class="paper-choices" role="group" aria-label="筛选文档" hidden>
    ${filters.map(([k,label]) => `<button type="button" data-status="${k}" aria-pressed="${k==='all'}">
      ${label}<b>${k==='all' ? entries.length : entries.filter(e=>e.status===k).length}</b></button>`).join('')}</div>
    <p class="sr-only paper-summary" aria-live="polite"></p>`;
  const empty = `<div class="paper-box paper-empty"><span class="paper-sigil">${icon('sign',23)}</span>
    <h2>暂无文档签收记录</h2><p class="paper-note">发起后，你可以在这里核对文档、版本与处理结果。</p></div>`;
  const ordered = [...entries].reverse().sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending'));
  const list = failed ? '' : shows ? `<div class="entry-stack">${ordered.map(e=>entry(e,options)).join('')}
    <p class="paper-box paper-none" hidden>这里还没有相应的记录。可以切换到「全部」。</p></div>` : empty;
  const location = sample ? '' : `<details class="source-line"><summary>${icon('project',15)}查看登记位置${icon('down',14)}</summary>
    <code>文档根目录　${esc(options.root)}</code><code>登记簿　${esc(regFile)}</code></details>`;
  const guide = `<section class="paper-box"><h2 class="side-title">${icon('shield',18)}签收须知</h2>
    <p class="paper-note">确认时会比对文件摘要。文档有改动须重新发起。签收人请本人操作，按姓名选择无法验证身份。</p>
    <p class="paper-note">文档签收与项目成果验收分开。项目成果由 验收人 最终验收。</p>
    ${milestones ? `<p class="paper-note paper-help">另有 ${esc(milestones)} 条里程碑记录，请到<a href="/project">项目台</a>查阅。</p>` : ''}
    ${location}</section>`;
  const body = `<div class="paper-desk">${head('签收台','核对文档和版本变化，待签的文件排在前面。','sign')}
    ${feedback}${shows && !sample ? `<a href="#new-sign" class="new-jump">${icon('add',15)}发起签收</a>` : ''}
    <div class="paper-body"><div class="paper-column">${nav}${list}${failed ? guide : ''}</div>
    ${failed ? '' : `<aside class="paper-side">${proposeForm(options)}${guide}</aside>`}</div></div>
    <script>(${filterEntries.toString()})();</script>`;
  return deskPage('签收台', body, { section: 'sign', base, extra: css, sample });
}

// Carry forward only fields this action consumes.
export function confirmationLayout(base, { title, who, lines, effect, action, fields = [], sample = false }) {
  const isSignoff = action === '/signoffs/action';
  const back = isSignoff ? '/signoffs' : '/';
  const fieldsHtml = sample ? '' : fields.map(([k,v])=>key(k,v)).join('') + key('confirm','1');
  const summary = lines.map(([label,value,digest])=>`<div><dt>${esc(label)}</dt>
    <dd${digest ? ' class="check-hash"' : ''}>${esc(value)}</dd></div>`).join('');
  const label = isSignoff ? '返回签收台' : '返回工作概览';
  const cancel = `<a href="${back}">${label}</a>`;
  const actions = sample ? `<div class="check-actions">${cancel}</div>` :
    `<form method="post" class="check-actions" action="${esc(action)}">${fieldsHtml}
      <button type="submit">确认执行</button>${cancel}</form>`;
  const content = `<div class="paper-desk check-view">
    ${head(title,sample ? '仅作示例，不能在这里签收。' : '尚未执行。请核对以下内容，确认后才会生效。',isSignoff?'sign':'meeting')}
    <section class="paper-box check-body"><h2 class="check-call">${esc(who)}</h2>
      <dl>${summary}</dl>${message(effect,'warn')}${actions}
    </section></div>`;
  return deskPage(title, content, { section: isSignoff ? 'sign' : 'home', base, extra: css, sample });
}
