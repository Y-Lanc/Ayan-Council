// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assert } from './error.mjs';
import { checkedPath, digest } from './task-paths.mjs';
import { verifyReceipt } from './task-receipt.mjs';
import { zipFiles } from './task-zip.mjs';

const code = 'E_RESULT_SHAPE';
const shape = (ok, message = '候选文件、验收或清单与本次记录不符，请保留原件，重新核对') => assert(ok, code, message);
const nameFor = id => {
  shape(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id));
  return 'candidate-' + id + '.zip';
};

// Only the checked output files go into the bundle. Exclude the card
// directory, environment, journal and raw verification output.
export function buildCandidate(dir, card) {
  const receipt = verifyReceipt(dir, card);
  const a = card.attempts.at(-1);
  const v = card.verification;
  shape(v?.sha256 === receipt.sha256 && v.attempt_id === a.id &&
    isDeepStrictEqual(receipt.files, card.receipt.files) &&
    isDeepStrictEqual(a.receipt, card.receipt) && v.results.length === card.verify_commands.length &&
    v.results.every((r, i) => r.status === 0 && isDeepStrictEqual(r.argv, card.verify_commands[i])));
  const mode = a.mode;
  const scope = mode === 'demo' ? 'demo' : card.source?.kind === 'project-task-v1' ? 'project' : 'standalone';
  const manifest = {
    format: 'council-candidate-v1', scope, id: card.id, attempt: a.id, mode,
    revision_sha256: a.revision_sha256, council: card.council,
    source: card.source ?? null, question: card.question, acceptance: card.acceptance ?? null,
    materials: card.materials.map(({ path, sha256, bytes }) => ({ path, sha256, bytes })),
    receipt_sha256: receipt.sha256, files: receipt.files, verified_at: v.at,
    checks: v.results.map(({ status, output_sha256, plan_sha256 }) => ({ status, output_sha256, plan_sha256 })),
  };
  const text = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  const rows = [{ name: 'manifest.json', bytes: text }];
  for (const item of receipt.files) {
    const bytes = fs.readFileSync(checkedPath(dir, 'out/' + item.path, { code }));
    shape(bytes.length === item.bytes && digest(bytes) === item.sha256);
    rows.push({ name: 'files/' + item.path, bytes });
  }
  const bytes = zipFiles(rows);
  const record = {
    path: nameFor(a.id), scope, attempt_id: a.id, bytes: bytes.length, sha256: digest(bytes),
    manifest_sha256: digest(text), receipt_sha256: receipt.sha256,
  };
  return { bytes, manifest, record, value: receipt.value, conclusion: rows.find(x => x.name === 'files/conclusion.md').bytes.toString('utf8') };
}

function current(dir, card) {
  const pack = buildCandidate(dir, card);
  const a = card.attempts.at(-1);
  shape(isDeepStrictEqual(card.candidate, pack.record) && isDeepStrictEqual(a.candidate, pack.record) &&
    isDeepStrictEqual(card.verification, a.verification));
  return pack;
}

export function candidatePath(dir, item) {
  const ref = item.candidate;
  shape(ref?.attempt_id === item.id && ref.path === nameFor(item.id));
  const file = checkedPath(dir, ref.path, { code });
  shape(fs.statSync(file).size === ref.bytes && digest(fs.readFileSync(file)) === ref.sha256);
  return file;
}

export function verifiedCandidate(dir, card) {
  const pack = current(dir, card);
  const file = candidatePath(dir, card.attempts.at(-1));
  return { ...pack, file };
}

// Called under the work lock. The verification is in the pending record
// before any bytes are written. Complete only an exact byte prefix.
export function candidateStep(dir, card, { pending = false } = {}) {
  const { record, bytes } = current(dir, card);
  const inspect = () => {
    const file = checkedPath(dir, record.path, { code, missing: true });
    const got = fs.existsSync(file) ? fs.readFileSync(file) : null;
    shape(!got || (pending && got.length <= bytes.length && got.equals(bytes.subarray(0, got.length))),
      '候选位置已有其他内容，请先核对原件，不会自动覆盖');
    return { file, got };
  };
  inspect();
  return () => {
    const { file, got } = inspect();
    if (got?.length !== bytes.length) {
      const fd = fs.openSync(file, got ? 'r+' : 'wx+', 0o600);
      try {
        const st = fs.fstatSync(fd);
        shape(st.isFile() && st.nlink === 1 && st.size === (got?.length ?? 0));
        if (got) shape(fs.readFileSync(fd).equals(got));
        fs.writeFileSync(fd, bytes.subarray(got?.length ?? 0));
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
    }
    candidatePath(dir, card.attempts.at(-1));
  };
}

export function candidateReview(dir, card) {
  const { file, record, manifest, value, conclusion } = verifiedCandidate(dir, card);
  return { id: card.id, status: card.status, head: card.journal_head, candidate: record, file, manifest, value, conclusion,
    approved_by: card.approved_by, verification: card.verification, review: card.review ?? null,
    handoff: record.scope === 'project' ? 'handoff/work/' + card.id + '/delivery.zip' : null };
}
