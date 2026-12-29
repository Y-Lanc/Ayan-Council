// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 计票。只吃 votes/*.json + raw + roster + candidates：人不参与，主席偏好不进结论。
import fs from 'node:fs';
import { assertDecisionMaker } from './identity.mjs';
import path from 'node:path';
import { CONTRACT } from './contract.mjs';
import {
  CouncilError, assert, exactKeys, loadCouncil, loadCandidates, readJson, sha256File,
  extractJson, validateBallot, voteValidity, checkEvidence, needsResponse, nowStamp, loadSnapshotResolver,
} from './validate.mjs';

const isText = (v) => typeof v === 'string' && v.trim() !== '';

function readErrorLog(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
    try {
      return JSON.parse(l);
    } catch {
      throw new CouncilError('E_PARSE', `${path.basename(file)} 第 ${i + 1} 行不是 JSON`);
    }
  });
}

export function tally(councilDir, { offlineDemo = false } = {}) {
  const C = loadCouncil(councilDir, { offlineDemo });
  const { dir, packet, roster, packetSha256 } = C;
  const R = packet.rounds;
  const { num } = packet.threshold;
  const { candidates, note } = loadCandidates(dir);
  // 开席时记下的候选表哈希：投票期间候选被改过，各席看到的就不是同一份。
  const frozenCand = C.host.candidates_sha256?.[`r${R}`];
  // 没有快照 = 这一轮从没开过席（票不是席位产的），不许计票（审查 R4）
  assert(frozenCand !== undefined, 'E_CANDIDATES', `第 ${R} 轮没有开席记录：投票轮必须先跑 seat 记下候选快照`, { round: R });
  assert(
    frozenCand === sha256File(path.join(dir, 'candidates.json')),
    'E_CANDIDATES', '候选表在开席之后被改过：各席看到的不是同一份候选，本场作废', { recorded: frozenCand },
  );
  const ids = candidates.map((c) => c.candidate_id);
  // 证据一律用「最早那一版快照」判定（U18）；没有快照的旧场次在这里就拒收
  const snap = loadSnapshotResolver(dir);
  // 开过席的轮次都要有快照：缺了就会漏掉「那一轮引用的东西」（R4-1 / R4-6）
  // 期望有快照的轮次：开席记录 ∪ 候选快照的键 ∪ raw 里出现过的轮次。
  // 只看 outputs 的话，手删该字段就能让这条检查静默跳过（L2）；raw 是收票留下的，拿它兜底。
  // 注意：这只防「只改一处」；同时删掉 raw、outputs 和快照仍然防不住（那已经是拿到会场目录写权限）。
  const expected = new Set(Object.keys(C.host.outputs ?? {}));
  for (const k of Object.keys(C.host.candidates_sha256 ?? {})) expected.add(k);
  const rawDir = path.join(dir, 'raw');
  if (fs.existsSync(rawDir)) {
    for (const f of fs.readdirSync(rawDir)) {
      const m = /^.+?\.r(\d+)(?:\.a\d+)?\.(?:txt|json)$/.exec(f);
      if (m) expected.add('r' + m[1]);
    }
  }
  const missingRounds = [...expected].filter((k) => !snap.rounds.includes(k));
  assert(!(missingRounds.length && !snap.backfilled), 'E_EVIDENCE_SNAPSHOT',
    `这些轮次有收票或候选记录，但没有证据快照：${missingRounds.join('、')}。先 council upgrade --dir <场次> 补拍（会标 backfilled），或重开一场`);
  // late 快照不整场拒收：只在「有票真的引用它」时判该条证据无效（R4F-5）；原因记进 tally.json

  // 1. 逐席收票：票必须能从原文重新推出来，推不出 = 被改过。
  const collected = new Map();
  const absentExternal = new Set();   // 外席既没交票也没记失败：按缺席算，不整场拒收
  const failures = new Map();
  const recovered = [];
  for (const s of packet.seats) {
    const name = s.seat;
    const errFile = path.join(dir, 'raw', `${name}.error.txt`);
    const log = fs.existsSync(errFile) ? readErrorLog(errFile) : [];
    const inRound = log.filter((e) => e && e.round === R);
    const last = inRound.length ? inRound[inRound.length - 1] : null;
    const voteFile = path.join(dir, 'votes', `${name}.json`);
    if (!fs.existsSync(voteFile)) {
      // 常驻席：没票也没失败记录 = 有人想蒙混过去，拒收（规格补 D 的原话：不记就变成「没人反对」）。
      // 外席：规格 2.3 明确「外席缺席不降级，只记 seat_failures[]」——没交就没交，不当整场错误（审查 ds-R4）。
      if (s.standing) {
        assert(last, 'E_UNDECIDED', `席「${name}」在投票轮既没有票，也没有失败记录：先 collect，或用 --fail 记一笔`, { seat: name });
      }
      if (last) failures.set(name, last);
      else absentExternal.add(name);
      continue;
    }
    if (last) recovered.push(name);
    // 原文可能有多份尝试（投票轮重投）：票只要能从**其中一份**重推出来就算对得上（U15）
    const rawFiles = [];
    const legacyRaw = path.join(dir, 'raw', `${name}.r${R}.txt`);
    if (fs.existsSync(legacyRaw)) rawFiles.push(legacyRaw);
    for (let i = 2; i <= 20; i++) {
      const f = path.join(dir, 'raw', `${name}.r${R}.a${i}.txt`);
      if (!fs.existsSync(f)) break;
      rawFiles.push(f);
    }
    assert(rawFiles.length, 'E_VOTE_RAW_MISMATCH', `席「${name}」有票，但没有投票轮的原文`, { seat: name });
    const ctx = {
      seat: name, providerModel: roster.seats[name].provider_model, round: R,
      packetSha256, candidateIds: ids, standing: roster.seats[name].standing,
    };
    const voteObj = readJson(voteFile);
    let derived = null;
    const misses = [];
    for (const f of rawFiles) {
      try {
        const d = validateBallot(extractJson(fs.readFileSync(f, 'utf8')), ctx);
        if (JSON.stringify(d) === JSON.stringify(voteObj)) { derived = d; break; }
        misses.push(`${path.basename(f)}：内容与票不符`);
      } catch (e) {
        misses.push(`${path.basename(f)}：${e.code ?? e.message}`);
      }
    }
    assert(derived, 'E_VOTE_RAW_MISMATCH',
      `席「${name}」的票与${rawFiles.length > 1 ? `全部 ${rawFiles.length} 份` : ''}原文都对不上（票数或内容被改过）：${misses.join('；')}`,
      { seat: name, attempts: rawFiles.length });
    const validity = new Map(derived.votes.map((v) => [v.candidate_id, voteValidity(v, derived, dir, snap)]));
    collected.set(name, { ballot: derived, validity });
  }

  // 2. 在场数与门槛：在场 < 门槛分子 → 只出建议稿。
  const standing = packet.seats.filter((s) => s.standing).map((s) => s.seat);
  const present = standing.filter((n) => collected.has(n));
  const absent = standing.filter((n) => !collected.has(n));
  // 规格 2.3：常驻缺席 ≥2 席 → 不出通过；在场不足门槛分子同理（审查 R3）
  const statusReasons = [];
  if (absent.length >= 2) statusReasons.push(`常驻缺席 ${absent.length} 席（≥2）`);
  if (present.length < num) statusReasons.push(`常驻在场不足门槛（${present.length} < ${num}）`);

  // 5. 外席咨询票：不计票，按 packet 席位顺序编号 A01…。
  const advisory = [];
  let k = 0;
  for (const s of packet.seats) {
    if (s.standing) continue;
    k++;
    const got = collected.get(s.seat);
    if (!got) continue;
    const v = got.ballot.votes[0];
    const val = got.validity.get(v.candidate_id);
    const mustRespond = needsResponse(v, got.ballot, dir, snap);
    advisory.push({
      advisory_id: `A${String(k).padStart(2, '0')}`, seat: s.seat, candidate_id: v.candidate_id,
      stance: v.recommend ? '可以' : '不可以', claim: v.reason, evidence: v.evidence,
      valid: val.valid, responded: false, must_respond: mustRespond,
      ...(val.valid ? {} : { problems: val.problems }),
    });
  }

  // 6. 常驻席对咨询票的回应。
  // 回应与票同一套标准：必须能从 raw/<席>.response.txt 重新解析出来、逐字段一致（U19，标准侧 M12 确认）。
  const advisoryResponses = [];
  for (const n of standing) {
    const file = path.join(dir, 'responses', `${n}.json`);
    if (!fs.existsSync(file)) continue;
    const E = (cond, message, detail) => assert(cond, 'E_ADVISORY_RESPONSE', `席「${n}」的回应：${message}`, detail);
    // 与 collect 相同的规范化：文件与原文各走一遍，结果必须一致
    const norm = (obj, from) => {
      exactKeys(obj, CONTRACT.responsesFileKeys, 'E_ADVISORY_RESPONSE', `${from}（席 ${n}）`);
      E(Array.isArray(obj.advisory_responses), `${from}：advisory_responses 必须是数组`);
      const seen = new Set();
      return obj.advisory_responses.map((r) => {
        exactKeys(r, CONTRACT.responseKeys, 'E_ADVISORY_RESPONSE', `${from}（席 ${n}）的条目`);
        E(CONTRACT.responses.includes(r.response) && isText(r.reason), `${from}：response 只能是 采纳 / 不采纳 / 部分，reason 不能为空`);
        E(advisory.some((a) => a.advisory_id === r.advisory_id), `${from}：回应的 advisory_id 不存在：${String(r.advisory_id)}`);
        E(!seen.has(r.advisory_id), `${from}：同一席对 ${r.advisory_id} 回应了两次`);
        seen.add(r.advisory_id);
        return { advisory_id: r.advisory_id, response: r.response, reason: r.reason.trim() };
      });
    };
    const fromFile = norm(readJson(file), 'responses 文件');
    const rawFile = path.join(dir, 'raw', `${n}.response.txt`);
    assert(fs.existsSync(rawFile), 'E_VOTE_RAW_MISMATCH',
      `席「${n}」有回应文件，但没有回应原文（raw/${n}.response.txt）：回应无法复核，拒收。旧场次请重新交一次回应`, { seat: n });
    const fromRaw = norm(extractJson(fs.readFileSync(rawFile, 'utf8')), '回应原文');
    assert(JSON.stringify(fromRaw) === JSON.stringify(fromFile), 'E_VOTE_RAW_MISMATCH',
      `席「${n}」的回应与原文不符（改过的是回应，不是票）：responses/${n}.json 与 raw/${n}.response.txt 对不上`, { seat: n });
    for (const r of fromFile) advisoryResponses.push({ advisory_id: r.advisory_id, responder_seat: n, response: r.response, reason: r.reason });
  }
  for (const a of advisory) a.responded = advisoryResponses.some((r) => r.advisory_id === a.advisory_id);
  const unresponded = advisory.filter((a) => a.must_respond && !a.responded).map((a) => a.advisory_id);
  // 外席给了「不可以 + 可复现证据」而常驻席没回应 → 只出建议稿（决策人 2026-11-24 拍板，审查 R9）
  if (unresponded.length) statusReasons.push(`外席咨询票未回应（${unresponded.join('、')}）`);
  const status = statusReasons.length ? 'incomplete' : 'ok';

  // 3. 逐候选计票。
  const rows = candidates.map((c) => {
    const cells = {};
    let yes = 0;
    let no = 0;
    let vo = 0;
    let ab = 0;
    for (const n of standing) {
      if (!collected.has(n)) {
        cells[n] = { mark: 'absent' };
        continue;
      }
      const { ballot, validity } = collected.get(n);
      const v = ballot.votes.find((x) => x.candidate_id === c.candidate_id);
      // 票里的理由与推翻条件一起带下去：结论要列出各席原话，不能只留一个 ✓（审核 I05）
      const say = v ? { reason: v.reason, falsifier: v.falsifier } : {};
      if (!v) {
        cells[n] = { mark: 'abstain' };
        ab++;
      } else if (!validity.get(c.candidate_id).valid) {
        cells[n] = { mark: 'void', problem: validity.get(c.candidate_id).problems.join('；'), ...say };
        vo++;
      } else if (v.recommend) {
        cells[n] = { mark: 'yes', ...say };
        yes++;
      } else {
        cells[n] = { mark: 'no', ...say };
        no++;
      }
    }
    let outcome;
    let reason;
    if (status === 'incomplete') {
      outcome = 'unresolved';
      reason = '常驻在场不足';
    } else if (yes === 0 && no === 0 && vo === 0) {
      outcome = 'abstained';
      reason = '在场的都弃权';
    } else if (yes === no) {
      // 平票先判：规格 2.3 是「平票找决策人」，优先于门槛（R8-1）。freeze 已保证严格多数，
      // 正常场次不会同时满足两条；先判平票防的是「席位增减后旧门槛」这类边角。
      outcome = 'unresolved';
      reason = yes === 0 ? '只有作废票，判不了' : '平票，交裁定员';
    } else if (yes >= num) {
      outcome = 'passed';
      reason = '达门槛';
    } else if (no >= num) {
      outcome = 'failed';
      reason = '多数反对';
    } else {
      outcome = 'failed';
      reason = '未达门槛';
    }
    return { ...c, yes, no, void: vo, abstain: ab, absent: absent.length, outcome, reason, cells };
  });
  const pick = (o) => rows.filter((r) => r.outcome === o).map((r) => r.candidate_id);

  // 4. 有效票、作废票、致命异议、证据索引。
  const votes = [];
  const voidVotes = [];
  const fatal = [];
  const evidenceIndex = [];
  for (const s of packet.seats) {
    const got = collected.get(s.seat);
    if (!got) continue;
    if (got.ballot.unresolved_fatal_objection) fatal.push({ seat: s.seat, preferred: got.ballot.preferred });
    for (const v of got.ballot.votes) {
      const val = got.validity.get(v.candidate_id);
      if (!val.valid) voidVotes.push({ seat: s.seat, candidate_id: v.candidate_id, recommend: v.recommend, problems: val.problems });
      if (s.standing && val.valid) votes.push({ seat: s.seat, candidate_id: v.candidate_id, recommend: v.recommend, reason: v.reason, falsifier: v.falsifier });
      for (const e of v.evidence) evidenceIndex.push({ seat: s.seat, candidate_id: v.candidate_id, kind: e.kind, ref: e.ref, ok: checkEvidence(e, dir, snap).ok });
    }
  }

  // 7. 缺席席的失败记录。
  const seatFailures = packet.seats.filter((s) => failures.has(s.seat)).map((s) => ({
    seat: s.seat,
    stage: failures.get(s.seat).stage === 'answer' ? 'answer' : 'vote',
    error_class: CONTRACT.failClasses.includes(failures.get(s.seat).error_class) ? failures.get(s.seat).error_class : 'no_vote',
    raw: `raw/${s.seat}.error.txt`,
  }));

  // 替补留痕（v1.7）：只进明细与结论 md，不给交换件加字段
  const substitutions = [];
  const subFile = path.join(dir, 'substitutions.json');
  if (fs.existsSync(subFile)) {
    const arr = readJson(subFile);
    assert(Array.isArray(arr), 'E_SUBSTITUTION', 'substitutions.json 必须是数组', {});
    for (const x of arr) {
      exactKeys(x, ['at', 'seat', 'model_key', 'provider_model', 'route', 'reason'], 'E_SUBSTITUTION', 'substitutions.json 的条目');
      substitutions.push({ at: x.at, seat: x.seat, model_key: x.model_key, provider_model: x.provider_model, route: x.route, reason: x.reason });
    }
  }

  // 8. 裁定员的裁定：只记录，不改计票结果。
  const chairRulings = [];
  const rulingFile = path.join(dir, 'rulings.json');
  if (fs.existsSync(rulingFile)) {
    const arr = readJson(rulingFile);
    const D = (cond, message, detail) => assert(cond, 'E_RULING', `rulings.json：${message}`, detail);
    D(Array.isArray(arr), '必须是数组');
    for (const r of arr) {
      exactKeys(r, CONTRACT.rulingKeys, 'E_RULING', 'rulings.json 的条目');
      const decidedBy = assertDecisionMaker(r.decided_by, { action: '裁定', code: 'E_RULING' });
      D(isText(r.decision) && isText(r.reason), '要写 decision 和 reason');
      chairRulings.push({ decision: r.decision.trim(), decided_by: decidedBy, reason: r.reason.trim() });
    }
  }

  const conclusion = {
    packet_sha256: packetSha256,
    status,
    passed: pick('passed'),
    failed: pick('failed'),
    abstained: pick('abstained'),
    unresolved: pick('unresolved'),
    votes,
    advisory: advisory.map(({ advisory_id, seat, stance, claim, evidence }) => ({ advisory_id, seat, stance, claim, evidence })),
    advisory_responses: advisoryResponses,
    seat_failures: seatFailures,
    chair_rulings: chairRulings,
    evidence_index: evidenceIndex,
  };

  const detail = {
    generated_at: nowStamp(),
    packet_sha256: packetSha256,
    id: packet.id,
    mode: packet.mode,
    privacy: packet.privacy,
    question: packet.question,
    threshold: packet.threshold,
    voting_round: R,
    status,
    evidence_snapshot: { rounds: snap.rounds, backfilled: snap.backfilled, late: snap.lateRounds, missing: missingRounds, skipped: snap.skipped ?? [] },
    // 计票时的输入指纹：finalize 门禁据此判断「计票之后输入有没有变过」。
    // 没有它，先计票、后补收一席票，再直接 finalize，会把新票和旧结论装进同一份终稿（R2G-2-3）。
    inputs: {
      packet: packetSha256,
      roster: sha256File(path.join(dir, 'roster.json')),
      candidates: sha256File(path.join(dir, 'candidates.json')),
      votes: Object.fromEntries(packet.seats
        .filter((s) => fs.existsSync(path.join(dir, 'votes', `${s.seat}.json`)))
        .map((s) => [s.seat, sha256File(path.join(dir, 'votes', `${s.seat}.json`))])),
      // 回应也算输入：回应能改变 status（未回应 → 降级），计票之后改回应必须触发重新 tally（FIX-3）
      responses: Object.fromEntries(packet.seats
        .filter((s) => fs.existsSync(path.join(dir, 'responses', `${s.seat}.json`)))
        .map((s) => [s.seat, sha256File(path.join(dir, 'responses', `${s.seat}.json`))])),
      // 裁定与替补也进结论（chair_rulings / substitutions），同属输入（FIX2-1）
      rulings: fs.existsSync(path.join(dir, 'rulings.json')) ? sha256File(path.join(dir, 'rulings.json')) : null,
      evidence_index: fs.existsSync(path.join(dir, 'evidence-snapshot', 'index.json')) ? sha256File(path.join(dir, 'evidence-snapshot', 'index.json')) : null,
      substitutions: fs.existsSync(path.join(dir, 'substitutions.json')) ? sha256File(path.join(dir, 'substitutions.json')) : null,
    },
    // rounds=3：把第 2 轮质证原文原样带进明细，结论要能逐字复述（不总结、不挑）
    cross_exam: packet.rounds === 3
      ? packet.seats.filter((s) => fs.existsSync(path.join(dir, 'raw', `${s.seat}.r2.txt`)))
        .map((s) => ({ seat: s.seat, text: fs.readFileSync(path.join(dir, 'raw', `${s.seat}.r2.txt`), 'utf8').trim() }))
      : null,
    quorum: { required: num, present: present.length, absent },
    seats: packet.seats.map((s) => {
      const got = collected.get(s.seat);
      return {
        seat: s.seat, standing: s.standing, present: got !== undefined,
        provider_model: roster.seats[s.seat].provider_model, route: s.route,
        failed: failures.has(s.seat), recovered: recovered.includes(s.seat),
        fatal_objection: got ? got.ballot.unresolved_fatal_objection : false,
        preferred: got ? got.ballot.preferred : null,
      };
    }),
    candidates: rows,
    note: note ?? null,
    void_votes: voidVotes,
    fatal_objections: fatal,
    advisory,
    advisory_responses: advisoryResponses,
    unresponded,
    status_reasons: statusReasons,
    seat_failures: seatFailures,
    absent_external: [...absentExternal],
    substitutions,
    chair_rulings: chairRulings,
    evidence_index: evidenceIndex,
  };
  return { conclusion, detail };
}
