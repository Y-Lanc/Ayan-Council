// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 替补留痕：真发生顶替时记一行「谁替谁、原因」。替补本身必须在 freeze 前写进 roster（规格 §2.3）。
import fs from 'node:fs';
import { assertActiveSeat } from './providers.mjs';
import path from 'node:path';
import { loadCouncil, assert, readJson, writeJson, nowStamp } from './validate.mjs';

const isText = (v) => typeof v === 'string' && v.trim() !== '';

// 追加模式：只追加、不改旧行
export function substitute(councilDir, { seat, modelKey, reason } = {}) {
  const dir = path.resolve(councilDir);
  const C = loadCouncil(dir);
  const backups = C.roster.backup ?? [];
  assert(backups.length > 0, 'E_NO_BACKUP', '这场没有登记替补（roster.backup 为空）：替补必须在 freeze 前写进议题包并解析成功', {});
  const cands = backups.filter((b) => b.for === seat);
  assert(cands.length > 0, 'E_NO_BACKUP', `没有替「${String(seat)}」登记的替补`, { seat, have: backups.map((b) => b.for) });
  let pick = null;
  if (modelKey) pick = cands.find((b) => b.model_key === modelKey) ?? null;
  else if (cands.length === 1) pick = cands[0];
  assert(pick !== null, 'E_USAGE', modelKey ? `替「${seat}」的替补里没有 ${modelKey}` : `替「${seat}」登记了 ${cands.length} 个替补，用 --by <model_key> 指定`, { seat, modelKey: modelKey ?? null });
  assert(isText(reason), 'E_USAGE', '必须写 --reason：为什么换（规格要求记一行「替补：谁替谁、原因」）', {});

  assertActiveSeat(pick.provider_model, pick);
  const file = path.join(dir, 'substitutions.json');
  const list = fs.existsSync(file) ? readJson(file) : [];
  assert(Array.isArray(list), 'E_SUBSTITUTION', 'substitutions.json 必须是数组', {});
  const record = {
    at: nowStamp(), seat, model_key: pick.model_key, provider_model: pick.provider_model, route: pick.route, reason: reason.trim(),
  };
  list.push(record);
  writeJson(file, list);
  return { record, count: list.length };
}
