// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// M1 R38–R43：只读重推。输入 = votes/ + candidates.json + roster.json；
// 输出 = 每候选 yes/no/void，与 tally.json 逐项比对。不写任何盘（R41）。
// 版本不同 → retally: "unsupported(version)"，不拉红但显式列（R40）；超时/异常 → "timeout"/"error"。
// 两层比对，两个方向都查集合完整（复核 A-5：只比「登记表里有的」「重推里出现的」，漏掉的那一边就是洞）：
//   ① 票 sha：tally.json.inputs.votes[席] ↔ votes/<席>.json 实际 sha——票的**任意字节**改动都在这里被抓（R43）；
//      常驻席有票却没在登记表里 = 登记表被删过一项，同样不一致；
//   ② 结论重推：从票 validateBallot 重推每个候选的 yes/no/void，与 tally.candidates 逐字段比对（R39）；
//      候选清单里的每个候选都参与比对，票表里多出来的行也报。
import fs from 'node:fs';
import path from 'node:path';
import { sha256File, extractJson, validateBallot } from '../validate.mjs';

// R46：时间预算可调。缺省 2000（R42 的口径）；环境变量 COUNCIL_RETALLY_TIMEOUT_MS 可改——
// 只接受十进制整数（0x10 / 1e3 / 小数一律当没设，复核 M2C-12），0 与负数 = 立即超时（确定性，测试用它逼出超时）。
const envTimeoutMs = () => {
  const m = /^-?\d+$/.exec(String(process.env.COUNCIL_RETALLY_TIMEOUT_MS ?? '').trim());
  return m ? Number(m[0]) : 2000;
};

export function retally(councilAbs, { timeoutMs = envTimeoutMs() } = {}) {
  const t0 = Date.now();
  const result = { retally: 'ok', mismatches: [], detail: null };
  const bad = (candidate_id, field, expected, actual) => result.mismatches.push({ candidate_id, field, expected, actual });
  try {
    const tally = JSON.parse(fs.readFileSync(path.join(councilAbs, 'tally.json'), 'utf8'));
    const roster = JSON.parse(fs.readFileSync(path.join(councilAbs, 'roster.json'), 'utf8'));
    const registered = tally.inputs?.votes ?? {};
    const seats = Object.keys(roster.seats ?? {});
    const hasVote = (seat) => fs.existsSync(path.join(councilAbs, 'votes', seat + '.json'));
    // ① 票 sha 比对（R43 的抓法）
    for (const [seat, want] of Object.entries(registered)) {
      if (!hasVote(seat)) { bad(seat, 'votes 文件', 'sha256=' + String(want).slice(0, 12) + '…', '缺失'); continue; }
      const got = sha256File(path.join(councilAbs, 'votes', seat + '.json'));
      if (got !== want) bad(seat, 'votes sha256', 'sha256=' + String(want).slice(0, 12) + '…', 'sha256=' + got.slice(0, 12) + '…');
    }
    for (const seat of seats) {
      if (roster.seats[seat]?.standing && hasVote(seat) && !Object.prototype.hasOwnProperty.call(registered, seat)) {
        bad(seat, '票哈希登记', 'tally.json 的 inputs.votes 里有这一席', '缺席（登记表被删过一项，或票表不是这份票算出来的）');
      }
    }
    // ② 结论重推（R39）：票 validateBallot → yes/no/void 与 tally.candidates 逐字段比
    const packet = JSON.parse(fs.readFileSync(path.join(councilAbs, 'candidates.json'), 'utf8'));
    const ids = (packet.candidates ?? []).map((c) => c.candidate_id);
    const rows = ids.map((candidate_id) => ({ candidate_id, yes: 0, no: 0, void: 0 }));
    for (const seatName of seats) {
      const info = roster.seats[seatName];
      if (!info?.standing) continue;
      if (!hasVote(seatName)) continue;   // 缺失已由 ① 报
      const vote = JSON.parse(fs.readFileSync(path.join(councilAbs, 'votes', seatName + '.json'), 'utf8'));
      const ctx = { seat: seatName, providerModel: info.provider_model, round: vote.round, packetSha256: roster.packet_sha256, candidateIds: ids, standing: info.standing };
      const ballot = validateBallot(vote, ctx);
      for (const v of ballot.votes) {
        const row = rows.find((x) => x.candidate_id === v.candidate_id);
        if (!row) { bad(v.candidate_id, '票表存在性', '在候选清单里', '票里有清单之外的候选'); continue; }
        if (v.recommend && (v.evidence ?? []).length) row.yes += 1;
        else if (v.recommend) row.void += 1;
        else row.no += 1;
      }
    }
    const table = Array.isArray(tally.candidates) ? tally.candidates : [];
    for (const old of table) {
      if (!rows.some((x) => x.candidate_id === old?.candidate_id)) bad(String(old?.candidate_id), '票表存在性', '票表里没有清单之外的候选', '票表里有这一行');
    }
    for (const row of rows) {
      const hits = table.filter((x) => x?.candidate_id === row.candidate_id);
      if (hits.length !== 1) { bad(row.candidate_id, '票表存在性', '票表里恰好一行', `${hits.length} 行`); continue; }
      for (const k of ['yes', 'no', 'void']) {
        if ((hits[0][k] ?? 0) !== row[k]) bad(row.candidate_id, k, hits[0][k] ?? 0, row[k]);
      }
    }
    if (result.mismatches.length) result.retally = 'mismatch';   // 知道错了，不管多慢都报，不因慢放过（R46）
    else if (Date.now() - t0 >= (timeoutMs ?? 2000)) result.retally = 'timeout';   // R46：算完但没有不一致、只是慢 → 超时；>= 让预算 0 也是确定性超时（复核 M2C-12）
  } catch (e) {
    // 复核 M2C-3（Claude 三票）：异常 = 输入坏了，不是「只是慢」——一律 error（mismatch 已积累的先保留）；
    // timeout 只给「正常算完且无不一致但超预算」的那条路。否则慢机器上「坏输入」会变成 exit 0。
    if (result.mismatches.length) result.retally = 'mismatch';
    else result.retally = 'error';
    result.detail = String(e.message).slice(0, 200);
  }
  return result;
}
