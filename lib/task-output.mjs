// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

// Only deterministic, known output names are replayed. Never run anything
// returned by a seat. No other files or directory entries may be adopted.
import fs from 'node:fs';
import { assert } from './error.mjs';
import { checkedPath, digest } from './task-paths.mjs';

const code = 'E_STATE';
const state = ok => assert(ok, code, '自动回件与本次记录不一致，请保留原件，核对后再恢复');
const namesFor = texts => texts && Object.hasOwn(texts, 'partial.md') ?
  ['partial.md', 'unknowns.json'] : ['conclusion.md', 'result.json'];

export function problemOutput({ partial, unknowns }) {
  return { 'partial.md': (partial || '本次未取得可保存的正文。') + '\n',
    'unknowns.json': JSON.stringify(unknowns, null, 2) + '\n' };
}

export function readyOutput(value) {
  return { 'conclusion.md': value.conclusion + '\n', 'result.json': JSON.stringify(value, null, 2) + '\n' };
}

export function outputDigest(texts) {
  const names = namesFor(texts);
  state(texts && typeof texts === 'object' && !Array.isArray(texts) && Object.keys(texts).length === names.length);
  const files = names.map(name => {
    state(Object.hasOwn(texts, name) && typeof texts[name] === 'string' && texts[name].length > 0);
    return { path: name, bytes: Buffer.byteLength(texts[name]), sha256: digest(texts[name]) };
  });
  return digest(JSON.stringify(files));
}

export function replyStep(dir, texts, expected) {
  state(outputDigest(texts) === expected);
  const names = namesFor(texts);
  function inspect(complete = false) {
    const out = checkedPath(dir, 'out', { kind: 'dir', code });
    state(fs.readdirSync(out).every(name => names.includes(name)));
    return names.map(name => {
      const file = checkedPath(out, name, { code, missing: !complete });
      const bytes = Buffer.from(texts[name]);
      const got = fs.existsSync(file) ? fs.readFileSync(file) : null;
      if (got) state(got.length <= bytes.length && got.equals(bytes.subarray(0, got.length)));
      if (complete) state(got?.length === bytes.length);
      return { file, got, bytes };
    });
  }
  inspect();
  return () => {
    for (const { file, got, bytes } of inspect()) {
      if (got?.length === bytes.length) continue;
      if (!got) fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
      const fd = fs.openSync(file, 'r+');
      try {
        const st = fs.fstatSync(fd);
        state(st.isFile() && st.nlink === 1 && st.size === (got ?? bytes).length);
        state(fs.readFileSync(fd).equals(got ?? bytes));
        // Continue at the exact byte offset, even halfway through a character.
        if (got) fs.writeFileSync(fd, bytes.subarray(got.length));
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
    }
    inspect(true);
  };
}
