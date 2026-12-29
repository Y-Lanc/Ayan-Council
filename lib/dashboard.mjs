// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// M3 只读项目台：三页渲染（列表 / 详情 / 待裁定）。
// 红线（M3-5/M3-6）：本文件只 import readonly.mjs——不 import commands.mjs / cmd-project.mjs / pipeline.mjs / store.mjs；
// 验收用例静态扫描锁死（project.test.mjs 的 M3 import 扫描）。
import { projectSummaries, projectDetail, pendingSnapshot, layerSchemaOf } from './project/readonly.mjs';

const esc = (s) => String(s ?? '').replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const badge = (cls, text) => `<span class="badge ${cls}">${esc(text)}</span>`;
const statusNames = {
  active: '进行中', paused: '已暂停', archived: '已归档', completed: '已完成',
  todo: '待办', doing: '处理中', review: '复核中', done: '已完成', dropped: '已撤销',
  unreadable: '签收簿无法读取', unmatched: '需核对签收',
  none: '未发起', pending: '待签收', accepted: '已签收', rejected: '已退回', stale: '已过时',
  passed: '已通过', failed: '未通过', unresolved: '待裁定',
};
function statusBadge(cls, code, suffix = '') {
  if (!Object.hasOwn(statusNames, code)) return badge(cls, (code ?? '—') + suffix);
  return `<span class="badge ${cls}" title="${esc(code + suffix)}">${esc(statusNames[code] + suffix)}</span>`;
}

// 校验状态灯（M3-11）：绿=ok；黄=有未完成项（原因）绝不绿；红=失败
function checkLight(s) {
  if (s.registryMismatch) return { cls:'b-bad', text:'日志与签收簿不一致' };
  if (s.registryError) return { cls:'b-bad', text:'签收簿无法读取' };
  if (!s.ok && !s.failuresCount) return { cls:'b-warn', text:'缺少可核对的记录' };
  if (!s.ok) return { cls: 'b-bad', text: `不通过（${s.failuresCount} 条）` };
  if ((s.unfinished ?? 0) > 0 || s.retally === 'timeout' || s.retally === 'skipped' || s.retally === 'unsupported(version)') {
    const why = s.retally === 'timeout' ? '重推超时' : s.retally === 'skipped' ? '本次未重推' : s.retally === 'unsupported(version)' ? '版本不同未重推' : '有未完成项';
    return { cls: 'b-warn', text: `未完成校验（${why}）` };
  }
  return { cls: 'b-ok', text: `通过（核了 ${s.checked} 项）` };
}

const route = (id, root) => '/project/' + encodeURIComponent(String(id).toWellFormed()) +
  '?root=' + encodeURIComponent(String(root).toWellFormed());
const navHead = (title, description, url, link) => `<div class="pj-head"><div><h1>${esc(title)}</h1>
  <p>${esc(description)}</p></div><a href="${url}">${esc(link)} <span aria-hidden="true">→</span></a></div>`;
const noRoots = `<section class="pj-empty"><h2>还没有接入项目</h2>
  <p>启动时用 <code>--project-root</code> 指向包含 project.json 的项目目录。可以重复指定多个目录。</p>
  <p>在程序目录打开终端，把示例路径替换为实际项目路径。任务卡另用 <code>--task-root</code> 指定。</p>
  <pre><code>node .\\council.mjs serve --project-root "项目目录" --port 0</code></pre>
  <a href="/guide">查看使用指南 →</a></section>`;
const badgeLight = s => {
  const light = checkLight(s);
  return badge(light.cls, light.text);
};
const quantity = (n, text) => `<div><strong>${esc(n)}</strong><span>${esc(text)}</span></div>`;

export function renderProjectList(roots, options = {}) {
  return projectListMarkup(projectSummaries([...new Set(roots ?? [])], options));
}

export function projectListMarkup(sums) {
  const head = navHead('项目台', '只读查看项目档案。每次打开都会重新核对记录。', '/pending', '查看待裁定');
  if (!sums.length) return head + noRoots;
  const totals = sums.reduce((acc, s) => {
    const light = !s.id || s.layerNewer ? 'b-bad' : checkLight(s).cls;
    acc[light]++;
    return acc;
  }, { 'b-ok':0, 'b-warn':0, 'b-bad':0 });
  const counts = `<div class="pj-counters" aria-label="项目校验汇总">${quantity(sums.length,'项目目录')}${quantity(totals['b-ok'],'校验通过')}${quantity(totals['b-warn'],'核对未完')}${quantity(totals['b-bad'],'校验异常')}</div>`;
  const rows = sums.map(s => {
    const newer = s.layerNewer, readable = !newer && typeof s.id === 'string' && s.id;
    const title = newer ? '数据格式更新' : !readable ? '项目无法读取' : s.title || s.id;
    const check = newer ? badge('b-bad','拒读 · layer_schema=' + s.layerSchema) :
      !readable ? badge('b-bad','无法读取 project.json') : badgeLight(s);
    const meta = readable ? `<div class="pj-sub"><span><span class="sr-only">项目编号</span>${esc(s.id)}</span><span class="sr-only">项目状态</span>${statusBadge('b-mut',s.status)}
      <span>隐私 · ${esc(s.privacy ?? '未标注')}</span><span>证书 ${esc(s.certCount ?? 0)} 份</span>${s.pendingCount ? badge('b-warn',s.pendingCount+' 项待签收') : ''}</div>` : '';
    return `<li><div class="pj-item"><div class="pj-item-main"><h3>${esc(title)}</h3>${meta}</div>
      <div class="pj-check"><span class="sr-only">校验结果</span>${check}</div>${readable ? `<a class="pj-more" href="${route(s.id,s.root)}" aria-label="查看项目 ${esc(title)}，目录 ${esc(s.root)}">查看详情 <span aria-hidden="true">→</span></a>` : ''}</div>
      <div class="pj-root"><span>项目目录</span><bdi>${esc(s.root)}</bdi></div></li>`;
  }).join('');
  return head + counts + `<h2 class="pj-label">项目档案</h2><ul class="pj-list">${rows}</ul>`;
}

export function renderProjectDetail(root, id, options = {}) {
  let d;
  try { d = projectDetail(root, options); }
  catch { return navHead('项目无法读取','保留原件，核对目录、文件格式和访问权限。','/project','返回项目台'); }
  return projectDetailMarkup(d, id);
}

export function projectDetailMarkup(v, id) {
  if (v.layerNewer) {
    return navHead('拒读 · 数据格式更新','项目数据格式与当前工具不兼容。先核对版本，再升级工具。','/project','返回项目台') +
      `<p class="pj-alert">layer_schema=${esc(v.layerSchema)}，未展示项目内容。</p>`;
  }
  if (!v.project || v.project.id !== id) return navHead('项目编号有变化','请从项目台重新选择目录。','/project','返回项目台');
  const light = checkLight({ ...v, failuresCount:v.failures?.length ?? 0 });
  const trouble = v.registryError || v.milestones?.some(m => m.signoff?.status === 'unmatched');
  const head = navHead(v.project.title || id, v.project.goal || '查看本项目的决策、任务和交付记录。', '/project', '返回项目台');
  const certRows = (v.certificates ?? []).map((c) => {
    const rev = c.recorded_revocation;
    const state = rev ? badge('b-bad', `已撤销：${rev.by} ${rev.at}「${rev.reason}」`)
      : c.revoked || c.log_revoked ? badge('b-bad','撤销记录需核对')
      : c.supersededDecision ? badge('b-warn', '随决策失效')
      : !c.clean || v.log?.broken ? badge('b-bad','证书需核对')
      : trouble || light.cls !== 'b-ok' ? badge('b-warn','项目待核对')
      : badge('b-ok', '有效');
    const extra = [
      c.revocationMismatch ? '撤销副本需核对' : '',
      (c.log_appended > 0 && c.clean && !rev && !c.revoked && !c.log_revoked) ? `出证后追加 ${c.log_appended} 条（不影响本证书）` : '',
      (c.signed_at_drift_seconds) ? `登记簿签收时刻与日志事件差 ${Math.abs(c.signed_at_drift_seconds)} 秒（以日志为准）` : '',
    ].filter(Boolean).join('；');
    return `<tr><td>${esc(c.file)}</td><td>${esc(c.milestone ?? '—')}</td><td>${state}</td><td class="meta">${esc(extra || '—')}</td></tr>`;
  }).join('');
  const fails = (v.failures ?? []).slice(0, 5).map((f) => `<li>[${esc(f.code)}] ${esc(f.path)}：${esc(f.actual)}</li>`).join('');
  // 2A-R1：决策块（独立区；已被取代显性标；手改 outcome → 与 verify 同口径红）
  const decFail = (dId) => (v.failures ?? []).some((f) => f.code === 'E_LOG_EVENT' && (f.path === `decisions/${dId}.json`));
  const decRows = (v.decisions ?? []).map((d) => {
    const os = d.outcome?.status ?? '—';
    const winner = d.outcome?.winner ? `: ${d.outcome.winner}` : '';
    const state = decFail(d.id) ? badge('b-bad', '与日志对不上') : d.superseded_by ? badge('b-warn', `已被 ${d.superseded_by} 取代`)
      : v.log?.broken ? badge('b-bad', '日志需核对') : os !== 'passed' ? badge('b-warn','未通过决策') : badge('b-ok', '与日志一致');
    return `<tr><td>${esc(d.id)}</td><td>${statusBadge(os === 'passed' ? 'b-ok' : os === 'unresolved' ? 'b-warn' : 'b-bad', os, winner)}</td><td>${esc(d.superseded_by ?? '—')}</td><td class="meta">工具 ${esc(d.tool_version ?? '—')} / 规格 ${esc(d.spec_version ?? '—')}</td><td class="meta">${esc((d.tasks ?? []).join(', ') || '无')}</td><td>${state}</td></tr>`;
  }).join('');
  // 2A-R2：任务块（孤儿 / status 与日志推导不一致显性标）
  const taskStatusFail = (tId) => (v.failures ?? []).find((f) => (f.code === 'E_TASK_STATUS' || f.code === 'E_LOG_EVENT') && (f.path === `tasks/${tId}.json:status` || f.path === `tasks/${tId}.json`));
  const taskRows = (v.tasks ?? []).map((t) => {
    const orphan = !(v.decisions ?? []).some((d) => d.id === t.parent_decision);
    const f = taskStatusFail(t.id);
    const state = orphan ? badge('b-bad', '孤儿任务（parent 不在决策里）') : f ? badge('b-bad', `与日志不一致：${f.actual ?? ''}`.slice(0, 60)) : v.log?.broken ? badge('b-bad','日志需核对') : badge('b-ok', '一致');
    return `<tr><td>${esc(t.id)}</td><td>${esc(t.title ?? '')}</td><td>${statusBadge('b-mut', t.status)}</td><td>${esc(t.parent_decision ?? '—')}</td><td>${state}</td></tr>`;
  }).join('');
  // 2A-R3：交付物块（内容状态四态）
  const dlState = (c) => {
    if (c === '一致') return badge('b-ok', '一致');
    if (String(c ?? '').includes('内容已变')) return badge('b-bad', '内容已改（改稿要重新登记）');
    if (String(c ?? '').includes('文件缺失')) return badge('b-bad', '文件缺失');
    if (String(c ?? '').includes('路径越界')) return badge('b-bad', '路径越界');
    return badge('b-warn', c ?? '—');
  };
  const dlRows = (v.deliverables ?? []).map((d) => `<tr><td>${esc(d.id)}</td><td>v${esc(d.version ?? '—')}</td><td class="meta">${esc(d.path ?? '')}</td><td>${esc(d.task ?? '—')}${d.taskTitle ? `「${esc(d.taskTitle)}」` : ''}</td><td>${dlState(d.content)}</td></tr>`).join('');
  // 2A-R4：签收明细（人/时刻/见证/自签/R49 差；没签收写「未发起」）
  const signCell = (so) => {
    if (!so || so.status === 'none') return `<span class="meta">未发起</span>`;
    if (so.status === 'unreadable') return '<span class="meta">请核对签收簿原件</span>';
    if (so.status === 'unmatched') return '<span class="meta">日志与签收簿不一致</span>';
    const parts = [];
    if (so.status === 'accepted') parts.push(`已签：${esc(so.by ?? '—')} ${esc(so.at ?? '—')}`);
    else if (so.status === 'pending') parts.push(`待签：${esc(so.by ?? '—')} ${esc(so.at ?? '—')} 发起`);
    else parts.push(esc(so.status));
    if (so.witness) parts.push(`见证 ${esc(so.witness)}`);
    if (so.selfSigned) parts.push(`自签「${esc(so.selfSignReason ?? '')}」`);
    if (so.signed_at_drift_seconds) parts.push(`⚠ 登记簿与日志差 ${Math.abs(so.signed_at_drift_seconds)} 秒（以日志为准）`);
    return `<span class="meta">${parts.join('；')}</span>`;
  };
  const msRows = (v.milestones ?? []).map((m) => `<tr><td>${esc(m.id)}</td><td>${esc(m.title ?? '')}</td><td>${statusBadge('b-mut', m.signoff?.status ?? 'none')}</td><td>${signCell(m.signoff)}</td><td class="meta">${esc(m.tasks?.join(', ') ?? '')}</td></tr>`).join('');
  const evRows = (v.log?.events ?? []).slice(-10).reverse().map((e) => `<li class="meta">${esc(e.at)} ${esc(e.kind)} ${esc(e.actor)} ${esc(e.summary)}</li>`).join('');
  const sections = [
    ['decisions','决策',['编号','结论','被取代','工具 / 规格','任务','状态'],decRows],
    ['tasks','任务',['编号','标题','状态','所属决策','核对'],taskRows],
    ['deliveries','交付物',['编号','版本','路径','所属任务','内容状态'],dlRows],
    ['milestones','里程碑与签收',['编号','标题','签收状态','签收明细','任务'],msRows],
    ['certificates','证书',['文件','里程碑','状态','备注'],certRows],
  ];
  const panels = sections.map(([key,name,cols,rows]) => `<section id="pj-${key}" class="card pj-block"><h3>${name}</h3>
    ${rows ? `<table aria-label="${name}"><thead><tr>${cols.map(h=>'<th>'+h+'</th>').join('')}</tr></thead>
    <tbody>${rows}</tbody></table>` : `<p class="pj-none">${v.brokenFiles?.length ? '部分记录无法读取，请先核对原件。' : '暂无'+name+'记录。'}</p>`}</section>`).join('');
  const index = [...sections, ['events','最近事件']].map(([k,n])=>`<a href="#pj-${k}">${n}</a>`).join('');
  return head + `<section class="pj-summary">
    <div class="pj-summary-row"><strong>${esc(id)}</strong>${statusBadge('b-mut',v.project.status)}
      <span>隐私 · ${esc(v.project.privacy ?? '—')}</span>${badge(light.cls,light.text)}
      <a href="/pending">查看待裁定 →</a></div>
    <div class="pj-root"><span>项目目录</span><bdi>${esc(v.root)}</bdi></div>
    ${trouble ? `<p class="pj-alert">${v.registryError ? '签收簿无法读取。请保留原件，核对文件格式或读取权限。' : '日志与签收簿不一致。请核对签收登记和目录。'}</p>` : ''}
    ${v.log?.broken ? `<div class="meta">${badge('b-bad', 'E_LOG_CHAIN：日志链已断（事件不可信）')}</div>` : ''}
    ${(v.adopted ?? []).length ? `<div class="meta">${badge('b-warn', `${v.adopted.length} 个对象是补记的（不是命令建的）：${v.adopted.map((x) => x.id).join('、')}`)}</div>` : ''}
    ${(v.selfSigned ?? []).length ? `<div class="meta">${badge('b-warn', `自签 ${v.selfSigned.length} 条：${v.selfSigned.map((x) => `${x.milestone}（${x.by}）`).join('、')}`)}</div>` : ''}
    ${fails ? `<div class="meta">校验异常（最多显示 5 条）<ul>${fails}</ul></div>` : ''}
  </section>
  <h2 class="pj-label">项目明细</h2><nav class="pj-index" aria-label="项目内容">${index}</nav>${panels}
  <section class="card pj-block" id="pj-events"><h3>最近事件</h3>
    ${evRows ? '<ol class="pj-log">'+evRows+'</ol>' : '<p class="pj-none">'+(v.log?.broken?'日志无法核对，请保留原件。':'暂无事件记录。')+'</p>'}
  </section>`;
}

export function renderPending(roots, options = {}) {
  return pendingMarkup(pendingSnapshot(roots, options));
}

export function pendingMarkup({ items, issues = [], roots }) {
  const head = navHead('待裁定', '只读查看待办。先核对项目原件，再由相应人员处理。', '/project', '返回项目台');
  if (!roots) return head + noRoots;
  const groups = [
    ['等裁定员','待决策人裁定','核对原结论和分歧，再决定如何处理。'],
    ['等标准侧','待标准侧签收','确认里程碑的验收条件与实际结果。'],
    ['等实现方','待实现方处理','核对记录、补齐证据，或按原签收办理出证。'],
  ];
  const jump = x => x.project ? `<a class="pj-to" href="${route(x.project,x.root)}">${esc(x.project)} →</a>` : '';
  const notice = issues.length ? `<section class="pj-alert"><h2>部分项目未读全</h2><p>下方仅列出能确认的事项。核对原文件或程序版本后再刷新。</p>
    <ul>${issues.map(x=>`<li>${jump(x)} ${esc(x.reason)}<div class="pj-root"><bdi>${esc(x.root)}</bdi></div></li>`).join('')}</ul></section>` : '';
  const blocks = groups.map(([who,title,intro]) => {
    const list = items.filter(x=>x.who===who);
    if (!list.length) return '';
    const rows = list.map(x => {
      const kind = x.kind === 'rulings 等裁定员' ? '平票或未决' : x.kind === '校验红或未完成' ? '校验需核对' : x.kind;
      const warn = x.kind === '校验红或未完成';
      const when = x.since ? '等待起点 '+x.since : '等待起点未记录';
      return `<li><div class="pj-item"><div class="pj-item-main"><div class="pj-sub">${badge(warn?'b-warn':'b-mut',kind)} ${jump(x)}</div>
        <strong>${esc(x.item)}</strong><small>${esc(when)}</small></div>
        <details><summary>处理提示</summary><code>${esc(x.hint)}</code></details></div>
        <div class="pj-root"><span>项目目录</span><bdi>${esc(x.root)}</bdi></div></li>`;
    }).join('');
    return `<section class="pj-pending"><h2 class="pj-label">${title} <span>${list.length}</span></h2><p>${intro}</p><ul class="pj-list">${rows}</ul></section>`;
  }).join('');
  const tally = `<p class="pj-total">已指定 ${roots} 个项目目录，列出 ${items.length} 项。组内按等待起点从早到晚排列，未记录时间的排在最后。</p>`;
  return head + notice + (blocks ? tally + blocks : issues.length ? '' :
    `<section class="pj-empty"><h2>没有待裁定事项。</h2><p>本次已查看 ${roots} 个项目目录。任务的最终验收请在任务追踪中另行核对。</p><a href="/tasks">查看任务追踪 →</a></section>`);
}

export { layerSchemaOf };

// 与工作概览共用外框。项目台本身只有可聚焦的链接和原生详情开关。
export const projectStyle = `
.pj-head,.pj-item,.pj-sub,.pj-index,.pj-root,.pj-summary-row{display:flex;align-items:center;gap:12px;min-width:0}
.pj-head{justify-content:space-between;margin:4px 0 26px;align-items:flex-start}
.pj-head h1{color:var(--ink);font-size:29px;line-height:1.4;font-weight:680;letter-spacing:-.02em;margin:0}
.pj-head p,.pj-pending p,.pj-empty p,.pj-total{color:#526c65;font-size:14px;margin:6px 0 0;line-height:1.85}
.pj-head>a,.pj-more,.pj-empty a,.pj-summary-row>a,.pj-to{font-weight:600;color:var(--brand);display:inline-flex;align-items:center;gap:8px;max-width:100%;min-height:36px}
.pj-head>a,.pj-more{white-space:nowrap;padding:6px 0;align-self:center}
.pj-head>a{border:1px solid #cddfd5;background:#fff;border-radius:10px;padding:9px 16px}
.pj-head>a:hover,.pj-index a:hover{background:#e3f2e9;color:#084b40}
.pj-more:hover,.pj-empty a:hover,.pj-to:hover,.pj-summary-row>a:hover{text-decoration:underline;text-underline-offset:4px}
.pj-counters{padding:22px 0;display:grid;grid-template-columns:repeat(4,1fr);color:#f8f9ed;background:#124b42;border-radius:18px}
.pj-counters>div{display:flex;align-items:baseline;justify-content:center;gap:13px;border-left:1px solid #ffffff29;min-width:0}
.pj-counters>div:first-child{border:0}.pj-counters strong{font:650 32px/1.3 'Segoe UI',system-ui;font-variant-numeric:tabular-nums}
.pj-counters span{font-size:14px;color:#e0eee6}.pj-counters>div:nth-child(n+3) strong{color:#ffd097}
.pj-label,.pj-empty h2,.pj-alert h2{font-size:19px;line-height:1.55;margin:26px 0 12px;color:#153f37;font-weight:650}
.pj-label span{font-size:14px;display:inline-block;color:#516860;margin-left:7px;font-weight:500}
.pj-pending .pj-label{margin-bottom:0}.pj-pending p{margin:5px 0 13px}.pj-total{margin:12px 0 20px}
.pj-list,.pj-empty,.pj-summary{background:white;border:1px solid var(--line);border-radius:17px;padding:0;margin:0}
.pj-list>li{display:block;padding:21px 24px 17px;border-top:1px solid var(--line)}
.pj-list>li:first-child{border-top:0}.pj-list>li:only-child{padding-block:23px}.pj-item{gap:24px}
.pj-item-main{min-width:0;flex:1}.pj-item-main strong,.pj-item-main h3{margin:0;display:block;line-height:1.55;font-size:17px;color:#173c36;font-weight:635}
.pj-item-main small{display:block;margin-top:6px;font-size:13px;color:#5b716b}
.pj-sub,.pj-root,.pj-summary-row,.pj-index{flex-wrap:wrap}.pj-sub{gap:5px 14px;margin:6px 0 0;color:#49635d;font-size:13px}
.pj-pending .pj-sub{margin:0 0 7px}.pj-to{min-height:27px}.pj-pending details{max-width:41%;font-size:13px;color:#435e54}
.pj-pending summary{cursor:pointer;font-weight:590;color:var(--brand);padding-block:8px}
.pj-pending code,.pj-empty pre{display:block;background:#f1f6f2;border-radius:10px;padding:13px 15px;font:13px/1.7 Consolas,monospace;color:#214c3f;white-space:pre-wrap;overflow-wrap:anywhere}
.pj-root{gap:5px 13px;margin-top:13px;line-height:1.65;font-size:13px;color:#506b62;align-items:baseline}
.pj-root>span{font-size:12px;color:#57716b;flex:none}.pj-root bdi{font:13px/1.65 Consolas,monospace;overflow-wrap:anywhere;min-width:0}
.pj-check{max-width:32%}.pj-check .badge,.pj-summary .badge,.pj-list .badge{font-size:13px;white-space:normal;line-height:1.7;padding:2px 9px;border-radius:8px}
.pj-summary,.pj-empty{padding:20px 24px}.pj-empty{max-width:760px;padding:26px 28px}
.pj-empty h2,.pj-alert h2{margin:0 0 8px}.pj-empty a{margin-top:6px}.pj-summary-row>a{margin-left:auto}
.pj-summary>.meta{margin-top:12px;font-size:14px}.pj-summary>.meta ul{padding-left:20px;margin:10px 0 0}
.pj-summary>.meta li{margin:7px 0;color:#8c392a}.pj-alert{background:#fff4e1;color:#7d4310;line-height:1.75;border:1px solid #efdbbb;border-radius:13px;padding:16px 20px;margin:14px 0}
.pj-alert ul,.pj-log{margin:12px 0 0;padding-left:20px}.pj-alert li+li{margin-top:12px}.pj-alert p{margin:0}.pj-alert h2{color:inherit}
.pj-alert .pj-root{margin-top:4px;color:#76502a}
.pj-index{margin:10px 0 16px;gap:6px 10px}.pj-index a{border-radius:9px;padding:8px 13px;background:#e6efe9;color:#194e42;font-weight:550}
.shell .card.pj-block{margin:14px 0;padding:20px 23px;scroll-margin-top:22px;border-radius:16px}
.shell .card.pj-block h3{font-size:18px;margin:0 0 11px;color:var(--ink)}
.pj-block table{table-layout:fixed}
@media(min-width:811px){
 #pj-decisions th:first-child,#pj-tasks th:first-child,#pj-deliveries th:first-child,#pj-milestones th:first-child{width:12%}
 #pj-decisions th:nth-child(4){width:26%}#pj-decisions th:nth-child(3),#pj-decisions th:nth-child(5){width:13%}
 #pj-tasks th:nth-child(2),#pj-deliveries th:nth-child(3),#pj-milestones th:nth-child(4){width:32%}
 #pj-deliveries th:nth-child(2),#pj-milestones th:last-child{width:13%}
 #pj-certificates th:nth-child(2){width:14%}#pj-certificates th:nth-child(3){width:35%}
}
.pj-block table td,.pj-block table th{overflow-wrap:anywhere;white-space:normal}
.pj-block table td .badge{white-space:normal;line-height:1.65;border-radius:7px}
.pj-none{margin:0;font-size:14px;color:var(--muted)}.pj-log{list-style:none;padding:0;margin:0}
.pj-log .meta{border-top:1px solid #e4ece6;padding:12px 0;line-height:1.75;font-size:13px;color:#36554e}
@media(max-width:1040px){.pj-counters>div{gap:8px}.pj-counters strong{font-size:27px}.pj-item{gap:16px}}
@media(max-width:700px){
 .pj-head{display:block;margin:5px 0 18px}.pj-head h1{font-size:24px}.pj-head>a{margin-top:13px;padding:7px 14px}
 .pj-counters{padding:16px 0;border-radius:15px}.pj-counters>div{flex-direction:column;gap:3px;align-items:center}
 .pj-counters strong{font-size:23px}.pj-counters span{font-size:12px}
 .pj-list>li,.pj-list>li:only-child,.pj-empty,.pj-summary,.shell .card.pj-block{padding:16px}
 .pj-item{flex-wrap:wrap;gap:12px}.pj-item-main{flex:1 0 100%}.pj-item-main strong,.pj-item-main h3{font-size:16px}
 .pj-check{max-width:100%}.pj-more{margin-left:auto}.pj-root{border-top:1px solid #e9efec;padding-top:10px;margin-top:10px}
 .pj-pending details{width:100%;max-width:none}.pj-pending summary{padding:8px 0}
 .pj-index{display:grid;grid-template-columns:1.2fr 1fr 1fr;gap:7px;margin-top:10px}.pj-index a{padding:9px 4px;font-size:13px;text-align:center}
 .pj-summary-row{gap:9px}.pj-summary-row>a{margin-left:0}.pj-pending .pj-sub{margin-bottom:8px}
 .pj-label{font-size:18px}.pj-counters>div{padding:0 1px}.pj-check .badge{font-size:12px}.pj-root bdi{font-size:12px}
}
@media(max-width:370px){.pj-counters span{font-size:11px}.pj-index a{font-size:12px}.pj-list>li,.pj-list>li:only-child,.pj-empty,.pj-summary,.shell .card.pj-block{padding:13px}}
@media print{.pj-index{display:none}.pj-counters{background:white;color:#203d35;border:1px solid var(--line)}.pj-counters span,.pj-counters>div:nth-child(n+3) strong{color:inherit}.pj-list>li,.pj-block tr{break-inside:avoid}}
`;
