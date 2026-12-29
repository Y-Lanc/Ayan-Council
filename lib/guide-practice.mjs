// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

// Pure teaching model. Only its menu choices may be retained by a tab.
// No files, providers, account state, project actions or approver input.
export function rehearsal(events = []) {
  const steps = ['需求', '会商', '任务卡', '派发', '验证', '复核', '验收', '回执'];
  let screen = 'brief', revision = 1, attempts = 0, failures = 0, delivery = false;
  let previous = '';
  const log = [];
  const num = (prefix, n) => prefix + String(n).padStart(2, '0');
  const current = () => num('W', revision);
  const attempt = () => num('A', attempts);
  const choice = (title, action, to, label, effect = '') => ({ title, action, to, label, effect });
  const step = (i, name, who, hint, entries, actions, options = [], tone = '') =>
    ({ i, name, who, hint, entries, actions, options, tone });
  function page() {
    const card = current();
    const sent = attempt();
    const version = revision === 1 ? '12 月 18 日' : '12 月 20 日';
    const edition = card + ' · 第 ' + revision + ' 版';
    const revisionHint = revision === 1 ? '印刷日期还没确认，单独列为未决项。' : '新版记录已补齐，印刷日期单列为 12 月 23 日。';
    const decision = [['决定', 'D01　按修订记录标注日期，并列出依据'], ['任务', 'T01　整理修订说明与日期对照表']];
    const result = [['候选', card + ' · 候选包　2 个文件'], ['结论', '手册应标注最后修订日 ' + version + '。'],
      ['依据', '修订记录.md　第 2 至 3 行'], [revision === 1 ? '未决项' : '补充材料', revisionHint]];
    const failed = failures >= 1 ? 'locked' : 'failed';
    switch (screen) {
      case 'brief': return step(1, '先说清楚要交什么', '提需求的人',
        '读一遍材料，留意两个容易混淆的日期。接下来会用同一个例子走到交付。',
        [['问题', '团队流传着两版手册，读者怎么辨认新旧？'], ['期望交件', '一段修订说明，以及每处修改的依据。'],
         ['已有材料', '修订记录.md　最后一次修改为 12 月 18 日。'], ['待确认', '印厂还没有回复，实际印刷日期未知。']],
        [choice('开始示例会商', 'start', 'meeting', '议题已冻结，保留材料版本')]);
      case 'meeting': return step(2, '两位成员先各自作答', '会商成员',
        '第一轮先独立写意见。第二轮把意见整理成候选，按约定投票。看看哪种写法有材料支持。',
        [['意见甲', '用最后一次修订的日期，读者能对照记录。'], ['意见乙', '印刷日期另列，等待印厂确认。'],
         ['通过条件', '两票都同意，并且没有未解决的关键反对意见。']],
        [choice('用修订日，另列印刷日', 'choose', 'decision', '选取有材料支持的候选，计票后独立审核'),
         choice('直接写成印刷日', 'guess', 'gap', '把未知日期当成已知，未通过')]);
      case 'gap': return step(2, '这份结论缺少依据', '审核人',
        '材料只能证明修订日，无法证明印刷日。没有通过的结论不能拆成项目任务。',
        [['候选', '将修订日写成印刷日'], ['计票', '未达到 2 票'], ['接下来', '回到原议题，保留未知项。']],
        [choice('重新选择有依据的方案', 'rethink', 'meeting', '回到候选对照')], [], 'attention');
      case 'decision': return step(2, '保留通过的决定', '独立审核人',
        '计票通过后还要检查反例和引用。只有仍然有效的决定可以关联项目。',
        [['计票', '候选 K01　2 票通过，门槛 2 票'], ['独立审核', '印厂日期仍未知，终稿按要求保留这一项。'],
         ['留存', '原始议题、两轮意见、票据、审核记录和终稿。']],
        [choice('关联项目并拆成任务', 'link', 'card', '以决定 D01 创建任务 T01')]);
      case 'card': return step(3, '批卡前先核对范围', '复核甲 · 模拟核卡',
        '示例由制卡员起草，复核甲负责第一次确认。如果任务由复核甲起草，中间两位复核人交换顺序。',
        [...decision, ['任务卡', edition], ['执行方式', '示例整理席　·　离线演练　·　费用 0 元'],
         ['材料', '修订记录.md　只读副本　·　' + version + (revision > 1 ? '，已补印刷日' : '')], ['验收条件', '修订日与材料一致，列出引用，印刷日期不明时必须注明。']],
        [choice('模拟核卡，查看派发预览', 'approve', 'ready', '核卡通过，绑定材料和派发预览')]);
      case 'ready': return step(4, '确认派发预览', '复核甲 · 模拟派发',
        '这里不发送消息。可以模拟收到交件，也可以练习真实服务回执不明时如何对账。',
        [['当前卡', edition], ['执行席将看到', '任务问题、验收条件和修订记录副本。'], ['派发前', '材料和预览与核卡时相同。'],
         ['历史', attempts + ' 次尝试　·　当前卡失败 ' + failures + ' 次']],
        [choice('模拟收到交件', 'send', 'inbox', '模拟派发并收到文件', 'send')],
        [choice('回执不明', 'unknown', 'uncertain', '未取得确定回执，暂停重发', 'send'),
         choice('执行失败', 'fail', failed, '模拟执行失败，保留原记录', 'failed-send'),
         choice('材料更新', 'change', 'stale', '批卡后材料发生变化')]);
      case 'uncertain': return step(4, '先对账，不能直接重发', '原派发人',
        '服务方可能已经收到了请求。真实现场先确认发送进程已退出，保留尝试号和费用预留，凭服务记录核对。',
        [['尝试', sent + '　回执不明'], ['要核对', '请求记录、时间、用量和是否产生交件。'],
         ['本次示例', '下面两项代表服务方可能给出的两种凭据。没有凭据就停在这里。']],
        [choice('凭据确认未发出', 'unsent', failed, '核实未发出，保留此次失败记录', 'fail'),
         choice('凭据确认已计费', 'charged', failed, '记下用量，原回件缺失，保留失败记录', 'fail')], [], 'attention');
      case 'failed': return step(4, '本次没有可用交件', '复核人',
        '先看失败原因和已有费用，确认需要再试时才能重新批卡。上一次尝试仍保留。',
        [['最近尝试', sent], ['本卡失败', failures + ' 次'], ['下次派发', '需要重新核卡。再次失败将锁定。']],
        [choice('保留记录，重新核卡', 'retry', 'card', '保留旧尝试，返回待核卡')], [], 'attention');
      case 'locked': return step(4, '多次失败后任务已锁定', '复核人',
        '锁定时没有派发入口。核对历史、费用和失败原因后，才可由复核人明确解锁。',
        [['当前卡', card + '　锁定'], ['失败记录', failures + ' 次　·　解锁也不清空']],
        [choice('模拟核实并解锁', 'unlock', 'card', '解锁后回到待核卡，保留失败历史')], [], 'attention');
      case 'inbox': return step(5, '收件和验证分开进行', '验收经办人',
        '先登记交件，再核对它和验收时的文件是否相同。脚本每次都要单独审批，命令退出码不为零时退回原卡。',
        [['本次尝试', sent], ['交件', 'conclusion.md　·　result.json'], ['引用', '修订记录.md　第 2 至 3 行'],
         ['待核对', '日期是否正确，是否保留未知项。']],
        [choice('模拟收件并验证', 'verify', 'review', '验收通过，在原卡生成候选')],
        [choice('验收命令不通过', 'invalid', 'returned', '验收命令退出码 2，原卡退回，保留记录'),
         choice('发现文件被替换', 'replace', 'stale', '收件记录与文件不一致')]);
      case 'stale': return step(previous === 'ready' ? 4 : previous === 'final' ? 7 : 5, '内容变了，暂停沿用原确认', '制卡人',
        '保留旧卡与原件，先查明变化原因。在这个例子里，核实后收到补充的修订记录和印刷日期，需要重新核卡。',
        [['受影响的卡', card], ['状态', '交付已暂停，不覆盖原件。']],
        [choice('模拟核实后另建修订卡', 'revise', 'card', '原件保留，核实新材料后创建修订卡', 'revise')], [], 'attention');
      case 'review': return step(6, '换一位复核人看原件', '复核乙 · 模拟复核',
        '这里演示第二次确认。另一位复核人对照交件、依据和未决项。实际签字需由本人完成。',
        result, [choice('模拟复核通过', 'review', 'final', '完成成果复核，尚未交付'),
          choice('退回补充材料', 'reject', 'returned', '成果复核退回，未进入最终验收')]);
      case 'final': return step(7, '最后由 验收人 决定', '验收人 · 模拟最终验收',
        '确认交件确实满足需求。下面的选择只影响演练，不能写入任何真实的批准记录。',
        [...result, ['交付预览', 'DL01　·　版本 1.0.0　·　原候选不变']],
        [choice('模拟放行', 'accept', 'archive', '模拟最终放行，确定交付号 DL01'),
         choice('模拟退回', 'return', 'returned', '最终验收退回，原件保留')],
        [choice('发现候选已变', 'mismatch', 'stale', '候选与复核时不一致，中止交付')]);
      case 'returned': return step(previous === 'inbox' ? 5 : previous === 'review' ? 6 : 7, '退回后不覆盖原件', '制卡人',
        '原卡到此结束。收到补充材料后，另建一张修订卡。核卡、复核和最终验收都重新进行。',
        [['原任务卡', card], ['退回原因', previous === 'inbox' ? '日期检查命令退出码为 2，发现新旧记录不一致。原结果和日志已保留。' : '补齐印刷日期并核对最新修订记录。'], ['交付状态', '未放行，没有回执。']],
        [choice('收到补充材料，另建修订卡', 'revise', 'card', '另建修订卡，旧件保留', 'revise')], [], 'attention');
      case 'archive': return step(8, '按原编号移交', '交付经办人',
        '真实放行后程序会自动移交同一份 ZIP。还要确认项目登记和回执都完成。',
        [['交付编号', 'DL01　·　1.0.0'], ['原件', card + '　复核与最终验收使用同一份候选'], ['顺序', '移交原件、登记项目、核对回执。']],
        [choice('完成模拟登记', 'archive', 'receipt', '核实原件、项目登记和回执', 'complete')],
        [choice('登记过程中断', 'interrupt', 'recover', '原件已移交，项目记录尚未补齐')]);
      case 'recover': return step(8, '重开后只补缺失步骤', '交付经办人',
        '确认原进程已退出，再对照已批准的交件和目标。原件一致时沿用 DL01，不要另开编号。',
        [['已经完成', '原交件移交　·　项目事件已写入'], ['还缺什么', '项目登记文件和任务回执。'], ['保留', card + '　·　DL01　·　1.0.0']],
        [choice('核对并续完 DL01', 'resume', 'receipt', '沿用 DL01 补齐登记和回执', 'complete')], [], 'attention');
      case 'receipt': return step(8, '已走完一次模拟交付', '演练结束',
        '从需求、会商到交付，每次确认都绑定同一版本。真实项目的签收、出证、安装和发布需另行办理。',
        [['演练回执', 'DL01　·　版本 1.0.0'], ['核对记录', '会商决定 D01　·　任务 T01　·　' + card],
         ['尝试次数', attempts + ' 次　·　实际费用 0 元'], ['实际写入', '没有生成正式文件、批准或真实交付。']],
        [], [], 'complete');
      default: return null;
    }
  }

  if (!Array.isArray(events) || events.length > 128) return null;
  for (const token of events) {
    const from = page();
    const selected = [...from.actions, ...from.options].find(item => item.action === token);
    if (!selected) return null;
    const effect = selected.effect;
    if (effect === 'send' || effect === 'failed-send') attempts++;
    if (effect === 'fail' || effect === 'failed-send') failures++;
    if (effect === 'revise') { revision++; failures = 0; }
    if (effect === 'complete') delivery = true;
    log.push({ label: selected.label, step: from.i,
      context: from.i < 3 ? '示例会商' : [current(), attempts && ['send', 'failed-send', 'fail'].includes(effect) ? attempt() : ''].filter(Boolean).join(' · ') });
    previous = screen;
    screen = selected.to;
  }
  return { screen, steps, step: page(), revision, attempts, failures, log,
    receipt: delivery ? { id: 'DL01', card: current(), version: '1.0.0', simulated: true } : null };
}
