// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 七类入口常量（M3 只读硬门：从 store.mjs 抽出——readonly.mjs 只 import 这里，不经过 store 的写函数）
export const KINDS = {
  decision: { dir: 'decisions', prefix: 'D', example: 'D01', label: '决策', fileRe: /^D\d{2,}\.json$/ },
  task: { dir: 'tasks', prefix: 'T', example: 'T01', label: '任务', fileRe: /^T\d{2,}\.json$/ },
  milestone: { dir: 'milestones', prefix: 'M', example: 'M01', label: '里程碑', fileRe: /^M\d{2,}\.json$/ },
  deliverable: { dir: 'deliverables', prefix: 'DL', example: 'DL01', label: '交付物', fileRe: /^DL\d{2,}\.json$/ },
};
export const LOG_HEADER = '# 项目日志（只追加；每条引用上一条哈希，改历史会被 verify 抓到）\n';

// R50 撤销权限（纯函数+纯常量，放这里让 verify / readonly / commands 三方共用而无循环依赖）：
// 只有决策人或标准侧能撤（实现方、发起人都不行，跟签收同一条线）；COUNCIL_REVOKERS 可追加。
export const REVOKERS = new Set(['裁定员', '决策人', '签收员', '标准侧']);
export const isRevoker = (by) =>
  REVOKERS.has(by) || String(process.env.COUNCIL_REVOKERS ?? '').split(',').map((s) => s.trim()).filter(Boolean).includes(by);
