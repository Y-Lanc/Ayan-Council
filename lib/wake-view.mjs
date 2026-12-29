// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
import { deskPage, escapeText as esc } from './desk-shell.mjs';
import { icon } from './desk-art.mjs';
import { isWithinWindow } from './wake.mjs';

const messages = {
  conflict:'文件路径重合，请核对本侧、对侧和设置文件的路径。',
  disabled:'没有指定信号目录。',
  invalid:'原文件需核对，请先保留原件并检查内容。',
  fields:'请检查侧别、原因长度、时段和间隔。',
  changed:'页面打开后文件已变化，请按当前页面重新核对。',
  failed:'保存没有完成，请核对目录、写入权限与文件占用情况。',
};
const revision = part => `<input type="hidden" name="revision" value="${esc(part.revision)}">`;
const target = file => `<details class="wk-file"><summary>文件位置</summary><code>${esc(file)}</code></details>`;
const pill = (text, tone = '') => `<span class="wk-pill ${tone}">${esc(text)}</span>`;
const head = (symbol, title, status) => `<div class="wk-header"><h2>${icon(symbol,20)}${title}</h2>${status}</div>`;

function feedback(query, board) {
  const issue = query.get('issue');
  if (Object.hasOwn(messages, issue)) return `<p class="wk-notice warn" role="alert">未写入。${messages[issue]}</p>`;
  const type = query.get('saved');
  if (!['self','peer','settings'].includes(type) || !board?.[type]) return '';
  const part = board[type];
  if (part.status !== 'present' || query.get('ref') !== part.revision) {
    return '<p class="wk-notice" role="status">当前文件与上次操作的记录不一致，请按下面的状态核对。</p>';
  }
  const ok = type === 'settings' ? '设置已保存。请另行确认监听程序是否采用。'
    : (type === 'peer' ? '对侧' : '本侧')+'信号文件已写入。是否执行请向监听方核实。';
  return `<p class="wk-notice good" role="status">${ok}</p>`;
}

function signalCard(role, part, sample) {
  const title = role === 'self' ? '本侧' : '对侧';
  const symbol = role === 'self' ? 'monitor' : 'meeting';
  const { status, data } = part;
  const active = status === 'present', invalid = status === 'invalid';
  const state = invalid ? pill('信号文件需核对','warn') : active ? pill('文件仍在','pending') : pill('未见信号文件');
  let info = '可能还未写入，也可能已被移走。';
  if (invalid) info = '请核对文件位置、格式、时间和侧别，本页已暂停写入这份文件。';
  if (active) {
    const when = new Date(data.at).toLocaleString('zh-CN', { hour12:false });
    info = `<time datetime="${esc(data.at)}">${esc(when)}</time> · ${esc(data.by)}
      <strong>${esc(data.note || '没有附加说明')}</strong>`;
  }
  const action = active ? '替换'+title+'信号' : '叫醒'+title;
  const form = invalid || sample ? '' : `<form method="post" action="/wake/action" class="wk-send">
    <input type="hidden" name="side" value="${role}">${revision(part)}
    <label for="note-${role}">叫醒${title}的原因 <span>选填，最多 500 字</span></label>
    <div><input id="note-${role}" name="note" maxlength="500" autocomplete="off" placeholder="说明需要处理的事">
      <button type="submit" class="${active ? 'wk-replace' : ''}">${action}</button></div>
    ${active ? '<p>提交会替换上方尚在目录中的信号。</p>' : ''}
  </form>`;
  return `<section class="wk-card">${head(symbol,title,state)}<div class="wk-info">${info}</div>
    ${target(part.file)}${form}</section>`;
}

function hours(st) {
  const { weekdayStart:a, weekdayEnd:b } = st;
  return a === b ? '工作日全天' : '工作日 '+a+':00–'+(a>b ? '次日 ' : '')+b+':00';
}
const toggle = (name,label,value) => `<label class="wk-check">
    <input type="checkbox" name="${name}" value="1"${value ? ' checked' : ''}>${label}</label>`;
const field = (label,name,value,min,max) => `<label>${label}
    <input name="${name}" type="number" inputmode="numeric" required min="${min}" max="${max}" value="${value}"></label>`;

function schedule(part, sample) {
  if (part.status === 'invalid') {
    return `<section class="wk-card wk-schedule">${head('tune','叫醒设置',pill('设置文件需核对','warn'))}
      <p>无法按现有格式读取，原设置保留。请检查文件内容后再保存。</p>${target(part.file)}</section>`;
  }
  const st = part.data;
  const allowed = isWithinWindow(st);
  const summary = sample ? pill('示例设置') : !st.enabled ? pill('总开关已关') :
    allowed ? pill('当前在时间窗内','good') : pill('当前在时间窗外');
  const form = sample ? '' : `<form method="post" action="/wake/settings" class="wk-form">${revision(part)}
      <div class="wk-switches">${toggle('enabled','总开关',st.enabled)}${toggle('weekend','周末全天',st.weekend)}</div>
      <div class="wk-grid">${field('开始时刻（0–23 点）','weekdayStart',st.weekdayStart,0,23)}
        ${field('结束时刻（0–23 点）','weekdayEnd',st.weekdayEnd,0,23)}
        ${field('轮询间隔（30–3600 秒）','intervalSec',st.intervalSec,30,3600)}</div>
      <p>按本机时间计算。包含开始时刻，不含结束时刻。结束早于开始则跨午夜，两者相同则全天开放。</p>
      <div class="wk-submit">${target(part.file)}<button type="submit">保存设置</button></div>
    </form>`;
  return `<section class="wk-card wk-schedule">${head('tune','叫醒设置',summary)}
    <p class="wk-plan">${part.status === 'absent' ? '默认值 · ' : ''}${hours(st)} · 周末${st.weekend ? '全天' : '同工作日'} · 间隔 ${st.intervalSec} 秒</p>
    <p>总开关和时段用于自动轮询。手动写信号不受时段限制，实际响应时间取决于监听方。</p>${form}</section>`;
}

const setup = `<section class="wk-card wk-setup">${head('wake','信号目录',pill('未启用'))}
  <p>本次启动没有指定信号目录。需要使用时，在程序目录中打开终端，把下方示例路径换成约定的目录。</p>
  <pre><code>node .\\council.mjs serve --root "扫描根" --wake-dir "信号目录" --port 0</code></pre>
  <p>默认使用 wake-manual.json 和 wake-manual-peer.json。若对侧另有文件，用 <code>--wake-peer-file</code> 指定。两侧的监听程序均需另行配置。</p>
  <a href="/guide">查看使用指南 ${icon('arrow',16)}</a></section>`;
export function wakeLayout(base, board, { query = new URLSearchParams(), sample = false } = {}) {
  const intro = sample ? '离线示例。这里不会写入信号或启动监听程序。'
    : '这里只写信号文件。监听程序是否在线、有没有执行，需要另外确认。';
  let content = setup;
  if (board?.conflict) content = '<p class="wk-notice warn">'+messages.conflict+'</p>';
  else if (board) content = `<div class="wk-sides">${signalCard('self',board.self,sample)}${signalCard('peer',board.peer,sample)}</div>
    ${schedule(board.settings,sample)}`;
  const body = `<div class="wk-area"><div class="wk-top"><div><h1>叫醒</h1><p>${intro}</p></div>
    ${board && !sample ? '<a href="/wake">'+icon('again',16)+'重新查看</a>' : ''}</div>
    ${feedback(query,board)}${content}</div>`;
  return deskPage('叫醒', body, { base, extra:wakeCss, sample });
}

const wakeCss = `
.wk-area{--wk-dim:#526961;display:grid;gap:20px;overflow-wrap:anywhere;grid-template-columns:minmax(0,1fr)}
.wk-area p,.wk-info,.wk-file{color:var(--wk-dim);font-size:14px;line-height:1.8;margin:0}
.wk-top,.wk-header,.wk-header h2,.wk-top a,.wk-setup a,.wk-switches,.wk-submit,.wk-check,.wk-send>div{display:flex;align-items:center}
.wk-top,.wk-header,.wk-submit{flex-wrap:wrap;gap:10px 16px;justify-content:space-between}
.wk-top{margin:20px 0 6px}.wk-top h1{font-size:30px;line-height:1.35;margin:0 0 5px}
.wk-top a,.wk-setup a{gap:7px;font-size:14px;font-weight:600;min-height:42px}
.wk-top a{padding:8px 14px;border:1px solid #cadfd5;border-radius:10px;background:white}
.wk-setup a{width:fit-content;margin-top:14px}
.wk-setup pre{padding:16px;margin:20px 0;background:#133f38;color:#f6f9eb;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere}
.wk-setup code,.wk-file code{font-size:13px}
.wk-sides{display:grid;gap:18px;grid-template-columns:repeat(2,minmax(0,1fr))}
.wk-card{border-radius:18px;padding:24px;background:#fff;border:1px solid var(--line);display:flex;flex-direction:column;align-items:stretch}
.wk-header{margin-bottom:16px}.wk-header h2{font-size:19px;margin:0;gap:9px;color:#123d34;line-height:1.4}
.wk-header h2 svg,.wk-file summary{color:var(--brand)}
.wk-pill{display:inline-block;padding:4px 10px;border-radius:8px;font-weight:550;font-size:12px;line-height:1.6;color:#455d57;background:#eff3f1}
.wk-pill.good,.wk-area p.wk-notice.good{color:#145b45;background:#e0f2e8}
.wk-pill.pending{color:#855214;background:#fff1d6}
.wk-pill.warn,.wk-area p.wk-notice.warn{color:#923727;background:#fff1eb}
.wk-area p.wk-notice{padding:14px 17px;border-radius:12px;background:#e6efec;color:#164b41}
.wk-info strong{display:block;margin-top:3px;font-weight:500;color:var(--ink);white-space:pre-wrap}
.wk-file{margin:6px 0 0}.wk-file summary{padding:7px 0;line-height:1.6;font-size:13px;font-weight:550;width:fit-content}
.wk-file code{overflow-wrap:anywhere;display:block;line-height:1.6;background:#f3f7f4;padding:9px 12px;border-radius:9px;margin-bottom:6px}
.wk-area form{display:grid;gap:11px;padding-top:19px;border-top:1px solid var(--line);margin-top:14px}
.wk-area label{font-size:14px;line-height:1.6;font-weight:550;color:#23493f;min-width:0}
.wk-area input:not([type=checkbox]){min-width:0;width:100%;font-size:14px;background:#fafcfb;border-color:#c5d4ce;min-height:43px}
.wk-area input:focus{background:white}
.wk-area input[type=checkbox]{min-height:0;width:18px;height:18px;margin:0;accent-color:var(--brand);flex-shrink:0}
.wk-area button{background:var(--brand);color:white;border-radius:10px;min-height:43px;border:none;padding:10px 18px;font-size:14px;cursor:pointer;flex:none}
.wk-area button.wk-replace{color:#704107;background:#fff0d0}
.wk-area button:hover{background:#0a4b3e;color:white}
.wk-area .wk-send{margin-top:auto;position:relative;border:0;padding-top:31px}
.wk-send:before{content:"";position:absolute;top:14px;left:0;right:0;height:1px;background:var(--line)}
.wk-send>div{gap:10px}.wk-area .wk-send span,.wk-area .wk-send p{font-size:12px;color:var(--wk-dim);font-weight:400}
.wk-area .wk-plan{font-size:15px;font-weight:600;margin-bottom:5px;color:#20473e}
.wk-switches{gap:8px 32px;flex-wrap:wrap}
.wk-check{gap:9px;font-weight:550;cursor:pointer;min-height:36px}
.wk-grid{display:grid;gap:14px;grid-template-columns:repeat(3,minmax(0,1fr))}
.wk-grid input{display:block;margin-top:6px;font-variant-numeric:tabular-nums}
.wk-area .wk-submit{align-items:start;gap:15px;padding-top:4px}
.wk-submit .wk-file{flex:1 1 180px;margin:0;min-width:0}
@media(max-width:1100px) and (min-width:941px),(max-width:830px){.wk-sides{grid-template-columns:minmax(0,1fr)}}
@media(max-width:680px){.wk-area{gap:15px}.wk-sides{gap:15px}.wk-top{margin:8px 0 3px}.wk-top h1{font-size:25px}
.wk-card{padding:18px;border-radius:16px}.wk-header{margin-bottom:11px}.wk-header h2{font-size:17px}
.wk-area p,.wk-info{font-size:13px}.wk-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.wk-grid label:last-child{grid-column:1/-1}.wk-switches{gap:5px 20px}
.wk-area .wk-plan{font-size:14px}.wk-area label{font-size:13px}.wk-area input:not([type=checkbox]){font-size:16px}
.wk-area button{padding-inline:14px}.wk-submit .wk-file{flex-basis:140px}.wk-submit .wk-file[open]{flex-basis:100%}}
@media(max-width:470px){.wk-send>div{display:grid;grid-template-columns:minmax(0,1fr)}}
@media(max-width:375px){.wk-grid{grid-template-columns:minmax(0,1fr)}.wk-card{padding:15px}.wk-area .wk-submit{gap:9px}}
@media print{.wk-area form,.wk-top a{display:none}.wk-card{break-inside:avoid}}
`;
