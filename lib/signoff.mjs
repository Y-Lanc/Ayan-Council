// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 签收台：文档/交付物的签收走一次流程，落在同一个登记簿里。
// 发起时记文档 sha256；签收时先比对 sha256（文档被改过就不许签），通过则把版本号改成正式号。
import fs from 'node:fs';
import path from 'node:path';
import { assert, readJson, writeJson, sha256File, sha256Bytes, nowStamp } from './validate.mjs';
import { CouncilError } from './error.mjs';
import { assertAuthor, assertSigner } from './identity.mjs';

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const NL = String.fromCharCode(10);
const DEFAULT_REL = '.council/signoffs.json';

export function registryPath(root, override) {
  return override ? path.resolve(override) : path.join(path.resolve(root), DEFAULT_REL);
}

import { loadRegistry } from './project/readonly.mjs';   // M3：只读件迁 readonly.mjs（signoff 内部仍用，re-export 保兼容）
export { loadRegistry };

// ---------- 跨进程锁（U16）----------
// 「读整本簿 → 改一条 → 写回整本」在进程间交错时后写者会覆盖先写者（丢一条裁定）。
// 用互斥的 .lock 文件把登记簿的所有写入串起来：谁先建出锁文件谁进去，其余等；超过 30 秒没人动的锁视为僵尸，可以拆。
const LOCK_WAIT_MS = Number(process.env.COUNCIL_LOCK_WAIT_MS ?? 5000);
const LOCK_STALE_MS = Number(process.env.COUNCIL_LOCK_STALE_MS ?? 30000);
export const lockPathOf = (regFile) => `${regFile}.lock`;

function acquireLock(regFile, localOwner) {
  const lock = lockPathOf(regFile);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  // 每个持有者一个随机 token：释放时只删自己的锁；拆僵尸锁用 rename 抢「拆的权利」，
  // 避免两个进程同时拆、又同时重建（R3-5）
  const token = `${process.pid}-${Math.random().toString(16).slice(2, 10)}-${Date.now()}`;
  for (;;) {
    try {
      fs.writeFileSync(lock, `${JSON.stringify({ pid: process.pid, token, at: nowStamp(), t: Date.now() })}\n`, { flag: 'wx' });
      return () => {
        try {
          const cur = JSON.parse(fs.readFileSync(lock, 'utf8'));
          if (cur.token === token) fs.unlinkSync(lock);   // 只删自己的
        } catch { /* 锁已经不在或被别人重建了：不碰 */ }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let st = null;
      try { st = fs.statSync(lock); } catch { continue; }   // 刚好被别人拆掉：立即重试
      let expired = Date.now() - st.mtimeMs > LOCK_STALE_MS;
      let owner;
      if (localOwner || expired) {
        try { owner = JSON.parse(fs.readFileSync(lock, 'utf8')); } catch { /* A new lock may not be populated yet. */ }
      }
      // The project lock lives in this machine's temporary directory. A
      // long local verification must not lose its lock while it is alive.
      // Do not apply this PID rule to a potentially shared signoff file.
      if (localOwner) expired = false;
      if (localOwner && typeof owner?.token === 'string' && owner.token && Number.isSafeInteger(owner.pid) && owner.pid > 0 && owner.pid <= 2147483647) {
        try { process.kill(owner.pid, 0); expired = false; }
        catch (err) { expired = err.code === 'ESRCH'; }
      }
      if (expired) {
        const staleTok = owner?.token ?? null;
        const grave = `${lock}.stale-${token}`;
        try { fs.renameSync(lock, grave); } catch { continue; }   // 别人先拆了：重试
        let gotTok = null;
        try { gotTok = JSON.parse(fs.readFileSync(grave, 'utf8')).token ?? null; } catch { /* 同上 */ }
        if ((localOwner || (staleTok && gotTok)) && staleTok !== gotTok) {
          // 抢到的是别人的新锁：原样还回去，本轮不拆
          try {
            if (localOwner && fs.existsSync(lock)) throw Error('已有持有者');
            fs.renameSync(grave, lock);
          } catch {
            throw new CouncilError('E_SIGNOFF', `锁文件状态异常（${lock}）：抢到的不是僵尸锁、还不回去，需要人工看一眼`);
          }
          continue;
        }
        try { fs.unlinkSync(grave); } catch { /* 删不掉也不影响下一轮 */ }
        continue;
      }
      if (Date.now() > deadline) {
        if (localOwner) throw new CouncilError('E_SIGNOFF', '项目写锁仍在或无法确认原进程已退出，请先核对进程和锁文件再试');
        throw new CouncilError('E_SIGNOFF', `签收簿被另一个进程占着（${lock}）：等 ${LOCK_WAIT_MS}ms 没拿到。确认没有并发的 signoff/mailbox sync 再重试`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);   // 同步小睡 25ms：这些 API 是同步的
    }
  }
}

export function withRegistryLock(regFile, fn, { localOwner = false } = {}) {
  const release = acquireLock(regFile, localOwner);
  try { return fn(); } finally { release(); }
}

// ---------- 日志式两步提交（U17）----------
// accept 要改两样东西：文档（版本号转正）和登记簿（记已签）。原来先改文档、后写登记簿，
// 中间崩掉就卡死：文档已经转正，登记簿还是 pending，重签时哈希对不上。
// 现在先写一份日志（journal）当提交意图，再改文档、改登记簿，最后删日志；
// 下次任何写操作进来先看日志：文档已经改过就补齐登记簿，没改过就撤掉日志。
const journalPathOf = (regFile) => `${regFile}.journal.json`;

export function recoverJournal(regFile) {
  const jp = journalPathOf(regFile);
  if (!fs.existsSync(jp)) return { recovered: false };
  let j;
  try {
    j = readJson(jp);
  } catch {
    // 日志是原子写的，坏日志只可能来自磁盘或人改——文档可能已经转正，不能当「没发生」删掉（R3-18）
    const bad = `${jp}.corrupt-${Date.now()}`;
    try { fs.renameSync(jp, bad); } catch { /* 留不住原名也没关系，下面照样报错 */ }
    throw new CouncilError('E_SIGNOFF', `签收日志损坏（已留存为 ${path.basename(bad)}）：先人工核对文档版本号与登记簿，再删掉那份损坏日志`);
  }
  const reg = loadRegistry(regFile);
  const e = reg.entries.find((x) => x.id === j.id);
  assert(e?.kind !== 'milestone-signoff', 'E_SIGNOFF', '里程碑签收不走文档签收日志恢复');
  if (!e) { fs.unlinkSync(jp); return { recovered: false, note: '日志没有对应条目，已撤掉' }; }
  if (e.status !== 'pending') { fs.unlinkSync(jp); return { recovered: false, note: `条目已是 ${e.status}` }; }
  const abs = j.doc_abs;
  let sha = null;
  try { sha = sha256File(abs); } catch { /* 文档不在了 */ }
  // 判断「转正没转正」一律按哈希：文本启发式会被残留旧版本号、v1.9→v1.9.1 这类子串坑掉（R3-2）。
  // 1.25.0 写的旧日志没有 sha256_after → 退回文本判定并在提示里说明（R3-19）
  let healed = false;
  if (j.sha256_after) {
    healed = sha === j.sha256_after;
  } else if (sha !== null && sha !== j.sha256_before) {
    let text = '';
    try { text = fs.readFileSync(abs, 'utf8'); } catch { /* 文档不见了 */ }
    // 旧日志（没有 sha256_after）：只看「版本声明行里的那个版本号」（R8-4 / R8-n1 / R8-n2）。
    healed = Boolean(text) && declaresVersion(text, j.version_to);
  }
  if (healed) {
    // 只使用日志中的原签名。无法确认时保留日志与待签状态，供人工核对。
    const signer = assertSigner(j.by, { action: '恢复签收' });
    e.status = 'accepted';
    e.decided_at = j.at;
    e.decided_by = signer;
    e.note = `崩溃后自动补齐（日志 ${j.at}）`;
    e.sha256_at_decision = sha;
    e.replaced_occurrences = j.replaced ?? null;
    if (j.residual_from) e.residual_from = j.residual_from;
    if (j.replace_mode) e.replace_mode = j.replace_mode;
    saveRegistry(regFile, reg);
    fs.unlinkSync(jp);
    return { recovered: true, id: e.id };
  }
  if (sha === null || sha === j.sha256_before) {
    // 文档还是原样（崩在改文档之前）：撤掉日志，等于没发生
    fs.unlinkSync(jp);
    return { recovered: false, note: '文档未改动，日志已撤' };
  }
  throw new CouncilError('E_SIGNOFF', `登记簿有未完成的签收（${j.id}）：文档既不是签前那份、也不是日志里记的签后那份，可能被第三方改过（旧日志没有 sha256_after 时无法自动判断）。核对文档版本后删掉 ${jp}，或重新走一次签收`);
}

// 旧签收日志（无 sha256_after）恢复时，判断「版本声明是不是已经写成 v」。
// 规则（fail-closed）：
//   1) 严格声明行：`当前版本/版本号/版本/Version` + 版本号（版本号后只允许括注/句末点号），也认表格首格写法；
//   2) 至少要有 1 条严格声明，且每条严格声明的版本号都等于 v；
//   3) 只要出现「像声明、但没通过严格格式」的行（例如「文档版本：v1.9」），一律返回 false 交人工核对（R12-1）。
// 认不出、对不上、或有歧义时不猜，也不回退全文匹配。
function declaresVersion(text, v) {
  if (typeof v !== 'string' || !v) return false;
  const DECL = /^(?:[-*>#]+\s*)?\**\s*(?:当前版本|版本号|版本|Version)(?![A-Za-z0-9_])[\s*：:]*([vV]?[\w.+-]+)[\s*。.]*(?:[（(][^）)]*[）)])?[\s*。.]*$/;
  const ROW = /^\s*\|\s*(?:当前版本|版本号|版本)\s*\|\s*([vV]?[\w.+-]+)\s*\|/;
  const LOOSE = /(?:当前版本|版本号|版本|Version)/;
  const VLIKE = /[vV]?\d[\w.+-]*/;
  const seen = [];
  let loose = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.length > 400) continue;   // 超长行不猜（也压住正则回溯，R11-3/R12-2）
    const m = line.match(DECL) ?? line.match(ROW);
    if (m) { seen.push(m[1].replace(/[.-]+$/, '')); continue; }
    if (LOOSE.test(line) && VLIKE.test(line)) loose = true;   // 像声明却没通过严格格式
  }
  return seen.length > 0 && seen.every((t) => t === v) && !loose;
}
function saveRegistry(file, reg) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, reg);
  return reg;
}

export function nextId(reg) {
  return `S${String(reg.entries.length + 1).padStart(2, '0')}`;
}

// 文档必须在 root 之内，避免签收台被用来越界改文件
function resolveDoc(root, doc) {
  const rootAbs = path.resolve(root);
  const abs = path.resolve(rootAbs, doc);
  assert(abs === rootAbs || abs.startsWith(rootAbs + path.sep), 'E_SIGNOFF', `文档不在登记根之内：${doc}`, { doc });
  assert(fs.existsSync(abs) && fs.statSync(abs).isFile(), 'E_SIGNOFF', `找不到文档：${doc}`, { doc });
  return abs;
}

// 只改「版本声明」，不把历史文本里的旧版本号一起改掉：
//   ① 含「当前版本」的行；② 版本表里以 | <from> 开头的行；③ 加粗的版本号 `**<from>**`；
//   ④ 括号里的版本号 `（<from>，` / `(<from>,`。
// 一处都没匹配上时退回全局替换，并在记录里标 replace_mode = global-fallback（可查，不静默）。
// 返回里的 residual = 改名之后文档里还剩几处旧版本号（没覆盖到的写法），给签收人当场提示，别让「签过了」变成假象。
export function renameVersion(text, from, to) {
  const lines = text.split(NL);
  let replaced = 0;
  const isDecl = (line) => {
    const trimmed = line.trimStart();
    return line.includes('当前版本')
      || trimmed.startsWith('| ' + from)
      || trimmed.startsWith('|' + from)
      || line.includes(`**${from}**`)
      || line.includes(`（${from}，`) || line.includes(`(${from},`)
      || line.includes(`（${from}）`) || line.includes(`(${from})`);
  };
  const out = lines.map((line) => {
    if (!line.includes(from)) return line;
    if (!isDecl(line)) return line;
    replaced += line.split(from).length - 1;
    return line.split(from).join(to);
  });
  const residual = (t) => t.split(from).length - 1;
  if (replaced === 0) {
    const total = residual(text);
    if (total === 0) return { text, replaced: 0, fallback: false, residual: 0 };
    const t = text.split(from).join(to);
    return { text: t, replaced: total, fallback: true, residual: residual(t) };
  }
  const t = out.join(NL);
  return { text: t, replaced, fallback: false, residual: residual(t) };
}

export function propose(root, { doc, from, to, summary, by, registry } = {}) {
  assert(isText(doc), 'E_USAGE', '必须给 --doc（相对登记根的路径）', {});
  assert(isText(from) && isText(to), 'E_USAGE', '必须给 --from 与 --to（版本号，例如 v1.9-proposed → v1.9）', {});
  assert(isText(summary), 'E_USAGE', '必须写 --summary：这次改了什么、要签什么', {});
  const author = assertAuthor(by, { action: '发起签收' });
  const file = registryPath(root, registry);
  return withRegistryLock(file, () => {
    recoverJournal(file);
    const reg = loadRegistry(file);
    const abs = resolveDoc(root, doc);
    const text = fs.readFileSync(abs, 'utf8');
    assert(text.includes(from), 'E_SIGNOFF', `文档里找不到版本串「${from}」：不要凭空签`, { doc, from });

    const entry = {
      id: nextId(reg),
      doc: path.relative(path.resolve(root), abs).replace(/\\/g, '/'),
      version_from: from,
      version_to: to,
      summary: summary.trim(),
      status: 'pending',
      sha256_at_propose: sha256File(abs),
      proposed_at: nowStamp(),
      proposed_by: author,
    };
    reg.entries.push(entry);
    saveRegistry(file, reg);
    return entry;
  });
}

// 里程碑签收条目（2.0 M1）不归这套文档签收管，而且要在**日志恢复之前**就拒：
// recoverJournal 只按编号找条目，排在它后面会被它先改成 accepted（第三方复核 C-11）。
function assertNotMilestone(file, id) {
  const target = id === undefined ? undefined : loadRegistry(file).entries.find((x) => x.id === id);
  assert(target?.kind !== 'milestone-signoff', 'E_SIGNOFF', `${id} 是里程碑签收：文档签收台的 accept / reject / 日志恢复都不碰它（那边有自己的绑定校验和「实现方不签」的规矩）`, {});
}

// A browser may submit a form long after it read a shared register. Bind
// its selection to the displayed fields, and reread under the existing lock.
// Legacy CLI calls do not carry a browser snapshot.
export function proposalStamp(e) {
  return sha256Bytes(Buffer.from(JSON.stringify([e.id, e.doc, e.version_from, e.version_to,
    e.summary, e.sha256_at_propose, e.proposed_by, e.proposed_at, e.status]), 'utf8'));
}

function checkProposal(entries, id, expected) {
  if (expected == null) return;
  const matches = entries.filter(e => e.id === id);
  assert(matches.length === 1 && proposalStamp(matches[0]) === expected, 'E_SIGNOFF',
    '签收登记已变化。请返回签收台，重新核对文件、版本和发起人。', { id });
}

export function accept(root, { id, by, note, registry, expected } = {}) {
  const signer = assertSigner(by, { action: '签收' });
  const file = registryPath(root, registry);
  return withRegistryLock(file, () => {
    assertNotMilestone(file, id);
    recoverJournal(file);   // 上次崩在这里就先补齐，再谈这次
    const reg = loadRegistry(file);
    checkProposal(reg.entries, id, expected);
    const e = reg.entries.find((x) => x.id === id);
    assert(e, 'E_SIGNOFF', `没有这条签收：${String(id)}`, { id });
    assert(e.status === 'pending', 'E_SIGNOFF', `${id} 已经是 ${e.status}，不能重复签`, { id, status: e.status });
    // Q20：登记簿是跨机共享文件，doc 字段可能被人手改成 `..\..\` 或绝对路径逃出登记根。
    // propose 走 resolveDoc 有包含断言；accept 复跑同款包含检查（不能只 existsSync，
    // 也不能靠 path.join 拼出畸形路径「碰巧」挡住——那样报错文案会撒谎）。
    const rootAbs = path.resolve(root);
    const abs = path.resolve(rootAbs, e.doc);
    assert(abs === rootAbs || abs.startsWith(rootAbs + path.sep), 'E_SIGNOFF', `登记簿里的 doc 越出根：${e.doc}`, { doc: e.doc });
    assert(fs.existsSync(abs), 'E_SIGNOFF', `文档不见了：${e.doc}`, { doc: e.doc });
    const sha = sha256File(abs);
    assert(sha === e.sha256_at_propose, 'E_SIGNOFF', '文档在发起签收之后被改过，不能签：请重新发起', {
      expected: e.sha256_at_propose, actual: sha,
    });
    const before = fs.readFileSync(abs, 'utf8');
    assert(before.includes(e.version_from), 'E_SIGNOFF', `文档里已经没有「${e.version_from}」，可能已被别人改过`, {});
    const renamed = renameVersion(before, e.version_from, e.version_to);

    // 提交意图先落盘：之后崩在哪一步，下次都能按哈希判断「文档改了没」并补齐（U17 / R3-2）
    const jp = journalPathOf(file);
    writeJson(jp, {
      at: nowStamp(), op: 'accept', id: e.id, doc_abs: abs, version_from: e.version_from,
      version_to: e.version_to, sha256_before: sha,
      sha256_after: sha256Bytes(Buffer.from(renamed.text, 'utf8')),
      replaced: renamed.replaced, replace_mode: renamed.fallback ? 'global-fallback' : null,
      residual_from: (renamed.residual && e.version_from !== e.version_to)
        ? { version: e.version_from, count: renamed.residual } : null,
      by: signer,
    });
    fs.writeFileSync(abs, renamed.text, 'utf8');

    e.status = 'accepted';
    e.decided_at = nowStamp();
    e.decided_by = signer;
    e.note = isText(note) ? note.trim() : '';
    e.sha256_at_decision = sha256File(abs);
    e.replaced_occurrences = renamed.replaced;
    // 还有旧版本号没换掉 = 文档自己声明得前后不一，记下来让签收人看见（不静默，也不替人猜）。
    // 同版本补记（v1.13 → v1.13）本来就不该换号，别把它误报成「还有 N 处没换掉」。
    if (renamed.residual && e.version_from !== e.version_to) {
      e.residual_from = { version: e.version_from, count: renamed.residual };
    }
    if (renamed.fallback) e.replace_mode = 'global-fallback';
    saveRegistry(file, reg);
    fs.unlinkSync(jp);   // 两步都成了，日志撤掉
    return e;
  });
}

export function reject(root, { id, by, requires, registry, expected } = {}) {
  const signer = assertSigner(by, { action: '退回' });
  const file = registryPath(root, registry);
  return withRegistryLock(file, () => {
    assertNotMilestone(file, id);
    recoverJournal(file);
    const reg = loadRegistry(file);
    checkProposal(reg.entries, id, expected);
    const e = reg.entries.find((x) => x.id === id);
    assert(e, 'E_SIGNOFF', `没有这条签收：${String(id)}`, { id });
    assert(e.status === 'pending', 'E_SIGNOFF', `${id} 已经是 ${e.status}，不能重复裁`, { id, status: e.status });
    const list = Array.isArray(requires)
      ? requires.filter(isText).map((s) => s.trim())
      : isText(requires)
        ? requires.split(/[；;\n]/).map((s) => s.trim()).filter(Boolean)
        : [];
    assert(list.length > 0, 'E_USAGE', '退回必须写必改项（逐条，用；分隔）：说不出要改什么就不算退回', {});
    e.status = 'rejected';
    e.decided_at = nowStamp();
    e.decided_by = signer;
    e.requires = list;
    saveRegistry(file, reg);
    return e;
  });
}

export function list(root, { registry } = {}) {
  return loadRegistry(registryPath(root, registry)).entries;
}
