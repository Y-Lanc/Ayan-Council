#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。
// 发包前自检（npm prepack 自动跑）：包里不能出现本机私货。
// 查四类：真密钥、本机用户路径、本机配置实体文件、项目私有字符串。
// 有命中 → 退出 1，npm pack / npm publish 会中止。零依赖。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const walk = (p) => {
  const st = fs.statSync(p);
  if (st.isFile()) return [p];
  return fs.readdirSync(p).flatMap((n) => walk(path.join(p, n)));
};

const files = [];
for (const entry of pkg.files) {
  const p = path.join(ROOT, entry);
  if (fs.existsSync(p)) files.push(...walk(p));
}
// README/LICENSE/package.json 即使不在 files 里也会进包，一起查
for (const extra of ['package.json', 'README.md', 'LICENSE']) {
  const p = path.join(ROOT, extra);
  if (fs.existsSync(p) && !files.includes(p)) files.push(p);
}

// 密钥前缀不写字面量：否则自检脚本本身会被验收用的敏感串扫描命中，变成假阳性。
const KEY_LIKE = new RegExp(`\\b${'s'}${'k'}-[A-Za-z0-9_-]{16,}`, 'g');

const CHECKS = [
  { name: '真密钥（OpenAI 风格的密钥串）', re: KEY_LIKE },
  { name: '本机用户目录', re: /(?:[A-Za-z]:\\\\?Users\\\\?|\/Users\/|\/home\/)([A-Za-z0-9._-]+)/gi, allow: ['public', 'shared', 'default', 'runner', 'user'] },
  { name: '本机配置实体（*.local.json / 凭证文件）', re: /(?:^|[\\/])(?:providers|roster)\.local\.json$|keys?\.(?:env|local\.env)/g },
  { name: '本机私有配置路径', re: /(?:[a-z]:[\\\\/][^\n]{0,70}[\\\\/](?:\.codex|\.ssh|\.ollama|AppData)|github_pat_[a-zA-Z0-9_]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/gi },
];

const hits = [];
for (const f of files) {
  if (path.basename(f) === 'prepack.mjs') continue;   // 自检脚本自己写着这些模式
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  let text;
  try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
  for (const c of CHECKS) {
    c.re.lastIndex = 0;
    let m;
    while ((m = c.re.exec(text)) !== null) {
      const captured = m[1];
      if (c.allow && captured && c.allow.includes(captured.toLowerCase())) continue;
      const line = text.slice(0, m.index).split('\n').length;
      hits.push(`${rel}:${line}  ${c.name}  «${String(m[0]).slice(0, 40)}»`);
    }
  }
  if (rel.endsWith('.local.json') && !rel.endsWith('.example.json')) {
    hits.push(`${rel}  本机配置实体不该进包（用 *.example.json）`);
  }
}

console.log(`[prepack] 待查文件 ${files.length} 个`);
if (hits.length) {
  console.error(`[prepack] 拒绝打包：发现 ${hits.length} 处不该进包的内容`);
  for (const h of hits.slice(0, 40)) console.error(`  - ${h}`);
  if (hits.length > 40) console.error(`  …… 还有 ${hits.length - 40} 处`);
  console.error('[prepack] 处理：删掉或改成 example 模板；密钥永远只写环境变量名。');
  process.exit(1);
}
let topVer = null;
try {
  const chgText = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  // 只看文档里第一个 `## ` 标题：它必须是版本号本身（`## 未发布` 或四段号 1.27.5.1 都会被拒）
  const first = (chgText.match(/^##\s+(.+)$/m) ?? [])[1] ?? "";
  topVer = (first.match(/^\[?v?(\d+\.\d+\.\d+(?:-[\w.]+)?)\]?(?=\s|$|·)/) ?? [])[1] ?? null;
} catch { /* 没有 CHANGELOG 就当作版本对不上，下面统一拒绝 */ }
if (topVer !== pkg.version) {
  console.error(`[prepack] 拒绝打包：CHANGELOG 顶部版本 ${topVer ?? '(没找到，或第一条 ## 不是版本号)'} ≠ package.json ${pkg.version}`);
  process.exit(1);
}
console.log('[prepack] 版本一致：' + pkg.version);
console.log('[prepack] 通过：无密钥、无本机用户路径、无本机配置实体');
