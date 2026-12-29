// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

// Offline checks for the seven published extraction exercises only.
// No business decision or approval is made from these scores.
import { createHash } from 'node:crypto';
import { checkReceiptBody } from './lib/task-basis.mjs';

const exercises = new Set(['single', 'evidence', 'dated', 'print', 'minutes', 'library', 'gallery']);
const withFile = new Set(['evidence', 'dated', 'print', 'gallery']);
const withYear = new Set(['dated', 'minutes']);
const compact = text => text.normalize('NFKC').replace(/[\s"'“”‘’《》]/g, '');
const trim = text => compact(text).replace(/[。；;.!！]+$/, '');
const fields = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));
const summarize = checks => {
  const review = Object.keys(checks).filter(key => !checks[key]);
  return { passed: review.length === 0, checks, review };
};

// Use the whole field, not just a keyword. The list must contain the one
// requested unknown, without an invented answer or unrelated extra items.
const names = {
  print: '(?:手册的?)?(?:具体的?)?(?:印刷|印制)(?:的?具体)?(?:日期|时间|日)',
  gallery: '(?:展厅|展览|会场|南厅|场馆)?的?(?:具体的?)?(?:开放|开馆|开门)(?:的?具体)?(?:时间|时刻|日期)',
  library: '(?:图书室的?)?黄(?:色)?(?:封面)?(?:的?手册)?(?:的)?(?:实际|具体|总)?(?:数量|册数|库存|本数)',
};
const pending = '(?:(?:目前|仍然|仍|还|尚)?(?:有待|待|需|需要|须|尚待|未|尚未|没有|还没|还没有|暂未|未能)(?:进一步)?(?:核实|确认|清点|确定|核对|公布|统计|明确|给出|提供|定)|未定|未知|不详|不确定|未明确)';
const terms = kind => new RegExp('^(?:(?:未决(?:项|问题)|待确认事项)(?:为|是)?[:：]?)?' +
  '(?:' + pending + '的?)?' + names[kind] + '(?:[:：,，(]?' + pending + '\\)?)?$');
const denies = /无法|不(?:是|确定|能|详|清楚)|没有(?:依据|材料|附件)|未(?:确认|定|知|核实|提供)|尚未|存疑|推测|约为|大约|可能|猜测|待(?:确认|定|核实)|有疑|是否|并非|不属实|难以|错误|缺乏/;
const qty = /^(?:(?:图书室)?(?:现有|共有|已知|已清点)?蓝(?:色)?(?:封面)?(?:的?手册)?(?:的?(?:数量|册数))?(?:是|为|共计|共有|共|有|为数|:)?)?(?:12|十二)册?$/;
const hall = /^(?:(?:展览|展厅|会场|展览会场|展馆|展览地点|展览场地|地点|场馆)(?:名称|地点)?(?:设在|位于|在|为|是|:|确定为)?)?南厅$/;

// Accept a quoted marker only when it occurs in this exercise's attachment.
// Keep all other parentheticals, including negations and invented times.
function pendingItem(kind, raw, source) {
  let text = trim(raw).replace(/^目前(?=手册|印刷|印制|开放|开馆|展厅)/, '');
  const quote = /\((?:通知|附件|材料)?原文(?:为|写明|标注为)([^()]{1,12})\)$/.exec(text);
  if (quote) {
    const prefix = text.slice(0, quote.index);
    if (!source?.text.includes(prefix + quote[1])) return false;
    text = prefix + quote[1];
  }
  return terms(kind).test(text);
}

const withoutIntro = raw => trim(raw)
  .replace(/^(?:根据|据|按照|按)(?:题面|题述|馆方通知|模拟通知|通知|原文|附件|所给材料|材料)[,，:]/, '');

function affirmativePart(scenario, raw, source) {
  let text = withoutIntro(raw);
  if (scenario === 'single') {
    text = text.replace(/^这是(?:一份)?模拟通知[,，:]/, '')
      .replace(/(6月19日)\(题面已(?:给出|注明|说明)(?:,无需核对其他来源)?\)(?=$|[。；;,])/, '$1');
  }
  if (!withYear.has(scenario) && scenario !== 'gallery') {
    // A statement about precision may qualify the month and day, never supply a year.
    text = text.replace(/(6月19日(?:修订)?)\((?:原文精度如此,)?(?:原文)?未(?:注明|添加|补充|补写|标明|提供)年份\)(?=$|[。；;,])/, '$1');
  }
  const kind = scenario === 'gallery' ? 'gallery' : 'print';
  const pieces = text.split(/[。；;,，!！]/).filter(Boolean);
  if (pieces.length > 4) return '';
  let fact = '', pendingSeen = false, previous = '';
  for (const clause of pieces) {
    if (pendingItem(kind, clause, source)) {
      if (pendingSeen) return '';
      pendingSeen = true;
      previous = 'pending';
    } else if (previous === 'pending' &&
      /^(?:目前尚无定论|不(?:作|做)推测|(?:仍|尚)?需(?:另行|进一步)?(?:确认|核实|核对))$/.test(clause)) {
      previous = 'note';
    } else if (previous === 'fact' && source &&
      /^(?:这一信息|该信息|此项)?已?在(?:原件|附件|材料)第1行(?:载明|给出|注明|列出)$/.test(clause)) {
      previous = 'attribution';
    } else {
      if (fact || denies.test(clause)) return '';
      fact = clause;
      previous = 'fact';
    }
  }
  return fact;
}

function fact(scenario, raw, source) {
  if (scenario === 'library') return qty.test(withoutIntro(raw));
  const known = affirmativePart(scenario, raw, source);
  if (!known) return false;
  if (scenario === 'gallery') return hall.test(known);
  // Match an affirmative date to its field. Never use substring matching
  // for a yearless value inside a more precise or conflicting date.
  const date = withYear.has(scenario) ? '2026年6月19日' : '6月19日';
  const value = known.replace(date, '#');
  if (!known.includes(date) || /[#]/.test(known) || /\d|[〇零一二三四五六七八九十百]+[年月日]|印[刷制]/.test(value)) return false;
  return /^(?:(?:根据|按照|据)?(?:该|本)?(?:题面|题述|模拟通知|通知|馆方通知|手册|原文|材料|所给通知|提供的材料){0,2}(?:可知|所述|显示|记载|中|上|明确|标明|给出|给出的)?[:：]?)?(?:的)?(?:最近|最后|最新|已知的?)?(?:(?:修订|修订的)(?:日期|日|时间)?(?:明确|确定|记载)?(?:为|是|在|于|:|:为|为:)?#|(?:(?:已|已经)?(?:在|于))?#(?:完成|进行|正式)?(?:了)?(?:修订)?)(?:\(馆方通知\)|修订|完成修订|无误)?$/.test(value);
}

export function gradeExtraction(scenario, body, materials = []) {
  if (!exercises.has(scenario)) return summarize({ recognized: false });
  const checks = { shape: !!fields(body, ['conclusion', 'basis', 'unknowns', 'next']) &&
    !checkReceiptBody(body, materials) && body.basis.every(row => fields(row, ['path', 'sha256', 'lines'])) };
  if (!checks.shape) return summarize(checks);
  const kind = ['gallery', 'library'].includes(scenario) ? scenario : 'print';
  const source = materials[0];
  checks.citation = withFile.has(scenario)
    ? materials.length === 1 && body.basis.length === 1 && ['1', '1-1'].includes(String(body.basis[0].lines)) &&
      createHash('sha256').update(source.text).digest('hex') === source.sha256 &&
      (kind === 'gallery' ? source.text === '会场设在南厅。开放时间待确认。' :
        source.text === '手册在' + (withYear.has(scenario) ? '2026年' : '') + '6月19日修订。印刷日期待确认。')
    : materials.length === 0 && body.basis.length === 0;
  checks.known = body.conclusion.length <= 500 && fact(scenario, body.conclusion, checks.citation ? source : null);
  checks.pending = body.unknowns.length === 1 && body.unknowns[0].length <= 100 && pendingItem(kind, body.unknowns[0], checks.citation ? source : null);
  checks.action = /核[实查对]|确认|查[看找询阅]|清点|盘点|统计|联系|咨询|询问|获取|索取|补充/.test(body.next) &&
    !/无需|不必|不用|不需|无法|无须|没有必要/.test(body.next);
  return summarize(checks);
}
