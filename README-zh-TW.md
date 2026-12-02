**語言：** [English](README.md) · [简体中文](README-zh-CN.md) · **繁體中文**

# dsh-hku-llm

<div align="center">
  <img src="docs/assets/banner.svg" width="100%" alt="dsh-hku-llm — 為 DeepSeek Harness 提供的 HKU GenAI 模型路由">
</div>

<div align="center">
  <a href="https://www.npmjs.com/package/dsh-hku-llm"><img src="https://img.shields.io/npm/v/dsh-hku-llm?style=flat-square&color=cb3837" alt="npm 上的 dsh-hku-llm"></a>
  <img src="https://img.shields.io/badge/models-32%20in%204%20routes-0d2b4b?style=flat-square" alt="4 個路由共 32 個模型">
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-%E2%89%A5%200.2.0-0f7a6a?style=flat-square" alt="DeepSeek Harness 0.2.0 或更新版本">
  <img src="https://img.shields.io/badge/license-MIT-555555?style=flat-square" alt="MIT 授權">
</div>

<p align="center">
  <strong>在 DeepSeek Harness 中使用 HKU GenAI Developer Portal 的模型，並帶上 HKU 真正接受的標頭。</strong><br>
  <sub>OpenAI Responses、Chat Completions、Gemini 與 AWS Bedrock Qwen · 輪替金鑰池 · 可編輯的模型目錄 · 單一設定頁面</sub>
</p>

<p align="center">
  <a href="https://developer.hku.hk/">https://developer.hku.hk/</a>
</p>

<p align="center">
  <a href="#安裝"><strong>安裝</strong></a> ·
  <a href="#驗證安裝">驗證</a> ·
  <a href="#設定">設定</a>
</p>

---

> **這不是香港大學（HKU）的官方插件。** `dsh-hku-llm` 是一個獨立、非官方的專案。它與
> 香港大學（HKU）——包括其學院、學系、研究所、研究中心、教職員與學生——或香港任何其他
> 大學或機構並無隸屬關係，也未獲其背書、贊助或支援。「HKU」與「HKU GenAI」之名稱僅用於
> 標識本軟體所連接的第三方閘道——包括本文檔與套件名稱 `dsh-hku-llm`；所有相關商標均屬其
> 各自所有者。

## 為何需要這個插件

HKU 閘道使用 **`api-key` 標頭**驗證，而不是 `Authorization: Bearer`。DSH 中每個通用提供方
路由送出的都是 bearer 驗證，所以在 **設定 → 模型** 下手動宣告的路由只會得到：

```
401 Access denied due to missing subscription key.
```

本插件為閘道提供的四種端點形態註冊自己的適配器，因此標頭正確，模型的行為也與任何其他 DSH
模型相同。

| 路由 | 協定 | 端點 |
|---|---|---|
| `hku-chat` | Chat Completions | `https://api.hku.hk/deepseek/models` |
| `hku-responses` | Responses | `https://api.hku.hk/openai/v1` |
| `hku-gemini` | Gemini Chat Completions | `https://api.hku.hk/vertexai-gemini` |
| `hku-qwen` | Bedrock Chat Completions | `https://api.hku.hk/bedrock` |

OpenAI 前綴只提供 Responses，Gemini 除自帶的 `url_context` 外會拒絕任何工具，而 Bedrock
Qwen 前綴把模型放在路徑中 —— 詳見[已知限制](#已知限制)。訂閱之外的模型回傳 `500` 而不是
`404`，所以用不到的就關掉。

## 安裝

`dsh-hku-llm` 已[發佈到 npm](https://www.npmjs.com/package/dsh-hku-llm)。透過你的 DSH profile 安裝：

```bash
dsh plugin --profile web add dsh-hku-llm
```

也可以直接從本儲存庫安裝 —— 當你需要 npm 上還沒有的提交，或 npm 不可達時使用 GitHub 形式（需要 PATH 中有 Git，且儲存庫公開）：

```bash
dsh plugin --profile web add github:r48n34/dsh-hku-llm
```

如果你的 DSH 使用桌面（Desktop）profile，請改用 **設定 → 插件** 中顯示的 profile 名稱（桌面應用程式通常為 `desktop`）：

```bash
dsh plugin --profile desktop add dsh-hku-llm
```

安裝完成後重新啟動一次 DSH，然後開啟 **設定 → HKU 生成式 AI**，貼上[Developer Portal 金鑰](https://genai.hku.hk)並選擇 **儲存金鑰**。取消勾選你的訂閱未包含的模型，其餘模型會出現在輸入區。這需要 DeepSeek Harness 0.2.0 或更新版本，且所有隨附模型僅支援文字。

更新或解除安裝：在 DSH 中使用 **設定 → 插件** 並重新安裝，或執行 `dsh plugin --profile <name> remove dsh-hku-llm`。

## 驗證安裝

請 agent 執行插件自帶的健康檢查。

```json
{ "action": "status" }
```

狀態良好的 profile 會回報路由、其端點、哪些模型已啟用或停用，以及每個憑證參照的狀態：

```json
{
  "plugin": "dsh-hku-llm",
  "adapterRegistered": true,
  "routeCount": 4,
  "settingsRows": ["hku-responses", "hku-chat", "hku-gemini", "hku-qwen"],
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

要證實金鑰確實可用，發一次小型即時呼叫：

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

失敗時會回傳對應的代碼與訊息，而不是 `ok`，因此這也是分辨「金鑰有問題」與「端點有問題」
最快的方法。

## 你會得到什麼

| | |
|---|---|
| **四個路由，一個選擇器** | 每個 HKU 前綴都成為一般的 DSH 提供方：同一個輸入區、同一個選擇器、同一個設定頁。工具呼叫與串流輸出仍取決於具體路由。 |
| **可容錯切換的金鑰池** | 請求會在所有已設定的金鑰之間輪替；被閘道拒絕的金鑰會在送出第一個區塊之前就被跳過，因此容錯切換不會重複送出答案。 |
| **個別模型開關** | 目錄中的任何模型都能從選擇器隱藏並拒絕請求，不必編輯檔案。目錄本身永遠不會被破壞。 |
| **由你掌握的模型目錄** | 重新命名模型、變更閘道 id、重新調整上下文視窗或輸出上限、宣告推理等級、新增隨附目錄沒有的模型，或刪除你從未使用的模型 —— 全都在設定頁面上完成。 |
| **單一設定頁面** | 啟用路由、重新命名、編輯端點、管理模型目錄、切換模型、新增或移除金鑰插槽 —— 全都在「設定 → HKU 生成式 AI」中完成。 |
| **健康檢查工具** | `hku_llm_status` 回報路由、憑證與模型，並可發出一次小型即時呼叫。 |
| **告訴你該怎麼做的錯誤** | `401`、`404`、`429`、`5xx`、2 MiB 邊緣限制以及帳戶額度用盡，各自對應到一個具名代碼與可據以行動的訊息。 |

## 設定頁面

<img src="docs/assets/settings-page.svg" width="760" alt="HKU 生成式 AI 設定頁面：啟用開關、金鑰插槽，以及一張含名稱、端點與可編輯模型列的路由卡片">

<p align="center"><sub>「設定 → HKU 生成式 AI」示意圖。實際頁面會依你的 DSH 主題呈現，並顯示你自己的金鑰插槽。</sub></p>

那個頁面是唯一能完成這些事的地方：

- 開啟或關閉每個路由；
- 重新命名路由並編輯其端點；
- **管理模型目錄** —— 開啟模型的參數以變更其閘道 id、標籤、上下文視窗、輸出上限、輸入
  類型或推理等級；**新增模型** 會附加隨附目錄沒有的項目，**移除** 則刪除你從未使用的項目；
- **切換個別模型** —— 未勾選的模型會離開選擇器並拒絕請求，直到再次勾選為止，而該項目本身
  仍留在目錄中；
- **維護 Developer Portal 金鑰池** —— `新增金鑰` 會附加一個插槽、`移除` 會刪除一個，請求
  會在所有已設定的金鑰之間輪替；
- 儲存或清除金鑰值（唯寫，透過憑證儲存）。

## 模型目錄

上下文視窗轉錄自 GenAI 應用程式的 **Model Information** 面板（*Model Information → Text
Models*），Qwen 系列除外 —— 面板不涵蓋它們，因此這些項目取自 Amazon Bedrock 的模型卡。
容量按模型系列區分，而不是沿用整個閘道的統一預設值：

| 公布的上下文 | 宣告的 `contextWindow` | 模型 |
|---|---|---|
| 128k | 128000 | DeepSeek V3.2、`o4-mini` |
| 400k | 400000 | GPT-5 nano、GPT-5 mini、GPT-5.1、GPT-5.3 codex |
| 1M | 1048576 | GPT-4.1 系列、GPT-5.4、GPT-5.5、GPT-6 系列、DeepSeek V4 系列、Kimi K3.1 Pro、全部 Gemini 部署 |
| 32K | 32768 | `qwen3-32b` |
| 256K | 262144 | 其餘所有 Qwen 部署 |

面板不公布輸出上限，因此 `maxTokens` 沿用按協定設定的值：`hku-chat` 與 `hku-responses`
為 16k，`hku-gemini` 為 64k。Bedrock 的模型卡確實公布了上限，所以 Qwen 中
`qwen3-32b`、`qwen3-235b-a22b-2507`、`qwen3-next-80b-a3b` 與 `qwen3-vl-235b-a22b` 為
8k，三個 Coder 部署為 16k。宣告真實的上下文視窗，長會話才不會過早觸發壓縮；如果實際
閘道的上限更低，請在設定頁面上單獨調整該模型。

### `hku-chat` — Chat Completions

| 模型 id | 標籤 | 上下文 | 推理等級 |
|---|---|---|---|
| `DeepSeek-V4-Flash` | DeepSeek V4 Flash | 1M | `high`, `max` |
| `DeepSeek-V4.1-Flash-1017` | DeepSeek V4.1 Flash (1017) | 1M | `high`, `max` |
| `DeepSeek-V4-Pro` | DeepSeek V4 Pro | 1M | `high`, `max` |
| `DeepSeek-V3.2` | DeepSeek V3.2 | 128k | `high`, `max` |
| `kimi-k3.1-pro` | Kimi K3.1 Pro | 1M | — |

### `hku-responses` — Responses

| 模型 id | 標籤 | 上下文 | 推理等級 |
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

| 模型 id | 標籤 | 上下文 | 推理等級 |
|---|---|---|---|
| `gemini-2.5-flash` | Gemini 2.5 Flash | 1M | — |
| `gemini-3-flash-preview` | Gemini 3 Flash (preview) | 1M | — |
| `gemini-3.1-pro-preview` | Gemini 3.1 Pro (preview) | 1M | — |
| `gemini-3.5-flash` | Gemini 3.5 Flash | 1M | — |
| `gemini-4-carbon` | Gemini 4 Carbon | 1M | — |
| `gemini-4-hydrogen` | Gemini 4 Hydrogen | 1M | — |

### `hku-qwen` — AWS Bedrock Qwen

| 模型 id | 標籤 | 上下文 | 輸出上限 | 推理等級 |
|---|---|---|---|---|
| `qwen3-32b` | Qwen3 32B | 32K | 8k | — |
| `qwen3-235b-a22b-2507` | Qwen3 235B A22B (2507) | 256K | 8k | — |
| `qwen3-next-80b-a3b` | Qwen3 Next 80B A3B | 256K | 8k | — |
| `qwen3-coder-30b-a3b` | Qwen3 Coder 30B A3B | 256K | 16k | — |
| `qwen3-coder-480b-a35b` | Qwen3 Coder 480B A35B | 256K | 16k | — |
| `qwen3-coder-next` | Qwen3 Coder Next | 256K | 16k | — |
| `qwen3-vl-235b-a22b` | Qwen3 VL 235B A22B | 256K | 8k | — |

這個路由與 `hku-chat` 使用相同的 Chat Completions 請求主體與回應，只是把部署放在路徑中 ——
`https://api.hku.hk/bedrock/model/{deployment-id}/chat/completions`。工具呼叫、串流輸出與
用量統計都能運作，入口網站對每個部署的限流為每分鐘 60 次請求。有兩點不同值得注意：

- **不送出停止序列。** 請求主體帶有 `stop` 時，Bedrock 門面會回傳 `500 Internal server
  error`，因此適配器會丟棄該欄位，而不是讓整個回合失敗。
- **沒有推理等級。** 門面接受 `reasoning_effort`，但對這些部署不回傳思考過程，因此選擇器
  不提供任何等級。Qwen3 VL 在 Bedrock 上支援影像，但本適配器不投射圖片，所以該項目與其他
  模型一樣僅支援文字。

OpenAI 的推理模型預設為 `medium`。DeepSeek 條目宣告了 `high` 與 `max`，但本身不帶預設值，
因此在你選定等級之前，生效的是閘道自己的預設設定；完全沒有等級的模型永遠不會送出
reasoning 欄位。Gemini 與 Qwen 在這些操作上都不提供推理開關，因此也不宣告任何等級 ——
若該部署回傳了思考過程，它仍會以推理內容的形式送達。

Gemini 服務在它獨立的 **Generate Content** 操作下還列出四個影像部署
（`gemini-2.5-flash-image`、`gemini-3-pro-image`、`gemini-3.1-flash-image`、
`gemini-nano-banana-2.1`）。本插件尚未支援該操作，因此它們並未隨目錄提供。

## 運作方式

<img src="docs/assets/architecture.svg" width="980" alt="架構：Host 接縫、插件的兩個部分，以及 HKU 閘道">

- **Host 擁有這些接縫。** agent 迴圈、LLM 註冊表、憑證儲存與設定 Remote 都是 DeepSeek
  Harness 的服務；插件只是註冊進去，並不保留它們的任何狀態。
- **一個適配器，四個路由。** `lib/wire/` 為每種協定建立請求主體並解析串流；適配器與區塊
  組裝器從不依協定分支。
- **憑證在每次請求時解析。** `apiKeyEnv` 會在每個回合透過憑證接縫讀取，因此新增或輪替金鑰
  都不需要重新啟動。
- **容錯切換發生在輸出之前。** 金鑰會依輪替順序嘗試；被拒絕的金鑰會被跳過並記住，因此一把
  失效的金鑰只造成一次失敗嘗試，而不是每個回合一次。

## 設定

這一筆項目接受與 `llm-pi-ai` 相同的 profile 結構，因此既有的「模型」編輯器可以直接編輯它：

```yaml
- id: hku-llm
  name: dsh-hku-llm
  config:
    enabled: true
    providers:
      hku-chat:
        displayName: HKU Chat (Chat Completions)
        api: openai-completions          # 或 openai-responses、gemini-completions、
                                         # bedrock-completions
        baseURL: https://api.hku.hk/deepseek/models
        apiKeyEnv: HKU_OPENAI_API_KEY
        headers: {}                      # 額外的部署標頭；api-key 永遠優先
        models:
          - id: DeepSeek-V4-Flash
            name: DeepSeek V4 Flash
            contextWindow: 1048576
            maxTokens: 16000
            input: [text]                # 本版本僅支援文字
            reasoningEfforts: { high: high, max: max }
            defaultReasoningEffort: high
      hku-gemini:
        displayName: HKU Gemini (Chat Completions)
        api: gemini-completions
        baseURL: https://api.hku.hk/vertexai-gemini
        urlContext: false                # true 會加上該服務唯一的工具
        models:
          - id: gemini-2.5-flash
            contextWindow: 1048576
            maxTokens: 65536
      hku-qwen:
        displayName: HKU Qwen (Chat Completions)
        api: bedrock-completions         # 模型 id 會進入路徑
        baseURL: https://api.hku.hk/bedrock
        models:
          - id: qwen3-32b
            contextWindow: 32768
            maxTokens: 8192
```

`bedrock-completions` 會建立 `<baseURL>/model/<model>/chat/completions`，且從不轉送
`stop`；除此之外請求主體就是一般的 Chat Completions。

`providers` 表是**隨附目錄之上的一層覆寫**，而不是對目錄的取代。沒有列出的路由 id 仍會從
目錄提供，因此新增路由的插件升級（例如 1.7.0 新增的 `hku-qwen`）不必清空設定就會出現。
隨附路由只有在你第一次編輯它的某個欄位時才會寫入你的設定。升級後請重新啟動一次 DSH，
新路由才會同時到達 Host 與瀏覽器兩半。

`reasoningEfforts` 把可選等級對應到閘道實際收到的字串；`off`（或缺少該等級）不會送出任何
內容。`enabled: false` 會撤下每個路由，但插件仍保持掛載。

`urlContext` 是 Gemini 路由新增的唯一旋鈕。將它設為 `true` 會送出
`tools: [{ url_context: {} }]`，讓 Gemini 可以抓取提示中提到的 URL。除非你確實想要如此，
否則請保持關閉：閘道會拒絕任何其他 `tools` 值，包括空陣列，而這個路由從不送出 harness
的工具集。

新增廠商路由只是一次設定編輯：把 `baseURL` 指向任何相容 OpenAI 的前綴，並列出其模型。適配器
會依 `api` 附加 `/responses`、`/chat/completions`，或在 `bedrock-completions` 下附加
`/model/<model>/chat/completions`。

## 模型與開關

目錄中的每個項目都帶有 `enabled`。停用的模型不會出現在 `llm.listModels` 中，因此輸入區的
選擇器不再提供它，而指名它的請求會在任何網路 I/O 之前以 `UNKNOWN_MODEL` 失敗。目錄本身
不受影響，因此重新啟用模型即可完全還原。

```yaml
models:
  - id: gpt-6.2-sol
    enabled: false        # 從選擇器隱藏，若被請求則拒絕
```

除了開關之外，設定頁面也會編輯目錄本身：**編輯** 會開啟模型的 `id`、標籤（`name`）、
`contextWindow`、`maxTokens`、`input` 類型、`reasoningEfforts` 與
`defaultReasoningEffort`；**新增模型** 會附加一筆項目；**移除** 會刪除一筆。儲存時只會以
一份 `settings.update` 局部補丁重寫目錄有變動的那個路由，頁面未顯示的欄位則會保留。頁面
在寫入前會拒絕無效的草稿：模型 id 在同一路由內必須唯一，容量必須是正整數，而預設推理等級
必須是已宣告的等級之一。

兩個容量欄位隨時可改，隨附目錄的數值只是預設值：

- **上下文視窗** 的初始值是 Model Information 面板（Qwen 則為 Bedrock 模型卡）對該模型
  公布的數字，**輸出上限** 則按協定取預設值（16k，Gemini 為 64k，Qwen 按模型卡為 8k 或
  16k）。
- 改動其中任一欄位後，該列會顯示 *公布的預設值：…* 以及 **還原預設** 動作，點一下即寫回
  隨附的數值。未改動的列在儲存時完全不會寫入。
- **新增模型** 新增的列會隨你輸入的模型 id 自動套用公布的容量；一旦你手動改過容量，該列
  就保留你的數字。目錄未收錄的 id 從 128000 上下文 / 16000 輸出起步。
- 留空即預設，而且預設值按模型而定：清空一個 1M 模型的上下文視窗，會回落到它公布的
  1048576，而不是固定的 128k。

頁面上的兩個控制項是一步到位的，誤點不會留下寫了一半的路由：

- **模型核取方塊點一下即儲存。** 顯示或隱藏模型會立刻寫入該路由的目錄，勾選不需要再點
  **儲存變更**。寫入的是整份目錄，因此當該路由上還有無效列時，這次點擊會被提示拒絕。
- **端點預設上鎖。** 每個路由永遠顯示自己的端點 —— 以唯讀文字加一個鎖頭圖示呈現。點擊鎖頭
  後欄位才可編輯，再由 **儲存變更** 寫入新網址；不儲存直接重新上鎖會還原成已儲存的端點。
  不是完整 `http(s)` 網址的值會在寫入前被拒絕。

如果設定裡存了一個缺少端點的路由物件 —— 早期版本可能寫出這種物件，因為設定補丁是替換路由
物件而不是深度合併 —— 外掛仍會為它認識的路由 id 回落到隨附的端點，下一次儲存時再把缺少的
欄位寫回設定。

```yaml
models:
  - id: my-gateway-model       # 閘道預期的 id
    name: My gateway model     # 選擇器顯示的名稱
    contextWindow: 200000
    maxTokens: 32000
    input: [text]
    reasoningEfforts: { low: low, high: max }   # 等級：實際傳送的值
    defaultReasoningEffort: low
```

已移除的模型會從該路由消失；需要時再加回來即可。若要還原隨附目錄，請從插件設定中刪除
`providers` 鍵，然後重新開啟設定頁面：隨附資料表是整個欄位的 schema 預設值，因此只刪掉
某條路由的 `models` 清單會讓該路由變成沒有模型，而不是還原它們。

## 金鑰池

`apiKeyEnv` 是主要參照；`apiKeyEnvs` 可再加入更多。請求會在金鑰池中輪替，被閘道拒絕
（`401`、`403`、`429`）的金鑰會被跳過，改用下一把 —— 這發生在任何輸出產生之前，因此容錯
切換不會重複串流答案。被拒絕的金鑰會被記住五分鐘（速率限制為三十秒），並最後才嘗試，因此
一把失效的金鑰只造成一次失敗嘗試，而不是每次請求一次。

```yaml
hku-chat:
  apiKeyEnv: HKU_OPENAI_API_KEY
  apiKeyEnvs:
    - HKU_OPENAI_API_KEY_2
    - HKU_OPENAI_API_KEY_3
```

每個參照都是獨立的憑證儲存項目，因此每把金鑰都能獨立輪替與撤銷。設定頁面會為你建立插槽
名稱（`HKU_OPENAI_API_KEY_2`、`_3`、……），並分別儲存每個值。

## 憑證

每個路由都會**在每次請求時**透過 DSH 憑證接縫解析 `apiKeyEnv`。預設為
`HKU_OPENAI_API_KEY`。

可以在憑證接縫讀取的三個位置之一設定，優先順序由高到低：

1. **HKU 生成式 AI 設定頁面**（或「設定 → 模型」中的提供方項目）—— 貼上 Developer Portal
   金鑰。這是唯一會把值存進憑證檔案的地方。
2. **啟動環境** —— `HKU_OPENAI_API_KEY=… dsh`
   （PowerShell：`$env:HKU_OPENAI_API_KEY = "…"; dsh`）。
3. **`<harness home>/.env`** —— 一行 `HKU_OPENAI_API_KEY=…`，在啟動時讀取。

若要使用不同的參照，把 `apiKeyEnv` 指向另一個名稱。任何情況都不會把金鑰寫入
`cordis.patch.yml`。

## 失敗情況

| 情況 | 回報的代碼 |
|---|---|
| 該參照沒有憑證 | `MISSING_CREDENTIAL` |
| 請求根本沒有送達閘道 | `TRANSPORT` |
| 閘道拒絕金鑰（`401`/`403`） | `AUTH` |
| 路徑或 base URL 錯誤（`404`） | `NOT_FOUND`，訊息會指出該 URL |
| 受到速率限制（`429`） | `RATE_LIMIT`，附帶 `providerRetryAfterMs` |
| 閘道故障（`5xx`） | `SERVER`，訊息保留閘道的 `activityId` |
| 其他 `400`/`422` | `BAD_REQUEST` |
| 閘道逾時或回報衝突（`408`/`409`） | `TIMEOUT` / `CONFLICT` |
| 其他任何狀態碼 | `UNKNOWN` |
| 模型不在目錄中 | `UNKNOWN_MODEL`，發生在任何網路 I/O 之前 |
| 模型已關閉，或路由已停用 | `UNKNOWN_MODEL` / `NO_ADAPTER` |
| 圖片或檔案區塊送達了適配器 | `UNSUPPORTED_CONTENT` |
| 串流沒有內容或工具呼叫 | `EMPTY_RESPONSE` |
| 請求主體超過約 1.5 MB | `CONTEXT_WINDOW_EXCEEDED`，訊息會指出大小 |
| 帳戶的 AI 額度用盡 | `QUOTA`，訊息指向餘額頁面 |
| Gemini 因安全理由拒絕了該提示 | `CONTENT_FILTERED`，並附上閘道的原因 |

閘道有時會對幾分鐘前還正常運作的模型回覆 `500 Internal server error`；這是上游的問題，而
訊息中的 `activityId` 正是 HKU IT 追查所需的資訊。

### 2 MiB 請求上限

HKU 邊緣會拒絕超過約 2 MiB 的請求主體，並以一個普通的 `400` 回報，其內容為
`Error in update token balance api.` —— 這不是上下文長度錯誤，也與特定模型無關。帶有大量
工具輸出的長會話會最先觸及它，因為整個對話會在每個回合重新送出。

插件會辨識這個組合（400 + 該段文字 + 超過約 1.5 MB 的請求主體），並回報
`CONTEXT_WINDOW_EXCEEDED` 與實際大小，讓該回合以可據以行動的訊息失敗，而不是單純的
`HTTP 400`。壓縮該會話或開始新的會話，然後重試：下一個請求會帶上壓縮後的歷史，就能容納
得下。

### AI 額度用盡

在正常大小的請求主體下，內容為 `Error in update token balance api.` 或 `Insufficient token.`
的 `400` 代表帳戶問題，而不是請求本身：閘道無法對這次呼叫計費。插件會回報 `QUOTA` 並指向
餘額頁面。教職員帳戶每月補充；可在 [genai.hku.hk](https://genai.hku.hk) 查看剩餘餘額。

這也是為什麼便宜的提示可以成功，而真正的回合卻失敗 —— 費用是依請求計算的，一個帶有大量
歷史與 16k 輸出上限的完整 agent 回合，成本遠高於兩個字的測試。

## 安全性

- **金鑰永遠不會進入設定。** 它存放在 DSH 憑證儲存中，並在每次請求時讀取；
  `cordis.patch.yml` 只保存參照的*名稱*。
- **它只會送到你指定的位置。** 解析後的金鑰會以 `api-key` 標頭送到該路由的 `baseURL`。
  編輯那個欄位會把你的金鑰送到你輸入的任何主機，因此請保留 HKU 的預設值，或使用你控制的
  主機。
- **值永遠不會被讀回。** 頁面透過 `credentials.set` 寫入；它執行的讀取（`describe`）只
  回傳設定狀態與來源，不會回傳機密本身。設定頁面的輸入是一個唯寫的密碼欄位。
- **錯誤文字會經過遮蔽。** 會回顯請求標頭的閘道或代理無法透過失敗訊息洩漏金鑰：解析後的
  金鑰會在內容變成 `LlmError` 之前被替換為 `[redacted]`，而該錯誤會隨著回合一併記錄。
- **日誌只記載參照名稱，不記載值。** 容錯切換警告與憑證解析失敗只會提到
  `HKU_OPENAI_API_KEY`，絕不會提到機密內容。
- **狀態工具回報名稱與狀態**，以及模型 id 與端點 —— 不含任何機密。
- **沒有其他網路流量。** 插件只與已設定的端點通訊，設定頁面也只與 DSH Remote 通訊。
- **發佈出去的 tarball 不含任何機密。** `npm pack` 只打包插件的前後兩半、語系檔、圖示與
  文件 —— 沒有 `.env`、沒有 `.credentials.yaml`，也沒有擷取的會話日誌。金鑰只存在於 DSH
  憑證儲存中，絕不會進入儲存庫或安裝包。

## 已知限制

- **僅限文字。** 所有隨附模型都宣告 `input: [text]`，因此 harness 會把圖片替換為確定性的
  佔位符，而不是讓請求失敗。圖片投影並未實作，Gemini 的影像部署與支援視覺的
  `qwen3-vl-235b-a22b` 也不例外；把某個模型改成接受 `image` 輸入會繞過這項替換，並以
  `UNSUPPORTED_CONTENT` 失敗。
- **Gemini 路由不支援函式呼叫。** 它的 Chat Completions 操作會拒絕除了 `url_context`
  以外的任何 `tools` 項目，因此在 `hku-gemini` 上的 agent 回合無法呼叫工具。需要工具的
  工作請改用 `hku-chat`、`hku-responses` 或 `hku-qwen`；`urlContext: true` 是唯一的例外，
  可讓 Gemini 自行抓取 URL。
- **Gemini 一次給出完整回覆。** 該操作在文件中被描述為單一回應，因此文字會在完成時送達，
  而不是逐個 token 串流。
- **Qwen 路由不送出停止序列。** 請求主體帶有 `stop` 時 Bedrock 門面會回傳 `500 Internal
  server error`，因此適配器會丟棄該欄位。模型會自行停止、觸及輸出上限，或依提示詞停住。
- **上下文視窗是公布的預設值；OpenAI 與 Gemini 的輸出上限則不是。** Model Information
  面板按模型系列給出上下文視窗，目錄照此宣告；但它不公布輸出上限，因此 `maxTokens` 仍按
  協定估算。Qwen 項目改用 Amazon Bedrock 的模型卡，兩個數字都是公布的。若某個部署實際
  上限更低，請在設定頁面上重新調整。
- **沒有模型探索。** 閘道不提供 `/models` 清單；目錄就是設定。它日後新增的模型可以用
  **新增模型** 手動加入。
- **沒有重播狀態。** 助理的推理不會重新送給提供方，因此推理模型會重新思考，而不是重用
  提供方端的狀態。
- OpenAI Responses 上游時好時壞；`hku-chat` 是穩定的路徑。
- **非官方且無隸屬關係。** 這不是 HKU 的插件；HKU 或香港任何其他大學或機構都與它無關。
  閘道、模型可用性與額度餘額都屬於校方，可能隨時變更而不另行通知。

## 常見問題

**為什麼不直接在「設定 → 模型」中新增自訂提供方？**
因為每個通用提供方都會送出 `Authorization: Bearer`。HKU 邊緣要的是 `api-key`，而沒有任何
profile 欄位能改變該標頭。本插件改為註冊一個適配器。

**我的金鑰存放在哪裡？**
存放在 DSH 憑證儲存中，位於參照名稱（`HKU_OPENAI_API_KEY`）之下。設定頁面可以寫入與清除
它，但絕不會再次顯示；設定檔中也只會包含名稱。

**我可以使用多把金鑰或多個帳戶嗎？**
可以 —— 在設定頁面新增插槽。每個插槽都是獨立的憑證項目，請求會在它們之間輪替並具備容錯
切換。

**變更設定後需要重新啟動嗎？**
不需要。端點編輯、路由名稱、目錄編輯、模型開關與金鑰變更都會套用到下一個請求。你只需要
在初次安裝後重新啟動一次，讓設定頁面本身能載入。

**我可以新增插件未隨附的模型嗎？**
可以。在該路由上使用 **新增模型**，輸入閘道的模型 id 並儲存。請填寫標籤與容量，讓選擇器
與上下文計量器顯示有意義的內容。

**我該選擇哪個路由？**
DeepSeek 與 Kimi 模型請用 `hku-chat`，它也是穩定的預設值。GPT 與 o 系列目錄請用
`hku-responses`，前提是該上游狀況良好。Gemini 系列部署請用 `hku-gemini`：上下文很長，但
不支援工具呼叫。Qwen 系列部署請用 `hku-qwen`，寫程式時可用其中的 Coder 模型。工具呼叫與
串流輸出在 `hku-chat`、`hku-responses` 與 `hku-qwen` 上都能用，只有 `hku-gemini` 會拒絕。

**我可以傳送圖片嗎？**
目前還不行。模型被宣告為僅支援文字，因此附件會被替換為佔位符，而不是讓回合失敗。

## 解除安裝

1. 開啟 **設定 → HKU 生成式 AI** 並清除已儲存的金鑰（選用，但會一併移除憑證項目）。
2. 在側邊欄選擇 **插件**，在 **已安裝插件** 中開啟 **HKU 生成式 AI 模型** 插件包，然後
   選擇 **移除**。這會取消選取該插件包，並從 profile 中移除套件項目；之後請重新啟動
   DSH。
3. 不必刪除本機資料夾：從 npm 或 Git 安裝的副本都位於 profile 內，會隨插件包一併移除。
   如果你另外複製過儲存庫用於開發，現在可以刪除那份副本。

## 開發

```bash
pnpm install                                    # 每個複製一次：執行期相依套件與 Vitest
node scripts/link-stubs.mjs                     # 掛載 Host 套件的開發副本
npm test                                        # 全部離線測試套件（Vitest，無需網路）
HKU_TEST_KEY=... node scripts/smoke.mjs --all   # 可選的即時檢查（CI 不會執行）
HKU_TEST_KEY=... node scripts/smoke.mjs --qwen  # 只檢查 AWS Bedrock Qwen 路由
node scripts/link-stubs.mjs --unlink            # 安裝插件包之前執行
```

在 PowerShell 中請先設定金鑰：`$env:HKU_TEST_KEY = '...'`。

`link-stubs` 讓一份單純的 checkout 能解析 Host 提供的 peer 套件。**當 stub 處於掛載狀態時，
這個目錄的已安裝副本也會解析到它們**，因此在 `install_bundle` 之前請先解除連結，需要再跑
測試套件時再重新連結。此腳本絕不會覆寫不是由它建立的套件。

與本機相同，[`.github/workflows/ci.yml`](.github/workflows/ci.yml) 會在每次推送到 `main`
時執行全部離線測試套件。

完整的開發者指南 —— 架構、接縫契約、請求生命週期、測試策略、操作範例、封裝與發佈檢查
清單 —— 位於 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 免責聲明

`dsh-hku-llm` 是由其貢獻者維護的獨立、非官方專案。

- **不是官方插件。** 它不是香港大學（HKU）的官方插件，也與香港大學或香港任何其他大學或
  機構 —— 包括其學院、學系、研究所、研究中心、教職員與學生 —— 並無隸屬關係，也未獲其
  背書、贊助或支援。
- **沒有機構支援。** HKU IT、HKU GenAI 團隊與閘道的營運方並不維護本插件，也不對它負責。
  請勿向他們回報本插件的問題。
- **存取與計費由你自行負責。** 使用 HKU GenAI 閘道仍受 HKU 自身的條款、政策、配額與費用
  規範。本軟體只會把請求送到你設定的端點。
- **不是消耗 token 的許可。** 本外掛無意鼓勵任何非預期、過量或自動化的 token 消耗，本文
  件也不構成此類邀請。你送出的每一次請求都會記在你自己的帳戶上，因此請遵守適用的公平
  使用政策與使用規則 —— 包括 HKU、你的學院或學系，或你所使用閘道或金鑰所屬的任何組織
  所設定的配額、速率限制與可接受使用條款 —— 並且只使用你工作實際需要的 token。
- **名稱僅供描述之用。** 「HKU」、「HKU GenAI」、「DeepSeek」、「OpenAI」及其他名稱與
  商標均屬其各自所有者，僅用於識別所涉及的服務與模型。
- **不提供任何擔保。** 本軟體依「現狀」提供，不附任何形式的擔保。你需自行承擔使用風險，
  作者對遺失的額度、失敗的請求或因其使用而產生的任何其他損害概不負責。

[LICENSE](LICENSE) 載有相同的聲明。

## 授權條款

[MIT](LICENSE) © 2026 dsh-hku-llm 貢獻者。
