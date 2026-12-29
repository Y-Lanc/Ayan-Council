// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// collect：收一席的原文 → 解析 → 校验 → 写 votes/<seat>.json。不打印、不计票。
import fs from 'node:fs';
import path from 'node:path';
import { CONTRACT } from './contract.mjs';
import {
  CouncilError, assert, exactKeys, extractJson, validateBallot, voteValidity,
  writeJson, nowStamp, loadCouncil, loadCandidates,
} from './validate.mjs';

const isText = (v) => typeof v === 'string' && v.trim() !== '';
// 契约没给 advisory_id 的正则，照 candidate_id（K\d{2}）的写法
const ADVISORY_ID = /^A\d{2}$/;

// 返回值里的路径相对 council 目录、用 /：给人看的，不是拿来再 join 的
const rel = (...parts) => parts.join('/');

// 失败记录只追加；不读、不改已有的行。
function appendError(dir, seat, line) {
  const file = path.join(dir, 'raw', `${seat}.error.txt`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(line)}\n`, 'utf8');
  return rel('raw', `${seat}.error.txt`);
}

// win32 的路径不分大小写
function sameFile(a, b) {
  const x = path.resolve(a);
  const y = path.resolve(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

export function collect(councilDir, { seat, round, from, fail, detail, respond } = {}) {
  const C = loadCouncil(councilDir);
  // 用 hasOwn：roster.seats.constructor 这类原型上的键不能当成席名
  assert(
    typeof seat === 'string' && Object.hasOwn(C.roster.seats, seat),
    'E_SEAT_UNKNOWN', `roster 里没有这一席：${String(seat)}`, { seat },
  );
  const rs = C.roster.seats[seat];
  const r = round ?? C.packet.rounds;
  assert(
    Number.isInteger(r) && r >= 1 && r <= C.packet.rounds,
    'E_USAGE', `round 必须是 1 到 ${C.packet.rounds} 的整数`, { got: round },
  );
  const isVoteRound = r === C.packet.rounds;
  const votesFile = path.join(C.dir, 'votes', `${seat}.json`);

  if (respond) {
    // 回应资格只有常驻席有；回应针对的是咨询票，咨询票只在投票轮产生，所以回应只能在投票轮收（R2G-2-9）
    assert(rs.standing, 'E_ADVISORY_RESPONSE', `「${seat}」不是常驻席，不能回应咨询票`, { seat });
    assert(isVoteRound, 'E_USAGE', `回应只能在投票轮（第 ${C.packet.rounds} 轮）收：现在给的是第 ${r} 轮`, { round: r });
    const src = from ? path.resolve(from) : null;
    assert(src && fs.existsSync(src), 'E_NO_RAW', `收不到「${seat}」的回应原文：要用 from 指定来源文件`, { from });
    // 只读一次：解析与归档都用这一份字节（FIX-11）
    const srcBytes = fs.readFileSync(src);

    const obj = extractJson(srcBytes.toString('utf8'));
    exactKeys(obj, CONTRACT.responsesFileKeys, 'E_ADVISORY_RESPONSE', 'responses 文件');
    const R = (cond, message, detail) => assert(cond, 'E_ADVISORY_RESPONSE', `responses（${seat}）：${message}`, detail);
    R(Array.isArray(obj.advisory_responses) && obj.advisory_responses.length >= 1, 'advisory_responses 必须是非空数组');
    // 咨询票编号只由 packet 的席位顺序决定：写入时就查，别留到 tally 才发现写错了编号。
    const known = new Set(C.packet.seats.filter((s) => !s.standing).map((s, i) => `A${String(i + 1).padStart(2, '0')}`));
    const advisory_responses = obj.advisory_responses.map((x, i) => {
      exactKeys(x, CONTRACT.responseKeys, 'E_ADVISORY_RESPONSE', `responses 文件的 advisory_responses[${i}]`);
      R(typeof x.advisory_id === 'string' && ADVISORY_ID.test(x.advisory_id), 'advisory_id 形如 A01', { got: x.advisory_id });
      R(known.has(x.advisory_id), `advisory_id 不存在（本场只有 ${[...known].join('、') || '无外席'}）`, { got: x.advisory_id });
      R(CONTRACT.responses.includes(x.response), 'response 只能是 采纳 / 不采纳 / 部分', { got: x.response });
      R(isText(x.reason), 'reason 不能为空');
      return { advisory_id: x.advisory_id, response: x.response, reason: x.reason };
    });

    const file = path.join(C.dir, 'responses', `${seat}.json`);
    // 回应随时可交、可覆盖（写错编号不会再把本场锁死：旧版本 E_ALREADY 不许改、tally 又必拒收，会死锁，R2G-2-9）。
    // 计票之后再改也不会被静默吞掉：tally 的输入快照里记了每份回应的哈希，
    // finalize 比对不上就要求重新 tally（R2G-1-6 / FIX-3 取「纳入快照」分支，而不是禁止计票后回应——
    // 规格的正规流程就是「tally 出 incomplete → 常驻席回应 → 再 tally」，禁掉它等于废掉 R9 那条）。
    if (!fs.existsSync(path.join(C.dir, 'raw'))) fs.mkdirSync(path.join(C.dir, 'raw'), { recursive: true });
    // 回应原文留一份（用解析时那份字节）：回应能改变结论状态（未回应 → 降级），必须可复核（R2G-1-6 的收集半边）
    fs.writeFileSync(path.join(C.dir, 'raw', `${seat}.response.txt`), srcBytes);
    writeJson(file, { advisory_responses });
    return { seat, round: r, stored: rel('responses', `${seat}.json`), responses: advisory_responses.length };
  }

  // 投票轮已收过票的席，不许再动（不许静默覆盖）
  const votesTaken = () => isVoteRound && fs.existsSync(votesFile);

  if (fail) {
    assert(
      CONTRACT.failClasses.includes(fail),
      'E_FAIL_CLASS', `fail_class 只能是 ${CONTRACT.failClasses.join(' / ')}`, { got: fail },
    );
    assert(!votesTaken(), 'E_ALREADY', `votes/${seat}.json 已经存在：这一席交过票了，不能再记失败`);
    const error = appendError(C.dir, seat, {
      at: nowStamp(), round: r, stage: isVoteRound ? 'vote' : 'answer', error_class: fail, detail: detail ?? '',
    });
    return { seat, round: r, failed: fail, error };
  }

  // 原文按「尝试」各存一份，永不覆盖（U15/raw 覆盖）：
  //   第 1 次：raw/<席>.r<N>.txt（与旧版同名，旧场次照旧读）
  //   第 2 次起：raw/<席>.r<N>.a2.txt、.a3.txt…
  // 投票轮允许重投（上次没产出 votes 文件）；每次尝试的原文都留着，事后能核「第一次交了什么」。
  const ATTEMPT_MAX = 20;
  const attemptRel = (i) => (i === 1 ? `raw/${seat}.r${r}.txt` : `raw/${seat}.r${r}.a${i}.txt`);
  const attemptsOnDisk = () => {
    let n = 0;
    for (let i = 1; i <= ATTEMPT_MAX; i++) if (fs.existsSync(path.join(C.dir, attemptRel(i)))) n = i;
    return n;
  };
  const existingMax = attemptsOnDisk();
  // 不带 --from = 就地收：校验「已有的最新一份」，不新开尝试号（R3-3：旧版就地收件在投票轮被尝试号顶掉了）
  const raw = from ? attemptRel(isVoteRound ? existingMax + 1 : 1) : attemptRel(existingMax || 1);
  const target = path.join(C.dir, raw);
  const src = from ? path.resolve(from) : target;
  const inPlace = sameFile(src, target);

  // 查完再动文件
  assert(!votesTaken(), 'E_ALREADY', `votes/${seat}.json 已经存在，不许覆盖`);
  assert(existingMax < ATTEMPT_MAX || inPlace || !isVoteRound, 'E_ALREADY',
    `第 ${r} 轮的原文尝试次数已到上限 ${ATTEMPT_MAX}：先看一眼 raw/ 里那几份，别再机械重投`);
  assert(
    fs.existsSync(src),
    'E_NO_RAW', `收不到「${seat}」第 ${r} 轮的原文：${from ? path.relative(C.dir, src) : raw} 不存在`, { seat, round: r, file: src },
  );
  // 非投票轮只存第一份答案；投票轮每次尝试一个新文件，旧的坏原文不再被盖掉
  if (!inPlace && fs.existsSync(target) && !isVoteRound) {
    assert(false, 'E_ALREADY', `${raw} 已经存在，不许覆盖`);
  }
  // 候选表不合法是主席那边没准备好：不记到席位头上，也不动原文
  const cands = isVoteRound ? loadCandidates(C.dir) : null;
  let stored = raw;
  if (!inPlace) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (isVoteRound) {
      // 投票轮：从「已有最大号 + 1」开始逐个试排他复制，撞号就换下一个，到上限明确报错（R3-15）
      let placed = false;
      for (let n = existingMax + 1; n <= ATTEMPT_MAX; n++) {
        const rel = attemptRel(n);
        try {
          fs.copyFileSync(src, path.join(C.dir, rel), fs.constants.COPYFILE_EXCL);   // 按字节复制，不经过文本解码
          stored = rel;
          placed = true;
          break;
        } catch (e) {
          if (e.code !== 'EEXIST') throw e;
        }
      }
      if (!placed) throw new CouncilError('E_ALREADY', `第 ${r} 轮的原文尝试次数已到上限 ${ATTEMPT_MAX}：先看一眼 raw/ 里那几份，别再机械重投`);
    } else {
      // 非投票轮：只存第一份；撞上了就是重复收件，明确拒（旧行为，R3-16）
      try {
        fs.copyFileSync(src, target, fs.constants.COPYFILE_EXCL);
      } catch (e) {
        if (e.code === 'EEXIST') throw new CouncilError('E_ALREADY', `${raw} 已经存在，不许覆盖`);
        throw e;
      }
    }
    fs.unlinkSync(src);
  }
  const storedAbs = path.join(C.dir, stored);
  if (!isVoteRound) return { seat, round: r, stored };

  const ctx = {
    seat, providerModel: rs.provider_model, round: r, packetSha256: C.packetSha256,
    candidateIds: cands.candidates.map((c) => c.candidate_id), standing: rs.standing,
  };
  let ballot;
  try {
    ballot = validateBallot(extractJson(fs.readFileSync(storedAbs, 'utf8')), ctx);
  } catch (e) {
    if (!(e instanceof CouncilError)) throw e;
    appendError(C.dir, seat, {
      at: nowStamp(), round: r, stage: 'vote', error_class: 'no_vote', detail: `${e.code} ${e.message}`,
    });
    throw e;
  }
  writeJson(votesFile, ballot);

  // 只是列出来：缺证据的票是「作废」不是「拒收」，收不收只由上面的校验定
  const errors = ballot.votes
    .map((v) => ({ candidate_id: v.candidate_id, problems: voteValidity(v, ballot, C.dir).problems }))
    .filter((x) => x.problems.length > 0);
  return { seat, round: r, stored, votes: `votes/${seat}.json`, count: ballot.votes.length, errors };
}
