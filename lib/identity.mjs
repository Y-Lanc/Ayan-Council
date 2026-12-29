// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
import { CouncilError } from './error.mjs';

// 1.x 署名由调用方自报，只防误操作，不验证身份。实现方名单仅用于解释拒绝原因。
export const IMPLEMENTERS = Object.freeze(['实施甲', '实施乙', 'implementer-a', '实现方']);
export const SIGNERS = Object.freeze(['签收员', '裁定员']);

const nameOf = (by) => typeof by === 'string' ? by.trim() : '';

// 裁定权限独立于签收名单。新增签收人不能授予裁定权。
export function assertDecisionMaker(by, { action = '裁定', code = 'E_ISSUE' } = {}) {
  const who = nameOf(by);
  if (who !== '裁定员') {
    throw new CouncilError(code, '只有决策人能' + action + '（--by 裁定员）。身份是自报字符串，防误操作、不防冒充。', { by: who });
  }
  return who;
}

export function assertSigner(by, { action = '签收', code = 'E_SIGNOFF' } = {}) {
  const who = nameOf(by);
  if (!who) {
    throw new CouncilError(code, '没有签名人（by 缺失或全空白）：无署名不能' + action + '。', { by: who });
  }
  if (!SIGNERS.includes(who)) {
    const reason = IMPLEMENTERS.includes(who)
      ? '实现方不得代签（规格 §2.8）。'
      : '不在签名人名单里。';
    throw new CouncilError(code, '签名「' + who + '」' + reason + action + '只认 ' + SIGNERS.join(' / ') + '。', { by: who });
  }
  return who;
}

// 发起和留痕只要求署名，不要求签收权限。
export function assertAuthor(by, { action = '发信', code = 'E_USAGE' } = {}) {
  const who = nameOf(by);
  if (!who) {
    throw new CouncilError(code, action + '必须用 --by 明确署名，不能留空。', { by: who });
  }
  return who;
}
