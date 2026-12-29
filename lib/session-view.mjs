// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import { deskPage, escapeText as esc } from './desk-shell.mjs';
import { icon, landscape } from './desk-art.mjs';

const css = `
.scene{--paper:#fff;--light:#f4f8f5;--moss:#497268;--hair:#dae6de;--sage:#e4f1e9;--soft:#527068;--copper:#a65a1a;overflow-wrap:anywhere}
.scene :is(h1,h2,p,ul,ol){margin:0}.scene h1,.scene h2{font-weight:650;color:#133e34;line-height:1.45}
.scene :is(.scene-label,.scene-facts,.scene-links,.scene-facts span,.scene-links a,.phase-summary,.session-counter,.session-note,.scene-notice,.phase-status,.session-finished,.other-phases>h2,.scene-status>h2,.record-layout h2,.scene-status li,.scene-files a){display:flex;align-items:center}
.scene-cover{position:relative;isolation:isolate;overflow:hidden;padding:23px 28px 20px;background:#f2f6f0;border:1px solid #dde8de;border-radius:19px}
.scene-cover .landscape{position:absolute;right:0;bottom:0;width:59%;height:100%;z-index:-2;pointer-events:none}
.scene-cover:before{position:absolute;inset:0;content:"";background:linear-gradient(90deg,#f2f6f0 42%,#f2f6f0eb 55%,#f2f6f000 84%);z-index:-1}
.scene-cover-body{max-width:69%}.scene .scene-label{font-size:13px;font-weight:550;color:#466d5e;gap:8px;line-height:1.65}
.scene .scene-label span{color:#799588}.scene-cover h1{font-size:clamp(24px,2.1vw,32px);letter-spacing:-.025em;margin:7px 0 10px;text-wrap:pretty}
.scene .scene-facts{flex-wrap:wrap;gap:5px 19px}.scene-facts span{gap:6px;color:#49665c;font-size:13px;font-weight:500}
.scene-facts .badge{font-size:12px;font-weight:630}.scene .scene-links{gap:23px;margin-top:15px;font-size:14px}
.scene-links a{gap:2px;line-height:1.5;color:#116454;font-weight:620}.scene-links a+a{color:#49685d;font-weight:500}
.scene .session-nav{padding:21px 22px 18px;margin:17px 0 19px;background:white;border-radius:16px;border:1px solid var(--hair)}
.session-counter{font-size:15px;gap:13px;line-height:21px}.session-counter span{color:var(--soft);font-size:13px}
.session-nav ol{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));list-style:none;position:relative;isolation:isolate;padding:0;margin-top:13px}
.scene .session-nav li{position:relative;min-width:0;padding:0;margin:0}.session-nav li:not(:last-child):before{content:"";position:absolute;left:50%;width:100%;height:2px;top:17px;background:#e2eae4;z-index:-1}
.scene .session-nav .nav-done:before{background:#7fb09b}.session-nav a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:#61726e;border-radius:10px;line-height:1.55;font-size:14px;font-weight:540;text-decoration:none}
.session-nav a span,.scene .stage-n{display:grid;place-items:center;background:white;color:#5b746c;border:1px solid #d5e3da;width:32px;height:32px;flex:none;border-radius:50%;font-size:14px;line-height:1;font-weight:620}
.session-nav a span{box-shadow:0 0 0 5px white}.session-nav .nav-current a,.session-nav .nav-done a{color:#146653;font-weight:630}
.session-nav .nav-done span,.scene .was-done .stage-n,.scene-status .passed .stage-n{background:#e2f1e8;color:#1b7258;border-color:#e2f1e8}
.scene .session-nav .nav-current span,.scene .active-phase .stage-n,.scene-status .point .stage-n{background:#116653;color:white;border-color:#116653;box-shadow:0 0 0 4px #e3f0e8}
.session-nav a:hover{color:#0e5e49;text-decoration:underline;text-underline-offset:4px}
.scene .phase,.scene-status,.scene .session-finished{min-width:0;border:1px solid var(--hair);border-radius:16px;background:white;scroll-margin-top:19px}
.phase>.phase-summary{cursor:pointer;list-style:none;gap:12px;padding:16px 21px;font-size:16px;line-height:1.5}
.phase-summary::-webkit-details-marker{display:none}.phase-summary .stage-title{font-weight:630;color:#153f35}
.phase-summary time{margin-left:auto;color:#5b7569;font-size:12px;font-weight:400}.phase-summary>.glyph{flex:none;color:#577267;margin-left:auto}
.phase-summary time+.glyph{margin-left:7px}.phase[open]>.phase-summary>.glyph{transform:rotate(180deg)}
.phase-status{padding:3px 9px;border-radius:7px;font-size:12px;flex:none;font-weight:560;color:#546a60;background:#eff3f1}
.scene .active-phase .phase-summary{padding:23px 25px 12px;cursor:default;font-size:22px;letter-spacing:-.018em}
.active-phase .phase-status{background:#fff0db;color:#92500f}.was-done .phase-status{color:#1c6c50;background:#edf7ef}
.phase-body{padding:0 24px 23px}.phase-body>p{line-height:1.8;font-size:14px;color:var(--soft)}
.phase-body .meta{line-height:1.7;color:#526c62}.scene .phase-body>.card{border:none;box-shadow:none;margin:15px 0 0;padding:0;background:transparent}
.scene .phase-body .card>form{border-top:1px solid #e4ece6;padding-top:15px;margin-top:15px!important;gap:12px;align-items:flex-end}
.scene .phase-body .card>form:first-child{border-top:0;padding-top:0;margin-top:0!important}
.scene .phase-body .card form label{display:flex;flex-direction:column;align-items:stretch;gap:6px;min-width:0;font-size:13px;color:#31584d;font-weight:550;line-height:1.5}
.scene .phase-body .card form :is(input,select){background:#fbfcfa;font-size:14px;min-height:41px;padding:8px 12px;color:#153f34;font-weight:430}
.scene .phase-body :is(button,select){cursor:pointer}.scene .phase-body .card>form label:has(select){flex:0 1 153px}
.scene .phase-body .card>form input[name=note]{flex:1 1 210px}.scene .phase-body .card>form button{min-height:41px}
.scene .phase-body .card>form.bind-fields{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:15px 18px}
.scene .bind-fields :is(input,select){width:100%}.scene .bind-fields button{justify-self:start;grid-column:1/-1}
.scene .phase-body .card :is(th,td){line-height:1.7}.scene .phase-body img{max-width:min(100%,660px)!important;height:auto}
.scene .other-phases>h2{font-size:16px;gap:8px;margin:25px 0 11px}.scene h2 small{font-size:12px;font-weight:500;color:#51695d}
.other-phases .phase{border-radius:13px;margin:9px 0}.other-phases .phase-summary:hover{background:#f9fcf9;border-radius:inherit}
.scene .other-phases .stage-n{width:26px;height:26px;font-size:13px}.is-locked .phase-summary .stage-title{font-weight:520;color:#465e55}
.scene .session-note,.scene-notice,.scene .session-finished{margin:14px 0;gap:10px;line-height:1.75;border-radius:12px;color:#145e4d;font-size:14px;background:#e5f4ea;padding:13px 16px;scroll-margin-top:19px}
.scene .session-note,.scene-notice.caution{background:#fff5e6;color:#804514}.scene .session-note{font-size:13px}
.scene .session-note .glyph,.scene .scene-notice .glyph,.scene .scene-label .glyph{flex:none}
.scene :is(.phase,.scene-notice):focus{outline:none}.scene .phase:target,.scene .phase:focus-within{border-color:#87b6a2}
.scene .phase:target{box-shadow:0 0 0 3px #e2f0e7}.scene .phase-summary:focus-visible{outline-offset:1px;border-radius:12px}
.scene .phase .flash{overflow-wrap:anywhere;margin:4px 0 13px}

.scene .record-layout{display:grid;align-items:start;grid-template-columns:minmax(0,1fr) clamp(264px,27%,315px);gap:18px;margin-top:18px}
.record-layout>div{min-width:0}.scene .record-layout>div>:first-child{margin-top:0}
.scene .record-layout h2{font-size:18px;gap:9px;margin-bottom:13px;line-height:1.6}.record-layout h2>.glyph{color:var(--brand)}
.scene-graph img{display:block;height:auto;width:100%;max-width:810px;margin:auto;border-radius:11px}
.scene-status{padding:18px 20px 20px}.scene-status h2{justify-content:space-between}.scene-status ol,.scene-files ul{list-style:none;padding:0}
.scene .scene-status li{gap:12px;padding:10px 0;font-size:13px;line-height:1.65;position:relative;color:#526962;align-items:flex-start}
.scene-status .stage-n{width:23px;height:23px;font-size:12px;z-index:1}
.scene-timeline summary{display:flex;align-items:center;justify-content:space-between;min-height:40px;font-size:13px;color:#17624f;font-weight:600;list-style:none}
.scene-timeline summary::-webkit-details-marker{display:none}.scene-timeline[open] summary .glyph{transform:rotate(180deg)}
.scene-status .scene-timeline:not([open])+p{display:none}
.scene-status li:not(:last-child):after{content:"";width:1px;background:#d8e6dc;position:absolute;top:32px;bottom:-10px;left:11px}
.scene-status .point,.scene-status .passed{color:#164e40}.scene-status li.point{font-weight:640}
.scene-status .meta{line-height:1.8;font-size:12px;padding-top:13px;margin-top:8px;border-top:1px solid #dce6e0}
.route-note{padding:12px 15px;margin-bottom:8px;color:#195641;background:#ebf5ee;border-radius:11px;font-size:14px;line-height:1.65}
.route-note span{display:block;font-size:12px;color:#46695c;margin-bottom:2px}
.scene-files ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(206px,100%),1fr));gap:8px}
.scene .scene-files a{gap:9px;padding:11px;border:1px solid #e1eae5;border-radius:10px;line-height:1.6;font-size:13px}
.scene-files a:hover{background:#f1f8f4;border-color:#9dbfac;text-decoration:none}.scene-files a span{flex:1}
.scene-files .glyph{flex:none}.scene-files details{margin-top:17px;font-size:13px;color:var(--soft)}
.scene-files code{display:block;font-size:12px;margin-top:8px;white-space:normal;overflow-wrap:anywhere}
.scene div.meta code,.scene td code{overflow-wrap:anywhere;white-space:normal}
.scene .phase-body form input[name=note]::placeholder{color:#667b70}
.scene .phase-body td form{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px}
.scene .phase-body td form :is(label,input[name=note]){flex:1 1 128px;width:100%;min-width:0}
.scene .phase-body td form button{min-height:40px}
.scene .sheet-count{display:flex;align-items:center;gap:5px 12px;flex-wrap:wrap;font-size:13px;line-height:1.7;margin-bottom:9px;color:#4a665c}
.scene .sheet-count b{background:#e4f3eb;border-radius:8px;padding:5px 10px;color:#115a48}
.scene .sheet-link{display:inline-flex;align-items:center;min-height:34px;white-space:nowrap;font-size:14px}
@media screen and (max-width:810px),screen and (min-width:941px) and (max-width:1060px){
 .scene .grid-table>tbody>tr>td.sheet-empty{display:none}
 .scene .grid-table>tbody>tr>td:not(.sheet-empty):has(+ .sheet-empty:last-child){border-bottom:0}
}
.scene .phase-body td form label select{width:100%}
.scene .stage-n>.glyph{flex:none}.scene .phase-body input:focus-visible{box-shadow:none}
@media(max-width:1180px){
 .scene .record-layout{gap:13px;grid-template-columns:minmax(0,1fr) 242px}.scene-status{padding:16px}
 .scene-cover-body{max-width:78%}.scene-cover .landscape{width:65%}
 .scene-cover:before{background:linear-gradient(90deg,#f2f6f0 35%,#f2f6f0e8 60%,#f2f6f021 90%)}
}
@media(max-width:830px),(min-width:941px) and (max-width:1000px){
 .scene .record-layout{grid-template-columns:minmax(0,1fr)}.scene-status{grid-row:1}
 .scene-status ol{display:grid;grid-template-columns:1fr 1fr;gap:0 19px}.scene-status li:not(:last-child):after{display:none}
 .scene .session-nav{padding:17px 13px}.scene-cover{padding:18px 21px}.session-nav a{font-size:13px}
 .scene .phase-body .card>form label:has(select){flex:1 1 130px}
}
@media(max-width:650px){
 .scene-cover{border-radius:15px;padding:16px 17px 15px}.scene-cover-body{max-width:none}
 .scene-cover .landscape{width:102%;right:-28%;bottom:-10%;height:91%}
 .scene-cover:before{background:linear-gradient(90deg,#f2f6f0 30%,#f2f6f0e6 57%,#f2f6f041 99%),linear-gradient(180deg,#f2f6f0e6 0%,#f2f6f09e 45%,#f2f6f020 98%)}
 .scene .scene-label{font-size:12px;gap:6px}.scene-cover h1{font-size:22px;line-height:1.45;letter-spacing:-.014em;margin:6px 0 9px}
 .scene .scene-facts{gap:6px 12px}.scene-facts span{font-size:12px;color:#2f5146;gap:4px}.scene-facts .badge{font-size:11px}
 .scene .scene-links{margin-top:12px;gap:21px;font-size:13px}.scene-links a{min-height:28px}
 .scene .session-nav{padding:14px 7px;margin:12px 0 14px;border-radius:13px}
 .session-counter{gap:8px;padding:0 7px;font-size:14px}.session-counter span{font-size:12px}
 .session-nav ol{margin-top:12px}.session-nav a{font-size:12px;gap:6px}
 .session-nav a span{width:26px;height:26px;font-size:12px;box-shadow:0 0 0 4px white}
 .session-nav li:not(:last-child):before{top:12px}
 .scene .phase>.phase-summary{padding:14px;gap:8px;font-size:15px;flex-wrap:wrap}
 .scene .phase-summary time{font-size:11px;order:2;flex-basis:100%;padding-left:34px}
 .scene .phase-summary time+.glyph{margin-left:auto}.scene .active-phase .phase-summary{font-size:18px;padding:18px 16px 10px;gap:10px}
 .phase-body{padding:0 16px 16px}.phase-body>p{font-size:13px;line-height:1.8}
 .scene .phase-status{font-size:11px;padding:3px 7px}.scene .stage-n{width:26px;height:26px;font-size:13px}
 .scene .phase-body .card>form.bind-fields{grid-template-columns:minmax(0,1fr);gap:11px}
 .scene .phase-body .card>form{align-items:stretch;gap:11px;flex-direction:column}
 .scene .phase-body .card>form :is(label:has(select),input[name=note]){flex:0 1 auto}
 .scene .phase-body .card form :is(input,select){font-size:16px;min-height:43px;width:100%}
 .scene .phase-body .card form button{width:100%;min-height:44px;font-size:14px}
 .scene .phase-body .card form label{font-size:13px;gap:4px}.scene .other-phases>h2{font-size:15px;margin-top:18px}
 .scene .record-layout h2{font-size:17px}.scene .record-layout{gap:13px;margin-top:13px}
 .scene-status ol{display:block}.scene-status li:not(:last-child):after{display:block}.scene .scene-status li{padding:8px 0}
 .scene .scene-status .stage-n{width:23px;height:23px;font-size:12px}
 .scene-status .meta{font-size:12px}.scene .session-note,.scene-notice,.scene .session-finished{align-items:flex-start;gap:8px;font-size:13px;padding:12px 13px}
 .session-note .glyph,.scene-notice .glyph{margin-top:3px}.scene .scene-label .glyph{align-self:flex-start;margin-top:1px}
}
@media(max-width:380px){.scene-cover{padding:13px}.scene-cover h1{font-size:20px}.session-nav a{font-size:11px}.scene .scene-facts{gap:6px 9px}.scene-facts .glyph{display:none}.scene .phase>.phase-summary{padding:13px 11px;gap:7px}.phase-body{padding:0 12px 14px}.scene .phase-status{padding:2px 6px}.scene .active-phase .phase-summary{font-size:17px}.scene .phase-summary time{padding-left:31px}.scene .other-phases .stage-n{width:23px;height:23px}}
@media print{.scene .scene-cover{background:white}.scene-cover .landscape,.scene-cover:before,.scene-links,.scene .session-nav,.phase-body form{display:none}.scene .record-layout{display:block}.scene .phase,.scene-status{break-inside:avoid}.scene .phase::details-content,.scene-timeline::details-content{content-visibility:visible!important;display:block}.scene .phase>.phase-summary{break-after:avoid}}
`;
const labels = ['工作台','项目','成员','决策','确认单','终稿','散席'];
const hints = [
  '先确认专用的工作目录和本场席位定义目录，再验证是否可写。',
  '核对冻结时的议题、材料版本、隐私等级和通过门槛。',
  '核对每位成员的职责与线路，确认常驻席和外席。',
  '对照投票原文与票表，保留分歧。确认后将用这份表格说明决策依据。',
  '按阶段生成四张确认单。逐一打开核对，再确认是否齐全。',
  '提交前核对独立审核、未决问题和各阶段确认单。生成后核实原件。',
  '确认本场席位定义的归档范围。散席会保留终稿，并追加一条独立的散席记录。',
];
function cover(meta, wizard) {
  const link = wizard ? '看详情（只读）' : '去向导';
  const kind = wizard ? '七步向导' : '只读详情';
  return `<section class="scene-cover">${landscape}<div class="scene-cover-body">
    <div class="scene-label">${icon(wizard ? 'meeting' : 'book', 17)}${kind}<span>·</span>${esc(meta.id)}</div>
    <h1>${esc(meta.question)}</h1>
    <div class="scene-facts">${meta.badge}<span>${icon('shield',15)}隐私等级 ${esc(meta.privacy)}</span>
      <span>${esc(meta.rounds)} 轮会商</span><span>门槛 ${esc(meta.threshold)}</span></div>
    <div class="scene-links"><a href="${esc(meta.other)}">${link}${icon('right',15)}</a><a href="/">回列表</a></div>
  </div></section>`;
}

const progress = (steps, done, current) => `<nav class="session-nav" aria-label="七步向导">
  <div class="session-counter"><b>向导进度</b><span>${done}/7 已完成</span></div>
  <ol>${steps.map(s => `<li class="nav-${s.status}"><a href="#step-${s.n}"${s === current ? ' aria-current="step"' : ''}
    aria-label="第 ${s.n} 步 · ${esc(s.title)} · ${s.status === 'done' ? '已完成' : s === current ? '当前' : '未解锁'}">
    <span>${s.status === 'done' ? icon('check', 15) : s.n}</span>${labels[s.n - 1]}</a></li>`).join('')}</ol>
</nav>`;

function phase(step) {
  const { n, title, at, blocked, status } = step;
  const done = status === 'done', here = status === 'current', locked = status === 'locked';
  const stamp = done && at ? `<time>${esc(at)}</time>` : '';
  const titleText = `<span class="stage-n">${done ? icon('check',17) : n}</span>
    <span class="stage-title">${esc(title)}</span><span class="phase-status">${done ? '已完成' : here ? '当前' : '未解锁'}</span>${stamp}`;
  const why = blocked ? `<div class="session-note">${icon('info',17)}<span>${esc(blocked)}</span></div>` : '';
  const section = `<div class="phase-body"><p>${hints[n - 1]}</p>${why}${locked ? '' : step.content}</div>`;
  if (here) {
    return `<section class="phase active-phase" id="step-${n}" tabindex="-1">
      <h2 class="phase-summary">${titleText}</h2>${section}</section>`;
  }
  return `<details class="phase ${done ? 'was-done' : 'is-locked'}" id="step-${n}">
    <summary class="phase-summary">${titleText}${icon('down',17)}</summary>${section}</details>`;
}

function mountSteps() {
  const open = hash => {
    if (!/^#step-[1-7]$/.test(hash)) return;
    const item = document.getElementById(hash.slice(1));
    if (!item) return;
    if (item.tagName === 'DETAILS') item.open = true;
    const heading = item.querySelector('summary') ?? item;
    heading.focus({ preventScroll: true });
    item.scrollIntoView({ block: 'start' });
  };
  document.querySelector('.session-nav').addEventListener('click', event => {
    const a = event.target.closest('a');
    if (a && location.hash === a.hash && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      open(a.hash);
    }
  });
  addEventListener('hashchange', () => open(location.hash));
  // Initial fragment scrolling runs after the parser and may move focus
  // back to the preceding step. Announce the committed action after that.
  addEventListener('pageshow', event => {
    if (event.persisted) return;
    requestAnimationFrame(() => {
      const notice = document.querySelector('.scene-notice');
      if (notice) {
        notice.focus({ preventScroll: true });
        notice.scrollIntoView({ block: 'start' });
      } else if (location.hash) open(location.hash);
    });
  }, { once: true });
}

function warning(note) {
  return note ? `<div class="scene-notice caution" role="alert" tabindex="-1">${icon('info',19)}<span>${esc(note)}</span></div>` : '';
}

export function wizardLayout(base, meta, steps, { err, ok, sample = false } = {}) {
  const current = steps.find(s => s.status === 'current');
  const done = steps.filter(s => s.status === 'done');
  const locked = steps.filter(s => s.status === 'locked');
  const group = (title, list) => list.length ? `<section class="other-phases"><h2>${title}<small>${list.length}</small></h2>
    <div>${list.map(phase).join('')}</div></section>` : '';
  const flash = err ? warning(err) : ok ? `<div class="scene-notice" role="status" tabindex="-1">${icon('check',18)}<span>${esc(ok)}</span></div>` : '';
  const complete = meta.warning ? '' : `<div class="session-finished">${icon('check',19)}
    <span>七步向导已经完成。可展开任一步查看记录。</span></div>`;
  return deskPage('会商向导', `<div class="scene">${cover(meta, true)}
    ${progress(steps, done.length, current)}${flash}${warning(meta.warning)}
    ${current ? phase(current) : complete}
    ${group('已完成的步骤', done)}${group('后续步骤', locked)}
  </div><script>(${mountSteps.toString()})();</script>`, { section: 'home', base, extra: css, sample });
}

function stageList(stages, finished, sealed) {
  const list = stages.filter(s => s.key !== 'sealed');
  const next = sealed ? null : list.find(s => !s.done);
  const count = list.filter(s => s.done).length;
  const status = sealed ? '已封存，保留当时记录。' : next ? '下一步' : finished ? '终稿与散席附录核对完成。' : '会商流程已完成。';
  const rows = list.map((s,i) => `<li class="${s.done ? 'passed' : next === s ? 'point' : ''}">
    <span class="stage-n">${s.done ? icon('check',15) : i + 1}</span>
    <span><span class="sr-only">${s.done ? '已完成' : s === next ? '下一步' : '待完成'}</span>${esc(s.label)}</span></li>`).join('');
  return `<aside class="scene-status"><h2>会商进度<small>已完成 ${count} / ${list.length}</small></h2>
    <div class="route-note">${next ? `<span>${status}</span><b>${esc(next.label)}</b>` : status}</div>
    <details class="scene-timeline" open><summary>各阶段记录${icon('down',15)}</summary><ol>${rows}</ol></details>
    <p class="meta">这里只显示记录。推进流程请使用向导或终端。</p>
  </aside>`;
}

function fileLinks(files, directory) {
  if (!files.length) return '';
  return `<section class="card scene-files"><h2>${icon('project',18)}文件 <small>${files.length}</small></h2>
    <ul>${files.map(f => `<li><a href="${esc(f.url)}">${icon('list',15)}<span>${esc(f.label)}</span>${icon('right',14)}</a></li>`).join('')}</ul>
    ${directory ? `<details><summary>查看场次目录</summary><code>${esc(directory)}</code></details>` : ''}</section>`;
}

export function recordLayout(base, meta, model, { sample = false } = {}) {
  const { stages, sealed, closed, files, directory, chart, votes, problems, unfinished, extra } = model;
  const tally = votes ? `<section class="card phase-votes"><h2>${icon('list',19)}票表</h2>${votes}</section>` : '';
  const graphic = chart ? `<section class="card scene-graph"><h2>${icon('meeting',19)}结论图</h2>
    <a href="${esc(chart)}"><img src="${esc(chart)}" alt="结论图"></a></section>` : '';
  const issueTable = problems ? `<section class="card scene-issues">
    <h2>${icon('info',19)}问题（${esc(unfinished)} 条未关）</h2>${problems}</section>` : '';
  const main = `${extra || ''}${tally}${issueTable}${graphic}${fileLinks(files, directory)}`;
  const hint = !votes && !sealed ? `<div class="session-note">${icon('info',17)}<span>还没有票表。完成表决计票后，结果会显示在这里。</span></div>` : '';
  const closedNote = sealed ? `<div class="scene-notice">${icon('archive',18)}<span>封存记录　${esc(sealed.note)}　${esc(sealed.at)}</span></div>` : '';
  return deskPage('会商记录', `<div class="scene">${cover(meta, false)}${closedNote}${warning(meta.warning)}
    <div class="record-layout"><div>${hint}${main}</div>${stageList(stages, closed, sealed)}</div>
  </div><script>
    (() => {
      const compact = matchMedia('(max-width:830px), (min-width:941px) and (max-width:1000px)');
      const panel = document.querySelector('.scene-timeline');
      const layout = () => { panel.open = !compact.matches; };
      layout();
      compact.addEventListener('change', layout);
    })();
  </script>`, { section: 'home', base, extra: css, sample });
}
