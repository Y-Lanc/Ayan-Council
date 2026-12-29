// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

import { icon, landscape } from './desk-art.mjs';
import { deskPage, escapeText as esc } from './desk-shell.mjs';
import { rehearsal } from './guide-practice.mjs';

const css = `.handbook{--warm:#a8551b;--mint:#e6f2eb;--light:#f4f7f5;--border:#dce6df;--note:#49665d}
.handbook h1,.handbook h2,.handbook h3,.handbook p,.handbook ol,.handbook dl,.handbook dd,.handbook pre{margin:0}.handbook h1,.handbook h2{font-weight:650;letter-spacing:-.025em;line-height:1.42;color:#133e34}
.guide-cover{position:relative;isolation:isolate;overflow:hidden;display:flex;align-items:center;min-height:152px;padding:24px 28px;background:#f6f3e8;border:1px solid #e1e6db;border-radius:19px}
.guide-cover>div{max-width:68%}.guide-cover .landscape{position:absolute;z-index:-2;right:0;bottom:0;width:72%;height:100%;pointer-events:none}.guide-cover:before{content:"";position:absolute;z-index:-1;inset:0;background:linear-gradient(90deg,#f6f3e8 37%,#f6f3e8e0 51%,#f6f3e800 81%)}
.guide-cover h1{font-size:clamp(26px,2.22vw,36px);margin:3px 0 6px}.guide-cover p{font-size:14px;color:#456257;line-height:1.8}.handbook .eyebrow{display:flex;align-items:center;gap:7px;font-weight:600;color:#356a59;font-size:13px}
.tab-list{display:flex;align-items:center;gap:27px;margin:19px 0 20px;border-bottom:1px solid #dbe5df}
.handbook .tab-list button{position:relative;display:inline-flex;align-items:center;gap:7px;padding:12px 1px 15px;border:0;background:none;border-radius:0;color:var(--note);font-size:15px;line-height:1.5;font-weight:500}
.handbook .tab-list button:hover:not(:disabled){color:#0e614d;background:none;box-shadow:none}
.handbook .tab-list [aria-selected=true]{color:#0f6752;font-weight:650}
.handbook .tab-list [aria-selected=true]:after{position:absolute;content:"";left:0;right:0;bottom:-1px;height:3px;background:#187258;border-radius:3px}
.lesson-layout{display:grid;grid-template-columns:minmax(0,1fr) clamp(230px,24%,284px);gap:19px;align-items:start}
.practice-card,.lesson-index,.practice-log,.note-panel,.command-block{min-width:0;border-radius:16px;border:1px solid var(--border);background:white}
.practice-card{padding:25px 27px 23px;scroll-margin-top:16px}.lesson-index{padding:21px 22px}.lesson-index h2,.practice-card h2{font-size:21px}
.practice-lead,.lesson-index h2,.lesson-actions,.practice-reset,.practice-log summary,.note-panel h2,.lesson-index li,.practice-footer,.draft-actions,.lesson-options summary,.lesson-step{display:flex;align-items:center}
.practice-lead,.practice-reset,.practice-footer{justify-content:space-between;gap:12px;flex-wrap:wrap}.practice-lead{font-size:13px;color:var(--note);margin-bottom:14px}.practice-lead>span{display:inline-flex;gap:7px;align-items:center}
.lesson-step{color:#19634e;background:#e9f4ed;font-size:13px;padding:4px 10px;border-radius:7px;font-weight:620;gap:4px}.attention .lesson-step{background:#fcf0df;color:#8e4713}
.handbook .lesson-title{margin-bottom:7px;font-weight:660;font-size:clamp(21px,1.9vw,29px);scroll-margin-top:24px}
.handbook .lesson-title:focus{outline:none}.handbook .lede{font-size:14px;color:var(--note);line-height:1.85;text-wrap:pretty}.facts dd{text-wrap:pretty}
.handbook dl.facts{margin:20px 0;padding:6px 19px;background:#f5f8f6;border-radius:12px}
.facts>div{display:grid;grid-template-columns:minmax(5.1em,17%) minmax(0,1fr);gap:11px;padding:12px 0;align-items:start;line-height:1.75}
.facts>div+div{border-top:1px solid #e1eae4}.facts dt{color:#516b60;font-size:13px;padding-top:1px}.facts dd{font-size:14px;color:#153d32;font-weight:510}
.attention dl.facts{background:#fffbf2}.attention .facts>div+div{border-color:#eee6d5}.attention .facts dt{color:#825019}
.lesson-actions,.draft-actions{gap:10px;flex-wrap:wrap}.lesson-actions button,.handbook .lesson-actions .action-link,.draft-actions button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:42px;font-size:14px}
.practice-log,.lesson-options{margin-top:15px}.practice-log{padding:0 20px}.lesson-options summary,.practice-log summary{list-style:none;cursor:pointer;gap:8px;padding:9px 0;color:#42665a;font-size:13px;font-weight:560;width:fit-content}.practice-log summary{font-size:14px;padding:15px 0;width:100%}
.practice-log summary::-webkit-details-marker,.lesson-options summary::-webkit-details-marker{display:none}.practice-log summary .glyph:last-child{margin-left:auto}
.practice-log[open] summary .glyph:last-child,.lesson-options[open] summary .glyph:last-child{transform:rotate(180deg)}.handbook .practice-log ol{padding:0 0 12px 22px}
.practice-log li{padding:6px 0}.practice-log li::marker{font-weight:650;color:#52816d}.practice-log small{color:var(--muted);font-size:12px;display:block}
.lesson-options .lesson-actions{padding-top:4px;gap:8px}.handbook .lesson-options button.ghost{font-size:13px;min-height:36px;padding:7px 11px;color:#81521c;background:#fffaf1;border-color:#e8d8bd}.handbook .lesson-options button.ghost:hover{background:#fbf0dc}
.lesson-index h2{font-size:16px;justify-content:space-between}.lesson-index h2 small{font-size:13px;color:var(--note);font-weight:500}.handbook .steps{list-style:none;padding:0;margin:17px 0 0}
.steps li{font-size:14px;position:relative;gap:13px;min-height:42px;color:#60736b}.steps li:before{content:"";width:1px;position:absolute;left:13px;top:calc(50% + 13px);height:17px;background:#d5e3da}.steps li:last-child:before{display:none}.steps .passed:before{background:#64a88d}
.steps .bullet{flex:none;position:relative;display:grid;place-items:center;font-size:12px;line-height:1;width:27px;height:27px;border-radius:50%;background:white;border:1px solid #d7e3db}
.steps [aria-current=step]{font-weight:650;color:#105d4b}.steps [aria-current=step] .bullet{background:#126752;color:white;border-color:#126752;box-shadow:0 0 0 4px #e4f1eb}
.steps .passed{color:#265e4d}.steps .passed .bullet{background:#e0f1e8;border-color:#deefe5;color:#176445}
.practice-footer{margin-top:14px;min-height:29px}.handbook .practice-footer p,.handbook .reminder{color:#526a60;font-size:13px;line-height:1.7}.handbook .reminder{margin-top:14px}
.handbook .practice-footer button,.handbook .practice-reset button,.handbook .subtle-link{padding:4px 3px;text-decoration:underline;text-decoration-color:#b2cdc0;text-underline-offset:4px;font-size:13px;background:none;color:#2b6856;border:0;min-height:32px;gap:6px}
.practice-reset{padding:12px 17px;border-radius:10px;background:#fff7e8;margin-top:10px}.practice-reset span{display:flex;gap:17px}
.handbook .practice-footer button:hover:not(:disabled),.handbook .practice-reset button:hover:not(:disabled),.handbook .subtle-link:hover:not(:disabled){color:#134837;box-shadow:none;background:#e8f1eb}
.handbook .mini-progress{width:100%;display:none;height:4px;gap:4px;margin:5px 0 15px}.mini-progress i{border-radius:3px;flex:1;background:#e0e9e3}.mini-progress i.past{background:#3c9170}.mini-progress i.now{background:#e8a75c}
.note-panel,.command-block{padding:24px 26px}.note-panel h2{gap:9px;font-size:22px}.note-panel>p{margin:7px 0 20px;color:#516a60;line-height:1.8}
.handbook .draft-field{display:grid;gap:7px;margin:17px 0;font-weight:600;font-size:14px;color:#24483e}
.handbook textarea{width:100%;resize:vertical;border:1px solid #ccdcd1;border-radius:11px;min-height:80px;background:#fbfcfa;padding:10px 13px;color:#163e35;font-size:14px;font-weight:400;line-height:1.75}
.handbook .draft-field textarea:focus{outline:3px solid #d2ebdd;border-color:#277455}.draft-actions{margin-top:18px}.handbook .draft-save{font-size:13px;color:#566e63;line-height:1.7;margin:14px 0 0}
.command-block h2{font-size:22px;margin-bottom:7px}.command-block details{border-top:1px solid #e2ebe5;margin-top:18px;padding-top:14px}
.command-block summary{font-weight:625;cursor:pointer;font-size:16px;color:#123f36}.command-block summary+p{margin-top:8px}.command-block p{line-height:1.85;color:#405e54}
.handbook .command-block pre{background:#f3f7f4;color:#20493e;margin-top:10px;white-space:pre-wrap;overflow-wrap:anywhere;border:0;border-radius:10px;padding:13px 16px;font-size:13px}.command-block .action-row{gap:10px;flex-wrap:wrap;margin-top:22px}
@media(max-width:1160px){.practice-card{padding:22px}.lesson-layout{gap:15px;grid-template-columns:minmax(0,1fr) 208px}.lesson-index{padding:19px}.handbook dl.facts{padding:4px 15px}.guide-cover>div{max-width:72%}}
@media(max-width:820px),(min-width:941px) and (max-width:1000px){.lesson-layout{grid-template-columns:minmax(0,1fr);gap:12px}.lesson-index{display:none}.handbook .mini-progress{display:flex}.tab-list{margin:15px 0 17px}.practice-card{padding:21px 23px}.guide-cover{min-height:140px;padding:19px 22px}.guide-cover p{font-size:13px}.guide-cover>div{max-width:75%}.guide-cover:before{background:linear-gradient(90deg,#f6f3e8 29%,#f6f3e8e0 56%,#f6f3e800 85%)}.handbook .practice-lead{margin-bottom:12px}}
@media(max-width:650px){.guide-cover{padding:16px 18px;min-height:128px;border-radius:15px}.guide-cover .landscape{height:100%;width:115%;right:-16%;bottom:-13%}.guide-cover:before{background:linear-gradient(90deg,#f6f3e8 21%,#f6f3e8ea 53%,#f6f3e816 98%),linear-gradient(180deg,#f6f3e875 0%,#f6f3e800 99%)}.guide-cover h1{font-size:24px}.guide-cover p{font-size:12px;line-height:1.7;text-wrap:pretty}.guide-cover>div{max-width:80%}.handbook .eyebrow{font-size:12px}.tab-list{justify-content:space-between;gap:5px;margin:10px 0 14px}.handbook .tab-list button{font-size:14px;gap:5px;padding:9px 2px 12px}
 .handbook .tab-list .glyph{width:15px;height:15px}.practice-card,.note-panel,.command-block{padding:17px;border-radius:14px}.practice-lead{gap:6px;font-size:12px}.lesson-step{font-size:12px;padding:3px 8px}
 .handbook .lesson-title{font-size:21px;line-height:1.5}.handbook .lede{font-size:14px;line-height:1.75}.handbook dl.facts{margin:15px 0;padding:5px 13px}.facts>div{grid-template-columns:4.6em minmax(0,1fr);gap:8px;padding:10px 0}
 .facts dt{font-size:12px;line-height:1.8}.facts dd{font-size:14px}.lesson-actions,.draft-actions{gap:8px}.lesson-actions button,.draft-actions button{flex:1 1 auto}
 .handbook .practice-footer p,.handbook .reminder,.handbook .draft-save{font-size:12px}.practice-footer{gap:4px;margin-top:10px}.practice-log{padding:0 15px;margin-top:12px}.practice-log summary{padding:13px 0}.practice-log li{font-size:13px}.handbook textarea{font-size:16px}.command-block h2,.note-panel h2{font-size:20px}.handbook .command-block pre{padding:11px;font-size:12px}
 .lesson-options{margin-top:9px}.lesson-options summary{min-height:40px}.command-block .action-link{width:100%;justify-content:center}.practice-reset{justify-content:flex-start;gap:4px}}
@media(max-width:380px){.guide-cover{padding:14px;min-height:122px}.guide-cover h1{font-size:21px}.guide-cover>div{max-width:83%}.handbook .tab-list .glyph{display:none}.practice-card,.note-panel,.command-block{padding:14px}.handbook .lesson-title{font-size:19px}.handbook .lede,.facts dd{font-size:13px}.facts>div{grid-template-columns:4.15em minmax(0,1fr);gap:6px}.handbook dl.facts{padding:3px 10px}.lesson-actions button{font-size:13px;padding:8px 11px}.lesson-options .lesson-actions button{flex-basis:100%}}
@media print{.tab-list,.practice-footer,.lesson-actions,.lesson-options,.lesson-index,.guide-cover .landscape,.draft-actions,.practice-reset,.command-block .action-row{display:none}.guide-cover,.practice-card,.command-block,.note-panel{padding:12px;border-radius:0}.guide-cover{min-height:0}.guide-cover>div{max-width:none}.lesson-layout{display:block}.facts>div,.practice-log li{break-inside:avoid}.lesson-title,.command-block summary{break-after:avoid}.command-block details::details-content{content-visibility:visible!important;display:block}}
`;

// The renderer only receives the fixed state returned by rehearsal(). Draft
// text and the contents of browser storage are never interpolated here.
function exercise(view, pictures) {
  const { step: s, log, steps } = view;
  const complete = !!view.receipt;
  const progress = steps.map((_, i) => '<i class="' + (complete || i < s.i - 1 ? 'past' : i === s.i - 1 ? 'now' : '') + '"></i>').join('');
  const nav = steps.map((name, i) => {
    const done = complete || i < s.i - 1;
    const now = !complete && i === s.i - 1;
    return `<li${now ? ' aria-current="step"' : ''}${done ? ' class="passed"' : ''}><span class="bullet">${done ? pictures.check : i + 1}</span>${name}</li>`;
  }).join('');
  const buttons = (items, secondary) => items.map((item, i) => {
    const ghost = secondary || i > 0;
    const arrow = !ghost && items.length === 1 ? pictures.arrow : '';
    return `<button type="button" data-choice="${item.action}"${ghost ? ' class="ghost"' : ''}>${item.title}${arrow}</button>`;
  }).join('');
  const records = log.length ? `<details class="practice-log"${complete ? ' open' : ''}>
    <summary>${pictures.list}本次演练记录 · ${log.length} 条${pictures.down}</summary>
    <ol>${log.map(r => '<li>' + r.label + '<small>' + r.context + '</small></li>').join('')}</ol></details>` : '';
  const choices = complete ? '<button type="button" data-new>' + pictures.again + '再练一次</button>' +
    '<button type="button" class="ghost" data-open="draft">整理我的需求</button>' : buttons(s.actions, false);
  return `<div class="lesson-layout"><div>
    <article class="practice-card ${s.tone}" data-screen="${view.screen}">
      <div class="practice-lead"><span class="lesson-step">第 ${s.i} / ${steps.length} 步 · ${steps[s.i-1]}</span><span>${s.who}</span></div>
      <div class="mini-progress" aria-hidden="true">${progress}</div>
      <h2 class="lesson-title" tabindex="-1">${s.name}</h2><p class="lede">${s.hint}</p>
      <dl class="facts">${s.entries.map(([key,value]) => '<div><dt>' + key + '</dt><dd>' + value + '</dd></div>').join('')}</dl>
      <div class="lesson-actions">${choices}</div>
      ${s.options.length ? '<details class="lesson-options"><summary>' + pictures.tune + '试试异常情况' + pictures.down + '</summary><div class="lesson-actions">' + buttons(s.options, true) + '</div></details>' : ''}
    </article>
    ${records}</div>
    <aside class="lesson-index" aria-label="演练步骤"><h2>演练进度<small>${s.i} / ${steps.length}</small></h2>
      <ol class="steps">${nav}</ol>
      <p class="reminder">全部为模拟数据。不会派发任务、消耗服务费用或写入签收簿。</p>
    </aside></div>`;
}

function mount(replay, content, pictures) {
  const find = q => document.querySelector(q);
  const all = q => [...document.querySelectorAll(q)];
  const root = find('#practice-area'), status = find('#lesson-status');
  const tabs = all('[role=tab]'), key = 'council-guide-demo-v1';
  const showTab = (name, focus = false) => {
    const index = tabs.findIndex(el => el.dataset.tab === name);
    if (index < 0) return;
    tabs.forEach((el, i) => {
      const selected = index === i;
      el.tabIndex = selected ? 0 : -1;
      el.setAttribute('aria-selected', String(selected));
      document.getElementById(el.getAttribute('aria-controls')).hidden = !selected;
    });
    if (focus) tabs[index].focus();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => showTab(tab.dataset.tab));
    tab.addEventListener('keydown', ev => {
      const target = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 };
      if (!Object.hasOwn(target, ev.key)) return;
      ev.preventDefault();
      const next = (target[ev.key] + tabs.length) % tabs.length;
      showTab(tabs[next].dataset.tab, true);
    });
  });
  let history = [], memory = true;
  const reset = find('#practice-reset'), restart = find('#restart');
  function paint(events, focus = true) {
    const view = replay(events);
    if (!view) {
      status.textContent = '本次记录太长或已失效，请重新开始演练。';
      return;
    }
    history = events;
    root.innerHTML = content(view, pictures);
    reset.hidden = true;
    restart.hidden = !events.length || !!view.receipt;
    try {
      if (history.length) sessionStorage.setItem(key, JSON.stringify(history));
      else sessionStorage.removeItem(key);
    } catch { memory = false; }
    status.textContent = memory ? '本标签页仅保留演练选项，刷新后可继续。' : '浏览器无法保留进度，刷新后将从头开始。';
    if (focus) {
      find('.lesson-title').focus({ preventScroll: true });
      const article = find('.practice-card');
      if (article.getBoundingClientRect().top < 0 || article.getBoundingClientRect().top > innerHeight * 0.34) {
        article.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    }
  }
  let valid = true;
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const saved = raw.length > 4096 ? null : JSON.parse(raw);
      if (Array.isArray(saved) && replay(saved)) history = saved;
      else valid = false;
    }
  } catch (e) { if (e.name === 'SyntaxError') valid = false; else memory = false; }
  paint(history, false);
  if (!valid) status.textContent = '旧的演练记录无法核实，已回到第一步。';
  else if (history.length && memory) status.textContent = '已恢复这个标签页上次的演练进度。';
  root.addEventListener('click', ev => {
    const el = ev.target.closest('button');
    if (!el || !root.contains(el) || ev.detail > 1) return;
    if (el.hasAttribute('data-new')) return paint([]);
    if (el.dataset.open) return showTab(el.dataset.open, true);
    if (el.dataset.choice) paint([...history, el.dataset.choice]);
  });
  restart.addEventListener('click', () => {
    reset.hidden = false; find('#keep-record').focus();
  });
  const cancel = () => { reset.hidden = true; restart.focus(); };
  find('#keep-record').addEventListener('click', cancel);
  find('#erase-record').addEventListener('click', () => paint([]));
  reset.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } });

  const fields = all('.draft-field textarea'), notice = find('#draft-notice');
  const draft = () => {
    const empty = fields.find(f => f.required && !f.value.trim());
    if (empty) {
      notice.textContent = '先写下问题和期望的交件。'; empty.focus(); return null;
    }
    const rows = fields.map(f => '【' + f.dataset.name + '】\n' + (f.value.trim() || '待补充'));
    return ['会商需求草稿', '尚未创建会场或派发任务。', ...rows].join('\n\n') + '\n';
  };
  find('#draft-save').addEventListener('click', () => {
    const value = draft(); if (!value) return;
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob(['\ufeff', value], { type: 'text/plain;charset=utf-8' }));
    a.href = url; a.download = '会商台-需求草稿.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    notice.textContent = '已请求保存 TXT 草稿，请在浏览器下载记录中核对。';
  });
  find('#draft-copy').addEventListener('click', async () => {
    const value = draft(); if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      notice.textContent = '已复制需求草稿。没有创建任务。';
    } catch {
      const text = find('#draft-manual');
      text.value = value; text.hidden = false; text.focus(); text.select();
      notice.textContent = '浏览器不允许自动复制。已选中草稿，请手动复制。';
    }
  });
  fields.forEach(field => field.addEventListener('input', () => {
    const manual = find('#draft-manual'); manual.value = ''; manual.hidden = true;
    notice.textContent = '草稿只留在当前页面。离开或刷新前请保存。';
  }));
}

const topics = [
  ['准备议题与材料', '在专用运行目录整理议题包、材料和席位映射。议题包写明问题、隐私级别、轮次、门槛和席位。在工作概览点「发起议会」，填写议题包路径，由本人核对冻结内容。下载的需求草稿供整理思路，不能直接用作议题包。', 'packet.md'],
  ['核对通过的决定', '第一轮各自回答，第二轮比较候选与计票。独立审核通过后保留终稿，再把有效的决定关联项目。旧决定已被取代时，不要继续用它派发。', 'council project --help'],
  ['由项目生成任务卡', '先在项目内写好任务、负责人和验收条件。示例中的 spring-guide、T01、W02 和模板文件名都要按现场替换。预览不派发，核清材料、执行席、费用上限和验收命令后，由非起草人核卡。', 'council task from-project --project spring-guide --task T01 --card 模板.json --root .\ncouncil task preview --id W02 --root .'],
  ['选择执行方式', '只有已明确选择 demo 的卡可以使用 --demo，演练交件不能正式入档。手工交件按卡内要求准备。实际服务另需线路和费用授权。发送结果不明时保留尝试号和服务记录，先核对账单，禁止直接重发。', 'council task show --root . --id W02'],
  ['核对收件与验收', '收件只登记本次文件。验收前看清各条命令的用途。脚本每次都要单独审批。命令退出码不为零会退回原卡，修订后用新卡号。若是执行中断等已登记的失败，同一张卡累计两次会锁定。', 'council task trace --root . --id W02'],
  ['复核原件和未决项', '另一位复核人打开候选，核对 ZIP、清单、结论、引用位置与未知项。终端的 --html 会输出含正文的本机阅读副本。共享电脑请勿开启 --show-candidates。', 'council task candidate --root . --id W02'],
  ['由 验收人 最终决定', '在终端预览原件、项目任务、交付编号和版本。验收人 亲自确认放行或退回。退回后保留原卡，用修订卡重新提交。这里的 1.0.0 仅为版本示例。', 'council task delivery --root . --id W02 --dl-version 1.0.0'],
  ['复查交付和中断', '放行后核对原交件、项目登记和回执。中断时先用 trace 看提示，确认原进程已停止、原件与批准一致，再只补缺失的步骤。项目签收、证书、安装和发布另行处理。', 'council task receipt --root . --id W02'],
];
const draftFields = [
  ['要解决的问题', '例如，流传着两个版本的手册，读者如何辨认？'],
  ['期望的交件', '希望收到什么文件？满足哪些条件才算完成？'],
  ['可用材料', '列出允许使用的材料名称、版本和范围。'],
  ['待确认点', '列出信息缺口和需要人来决定的事项。'],
];

export function guidePage(base, { sample = false } = {}) {
  const tabs = [['learn', 'book', '跟着练习'], ['draft', 'sign', '需求草稿'], ['real', 'list', '实际操作']];
  const pictures = Object.fromEntries(['arrow', 'list', 'tune', 'down', 'again', 'check'].map(name => [name, icon(name, 16)]));
  const progress = exercise(rehearsal(), pictures);
  const panel = id => `role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}"`;
  const tab = ([id, glyph, name], i) => `<button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-tab="${id}">${icon(glyph, 17)}${name}</button>`;
  const input = ([key, example], i) => `<label class="draft-field"><span>${key}${i < 2 ? '（必填）' : ''}</span>
    <textarea data-name="${key}" rows="2" maxlength="4000" placeholder="${example}" autocomplete="off" spellcheck="false"${i < 2 ? ' required' : ''}></textarea></label>`;
  const commands = topics.map(([name, body, code], i) =>
    `<details${i === 0 ? ' open' : ''}><summary>${i + 1}　${name}</summary><p>${body}</p><pre>${esc(code)}</pre></details>`).join('');
  const script = `<script>(${mount.toString()})(${rehearsal.toString()},${exercise.toString()},${JSON.stringify(pictures).replaceAll('<', '\\u003c')});</script>`;
  return deskPage('使用指南', `<div class="handbook">
  <div class="guide-cover">${landscape}<div><span class="eyebrow">${icon('book',16)}新手指南</span>
    <h1>从需求到交付</h1><p>用一份示例手册，离线练习完整流程。</p></div></div>
  <div class="tab-list" role="tablist" aria-label="使用指南">${tabs.map(tab).join('')}</div>
  <noscript>交互演练需要启用浏览器脚本。阅读下方的实际操作说明不需要脚本。</noscript>
  <div ${panel('learn')}>
    <div id="practice-area">${progress}</div>
    <div class="practice-footer"><p id="lesson-status" role="status"></p>
      <button type="button" id="restart" hidden>${pictures.again}重新练习</button></div>
    <div class="practice-reset" id="practice-reset" hidden><b>清除本次演练记录？</b>
      <span><button type="button" id="keep-record">继续当前练习</button><button type="button" id="erase-record">重新开始</button></span></div>
  </div>
  <div ${panel('draft')} hidden><section class="note-panel">
    <h2>${icon('sign',21)}整理自己的需求</h2><p>这是一张独立的草稿纸。只在此页编辑，不发送、不建卡。请勿填写凭据或敏感正文。</p>
    ${draftFields.map(input).join('')}
    <div class="draft-actions"><button type="button" id="draft-save">${icon('download',17)}保存 TXT 草稿</button><button type="button" id="draft-copy" class="ghost">${icon('copy',17)}复制草稿</button></div>
    <p id="draft-notice" class="draft-save" role="status">草稿只留在当前页面。离开或刷新前请保存。</p>
    <textarea id="draft-manual" rows="8" aria-label="可复制的需求草稿" readonly hidden></textarea>
  </section></div>
  <div ${panel('real')} class="real-steps" hidden><section class="command-block">
    <h2>在实际项目里操作</h2><p>这里的命令只供查阅。请在正确的运行目录执行，先替换示例编号和路径。未安装时，可用 node 加本机 council.mjs 的完整路径替换开头的 council。</p>
    ${commands}
    <div class="action-row"><a class="action-link" href="/tasks">查看任务追踪${pictures.arrow}</a><a class="action-link ghost" href="/">回到工作概览</a></div>
  </section></div>
  </div><noscript><style>.handbook .real-steps[hidden]{display:block!important}.lesson-actions,.tab-list{display:none}</style></noscript>${script}`,
  { section: 'book', base, extra: css, sample });
}
