// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// project-log.md 的哈希链（R23/R24）：每条一行、只追加；
// 本条 sha = sha256(prev原文 + "\n" + 去掉 " sha=…" 的本条正文)。
// prev 为 "genesis"（首条）或上一条 sha 的十六进制原文。
import { sha256Text } from '../validate.mjs';

const LINE = /^- (\S+) (\S+) (\S+) (.+) prev=(genesis|[0-9a-f]{64}) sha=([0-9a-f]{64})$/;

// 切出「参与链校验的行」：空行与 # 开头的说明行跳过，其余必须匹配条目格式。
// 导出给 events.mjs：按事件重算（R14 / 事件↔对象）要走同一个切法，别再写第二份解析。
export function parseLines(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = LINE.exec(line);
    if (!m) return { ok: false, badLine: line.slice(0, 120) };
    out.push({
      raw: line,
      at: m[1], kind: m[2], actor: m[3], summary: m[4],
      prev: m[5], sha: m[6],
      body: line.replace(/ sha=[0-9a-f]{64}$/, ''),
    });
  }
  return { ok: true, entries: out };
}

export function chainSha(prevRaw, body) {
  return sha256Text(String(prevRaw) + '\n' + String(body));
}

// 全链重算。返回 { ok, head_sha256, length, failures }。
export function verifyLogChain(text) {
  const failures = [];
  const parsed = parseLines(text);
  if (!parsed.ok) {
    return { ok: false, head_sha256: null, length: 0, failures: [{ code: 'E_LOG_CHAIN', path: 'project-log.md', expected: '每条形如 `- <时间> <kind> <actor> <摘要> prev=… sha=…`', actual: parsed.badLine, next: '修这条的格式（不能改已有条目的内容；新信息追加新条）' }] };
  }
  const entries = parsed.entries;
  let prev = 'genesis';
  for (const e of entries) {
    if (e.prev !== prev) {
      failures.push({ code: 'E_LOG_CHAIN', path: 'project-log.md', expected: `prev=${prev}`, actual: `prev=${e.prev}`, next: '每条的 prev 必须是上一条的 sha（首条 genesis）；日志只追加不许改历史' });
      return { ok: false, head_sha256: null, length: entries.length, failures };
    }
    const want = chainSha(prev, e.body);
    if (want !== e.sha) {
      failures.push({ code: 'E_LOG_CHAIN', path: 'project-log.md', expected: `sha=${want}`, actual: `sha=${e.sha}`, next: '这条正文被改过：日志只追加；恢复原文或从完好处起新链并说明' });
      return { ok: false, head_sha256: null, length: entries.length, failures };
    }
    prev = e.sha;
  }
  return { ok: true, head_sha256: entries.length ? entries[entries.length - 1].sha : null, length: entries.length, failures };
}

// 追加一条（M1 的命令层用；M0 先给测试与样例用）
export function appendLog(text, { at, kind, actor, summary }) {
  const parsed = parseLines(text);
  if (!parsed.ok) throw new Error('日志链已断，拒绝追加：先修复或另起新链（坏行：' + parsed.badLine.slice(0, 80) + '）');
  const prev = parsed.entries.length ? parsed.entries[parsed.entries.length - 1].sha : 'genesis';
  const body = `- ${at} ${kind} ${actor} ${summary} prev=${prev}`;
  const sha = chainSha(prev, body);
  const nl = text.length && !text.endsWith('\n') ? '\n' : '';
  return { text: text + nl + body + ` sha=${sha}\n`, sha };
}
