// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 一条命令跑一轮：开席 → 等席位交卷 → 自动收票（投票轮末尾顺带计票 + 出图）。
// 边界：触发模型席位必须由宿主开新会话（CLI 不调模型、不碰凭据），这里只负责「等 + 收 + 结」。
import fs from 'node:fs';
import path from 'node:path';
import { loadCouncil, loadCandidates, CouncilError, assert, writeJson } from './validate.mjs';
import { openSeats } from './seat.mjs';
import { collect } from './collect.mjs';
import { tally } from './tally.mjs';
import { renderConclusion } from './render.mjs';
import { chartSvg } from './chart.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (f) => fs.existsSync(f);

// 重跑幂等：这一轮已经收过的席跳过
function alreadyCollected(dir, seat, round, isVoteRound) {
  return isVoteRound
    ? has(path.join(dir, 'votes', `${seat}.json`))
    : has(path.join(dir, 'raw', `${seat}.r${round}.txt`));
}

/**
 * @param {string} councilDir
 * @param {{ round?: number, agentsDir?: string, timeoutMs?: number, pollMs?: number,
 *           onProgress?: (line: string) => void, recordTimeout?: boolean }} opts
 */
export async function runRound(councilDir, opts = {}) {
  const dir = path.resolve(councilDir);
  const C = loadCouncil(dir);
  const { packet } = C;
  const candidatesExist = has(path.join(dir, 'candidates.json'));
  const R = opts.round ?? (candidatesExist ? packet.rounds : 1);
  assert(Number.isInteger(R) && R >= 1 && R <= packet.rounds, 'E_USAGE', `round 必须是 1 到 ${packet.rounds} 的整数`, { round: R });
  const isVoteRound = R === packet.rounds;
  const say = opts.onProgress ?? (() => {});
  if (isVoteRound) loadCandidates(dir);   // 没有候选表开不了投票轮，提前报错

  const { generated, dispatchFile } = openSeats(dir, { round: R, agentsDir: opts.agentsDir });
  const pending = generated.filter((g) => !alreadyCollected(dir, g.seat, R, isVoteRound));
  say(`第 ${R} 轮：${generated.length} 席${pending.length < generated.length ? `（${generated.length - pending.length} 席已收过，跳过）` : ''}`);
  say(`调度提示词：${dispatchFile}`);
  say('把那份文件全文发到一个新会话，席位会并行作答；这里等它们落盘。');

  const timeoutMs = opts.timeoutMs ?? 600_000;
  const pollMs = opts.pollMs ?? 2_000;
  const started = Date.now();
  const waiting = new Map(pending.map((g) => [g.seat, g]));
  let lastBeat = 0;

  while (waiting.size) {
    for (const [seat, g] of [...waiting]) {
      if (has(g.out)) {
        waiting.delete(seat);
        say(`  ✓ ${seat} 交卷`);
      }
    }
    if (!waiting.size) break;
    if (Date.now() - started > timeoutMs) break;
    const elapsed = Date.now() - started;
    if (elapsed - lastBeat > 60_000) {
      lastBeat = elapsed;
      say(`  … 还在等：${[...waiting.keys()].join('、')}（已 ${Math.round(elapsed / 1000)}s）`);
    }
    await sleep(pollMs);
  }

  // 收：到手的收下；没到的记 timeout（不记的话 tally 会拒收，见规格补 D）
  const collected = [];
  const failed = [];
  const errors = [];
  for (const g of pending) {
    if (waiting.has(g.seat)) {
      if (opts.recordTimeout === false) {
        failed.push({ seat: g.seat, error_class: 'timeout', recorded: false });
        say(`  ✗ ${g.seat} 超时（未记失败）`);
        continue;
      }
      collect(dir, { seat: g.seat, round: R, fail: 'timeout', detail: `council run 等待 ${Math.round(timeoutMs / 1000)}s 未落盘` });
      failed.push({ seat: g.seat, error_class: 'timeout', recorded: true });
      say(`  ✗ ${g.seat} 超时 → 已记 timeout`);
      continue;
    }
    try {
      const r = collect(dir, { seat: g.seat, round: R, from: g.out });
      collected.push({ seat: g.seat, count: r.count ?? null, errors: r.errors ?? [] });
      if (r.errors?.length) say(`  ! ${g.seat} 有 ${r.errors.length} 票将作废：${r.errors.map((e) => e.candidate_id).join('、')}`);
    } catch (e) {
      if (!(e instanceof CouncilError)) throw e;
      failed.push({ seat: g.seat, error_class: 'no_vote', recorded: true, code: e.code, message: e.message });
      errors.push({ seat: g.seat, code: e.code, message: e.message });
      say(`  ✗ ${g.seat} 交的东西收不下：[${e.code}] ${e.message}`);
    }
  }

  return { round: R, isVoteRound, dispatchFile, generated, collected, failed, errors };
}

// 计票 + 出图。CLI 的 tally / chart 与 run 的收尾都走这里，避免两套写盘逻辑。
export function finish(councilDir, { chart = true } = {}) {
  const dir = path.resolve(councilDir);
  const C = loadCouncil(dir);
  const { conclusion, detail } = tally(dir);
  const md = renderConclusion({ packet: C.packet, conclusion, detail, roster: C.roster });
  writeJson(path.join(dir, 'conclusion.json'), conclusion);
  writeJson(path.join(dir, 'tally.json'), detail);
  const mdText = md.endsWith('\n') ? md : md + '\n';
  fs.writeFileSync(path.join(dir, 'conclusion.md'), mdText, 'utf8');
  let svg = null;
  if (chart) {
    svg = path.join(dir, 'conclusion.svg');
    fs.writeFileSync(svg, chartSvg({ packet: C.packet, detail }), 'utf8');
  }
  return { conclusion, detail, svg };
}
