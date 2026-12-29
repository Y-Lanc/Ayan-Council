// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 拒收用的错误类型。所有校验失败都抛它，由 council.mjs 统一打印和定退出码。
export class CouncilError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'CouncilError';
    this.code = code;
    this.detail = detail;
  }
}

// 手写断言：条件不成立就拒收。
export function assert(cond, code, message, detail) {
  if (!cond) throw new CouncilError(code, message, detail);
}
