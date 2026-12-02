**语言：** [English](README.md) · **简体中文** · [繁體中文](README.zh-TW.md)

# dsh-hku-llm

<div align="center">
  <img src="docs/assets/banner.svg" width="100%" alt="dsh-hku-llm — 为 DeepSeek Harness 提供 HKU GenAI 模型路由">
</div>

<div align="center">
  <img src="https://img.shields.io/badge/version-1.6.0-0f7a6a?style=flat-square" alt="版本 1.6.0">
  <img src="https://img.shields.io/badge/models-25%20in%203%20routes-0d2b4b?style=flat-square" alt="3 条路由中共 25 个模型">
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-%E2%89%A5%200.2.0-0f7a6a?style=flat-square" alt="DeepSeek Harness 0.2.0 或更高版本">
  <img src="https://img.shields.io/badge/license-MIT-555555?style=flat-square" alt="MIT 许可证">
</div>

<p align="center">
  <strong>在 DeepSeek Harness 中使用 HKU GenAI 开发者门户的模型，并发送 HKU 真正接受的请求头。</strong><br>
  <sub>OpenAI Responses、Chat Completions 与 Gemini · 轮换密钥池 · 可编辑的模型目录 · 一个设置页面</sub>
</p>

<p align="center">
  <a href="https://developer.hku.hk/">https://developer.hku.hk/</a>
</p>

<p align="center">
  <a href="#安装"><strong>安装</strong></a> ·
  <a href="#验证安装">验证</a> ·
  <a href="#配置">配置</a>
</p>

---

> **这不是香港大学（HKU）的官方插件。** `dsh-hku-llm` 是一个独立的非官方项目。它与
> 香港大学（包括其学院、学系、研究所、研究中心、教职员和学生）以及香港任何其他大学
> 或机构均无隶属关系，也未获其认可、赞助或支持。出现 “HKU” 与 “HKU GenAI” 这两个
> 名称，仅用于标识本软件所连接的第三方网关 —— 包括本文档与包名 `dsh-hku-llm`；所有
> 相关商标均归其各自所有者所有。

## 为什么需要这个插件

HKU 网关使用 **`api-key` 请求头**进行认证，而不是 `Authorization: Bearer`。DSH 中每个
通用提供方路由发送的都是 bearer 认证，这就是为什么在“设置 → 模型”下手工声明的
`hku-openai` 路由只会得到：

```
401 Access denied due to missing subscription key.
```

本插件针对网关实际提供的协议注册了自己的适配器，因此请求头是正确的，模型的行为
也与任何其他 DSH 模型一样：流式传输、工具调用、推理、用量统计。

| 路由 | 协议 | 端点 | 模型 |
|---|---|---|---|
| `hku-chat` | Chat Completions | `https://api.hku.hk/deepseek/models` → `/chat/completions` | DeepSeek V3.2、V4 Flash、V4.1 Flash (1017)、V4 Pro、Kimi K3.1 Pro |
| `hku-responses` | Responses | `https://api.hku.hk/openai/v1` → `/responses` | GPT-4.1 系列、o4-mini、GPT-5 系列、GPT-6 系列 |
| `hku-gemini` | Gemini Chat Completions | `https://api.hku.hk/vertexai-gemini` → `/chat/completions` | Gemini 2.5 Flash、3 Flash (preview)、3.1 Pro (preview)、3.5 Flash、4 Carbon、4 Hydrogen |

OpenAI 模型清单就是 HKU 开发者手册中公布的模型目录。你的订阅不包含的模型，网关会返回
`500` 而不是 `404`，所以请在设置页面把用不到的模型保持关闭。

OpenAI 前缀**只提供 Responses** —— 在本网关上 `/openai/v1/chat/completions` 返回 404，
因此把“自定义模型 API”指向该路径无法工作。

Gemini 服务则是其中能力最窄的一个：它的 Chat Completions 操作只接受一个模型 id 和一份
`content` 为字符串的消息列表，只返回一份 JSON 文档，并且不提供函数调用 —— 除它自带的
`url_context` 之外，网关会拒绝任何工具。详见[已知限制](#已知限制)。

## 你能得到什么

| | |
|---|---|
| **三种协议，一个选择器** | 每个 HKU 前缀都会变成普通的 DSH 提供方：同一个输入框、同一个选择器、同一个设置页。工具调用与流式输出仍取决于具体线路。 |
| **可故障转移的密钥池** | 请求会在所有已配置的密钥之间轮换；被网关拒绝的密钥会在第一个数据块到来之前就被跳过，因此故障转移绝不会重复输出答案。 |
| **按模型开关** | 目录中的任何模型都可以从选择器中隐藏并拒绝请求，无需编辑文件。目录本身永远不会被破坏。 |
| **属于你的模型目录** | 重命名模型、修改网关 id、调整上下文窗口或输出上限、声明推理等级、添加内置目录中缺少的模型，或删除从不使用的模型 —— 全部在设置页面上完成。 |
| **一个设置页面** | 启用路由、重命名路由、编辑端点、管理模型目录、切换模型、添加或移除密钥槽位 —— 全部在“设置 → HKU 生成式 AI”中。 |
| **一个健康检查工具** | `hku_llm_status` 报告路由、凭据和模型，并可以发起一次小型的实时调用。 |
| **会告诉你该做什么的错误** | `401`、`404`、`429`、`5xx`、2 MiB 边缘限制以及空账户，每一种都会映射到具名错误码，并附带可操作的提示。 |

## 设置页面

<img src="docs/assets/settings-page.svg" width="760" alt="HKU 生成式 AI 设置页面：启用开关、密钥槽位，以及一张带名称、端点和可编辑模型行的路由卡片">

<p align="center"><sub>设置 → HKU 生成式 AI 的示意图。真实页面会跟随你的 DSH 主题，并显示你自己的密钥槽位。</sub></p>

这个页面是完成以下事项的唯一入口：

- 开启或关闭每条路由；
- 重命名路由并编辑其端点；
- **管理模型目录** —— 打开某个模型的参数，修改它的网关 id、标签、上下文窗口、
  输出上限、输入类型或推理等级；**添加模型** 会追加内置目录中缺少的条目，
  **移除** 会删除从不使用的模型；
- **逐个切换模型** —— 未勾选的模型会离开选择器并拒绝请求，直到重新勾选为止，
  而条目本身仍保留在目录中；
- **维护开发者门户密钥池** —— `添加密钥` 追加一个槽位，`移除` 删除一个槽位，
  请求会在所有已配置的密钥之间轮换；
- 保存或清除密钥值（只写，经由凭据存储）。

## 安装

### 准备工作

- **DeepSeek Harness 0.2.0 或更高版本**，桌面应用，或你自行启动的 Web 构建。
- **插件包本身**，可从 npm 获取（已发布的包名为 `dsh-hku-llm`），或从
  [github.com/r48n34/dsh-hku-llm](https://github.com/r48n34/dsh-hku-llm) 获取。只有 GitHub
  方式需要 **PATH 中有 Git**（安装前 DSH 会用 `git ls-remote` 检查仓库，pnpm 也会用 Git
  拉取仓库）以及 **仓库必须公开**（该检查会禁用凭据助手和交互提示）。
- **一个 HKU GenAI 开发者门户密钥。** 在 [genai.hku.hk](https://genai.hku.hk) 创建。
  该密钥的调用会计入你的 AI 额度。
- **仅支持文本模型。** 所有内置模型都是纯文本模型；图片会被替换为占位符，而不是让
  该轮对话失败。

### 1. 安装插件包

DSH 可以从包标识安装插件包 —— npm 包名或 Git 地址：无需手动克隆，也无需单独运行
`pnpm install`。DSH 会把该包解析进你的 profile，安装插件唯一的运行时依赖，并选中该
插件包。

**从 npm 安装（推荐）。** 已发布的包名为 `dsh-hku-llm`。

1. 在 DSH 侧边栏中选择 **插件**。
2. 选择 **添加插件** —— 或打开其箭头菜单，选择 **安装第三方插件**。
3. 将包名粘贴到包/地址输入框：`dsh-hku-llm`。
4. 确认信任提示，然后选择 **安装**。DSH 会从注册表解析该包，并显示找到的包名和版本。
5. 完成后选择 **立即启用**。如果你改为关闭该对话框，插件包仍会保持已安装但处于关闭
   状态；此时请在 **已安装插件** 下打开它的 **HKU 生成式 AI 模型** 卡片。
6. 完全退出并重新打开 DSH。安装会在启动时生效：Host 部分（适配器、凭据查询、状态
   工具）被加载，**设置 → HKU 生成式 AI** 出现在导航中。之所以必须重启，是因为 Web
   客户端在启动时构建其模块图。

**从 GitHub 安装。** 改为把 `https://github.com/r48n34/dsh-hku-llm` 粘贴到包/地址输入
框，其余步骤相同。该方式需要 PATH 中有 Git 且仓库公开，并跟随仓库的默认分支。

> **以后更新。** 移除插件包后重新安装即可获取新版本 —— npm 方式会解析最新发布版本，
> GitHub 方式则跟随默认分支。DSH 没有为第三方插件包提供单独的更新操作。

### 2. 添加密钥

打开 **设置 → HKU 生成式 AI**（它位于 Agent 预设与插件市场之间）。粘贴开发者门户密钥，
然后选择 **保存密钥**。

该值会写入 DSH 凭据存储，绝不会写入 profile 文件。更想用环境变量？
`HKU_OPENAI_API_KEY` 同样有效 —— 参见 [凭据](#凭据)。

### 3. 选择模型

仍在同一页面上：取消勾选你的订阅不包含的模型，在某个模型上按 **编辑** 以调整它的 id、
标签或容量，对目录中缺少的模型使用 **添加模型**，最后按 **保存更改**。任何未勾选的
条目都会从选择器中消失，并在任何网络 I/O 之前以 `UNKNOWN_MODEL` 被拒绝。被移除的
模型会从目录中消失；如果改变主意，可用 **添加模型** 加回来。

### 4. 选一个模型开始使用

在输入框中选择一个 HKU 模型。`hku-chat` 是稳定的路由，建议从这里开始；当上游健康时，
`hku-responses` 可提供 GPT 与 o 系列模型；`hku-gemini` 则带来 Gemini 系列部署，它们拥有
1M token 的上下文，但只返回文本答案。

## 验证安装

让 agent 运行插件自带的健康检查。

```json
{ "action": "status" }
```

配置正常的 profile 会返回路由、它们的端点、哪些模型已启用或已禁用，以及每个凭据引用的
状态：

```json
{
  "plugin": "dsh-hku-llm",
  "adapterRegistered": true,
  "routeCount": 3,
  "settingsRows": ["hku-responses", "hku-chat", "hku-gemini"],
  "routes": [
    {
      "provider": "hku-chat",
      "displayName": "HKU Chat (Chat Completions)",
      "api": "openai-completions",
      "baseURL": "https://api.hku.hk/deepseek/models",
      "apiKeyEnv": "HKU_OPENAI_API_KEY",
      "apiKeyEnvs": [],
      "models": {
        "enabled": ["DeepSeek-V4-Flash", "DeepSeek-V4.1-Flash-1017", "DeepSeek-V4-Pro", "DeepSeek-V3.2", "kimi-k3.1-pro"],
        "disabled": []
      },
      "credentials": [{ "ref": "HKU_OPENAI_API_KEY", "state": "configured", "detail": "stored" }]
    }
  ]
}
```

要确认密钥确实可用，发起一次小型的实时调用：

```json
{ "action": "test", "provider": "hku-chat", "model": "DeepSeek-V4-Flash" }
```

```json
{
  "ok": true,
  "provider": "hku-chat",
  "model": "DeepSeek-V4-Flash",
  "latencyMs": 812,
  "text": "ok",
  "usage": { "inputTokens": 9, "outputTokens": 1, "totalTokens": 10 }
}
```

失败时返回的是映射后的错误码和信息，而不是 `ok`，所以这也是区分坏密钥和坏端点最快的
办法。

## 模型目录

上下文窗口转录自 GenAI 应用的 **Model Information** 面板（*Model Information → Text
Models*），因此按模型系列区分，而不是沿用整个网关的统一默认值：

| 面板上下文 | 声明的 `contextWindow` | 模型 |
|---|---|---|
| 128k | 128000 | DeepSeek V3.2、`o4-mini` |
| 400k | 400000 | GPT-5 nano、GPT-5 mini、GPT-5.1、GPT-5.3 codex |
| 1M | 1048576 | GPT-4.1 系列、GPT-5.4、GPT-5.5、GPT-6 系列、DeepSeek V4 系列、Kimi K3.1 Pro、全部 Gemini 部署 |

面板不公布输出上限，因此 `maxTokens` 沿用按协议设定的值：`hku-chat` 与 `hku-responses`
为 16k，`hku-gemini` 为 64k。声明真实的上下文窗口，长会话才不会过早触发压缩；如果实际
网关的上限更低，请在设置页面上单独调整该模型。

### `hku-chat` — Chat Completions

| 模型 id | 标签 | 上下文 | 推理等级 |
|---|---|---|---|
| `DeepSeek-V4-Flash` | DeepSeek V4 Flash | 1M | `high`、`max` |
| `DeepSeek-V4.1-Flash-1017` | DeepSeek V4.1 Flash (1017) | 1M | `high`、`max` |
| `DeepSeek-V4-Pro` | DeepSeek V4 Pro | 1M | `high`、`max` |
| `DeepSeek-V3.2` | DeepSeek V3.2 | 128k | `high`、`max` |
| `kimi-k3.1-pro` | Kimi K3.1 Pro | 1M | — |

### `hku-responses` — Responses

| 模型 id | 标签 | 上下文 | 推理等级 |
|---|---|---|---|
| `gpt-4.1-nano` | GPT-4.1 nano | 1M | — |
| `gpt-4.1-mini` | GPT-4.1 mini | 1M | — |
| `gpt-4.1` | GPT-4.1 | 1M | — |
| `o4-mini` | o4-mini | 128k | `low` · `medium` · `high` |
| `gpt-5-nano` | GPT-5 nano | 400k | `low` · `medium` · `high` |
| `gpt-5-mini` | GPT-5 mini | 400k | `low` · `medium` · `high` |
| `gpt-5.1` | GPT-5.1 | 400k | `low` · `medium` · `high` |
| `gpt-5.3-codex` | GPT-5.3 codex | 400k | `low` · `medium` · `high` |
| `gpt-5.4` | GPT-5.4 | 1M | `low` · `medium` · `high` |
| `gpt-5.5` | GPT-5.5 | 1M | `low` · `medium` · `high` |
| `gpt-6-luna` | GPT-6 luna | 1M | `low` · `medium` · `high` |
| `gpt-6.1-terra` | GPT-6.1 terra | 1M | `low` · `medium` · `high` |
| `gpt-6.2-sol` | GPT-6.2 sol | 1M | `low` · `medium` · `high` |
| `gpt-6.2-astra` | GPT-6.2 astra | 1M | `low` · `medium` · `high` |

### `hku-gemini` — Gemini Chat Completions

| 模型 id | 标签 | 上下文 | 推理等级 |
|---|---|---|---|
| `gemini-2.5-flash` | Gemini 2.5 Flash | 1M | — |
| `gemini-3-flash-preview` | Gemini 3 Flash (preview) | 1M | — |
| `gemini-3.1-pro-preview` | Gemini 3.1 Pro (preview) | 1M | — |
| `gemini-3.5-flash` | Gemini 3.5 Flash | 1M | — |
| `gemini-4-carbon` | Gemini 4 Carbon | 1M | — |
| `gemini-4-hydrogen` | Gemini 4 Hydrogen | 1M | — |

OpenAI 的推理模型默认使用 `medium`。DeepSeek 条目声明了 `high` 与 `max`，但本身不带默认
值，因此在你选定等级之前，生效的是网关自己的默认设置；完全没有推理等级的模型从不发送
推理字段。Gemini 在这个操作上不提供任何推理开关，因此也不声明任何等级 —— 如果该部署返回
了思考过程，它仍会以推理内容的形式到达。

Gemini 服务在它单独的 **Generate Content** 操作下还列出了四个图像部署
（`gemini-2.5-flash-image`、`gemini-3-pro-image`、`gemini-3.1-flash-image`、
`gemini-nano-banana-2.1`）。本插件尚未支持该操作，因此它们没有随目录提供。

## 工作原理

<img src="docs/assets/architecture.svg" width="980" alt="架构图：Host 提供的接缝、插件的两部分，以及 HKU 网关">

- **接缝归 Host 所有。** Agent 循环、LLM 注册表、凭据存储和设置 Remote 都是
  DeepSeek Harness 的服务；插件只向它们注册，不保留其中任何状态。
- **一个适配器，三种协议。** `lib/wire/` 为每种协议构建请求体并解析数据流；适配器和
  数据块组装器从不按协议分支。
- **凭据按请求解析。** 每一轮都会通过凭据接缝读取 `apiKeyEnv`，因此新增或轮换密钥
  无需重启。
- **故障转移发生在输出之前。** 密钥按轮换顺序尝试；被拒绝的密钥会被跳过并记住，
  因此一个失效的密钥只带来一次失败尝试，而不是每轮一次。

## 配置

该配置行接受与 `llm-pi-ai` 相同的 profile 结构，因此现有的模型编辑器可以直接编辑它：

```yaml
- id: hku-llm
  name: dsh-hku-llm
  config:
    enabled: true
    providers:
      hku-chat:
        displayName: HKU Chat (Chat Completions)
        api: openai-completions          # 或 openai-responses、gemini-completions
        baseURL: https://api.hku.hk/deepseek/models
        apiKeyEnv: HKU_OPENAI_API_KEY
        headers: {}                      # 额外的部署请求头；api-key 始终优先
        models:
          - id: DeepSeek-V4-Flash
            name: DeepSeek V4 Flash
            contextWindow: 1048576
            maxTokens: 16000
            input: [text]                # 本版本仅支持文本
            reasoningEfforts: { high: high, max: max }
            defaultReasoningEffort: high
      hku-gemini:
        displayName: HKU Gemini (Chat Completions)
        api: gemini-completions
        baseURL: https://api.hku.hk/vertexai-gemini
        urlContext: false                # true 会加上该服务唯一的工具
        models:
          - id: gemini-2.5-flash
            contextWindow: 1048576
            maxTokens: 65536
```

`reasoningEfforts` 把可选的等级映射为网关实际接收的字符串；`off`（或缺失的等级）不发送
任何内容。`enabled: false` 会撤下每条路由，但插件仍保持挂载。

`urlContext` 是 Gemini 路由新增的唯一开关。把它设为 `true` 会发送
`tools: [{ url_context: {} }]`，让 Gemini 可以抓取提示中提到的 URL。除非你确实想这样，
否则请保持关闭：网关会拒绝任何其他 `tools` 值，包括空数组，而这条路由从不发送 harness
的工具集。

添加厂商路由只是一次配置编辑：把 `baseURL` 指向任意 OpenAI 兼容前缀，并列出它的模型。
适配器会根据 `api` 追加 `/responses` 或 `/chat/completions`。

## 模型与开关

目录中的每个条目都带有 `enabled`。被禁用的模型不会出现在 `llm.listModels` 中，因此
输入框的模型选择器不再提供它，指定它的请求会在任何网络 I/O 之前以 `UNKNOWN_MODEL`
失败。目录本身不受影响，因此重新启用某个模型就能原样恢复。

```yaml
models:
  - id: gpt-6.2-sol
    enabled: false        # 从选择器中隐藏，被请求时拒绝
```

除了开关之外，设置页面还能编辑目录本身：**编辑** 会打开模型的 `id`、标签（`name`）、
`contextWindow`、`maxTokens`、`input` 类型、`reasoningEfforts` 和
`defaultReasoningEffort`；**添加模型** 追加条目；**移除** 删除条目。保存时只会以局部
`settings.update` 补丁的方式，重写目录发生变化的那条路由，页面上未显示的字段会保留。页面会在写入
之前拒绝无效草稿：模型 id 在同一条路由内必须唯一，容量必须是正整数，默认推理等级必须
是已声明的等级之一。

两个容量字段随时可改，目录随附的数值只是默认值：

- **上下文窗口** 的初始值是 Model Information 面板对该模型公布的数字，**输出上限** 则按
  协议取默认值（16k，Gemini 为 64k）。
- 改动其中任一字段后，该行会显示 *公布的默认值：…* 以及 **恢复默认** 动作，点击即写回
  随附的数值。未改动的行在保存时完全不会写入。
- **添加模型** 新增的行会随你输入的模型 id 自动套用公布的容量；一旦你手工改过容量，该行
  就保留你的数字。目录未收录的 id 从 128000 上下文 / 16000 输出起步。
- 留空即默认，而且默认值按模型而定：清空一个 1M 模型的上下文窗口，会回落到它公布的
  1048576，而不是固定的 128k。

页面上的两个控件是一步到位的，误点不会留下写了一半的线路：

- **模型复选框点一下即保存。** 显示或隐藏模型会立刻写入该线路的目录，勾选不需要再点
  **保存修改**。写入的是整份目录，因此当该线路上还有无效行时，这次点击会被提示拒绝。
- **接口地址默认锁定。** 每条线路始终显示自己的接口地址 —— 以只读文本加一个锁图标呈现。
  点击锁图标后字段才可编辑，再由 **保存修改** 写入新地址；不保存直接重新上锁会还原成已
  存储的地址。不是完整 `http(s)` 网址的值会在写入前被拒绝。

如果配置里存了一条缺少接口地址的线路对象 —— 早期版本可能写出这种对象，因为设置补丁是
替换线路对象而不是深合并 —— 插件仍会为它认识的线路 id 回落到随附的接口地址，下一次保存
时再把缺失字段写回配置。

```yaml
models:
  - id: my-gateway-model       # 网关期望的 id
    name: My gateway model     # 选择器中显示的名称
    contextWindow: 200000
    maxTokens: 32000
    input: [text]
    reasoningEfforts: { low: low, high: max }   # 等级：传输值
    defaultReasoningEffort: low
```

被移除的模型会从那条路由中消失；需要时重新添加即可。若要恢复内置目录，请从插件配置中
删除 `providers` 键，然后重新打开设置：内置表是整个字段的 schema 默认值，因此只删掉某条
路由的 `models` 列表会让该路由变成没有模型，而不是恢复它们。

## 密钥池

`apiKeyEnv` 是主引用；`apiKeyEnvs` 用于添加更多引用。请求会在池中轮换，被网关拒绝的
密钥（`401`、`403`、`429`）会被跳过，改用下一个 —— 这一切发生在任何输出产生之前，
因此故障转移绝不会重复已流式输出的答案。被拒绝的密钥会被记住五分钟（触发限流时为
三十秒）并在最后才尝试，因此一个失效的密钥只带来一次失败尝试，而不是每次请求一次。

```yaml
hku-chat:
  apiKeyEnv: HKU_OPENAI_API_KEY
  apiKeyEnvs:
    - HKU_OPENAI_API_KEY_2
    - HKU_OPENAI_API_KEY_3
```

每个引用都是独立的凭据存储条目，因此每个密钥都可以单独轮换和吊销。设置页面会为你生成
槽位名称（`HKU_OPENAI_API_KEY_2`、`_3` 等），并分别存储每个值。

## 凭据

每条路由都会通过 DSH 凭据接缝**按请求**解析 `apiKeyEnv`。默认值是
`HKU_OPENAI_API_KEY`。

可以在凭据接缝读取的三个位置中任选一处设置，按优先级从高到低：

1. **HKU 生成式 AI 设置页面**（或“设置 → 模型”中的提供方行）—— 粘贴开发者门户密钥。
   这是唯一会把该值写入凭据文件的地方。
2. **启动环境** —— `HKU_OPENAI_API_KEY=… dsh`
   （PowerShell：`$env:HKU_OPENAI_API_KEY = "…"; dsh`）。
3. **`<harness home>/.env`** —— 一行 `HKU_OPENAI_API_KEY=…`，在启动时读取。

要使用其他引用，把 `apiKeyEnv` 指向另一个名称即可。任何情况下都不会把密钥写入
`cordis.patch.yml`。

## 故障

| 情况 | 报告的错误码 |
|---|---|
| 引用没有对应凭据 | `MISSING_CREDENTIAL` |
| 请求根本没到达网关 | `TRANSPORT` |
| 网关拒绝密钥（`401`/`403`） | `AUTH` |
| 路径或 base URL 错误（`404`） | `NOT_FOUND`，信息中会指出该 URL |
| 触发限流（`429`） | `RATE_LIMIT`，附带 `providerRetryAfterMs` |
| 网关故障（`5xx`） | `SERVER`，信息中保留网关的 `activityId` |
| 其他 `400`/`422` | `BAD_REQUEST` |
| 网关超时或报告冲突（`408`/`409`） | `TIMEOUT` / `CONFLICT` |
| 其他任何状态码 | `UNKNOWN` |
| 模型不在目录中 | `UNKNOWN_MODEL`，在任何网络 I/O 之前 |
| 模型已关闭，或路由已禁用 | `UNKNOWN_MODEL` / `NO_ADAPTER` |
| 图片或文件块到达了适配器 | `UNSUPPORTED_CONTENT` |
| 流中没有内容也没有工具调用 | `EMPTY_RESPONSE` |
| 请求体超过约 1.5 MB | `CONTEXT_WINDOW_EXCEEDED`，信息中会指出大小 |
| 账户 AI 额度用尽 | `QUOTA`，信息会指向余额页面 |
| Gemini 因安全原因拒绝了该提示 | `CONTENT_FILTERED`，并附带网关给出的原因 |

对于几分钟前还能正常使用的模型，网关有时会返回 `500 Internal server error`；这属于上游
问题，信息中的 `activityId` 正是 HKU IT 追踪该问题所需要的。

### 2 MiB 请求上限

HKU 边缘节点会拒绝超过约 2 MiB 的请求体，并把它报告为一个普通的 `400`，其响应体内容为
`Error in update token balance api.` —— 这不是上下文长度错误，也与具体模型无关。带有
大量工具输出的长会话会最先触及这一限制，因为每一轮都会重新发送整个对话。

插件能识别这种组合（400 + 该文本 + 超过约 1.5 MB 的请求体），并报告
`CONTEXT_WINDOW_EXCEEDED` 及实际大小，于是该轮会以可操作的错误失败，而不是一个光秃秃的
`HTTP 400`。压缩该会话或新建一个会话，然后重试：下一个请求携带压缩后的历史，就能放得下。

### AI 额度用尽

在正常大小的请求体下，内容为 `Error in update token balance api.` 或
`Insufficient token.` 的 `400` 说明问题在账户而不在请求：网关无法为该次调用计费。插件
会报告 `QUOTA` 并指向余额页面。教职员账户每月补充额度；可在
[genai.hku.hk](https://genai.hku.hk) 查看剩余余额。

这也解释了为什么一个廉价的提示可以成功，而一次真实对话却会失败 —— 费用按请求计算，
一个带大段历史、输出上限 16k 的完整 agent 轮次，成本远高于两个词的测试。

## 安全

- **密钥永远不会进入配置。** 它存储在 DSH 凭据存储中并按请求读取；`cordis.patch.yml`
  只保存引用的*名称*。
- **它只会发往你指定的位置。** 解析后的密钥会作为 `api-key` 请求头发送到路由的
  `baseURL`。修改该字段就等于把你的密钥发到你输入的任何主机，因此请保留 HKU 的默认
  值，或使用你可控的主机。
- **值永远不会被读回。** 页面通过 `credentials.set` 写入；它执行的读取（`describe`）
  返回的是配置状态和来源，而不是密钥本身。设置页面的输入框是只写的密码字段。
- **错误文本会脱敏。** 即使网关或代理回显请求头，也无法通过错误信息泄露密钥：解析出的
  密钥会在响应体变成 `LlmError` 之前替换为 `[redacted]`，而 `LlmError` 会随该轮一并
  记录。
- **日志只记录引用名，不记录值。** 故障转移警告和凭据解析失败只会提到
  `HKU_OPENAI_API_KEY`，绝不会提到密钥本身。
- **状态工具只报告名称与状态**，以及模型 id 和端点 —— 不含任何密钥。
- **没有其他网络流量。** 插件只与配置的端点通信，设置页面只与 DSH Remote 通信。
- **发布出去的 tarball 不含任何密钥。** `npm pack` 只打包插件的前后两半、语言文件、图标
  与文档 —— 没有 `.env`、没有 `.credentials.yaml`，也没有捕获的会话日志。密钥只存在于
  DSH 凭据存储中，绝不会进入仓库或安装包。

## 已知限制

- **仅支持文本。** 所有内置模型都声明 `input: [text]`，因此 harness 会把图片替换为
  确定的占位符，而不是直接失败。图片投影尚未实现，Gemini 的图像部署也不例外；把某个
  模型改成接受 `image` 输入会绕过这一替换，并以 `UNSUPPORTED_CONTENT` 失败。
- **Gemini 路由不支持函数调用。** 它的 Chat Completions 操作会拒绝除 `url_context`
  以外的任何 `tools` 条目，因此在 `hku-gemini` 上的 agent 轮次无法调用工具。需要工具的
  工作请改用 `hku-chat` 或 `hku-responses`；`urlContext: true` 是唯一的例外，可让 Gemini
  自行抓取 URL。
- **Gemini 一次性给出完整回答。** 该操作在文档中被描述为单次响应，因此文本会在补全完成
  时到达，而不是逐个 token 流式输出。
- **上下文窗口取自门户的数字，输出上限则不是。** Model Information 面板按模型系列给出
  上下文窗口，目录照此声明；但它不公布输出上限，因此 `maxTokens` 仍按协议估算。如果某个
  部署实际上限更低，请在设置页面上重新调整。
- **没有模型发现。** 网关不提供 `/models` 列表；目录完全由配置决定。网关日后新增的
  模型可用 **添加模型** 手动录入。
- **没有重放状态。** 助手的推理内容不会重新发送给提供方，因此推理模型会重新思考，
  而不是复用提供方侧的状态。
- OpenAI Responses 上游时好时坏；`hku-chat` 是稳定的路径。
- **非官方、无隶属关系。** 这不是 HKU 的插件；HKU 以及香港任何其他大学或机构都与它
  无关。网关、模型可用性和额度余额都属于校方，可能随时变更而无需通知。

## 常见问题

**为什么不在“设置 → 模型”中直接添加一个自定义提供方？**
因为每个通用提供方发送的都是 `Authorization: Bearer`，而 HKU 边缘节点要求 `api-key`，
且没有任何 profile 字段能改变该请求头。所以本插件改为注册一个适配器。

**我的密钥存储在哪里？**
在 DSH 凭据存储中，以引用名（`HKU_OPENAI_API_KEY`）为键。设置页面可以写入和清除它，
但不会再次显示；配置文件中始终只包含这个名称。

**可以使用多个密钥或多个账户吗？**
可以 —— 在设置页面上添加槽位。每个槽位是独立的凭据条目，请求会在它们之间轮换并支持
故障转移。

**修改设置后需要重启吗？**
不需要。端点修改、路由名称、目录编辑、模型开关和密钥变更都会在下一次请求时生效。你只需
在首次安装后重启一次，好让设置页面本身能够加载。

**可以添加插件未内置的模型吗？**
可以。在该路由上使用 **添加模型**，填入网关的模型 id 并保存。再填写标签和容量，好让
选择器和上下文计量器显示出有意义的信息。

**应该选择哪条路由？**
DeepSeek 和 Kimi 模型用 `hku-chat`，它也是稳定的默认选择。GPT 与 o 系列目录用
`hku-responses`，前提是该上游健康。Gemini 系列部署用 `hku-gemini`：上下文很长，但不支持
工具调用。工具调用在 `hku-chat` 与 `hku-responses` 上都可用，只有 `hku-gemini` 会拒绝。

**可以发送图片吗？**
目前还不行。模型被声明为纯文本，因此附件会被替换为占位符，而不是让该轮失败。

## 卸载

1. 打开 **设置 → HKU 生成式 AI** 并清除已存储的密钥（可选，但这样会移除凭据条目）。
2. 在侧边栏中选择 **插件**，在 **已安装插件** 下打开 **HKU 生成式 AI 模型** 插件包，
   然后选择 **移除**。这会取消选中该插件包，并从 profile 中移除对应的包条目；之后重启
   DSH。
3. 无需删除本地文件夹：从 npm 或 Git 安装的副本都位于 profile 内，会随插件包一起移除。
   如果你另行克隆过仓库用于开发，现在可以删除那份副本。

## 开发

```bash
pnpm install                                    # 每个克隆一次：唯一的运行时依赖
node scripts/link-stubs.mjs                     # 挂载 Host 包的开发副本
npm run check                                   # 五个离线测试套件
HKU_TEST_KEY=... node scripts/smoke.mjs --all   # 实时协议测试，覆盖每种协议
node scripts/link-stubs.mjs --unlink            # 在安装插件包之前运行
```

在 PowerShell 中先设置密钥：`$env:HKU_TEST_KEY = '...'`。

`link-stubs` 让一份干净的检出也能解析 Host 提供的对等包。**只要桩处于挂载状态，本目录
的已安装副本也会解析到它们**，因此在 `install_bundle` 之前要 unlink，需要再次运行测试
套件时再重新链接。该脚本从不覆盖不是它创建的包。

完整的开发者指南 —— 架构、接缝契约、请求生命周期、测试策略、配方、打包与发布检查清单
—— 见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 免责声明

`dsh-hku-llm` 是由其贡献者维护的独立非官方项目。

- **不是官方插件。** 它不是香港大学（HKU）的官方插件，与 HKU 以及香港任何其他大学或
  机构（包括其学院、学系、研究所、研究中心、教职员和学生）均无隶属关系，也未获其
  认可、赞助或支持。
- **没有机构支持。** HKU IT、HKU GenAI 团队和网关运营方不维护本插件，也不对其负责。
  请不要向他们报告本插件的问题。
- **访问权限与计费由你自负。** 使用 HKU GenAI 网关仍需遵守 HKU 自身的条款、政策、配额
  和收费。本软件只向你配置的端点发送请求。
- **不是消耗 token 的许可。** 本插件无意鼓励任何非预期、过量或自动化的 token 消耗，本文
  档也不构成此类邀请。你发出的每一次请求都会记在你自己的账户上，因此请遵守适用的公平
  使用政策与使用规则 —— 包括 HKU、你的学院或学系，或你所用网关或密钥所属的任何组织所
  设定的配额、速率限制与可接受使用条款 —— 并且只使用你工作实际需要的 token。
- **名称仅用于描述。** “HKU”“HKU GenAI”“DeepSeek”“OpenAI” 以及其他名称和商标均归其
  各自所有者所有，此处仅用于标识相关的服务和模型。
- **不提供担保。** 本软件按“原样”提供，不附带任何形式的担保。使用风险由你自行承担，
  作者对额度损失、请求失败或使用本软件引起的任何其他损害不承担责任。

[LICENSE](LICENSE) 包含相同的声明。

## 许可证

[MIT](LICENSE) © 2026 dsh-hku-llm 贡献者。
