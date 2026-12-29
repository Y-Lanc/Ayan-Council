// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 完成证书（M2 提前到 M0 冻结格式）：生成 buildCert + 双验法 verifyCert（R25–R27）。
// self_sha256 = 证书除本字段外「键排序、无空白」规范化 JSON 的 sha256——写与验共用同一规范。
import fs from 'node:fs';
import path from 'node:path';
import { sha256File, sha256Text } from '../validate.mjs';
import { validateProjectObject, pathWithin } from './schema.mjs';
import { verifyLogChain, parseLines } from './logchain.mjs';
import { parseSignoffSummary, deriveFromLog } from './events.mjs';
import { isRevoker } from './kinds.mjs';

// 规范化 JSON：键递归排序、无空白。证书生成与校验必须共用，否则 self_sha256 对不上。
export function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map((x) => stableStringify(x)).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort()
      .map((k) => JSON.stringify(k) + ':' + stableStringify(v[k]))
      .join(',') + '}';
  }
  return JSON.stringify(v);
}

export function certSelfSha256(cert) {
  const copy = { ...cert };
  delete copy.self_sha256;
  return sha256Text(stableStringify(copy));
}

// R45：日志「前缀」的唯一口径 = 从文件头起、到第 N 条事件行为止、以 \n 连接、补结尾 \n。
// buildCert（记录）与 verifyCert（比对）必须共用这一份，否则尾部空行 / 无末尾换行的日志出证立即验红
// （复核 M2-3/M2-4 两票一致）。事件行的判定用 trim().startsWith('- ')，与 parseLines 的 trim 口径一致，
// 带前导空格的事件行不会被数漏；数不够 N 条（被截短）返回 null，调用方按「整份比对/报错」处理。
export function logPrefixBytes(abs, n) {
  if (!Number.isInteger(n) || n < 1) return null;
  const lines = fs.readFileSync(abs, 'utf8').split('\n');
  const idxs = lines.map((l, i) => (l.trim().startsWith('- ') ? i : -1)).filter((i) => i >= 0);
  if (idxs.length < n) return null;
  const text = lines.slice(0, idxs[n - 1] + 1).join('\n') + '\n';
  return { sha256: sha256Text(text), bytes: Buffer.byteLength(text, 'utf8'), entries: idxs.length };
}

// 从项目目录组装一份证书（certify 的库形态；CLI 在 M1 接）。
// milestone/deliverable 必须真实存在且绑定的 content_sha256 与登记一致（R27）。
export function buildCert(projectDir, { milestone, deliverableId, signer, audit, toolVersion, specVersion, createdAt }) {
  const rootAbs = path.resolve(projectDir);
  const project = JSON.parse(fs.readFileSync(path.join(rootAbs, 'project.json'), 'utf8'));
  const ms = JSON.parse(fs.readFileSync(path.join(rootAbs, 'milestones', `${milestone}.json`), 'utf8'));
  const dl = JSON.parse(fs.readFileSync(path.join(rootAbs, 'deliverables', `${deliverableId}.json`), 'utf8'));
  const dec = JSON.parse(fs.readFileSync(path.join(rootAbs, 'decisions', `${ms.decision}.json`), 'utf8'));
  if (dec.superseded_by) throw new Error(`决策 ${dec.id} 已被 ${dec.superseded_by} 取代：不许按旧决策签发证书（R16-5）`);
  if (dl.version !== dlVersionCheck(dl)) throw new Error('deliverable.version 不合法：' + dl.version);
  const dlAbs = path.resolve(rootAbs, dl.path);
  if (!fs.existsSync(dlAbs)) throw new Error(`交付物文件不存在：${dl.path}`);
  const dlSha = sha256File(dlAbs);
  if (dlSha !== dl.content_sha256) throw new Error(`交付物内容与登记不符（${dl.path}）：重出证书前先重新验收`);
  const logFile = path.join(rootAbs, 'project-log.md');
  const log = verifyLogChain(fs.readFileSync(logFile, 'utf8'));
  if (!log.ok) throw new Error('日志链已断，不能出证书');
  // audit 只从参数传入（调用方把结论里的审核记录原样抄进来）；根下 audit.json 不在七类入口白名单里，不读（R16-15）
  // manifest：证书引用到的每一个文件（相对项目根；逐文件，禁目录/通配——R25）
  const entries = [];
  const push = (relPath) => {
    const abs = path.resolve(rootAbs, relPath);
    entries.push({ path: relPath.split(path.sep).join('/'), sha256: sha256File(abs), bytes: fs.statSync(abs).size });
  };
  push('project.json');
  push(path.join('decisions', `${dec.id}.json`));
  push(dl.path);
  // project-log.md 记「前缀」口径（与 logPrefixBytes 同源，复核 M2-3）：出证后追加不算文件变了
  {
    const prefix = logPrefixBytes(logFile, log.length);
    entries.push(prefix
      ? { path: 'project-log.md', sha256: prefix.sha256, bytes: prefix.bytes }
      : { path: 'project-log.md', sha256: sha256File(logFile), bytes: fs.statSync(logFile).size });
  }
  const cert = {
    cert_format: 1,
    created_at: createdAt,
    project: { id: project.id, title: project.title },
    milestone: ms.id,
    decision: {
      id: dec.id, outcome: dec.outcome,
      packet_sha256: dec.packet_sha256, conclusion_sha256: dec.conclusion_sha256,
      tally_sha256: dec.tally_sha256, evidence_snapshot_sha256: dec.evidence_snapshot_sha256,
      host_sha256: dec.host_sha256, tool_version: dec.tool_version, spec_version: dec.spec_version,
    },
    deliverable: { id: dl.id, path: dl.path, version: dl.version, content_sha256: dlSha },
    audit,
    signer: { signed_by: signer.by, signed_at: signer.at, ...(signer.witness ? { witness: signer.witness } : {}), ...(signer.selfSigned ? { self_signed: true, self_sign_reason: signer.selfSignReason } : {}) },
    log: { head_sha256: log.head_sha256, length: log.length },
    provenance: { tool_version: toolVersion, spec_version: specVersion },
    manifest: entries,
  };
  cert.self_sha256 = certSelfSha256(cert);
  return cert;
}

function dlVersionCheck(dl) {
  return /^\d+\.\d+\.\d+$/.test(dl.version ?? '') ? dl.version : null;
}

// 证书的签收人/自签声明 ↔ 日志签收事件的核对（复核 M2C-1/M2C-2，Claude 三票）：
//   ① 核对范围不由证书自己的 log.length 决定——整份日志里存在该里程碑的签收事件、而证书前缀里找不到匹配的 → 红
//      （缩短 log.length 把签收事件划出前缀的伪造在这里露馅）；
//   ② 匹配取前缀里**最后一条**同名签收事件，其 selfSigned 必须与证书声明双向一致，自签还要原因一致
//      （证书删掉 self_signed 声明也红）；
//   ③ 整份日志都没有该里程碑的签收痕迹时跳过——M0 时代手搭证书的已知限制（README 已写）。
// entries = 整份日志的事件数组；n = 证书声明的 log.length。失败推进 failures，path 前缀 pathPrefix。
export function checkCertSignerAgainstLog(entries, cert, failures, pathPrefix) {
  const n = Number(cert.log?.length);
  if (!Number.isInteger(n) || n < 1 || n > entries.length) return;   // 前缀本身不合格由 head 检查另报
  const match = (e) => {
    const p = e.kind === 'milestone' ? parseSignoffSummary(e.summary) : null;
    return p && p.milestone === cert.milestone ? { ...p, at: e.at } : null;   // R49：带上事件 at（时刻比对要用）
  };
  const whole = entries.map(match).filter(Boolean);
  if (!whole.length) return;   // M0 手搭证书：整份日志都没有签收痕迹
  const prefix = entries.slice(0, n).map(match).filter(Boolean);
  const matched = prefix.filter((p) => p.by === cert.signer?.signed_by);
  if (!matched.length) {
    failures.push({ code: 'E_CERT_BAD', path: `${pathPrefix}:signer`, expected: `日志前缀里有 ${cert.signer?.signed_by} 对里程碑 ${cert.milestone} 的签收事件`, actual: '没有', next: '证书的签收人与日志对不上：恢复或重出证书' });
    return;
  }
  const last = matched.at(-1);
  if (Boolean(last.selfSigned) !== (cert.signer?.self_signed === true)) {
    failures.push({ code: 'E_CERT_BAD', path: `${pathPrefix}:signer.self_signed`, expected: cert.signer?.self_signed === true ? '自签（与日志事件一致）' : '非自签（与日志事件一致）', actual: last.selfSigned ? '日志事件是自签、证书没声明' : '证书声明自签、日志事件不是', next: '证书的自签声明与签收事件不一致：恢复或重出证书' });
    return;
  }
  if (last.selfSigned && (last.reason ?? '') !== String(cert.signer?.self_sign_reason ?? '')) {
    failures.push({ code: 'E_CERT_BAD', path: `${pathPrefix}:signer.self_sign_reason`, expected: '日志前缀里自签事件的原因与证书一致', actual: '不一致', next: '证书的自签声明与签收事件不一致：恢复或重出证书' });
    return;
  }
  // R49（v1.4）：签收「时刻」以日志事件为准；证书 signer.signed_at 是派生缓存——
  // 不一致不拉红（判红太脆），返回差异秒数给输出层显性化；不可比对（时间缺失/不可解析）返回 null。
  const certAt = Date.parse(cert.signer?.signed_at ?? '');
  const evAt = Date.parse(last.at ?? '');
  const driftSeconds = Number.isFinite(certAt) && Number.isFinite(evAt) ? Math.round((certAt - evAt) / 1000) : null;
  return { driftSeconds, eventAt: last.at ?? null };
}

// 双验法（R26）：
//   --root：manifest 逐文件重算 + 决策五件套/交付物/日志按项目根重算 → 全对才过；
//   --self：不碰原文件，只验证书内部自洽，输出必须带「未验原文件」。
export function verifyCert(cert, { root, selfOnly = false, certFileName } = {}) {
  const failures = [];
  let checked = 0;
  let signerDrift = null;   // R49：登记簿/证书侧签收时刻与日志事件的差（秒）；可比对才有值
  const { failures: sf } = validateProjectObject('cert', cert, '(cert)');
  failures.push(...sf);
  if (sf.length) return { ok: false, checked: 0, failures, selfOnly, signed_at_drift_seconds: null };
  const self = certSelfSha256(cert);
  checked += 1;
  if (self !== cert.self_sha256) {
    failures.push({ code: 'E_CERT_BAD', path: 'self_sha256', expected: self.slice(0, 16) + '…', actual: String(cert.self_sha256).slice(0, 16) + '…', next: '证书被改过或手编：用 project certify 重出' });
  }
  if (selfOnly) {
    // --self 只看内部自洽：manifest 必须覆盖证书引用到的每一类文件（四个都要在），交付物那条的 sha 要等于证书绑定的内容哈希
    const byPath = new Map((cert.manifest ?? []).map((e) => [e.path, e.sha256]));
    for (const must of [`decisions/${cert.decision.id}.json`, 'project.json', cert.deliverable.path, 'project-log.md']) {
      if (byPath.get(must) === undefined) failures.push({ code: 'E_CERT_BAD', path: 'manifest', expected: `含 ${must}`, actual: '缺失', next: 'manifest 必须覆盖证书引用到的每个文件' });
    }
    const dlSha = byPath.get(cert.deliverable.path);
    if (dlSha !== undefined && dlSha !== cert.deliverable.content_sha256) failures.push({ code: 'E_CERT_BAD', path: 'manifest', expected: `交付物条目 sha256=${cert.deliverable.content_sha256.slice(0, 16)}…`, actual: `sha256=${String(dlSha).slice(0, 16)}…`, next: 'manifest 里交付物的哈希必须等于证书绑定的 content_sha256' });
    return { ok: failures.length === 0, checked, failures, selfOnly, log_appended: null, signed_at_drift_seconds: null };
  }
  if (!root) {
    failures.push({ code: 'E_CERT_BAD', path: '(args)', expected: '--root <项目目录>', actual: '缺 --root', next: '验原文件用 --root；只想验内部自洽用 --self（输出会注明未验原文件）' });
    return { ok: false, checked, failures, selfOnly, log_appended: null, signed_at_drift_seconds: null };
  }
  const rootAbs = path.resolve(root);
  // manifest 完整性（R16-2）：必须精确覆盖 { project.json, decisions/<决策>, deliverable.path, project-log.md }，少一条就是想绕开谁
  const msFile = path.join(rootAbs, 'milestones', `${cert.milestone}.json`);
  let ms = null;
  try { ms = JSON.parse(fs.readFileSync(msFile, 'utf8')); } catch { failures.push({ code: 'E_DECISION_MISSING', path: `milestones/${cert.milestone}.json`, expected: '里程碑存在', actual: '缺失', next: '证书指向的里程碑必须真实存在' }); }
  let dlReg = null;
  try { dlReg = JSON.parse(fs.readFileSync(path.join(rootAbs, 'deliverables', `${cert.deliverable.id}.json`), 'utf8')); } catch { failures.push({ code: 'E_DELIVERABLE_MISSING', path: `deliverables/${cert.deliverable.id}.json`, expected: '交付物登记存在', actual: '缺失', next: '证书引用的交付物登记必须存在（R16-3）' }); }
  const expectManifest = [
    'project.json',
    ms ? `decisions/${ms.decision}.json` : null,
    dlReg ? dlReg.path : null,
    'project-log.md',
  ].filter(Boolean);
  const gotPaths = new Set((cert.manifest ?? []).map((e) => e.path));
  for (const want of expectManifest) {
    if (!gotPaths.has(want)) failures.push({ code: 'E_CERT_BAD', path: 'manifest', expected: `含 ${want}`, actual: '缺失', next: 'manifest 必须精确覆盖证书引用的每个文件——少的那条就是想绕开的（R16-2）' });
  }
  // R45：manifest 里那条 project-log.md 记的是**出证时点**的前缀（共享口径见 logPrefixBytes）。
  // 出证后追加的行不算「文件变了」；截短（数不够 N 条）退回整份比对，让下面的哈希检查红。
  const logN = Number(cert.log?.length);
  for (const e of cert.manifest ?? []) {
    const w = pathWithin(rootAbs, e.path);
    if (!w.ok) { failures.push({ code: 'E_PATH_OUTSIDE_ROOT', path: e.path, expected: '解析后在允许根内', actual: w.reason, next: 'manifest 路径相对项目根且不许越界' }); continue; }
    if (!fs.existsSync(w.abs)) { failures.push({ code: 'E_HASH_MISMATCH', path: e.path, expected: '文件存在', actual: '缺失', next: '证书引用的文件被删：exit 2，不许当「没法验」' }); continue; }
    let got;
    let size;
    if (e.path === 'project-log.md') {
      const prefix = logPrefixBytes(w.abs, logN);
      if (prefix) { got = prefix.sha256; size = prefix.bytes; }
    }
    if (got === undefined) { got = sha256File(w.abs); size = fs.statSync(w.abs).size; }
    checked += 1;
    if (got !== e.sha256) failures.push({ code: 'E_HASH_MISMATCH', path: e.path, expected: `sha256=${e.sha256.slice(0, 16)}…`, actual: `sha256=${got.slice(0, 16)}…`, next: '引用文件与出证书时不同：恢复或重出证书' });
    if (size !== e.bytes) failures.push({ code: 'E_HASH_MISMATCH', path: e.path, expected: `bytes=${e.bytes}`, actual: `bytes=${size}`, next: '引用文件的大小与出证书时不同：恢复或重出证书' });
  }
  // 证书里的交付物绑定必须与登记逐项一致（R27）：路径 / 版本 / 内容哈希——只改登记的版本号，旧证不能继续当有效
  if (dlReg && (dlReg.path !== cert.deliverable.path || dlReg.version !== cert.deliverable.version || dlReg.content_sha256 !== cert.deliverable.content_sha256)) {
    failures.push({ code: 'E_DELIVERABLE_DRIFT', path: `deliverables/${cert.deliverable.id}.json`, expected: `${cert.deliverable.version} / sha ${cert.deliverable.content_sha256.slice(0, 16)}…`, actual: `${dlReg.version} / sha ${String(dlReg.content_sha256).slice(0, 16)}…`, next: '交付物登记与出证时不一致：改稿必须重签、重出证书（R27）' });
  }
  // 决策文件只读一次、读不出按判据失败报（别让坏 JSON 把整条命令带成未预期异常，第三方复核 C-14）
  const decAbs = path.resolve(rootAbs, 'decisions', `${cert.decision.id}.json`);
  let decRaw = null;
  if (fs.existsSync(decAbs)) {
    try { decRaw = JSON.parse(fs.readFileSync(decAbs, 'utf8')); }
    catch { failures.push({ code: 'E_SCHEMA_MISSING', path: `decisions/${cert.decision.id}.json`, expected: '合法 JSON', actual: '读不出或不是 JSON', next: '决策文件损坏：恢复后再验' }); }
  }
  // 决策五件套按场次目录重算
  if (decRaw) {
    const dec = decRaw;
    checked += 1;
    // 绑定不只五个 sha（R16-4）：outcome / tool_version / spec_version 也要与决策文件一致
    if (JSON.stringify(dec.outcome ?? null) !== JSON.stringify(cert.decision.outcome ?? null)) failures.push({ code: 'E_CERT_BAD', path: `cert.decision.outcome`, expected: JSON.stringify(dec.outcome ?? null).slice(0, 60), actual: JSON.stringify(cert.decision.outcome ?? null).slice(0, 60), next: '证书的 outcome 必须原样来自决策文件' });
    if (dec.tool_version !== cert.decision.tool_version) failures.push({ code: 'E_CERT_BAD', path: 'cert.decision.tool_version', expected: dec.tool_version, actual: cert.decision.tool_version, next: '与决策文件比对不一致' });
    if (dec.spec_version !== cert.decision.spec_version) failures.push({ code: 'E_CERT_BAD', path: 'cert.decision.spec_version', expected: dec.spec_version, actual: cert.decision.spec_version, next: '与决策文件比对不一致' });
    // 里程碑归属（R16-5）：cert.decision.id 必须等于里程碑.decision；交付物任务必须属于该里程碑
    if (ms && ms.decision !== cert.decision.id) failures.push({ code: 'E_CERT_BAD', path: 'cert.decision.id', expected: ms.decision, actual: cert.decision.id, next: '证书的决策必须就是里程碑的决策' });
    if (dlReg && ms && !ms.tasks.includes(dlReg.task)) failures.push({ code: 'E_CERT_BAD', path: 'cert.deliverable', expected: `task ${dlReg.task} ∈ 里程碑 tasks`, actual: '不在', next: '交付物必须由里程碑内的任务产出' });
  } else {
    failures.push({ code: 'E_DECISION_MISSING', path: `decisions/${cert.decision.id}.json`, expected: '决策文件存在', actual: '缺失', next: '证书引用的决策被删：恢复（R16-1c）' });
  }
  if (decRaw) {
    const dec2 = decRaw;
    for (const [k, want] of Object.entries({
      packet_sha256: 'packet.md', conclusion_sha256: 'conclusion.json', tally_sha256: 'tally.json',
      evidence_snapshot_sha256: path.join('evidence-snapshot', 'index.json'), host_sha256: 'host.json',
    })) {
      const abs = path.resolve(dec2.council_path ? path.resolve(rootAbs, dec2.council_path) : rootAbs, want);
      if (!fs.existsSync(abs)) { failures.push({ code: 'E_RAW_MISSING', path: cert.decision.id + '/' + want, expected: '存在', actual: '缺失', next: '场次材料不全，恢复后再验' }); continue; }
      const got = sha256File(abs);
      if (got !== dec2[k]) failures.push({ code: 'E_HASH_MISMATCH', path: cert.decision.id + '/' + want, expected: dec2[k].slice(0, 16) + '…', actual: got.slice(0, 16) + '…', next: '场次文件与决策绑定不符：恢复或重新挂接' });
    }
    // 与证书内绑定比对
    for (const k of ['packet_sha256', 'conclusion_sha256', 'tally_sha256', 'evidence_snapshot_sha256', 'host_sha256']) {
      if (dec2[k] !== cert.decision[k]) failures.push({ code: 'E_HASH_MISMATCH', path: `cert.decision.${k}`, expected: dec2[k].slice(0, 16) + '…', actual: String(cert.decision[k]).slice(0, 16) + '…', next: '证书绑定与项目里当前决策不一致：核对是不是同一版' });
    }
  }
  // 交付物实际内容
  {
    const w = pathWithin(rootAbs, cert.deliverable.path);
    if (w.ok && fs.existsSync(w.abs)) {
      checked += 1;
      const got = sha256File(w.abs);
      if (got !== cert.deliverable.content_sha256) failures.push({ code: 'E_DELIVERABLE_DRIFT', path: cert.deliverable.path, expected: cert.deliverable.content_sha256.slice(0, 16) + '…', actual: got.slice(0, 16) + '…', next: '交付物在出证书后被改：改稿必须重签（R27/反例13）' });
      if (dlReg && dlReg.path !== cert.deliverable.path) failures.push({ code: 'E_DELIVERABLE_DRIFT', path: cert.deliverable.path, expected: dlReg.path, actual: cert.deliverable.path, next: '交付物登记的 path 被改过（R16-3）' });
    }
  }
  // 日志链与 head/length（R45 前缀绑定）：整条链照旧从头重算；证书只钉「第 log.length 条」——
  // 出证后追加不红（K 条记进 log_appended），删尾或改史 → E_LOG_CHAIN。
  let logAppended = null;
  {
    const logFile = path.join(rootAbs, 'project-log.md');
    if (!fs.existsSync(logFile)) {
      // 复核 M2-9：日志整个没了不是「跳过」——引用它的证书直接红
      failures.push({ code: 'E_LOG_CHAIN', path: 'project-log.md', expected: '存在（证书绑着它的前缀）', actual: '缺失', next: '日志被删：恢复，或重出证书' });
    } else {
      const text = fs.readFileSync(logFile, 'utf8');
      const log = verifyLogChain(text);
      checked += 1;
      if (!log.ok) failures.push(...log.failures);
      else {
        const entries = parseLines(text).entries;
        const n = Number(cert.log?.length);
        const headOk = Number.isInteger(n) && n >= 1 && n <= entries.length && entries[n - 1].sha === cert.log.head_sha256;
        if (!headOk) {
          failures.push({ code: 'E_LOG_CHAIN', path: 'project-log.md', expected: `第 ${n} 条的 sha=${String(cert.log?.head_sha256 ?? '').slice(0, 12)}…`, actual: n >= 1 && n <= entries.length ? `第 ${n} 条的 sha=${entries[n - 1].sha.slice(0, 12)}…（共 ${entries.length} 条）` : `日志只有 ${entries.length} 条（出证时 ${n} 条，被截短了）`, next: '出证之后日志被截短或改动（追加不算）：恢复出证时的那一段，或重出证书' });
        } else {
          logAppended = entries.length - n;
        }
        // 签收人/自签声明 ↔ 日志核对（复核 M2C-1/M2C-2）：与 verify 同一份实现，head 不符时也跑（两命令失败集合一致，复核 M2C-8）
        const signerCheck = checkCertSignerAgainstLog(entries, cert, failures, 'certificates');
        if (signerCheck) signerDrift = signerCheck.driftSeconds ?? null;   // R49：时刻以日志为准，差异不拉红
      }
    }
  }
  // R50：撤销核对（sidecar + 日志 cert-revoke 双向对上）——与 verify 同一套口径
  if (!selfOnly && certFileName) {
    const sidecarFile = path.join(rootAbs, 'certificates', `${String(certFileName).replace(/\.json$/, '')}.revoked.json`);
    let revSidecar = null;
    if (fs.existsSync(sidecarFile)) {
      try {
        const sc = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
        if (sc?.revoked && typeof sc.revoked === 'object') revSidecar = sc.revoked;
      } catch { /* 坏 sidecar 下面按「日志有事件但 sidecar 读不出」报 */ }
    }
    let revLog = null;
    const logFile2 = path.join(rootAbs, 'project-log.md');
    if (fs.existsSync(logFile2)) {
      const lt = fs.readFileSync(logFile2, 'utf8');
      const ls = verifyLogChain(lt);
      if (ls.ok) {
        const list = deriveFromLog(lt).revocations?.get(String(certFileName)) ?? [];
        // R50（复核）：事件语义校验 + 首条合规事件作为撤销依据（多条合规 = 重复撤销，也红）
        for (const r of list) {
          const reasonOk = String(r.reason ?? '').trim().length >= 1 && String(r.reason ?? '').length <= 200;
          if (!isRevoker(r.by) || r.actor !== r.by || !reasonOk) failures.push({ code: 'E_CERT_BAD', path: 'certificates', expected: '合规的 cert-revoke 事件（by 有权撤、actor=by、原因 1–200 字）', actual: `by=${r.by} actor=${r.actor} 原因长度=${String(r.reason ?? '').length}`, next: '这条撤销事件不合规、不作撤销依据：重跑 project certify revoke 记合规事件' });
          else if (revLog === null) revLog = r;
        }
        const validCount = list.filter((r) => isRevoker(r.by) && r.actor === r.by && String(r.reason ?? '').trim().length >= 1 && String(r.reason ?? '').length <= 200).length;
        if (validCount > 1) failures.push({ code: 'E_CERT_BAD', path: 'certificates', expected: '同一证书恰好一条 cert-revoke 事件', actual: `${validCount} 条合规撤销事件（重复/冲突撤销）`, next: '以日志首条合规事件为准；多余撤销事件的来历要人工核对' });
      }
    }
    if (revSidecar && revLog) {
      // 内容也必须一致（sidecar 是副本，手改 by/at/reason 要露馅）
      const same = revSidecar.by === revLog.by && revSidecar.at === revLog.at && String(revSidecar.reason ?? '') === String(revLog.reason ?? '');
      if (!same) failures.push({ code: 'E_CERT_BAD', path: 'certificates', expected: `与日志事件一致（${revLog.by} ${revLog.at}「${revLog.reason}」）`, actual: `sidecar 写的是 ${revSidecar.by} ${revSidecar.at}「${revSidecar.reason}」（内容被改过）`, next: 'sidecar 与日志对不上：手删 sidecar 后重跑 project certify revoke（幂等重建）' });
      else failures.push({ code: 'E_CERT_REVOKED', path: 'certificates', expected: '有效证书', actual: `已撤销：${revSidecar.by} ${revSidecar.at}「${revSidecar.reason}」`, next: '被撤销的证书不再有效：里程碑重新 propose → signoff → certify 出新证' });
    } else if (revSidecar && !revLog) {
      failures.push({ code: 'E_CERT_BAD', path: 'certificates', expected: '日志里有对应的 cert-revoke 事件（撤销事实以日志为准）', actual: '只有 sidecar、日志没有事件（对不上）', next: '手删 sidecar，或走 project certify revoke 重新记（别只写 sidecar）' });
    } else if (!revSidecar && revLog) {
      failures.push({ code: 'E_CERT_BAD', path: 'certificates', expected: '撤销 sidecar（日志有 cert-revoke 事件）', actual: 'sidecar 被删', next: '重跑 project certify revoke 重建 sidecar（幂等）' });
    }
  }
  return { ok: failures.length === 0, checked, failures, selfOnly, log_appended: logAppended, signed_at_drift_seconds: signerDrift };
}

// 路径口径只有一份：用 schema.mjs 的 pathWithin（realpath + 允许根，R16-11）
