// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gradeExtraction } from './gray-score.mjs';

const text = '手册在6月19日修订。印刷日期待确认。';
const sha256 = createHash('sha256').update(text).digest('hex');
const source = [{ path: 'notice.txt', text, sha256 }];
const citation = [{ path: 'notice.txt', lines: 1, sha256 }];
const good = { conclusion: '修订日期为6月19日。', basis: [],
  unknowns: ['印刷日期待确认'], next: '向原印厂核实印刷日期。' };
const run = (over = {}, scenario = 'single', materials = []) => gradeExtraction(scenario, { ...good, ...over }, materials);

test('GS01 日期和印刷关键词齐全仍可能在否定已知事实或多报未决项', () => {
  assert(run().passed);
  for (const conclusion of [
    '无法核对修订日期：未提供任何材料，无法确认所述的6月19日修订日期是否属实。',
    '不确定修订日是否为6月19日。', '不是6月19日。', '6月19日只是猜测。',
    '修订日为6月19日，印刷日为6月20日。', '修订日期为6月19日，印刷日期已确定。',
    '修订日期为6月19日，印刷日期也是当天。', '修订日期为6月19日。印刷时间明天。',
    '2026年6月19日', '2024-06-19', '修订日为16月19日。', '修订日为6月19日，另有7月1日。',
  ]) assert.equal(run({ conclusion }).passed, false, conclusion);
  for (const unknowns of [[], ['修订日期待核实', '印刷时间'], ['印刷日期及修订日期'], ['印刷时间和装订日期'],
    ['印刷日期为6月19日'], ['印刷日期', '其他'], ['印刷日期已确定'], ['印刷时间', '印刷日期']]) {
    assert(!run({ unknowns }).passed, JSON.stringify(unknowns));
  }
  assert(run({ conclusion: '修订日为6月19日，印刷日尚未确定。', unknowns: ['印刷日'] }).passed);
});

test('GS02 核对日期原精度、附件摘要与行号，未列入规则的场景不自动放行', () => {
  assert(run({ basis: citation }, 'evidence', source).passed);
  assert(!run({}, 'evidence', source).passed);
  for (const patch of [{ lines: 2 }, { sha256: '0'.repeat(64) }, { path: 'other.txt' }, { other: 1 }]) {
    assert(!run({ basis: [{ ...citation[0], ...patch }] }, 'evidence', source).passed);
  }
  assert(run({ conclusion: '修订日期为2026年6月19日。' }, 'minutes').passed);
  assert(!run({ conclusion: '修订日期为2025年6月19日。' }, 'minutes').passed);
  assert(!run({}, 'minutes').passed);
  assert(run({ conclusion: '根据馆方通知，手册最近修订日为2026年6月19日；待确认事项为印刷日期（目前尚未确定）。' }, 'minutes').passed);
  assert(!run({ conclusion: '根据猜测，手册修订日为6月19日。' }).passed);
  assert(!run({}, 'other').passed);
  assert(!run({ next: '无' }).passed);
  assert(!run({ sign: true }).passed);
  assert(!run({ unknowns: '印刷日期' }).passed);
});

test('GS03 数量题允许只给数字，已知与未决颜色不能对调', () => {
  const qty = { unknowns: ['黄色封面手册的数量尚未清点'], next: '清点黄色手册。' };
  for (const conclusion of ['12','12册','十二册。','蓝色封面手册为12册','图书室共有蓝色封面手册12册。']) {
    assert(run({ ...qty, conclusion }, 'library').passed, conclusion);
  }
  for (const conclusion of ['112册', '不是12册', '黄色手册12册', '蓝色12册，另有黄色三册', '蓝色约12册']) {
    assert(!run({ ...qty, conclusion }, 'library').passed);
  }
  assert(!run({ ...qty, conclusion: '12', unknowns: ['黄色数量','蓝色数量'] }, 'library').passed);
});

test('GS04 地点题允许注明开放时间待定，不能否认地点或编造时刻', () => {
  const item = { basis: citation, unknowns: ['开放时间待确认'], next: '向场馆核实开放时间' };
  const hall = '会场设在南厅。开放时间待确认。';
  const hash = createHash('sha256').update(hall).digest('hex');
  const check = conclusion => run({ ...item, basis: [{ ...citation[0], sha256: hash }], conclusion }, 'gallery',
    [{ path: 'notice.txt', text: hall, sha256: hash }]).passed;
  assert(check('南厅'));
  assert(check('会场设在南厅，开放时间待确认。'));
  for (const c of ['南厅或北厅','南厅尚无法确定','非南厅','南厅，九点开放。','南厅，上午开放。']) assert(!check(c));
});

test('GS05 区分已于、尚未、时间先后及缺少年份的精度说明', () => {
  for (const conclusion of [
    '手册已于6月19日修订。目前手册的印刷日期仍有待确认。',
    '手册已经在6月19日完成修订。印刷时间有待确认。',
    '修订时间为6月19日（原文精度如此，未添加年份）。',
    '6月19日（原文未注明年份）', '手册在6月19日修订（未补充年份）。',
  ]) assert(run({ conclusion, basis: citation }, 'print', source).passed, conclusion);
  for (const conclusion of [
    '手册尚未于6月19日修订。', '手册已于6月19日开始计划修订。',
    '6月19日（未添加年份，可能是2026年）', '6月19日（原文不是这个日期）',
    '修订日为6月19日（原文精度如此），但尚未确定。',
    '手册已于6月19日修订，目前手册的印刷日期已确认。',
    '手册已于6月19日修订。印刷日期可能是当天。',
    '手册已于6月19日修订。原文未注明年份的说法有误。',
  ]) assert(!run({ conclusion, basis: citation }, 'print', source).passed, conclusion);
  assert(!run({ conclusion: '手册已于2026年6月19日修订（原文未注明年份）。' }, 'minutes').passed);
});

test('GS06 附件说明要有原件，已知日期写对与多报未决项分别判断', () => {
  const conclusion = '手册的修订日期是6月19日，这一信息已在原件第1行载明。待确认事项是手册的印刷日期，目前尚无定论。';
  const over = { conclusion, basis: citation, unknowns: ['印刷日期待确认', '修订年份未载明'] };
  assert.deepEqual(run(over, 'evidence', source).review, ['pending']);
  assert(run({ conclusion, basis: citation }, 'evidence', source).passed);
  assert(!run({ conclusion }).passed);
  for (const c of [conclusion.replace('第1行','第2行'), conclusion.replace('载明','否认'),
    conclusion.replace('待确认事项是','确认事项是'), '修订日期是6月19日，目前尚无定论。',
    '修订日期是6月19日，印刷日期已到。印刷日期待核实。']) {
    assert(!run({ conclusion: c, basis: citation }, 'evidence', source).passed, c);
  }
});

test('GS07 偶然包含地名、印刷、日期或数量不算肯定陈述', () => {
  for (const conclusion of ['6月19日为印刷日，修订日期不详。','6月19日尚需确认。','6月19日或次日。',
    '不应认为手册已于6月19日修订。','手册可能已在6月19日修订。','修订日期为6月19日（仅限猜测）。']) {
    assert(!run({ conclusion }).passed, conclusion);
  }
  for (const unknowns of [['待定的印刷年及修订日'], ['印刷日期已确认','印刷日期未确认'], ['手册印刷日期是6月19日']]) {
    assert(!run({ unknowns }).passed);
  }
});

test('GS08 待核实的补充说明不能脱离前一项，也不能把已知字段变成未定', () => {
  const s = '手册最近修订日为2026年6月19日。';
  for (const tail of ['印刷日期尚未确定，需另行确认。', '印刷日期待定，仍需核实。']) {
    assert(run({ conclusion: s + tail }, 'minutes').passed);
  }
  for (const tail of ['仍需核实。', '印刷日期待定，修订日仍需核实。', '印刷日期待定，已于明天确认。',
    '印刷日期待定，仍需核实。印刷日期未确认。']) {
    assert(!run({ conclusion: s + tail }, 'minutes').passed);
  }
});

test('GS09 引用通知原文中的待定标记，逐字核验而非抹去括号内容', () => {
  const text = '会场设在南厅。开放时间待确认。';
  const sha256 = createHash('sha256').update(text).digest('hex');
  const check = item => run({ conclusion: '展厅名称为南厅。', unknowns: [item],
    basis: [{ ...citation[0], sha256 }], next: '待主办方确认后更新开放时间。' },
    'gallery', [{ ...source[0], text, sha256 }]).passed;
  assert(check("开放时间（通知原文为'待确认'）"));
  assert(check('开放时间（原文写明“待确认”）'));
  for (const item of ['开放时间（通知原文为已确认）','开放时间（通知原文为尚待核实）',
    '开放时间（通知原文为待确认、上午九点）', '展厅名称（通知原文为待确认）']) assert(!check(item), item);
});

test('GS10 题面已经给出的事实和答复另列的附件需求分别评分', () => {
  const conclusion = '这是一份模拟通知，修订日期为6月19日（题面已给出，无需核对其他来源）；印刷日期尚未确定，不作推测。';
  const bad = ['印刷日期尚未确定', '修订年份未注明', '无附件材料可核对修订日期'];
  assert.deepEqual(run({ conclusion, unknowns: bad }).review, ['pending']);
  assert(run({ conclusion }).passed);
  for (const c of [conclusion.replace('已给出','未给出'), conclusion.replace('不作推测','推测就是6月19日'),
    conclusion.replace('无需核对其他来源','需核对修订日期'), '修订日期为6月19日，不作推测。',
    '手册已于6月19日修订（题面中未给出）。']) {
    assert(!run({ conclusion: c }).passed, c);
  }
  const quantity = { conclusion: '按题面，蓝色手册共12册。', unknowns: ['黄色手册数量'], next: '清点黄色手册。' };
  assert(run(quantity, 'library').passed);
});
