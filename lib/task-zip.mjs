// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import { assert } from './error.mjs';
import { relativeParts } from './task-paths.mjs';

// A reproducible ZIP of known files only. STORE keeps binary results intact,
// including on Node 20. The UTF-8 flag and DOS 1980-01-01 date are fixed.
// The CRC is required by ZIP. Task and project records use SHA-256.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

function zipCrc(bytes) {
  let value = -1;
  for (const byte of bytes) value = (value >>> 8) ^ table[(value ^ byte) & 255];
  return (~value) >>> 0;
}

const limit = ok => assert(ok, 'E_RESULT_SHAPE', '文件数、名称或大小超过当前 ZIP 格式上限，请分卡交付');

export function zipFiles(entries) {
  const local = [], central = [], seen = new Set();
  let offset = 0, directorySize = 0;
  limit(entries.length > 0 && entries.length < 0xffff);
  for (const { name, bytes } of entries) {
    const key = relativeParts(name, 'E_RESULT_SHAPE').join('/').normalize('NFC').toLowerCase();
    assert(!seen.has(key) && !name.includes('\\') && Buffer.isBuffer(bytes), 'E_RESULT_SHAPE', '候选文件名重复或内容格式不符');
    seen.add(key);
    const raw = Buffer.from(name, 'utf8');
    assert(raw.toString('utf8') === name, 'E_RESULT_SHAPE', '候选文件名不是有效的 UTF-8');
    limit(raw.length > 0 && raw.length <= 0xffff && bytes.length < 0xffffffff);
    const record = Buffer.alloc(30);
    record.writeUInt32LE(0x04034b50, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(0x800, 6);
    record.writeUInt16LE(0x21, 12);
    record.writeUInt32LE(zipCrc(bytes), 14);
    record.writeUInt32LE(bytes.length, 18);
    record.writeUInt32LE(bytes.length, 22);
    record.writeUInt16LE(raw.length, 26);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50, 0);
    index.writeUInt16LE(20, 4);
    record.copy(index, 6, 4);
    index.writeUInt32LE(offset, 42);
    local.push(record, raw, bytes);
    central.push(index, raw);
    directorySize += index.length + raw.length;
    offset += record.length + raw.length + bytes.length;
    limit(offset + directorySize + 22 < 0xffffffff);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
