// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 原生中转复测修订（2026-12-29）。改动说明见 CHANGELOG.md。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 触发器：事件落盘 → 自动调模型 / 自动跑脚本。第一段只做 E1（盲答）+ E2（收齐计票）。
// 四道闸：幂等、上限、失败不补位、一席一份材料。裁定型动作（签收/豁免）永远留人。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { assert, loadCouncil, loadSnapshotResolver, sha256File, readJson, writeJson, nowStamp } from './validate.mjs';
import { stageOf } from './pipeline.mjs';
import { callModel, assertActiveSeat } from './providers.mjs';
import { collect } from './collect.mjs';
import { openSeats } from './seat.mjs';
import { tally } from './tally.mjs';
import { renderConclusion } from './render.mjs';
import { chartSvg } from './chart.mjs';
import { buildReviewPrompt } from './prompts.mjs';
import { RE } from './contract.mjs';
import { snapshotReview, checkReviewBinding, triggerSeat, assertReviewRoute, loadReviewMeta, collectReview, sameModelSeats } from './pipeline.mjs';

const has = (f) => fs.existsSync(f);
const SHA = (s) => crypto.createHash('sha256').update(s).digest('hex');

// 原子写：先 .tmp 再 rename —— 半截文件不会被当成「事件已发生」
export function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

// 只有「正式名 + 非空 + 不是 .tmp」才算落盘完整
export function isComplete(file, minBytes = 1) {
  if (!has(file)) return false;
  if (file.endsWith('.tmp')) return false;
  const st = fs.statSync(file);
  return st.isFile() && st.size >= minBytes;
}

function doneKeyExists(runDir, key) {
  return has(path.join(runDir, '.trigger', 'done', `${SHA(key).slice(0, 32)}.json`));
}

function markDone(runDir, key, payload) {
  writeJson(path.join(runDir, '.trigger', 'done', `${SHA(key).slice(0, 32)}.json`), { key, at: nowStamp(), ...payload });
}

function claimEvent(dir, key, event) {
  const folder = path.join(dir, '.trigger', 'done');
  fs.mkdirSync(folder, { recursive: true });
  try {
    const pending = { key, event, at: nowStamp(), state: 'sending' };
    fs.writeFileSync(path.join(folder, SHA(key).slice(0, 32) + '.json'), JSON.stringify(pending) + '\n', { flag: 'wx' });
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
}

// Older readers expect an array even if a tallied council needed no calls.
// Create it exclusively. A previous ledger, including a damaged one, is evidence.
function ensureSpendLedger(runDir) {
  const file = path.join(runDir, '.trigger', 'spend.json');
  if (has(file)) return;
  try {
    fs.writeFileSync(file, '[]\n', { flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
}

function spendAdd(runDir, entry) {
  const f = path.join(runDir, '.trigger', 'spend.json');
  const list = has(f) ? readJson(f) : [];
  list.push({ at: nowStamp(), ...entry });
  writeJson(f, list);
  return list.length;
}

function spendCount(runDir, councilId) {
  const f = path.join(runDir, '.trigger', 'spend.json');
  if (!has(f)) return 0;
  return readJson(f).filter((x) => x.council === councilId).length;
}

// Use the same opening transaction as a direct seat. It records the round
// snapshot and the per-seat isolation mode before the first paid request.
function seatPromptForApi(C, seat, round) {
  const opened = openSeats(C.dir, { round, seat: seat.seat, mode: 'direct' });
  const snap = loadSnapshotResolver(C.dir);
  const key = 'r' + round;
  assert(snap.rounds.includes(key) && !snap.lateRounds.includes(key) &&
    snap.get('packet.md')?.text === C.packetText,
    'E_EVIDENCE_SNAPSHOT', '议题快照缺失、过晚或与本次开席不同，请先核实原件');
  const base = opened.plan[0].body;
  if (!seat.provider_model.startsWith('ollama/') || round !== 1) return base;
  return base + '\n以上是原始材料和引用索引。请直接回答问题，先写你的判断和依据，再说明反例与未知项。不得复写索引或分隔标记。\n问题：' + C.packet.question;
}

async function triggerReview({ dir, C, meta, key, reviewModel, tallySha, opts, timeoutMs, actions, log }) {
  const id = C.packet.id, seats = meta?.seats ?? [];
  const delivered = s => has(path.join(dir, 'reviews', s.name + '.json'));
  const prior = meta?.seats?.[0];
  const name = prior?.name ?? 'review-1';
  let received, recorded = false;
  try {
    assertReviewRoute(C, reviewModel);
    assert(RE.agentName.test(name) && (!meta || (prior && prior.model === reviewModel && !delivered(prior))),
      'E_STATE', '原席位不符或已有回卷，不能覆盖，请核对审核登记');
    const { materials, binding } = snapshotReview(dir);
    assert(binding.tally_sha256 === tallySha && C.packetText === materials.packet,
      'E_SHA_MISMATCH', '计票或议题有变，请核对后再开审核');
    if (prior) checkReviewBinding(prior, binding, { allowLegacy: !triggerSeat(meta, prior) });
    const prompt = buildReviewPrompt({
      packet: C.packet, packetSha256: C.packetSha256,
      review: { index: 1, name }, materials, direct: true,
    });
    const metaFile = path.join(dir, 'review.json');
    const clash = sameModelSeats(C, reviewModel);
    const seat = prior ?? {
      name, agentType: 'cs-' + id + '-review-1', model: reviewModel,
      out: 'review-' + name + '.txt', outPath: '（触发器直调）',
      same_model: clash.length > 0, same_model_seats: clash,
    };
    const opened = { ...meta, seats: [{ ...seat, ...binding, opened_by: 'trigger' }, ...seats.slice(1)],
      ...(meta ? {} : { dispatchFile: null, opened_at: nowStamp(), opened_by: 'trigger' }) };
    // A second scan and crash recovery must not issue a second paid
    // review. Only the owning request replaces this pending marker.
    if (!claimEvent(dir, key, 'E3')) return;
    assert(JSON.stringify(loadReviewMeta(dir)) === JSON.stringify(meta),
      'E_STATE', '审核席已经变化，请核对开席记录');
    writeJson(metaFile, opened);
    const metaSha = sha256File(metaFile);
    const r = await callModel({
      providerModel: reviewModel, reviewName: name,
      system: '你是会商台的审核席。只依据材料判断，只提能复现的问题。',
      user: prompt, maxTokens: opts.maxTokens ?? 4096, timeoutMs,
    });
    received = r;
    assert(sha256File(metaFile) === metaSha && !delivered(seat),
      'E_SHA_MISMATCH', '审核席登记已变化或已经交卷，拒绝覆盖');
    checkReviewBinding(binding, snapshotReview(dir).binding);
    const rawFile = path.join(dir, 'raw', 'review-' + name + '.txt');
    writeAtomic(rawFile, r.text);
    const got = collectReview(dir, { name, from: rawFile, strictAuto: true, expectedMetaSha: metaSha });
    spendAdd(dir, {
      council: id, event: 'E3', seat: name, provider_model: reviewModel,
      ms: r.ms ?? null, usage: r.usage ?? null, fake: !!r.fake,
      chars: r.chars ?? null, bytes: r.bytes ?? null,
    });
    recorded = true;
    markDone(dir, key, { event: 'E3', verdict: got.verdict, issues: got.issues });
    actions.push({ dir, event: 'E3', verdict: got.verdict, issues: got.issues });
    log(`E3 ${id}：审核 ${got.verdict}，提了 ${got.issues.length} 条问题`);
  } catch (e) {
    if (!recorded && (received || e?.detail?.localRejected || e?.detail?.reviewRejected)) {
      const stats = received || e.detail;
      spendAdd(dir, {
        council: id, event: 'E3', seat: name, provider_model: reviewModel,
        attempts: 1, rejected: true, usage: stats.usage ?? null, fake: !!stats.fake,
        finish: received ? 'invalid-review' : stats.finish,
      });
    }
    markDone(dir, key, { event: 'E3', failed: e.message });
    actions.push({ dir, event: 'E3', failed: e.message });
    log(`✗ E3 ${id} 失败：${e.message}（记 failed，不换模型顶）`);
  }
}

/**
 * 扫一遍运行目录，按事件表推进。
 * @param {string} runRoot 运行目录（里面每个子目录是一场会商）
 * @param {{ maxCallsPerCouncil?: number, timeoutMs?: number, dryRun?: boolean, log?: (s: string) => void }} opts
 */
export async function tick(runRoot, opts = {}) {
  const log = opts.log ?? (() => {});
  const root = path.resolve(runRoot);
  const maxCalls = opts.maxCallsPerCouncil ?? 64;
  const timeoutMs = opts.timeoutMs ?? 180_000;
  const actions = [];

  // 心跳：看板和人都能看出「触发器还活着没有」。没有心跳 = 自动轮没人推进。
  try {
    writeAtomic(path.join(root, '.trigger-heartbeat.json'), JSON.stringify({ at: nowStamp(), pid: process.pid, interval: opts.interval ?? null }));
  } catch { /* 心跳写不出来不影响正事 */ }

  // 有界递归找场次（有 packet.md + roster.json 就算），不只看一层
  const dirs = [];
  const walk = (d, depth) => {
    if (depth > 4) return;
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = path.join(d, e.name);
      if (has(path.join(full, 'packet.md')) && has(path.join(full, 'roster.json'))) { dirs.push(full); continue; }
      walk(full, depth + 1);
    }
  };
  walk(root, 0);

  for (const dir of dirs) {
    let C;
    try { C = loadCouncil(dir); } catch { continue; }
    const id = C.packet.id;
    // 心跳也写在场次自己的 .trigger/ 里：看板按场次目录读得到（扫描根不等于运行根）。
    try { writeAtomic(path.join(dir, '.trigger', 'heartbeat.json'), JSON.stringify({ at: nowStamp(), pid: process.pid })); } catch { /* 不影响正事 */ }
    // 触发器只跑「非投票轮」：rounds=2 → 第 1 轮盲答；rounds=3 → 第 1 轮盲答 + 第 2 轮质证。
    // 投票轮要等主席归并候选，永远留人。
    if (C.packet.rounds === 1) { log(`跳过 ${id}：rounds=1，第 1 轮即投票轮，触发器不碰投票轮`); continue; }
    const ROUNDS = Array.from({ length: C.packet.rounds - 1 }, (_, i) => i + 1);

    const seats = C.packet.seats;
    const tallyFile = path.join(dir, 'tally.json');
    for (const R of ROUNDS) {
    // ---- E2：该轮齐了 → 收齐（纯脚本）----
    const raws = seats.map((s) => path.join(dir, 'raw', `${s.seat}.r${R}.txt`));
    const allComplete = raws.every((f) => isComplete(f, 40));
    if (allComplete) {
      const key = `E2|${id}|r${R}|${seats.map((s, i) => crypto.createHash('sha256').update(fs.readFileSync(raws[i])).digest('hex').slice(0, 8)).join(',')}`;
      if (!doneKeyExists(dir, key)) {
        const collected = [];
        for (const s of seats) {
          const voteFile = path.join(dir, 'raw', `${s.seat}.r${R}.txt`);
          try {
            collect(dir, { seat: s.seat, round: R, from: voteFile });
            collected.push(s.seat);
          } catch (e) {
            // 原文收不下：记一笔，不换模型、不补位
            fs.appendFileSync(path.join(dir, 'raw', `${s.seat}.error.txt`),
              `${JSON.stringify({ at: nowStamp(), round: R, stage: 'answer', error_class: 'no_vote', detail: `触发器收原文失败：${e.message}` })}\n`);
            log(`  ✗ ${s.seat} 原文收不下：${e.message}`);
          }
        }
        markDone(dir, key, { event: 'E2', collected });
        actions.push({ dir, event: 'E2', collected });
        log(`E2 ${id}：收了 ${collected.length}/${seats.length} 席`);
      }
    }

    // ---- E1：还没齐 → 逐席触发（模型）----
    if (!allComplete) {
      const tallied = isComplete(tallyFile, 2);
      const used = tallied ? 0 : spendCount(dir, id);
      for (const seat of seats) {
        const rawFile = path.join(dir, 'raw', `${seat.seat}.r${R}.txt`);
        if (isComplete(rawFile, 40)) continue;
        const key = `E1|${id}|r${R}|${seat.seat}|${C.packetSha256}`;
        if (doneKeyExists(dir, key)) continue;
        if (!tallied && used + actions.filter((a) => a.event === 'E1' && a.dir === dir).length >= maxCalls) {
          log(`到达本场上限 ${maxCalls} 次，停止触发 ${id}（不降级不续命）`);
          break;
        }
        // 质证轮：别人的第 1 轮立场由脚本读出、匿名注入（席位仍然没有读文件的能力）
        const active = C.roster.seats[seat.seat];
        try {
          assertActiveSeat(active.provider_model, active);
          assertActiveSeat(seat.provider_model, seat);
        } catch (e) {
          if (e.code !== 'E_ROUTE_EXCLUDED') throw e;
          log('跳过 ' + id + ' 的停用席位 ' + seat.seat + '，请核对本机席位映射');
          continue;
        }
        // A historical roster can still contain excluded seats. Keep the
        // warning above, but never reopen a completed round to fill old gaps.
        if (tallied || isComplete(tallyFile, 2)) continue;
        const relay = active.provider_model.startsWith('relay/') || active.route === 'relay' || seat.route === 'relay';
        if (relay && !claimEvent(dir, key, 'E1')) continue;
        let attempts = 0;
        try {
          const prompt = seatPromptForApi(C, { ...seat, provider_model: active.provider_model }, R);
          const callOnce = (budget) => callModel({
            providerModel: active.provider_model,
            system: '你是会商台的一个席位。只依据用户消息里给出的议题包作答，不要声称查过包外资料。',
            user: prompt,
            maxTokens: budget,
            timeoutMs,
          });
          // 一次调用；回复太短也当「可恢复」处理（thinking 吃光预算时常见），交给下面重试一次
          const tryOnce = async (budget) => {
            const res = await callOnce(budget);
            const t = `${res.text ?? ''}`.trim();
            if (/^WROTE(?:\s|$)/i.test(t)) throw new Error('收到写文件回执，没有收到会商正文');
            if (t.length < 40) {
              const err = new Error(`回复太短（${t.length} 字）：${t.slice(0, 60)}`);
              err.retryable = true;
              throw err;
            }
            return res;
          };
          let r;
          const budget = opts.maxTokens ?? 4096;
          try {
            attempts = 1;
            r = await tryOnce(budget);
          } catch (e1) {
            // A relay timeout may already be billed. Never submit a second
            // request, even if the first answer was too short to collect.
            if (relay || (active.provider_model.startsWith('ollama/') && e1?.code === 'E_STATE')) throw e1;
            // 规格允许同一席最多重试 1 次：只加倍预算，不换模型
            attempts = 2;
            r = await tryOnce(budget * 2);
          }
          const text = `${r.text ?? ''}`.trim();
          writeAtomic(rawFile, text + '\n');
          spendAdd(dir, {
            council: id, event: 'E1', seat: seat.seat, provider_model: active.provider_model,
            ms: r.ms ?? null, usage: r.usage ?? null, fake: !!r.fake, attempts,
            chars: r.chars ?? [...text].length, bytes: r.bytes ?? Buffer.byteLength(text),
            reasoning_chars: r.reasoning_chars ?? null, finish: r.finish ?? null,
          });
          markDone(dir, key, { event: 'E1', seat: seat.seat, bytes: text.length, ms: r.ms ?? null });
          actions.push({ dir, event: 'E1', seat: seat.seat });
          log(`E1 ${id}/${seat.seat}：${r.chars ?? [...text].length} 字符 / ${r.bytes ?? Buffer.byteLength(text)} 字节，${r.ms ?? '?'}ms`);
        } catch (e) {
          const rejected = e?.code === 'E_STATE' && e.detail?.localRejected === true;
          if (rejected) {
            spendAdd(dir, {
              council: id, event: 'E1', seat: seat.seat, provider_model: active.provider_model,
              rejected: true, attempts, finish: e.detail.finish, fake: e.detail.fake, usage: e.detail.usage,
            });
          }
          // 报错正文可能包含服务商返回的敏感信息，失败记录只标明处置方法。
          const reason = relay && attempts > 0
            ? (e.retryable === true ? '中转回复太短' : '中转未取得可收取的正文') + '，请先核对调用记录和费用，不自动重发'
            : e.message;
          fs.appendFileSync(path.join(dir, 'raw', `${seat.seat}.error.txt`),
            `${JSON.stringify({ at: nowStamp(), round: R, stage: 'answer', error_class: rejected ? 'no_vote' : 'timeout', detail: `触发器调模型失败：${reason}` })}\n`);
          markDone(dir, key, { event: 'E1', seat: seat.seat, attempts, failed: reason });
          actions.push({ dir, event: 'E1', seat: seat.seat, failed: reason });
          log(`✗ E1 ${id}/${seat.seat} 失败：${reason}（记 failed，不换模型顶）`);
        }
      }
    }

    }

    // ---- E3：计票完成 → 自动开审核席（直调模型），把问题写进 issues.json ----
    if (isComplete(tallyFile, 2)) {
      ensureSpendLedger(dir);
      const tallySha = sha256File(tallyFile);
      const meta = loadReviewMeta(dir);
      // 与 lib/pipeline.mjs 的 stageOf 同口径：登记过的审核席要么交了卷、要么已记失败，且至少有一位交了卷；
      // 已有人交卷时这里不能再多直调一位审核席（多花一次模型的钱）。
      // 不调 stageOf：这一段不在 try/catch 里，stageOf 抛错会打断整轮扫描。
      const seats = meta?.seats ?? [];
      const delivered = (s) => has(path.join(dir, 'reviews', `${s.name}.json`));
      const reviewed = !!(seats.length > 0 && seats.every((s) => delivered(s) || s.failed) && seats.some(delivered));
      if (!reviewed) {
        const key = `E3|${id}|${tallySha}`;
        if (!doneKeyExists(dir, key)) {
          // 审核模型不内置任何厂商/线路：用 --review-model 或环境变量指定；没配就明确跳过（不猜、不降级）。
          const reviewModel = opts.reviewModel ?? process.env.COUNCIL_REVIEW_MODEL ?? null;
          let excluded = false;
          if (reviewModel) {
            try {
              assertActiveSeat(reviewModel);
              const prior = meta?.seats?.[0];
              if (prior) assertActiveSeat(prior.model, prior);
            } catch (e) {
              if (e.code !== 'E_ROUTE_EXCLUDED') throw e;
              excluded = true;
            }
          }
          if (!reviewModel) {
            log(`跳过 E3 ${id}：没指定审核模型（--review-model 或 COUNCIL_REVIEW_MODEL）`);
          } else if (excluded) {
            log('跳过 ' + id + ' 的停用审核席，请另选审核线路');
          } else {
            await triggerReview({ dir, C, meta, key, reviewModel, tallySha, opts, timeoutMs, actions, log });
          }
        }
      }

      // ---- E4：只算门禁，不落终稿（落盘那一下留人）----
      try {
        const st = stageOf(dir);
        const blocking = st.blocking.map((x) => `${x.id} [${x.severity}] ${x.problem}`);
        const gate = {
          at: nowStamp(),
          tally_sha256: tallySha,
          reviewed: st.stages.find((x) => x.key === 'reviewed').done,
          independent_reviewed: st.independentReviewed,
          same_model_reviews: st.sameModelReviews,
          finalized: st.stages.find((x) => x.key === 'finalized').done,
          // 规格 v1.11（I04）：同模型复核不算独立审核，不能据此放门。
          review_passed: st.reviewPassed,
          can_finalize: st.reviewed && st.independentReviewed && st.reviewPassed && blocking.length === 0,
          blocking,
          note: '门禁只算不执行：出终稿请人跑 council finalize（规格 §2.6）',
        };
        const gf = path.join(dir, '.trigger', 'gate.json');
        const prev = has(gf) ? fs.readFileSync(gf, 'utf8') : '';
        const now = JSON.stringify(gate, null, 2) + '\n';
        if (prev !== now) {
          writeAtomic(gf, now);
          const reviewLine = !gate.reviewed ? '未完成'
            : gate.independent_reviewed ? '已交卷（独立）'
              : '已交卷，但**同模型复核**（与作答席同模型，不算独立审核，见 §2.6 / I04）';
          const md = [
            `# 门禁状态 · ${id}`,
            '',
            `> 由触发器自动算，${gate.at}。**只算不执行。**`,
            '',
            `- 审核：${reviewLine}`,
            ...(gate.independent_reviewed && !gate.review_passed ? ['- 尚无与当前原件一致、问题已处置的独立审核。'] : []),
            ...(gate.same_model_reviews.length ? gate.same_model_reviews.map((x) => `  - ${x.name} = ${x.model}，与席「${x.seats.join('/')}」同模型`) : []),
            `- 终稿：${gate.finalized ? '已生成' : '未生成'}`,
            `- 能否出终稿：${gate.can_finalize ? '**可以**' : '**不可以**'}`,
            '',
            ...(blocking.length ? ['## 卡在', '', ...blocking.map((b) => `- ${b}`), ''] : []),
            '出终稿：`node council.mjs finalize --dir <本目录>`（这一步留人按）。',
            '',
          ].join('\n');
          writeAtomic(path.join(dir, '状态-门禁.md'), md);
          // 说清到底卡在哪：没有独立审核和「有 N 条问题」是两回事，别让日志只说「卡在 0 条」
          const why = gate.can_finalize ? '可出终稿'
            : !gate.independent_reviewed ? (gate.reviewed ? '卡在「审核是同模型复核，不算独立审核」' : '卡在「审核没交卷」')
              : !gate.reviewed ? '仍有审核席未交卷'
                : blocking.length ? '卡在 ' + blocking.length + ' 条问题' : '尚无对当前材料有效的独立审核';
          log(`E4 ${id}：门禁 ${why}`);
        }
      } catch (e) {
        log(`E4 ${id} 算门禁出错（不影响其它事件）：${e.message}`);
      }
    }
  }
  return actions;
}

// 常驻跑
export async function runForever(runRoot, opts = {}) {
  const interval = Math.max(2, opts.interval ?? 10) * 1000;
  const log = opts.log ?? ((s) => console.log(s));
  log(`触发器已起：${path.resolve(runRoot)}（每 ${interval / 1000}s 扫一次，Ctrl+C 停）`);
  let stop = false;
  process.on('SIGINT', () => { stop = true; log('收到 Ctrl+C，收完这一轮就停'); });
  while (!stop) {
    try {
      await tick(runRoot, { ...opts, log });
    } catch (e) {
      log(`扫描出错（不中断）：${e.message}`);
    }
    if (stop) break;
    await new Promise((r) => setTimeout(r, interval));
  }
  log('触发器已停');
}
