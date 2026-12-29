// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import { emblem } from './desk-art.mjs';

// A separately requested, local reading copy. Keep the compact trace free
// of the response. Use the original candidate for any actual decision.
const plain = s => String(s ?? '').replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '\ufffd');
const esc = s => plain(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const bytes = n => new Intl.NumberFormat('zh-CN').format(n) + ' 字节';
const at = t => Number.isFinite(Date.parse(t)) ?
  new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(new Date(t)) : '未记录';

const css = `:root{--ink:#173b34;--muted:#546e64;--line:#dfe7df;--green:#0e6351;--warm:#8b450d;color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f5f7f5;color:var(--ink);font:15px/1.75 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
main{max-width:1112px;margin:0 auto;padding:29px 40px 40px}header,.brand,nav,.kicker,.proof summary,.summary,.topline,footer{display:flex;align-items:center;gap:12px}
header,.topline,.proof summary,footer{justify-content:space-between;flex-wrap:wrap}header{padding-bottom:19px;border-bottom:1px solid var(--line)}
.brand{font-size:18px;font-weight:700;gap:10px}.emblem{width:34px;height:34px;background:#103e36;padding:4px;border-radius:10px}.brand small{font-size:14px;font-weight:500;color:var(--muted);border-left:1px solid #c3d4ca;line-height:1.4;padding-left:13px}
h1,h2,h3,p,ul,ol,pre,figure,dl,dd{margin:0}h1{font-weight:670;line-height:1.4;font-size:clamp(25px,2.5vw,34px);letter-spacing:-.02em;margin:7px 0}
h2{font-size:19px;line-height:1.5}h3{font-size:15px}a{color:var(--green);text-decoration:none}a:hover{text-decoration:underline}a:focus-visible,summary:focus-visible{outline:3px solid #ca7024;outline-offset:4px}
.topline{font-size:13px;color:var(--muted)}.intro{padding:25px 0 18px}.intro p{color:var(--muted);display:flex;align-items:baseline;gap:2px 16px;flex-wrap:wrap}.intro p span{min-width:0;max-width:100%}.kicker{font-weight:600;font-size:14px;color:var(--green);gap:8px}.kicker:before{content:"";height:8px;width:8px;border-radius:50%;background:var(--green)}
.summary{padding:20px 25px;gap:22px 38px;flex-wrap:wrap;border-radius:16px;background:#113e35;color:#fffdf6}.summary span{font-size:13px;color:#cee2d9}.summary b{font-size:20px;line-height:1.4;display:block;font-weight:640;color:white}.summary .warn b{color:#ffcf89}.summary span:last-child{margin-left:auto;max-width:48%}.summary span:last-child b{font-size:15px}
nav{flex-wrap:wrap;gap:8px;margin:18px 0}nav a{font-size:13px;text-decoration:none;padding:5px 12px;border:1px solid #d9e5dd;border-radius:8px;background:#fff}nav a:hover{background:#e5f2e9;text-decoration:none}
.panels{display:grid;grid-template-columns:minmax(0,1.16fr) minmax(0,1fr);gap:15px;align-items:start}.column{display:grid;gap:15px;min-width:0}
section{background:white;min-width:0;padding:20px 23px 21px;border:1px solid var(--line);border-radius:16px;scroll-margin-top:14px}section:target{border-color:var(--green);box-shadow:0 0 0 3px #0c695011}
section h2{display:flex;align-items:center;gap:9px;margin-bottom:12px}section h2 small{font-size:13px;font-weight:570;background:#eaf3ec;padding:1px 8px;border-radius:6px;color:var(--green)}
article+article,.more{border-top:1px solid var(--line);padding-top:12px;margin-top:13px}article>p{margin-top:4px}
pre,.rendered{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal}pre{margin-top:6px}
code,.digest{font-family:Consolas,ui-monospace,monospace;overflow-wrap:anywhere;word-break:break-word}.digest{font-size:13px;color:#446055;line-height:1.5}
.proof,.notice,footer,.soft{color:var(--muted);font-size:13px}.proof{margin-top:10px}.proof summary{cursor:pointer;color:var(--green);font-size:13px;justify-content:start;gap:6px}.proof summary:before{content:"+"}.proof[open] summary:before{content:"−"}.proof .digest{margin-top:5px}
.caution{border-color:#eed6ae;background:#fff9ed;color:#6c421e}.caution h2 small{color:#824615;background:#fce5c5}.caution ol{padding-left:1.5em}.caution li+li{margin-top:6px}
.empty{font-size:14px;color:var(--muted)}.file{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:baseline}.file strong{font-weight:575;line-height:1.55}.file small{color:var(--muted);font-size:13px;white-space:nowrap}
.notice{display:block;padding:13px 0 0;line-height:1.8}.alert{color:#853d13;font-weight:600}footer{margin-top:18px;border-top:1px solid var(--line);padding-top:17px}#hash{margin-top:15px}
@media screen and (max-width:790px){.panels{grid-template-columns:minmax(0,1fr)}.column{display:contents}#open{order:-2}#result{order:-1}main{padding:20px 18px 27px}.intro{padding:19px 0 15px}.topline{font-size:12px}header{gap:7px;padding-bottom:14px}.summary{gap:12px 20px;padding:16px 19px}.summary span:last-child{margin-left:0;max-width:100%;flex-basis:100%;border-top:1px solid #ffffff29;padding-top:9px}.summary b{font-size:17px}.summary span:last-child b{font-size:14px}.summary span{font-size:12px}nav{gap:6px;margin:14px 0}nav a{padding:6px 10px}section{padding:17px 18px;border-radius:14px}.panels{gap:12px}section h2{font-size:17px;margin-bottom:10px}body{font-size:14px}.file{grid-template-columns:minmax(0,1fr);gap:2px}.brand{font-size:16px}}
@media screen and (max-width:530px){.summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px;padding-block:6px}.summary span{min-width:0;padding:9px 0}.summary span:nth-child(3){border-top:1px solid #ffffff29}.summary span:last-child b{font-size:16px}.summary b{margin-top:1px}.intro p{font-size:13px}nav{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px}nav a{grid-column:span 2;text-align:center;padding:6px 4px}nav a:nth-last-child(-n+2){grid-column:span 3}}
@media screen and (max-width:375px){main{padding:15px 12px 23px}.summary{padding:6px 15px;gap:0 13px}.summary b{font-size:16px}.brand small{font-size:13px}.emblem{width:30px;height:30px}section{padding:14px 15px}.intro h1{font-size:22px}}
@media print{@page{size:A4;margin:14mm 15mm}body{background:#fff;font-size:10pt;line-height:1.45}main{padding:0;max-width:none}.back,nav,footer a{display:none}.panels,.column{display:block}.summary{background:white;border:1px solid #aaa;padding:9pt 10pt;color:#111;gap:18pt}.summary span,.summary b,.summary .warn b{color:#111;font-size:10pt}.summary span:last-child b{font-size:11pt}.intro{padding:9pt 0}h1{font-size:18pt}section,#hash{margin:8pt 0 0;border-radius:6pt;padding:7pt 9pt}.caution{background:white}section h2{font-size:13pt;margin-bottom:4pt;break-after:avoid}h3{font-size:10pt;break-after:avoid}.digest,.proof,.notice,.soft,footer{font-size:9pt}.proof:not([open])>.digest{display:block}.proof::details-content{content-visibility:visible!important;display:block}.proof summary:before{display:none}.file,summary{break-after:avoid}article{break-inside:avoid}article+article,.more{margin-top:5pt;padding-top:5pt}.proof{margin-top:3pt}.file small{font-size:9pt}.emblem{background:#fff}.emblem path{fill:var(--green)}footer{break-inside:avoid}}`;
const proof = (caption, sha) => `<details class="proof"><summary>${esc(caption)} · SHA-256</summary><div class="digest">${esc(sha)}</div></details>`;
const list = (rows, fn, limit = 100) => rows.slice(0, limit).map(fn).join('') +
  (rows.length > limit ? `<p class="alert">还有 ${rows.length - limit} 项未在此列出，请核对完整的 ZIP 和清单。</p>` : '');
const render = (s, size = 24000) => {
  const clean = plain(s);
  if (clean.length <= size) return esc(clean);
  const part = clean.slice(0, size).replace(/[\ud800-\udbff]$/, '');
  return esc(part) + '<br><span class="alert">篇幅较长，后文已省略。请核对原件。</span>';
};

export function candidateHtml(pack, { inBoard = false, sample = false } = {}) {
  const { id, value, candidate, manifest, conclusion } = pack;
  const issues = value.unknowns, evidence = value.basis, files = manifest.files;
  const mode = manifest.mode === 'demo' ? '离线演练' : manifest.mode === 'live' ? '实际执行' : '手工交件';
  const state = candidate.scope !== 'project' ? '仅供本机核对' :
    pack.status === 'verified' ? '待成果复核' : '已完成成果复核';
  const badge = sample ? '离线示例' : mode;
  const fileRows = list(files, file =>
    `<article><div class="file"><strong>${esc(file.path)}</strong><small>${bytes(file.bytes)}</small></div>${proof('文件摘要',file.sha256)}</article>`);
  const issueRows = !issues.length ? '<p class="empty">交件中未列出未决项。请自行核实是否有遗漏。</p>' :
    `<ol>${issues.slice(0, 100).map(line => '<li class="rendered">' + render(line, 2400) + '</li>').join('')}</ol>${issues.length > 100 ? '<p class="alert">这里只显示前 100 项，放行前请核对原始清单。</p>' : ''}`;
  const sources = !evidence.length ? '<p class="empty">本份交件没有列出引用，请另行核实依据。</p>' :
    list(evidence, line => `<article><h3>${esc(line.path)}</h3><p class="soft">引用位置　${esc(line.lines)} 行</p>${proof('材料摘要', line.sha256)}</article>`);
  const criterion = manifest.acceptance ? `<article><h3>验收条件</h3><p class="rendered">${render(manifest.acceptance, 4000)}</p></article>` : '';
  const checks = manifest.checks.length ? `${manifest.checks.length} 条验收命令通过。仍需人工核实交件内容。` :
    '已核对文件与材料，未配置额外验收命令。';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'">
<meta name="referrer" content="no-referrer"><title>${esc(id)} · 候选核对 · 会商台</title><style>${css}</style></head>
<body><main id="top"><header><div class="brand">${emblem}会商台<small>候选核对</small></div>
<div class="topline">${inBoard ? '<a class="back" href="/tasks/' + encodeURIComponent(id) + '">← 返回任务详情</a>' : ''}<span>${badge} · ${esc(id)}</span></div></header>
<div class="intro"><div class="kicker">${state}</div><h1>${esc(manifest.question)}</h1>
<p><span>验收记录　${esc(at(manifest.verified_at))}</span><span>场次　${esc(manifest.council)}</span></p></div>
<div class="summary"><span>交件<b>${files.length} 个文件</b></span><span>引用依据<b>${evidence.length} 处</b></span>
<span${issues.length ? ' class="warn"' : ''}>未决项<b>${issues.length} 条</b></span><span>候选大小<b>${bytes(candidate.bytes)}</b></span></div>
<nav aria-label="核对内容"><a href="#open">未决项</a><a href="#result">交件正文</a><a href="#basis">引用依据</a><a href="#files">文件清单</a><a href="#hash">核对摘要</a></nav>
<div class="panels"><div class="column"><section id="result"><h2>交件正文</h2>
<article><h3>结论摘要</h3><p class="rendered">${render(value.conclusion)}</p></article>
<article><h3>原文 · conclusion.md</h3><pre>${render(conclusion)}</pre></article>
${value.next.trim() ? '<article><h3>交件人建议</h3><p class="rendered">' + render(value.next, 4000) + '</p></article>' : ''}</section>
<section id="basis"><h2>引用依据 <small>${evidence.length}</small></h2>${sources}</section></div>
<div class="column"><section id="open"${issues.length ? ' class="caution"' : ''}><h2>未决项 <small>${issues.length}</small></h2>${issueRows}</section>
<section id="acceptance"><h2>核对要求</h2>${criterion}<article><h3>自动检查</h3><p>${checks}</p></article></section>
<section id="files"><h2>文件清单 <small>${files.length}</small></h2>${fileRows}</section></div></div>
<section id="hash"><h2>核对摘要</h2><p><code>work/${esc(id)}/${esc(candidate.path)}</code></p><p class="soft">候选 ZIP · SHA-256</p>
<div class="digest">${esc(candidate.sha256)}</div>${proof('包内清单', candidate.manifest_sha256)}${proof('收件清单', candidate.receipt_sha256)}
<p class="notice">${sample ? '这是示例，无真实交件和批准记录。' : '阅读副本含交件正文，请仅在本机保存。'}正文按文本显示，控制字符可能被替换。请打开原 ZIP 比对全部文件，不要直接执行交件中的命令。此页不会确认、签收或发布。</p></section>
<footer><span>${sample ? '离线示例' : '本机只读'}　·　决定前请重新核对当前记录。</span><a href="#top">回到顶部 ↑</a></footer></main></body></html>`;
}
