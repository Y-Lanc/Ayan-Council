// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 信箱：跨侧交接走文件，不走人肉搬运。
//   <共享根>/03-共同/信箱/出/<消息>.json     我放请求（要她签什么、文档 sha256 是多少）
//   <共享根>/03-共同/信箱/出/<消息>.md       同一份的人读版（她聊天里直接看）
//   <共享根>/03-共同/信箱/入/<消息>-回执.json  她放回执（通过/退回 + 本人签名）
//   <共享根>/03-共同/信箱/入/已处理/          收完移走，留痕
// 自动同步只做「记账」：把她的回执变成签收记录。回执受签收名单限制，普通回信只要求作者署名。
import fs from 'node:fs';
import { boxPaths, mailboxSnapshot } from './mailbox-read.mjs';
export { boxPaths };
import { assertAuthor, assertSigner, SIGNERS } from './identity.mjs';
import path from 'node:path';
import { assert, readJson, writeJson, sha256File, sha256Bytes, nowStamp } from './validate.mjs';
import { accept as soAccept, reject as soReject, loadRegistry, registryPath, withRegistryLock } from './signoff.mjs';

const isText = (v) => typeof v === 'string' && v.trim() !== '';

export { IMPLEMENTERS } from './identity.mjs';
const SYSTEM_RECEIPT = 'system:receipt';

// 共享 JSON 中的路径不能直接拿来读文件。先检查路径本身，再核对现存文件或父目录的实际位置。
// 尚未收到的回信可以不存在，不能把查状态变成要求已有回信。
function mailboxPath(root, value, field) {
  assert(isText(value) && !value.includes('\0'), 'E_MAILBOX', field + ' 必须为非空文件路径', {});
  const base = path.resolve(root);
  const file = path.resolve(base, value);
  function check(dir, target) {
    const rel = path.relative(dir, target);
    assert(rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel),
      'E_MAILBOX', field + ' 越出根：' + value, { [field]: value });
  }
  check(base, file);
  const realRoot = fs.realpathSync.native(base);
  let current = file;
  while (current !== base && !fs.lstatSync(current, { throwIfNoEntry: false })) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  let real;
  try {
    real = fs.realpathSync.native(current);
  } catch {
    assert(false, 'E_MAILBOX', field + ' 无法确认实际位置：' + value, {});
  }
  check(realRoot, real);
  return file;
}

// message_id 只认生成器给出的形状：它会被拼进路径（出/<id>.json、已处理/<id}-回信.md），
// 不锁形状就等于给「入/ 里的一份 JSON」开一条 ../ 路径（R2G-3-2）。
// 形状要跟生成器一致：M01…M99 之后是 M100（两位补零不截断），所以至少两位数字（FIX-6）。
const MSG_ID = /^M\d{2,}$/;

// 占号要排他：两个进程同时数文件会拿到同一个 id，互相覆盖（R2G-3-5）。
// 先用 wx 建一个空文件占号，再用原子写把内容填进去：崩在写一半也不会留下半截 JSON（FIX-13）。
function writeJsonNew(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  let claimed = false;
  try {
    // 占位写一个最小合法 JSON：万一此刻有 status/sync 读到，也只会看到一个空消息，不会读到空文件崩掉（FIX2-3）
    fs.writeFileSync(file, '{}\n', { flag: 'wx' });
    claimed = true;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    return false;
  }
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    if (claimed) { try { fs.unlinkSync(file); } catch { /* 占位文件清不掉也不影响重试 */ } }
    try { fs.unlinkSync(tmp); } catch { /* 忽略 */ }
    throw e;
  }
}

// 归档目标同名时加时间戳后缀，不覆盖上一份（回执重发、第二次不合格回信都会撞名，R2G-3-6）
function uniqueDone(p, name) {
  const dst = path.join(p.done, name);
  if (!fs.existsSync(dst)) return dst;
  const ext = path.extname(name);
  return path.join(p.done, `${name.slice(0, name.length - ext.length)}-${Date.now()}${ext}`);
}

function archive(p, file) {
  const src = path.isAbsolute(file) ? file : path.join(p.in, file);
  let dst = path.join(p.done, path.basename(src));
  if (fs.existsSync(dst)) {
    const ext = path.extname(dst);
    dst = path.join(p.done, `${path.basename(dst, ext)}-${Date.now()}${ext}`);
  }
  fs.renameSync(src, dst);
  return path.basename(dst);
}

function ensureDirs(root) {
  const p = boxPaths(root);
  for (const d of [p.out, p.in, p.done]) fs.mkdirSync(d, { recursive: true });
  return p;
}

// 出件可能清理过。旧正文、已处理的回件和仍在入箱的回件都占用原编号。
// 最终占号仍由 writeJsonNew 排他创建，以处理并发发送。
function nextMsgId(p) {
  const occupied = new Set();
  let high = 0;
  for (const dir of [p.out,p.in,p.done]) {
    for (const name of fs.readdirSync(dir)) {
      const match = /^M(\d{2,})(?:[.-]|$)/i.exec(name);
      if (!match) continue;
      const n = Number(match[1]);
      if (!Number.isSafeInteger(n)) continue;
      occupied.add(n);
      if (dir === p.out && /^M\d{2,}\.json$/i.test(name)) high = Math.max(n,high);
    }
  }
  let n = high + 1;
  while (Number.isSafeInteger(n) && occupied.has(n)) n++;
  assert(Number.isSafeInteger(n), 'E_MAILBOX', '信箱消息编号超出可处理范围，请核对出件文件名。', {});
  return `M${String(n).padStart(2,'0')}`;
}

function checkReply(root, req, id, file, type) {
  assert(req?.id === id && file === `${id}-${type}.json`, 'E_MAILBOX', '回件文件名、消息编号和原出件编号不一致。', {});
  const expected = path.join(boxPaths(root).in, file);
  assert(mailboxPath(root, req.reply_file, 'reply_file') === expected, 'E_MAILBOX', '回件位置与原出件的约定不一致。', {});
}

// 我这边：为一条待签的签收发请求
export function ask(root, { signoffId, registry, note, by } = {}) {
  assert(isText(signoffId), 'E_USAGE', 'ask 必须给 --signoff <S01>', {});
  const author = assertAuthor(by, { action: '发请签信' });
  const reg = loadRegistry(registryPath(root, registry));
  const e = reg.entries.find((x) => x.id === signoffId);
  assert(e, 'E_MAILBOX', `签收簿里没有 ${signoffId}`, { signoffId });
  assert(e.status === 'pending', 'E_MAILBOX', `${signoffId} 不是待签（现在是 ${e.status}）`, {});
  // 里程碑签收（2.0 M1）有自己的绑定校验和「实现方不签」的规矩，信箱这条自动记账的路不许碰它（否则那边能绕过来）
  assert(e.kind !== 'milestone-signoff', 'E_MAILBOX', `${signoffId} 是里程碑签收：不走信箱回执。由签收人本人在项目上跑 \`project milestone signoff <M##> --by <签收人>\``, {});
  const abs = mailboxPath(root, e.doc, 'doc');
  const shaNow = sha256File(abs);
  assert(shaNow === e.sha256_at_propose, 'E_MAILBOX', '文档在发起签收后被改过，不能拿去请签：请重新发起', {
    expected: e.sha256_at_propose, actual: shaNow,
  });
  const p = ensureDirs(root);
  let id;
  let msg;
  // 撞号（并发发送）就重数；重试有上限，防止 nextMsgId 与实际文件状态不一致时打转（FIX2-3）
  for (let attempt = 0; attempt < 20; attempt++) {
    id = nextMsgId(p);
    msg = {
      id,
      kind: 'signoff',
      signoff_id: e.id,
      doc: e.doc,
      version_from: e.version_from,
      version_to: e.version_to,
      doc_sha256: shaNow,
      summary: e.summary,
      from: author,
      created_at: nowStamp(),
      reply_file: `03-共同/信箱/入/${id}-回执.json`,
      how_to_reply: '按下面格式写一份回执到 reply_file；verdict 只能 accept / reject；reject 必须逐条写 requires；by 写你自己的名字',
    };
    if (writeJsonNew(path.join(p.out, `${id}.json`), msg)) break;
    if (attempt === 19) throw Object.assign(new Error('信箱发号连续撞号 20 次：出/ 里有异常文件，先看一眼'), { code: 'E_MAILBOX' });
  }

  const md = [
    `# ${id} · 请签收 ${e.id}`,
    '',
    `- 文档：\`${e.doc}\``,
    `- 版本：\`${e.version_from}\` → \`${e.version_to}\``,
    `- 文档 sha256：\`${shaNow}\``,
    `- 签什么：${e.summary}`,
    isText(note) ? `- 附言：${note}` : null,
    '',
    '## 怎么回',
    '',
    `把回执写到 \`${msg.reply_file}\`（JSON，一个文件一条）：`,
    '',
    '```json',
    '{',
    `  "message_id": "${id}",`,
    `  "signoff_id": "${e.id}",`,
    '  "verdict": "accept",',
    '  "by": "签收员",',
    '  "note": "一句附注，可选",',
    `  "doc_sha256_seen": "${shaNow}"`,
    '}',
    '```',
    '',
    '退回就把 `verdict` 写成 `reject`，并加 `"requires": ["必改第一条", "必改第二条"]`——空着不算退回。',
    '',
    '> 回执由软件自动收取：它先比对 `doc_sha256_seen` 与文档当前 sha256，不一致就不签；签收与退回只认 ' + SIGNERS.join(' / ') + '。署名为自报字符串，防误操作、不防冒充。',
    '',
  ].filter((x) => x !== null).join('\n');
  fs.writeFileSync(path.join(p.out, `${id}.md`), md, { encoding:'utf8', flag:'wx' });

  return { id, requestFile: path.join(p.out, `${id}.json`), readable: path.join(p.out, `${id}.md`), replyFile: msg.reply_file, doc_sha256: shaNow };
}

// 普通信件：不需要签收簿、不需要裁定，只求「送过去、她能看到、回信能自动收」。
// 与签收请求共用 出/ 与 入/，靠 kind 区分；正文会被复制一份进信箱，避免源文件被改后信件内容变样。
export function letter(root, { subject, bodyFile, to = '签收员', by, note, autoReply = true } = {}) {
  assert(isText(subject), 'E_USAGE', 'letter 必须给 --subject「这封信说什么」', {});
  assert(isText(bodyFile), 'E_USAGE', 'letter 必须给 --body-file <正文文件>', {});
  const author = assertAuthor(by, { action: '发信' });
  const p = ensureDirs(root);
  const src = path.resolve(bodyFile);
  assert(fs.existsSync(src), 'E_MAILBOX', `正文文件不存在：${bodyFile}`, { bodyFile });
  const body = fs.readFileSync(src);
  // 哈希直接对已读入的正文算：读两次之间源文件被编辑，就会出现「正文是旧版、哈希是新版」（R2G-3-8）
  const sha = sha256Bytes(body);

  let id;
  let msg;
  for (let attempt = 0; attempt < 20; attempt++) {
    id = nextMsgId(p);
    msg = {
      id,
      kind: 'letter',
      subject,
      to,
      from: author,
      auto_reply: autoReply !== false,
      note: isText(note) ? note : null,
      body_file: `03-共同/信箱/出/${id}-正文.md`,
      body_sha256: sha,
      created_at: nowStamp(),
      reply_file: `03-共同/信箱/入/${id}-回信.json`,
      how_to_reply: '写一份回信到 reply_file：{ message_id, by, body }（正文直接放 body 里），或 { message_id, by, reply_md } 指向你写好的 md',
    };
    if (writeJsonNew(path.join(p.out, `${id}.json`), msg)) break;
    if (attempt === 19) throw Object.assign(new Error('信箱发号连续撞号 20 次：出/ 里有异常文件，先看一眼'), { code: 'E_MAILBOX' });
  }
  const bodyRel = `03-共同/信箱/出/${id}-正文.md`;
  // 正文写失败就把刚占的信件 JSON 撤掉：不留「有信没正文」的孤儿（FIX2-3）
  try {
    fs.writeFileSync(path.join(p.out, `${id}-正文.md`), body, { flag:'wx' });
  } catch (e) {
    try { fs.unlinkSync(path.join(p.out, `${id}.json`)); } catch { /* 撤不掉也不掩盖原始错误 */ }
    throw e;
  }

  const md = [
    `# ${id} · 信件：${subject}`,
    '',
    `- 收件：${to}`,
    `- 寄件：${author}　${msg.created_at}`,
    `- 正文：\`${bodyRel}\`（sha256 \`${sha.slice(0, 16)}…\`，已复制进信箱，原文件之后改动不影响这封）`,
    isText(note) ? `- 附言：${note}` : null,
    autoReply === false ? '- **这封要人看，别自动回**（`auto_reply: false`）' : '- 可以由对方自动回（`auto_reply: true`）',
    '',
    '## 怎么回',
    '',
    `把回信写到 \`${msg.reply_file}\`：`,
    '',
    '```json',
    '{',
    `  "message_id": "${id}",`,
    `  "by": "${to}",`,
    '  "body": "回信正文，可直接写 Markdown"',
    '}',
    '```',
    '',
    '要发长文就用自己的 md 文件：把文件放进 `03-共同/信箱/入/`，回信里写 `"reply_md": "文件名.md"`。',
    '',
    '> 发信与回信都要署名，普通回信不改变签收记录；`council mailbox --sync` 会把回信归档到 `入/已处理/` 并打印出来。',
    '',
  ].filter((x) => x !== null).join('\n');
  fs.writeFileSync(path.join(p.out, `${id}.md`), md, { encoding:'utf8', flag:'wx' });

  return { id, kind: 'letter', subject, file: path.join(p.out, `${id}.json`), readable: path.join(p.out, `${id}.md`), bodyFile: path.join(p.out, `${id}-正文.md`), replyFile: msg.reply_file, body_sha256: sha };
}

// 自动收取：把她的回执变成签收记录（只记账，不替她裁）
// 兼容旧调用方传入 by，但收取与同步均由系统留痕。
export function sync(root, { registry, by, markSeen = true } = {}) {
  const p = ensureDirs(root);
  const regFile = registryPath(root, registry);
  const replies = fs.readdirSync(p.in).filter((f) => f.endsWith('-回执.json'));
  const letterReplies = fs.readdirSync(p.in).filter((f) => f.endsWith('-回信.json'));
  const applied = [];
  const skipped = [];
  for (const f of replies) {
    const file = path.join(p.in, f);
    let rawBytes = null;
    let reply;
    let st0 = null;
    try {
      st0 = fs.statSync(file);   // 记下读取时的身份：归档前要确认还是同一份（FIX2-6）
      rawBytes = fs.readFileSync(file);
      reply = JSON.parse(rawBytes.toString('utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      skipped.push({ file: f, reason: `读不出 JSON：${e.message}` });
      continue;
    }
    // 哈希是这份字节算的；rename 之前如果文件被替换过，被归档的就不是被哈希的那份
    const unchanged = () => {
      try {
        const s = fs.statSync(file);
        return Boolean(st0) && s.size === st0.size && s.mtimeMs === st0.mtimeMs;
      } catch { return false; }
    };
    try {
      assert(isText(reply.message_id) && isText(reply.signoff_id), 'E_MAILBOX', '回执缺 message_id / signoff_id', {});
      assert(MSG_ID.test(reply.message_id), 'E_MAILBOX', `message_id 要形如 M01：它会被拼进路径，别的形状不收`, { got: reply.message_id });
      const reqFile = path.join(p.out, `${reply.message_id}.json`);
      assert(fs.existsSync(reqFile), 'E_MAILBOX', `找不到对应的请求 ${reply.message_id}`, {});
      const req = readJson(reqFile);
      assert(req && (req.kind === undefined || req.kind === 'signoff'), 'E_MAILBOX', '此回件对应的出件不是签收请求。', {});
      checkReply(root, req, reply.message_id, f, '回执');
      assert(req.signoff_id === reply.signoff_id, 'E_MAILBOX', '回执的 signoff_id 与请求不一致', {});

      const signer = assertSigner(reply.by, { action: '签收回执', code: 'E_MAILBOX' });

      // 文档自请求之后有没有被动过
      const abs = mailboxPath(root, req.doc, 'doc');
      assert(fs.existsSync(abs), 'E_MAILBOX', `文档不见了：${req.doc}`, {});
      const shaNow = sha256File(abs);
      assert(shaNow === req.doc_sha256, 'E_MAILBOX', '文档在发出请求之后被改过，这次回执不能用来签：请重新发起', {
        expected: req.doc_sha256, actual: shaNow,
      });
      // doc_sha256_seen 必填：签收人必须记录「自己看到的是哪一版」，缺了就不算有效的看过（R2G-3-4）
      assert(isText(reply.doc_sha256_seen), 'E_MAILBOX', '回执缺 doc_sha256_seen：签收人必须记录「自己看到的是哪一版」', {});
      assert(reply.doc_sha256_seen === shaNow, 'E_MAILBOX', '回执里记录的 sha256 与文档当前值不一致：她看的那一版不是现在这一版', {
        seen: reply.doc_sha256_seen, actual: shaNow,
      });

      const verdict = String(reply.verdict ?? '').toLowerCase();
      if (!['accept', 'reject'].includes(verdict)) {
        throw Object.assign(new Error('verdict 只能是 accept / reject'), { code: 'E_MAILBOX' });
      }
      const reg = loadRegistry(regFile);
      const entry = reg.entries.find((x) => x.id === reply.signoff_id);
      assert(entry?.kind !== 'milestone-signoff', 'E_MAILBOX', '里程碑签收不走信箱回执');
      assert(entry, 'E_MAILBOX', `签收簿里没有 ${reply.signoff_id}`, {});

      // 先定最终归档名（撞名会加时间戳后缀），见证里就写这个名：先写见证、后归档，路径和哈希都对得上（FIX-4）
      const target = uniqueDone(p, f);
      const witness = {
        message_id: reply.message_id,
        reply_file: `03-共同/信箱/入/已处理/${path.basename(target)}`,
        reply_sha256: sha256Bytes(rawBytes),   // 用刚才解析的那份字节，不重读（R2G-3-7）
        synced_at: nowStamp(),
        synced_by: SYSTEM_RECEIPT,
      };
      if (entry.status !== 'pending') {
        // 已经裁过：把上次断掉的见证补上（accept 成功、写见证失败会走到这里）。
        // 补之前必须核对：回执的 verdict 与条目状态一致、签名人与裁定一致——否则任何过 sha 的回执都能顶名（FIX-5）
        const statusOk = (entry.status === 'accepted' && verdict === 'accept') || (entry.status === 'rejected' && verdict === 'reject');
        // 空 decided_by 不再匹配任何签名：没有签名人的脏条目不许被回执顶名补见证（P1-补2）
        const byOk = isText(entry.decided_by) && entry.decided_by === signer;
        if (!entry.witness && statusOk && byOk) {
          // 见证的读-改-写与 accept/reject 一样走登记簿锁：不拿锁就可能被并发裁定覆盖（U16）
          withRegistryLock(regFile, () => {
            const reg3 = loadRegistry(regFile);
            const e3 = reg3.entries.find((x) => x.id === entry.id);
            if (e3 && !e3.witness) { e3.witness = witness; writeJson(regFile, reg3); }
          });
        }
        skipped.push({ file: f, reason: `${entry.id} 已经是 ${entry.status}` });
        if (!unchanged()) { skipped.push({ file: f, reason: '处理期间被替换：本轮不归档，下一轮再收' }); continue; }
        fs.renameSync(file, target);
        continue;
      }

      let result;
      if (verdict === 'accept') {
        result = soAccept(root, { id: entry.id, by: signer, note: reply.note, registry });
      } else {
        result = soReject(root, { id: entry.id, by: signer, requires: reply.requires, registry });
      }

      // 见证写完再归档，归档名就是见证里写的那个；归档前确认文件没被换过（FIX2-6）
      if (!unchanged()) { skipped.push({ file: f, reason: '处理期间被替换：本轮不归档，下一轮再收' }); continue; }
      withRegistryLock(regFile, () => {
        const reg2 = loadRegistry(regFile);
        const e2 = reg2.entries.find((x) => x.id === entry.id);
        // 条目突然没了 = 登记簿被换过：不能把回执归档成「见证指向不存在条目」（R3-10）
        assert(e2, 'E_MAILBOX', `签收簿里没有 ${entry.id} 了（处理期间被换过）：先核对再重收`);
        e2.witness = witness;
        writeJson(regFile, reg2);
      });
      fs.renameSync(file, target);

      applied.push({ message: reply.message_id, signoff: entry.id, verdict: result.status, by: signer });
    } catch (e) {
      skipped.push({ file: f, reason: e.message });
    }
  }
  // 信件回信：不收在签收逻辑里——信件不改任何记录，只归档 + 打印，避免「普通交接」和「裁定」混成一件事。
  for (const f of letterReplies) {
    const file = path.join(p.in, f);
    let reply;
    try { reply = readJson(file); } catch (e) { skipped.push({ file: f, reason: `读不出 JSON：${e.message}` }); continue; }
    try {
      assert(isText(reply.message_id), 'E_MAILBOX', '回信缺 message_id', {});
      assert(MSG_ID.test(reply.message_id), 'E_MAILBOX', `message_id 要形如 M01：它会被拼进路径，别的形状不收`, { got: reply.message_id });
      const reqFile = path.join(p.out, `${reply.message_id}.json`);
      assert(fs.existsSync(reqFile), 'E_MAILBOX', `找不到对应的信件 ${reply.message_id}`, {});
      const req = readJson(reqFile);
      assert(req && (req.kind === 'letter'), 'E_MAILBOX', `${reply.message_id} 不是信件（kind=${req?.kind ?? 'signoff'}）：签收回执请用 -回执.json`, {});
      checkReply(root, req, reply.message_id, f, '回信');
      // 信件回信不套「实现方不得代签」：那是签收回执的规矩（上面 signoff 分支）。
      // 实现方本来就要给标准侧回信；by 只作留痕（M21 被这条误拒，1.27.8 修）。

      const author = assertAuthor(reply.by, { action: '回信', code: 'E_MAILBOX' });
      // 回信正文：内联 body 或 reply_md 指向的文件
      let body = isText(reply.body) ? reply.body : null;
      let mdFile = null;
      if (isText(reply.reply_md)) {
        mdFile = path.join(p.in, path.basename(reply.reply_md));
        assert(fs.existsSync(mdFile), 'E_MAILBOX', `reply_md 指向的文件不在 入/ 里：${reply.reply_md}`, {});
        body = fs.readFileSync(mdFile, 'utf8');
      }
      assert(isText(body), 'E_MAILBOX', '回信既没有 body 也没有 reply_md：没内容不算回信', {});

      // 回信质量闸（自用试跑发现）：自动桥可能把「思考内容」当正文回、或被 max_tokens 截断。
      // 判据只认「开头/带方括号的标记」——不能全文匹配关键词：对方引用你信里的词（max_tokens / thinking）
      // 会被误伤，这个假阳性真出现过（M08 那封正常回信被退）。
      const bad = (() => {
        const t = String(body).trim();
        if (t.length < 6) return `太短（${t.length} 字）`;
        const head = t.slice(0, 60);
        // 只认「开头就是思考内容标记」或「带方括号的原始标记」；不做全文关键词匹配（引用会误伤）
        if (/^\[\s*(只出了思考内容|思考内容|thinking)/i.test(t)) return '开头是思考内容标记';
        if (/\[只出了思考内容/.test(t)) return '带「只出了思考内容」方括号标记';
        if (/^(We need|Need |Let me |I should |The user )/i.test(head)) return '开头是英文推理口吻';
        const ascii = (t.match(/[A-Za-z]/g) ?? []).length;
        if (t.length > 80 && ascii / t.length > 0.6) return '大段非中文，疑似推理草稿';
        return null;
      })();
      if (bad) {
        const badJson = uniqueDone(p, `${reply.message_id}-回信.bad.json`);
        fs.renameSync(file, badJson);
        if (mdFile) archive(p, mdFile);
        fs.writeFileSync(uniqueDone(p, `${reply.message_id}-回信.bad.md`), [
          `# ${reply.message_id} · 回信被退回（${bad}）`,
          '',
          `> 原信件：${req.subject ?? ''}　寄件 ${req.from ?? ''} ${req.created_at ?? ''}`,
          `> 退回时间：${nowStamp()}　原因：${bad}`,
          '> 这不是对方的答复：内容像推理过程或被截断。原文留在下面备查。',
          '',
          String(body).trim(),
          '',
        ].join('\n'), 'utf8');
        skipped.push({ file: f, reason: `回信不合格（${bad}）：已退回 ${reply.message_id}-回信.bad.md` });
        continue;
      }

      const mdOut = uniqueDone(p, `${reply.message_id}-回信.md`);
      fs.writeFileSync(mdOut, [
        `# ${reply.message_id} · 回信（${author}）`,
        '',
        `> 原信件：${req.subject ?? ''}　寄件 ${req.from ?? ''} ${req.created_at ?? ''}`,
        `> 归档时间：${nowStamp()}　回信文件：${f}`,
        '',
        body.trim(),
        '',
      ].join('\n'), 'utf8');

      archive(p, file);
      if (mdFile) archive(p, mdFile);
      applied.push({ kind: 'letter', message: reply.message_id, by: author, archived: path.basename(mdOut) });
    } catch (e) {
      skipped.push({ file: f, reason: e.message });
    }
  }

  // 收件留痕：她那边跑 sync 时，把「出/ 里还没被看过的信」记一笔 received_at。
  // 刻意不叫「已读」——这套东西最怕把「收到了」当成「办完了」。
  const seen = [];
  // markSeen 只该由「收件方」触发：发件方自己的 watch 不要把自己的信标成已收取。
  for (const f of (markSeen ? fs.readdirSync(p.out).filter((x) => x.endsWith('.json')) : [])) {
    const file = path.join(p.out, f);
    let msg;
    try { msg = readJson(file); } catch { continue; }
    if (msg.kind !== 'letter' || msg.received_at) continue;
    msg.received_at = nowStamp();
    msg.received_by = SYSTEM_RECEIPT;
    writeJson(file, msg);
    seen.push({ id: msg.id, subject: msg.subject, auto_reply: msg.auto_reply !== false });
  }

  return { applied, skipped, seen, pendingInbox: fs.readdirSync(p.in).filter((f) => f.endsWith('-回执.json') || f.endsWith('-回信.json')).length };
}

// 状态：哪条消息发出去了、回执/回信到了没、签了没
export function status(root, { registry } = {}) {
  const box = mailboxSnapshot(root);
  assert(!box.incomplete, 'E_MAILBOX', '信箱未能读全，请核对目录和文件。', {});
  const reg = loadRegistry(registryPath(root, registry));
  const rows = box.messages.sort((a,b) => a.file.name.localeCompare(b.file.name));
  return rows.map(({ msg:r, state, file }) => {
    assert(state !== 'invalid', 'E_MAILBOX', '出件待核对：' + file.name, {});
    mailboxPath(root, r.reply_file, 'reply_file');
    const entry = reg.entries.find((x) => x.id === r.signoff_id);
    return {
      message: r.id,
      kind: r.kind ?? 'signoff',
      subject: r.kind === 'letter' ? r.subject : null,
      signoff: r.signoff_id ?? null,
      doc: r.doc ?? null,
      version: r.kind === 'letter' ? null : `${r.version_from} → ${r.version_to}`,
      sent_at: r.created_at,
      replied: state === 'inbox' || state === 'archived',
      reply_rejected: state === 'returned',
      reply_state: state,
      received_at: r.received_at ?? null,
      auto_reply: r.kind === 'letter' ? (r.auto_reply !== false) : null,
      signoff_status: r.kind === 'letter' ? null : (entry?.status ?? 'missing'),
      witness: entry?.witness?.message_id ?? null,
    };
  });
}
