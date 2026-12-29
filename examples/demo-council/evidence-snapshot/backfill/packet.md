---
id: council-demo-2026-11-25
mode: evaluate
privacy: 官方
question: 服务日志保留 30 天还是 90 天？
rounds: 2
threshold: "2/2"
created: 2026-11-25T10:00+08:00
seats:
  - seat: aa
    model_key: vendor-a/model-x
    provider_model: vendor-a/model-x
    route: direct
    standing: true
  - seat: bb
    model_key: vendor-b/model-y
    provider_model: vendor-b/model-y
    route: relay
    standing: true
---
# 服务日志保留 30 天还是 90 天？

## 背景
线上服务每天产生约 40 GB 访问日志与 3 GB 错误日志。磁盘单月可用余量 2 TB。

## 两个选项
- **30 天**：够定位近期故障；磁盘压力小；但跨月排查（比如"上个月那次超时"）没有原始数据。
- **90 天**：能覆盖季度复盘与合规问询；按当前量每月约 3.9 TB 累积，需要额外扩盘或压缩归档。

## 已知事实
- 压缩后访问日志约为原始体积的 1/6。
- 错误日志量小，两种方案都放得下。
- 目前没有外部合规要求规定保留期限。

## 要回答的问题
1. 选 30 天还是 90 天？给一条判断依据。
2. 你选的做法最大的失效模式是什么？什么证据会让你改口？
3. 有没有第三种做法值得提？一句理由即可。

## 约束
- 只能依据本包；不要声称查过包外资料。
