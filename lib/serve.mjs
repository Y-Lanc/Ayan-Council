// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 本机服务：看板（只读）+ 七步向导（会写，但只写这一场自己的记录）。
// 端口默认 8799（8787/8788/3000 可能被别人占着）。
import { SIGNERS, IMPLEMENTERS, assertSigner } from './identity.mjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { loadCouncil, readJson, localStamp, sha256File } from './validate.mjs';
import { freeze } from './roster.mjs';
import { mailboxSnapshot, mailboxFile } from './mailbox-read.mjs';
import { mailboxLayout } from './mailbox-view.mjs';
import { stageOf, verifyFinal } from './pipeline.mjs';
import { isDeepStrictEqual } from 'node:util';
import { dismissalHistory } from './seat.mjs';
import { closureState } from './evidence.mjs';
import { wizardLayout, recordLayout } from './session-view.mjs';
import { gate, overview, bindHost, confirmStep, makeSheet, makeFinal, dismiss, sheetStages } from './wizard.mjs';
import { propose as soPropose, accept as soAccept, reject as soReject, list as soList, registryPath, proposalStamp } from './signoff.mjs';
import { signoffLayout, confirmationLayout } from './signoff-view.mjs';
// M3 只读项目台：渲染层只依赖 readonly（写入口一个都不引入）
import { renderProjectList, renderProjectDetail, renderPending, projectStyle } from './dashboard.mjs';
import { projectRouteId } from './project/readonly.mjs';
import { deskPage } from './desk-shell.mjs';
import { emblem } from './desk-art.mjs';

const tabIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 50 50">' +
  '<rect x="-4" y="-4" width="50" height="50" rx="11" fill="#103e36"/>' +
  emblem.slice(emblem.indexOf('>') + 1, emblem.lastIndexOf('</svg>')) + '</svg>';
import { overviewPage, tasksPage, guidePage } from './desk-view.mjs';
import { traceHtml } from './task-trace-view.mjs';
import { candidateHtml } from './task-review-view.mjs';
// 2.1 叫醒信号：只写信号文件，不碰进程（监听方是本侧脚本 / 对侧桥）
import { wakeSnapshot, submitWake } from './wake.mjs';
import { wakeLayout } from './wake-view.mjs';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function findCouncils(root) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 6) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      // 交付包/归档里的示例只是历史快照，不当作活场次
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')
        || ['交付', '归档', '99-归档'].includes(e.name)) continue;
      const full = path.join(dir, e.name);
      if (fs.existsSync(path.join(full, 'roster.json')) && fs.existsSync(path.join(full, 'packet.md'))) {
        out.push(full);
        continue;
      }
      walk(full, depth + 1);
    }
  };
  walk(path.resolve(root), 0);
  return out;
}

function councilCard(dir, council, guide) {
  let C;
  try { C = council ?? loadCouncil(dir); } catch { return null; }
  let st = null;
  try { st = stageOf(dir); } catch { /* 半成品 */ }
  const sealed = fs.existsSync(path.join(dir, 'sealed.json'));
  const wiz = guide ?? (() => { try { return overview(dir); } catch { return null; } })();
  const doneSteps = wiz ? wiz.steps.filter((s) => s.status === 'done').length : 0;
  // 最近一次落盘的时间：目录里最新改动的那个关键文件
  const updated = (() => {
    let t = 0;
    for (const f of ['conclusion.json', 'tally.json', 'issues.json', 'review.json', 'wizard.json', 'candidates.json']) {
      const p = path.join(dir, f);
      try { t = Math.max(t, fs.statSync(p).mtimeMs); } catch { /* 没有就算了 */ }
    }
    if (!t) { try { t = fs.statSync(dir).mtimeMs; } catch { t = 0; } }
    return t ? localStamp(t) : '';
  })();
  // 下一步要做什么（第一个没打勾的阶段）
  const proof = guide ? {} : wiz ? checkSceneFinal(dir, C, wiz) : { warning: '向导登记无法读取' };
  const attention = Boolean(proof.warning);
  const dismissed = Boolean(proof.closed || (guide && wiz.dismissed));
  const archived = sealed || dismissed;
  const next = attention ? '核对终稿和散席记录' : archived ? null :
    st?.stages.find(s => !s.done && s.key !== 'sealed')?.label ??
      (proof.checked ? '核对并散席' : null);
  return {
    dir, id: C.packet.id, question: C.packet.question, privacy: C.packet.privacy, rounds: C.packet.rounds, sealed,
    status: st?.conclusion?.status ?? null, open: st ? st.open.length : 0, blocking: st ? st.blocking.length : 0,
    doneSteps, dismissed, attention, updated, next,
  };
}

const FILE_WHITELIST = [
  'packet.md', 'roster.json', 'candidates.json', 'conclusion.md', 'conclusion.json', 'conclusion.svg',
  'tally.json', 'issues.json', 'substitutions.json', 'rulings.json', 'review.json', 'sealed.json', 'wizard.json', 'dismissed.json',
  'final/README.md', 'final/manifest.json', 'final/conclusion.md', 'final/issues.json',
];

const CSS = `
  :root{--fg:#1b1f24;--muted:#57606a;--line:#e6e8eb;--bg:#fbfcfd;--ok:#1a7f37;--bad:#b42318;--warn:#8a6d1f;--card:#fff;--brand:#0b5cad}
  *{box-sizing:border-box} body{margin:0;font:14px/1.55 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:var(--fg);background:var(--bg)}
  header{padding:18px 26px;border-bottom:1px solid var(--line);background:var(--card)}
  header h1{margin:0;font-size:17px} header .sub{color:var(--muted);font-size:12px;margin-top:3px}
  main{max-width:1100px;margin:0 auto;padding:20px 26px 70px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:15px 17px;margin:12px 0}
  .card h2{margin:0 0 6px;font-size:15px} .meta{color:var(--muted);font-size:12px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px}
  a{color:var(--brand);text-decoration:none} a:hover{text-decoration:underline}
  table{border-collapse:collapse;width:100%;font-size:13px}
  th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
  th{color:var(--muted);font-weight:600;background:#fafbfc}
  .badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid}
  .b-ok{color:var(--ok);border-color:#b7e0c0;background:#f0faf2} .b-bad{color:var(--bad);border-color:#f0c2c2;background:#fdf1f1}
  .b-warn{color:var(--warn);border-color:#e8d9a8;background:#fdf9ec} .b-mut{color:var(--muted);border-color:var(--line);background:#fafbfc}
  .b-cur{color:var(--brand);border-color:#b9d4ee;background:#eff6fd}
  pre{background:#f6f8fa;border:1px solid var(--line);border-radius:8px;padding:12px;overflow:auto;font-size:12px}
  button{font:inherit;padding:6px 14px;border-radius:8px;border:1px solid var(--brand);background:var(--brand);color:#fff;cursor:pointer}
  button.ghost{background:#fff;color:var(--brand)} button:disabled{opacity:.45;cursor:not-allowed}
  input,select{font:inherit;padding:6px 9px;border:1px solid var(--line);border-radius:8px;background:#fff}
  .step{display:flex;gap:12px;align-items:flex-start}
  .num{flex:0 0 26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;border:1px solid var(--line);color:var(--muted)}
  .step.done .num{background:#f0faf2;border-color:#b7e0c0;color:var(--ok)} .step.cur{border-color:#b9d4ee;box-shadow:0 0 0 2px #eff6fd}
  .step.cur .num{background:#eff6fd;border-color:#b9d4ee;color:var(--brand)}
  .step.locked{opacity:.55}
  .flash{margin:10px 0;padding:10px 12px;border-radius:8px;font-size:13px}
  .flash.err{background:#fdf1f1;border:1px solid #f0c2c2;color:#8a1f1f}
  .flash.ok{background:#f0faf2;border:1px solid #b7e0c0;color:#1a5c2a}
  .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  .row img,.row svg:not(.glyph){max-width:100%;height:auto;background:#fff;border:1px solid var(--line);border-radius:8px}
  .navbar{max-width:1000px;margin:0 auto;padding:6px 16px;display:flex;gap:8px;align-items:center;font-size:13px}
  .navbar a{color:var(--brand);text-decoration:none}
  .navbar a:hover{text-decoration:underline}

  /* ---- 看板：统计条 / 搜索 / 卡片 ---- */
  .topbar{display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:12px}
  .stats{display:flex;gap:10px;flex-wrap:wrap}
  .stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 14px;min-width:86px}
  .stat b{display:block;font-size:19px;line-height:1.2}
  .stat span{color:var(--muted);font-size:12px}
  .search{flex:1 1 260px;max-width:380px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px}
  .card{transition:box-shadow .12s ease,border-color .12s ease}
  .card:hover{box-shadow:0 4px 14px rgba(20,40,70,.07);border-color:#d7dee6}
  .card h2 a{color:var(--fg);text-decoration:none}
  .card h2 a:hover{color:var(--brand)}
  .card .q{color:var(--fg);font-size:13px;line-height:1.5;margin-top:2px}
  .card .foot{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap}
  details.new-council{background:var(--card);border:1px dashed var(--line);border-radius:10px;padding:10px 14px;margin-bottom:14px}
  details.new-council[open]{border-style:solid}
  details.new-council summary{cursor:pointer;font-weight:600;font-size:14px;color:var(--brand)}
  details.new-council form{margin-top:10px}
  /* 表格：表头吸顶、隔行浅色，长表好读 */
  table{border-collapse:separate;border-spacing:0;width:100%;font-size:13px}
  th,td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
  thead th{position:sticky;top:0;background:#f7f9fb;font-weight:600;z-index:1}
  tbody tr:hover{background:#fafcfe}
  .empty{border:1px dashed var(--line);border-radius:10px;padding:22px;text-align:center;color:var(--muted)}
  .next-hint{margin-top:6px;font-size:13px}
  .next-hint b{color:var(--brand)}
  .pbar{display:flex;gap:4px;margin-top:8px}
  .pbar span{flex:1;height:6px;border-radius:99px;background:#eceff3}
  .pbar span.on{background:var(--ok)} .pbar span.cur{background:#b9d4ee}
  @media (max-width:640px){ .stats{gap:6px} .stat{min-width:72px;padding:6px 10px} main{padding:14px} }
`;


function byMenu(signer = false, required = true) {
  const names = signer ? SIGNERS : [...SIGNERS, ...IMPLEMENTERS];
  const label = signer ? '签收人' : '署名';
  const options = names.map(name => '<option value="' + esc(name) + '">' + esc(name) + '</option>').join('');
  return '<label>' + label + ' <select name="by"' + (required ? ' required' : '') +
    '><option value="">' + (required ? '请选择' : '可选') + '</option>' + options + '</select></label>';
}

function page(title, body) {
  return deskPage(title, '<h1 class="sr-only">' + esc(title) + '</h1>' + body, { base: CSS });
}

function statusBadge(sum) {
  if (sum.dismissed) return '<span class="badge b-mut">已散席</span>';
  if (sum.sealed) return '<span class="badge b-mut">已封存</span>';
  if (!sum.status) return '<span class="badge b-mut">未计票</span>';
  if (sum.status === 'ok') return '<span class="badge b-ok">计票结论有效</span>';
  return '<span class="badge b-warn">建议稿</span>';
}

function indexPage(roots, sums, { ok, err, records = null } = {}) {
  const flash = err ? `<div class="flash err">${esc(err)}</div>` : ok ? `<div class="flash ok">${esc(ok)}</div>` : '';
  // 触发器心跳：3 分钟内有过心跳算「在跑」，否则提示没人推进自动轮
  const beat = (() => {
    let t = 0;
    const take = (f) => { try { t = Math.max(t, fs.statSync(f).mtimeMs); } catch { /* 没有心跳 */ } };
    // 运行根上的心跳（触发器写在自己扫的那个根上）
    for (const r of roots) take(path.join(path.resolve(r), '.trigger-heartbeat.json'));
    // 每个场次自己的心跳（扫描根通常不是运行根，比如共享文件夹下的 03-共同/运行）
    for (const x of sums) take(path.join(x.dir, '.trigger', 'heartbeat.json'));
    if (!t) return { ok: false, at: null };
    return { ok: Date.now() - t < 3 * 60 * 1000, at: localStamp(t) };
  })();
  const beatBadge = beat.ok
    ? `<span class="badge b-ok" title="触发器最后心跳 ${esc(beat.at)}">触发器在跑</span>`
    : `<span class="badge b-warn" title="${beat.at ? `最后心跳 ${esc(beat.at)}` : '从未收到心跳'}">触发器未见心跳（自动轮不会推进）</span>`;

  const meetings = sums.map(s => ({ ...s, folder: path.basename(s.dir) }));
  return overviewPage({ roots, meetings, records, signer: byMenu(true), flash, beatBadge, base: CSS });
}

function signoffData(root, registry) {
  const all = soList(root, { registry });
  const entries = [];
  const ids = new Set();
  let milestones = 0;
  for (const e of all) {
    if (!e || typeof e.id !== 'string' || !e.id.trim() || ids.has(e.id)) throw Error('登记簿编号缺失或重复');
    ids.add(e.id);
    if (e.kind === 'milestone-signoff') { milestones++; continue; }
    if (!['pending','accepted','rejected'].includes(e.status) ||
        ![e.doc,e.version_from,e.version_to,e.proposed_by,e.proposed_at,e.summary].every(v => typeof v === 'string' && v.trim()) ||
        !/^[a-f0-9]{64}$/i.test(e.sha256_at_propose)) throw Error('签收簿记录不完整');
    entries.push({ ...e, proposal: proposalStamp(e) });
  }
  return { entries, milestones };
}

function signoffMessage(e) {
  if (e.status === 'accepted') return `已签收 ${e.id}：${e.version_from} → ${e.version_to}`;
  if (e.status === 'rejected') return `已退回 ${e.id}（必改 ${e.requires?.length ?? 0} 条）`;
  return `已发起 ${e.id}`;
}

function signoffPage(roots, { registry, ok, err }) {
  const root = roots[0] ?? '.';
  let data;
  try { data = signoffData(root, registry); }
  catch { data = { failed: true, entries: [], milestones: 0 }; }
  return signoffLayout(CSS, { ...data, root, regFile: registryPath(root, registry),
    author: byMenu(), signer: byMenu(true), err,
    ok: ok && data.entries.some(e => signoffMessage(e) === ok) ? ok : '' });
}

// ---- 各步内容 ----
function stepBind(dir, wiz, q) {
  const host = wiz.host;
  return `<div class="card">
    ${host ? `<div class="flash ok">已绑定：<b>${esc(host.kind)}</b> · 根目录 <code>${esc(host.root)}</code> · 席位定义目录 <code>${esc(host.agents_dir)}</code><div class="meta">${esc(host.bound_by)} ${esc(host.bound_at)}</div></div>` : ''}
    <form method="post" action="/w/${encodeURIComponent(path.basename(dir))}/action" class="row bind-fields">
      <input type="hidden" name="root" value="${esc(dir)}"><input type="hidden" name="act" value="bind">${byMenu()}
      <label class="meta">工作台
        <select name="kind">
          <option value="zcode" ${host?.kind === 'zcode' ? 'selected' : ''}>ZCode</option>
          <option value="dsh" ${host?.kind === 'dsh' ? 'selected' : ''}>DSH</option>
          <option value="other" ${host?.kind === 'other' ? 'selected' : ''}>其他</option>
        </select>
      </label>
      <label class="meta">根目录 <input name="wroot" size="46" placeholder="例如 C:\\…\\workspace 或 /path/to/project" value="${esc(host?.root ?? q.guessRoot ?? '')}"></label>
      <label class="meta">席位定义目录 <input name="agents" size="46" placeholder="例如 <根目录>/.zcode/agents" value="${esc(host?.agents_dir ?? '')}"></label>
      <button type="submit">绑定并验证可写</button>
    </form>
    <div class="meta" style="margin-top:8px">首次建议使用议题包所在目录，请按实际工作台核对。ZCode 默认使用其下的 .zcode/agents，其他工作台需填写席位定义目录。绑定时会创建并删除临时文件。</div>
  </div>`;
}

function stepProject(dir, C) {
  return `<div class="card">
    <table>
      <tr><th>会商 id</th><td><code>${esc(C.packet.id)}</code></td></tr>
      <tr><th>议题</th><td>${esc(C.packet.question)}</td></tr>
      <tr><th>模式</th><td>${esc(C.packet.mode)}</td></tr>
      <tr><th>隐私等级</th><td>${esc(C.packet.privacy)}</td></tr>
      <tr><th>门槛</th><td>${esc(C.packet.threshold.text)}（常驻 ${C.packet.standing} 席）</td></tr>
      <tr><th>轮次</th><td>${C.packet.rounds}</td></tr>
      <tr><th>packet sha256</th><td><code>${esc(C.packetSha256)}</code></td></tr>
      <tr><th>目录</th><td><code>${esc(dir)}</code></td></tr>
    </table>
    <form method="post" action="/w/${encodeURIComponent(path.basename(dir))}/action" class="row" style="margin-top:10px">
      <input type="hidden" name="root" value="${esc(dir)}"><input type="hidden" name="act" value="confirm-project">${byMenu()}
      <input name="note" aria-label="确认附注" size="48" placeholder="确认附注（可选）">
      <button type="submit">确认这就是这个项目</button>
    </form>
  </div>`;
}

function stepMembers(dir, C) {
  const rows = C.packet.seats.map((s) => `<tr>
    <td><b>${esc(s.seat)}</b></td><td>${s.standing ? '<span class="badge b-ok">常驻</span>' : '<span class="badge b-mut">外席</span>'}</td>
    <td>${esc(s.route)}</td><td><code>${esc(s.model_key)}</code></td><td class="meta"><code>${esc(s.provider_model)}</code></td></tr>`).join('');
  const backups = (C.roster.backup ?? []).map((b) => `<tr><td><b>替 ${esc(b.for)}</b></td><td><span class="badge b-warn">替补</span></td><td>${esc(b.route)}</td><td><code>${esc(b.model_key)}</code></td><td class="meta"><code>${esc(b.provider_model)}</code></td></tr>`).join('');
  return `<div class="card">
    <table><thead><tr><th>席</th><th>身份</th><th>线路</th><th>跨侧名</th><th>本机模型</th></tr></thead>
    <tbody>${rows}${backups}</tbody></table>
    <div class="meta" style="margin-top:8px">替补只在 freeze 前登记才有效；真顶替要用 <code>council substitute</code> 留痕。</div>
    <form method="post" action="/w/${encodeURIComponent(path.basename(dir))}/action" class="row" style="margin-top:10px">
      <input type="hidden" name="root" value="${esc(dir)}"><input type="hidden" name="act" value="confirm-members">${byMenu()}
      <input name="note" aria-label="确认附注" size="48" placeholder="确认附注（可选）">
      <button type="submit">确认这份成员名单</button>
    </form>
  </div>`;
}

function voteTable(dir) {
  const tally = readJson(path.join(dir, 'tally.json'));
  const seats = tally.seats.filter((s) => s.standing);
  const rows = tally.candidates.map((c) => {
    const cells = seats.map((s) => {
      const cell = c.cells?.[s.seat] ?? { mark: 'absent' };
      const glyph = { yes: '✓', no: '✗', void: '废', abstain: '弃', absent: '缺' }[cell.mark] ?? '?';
      const cls = cell.mark === 'yes' ? 'b-ok' : cell.mark === 'no' ? 'b-bad' : 'b-mut';
      return `<td><span class="badge ${cls}" title="${esc(cell.problem ?? '')}">${glyph}</span></td>`;
    }).join('');
    return `<tr><td><b>${esc(c.candidate_id)}</b> ${esc(c.title)}</td>${cells}<td title="${esc(c.outcome)}">${c.outcome === 'passed' ? '通过' : c.outcome === 'failed' ? '未通过' : esc(c.outcome)}${c.outcome === 'passed' ? ` ${c.yes}/${tally.threshold.den}` : ''}</td><td class="meta">${esc(c.reason)}</td></tr>`;
  }).join('');
  return `<table><thead><tr><th>候选</th>${seats.map((s) => `<th>${esc(s.seat)}</th>`).join('')}<th>结果</th><th>理由</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="meta" style="margin-top:8px">✓ 赞成　✗ 反对　废 作废（计入分母）　弃 弃权　缺 缺席（不减分母）</div>`;
}

function stepDecision(dir, C) {
  const hasTally = fs.existsSync(path.join(dir, 'tally.json'));
  return `<div class="card">
    ${hasTally ? voteTable(dir) : '<div class="flash err">还没计票：先跑 <code>council run</code> 收齐票，或 <code>council tally</code>。</div>'}
    ${hasTally && fs.existsSync(path.join(dir, 'conclusion.svg')) ? `<div class="row" style="margin-top:10px"><a href="/c/${encodeURIComponent(path.basename(dir))}/chart.svg?root=${encodeURIComponent(dir)}"><img src="/c/${encodeURIComponent(path.basename(dir))}/chart.svg?root=${encodeURIComponent(dir)}" alt="结论图" style="max-width:640px"></a></div>` : ''}
    <form method="post" action="/w/${encodeURIComponent(path.basename(dir))}/action" class="row" style="margin-top:12px">
      <input type="hidden" name="root" value="${esc(dir)}"><input type="hidden" name="act" value="confirm-decision">${byMenu()}
      <input name="note" aria-label="确认附注" size="48" placeholder="确认附注（可选，例如「K07 未达门槛，方案待定」）">
      <button type="submit">确认这张表就是决策依据</button>
    </form>
  </div>`;
}

function stepSheets(dir, wiz) {
  const forms = new Map((wiz.sheets ?? []).map(record => [record.stage, record]));
  const list = sheetStages();
  const count = list.filter(s => forms.has(s.key)).length;
  const ready = count === list.length;
  const action = '/w/' + encodeURIComponent(path.basename(dir)) + '/action';
  const owner = `<input type="hidden" name="root" value="${esc(dir)}">`;
  const rows = list.map(s => {
    const rec = forms.get(s.key);
    const link = rec && '/c/' + encodeURIComponent(path.basename(dir)) + '/file?root=' + encodeURIComponent(dir) + '&name=' + encodeURIComponent(rec.file);
    const operation = rec ? '<td class="sheet-empty"></td>' : `<td><form method="post" action="${action}">
      ${owner}<input type="hidden" name="act" value="sheet">${byMenu()}
      <input type="hidden" name="stage" value="${esc(s.key)}"><input name="note" aria-label="确认单附注" size="24" placeholder="附注（可选）">
      <button class="ghost" type="submit" aria-label="生成${esc(s.title)}">生成确认单</button></form></td>`;
    return `<tr><td>${esc(s.title)}</td>
      <td>${rec ? `<a class="sheet-link" href="${esc(link)}" title="${esc(rec.file)}" aria-label="查看原件 · ${esc(s.title)}">查看原件</a>` : '<span class="badge b-mut">未生成</span>'}</td>
      <td class="${rec ? 'meta' : 'sheet-empty'}">${rec ? `<b>${esc(rec.by)}</b>　<time>${esc(rec.at)}</time><br><code title="${esc(rec.sha256)}">${esc(String(rec.sha256 ?? '').slice(0, 16))}…</code>` : ''}</td>
      ${ready ? '' : operation}
    </tr>`;
  }).join('');
  return `<div class="card">
    <div class="sheet-count"><b>已生成 ${count} / ${list.length} 张</b><span>${ready ? '请逐张核对原件，再确认。' : '每张单都需要单独署名。'}</span></div>
    <table><thead><tr><th>阶段</th><th>确认单</th><th>署名与摘要</th>${ready ? '' : '<th>操作</th>'}</tr></thead><tbody>${rows}</tbody></table>
    <div class="meta" style="margin-top:8px">这里列出每个阶段最近的一张确认单。原件在 <code>sheets/</code>，历次摘要保存在 <code>wizard.json</code>。</div>
    ${ready ? `<form method="post" action="${action}" class="row" style="margin-top:10px">
      ${owner}<input type="hidden" name="act" value="confirm-sheets">${byMenu()}
      <input name="note" aria-label="确认附注" size="48" placeholder="确认附注（可选）">
      <button type="submit">确认四张单已齐全</button>
    </form>` : ''}
  </div>`;
}

function stepFinal(dir, proof) {
  const checked = proof.checked;
  return `<div class="card">
    ${proof.warning ? `<div class="flash err">${esc(proof.warning)}</div>` :
      checked ? `<div class="flash ok">终稿已生成并核验。共 ${checked.files} 个文件，清单摘要 <code>${esc(checked.manifest_sha256.slice(0,16))}…</code></div>
      <div class="meta"><a href="/c/${encodeURIComponent(path.basename(dir))}/file?root=${encodeURIComponent(dir)}&name=final/README.md">终稿 README</a>　
      <a href="/c/${encodeURIComponent(path.basename(dir))}/file?root=${encodeURIComponent(dir)}&name=final/manifest.json">查看清单</a></div>`
      : '<div class="meta">请先计票并完成有效的独立审核。高、中优先级问题须已关闭或明确豁免。提交后会生成并核验终稿。</div>'}
    <form method="post" action="/w/${encodeURIComponent(path.basename(dir))}/action" class="row" style="margin-top:10px">
      <input type="hidden" name="root" value="${esc(dir)}"><input type="hidden" name="act" value="final">${byMenu(false, false)}
      <button type="submit">生成终稿并核验 sha256</button>
    </form>
  </div>`;
}

function stepDismiss(dir, wiz, proof) {
  const rec = proof.closed ? wiz.dismissed : null;
  return `<div class="card">
    ${proof.warning ? '<div class="flash err">当前记录需要核对，请先保留终稿和清理记录。</div>' : rec ? `<div class="flash ok">已散席：收走 ${rec.removed.length} 个席位定义（${esc(rec.agents_dir)}），保留 ${rec.skipped.length} 个不属于本场次的文件。${rec.note ? `附注：${esc(rec.note)}` : ''}</div>`
      : `<div class="meta">散席会执行 <code>seat --clean</code>：只删本场次的席位定义（里面含议题包原文），别的一个字节不碰。终稿与所有记录都留着。</div>`}
    <form method="post" action="/w/${encodeURIComponent(path.basename(dir))}/action" class="row" style="margin-top:10px">
      <input type="hidden" name="root" value="${esc(dir)}"><input type="hidden" name="act" value="dismiss">${byMenu(true)}
      <input name="note" aria-label="散席附注" size="40" placeholder="散席附注（可选）">
      <button type="submit">${rec ? '再次检查并追加散席记录' : '确认无误，团队散席'}</button>
    </form>
  </div>`;
}

// The existence of a manifest says nothing about whether its files still
// match it. Compare the files and both recorded anchors when available.
function checkSceneFinal(dir, C, wiz) {
  const final = path.join(dir, 'final');
  const anchor = path.join(dir, 'final.json');
  const pending = fs.existsSync(path.join(dir, 'dismissed-pending.json'));
  const recorded = !!wiz.dismissed || !!wiz.state?.step_done?.dismiss;
  const reason = '终稿原件、清单或登记摘要未能核对。请保留现有文件，核查后再继续。';
  if (pending) return { warning: '散席尚未完成。请先核对清理记录和终稿，保留原件。' };
  if (wiz.state?.step_done?.final && !wiz.final) return { warning: '向导中的终稿登记缺失。请与原始清单核对。' };
  if (!fs.existsSync(final) && !fs.existsSync(anchor) && !wiz.final && !recorded) return {};
  try {
    const info = readJson(path.join(final, 'manifest.json'));
    const saved = readJson(anchor);
    if (info.council_id !== C.packet.id || info.packet_sha256 !== C.packetSha256 ||
        !Array.isArray(info.files) || !info.files.length || !info.files.some(f => f.path === 'packet.md')) return { warning: reason };
    // A cleanup before finalization belongs to the baseline, not to an
    // appendix. Only post-final records count towards a completed closure.
    let closed = false;
    try {
      const history = dismissalHistory(dir);
      const chain = closureState(dir, history);
      closed = !!chain?.count;
      if (recorded && (!closed || !history.slice(-chain.count).some(v => isDeepStrictEqual(wiz.dismissed, v)))) {
        return { warning: '向导的散席记录与终稿附录不一致，请先核对两份原件。' };
      }
    } catch {
      return { warning: '终稿与散席记录未能联合核对，请保留原件并检查清单、文件和附录。' };
    }
    const result = verifyFinal(final);
    if (!result.ok || saved.files !== result.files || saved.manifest_sha256 !== result.manifest_sha256 ||
        (wiz.final && wiz.final.manifest_sha256 !== result.manifest_sha256)) return { warning: reason };
    return { checked: result, closed };
  } catch { return { warning: reason }; }
}

function sceneMeta(dir, C, wiz, proof, wizard) {
  const base = wizard ? '/c/' : '/w/';
  return {
    id: C.packet.id, question: C.packet.question, privacy: C.packet.privacy, rounds: C.packet.rounds,
    threshold: C.packet.threshold.text, badge: proof.warning ? '<span class="badge b-warn">需核对</span>' :
      proof.closed ? '<span class="badge b-ok">散席已核验</span>' :
      proof.checked ? '<span class="badge b-ok">终稿已核验</span>' : statusBadge(councilCard(dir, C, wiz)),
    other: base + encodeURIComponent(path.basename(dir)) + '?root=' + encodeURIComponent(dir),
    warning: proof.warning,
  };
}

function wizardPage(dir, q) {
  const C = loadCouncil(dir);
  const wiz = overview(dir);
  const proof = checkSceneFinal(dir, C, wiz);
  const bodies = {
    1: () => stepBind(dir, wiz, { guessRoot: path.dirname(dir) }),
    2: () => stepProject(dir, C),
    3: () => stepMembers(dir, C),
    4: () => stepDecision(dir, C),
    5: () => stepSheets(dir, wiz),
    6: () => stepFinal(dir, proof),
    7: () => stepDismiss(dir, wiz, proof),
  };
  const steps = wiz.steps.map(s => {
    const blocked = s.n >= 6 && proof.warning ? '请先核实原终稿与清理记录，保留现有文件。' : s.blocked;
    const active = s.status !== 'locked' && !blocked;
    return { ...s, blocked, content: active ? bodies[s.n]() : '' };
  });
  return wizardLayout(CSS, sceneMeta(dir, C, wiz, proof, true), steps, { err: q.err, ok: proof.warning ? '' : q.ok });
}

// ---- 详情页（只读，保留） ----
function detailPage(dir) {
  const C = loadCouncil(dir);
  const st = stageOf(dir);
  const wiz = overview(dir);
  const proof = checkSceneFinal(dir, C, wiz);
  const sealed = fs.existsSync(path.join(dir, 'sealed.json')) ? readJson(path.join(dir, 'sealed.json')) : null;
  const chart = fs.existsSync(path.join(dir, 'conclusion.svg'));
  const url = '/c/' + encodeURIComponent(path.basename(dir));
  const root = '?root=' + encodeURIComponent(dir);
  const files = FILE_WHITELIST.filter(f => fs.existsSync(path.join(dir, f)))
    .map(f => ({ label: f, url: url + '/file' + root + '&name=' + encodeURIComponent(f) }));
  const stages = st.stages.map(stage => stage.key === 'finalized' && proof.warning ?
    { ...stage, label: '核对终稿和散席记录', done: false } : stage);
  if (!sealed && (proof.checked || proof.closed)) {
    stages.push({ key: 'dismissed', label: '核对并散席', done: !!proof.closed });
  }
  const issues = st.issues.map((i) => `<tr><td>${esc(i.id)}</td><td><span class="badge ${i.severity === 'high' ? 'b-bad' : i.severity === 'medium' ? 'b-warn' : 'b-mut'}">${esc(i.severity)}</span></td>
    <td>${esc(i.status)}</td><td>${esc(i.problem)}</td><td class="meta">${esc(i.location)}</td><td class="meta">${esc(i.raised_by)}${i.note ? `；${esc(i.note)}` : ''}</td></tr>`).join('');
  const problems = st.issues.length ? `<table><thead><tr><th>编号</th><th>严重度</th><th>状态</th><th>问题</th><th>位置</th><th>谁提</th></tr></thead><tbody>${issues}</tbody></table>` : '';
  return recordLayout(CSS, sceneMeta(dir, C, wiz, proof, false), {
    stages, sealed, closed: proof.closed, files, directory: dir,
    chart: chart ? url + '/chart.svg' + root : null, problems, unfinished: st.open.length,
    votes: fs.existsSync(path.join(dir, 'tally.json')) ? voteTable(dir) : '',
  });
}

// ---- 表单处理 ----
// Q26：超限只 reject（内部标记 BODY_TOO_LARGE），不在这里 destroy——
// 旧实现 destroy 后 Promise 既不 resolve 也不 reject，请求永久挂着、客户端拿不到任何响应。
// 故意不带 E_ 前缀：错误码目录门禁（errors.test.mjs）会要求每个 'E_*' 都登记进
// ERRORS.md/hints；这只是 serve 内部的 HTTP 层信号（对外表现为 413），不是 CLI 拒收码。
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let tooLarge = false;
    req.on('data', (c) => {
      if (tooLarge) return;   // 已判超限：不再累积，让流继续走，等上层发完 413 再关
      data += c;
      if (data.length > 1e6) {
        tooLarge = true;
        const err = new Error('表单太大（上限 1MB），拒收');
        err.code = 'BODY_TOO_LARGE';
        reject(err);
      }
    });
    req.on('end', () => resolve(new URLSearchParams(data)));
  });
}

// Q26：超限 body → 先 send(413)，响应发完（finish）再 destroy 连接。
// 顺序绝对不能反：先 destroy 则 413 发不出去，客户端只看到连接被掐断。
// 返回 null 表示已按 413 处理，调用方直接 return。
async function readBodyGuarded(req, res, send) {
  try {
    return await readBody(req);
  } catch (e) {
    if (e && e.code === 'BODY_TOO_LARGE') {
      send(413, 'text/plain; charset=utf-8', '表单太大（上限 1MB），拒收');
      // 先发 413、发完再 destroy：等响应真正写出（finish）后，把客户端没传完的
      // 剩余 body 排空（end/aborted/close）再关连接。若上传中就 destroy，RST 会把
      // 已发的 413 一起掐掉，客户端只能看到 ECONNRESET。5s 超时兜底防无限流。
      const kill = () => req.destroy();
      res.on('finish', () => {
        if (req.readableEnded || req.destroyed) return kill();
        req.resume();
        req.once('end', kill);
        req.once('aborted', kill);
        req.once('close', kill);
        setTimeout(kill, 5000).unref();
      });
      return null;
    }
    throw e;
  }
}

// act → 完成后该停在哪一步（锚点）：让「点一下确认」不再把人甩回页顶（2026-11-28 裁定员实测）
function stepAnchor(act) {
  const map = { bind: 1, 'confirm-project': 2, 'confirm-members': 3, 'confirm-decision': 4, sheet: 5, 'confirm-sheets': 5, final: 6, dismiss: 7 };
  return map[act] ?? 1;
}

async function handleAction(dir, form) {
  const act = form.get('act');
  const by = form.get('by');
  // A tab may have been open while the underlying files changed. Apply
  // the same step checks at submit time, before making any new record.
  const step = stepAnchor(act);
  gate(dir, step);
  if (step >= 6) {
    const proof = checkSceneFinal(dir, loadCouncil(dir), overview(dir));
    if (proof.warning) throw new Error(proof.warning);
  }
  if (act === 'bind') {
    const kind = form.get('kind');
    const root = form.get('wroot');
    const agents = form.get('agents');
    return { ok: `已绑定 ${kind}，席位定义目录 ${bindHost(dir, { kind, root, agentsDir: agents, by }).agents_dir}` };
  }
  if (act === 'confirm-project') {
    confirmStep(dir, 'project', { by, note: form.get('note'), facts: { packet_sha256: loadCouncil(dir).packetSha256 } });
    return { ok: '第 2 步已确认：项目身份（含 packet sha256）' };
  }
  if (act === 'confirm-members') {
    confirmStep(dir, 'members', { by, note: form.get('note') });
    return { ok: '第 3 步已确认：成员名单' };
  }
  if (act === 'confirm-decision') {
    confirmStep(dir, 'decision', { by, note: form.get('note') });
    return { ok: '第 4 步已确认：这张表就是决策依据' };
  }
  if (act === 'sheet') {
    const r = makeSheet(dir, form.get('stage'), { by, note: form.get('note') });
    return { ok: `已生成 ${r.rel}（sha256 ${r.sha256.slice(0, 16)}…）` };
  }
  if (act === 'confirm-sheets') {
    confirmStep(dir, 'sheets', { by, note: form.get('note') });
    return { ok: '第 5 步已确认：确认单出齐' };
  }
  if (act === 'final') {
    const r = makeFinal(dir, { by });
    return { ok: `终稿已生成并核验：${r.files} 个文件，manifest ${r.manifestSha.slice(0, 16)}…` };
  }
  if (act === 'dismiss') {
    const r = dismiss(dir, { by, note: form.get('note') });
    return { ok: `已散席：收走 ${r.removed.length} 个席位定义` };
  }
  throw new Error(`不认识的动作：${act}`);
}

export function startServer({ roots, port = 8799, onListen, registry, projectRoots, wakeDir, wakePeerFile, taskBoard } = {}) {
  // 信箱只认明确指定的根。以下六处包含检查（/new/action 两处、/signoffs/action、
  // /w 的 act 分支、pickDir 有根与无根分支）都以它为准，一律写成
  // `p === r || p.startsWith(r + path.sep)`，堵掉 `E:\scanroot-evil` 这类同前缀兄弟目录。
  //
  // 这里**故意不做大小写归一**（实施甲 2026-12-10 P1-补 裁定 b）：这些是**正向**检查——
  // 不在根内才拒。大小写不一致的后果只是把 `E:\SCANROOT\x` 这种合法路径**误拒**，
  // 不会把越界路径放进来。反过来若给两侧加 toLowerCase，一旦 root 与比较值的归一方向
  // 写歪，反而可能制造出放行口子。所以零安全收益的改动不做。
  // 对比：`lib/seat.mjs` 的隐私闸是**取反**检查（落在 home 里就拒），大小写不一致会被
  // `c:\users\…` 这种小写形态**绕过**、把用户名带进中转提示词——那边**必须**归一。
  const list = (roots && roots.length ? roots : ['.']).map((r) => path.resolve(r));
  // M3：项目台扫描面只由 --project-root 显式声明（不扫盘；COUNCIL_PROJECT_ROOTS 语义不动）
  const projRoots = [...new Set((projectRoots ?? []).map(r => path.resolve(r)))];
  const listTasks = () => {
    if (!taskBoard) return null;
    try { return taskBoard.list(); } catch { return false; }
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const send = (code, type, body, headers = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...headers }); res.end(body); };
    const redirect = (to) => send(303, 'text/plain; charset=utf-8', 'see other', { location: to });
    // Q23：写操作入口统一做一次同源校验。
    // 绑 127.0.0.1 不等于安全：本机任意进程、浏览器里恶意页面的跨站表单都能打进来。
    // 规则：Origin 存在 → 必须等于 http://127.0.0.1:<端口> 或 http://localhost:<端口>，否则 403；
    //       无 Origin 但有 Referer → 按 Referer 的 origin 同样判（解析不出来按跨源拒）；
    //       两者都没有 → 放行。
    // 最后一条是**有意取舍**：兼容本机 curl/脚本/计划任务触发；浏览器发起的跨站 POST
    // （表单提交、CORS）按 Fetch 标准必带 Origin，所以恶意页面绕不过这道校验。
    // 这里刻意不做全量 CSRF token（最小方案，超出本批边界）。
    if (req.method === 'POST'
      && (url.pathname === '/wake/action' || url.pathname === '/wake/settings' || url.pathname === '/new/action' || url.pathname === '/signoffs/action' || /^\/w\/[^/]+\/action$/.test(url.pathname))) {
      const livePort = server.address()?.port ?? port;
      let origin = req.headers.origin ?? '';
      if (!origin && req.headers.referer) {
        try { origin = new URL(req.headers.referer).origin; } catch { origin = 'null'; }
      }
      if (origin && origin !== `http://127.0.0.1:${livePort}` && origin !== `http://localhost:${livePort}`) {
        return send(403, 'text/plain; charset=utf-8', '跨源 POST 拒绝：只允许同源看板页面发起动作');
      }
    }
    try {
      // Only the startup option can provide a task board. Never accept a
      // filesystem root, file name or an approval operation from a request.
      const loopback = ['127.0.0.1', 'localhost'].some(h => req.headers.host === h + ':' + server.address().port);
      if (url.pathname === '/favicon.ico') {
        if (req.method !== 'GET') return send(405, 'text/plain; charset=utf-8', '只读页面', { Allow:'GET' });
        return send(200, 'image/svg+xml; charset=utf-8', tabIcon, { 'X-Content-Type-Options':'nosniff' });
      }
      if (url.pathname === '/guide' || url.pathname === '/tasks' || url.pathname.startsWith('/tasks/')) {
        if (req.method !== 'GET') return send(405, 'text/plain; charset=utf-8', '只读页面', { Allow: 'GET' });
        if (!loopback) return send(403, 'text/plain; charset=utf-8', '请使用本机地址访问');
        const html = 'text/html; charset=utf-8';
        const safe = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' };
        if (url.pathname === '/guide') {
          const policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
          return send(200, html, guidePage(CSS), { ...safe, 'Content-Security-Policy': policy });
        }
        if (url.pathname === '/tasks') {
          const filter = url.searchParams.get('filter') ?? 'all';
          return send(200, html, tasksPage(listTasks(), { base: CSS, filter }), safe);
        }
        const document = /^\/tasks\/([a-zA-Z0-9_-][a-zA-Z0-9_.-]*)\/review\/([a-f0-9]{64})$/.exec(url.pathname);
        if (document && !url.search && taskBoard?.candidates === true) {
          let pack;
          try { pack = taskBoard.review(document[1], document[2]); } catch { /* The snapshot is no longer current. */ }
          if (!pack) return send(409, html, page('任务追踪',
            '<div class="pane">无法核实这份候选。请重新打开任务详情，核对当前记录和原件。<p><a href="/tasks">返回任务列表</a></p></div>'), safe);
          return send(200, html, candidateHtml(pack, { inBoard: true }), safe);
        }
        const hit = /^\/tasks\/([a-zA-Z0-9_-][a-zA-Z0-9_.-]*)$/.exec(url.pathname);
        let result;
        if (taskBoard && hit && !url.search) {
          try { result = taskBoard.detail(hit[1]); } catch { /* No paths or raw errors in an absent record. */ }
        }
        if (!result) return send(404, html, page('任务追踪', '<div class="pane">未找到可查阅的记录。请检查卡号与启动目录。<p><a href="/tasks">返回任务列表</a></p></div>'), safe);
        return send(200, html, traceHtml(result, { inBoard: true, showCandidates: taskBoard.candidates === true }), safe);
      }
      // 只允许这里声明的项目目录。每次取用时重新读取项目状态。
      if (url.pathname === '/project' || url.pathname.startsWith('/project/') || url.pathname === '/pending') {
        if (!loopback) return send(403, 'text/plain; charset=utf-8', '只允许本机访问');
        if (req.method !== 'GET') return send(405, 'text/plain; charset=utf-8', '只读页面', { Allow: 'GET' });
        const show = (title, body, status = 200) => send(status, 'text/html; charset=utf-8',
          deskPage(title, body, { base:CSS, extra:projectStyle }), {
            'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer',
          });
        const problem = (message, status) => show('项目台',
          `<section class="pj-empty"><h1>${esc(message)}</h1><p>只显示 --project-root 声明过的目录。</p><a href="/project">返回项目台 →</a></section>`, status);
        if (url.pathname === '/project') return show('项目台', renderProjectList(projRoots, { registry }));
        if (url.pathname === '/pending') return show('待裁定', renderPending(projRoots, { registry }));
        const pm = /^\/project\/([^/]+)$/.exec(url.pathname);
        if (!pm) return problem('没有这个项目', 404);
        let wantId;
        try { wantId = decodeURIComponent(pm[1]); }
        catch { return problem('项目编号无法识别', 400); }
        const query = url.searchParams.getAll('root');
        if (query.length > 1 || query[0] === '') return problem('请从项目台选择一个目录', 400);
        const rootsOk = query.length ? projRoots.filter(r => path.resolve(query[0]) === r) : projRoots;
        const hits = rootsOk.filter(r => projectRouteId(r) === wantId);
        if (!hits.length) return problem('没有这个项目', 404);
        if (hits.length > 1) return problem('存在同号项目，请从列表按目录选择', 409);
        return show('项目 ' + wantId, renderProjectDetail(hits[0], wantId, { registry }));
      }
      // 2.1 叫醒：GET 看状态，POST 写信号（按钮 = 一个 form，页面本身不含自动执行）
      if (['/wake', '/wake/action', '/wake/settings'].includes(url.pathname)) {
        if (!loopback) return send(403, 'text/plain; charset=utf-8', '只允许本机访问');
        const options = { peerFile:wakePeerFile };
        if (url.pathname === '/wake') {
          if (req.method !== 'GET') return send(405, 'text/plain; charset=utf-8', '请重新加载页面', { Allow:'GET' });
          const board = wakeSnapshot(wakeDir, options);
          return send(200, 'text/html; charset=utf-8',
            wakeLayout(CSS, board, { query:url.searchParams }),
            { 'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY' });
        }
        if (req.method !== 'POST') return send(405, 'text/plain; charset=utf-8', '请从叫醒页操作', { Allow:'POST' });
        const form = await readBodyGuarded(req, res, send);
        if (!form) return;
        const action = url.pathname.endsWith('/settings') ? 'settings' : 'signal';
        return redirect('/wake?' + submitWake(wakeDir, action, form, options));
      }
      // 信箱只读，按本次启动时声明的根分别读取。回件和签收结论独立。
      if (url.pathname === '/letters' || url.pathname === '/letters/file') {
        if (!loopback) return send(403, 'text/plain; charset=utf-8', '只允许本机访问');
        if (req.method !== 'GET') return send(405, 'text/plain; charset=utf-8', '只读页面', { Allow:'GET' });
        const headers = { 'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer' };
        if (url.pathname === '/letters') {
          const boxes = [...new Set(list)].map(mailboxSnapshot);
          return send(200, 'text/html; charset=utf-8', mailboxLayout(CSS, boxes), headers);
        }
        const root = path.resolve(url.searchParams.get('root') ?? list[0]);
        if (!list.includes(root)) return send(403, 'text/plain; charset=utf-8', '未指定此信箱根目录', headers);
        const name = url.searchParams.get('name') ?? '';
        const file = mailboxFile(root, url.searchParams.get('box'), name);
        if (file.status !== 200) return send(file.status, 'text/plain; charset=utf-8',
          file.status === 404 ? '没有这封信' : '请核对信箱和文件名', headers);
        const type = name.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8';
        return send(200, type, file.bytes, headers);
      }
      // 发起议会：冻结一个议题包 → 直接进向导
      if (url.pathname === '/new/action' && req.method === 'POST') {
        const form = await readBodyGuarded(req, res, send);
        if (!form) return;   // Q26：超限已回 413 并关连接
        const root = path.resolve(form.get('root') ?? list[0] ?? '.');
        if (!list.some((r) => root === r || root.startsWith(r + path.sep))) return send(403, 'text/plain; charset=utf-8', '不在扫描根之内');
        const raw = String(form.get('packet') ?? '').trim();
        if (!raw) return redirect(`/?err=${encodeURIComponent('要先填议题包路径')}`);
        // 相对路径按扫描根解析：页面上填相对路径比填绝对路径省事
        const packet = path.resolve(path.isAbsolute(raw) ? raw : path.join(root, raw));
        if (!fs.existsSync(packet) || !fs.statSync(packet).isFile()) {
          return redirect(`/?err=${encodeURIComponent(`找不到议题包：${raw}`)}`);
        }
        if (!list.some((r) => packet === r || packet.startsWith(r + path.sep))) {
          return redirect(`/?err=${encodeURIComponent('议题包必须在扫描根之内，否则看板看不见这场')}`);
        }
        let by;
        try {
          by = assertSigner(form.get('by'), { action: '冻结' });
        } catch (e) {
          return redirect('/?err=' + encodeURIComponent(e.message));
        }
        form.set('by', by);
        const rosterRaw = String(form.get('roster') ?? '').trim();
        const rosterFile = rosterRaw ? path.resolve(path.isAbsolute(rosterRaw) ? rosterRaw : path.join(root, rosterRaw)) : undefined;
        // Show the exact file selected. A pre-existing browser tab must not
        // silently freeze different bytes after the user checked this page.
        try {
          if (form.get('confirm') !== '1') {
            const digest = sha256File(packet);
            return send(200, 'text/html; charset=utf-8', confirmationLayout(CSS, {
              title: '确认发起议会', who: `以「${by}」名义冻结议题包`, action: '/new/action',
              lines: [['议题包', raw], ['扫描根', root], ['席位映射', rosterFile || '本机默认映射'], ['议题包 SHA-256', digest, true]],
              effect: '将新建一场会商，保存议题包和席位名单，并打开七步向导。',
              fields: [['root',root],['packet',raw],['roster',rosterRaw],['by',by],['packet_digest',digest]],
            }));
          }
          if (form.has('packet_digest') && form.get('packet_digest') !== sha256File(packet)) {
            throw Error('议题包在确认前发生变化，请重新核对后再发起。');
          }
          const r = freeze(packet, { rosterFile, by });
          const back = `/w/${encodeURIComponent(path.basename(r.councilDir))}?root=${encodeURIComponent(r.councilDir)}`;
          return redirect(`${back}&ok=${encodeURIComponent(`已冻结：${r.seats.length} 席${r.remapped.length ? `，${r.remapped.length} 席按本机映射改写线路` : ''}`)}`);
        } catch (e) {
          return redirect(`/?err=${encodeURIComponent(e.message)}`);
        }
      }
      if (url.pathname === '/signoffs') {
        return send(200, 'text/html; charset=utf-8', signoffPage(roots, { registry, ok: url.searchParams.get('ok'), err: url.searchParams.get('err') }));
      }
      if (url.pathname === '/signoffs/action' && req.method === 'POST') {
        const form = await readBodyGuarded(req, res, send);
        if (!form) return;   // Q26：超限已回 413 并关连接
        const root = path.resolve(form.get('root') ?? list[0] ?? '.');
        if (!list.some((r) => root === r || root.startsWith(r + path.sep))) return send(403, 'text/plain; charset=utf-8', '不在扫描根之内');
        const back = '/signoffs';
        try {
          const act = form.get('act');
          const by = act === 'accept' || act === 'reject'
            ? assertSigner(form.get('by'), { action: act === 'accept' ? '签收' : '退回' })
            : form.get('by');
          if (by) form.set('by', by);
          if (act === 'propose') {
            const e = soPropose(root, { doc: form.get('doc'), from: form.get('from'), to: form.get('to'), summary: form.get('summary'), by, registry });
            return redirect(`${back}?ok=${encodeURIComponent(signoffMessage(e))}`);
          }
          if (act === 'accept') {
            if (form.get('confirm') !== '1') {
              const e = signoffData(root, registry).entries.find(item => item.id === form.get('id'));
              if (!e || e.status !== 'pending') throw Error('未找到待签文档。请返回签收台核对状态。');
              if (form.has('proposal') && form.get('proposal') !== e.proposal) {
                throw Error('签收登记已变化。请返回签收台，重新核对文件、版本和发起人。');
              }
              const lines = [['文档',e.doc],['版本变化',e.version_from+' → '+e.version_to],
                ['修改说明',e.summary],['发起人',e.proposed_by+'　'+e.proposed_at],
                ['发起时 SHA-256',e.sha256_at_propose,true]];
              const fields = [['root',root],['id',e.id],['act','accept'],['by',by],['proposal',e.proposal]];
              if (form.get('note')) {
                fields.push(['note',form.get('note')]);
                lines.push(['签收附注',form.get('note')]);
              }
              return send(200, 'text/html; charset=utf-8', confirmationLayout(CSS, {
                title: '确认签收', who: `以「${by}」名义签收 ${e.id}`, lines, fields, action: '/signoffs/action',
                effect: e.version_from === e.version_to ?
                  '将重新比对文档摘要并登记同版本签收，版本号保持不变。' :
                  '将重新比对文档摘要。通过后会改写文档中的版本号，并把签收结果写入登记簿。',
              }));
            }
            const e = soAccept(root, { id: form.get('id'), by, note: form.get('note'), registry, expected: form.get('proposal') });
            return redirect(`${back}?ok=${encodeURIComponent(signoffMessage(e))}`);
          }
          if (act === 'reject') {
            const e = soReject(root, { id: form.get('id'), by, requires: form.get('requires'), registry, expected: form.get('proposal') });
            return redirect(`${back}?ok=${encodeURIComponent(signoffMessage(e))}`);
          }
          throw new Error(`不认识的动作：${act}`);
        } catch (e) {
          return redirect(`${back}?err=${encodeURIComponent(e.message)}`);
        }
      }
      if (url.pathname === '/') {
        const sums = [];
        for (const r of list) for (const d of findCouncils(r)) { const c = councilCard(d); if (c) sums.push(c); }
        return send(200, 'text/html; charset=utf-8', indexPage(list, sums, { ok: url.searchParams.get('ok'), err: url.searchParams.get('err'), records: loopback && req.method === 'GET' ? listTasks() : null }));
      }

      // POST /w/<name>/action
      const act = /^\/w\/([^/]+)\/action$/.exec(url.pathname);
      if (act && req.method === 'POST') {
        const form = await readBodyGuarded(req, res, send);
        if (!form) return;   // Q26：超限已回 413 并关连接
        const dir = path.resolve(form.get('root') ?? '');
        const inside = list.some((r) => dir === r || dir.startsWith(r + path.sep)) && fs.existsSync(path.join(dir, 'packet.md'));
        if (!inside) return send(403, 'text/plain; charset=utf-8', '不在扫描根之内，或不是会场目录');
        const back = `/w/${encodeURIComponent(path.basename(dir))}?root=${encodeURIComponent(dir)}`;
        const step = stepAnchor(form.get('act'));
        try {
          const r = await handleAction(dir, form);
          return redirect(`${back}&ok=${encodeURIComponent(r.ok)}#step-${step}`);
        } catch (e) {
          return redirect(`${back}&err=${encodeURIComponent(e.message)}#step-${step}`);
        }
      }

      // 向导页
      const wm = /^\/w\/([^/]+)$/.exec(url.pathname);
      if (wm) {
        const dir = pickDir(url, wm[1], list);
        if (!dir) return send(404, 'text/plain; charset=utf-8', '找不到这个场次');
        return send(200, 'text/html; charset=utf-8', wizardPage(dir, {
          err: url.searchParams.get('err'), ok: url.searchParams.get('ok'),
        }));
      }

      const m = /^\/c\/([^/]+)(\/chart\.svg|\/file)?$/.exec(url.pathname);
      if (!m) return send(404, 'text/plain; charset=utf-8', '没有这个页面');
      const dir = pickDir(url, m[1], list);
      if (!dir) return send(404, 'text/plain; charset=utf-8', '找不到这个场次');
      if (m[2] === '/chart.svg') {
        const f = path.join(dir, 'conclusion.svg');
        if (!fs.existsSync(f)) return send(404, 'text/plain; charset=utf-8', '还没有图');
        return send(200, 'image/svg+xml; charset=utf-8', fs.readFileSync(f));
      }
      if (m[2] === '/file') {
        const name = url.searchParams.get('name') ?? '';
        // Q25：sheets 段不含任何分隔符（正斜杠在字符类里挡、反斜杠下一行显式挡），再拒归一后的 .. 段，读前还有一层包含复核——比 :626 信件分支更严。
        // 不用 [A-Za-z0-9._-] 这类 ASCII 白名单：真实确认单名带中文（wizard.mjs:185 生成 `<key>-<stamp>-确认单.md`），ASCII 白名单会把合法单子全挡死。
        const allowed = FILE_WHITELIST.includes(name) || /^sheets\/[^\/\\]+\.md$/.test(name);
        if (!allowed || name.includes('\\') || name.split(/[\\/]/).includes('..')) {
          return send(403, 'text/plain; charset=utf-8', '这个文件不在可看清单里');
        }
        const base = path.resolve(dir);
        const f = path.resolve(dir, name);
        // Q25 第三层：读之前做包含复核——解析后的绝对路径必须仍在这场目录之内，堵住任何残留绕过
        if (!(f === base || f.startsWith(base + path.sep))) {
          return send(403, 'text/plain; charset=utf-8', '这个文件不在可看清单里');
        }
        if (!fs.existsSync(f)) return send(404, 'text/plain; charset=utf-8', '没有这个文件');
        const type = name.endsWith('.svg') ? 'image/svg+xml; charset=utf-8' : name.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8';
        return send(200, type, fs.readFileSync(f));
      }
      return send(200, 'text/html; charset=utf-8', detailPage(dir));
    } catch (e) {
      return send(500, 'text/plain; charset=utf-8', `出错了：${e.message}`);
    }
  });
  server.listen(port, '127.0.0.1', () => { if (onListen) onListen(`http://127.0.0.1:${server.address().port}/`); });
  return server;
}

function pickDir(url, nameParam, list) {
  const root = url.searchParams.get('root');
  if (root) {
    const cand = path.resolve(root);
    if (fs.existsSync(path.join(cand, 'packet.md')) && list.some((r) => cand === r || cand.startsWith(r + path.sep))) return cand;
    return null;
  }
  // Q24：无根分支同样要包含检查——名字段带 ..\ 不能逃出扫描根
  const found = list
    .map((r) => path.resolve(r, decodeURIComponent(nameParam)))
    .find((d) => list.some((r) => d === r || d.startsWith(r + path.sep)) && fs.existsSync(path.join(d, 'packet.md')));
  return found ?? null;
}
