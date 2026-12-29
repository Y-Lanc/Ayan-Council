// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

// A narrow contradiction check for explicit date fields in extraction tasks.
// A ready receipt still needs subject-matter review. Ambiguous sources and
// requests for independent corroboration are intentionally left to reviewers.
const fields = '(修订|印刷|印制|发布|生效|截止|交付|签发|更新|开幕|到期)';
const label = '(?:日期|时间|日)';
const date = '(?:\\d{4}年)?\\d{1,2}月\\d{1,2}日';
const assigned = new RegExp(fields + label + '(?:为|是|:|在|定于)?(' + date + ')', 'g');
const completed = new RegExp('(?:于|在)(' + date + ')(?:完成|正式)?' + fields, 'g');
const uncertain = /无法(?:确认|核实|核对|确定|验证)|不能(?:确认|确定|核实)|待(?:核实|确认|确定)|未(?:定|知|明确|确定|提供|确认)|尚无|缺乏|存疑/;
const compact = s => s.normalize('NFKC').replace(/[\s“”"'「」]/g, '');
const clauses = s => compact(s).split(/[。；;，,！？!?]/u);
const relative = /年份|具体年份|是否相同|是否一致|关系|早于|晚于|相隔|间隔|对应关系|之前|之后/;

export function dateConflict(input, value) {
  if (/真伪|真实性|独立(?:核验|核实)|外部(?:核验|核实)|另行查证|第三方(?:核实|验证)/.test(input.question)) return '';
  const dates = new Map();
  const ambiguous = new Set();
  function add(field, text) {
    if (dates.has(field) && dates.get(field) !== text) ambiguous.add(field);
    else dates.set(field, text);
  }
  for (const source of [input.question, ...input.materials.map(m => m.text)]) {
    for (const clause of clauses(source)) {
      if (uncertain.test(clause) || /假设|如果|例如|是否|预计|拟定|不一定|可能|若|并非|示例|传闻/.test(clause)) {
        for (const [, field] of clause.matchAll(new RegExp(fields + label, 'g'))) ambiguous.add(field);
        continue;
      }
      for (const [, field, text] of clause.matchAll(assigned)) add(field, text);
      for (const [, text, field] of clause.matchAll(completed)) add(field, text);
    }
  }
  for (const [field, text] of dates) {
    if (ambiguous.has(field)) continue;
    const subject = new RegExp(field + label);
    const attributed = clause => subject.test(clause) && !relative.test(clause);
    const pending = value.unknowns.some(item => clauses(item).some(c =>
      attributed(c) && !/(?:已明确|已知|已确认|已确定|以.+为准)/.test(c)));
    const denied = clauses(value.conclusion).some(c => attributed(c) && uncertain.test(c) &&
      (!c.includes('但') || c.includes(text)));
    if (pending || denied) return '原文已给出' + field + '日期，回件却将其列为未决或否定原文。请复核后再收件';
  }
  return '';
}
