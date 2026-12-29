// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// doctor：体检。环境、配置、扫描根、场次数据版本、触发器心跳，一次说清「哪里不对 + 下一步」。
// upgrade：只做显式、可回滚的迁移（给旧场次补 schema 标记）。**绝不自动改证据文件**。
import fs from 'node:fs';
import { excludedLine } from './seat-policy.mjs';
import path from 'node:path';
import { DATA_SCHEMA } from './contract.mjs';
import { loadCouncil, loadLocalRoster, readJson, writeJson, nowStamp, localStamp , SNAPSHOT_DIR, backfillEvidenceSnapshot } from './validate.mjs';
import { loadLocalLines } from './providers.mjs';
import { findCouncils } from './serve.mjs';
import { verifyProject } from './project/verify.mjs';

const MAJOR = 20;

// ---------- doctor ----------
export function doctor({ roots = [], dir = null, linesFile } = {}) {
  const checks = [];
  const add = (level, label, detail = '') => checks.push({ level, label, detail });

  // 1) 运行时
  const major = Number(process.versions.node.split('.')[0]);
  add(major >= MAJOR ? 'ok' : 'bad', `Node 版本 ${process.versions.node}`,
    major >= MAJOR ? '' : `需要 ≥ ${MAJOR}：升级 Node 再跑（旧版会缺 API，报错会很难懂）`);

  // 2) 本机 provider 配置
  const lines = (() => { try { return loadLocalLines(linesFile); } catch (e) { return { __err: e.message }; } })();
  const lineKeys = Object.keys(lines).filter((k) => !k.startsWith('_') && !excludedLine(k, lines[k]));
  if (lines.__err) add('bad', 'providers.local.json 读不出来', `${lines.__err}\n   下一步：照 providers.example.json 重写一份（JSON 不能有注释语法）`);
  else if (!lineKeys.length) add('warn', 'providers.local.json 没有生效的线路', '下一步：cp providers.example.json providers.local.json，补上 baseUrl / model / keyEnv');
  else add('ok', `providers.local.json：${lineKeys.length} 条线路`, '');
  const prefixes = lines._routePrefixes ?? {};
  const prefixCount = ['direct', 'relay', 'local'].reduce((a, k) => a + (Array.isArray(prefixes[k]) ? prefixes[k].length : 0), 0);
  add(prefixCount ? 'ok' : 'warn', `自定义线路前缀：${prefixCount} 条`,
    prefixCount ? '' : '只影响「不认识厂商前缀」的情况：用到自家/小众线路时在 _routePrefixes 里声明 direct/relay/local');

  // 3) 本机 roster
  const rosterFile = path.join(process.cwd(), 'roster.local.json');
  if (!fs.existsSync(rosterFile)) add('warn', 'roster.local.json 不存在', '下一步：cp roster.example.json roster.local.json，把 model_key 填上（freeze 时才需要）');
  else {
    try {
      const r = loadLocalRoster(rosterFile);
      const keys = Object.keys(r).filter(k => !excludedLine(k, r[k]) &&
        ['direct', 'local', 'relay'].some(route => r[k]?.[route] && !excludedLine(r[k][route], lines[r[k][route]])));
      add(keys.length ? 'ok' : 'warn', 'roster.local.json：' + keys.length + ' 个可用 model_key',
        keys.length ? '' : '请为在用席位配置允许的线路。');
    } catch (e) {
      add('bad', 'roster.local.json 有字段不合法', `${e.message}\n   下一步：照 roster.example.json；下划线开头的键会被当注释跳过`);
    }
  }

  // 4) drop 根目录
  const dropRoot = process.env.COUNCIL_DROP_ROOT || '(未设，用系统临时目录)';
  try {
    const target = process.env.COUNCIL_DROP_ROOT;
    if (target) { fs.mkdirSync(target, { recursive: true }); fs.accessSync(target, fs.constants.W_OK); }
    add('ok', `drop 根目录：${dropRoot}`, target ? '' : '建议设 COUNCIL_DROP_ROOT 到稳定目录（系统临时目录会被清理；被清理后 seat/review 会自动重建）');
  } catch {
    add('bad', `drop 根目录不可写：${dropRoot}`, '下一步：设 COUNCIL_DROP_ROOT 到可写目录，例如 C:/Users/Public/council-drop');
  }

  // 5) 场次数据版本
  const dirs = dir ? [path.resolve(dir)] : [...new Set(roots.flatMap((r) => findCouncils(r)))];
  const bySchema = { legacy: [], ok: [], newer: [], broken: [] };
  for (const d of dirs) {
    let schema = null;
    try {
      const host = readJson(path.join(d, 'host.json'));
      schema = Number.isInteger(host?.schema) ? host.schema : 0;
    } catch { /* 读不出来 */ }
    if (schema === null) bySchema.broken.push(d);
    else if (schema === 0) bySchema.legacy.push(d);
    else if (schema > DATA_SCHEMA) bySchema.newer.push(d);
    else bySchema.ok.push(d);
  }
  if (!dirs.length) add('warn', '没有扫到场次', roots.length ? '下一步：确认 --root 指向有会场的目录（含 packet.md + roster.json）' : '不给 --root 就只看环境；要查场次加 --root <目录>');
  add(bySchema.newer.length ? 'bad' : 'ok', `场次 ${dirs.length} 个：当前格式 ${bySchema.ok.length}、旧格式 ${bySchema.legacy.length}、更新格式 ${bySchema.newer.length}、读不出 ${bySchema.broken.length}`,
    bySchema.newer.length ? `下一步：${bySchema.newer.map((d) => path.basename(d)).join('、')} 是更新版本写的，先升级工具再读` : '');
  if (bySchema.legacy.length) {
    add('warn', `旧格式场次 ${bySchema.legacy.length} 个（缺 schema 标记）`,
      `还能正常读；要补标记就跑 \`council upgrade --dir <场次>\`（只加一个字段，不改证据）`);
  }

  // 6) 触发器心跳
  if (roots.length) {
    let beat = 0;
    for (const r of roots) {
      try { beat = Math.max(beat, fs.statSync(path.join(path.resolve(r), '.trigger-heartbeat.json')).mtimeMs); } catch { /* 没有 */ }
    }
    if (!beat) add('warn', '没看到触发器心跳', '自动轮（盲答/质证/审核）不会自己推进：起 `council trigger <运行目录> --review-model <模型>`');
    else add(Date.now() - beat < 3 * 60 * 1000 ? 'ok' : 'warn', `触发器最后心跳 ${localStamp(beat)}`,
      Date.now() - beat < 3 * 60 * 1000 ? '' : '心跳已过期：触发器可能挂了，重启它');
  }

  // 7) 项目层体检（2.0 M0）：dir 看起来像项目（有 project.json）就跑一遍 project verify
  if (dir && fs.existsSync(path.join(path.resolve(dir), 'project.json'))) {
    try {
      const r = verifyProject(path.resolve(dir));
      add(r.ok ? 'ok' : 'bad', `项目层校验（${r.checked} 项）：${r.ok ? '全过' : r.failures.length + ' 条失败'}`,
        r.ok ? '' : r.failures.slice(0, 6).map((x) => `[${x.code}] ${x.path}｜${x.next}`).join('\n   '));
    } catch (e) {
      add('bad', '项目层校验跑不了', String(e.message).slice(0, 200));
    }
  }

  return { checks, schema: DATA_SCHEMA, counts: bySchema };
}

export function renderDoctor(r) {
  const mark = { ok: '✔', warn: '!', bad: '✗' };
  const out = [`会商台体检（数据格式 v${r.schema}）`, ''];
  for (const c of r.checks) {
    out.push(`${mark[c.level] ?? '?'} ${c.label}`);
    if (c.detail) out.push(`   ${c.detail}`);
  }
  const bad = r.checks.filter((c) => c.level === 'bad').length;
  const warn = r.checks.filter((c) => c.level === 'warn').length;
  out.push('', bad ? `结论：${bad} 项必须先修${warn ? `，${warn} 项建议看一眼` : ''}。` : warn ? `结论：能跑；${warn} 项建议看一眼。` : '结论：没有发现问题。');
  return out.join('\n');
}

// ---------- upgrade ----------
// 只做一件事：给缺 schema 的旧场次补上行标记。不改 packet / 票 / 结论 / 任何证据文件。
export function upgradeCouncil(councilDir, { dryRun = false } = {}) {
  const dir = path.resolve(councilDir);
  const file = path.join(dir, 'host.json');
  if (!fs.existsSync(file)) throw new Error(`不是会场目录（缺 host.json）：${dir}`);
  const host = readJson(file);
  const schema = Number.isInteger(host?.schema) ? host.schema : 0;
  if (schema > DATA_SCHEMA) {
    return { dir, from: schema, to: schema, action: 'refuse', why: `场次格式 v${schema} 比工具（v${DATA_SCHEMA}）新：先升级工具，别用旧版本改它` };
  }
  // 迁移补拍：这场没有证据快照（1.26.0 之前建的场次）→ 显式补一份，标 backfilled（tally 会照实记）
  const hasSnap = fs.existsSync(path.join(dir, SNAPSHOT_DIR, 'index.json'));
  const snap = hasSnap ? { written: false } : (dryRun ? { written: false, dryRun: true } : backfillEvidenceSnapshot(dir));
  if (schema === DATA_SCHEMA) return { dir, from: schema, to: schema, action: 'noop', why: '已经是最新格式', snapshot: snap };
  if (!dryRun) {
    writeJson(file, { ...host, schema: DATA_SCHEMA, upgraded_at: nowStamp(), upgraded_from: schema });
  }
  return { dir, from: schema, to: DATA_SCHEMA, action: dryRun ? 'would-upgrade' : 'upgraded', why: '只给 host.json 补 schema 标记', snapshot: snap };
}

export function renderUpgrade(results) {
  const out = [];
  for (const r of results) {
    const name = path.basename(r.dir);
    const tag = { upgraded: '已升级', 'would-upgrade': '将升级', noop: '无需升级', refuse: '拒绝' }[r.action] ?? r.action;
    const sn = r.snapshot?.written ? `；已补拍证据快照${r.snapshot.count ? `（${r.snapshot.count} 个文件）` : ''}，标 backfilled`
      : r.snapshot?.dryRun ? '；将补拍证据快照（dry-run 不写盘）' : '';
    out.push(`${tag} ${name}：v${r.from} → v${r.to}（${r.why}${sn}）`);
  }
  return out.join('\n');
}
