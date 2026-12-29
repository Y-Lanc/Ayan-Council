// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 结论出图：纯字符串拼 SVG，零依赖、不联网。只有票表矩阵（候选 × 常驻席）+ 结果列。
// 图是给人一眼看分歧的；任何数字都以 tally.json 为准，这里不重算。

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 粗估字宽：CJK 按 2 个字符宽算，用来截断候选标题。
const w = (s) => [...String(s)].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
const fit = (s, max) => {
  const t = String(s);
  if (w(t) <= max) return t;
  let out = '';
  for (const c of t) {
    if (w(out + c) > max - 1) break;
    out += c;
  }
  return `${out}…`;
};

const MARK = {
  yes: { text: '✓', fill: '#e3f6e6', stroke: '#8fce9c', title: '赞成' },
  no: { text: '✗', fill: '#fde5e5', stroke: '#e3a3a3', title: '反对' },
  void: { text: '废', fill: '#fff3d6', stroke: '#e2c583', title: '作废（计入分母，不计入赞成）' },
  abstain: { text: '弃', fill: '#eef1f5', stroke: '#b9c2cf', title: '弃权（在场但没给这条投票）' },
  absent: { text: '缺', fill: '#fafafa', stroke: '#d6d6d6', title: '缺席（不减分母）' },
};

const OUTCOME_LABEL = {
  passed: '通过',
  failed: '不通过',
  abstained: '弃权',
  unresolved: '未决',
};

/**
 * @param {{ packet: object, detail: object }} args  detail = tally.json（见契约 §9.1）
 * @returns {string} 完整 SVG 文本
 */
export function chartSvg({ packet = {}, detail = {} } = {}) {
  const rows = Array.isArray(detail.candidates) ? detail.candidates : [];
  const seats = (Array.isArray(detail.seats) ? detail.seats : []).filter((s) => s.standing);
  const T = detail.threshold ?? packet.threshold ?? { num: 0, den: 0 };

  const LEFT = 240;          // 候选名一列
  const CW = 74;             // 每席一格
  const RW = 40;             // 行高
  const RIGHT = 190;         // 结果 + 理由
  const TOP = 96;
  const width = LEFT + seats.length * CW + RIGHT + 32;
  const height = TOP + rows.length * RW + 74;

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="-apple-system, Segoe UI, Microsoft YaHei, sans-serif">`);
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);

  // 标题区
  const status = detail.status === 'ok' ? '结论有效' : '建议稿（常驻在场不足）';
  parts.push(`<text x="16" y="30" font-size="17" font-weight="600" fill="#1b1f24">${esc(fit(detail.id ?? packet.id ?? '', 46))}</text>`);
  parts.push(`<text x="16" y="52" font-size="12" fill="#57606a">${esc(status)}　门槛 ${esc(`${T.num}/${T.den}`)}　投票轮 ${esc(detail.voting_round ?? '')}　模式 ${esc(detail.mode ?? packet.mode ?? '')}</text>`);
  parts.push(`<text x="16" y="70" font-size="11" fill="#8b949e">sha256 ${esc(String(detail.packet_sha256 ?? '').slice(0, 16))}…　生成 ${esc(detail.generated_at ?? '')}</text>`);

  // 表头
  const headY = TOP - 8;
  parts.push(`<text x="16" y="${headY}" font-size="12" font-weight="600" fill="#57606a">候选</text>`);
  seats.forEach((s, i) => {
    const x = LEFT + i * CW + CW / 2;
    parts.push(`<text x="${x}" y="${headY}" font-size="12" font-weight="600" fill="#57606a" text-anchor="middle">${esc(s.seat)}</text>`);
  });
  parts.push(`<text x="${LEFT + seats.length * CW + 12}" y="${headY}" font-size="12" font-weight="600" fill="#57606a">结果</text>`);

  // 行
  rows.forEach((c, r) => {
    const y = TOP + r * RW;
    if (r % 2 === 0) parts.push(`<rect x="8" y="${y}" width="${width - 16}" height="${RW}" fill="#fbfcfd"/>`);
    parts.push(`<text x="16" y="${y + RW / 2 + 4}" font-size="12" fill="#1b1f24">${esc(`${c.candidate_id} ${fit(c.title ?? '', 26)}`)}</text>`);
    seats.forEach((s, i) => {
      const cell = (c.cells ?? {})[s.seat] ?? { mark: 'absent' };
      const m = MARK[cell.mark] ?? MARK.absent;
      const x = LEFT + i * CW + 6;
      parts.push(`<rect x="${x}" y="${y + 5}" width="${CW - 12}" height="${RW - 10}" rx="6" fill="${m.fill}" stroke="${m.stroke}"${cell.mark === 'absent' ? ' stroke-dasharray="3 3"' : ''}><title>${esc(`${s.seat}：${m.title}${cell.problem ? `（${cell.problem}）` : ''}`)}</title></rect>`);
      parts.push(`<text x="${x + (CW - 12) / 2}" y="${y + RW / 2 + 4}" font-size="13" fill="#3d444d" text-anchor="middle">${esc(m.text)}</text>`);
    });
    const label = OUTCOME_LABEL[c.outcome] ?? String(c.outcome ?? '');
    const color = c.outcome === 'passed' ? '#1a7f37' : c.outcome === 'failed' ? '#b42318' : '#8a6d1f';
    parts.push(`<text x="${LEFT + seats.length * CW + 12}" y="${y + RW / 2 + 4}" font-size="12" font-weight="600" fill="${color}">${esc(`${label}${c.outcome === 'passed' ? ` ${c.yes}/${T.den}` : ''}`)}</text>`);
    parts.push(`<text x="${LEFT + seats.length * CW + 96}" y="${y + RW / 2 + 4}" font-size="11" fill="#6e7781">${esc(fit(c.reason ?? '', 16))}</text>`);
  });

  // 图例 + 缺席人
  const legendY = height - 34;
  let lx = 16;
  for (const [k, m] of Object.entries(MARK)) {
    parts.push(`<rect x="${lx}" y="${legendY - 10}" width="14" height="14" rx="3" fill="${m.fill}" stroke="${m.stroke}"/>`);
    parts.push(`<text x="${lx + 20}" y="${legendY + 1}" font-size="11" fill="#57606a">${esc(m.text)} ${esc(m.title.split('（')[0])}</text>`);
    lx += 24 + w(`${m.text} ${m.title.split('（')[0]}`) * 6.2;
  }
  const absent = (detail.quorum?.absent ?? []).join('、');
  if (absent) parts.push(`<text x="16" y="${height - 12}" font-size="11" fill="#b42318">缺席：${esc(absent)}（缺席不减分母，缺席 ≠ 同意）</text>`);

  parts.push('</svg>');
  return `${parts.join('\n')}\n`;
}
