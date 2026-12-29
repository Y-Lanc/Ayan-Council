// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 契约常量：字段清单、枚举、正则。只放常量不放逻辑；改这里 = 走契约变更。
// 场次数据的格式版本。新版本必须能读旧场次（只加不改）；旧工具遇到更高版本要明确拒绝，
// 而不是硬读出一份似是而非的结论——证据目录里读错比读不了更糟。
export const DATA_SCHEMA = 1;

export const CONTRACT = Object.freeze({
  // 三个交换文件 + 旁路文件的字段，顺序即写盘顺序
  packet: { keys: ['id', 'mode', 'privacy', 'question', 'rounds', 'threshold', 'created', 'seats'], optional: ['backup'] },
  seatKeys: ['seat', 'model_key', 'provider_model', 'route', 'standing'],
  // v1.7：替补必须带跨侧稳定名 model_key；provider_model 只是给人看的，可选
  backupKeys: ['for', 'model_key'],
  backupOptional: ['provider_model'],
  rosterBackupKeys: ['for', 'model_key', 'provider_model', 'route'],
  rosterKeys: ['packet_sha256', 'resolved_at', 'seats', 'missing'],
  rosterOptional: ['backup'],   // 旧场次没有这一栏也读得动
  rosterSeatKeys: ['model_key', 'provider_model', 'route', 'standing'],
  ballotKeys: ['seat', 'provider_model', 'round', 'packet_sha256', 'votes', 'preferred', 'unresolved_fatal_objection'],
  voteKeys: ['candidate_id', 'recommend', 'reason', 'falsifier'],
  voteOptional: ['evidence'],   // 缺省 = 空数组 = 该票作废（规格：没给依据的票作废，不是拒收整张票）
  evidenceKeys: ['kind', 'ref'],
  candidateKeys: ['candidate_id', 'title', 'summary'],
  candidatesKeys: ['candidates'],
  candidatesOptional: ['note'],
  responseKeys: ['advisory_id', 'response', 'reason'],
  responsesFileKeys: ['advisory_responses'],
  rulingKeys: ['decision', 'decided_by', 'reason'],
  conclusionKeys: [
    'packet_sha256', 'status',
    'passed', 'failed', 'abstained', 'unresolved',
    'votes', 'advisory', 'advisory_responses', 'seat_failures', 'chair_rulings', 'evidence_index',
  ],

  modes: ['proposal', 'evaluate', 'solve'],
  privacies: ['官方', '中转', '本机'],
  routes: ['direct', 'relay', 'local'],
  // 规格 4.1.1 的表，照字面
  // v1.6：逐席校验，不要求全场同 route；中转档允许 direct（直连比中转更严）
  allowedRoutes: Object.freeze({ 本机: ['local'], 中转: ['relay', 'direct', 'local'], 官方: ['direct', 'relay', 'local'] }),
  failClasses: ['429', '502', 'timeout', 'no_vote'],
  responses: ['采纳', '不采纳', '部分'],
  evidenceKinds: ['file', 'url'],
  statuses: ['ok', 'incomplete'],

  softSeatLimit: 8,     // 超过只警告（规格 2.1：软上限）
  maxCandidates: 12,
});

// provider 前缀 → 线路类别。声明 route 必须与实际线的一致，否则「隐私×线路」只是字符串分类（审查 R5）。
export const ROUTE_CLASS = Object.freeze({
  // 通用前缀优先：自己起名 `direct/xxx`、`relay/xxx`、`local/xxx` 就能直接用。
  // 下面几个是常见公有厂商的便利默认；用别的厂商在 providers.local.json 的 _routePrefixes 里声明，声明优先。
  direct: ['direct/', 'zhipu-open/', 'deepseek/', 'openai/'],
  relay: ['relay/', 'anthropic/'],
  local: ['local/', 'ollama/'],
});

export const RE = Object.freeze({
  id: /^[a-z0-9][a-z0-9-]{3,63}$/,
  seat: /^[a-z][a-z0-9_-]{0,31}$/,
  modelKey: /^[a-z0-9][a-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/,
  // 契约 §2：时区必填，且必须带冒号（Z 或 ±HH:MM）
  created: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/,
  threshold: /^(\d{1,2})\/(\d{1,2})$/,
  candidate: /^K\d{2}$/,
  sha256: /^[0-9a-f]{64}$/,
  url: /^https?:\/\/[^\s]+$/i,
  agentName: /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/,
  // Windows 保留设备名：`votes/con.json` 这类文件在 Windows 上写不出来（判定只看第一个点之前的名字）
  reservedName: /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/,
});
