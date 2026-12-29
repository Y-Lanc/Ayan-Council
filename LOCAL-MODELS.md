# 在本机试用 Ollama

先完成 [离线练习](QUICKSTART.md)。只有你明确选择实际调用时，才需要运行模型。本包不带权重或凭据。

## 准备两个互不混用的目录

1. 将本目录作为程序目录，另建一个空目录放临时线路表、映射、议题和测试结果。演练、个人项目与正式记录分别保存。
2. 确认本机服务只监听 `127.0.0.1:11434`，能回答 `/v1/chat/completions`，模型已在本机。只使用有权使用的本地权重。模型名以本机实际清单为准。
3. 在临时目录创建 `providers.local.json`。下面用了两个占位名称，使用时将冒号前后的模型名分别改成实际值。模型名须同时改在键名和 `model` 中。不要把配置复制进分享包。

```json
{
  "_routePrefixes": { "direct": ["vendor-a/"], "relay": ["vendor-b/"] },
  "ollama/example:small": {
    "provider": "ollama",
    "model": "example:small",
    "baseUrl": "http://127.0.0.1:11434/v1",
    "apiType": "openai-chat-completions"
  },
  "ollama/example:large": {
    "provider": "ollama",
    "model": "example:large",
    "baseUrl": "http://127.0.0.1:11434/v1",
    "apiType": "openai-chat-completions"
  }
}
```

4. 给会商准备 `roster.local.json`。议题的 `model_key` 是稳定标识，不带版本冒号。右侧线路名可以带模型标签。把下面的值同步改成你的本机线路名。两种大小来自同一模型系列，不足以证明独立审核。

```json
{
  "ollama/aa": { "local": "ollama/example:small" },
  "ollama/bb": { "local": "ollama/example:large" }
}
```

在全新的 PowerShell 窗口中从临时目录设置 `$env:COUNCIL_LINES = (Resolve-Path -LiteralPath .\providers.local.json).Path`。另存 [本机演示议题](examples/first/packet.md)，保留 `model_key`，将每个 `provider_model` 改成对应本机线路名。使用单独的测试根目录，避免触发别的场次。

先在程序目录执行下列两行，记住程序位置。切换到只含测试文件的临时目录后，核实 `$env:COUNCIL_LINES`、两份本机表和 `packet.md`。确认题包与签收人有权限再冻结，保留命令输出中的场次路径。

```powershell
$cli = (Resolve-Path -LiteralPath .\council.mjs).Path
node $cli --help
```

```powershell
$env:COUNCIL_LINES = (Resolve-Path -LiteralPath .\providers.local.json).Path
$env:COUNCIL_DROP_ROOT = Join-Path (Get-Location).Path 'test-drop'
$signer = Read-Host '输入你有权使用的测试签收角色'
node $cli freeze .\packet.md --roster .\roster.local.json --by $signer
```

下面这一行会实际触发模型。只有确认当前目录中仅有本次新场次、没有旧场或未知材料，并已准备好本地模型，才可单独运行。

```powershell
node $cli trigger . --once --max-calls 2 --call-timeout 180
```

`--once` 只扫描一轮。首次检查原文后再决定是否继续。额度限制按触发记录计算，单席重试可能产生额外请求。若出现异常先停下，核对服务记录和结果，不要循环重发。

## 核对一次调用

- 本机免密仅用于明确声明、型号相符、目标精确匹配的 Ollama 回环线路。不要填 `keyEnv`。不要把代理或云端模型标成本机。单靠回环地址不能证明中间服务不会外发。
- 候选默认不读取宿主的供应商配置。确需另接配置时才设置 `COUNCIL_PROVIDER_CONFIG`。从不可信来源拿到的线路表不应直接使用。
- 模型直调的盲答直接返回正文，审核返回 JSON。短答可能按原规则在同席重试一次。查看场次下的 `raw/`、`.trigger/spend.json` 和错误记录，拒收不能算作有效意见。不要将说明回显当成意见。
- 任务卡的实际派发仍须来自已核对的项目，先预览、再由有权限的人核对。命令见 [使用说明](README.md)。本机提交包含固定 JSON 格式，预览会显示并计入请求摘要。服务不兼容或返回状态不明时先对账，不能自动改用其他线路。
- 收件检查验证字段、材料摘要和行号。本机回件还会检查结论中明显新增的四位年份、部分字段混写与未决项矛盾，以及长问题的末段回显。双席都交卷也不保证意见正确。它不能判断所有事实、推理和引文是否正确。核查原文、待确认项和具体日期后，再交给下一位复核人。遇到没有给出年份的资料，保留原来的月日精度。
- 没有正式授权时，只做离线练习。示例与测试均不能作为实际批准或上线依据。

## 收到答卷后

- 先读原题和观点，再看结论是否有证据。能解析 JSON、字数足够或提到关键词，都不足以证明意见成立。
- 本机审核直调会发送本轮审核所需的议题、候选、票表、结论和回复格式要求。看到错误时先核对记录表。若出现占位证据、审核人不符、结论与高或中严重度问题矛盾、材料已变等情况，停止并对照原文处理。不要复制旧结果作为新审核。
- 盲答与审核登记的是该步骤的触发记录，不能把没有记录的请求视为一定未发送。记录中的用量来自服务回报。使用真实账户前应另行核实付款、隐私、网络和账号权限。
