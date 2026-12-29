---
id: council-lesson-2026-11-25
mode: evaluate
privacy: 官方
question: 投票轮要不要交给触发器全自动跑完？
rounds: 3
threshold: "2/3"
created: 2026-11-24T20:00+08:00
seats:
  - seat: aa
    model_key: direct/aa
    provider_model: direct/aa
    route: direct
    standing: true
  - seat: bb
    model_key: direct/bb
    provider_model: direct/bb
    route: direct
    standing: true
  - seat: cc
    model_key: relay/cc
    provider_model: relay/cc
    route: relay
    standing: true
---
# 投票轮要不要全自动

## 两种做法
- **A 全自动**：主席写完候选表，触发器接着调席位投票、收票、计票。
- **B 保持现状**：投票轮由人显式发起。

## 已知事实
- 触发器已能调模型、能收票、能算门禁。
- 投票轮需要的候选快照，`seat` 命令会记，触发器没有这一步。
- 门禁只算不执行，终稿永远留人。

## 要回答的问题
1. 选 A 还是 B？给一条判断依据。
2. 你选的做法最大的失效模式是什么？
3. 有没有第三种做法值得提？
