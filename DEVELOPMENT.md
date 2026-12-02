<div align="center">
  <img src="docs/assets/logo.svg" width="380" alt="dsh-hku-llm">
</div>

# Developing `dsh-hku-llm`

This is the guide for changing, testing and releasing the plugin. If you only want to
install it and use HKU models, read [README.md](README.md).

The plugin is small on purpose: plain ESM JavaScript, no build step, no bundler, no new
runtime dependencies. Everything below can be exercised from a checkout with `node` and
nothing else.

| | |
|---|---|
| **Runtime** | DeepSeek Harness ≥ 0.2.0, Node ≥ 22 |
| **Language** | ESM only (`"type": "module"`); the browser half is loaded as-is |
| **Dependencies** | `@deepseek-ai/schemastery` at runtime; `@deepseek-ai/dsh-llm` and `@deepseek-ai/dsh-tools` from the Host |
| **Entry points** | `index.js` (Host), `client.js` (Web settings page) |
| **Offline tests** | eleven suites, no network, no Host install |
| **Live tests** | one smoke script, needs a Developer Portal key |

## Contents

1. [Five-minute setup](#1-five-minute-setup)
2. [What you are building](#2-what-you-are-building)
3. [Repository map](#3-repository-map)
4. [Architecture](#4-architecture)
5. [The request lifecycle](#5-the-request-lifecycle)
6. [The StreamChunk contract](#6-the-streamchunk-contract)
7. [Wire protocols](#7-wire-protocols)
8. [Module by module](#8-module-by-module)
9. [The Client half](#9-the-client-half)
10. [Testing](#10-testing)
11. [Recipes](#11-recipes)
12. [Packaging and release](#12-packaging-and-release)
13. [Conventions](#13-conventions)
14. [Debugging](#14-debugging)
15. [Known gaps](#15-known-gaps)

---

## 1. Five-minute setup

```bash
git clone https://github.com/r48n34/dsh-hku-llm
cd dsh-hku-llm

pnpm install      # the one runtime dependency (@deepseek-ai/schemastery)
npm run stubs     # link the dev copies of the Host packages into node_modules
npm run check     # run every offline suite
```

Expected output ends with a Vitest summary:

```
capacity-defaults are current (25)
route-defaults are current (3)

 ✓ test/adapter.test.js (…)
 ✓ test/chunks.test.js (…)
 …
 Test Files  12 passed (12)
      Tests  … passed (…)
```

Every suite passes without a network, a credential or a DeepSeek Harness install.

### Why `npm run stubs` is needed

`@deepseek-ai/dsh-llm` and `@deepseek-ai/dsh-tools` are **peer dependencies**: at runtime
DeepSeek Harness provides them. Both are declared `optional` in `peerDependenciesMeta`, so no
package manager installs a second copy — and an `npm install` of the published package never
fails because the Host's peer versions are prereleases. A bare checkout therefore cannot
resolve

```js
import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
```

and every suite fails with `ERR_MODULE_NOT_FOUND`.

`dev/host-stubs/` contains tiny local stand-ins for exactly the surface the plugin uses:

| Stub export | What it models |
|---|---|
| `LlmAdapter` | the base class the adapter extends |
| `LlmError` | `new LlmError(message, code)` with a stable `code` |
| `assertUsableApiKey` | a helper the plugin does not call, kept for parity |
| `defineTool` | identity, returning the plain definition object |

`scripts/link-stubs.mjs` links each stub into `node_modules/` by the `name` in its
`package.json` (junction on Windows, symlink elsewhere, copy as a fallback). It is
idempotent and **never replaces a real package**: inside an installed profile, where the
Host already provides the packages, it reports `already linked` or `skipped` and leaves
them alone.

> **The stubs are a contract, not a substitute.** They do not validate tool schemas,
> registry rules, or streaming plumbing. When the real seam changes, update the stubs and
> the suites in the same commit, then verify once against a running Host.

### Dependencies

`@deepseek-ai/schemastery` is a real dependency because the plugin's config schema is
built with it. The checkout's `node_modules/` already contains a copy. After a fresh
clone, recreate it once:

```bash
pnpm install     # optional peers are skipped, so only schemastery is fetched
```

`npm install` works too, but pnpm is what the profile uses. `.npmrc` still keeps
`auto-install-peers=false` for older pnpm versions; npm 11 prints an
`Unknown project config "auto-install-peers"` warning for that line, which is harmless.

### A key for live tests

```bash
export HKU_TEST_KEY='<Developer Portal key>'   # PowerShell: $env:HKU_TEST_KEY = '...'
node scripts/smoke.mjs          # chat route: text, reasoning, tool call, history, guard
node scripts/smoke.mjs --all    # the OpenAI Responses and Gemini routes as well
```

The smoke script only reads `HKU_TEST_KEY`; it never looks at your DSH credential store.
It exits `2` when the variable is missing, so it is safe to run in CI without a key.

---

## 2. What you are building

One npm package with two halves that are loaded by different processes.

| Half | File | Loaded by | Talks to |
|---|---|---|---|
| **Host** | `index.js`, `lib/**` | the DSH Host (Node) | the LLM seam, the credential seam, the tools registry, the HKU gateway over HTTPS |
| **Client** | `client.js`, `locale/*.json` | the DSH Web client (browser) | the DSH Remote (`settings`, `credentials`) only |

The Host half exists because of one header. The HKU gateway authenticates with
`api-key: <key>`, while every generic OpenAI-compatible provider in DSH sends
`Authorization: Bearer <key>`. No profile setting can express the difference, so a
hand-declared route answers:

```
401 Access denied due to missing subscription key.
```

Registering a real `LlmAdapter` fixes it at the transport layer; the rest of the plugin is
ordinary OpenAI wire work plus a settings page.

What "done" means for a change:

- the adapter streams text, reasoning, tool calls and usage for every protocol it serves;
- credentials are resolved per request and never written to configuration;
- the settings page round-trips through the settings Remote without a Host restart;
- the offline suites pass, and `smoke` passes with a real key when the wire changed.

---

## 3. Repository map

```
index.js                 Host entry: name, inject, Config, apply()
client.js                Web entry: settings.section registration + controller + catalogue editor UI
cordis.patch.yml         bundle patch: inserts the hku-llm row into a profile
icon.svg                 plugin icon (64×64, used by the plugin surfaces)
package.json             manifest, exports, peer deps, dsh bundle/client metadata

lib/
  adapter.js             HkuAdapter: route lookup, key pool, fetch loop, stream assembly
  config.js              Config schema, Volatile unwrapping, route normalization
  models.js              shipped route catalogue, effort order and labels
  convert.js             GenerateOptions -> messages/input, tools, text-only enforcement
  chunks.js              ChunkAssembler: wire events -> StreamChunks, block lifecycle
  errors.js              HTTP/transport failures -> LlmError with stable codes
  metadata.js            LlmModelInfo / LlmResolvedModelInfo, effort wire mapping
  sse.js                 server-sent-event framing over a fetch body
  status-tool.js         hku_llm_status: configuration report + live probe
  wire/
    chat.js              Chat Completions: build body, parse chunk deltas
    bedrock.js           AWS Bedrock Chat Completions: chat body minus `stop`, same parser
    responses.js         Responses: build body, parse response.* events
    gemini.js            Gemini Chat Completions: build body, parse JSON/SSE replies

scripts/
  smoke.mjs              live wire matrix, needs HKU_TEST_KEY
  link-stubs.mjs         mounts dev/host-stubs into node_modules
  sync-client-defaults.mjs    mirrors capacities and route defaults into client.js (--check)

test/                    the offline proof, run by Vitest
  package.test.js        manifest, exports, files, locale parity, module graph, CI wiring
  plugin.test.js         apply() against a stub ctx: registrations, tool, teardown
  errors.test.js         failure mapping and config normalization
  sse.test.js            event framing: CRLF, multi-line data, split reads, cancellation
  chunks.test.js         StreamChunk contract: indices, block lifecycle, tool calls
  convert.test.js        history translation for all three message shapes; refusal of images
  wire-chat.test.js      Chat Completions body and reply parser
  wire-bedrock.test.js   Bedrock Qwen body (no `stop`/`stream_options`) and reply parser
  wire-responses.test.js Responses body and reply parser
  wire-gemini.test.js    Gemini protocol: body shape, reply envelopes, refusals
  adapter.test.js        gates, non-auth statuses, redaction, headers, aborts, rotation
  pool.test.js           stubbed gateway: rotation, failover, disabled model, no key
  client.test.js         loader, slot, controller diffing, guarded-service trap
  helpers/               fixtures shared by more than one suite

vitest.config.js         node environment, worker threads, test/**/*.test.js

dev/host-stubs/          local stand-ins for the two peer packages (dev only)
docs/assets/             banner, logo, architecture and flow diagrams
locale/                  plugin metadata for the locale service (en, zh)
```

`docs/` and `dev/` are not part of the runtime module graph. `dev/` is not shipped in the
package (`files` in `package.json`); `docs/` is shipped only so README images resolve.

---

## 4. Architecture

<img src="docs/assets/architecture.svg" width="980" alt="Architecture: Host seams, plugin halves, HKU gateway">

### The plugin module contract

`index.js` is a Cordis plugin module. The Host reads four exports:

```js
export const name = 'hku-llm'                          // settings namespace + profile row id
export const inject = ['llm', 'credentials', 'tools']  // services that must exist first
export { Config }                                      // schemastery schema for the row
export function apply(ctx, config) { /* register, return nothing */ }
```

`apply` must be idempotent per mount and must hand back teardown through `ctx.effect`.
Everything it registers is disposable:

| Call | Returns | Used for |
|---|---|---|
| `ctx.llm.registerAdapter(ids, adapter)` | dispose function | makes `hku-chat` / `hku-responses` / `hku-gemini` / `hku-qwen` real providers |
| `ctx.llm.registerConfigurableProviders(entries)` | dispose function | makes the routes editable from Settings → Models |
| `ctx.tools.register(defineTool({ ... }))` | dispose function | `hku_llm_status` |
| `ctx.get('credentials')` | service or `undefined` | resolving `apiKeyEnv` references |
| `ctx.effect(factory)` | — | returns a teardown that disposes the three functions above |
| `ctx.on('loader/volatile-update', fn)` | — | re-evaluates the route table after a settings write |

### Registration follows `enabled`

Since 1.2.0 the adapter can be withdrawn without unmounting the plugin. `apply` calls
`syncRegistration()` immediately, then again whenever the Host reports a volatile update:

- `config.enabled !== false` **and** at least one usable route → register the adapter;
- otherwise → call the saved dispose function and log `routes withdrawn by configuration`.

This is what makes the settings page's "Enable the HKU routes" switch take effect on the
next request instead of the next restart. The adapter also checks `enabled()` itself, so a
request that slips in between the toggle and the update fails fast with `NO_ADAPTER`
rather than calling the gateway.

### Why `providers` and `enabled` are volatile

Both settings fields are `.volatile()`: the Settings Remote exposes only the volatile
projection to the page and rejects a write to any path that is not volatile, and it is the
volatile update that re-runs `syncRegistration()` without a remount. `providers` hands the
plugin a live accessor (`{ get(), set() }`) instead of a plain object, and so does
`enabled`; two rules follow:

1. never read `config.providers` or `config.enabled` directly — go through `readConfig()` /
   `normalizeRoutes()`, which call `unwrapVolatile()` (it unwraps primitives too, so
   `config.enabled` is a boolean after `readConfig`);
2. never cache the normalized table at mount time for the lifetime of the plugin. The
   adapter takes a `routes()` function and rebuilds the table per call, so an endpoint edit
   reaches the next request.

`apply` keeps one snapshot (`const table = routes()`) only to declare provider metadata to
Settings; it is not used for dispatch.

---

## 5. The request lifecycle

<img src="docs/assets/request-flow.svg" width="980" alt="Request lifecycle: conversation, body, call, stream">

`HkuAdapter.stream(options)` is an async generator. In order:

1. **Route lookup.** `routeOf(provider)` reads the current table. An unknown provider is
   `NO_ADAPTER`. A disabled plugin (`enabled: false`) is `NO_ADAPTER` too.
2. **Model gate.** `modelOf()` rejects a missing id and a model with `enabled: false`, both
   `UNKNOWN_MODEL`, before any I/O. The message lists the enabled ids.
3. **URL.** `route.baseURL + PATH_BY_API[route.api]` — `/responses` or `/chat/completions`.
   `baseURL` is stored without a trailing slash by `normalizeRoutes`.
4. **Credentials.** `resolveApiKeys(route, signal)` returns `[{ ref, key }]`. An empty pool
   throws `MISSING_CREDENTIAL` naming every configured reference.
5. **Body.** `BODY_BY_API[route.api]`, using `options.maxTokens` when finite, otherwise
   `model.maxTokens`. The Gemini builder ignores both: its published schema has no output cap.
6. **Key order.** `orderKeys()` rotates from a per-route cursor and moves keys the gateway
   recently rejected to the back.
7. **Fetch loop.** One attempt per key:
   - success → clear the rejection, advance the cursor to `(attempt + 1) % pool.length`, break;
   - `401` / `403` / `429` → mark the key rejected and try the next key, while one remains;
   - anything else → throw the mapped `LlmError` immediately.
   The response body is only read after a successful request, which is why a failover can
   never duplicate a streamed answer.
8. **Parse.** `STREAM_BY_API[route.api]` yields protocol-neutral events from the reply body.
   Every parser is called with `(body, { contentType })`; only the Gemini one reads the
   content type, so the other two are unaffected.
9. **Assemble.** `ChunkAssembler` turns events into `StreamChunk`s and enforces the block
   lifecycle. A `finish` that arrives before any content is replaced by an
   `EMPTY_RESPONSE` failure.
10. **Terminate.** If the stream ended without a finish, a synthetic `stop` finish is
    emitted. An abort — during fetch or mid-stream — yields a single
    `aborted` finish instead of throwing.

### Headers

```js
{
  'content-type': 'application/json',
  // Gemini answers one JSON document; the other two protocols stream.
  accept: route.api === 'gemini-completions' ? 'application/json' : 'text/event-stream',
  'user-agent': 'dsh-hku-llm',
  ...route.headers,        // deployment extras from configuration
  'api-key': key,          // always last: it cannot be overridden by config
}
```

### The key pool

| Concern | Implementation |
|---|---|
| Rotation | `cursors` map, one entry per route; start index advances on success |
| Rejection memory | `rejected` map keyed by `routeId\u0000ref`, with a deadline |
| TTL | 300 s for `401`/`403`, 30 s for `429` |
| Ordering | healthy keys in rotation order, then rejected keys |
| Recovery | any success clears that key's rejection |

The pool is derived from `apiKeyEnv` plus `apiKeyEnvs`; `normalizeRoutes` dedupes, trims
and removes the primary from the extras list. Every reference is a separate credential
store entry, so keys rotate independently.

### Redaction

`redactSecrets(text, pool)` replaces any resolved key of 8 characters or more with
`[redacted]` in an error body **before** it becomes an `LlmError`. Failure text is shown to
the user and recorded with the turn, and a gateway or proxy may echo request headers in a
400/500 body. Keep this property when you touch the fetch loop.

---

## 6. The StreamChunk contract

The seam consumes a sequence, not a return value. A text-only turn looks like:

```js
{ type: 'block-start',   index: 0, blockType: 'text' }
{ type: 'text-delta',    index: 0, text: 'Hello' }
{ type: 'text-delta',    index: 0, text: ', world' }
{ type: 'block-end',     index: 0, block: { type: 'text', text: 'Hello, world' } }
{ type: 'usage',         usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 } }
{ type: 'finish',        reason: { kind: 'stop' } }
```

Invariants the assembler owns — preserve them in any new wire module:

- **Indices** start at 0 and increase by one per block. Text, reasoning and each tool call
  are separate blocks.
- **One open text or reasoning block at a time.** Opening one closes the other.
- **Every block-start has exactly one block-end**, including tool calls, before `finish`.
- **Tool calls** carry `id`, `name` and a JSON `arguments` string; `arguments` defaults to
  `{}` when the gateway sent none.
- **`finish` is last and appears once.** Its `reason.kind` is `stop`, `tool-calls`,
  `max-tokens`, `error` or `aborted`; `error` and `aborted` carry `reason.failure`.
- **`usage`** arrives before `finish`; its position relative to `block-end` is
  protocol-specific.

Block types emitted: `text`, `reasoning`, `tool-call`. Delta types: `text-delta`,
`reasoning-delta`, `tool-call-delta`.

---

## 7. Wire protocols

The four routes differ in nearly every field. `lib/wire/` isolates the differences; the
adapter only knows `route.api`.

| Concern | `openai-completions` | `openai-responses` | `gemini-completions` |
|---|---|---|---|
| Route id | `hku-chat` | `hku-responses` | `hku-gemini` |
| Path appended | `/chat/completions` | `/responses` | `/chat/completions` |
| Request messages | `messages: [{ role, content }]` | `input: [{ role, content: [{ type: 'input_text' }] }]` | `messages: [{ role, content: string }]` |
| System prompt | a `system` message | top-level `instructions` | a `system` message |
| Output cap | `max_tokens` | `max_output_tokens` | not sent |
| Reasoning | `reasoning_effort: 'high'` | `reasoning: { effort: 'high' }` | not sent |
| Tools | `[{ type: 'function', function: { ... } }]` | `[{ type: 'function', name, description, parameters }]` | never; only a single `url_context` entry |
| Stream framing | `chat.completion.chunk` deltas | typed `response.*` events | one JSON document (SSE also parsed) |
| Reasoning stream | `delta.reasoning_content` | `response.reasoning_summary_text.delta` | `parts[].thought` or `delta.reasoning_content` |
| Text stream | `delta.content` | `response.output_text.delta` | `choices[].message.content` or `candidates[].content.parts[].text` |
| Finish | `finish_reason` | `response.completed` / `response.incomplete` | `finish_reason` or `finishReason` |
| Usage | `prompt_tokens` / `completion_tokens` | `input_tokens` / `output_tokens` | either vocabulary |

All four wire modules emit the same event vocabulary — `text-delta`, `reasoning-delta`,
`tool-start`, `tool-delta`, `tool-end`, `usage`, `finish` — so `ChunkAssembler` never
branches on protocol.

Chat usage also reads `completion_tokens_details.reasoning_tokens` and
`prompt_tokens_details.cached_tokens`; Responses reads `output_tokens_details` and
`input_tokens_details`. Both map to `reasoningTokens` and `cacheReadTokens`. Gemini reads
`thoughtsTokenCount` and `cachedContentTokenCount` for the same two fields.

### The Bedrock route is Chat Completions with a model path

`hku-qwen` (`api: bedrock-completions`) speaks the same request and reply format as
`hku-chat`. Three differences live in `lib/wire/bedrock.js` and `endpointFor()`:

1. **The deployment is in the path.** `endpointFor()` builds
   `<baseURL>/model/<model-id>/chat/completions`, because the AWS Bedrock façade routes on
   the model id. The id is percent-encoded, since the settings page lets a user type any
   string.
2. **`stop` is dropped.** The façade answers `500 Internal server error` for a body that
   carries `stop`, while it accepts `temperature`, `top_p`, `max_tokens`, `tools` and
   `stream`. The adapter therefore never forwards the harness's stop sequences.
3. **`stream_options` is not sent.** Usage already arrives in the final chunk, and the field
   is not part of the published schema.

Everything else is shared: `parseBedrockStream` delegates to `parseChatStream`, so tool-call
deltas, a `reasoning_content` delta (if a deployment ever sends one), usage and `[DONE]`
behave exactly as on `hku-chat`. The route declares no reasoning levels because the façade
returns no trace for the shipped Qwen deployments.

### The Gemini protocol is the narrow one

The Developer Portal publishes exactly one operation here — `POST /chat/completions` — with
a body of `{ model, messages: [{ role, content }] }`, where `content` is a **string**.
`Stream Generate Content` is listed as a separate operation, so this route asks for a single
JSON document (`accept: application/json`) and never sends `stream`.

Three consequences shape `lib/wire/gemini.js`:

1. **No function calling.** The policy answers `400 Only the url_context tool is currently
   available in the ITS offering, and it must be the only entry in the tools array.` for any
   other `tools` value — including `[]`. The harness tool set is therefore never projected,
   which is why `toGeminiMessages` folds tool calls and tool results into plain text.
2. **The reply envelope is not guaranteed.** The service is a Vertex deployment behind an
   Azure API Management policy, so a reply may be an OpenAI `chat.completion` or a Vertex
   `candidates` document. The parser accepts both, plus the batched array a Vertex stream
   returns, and sniffs for `data:` framing in case the content type lies.
3. **Refusals are failures.** A `promptFeedback.blockReason` with no text raises
   `CONTENT_FILTERED` instead of an empty completion, because `EMPTY_RESPONSE` is retryable
   and retrying a refused prompt only burns credits.

`lib/sse.js` handles framing only: it joins multi-line `data:` fields, ignores comments
and other fields, tolerates CRLF, flushes a trailing unterminated event, and cancels the
reader in `finally`. `[DONE]` is interpreted by the wire modules, not by the reader.

---

## 8. Module by module

### `lib/config.js`

```js
Config = Schema.object({
  enabled:   Schema.boolean().default(true).volatile(),
  providers: Schema.dict(providerSchema).default(DEFAULT_PROVIDERS).volatile(),
})
```

`normalizeRoutes(raw)` is deliberately forgiving, so a half-written draft cannot take the
plugin down. The stored `providers` object is an **overlay on the shipped catalogue**: a
shipped id it does not mention is added with its catalogue endpoint, protocol, label and
models, so a profile written before a route shipped gains it without a config reset. A stored
id overrides the catalogue; a custom id still needs its own endpoint and appends after the
shipped routes. Rules, in order:

1. non-object `providers` → `{}`;
2. a route with no non-empty `baseURL` is **dropped**, not defaulted — unless its id is one
   this plugin ships, in which case the shipped endpoint, protocol and label are used, so a
   settings write that replaced a route object instead of merging into it cannot take the
   route down;
3. trailing slashes are trimmed from `baseURL`;
4. an `api` outside `API_KINDS` (`openai-responses`, `openai-completions`,
   `gemini-completions`, `bedrock-completions`) falls back to `openai-responses`.
   `providerSchema.api` deliberately carries **no** schema default: the schema runs before
   this function, so a default there would overwrite the protocol a shipped route declares
   in rule 2 and send `hku-gemini` or `hku-qwen` to `/responses`. Keep the fallback here,
   not in the schema.
5. models require a non-empty `id`; `contextWindow`/`maxTokens` fall back to 128000/16000
   when not positive; `input` defaults to `['text']`; a shipped route whose stored object has
   no `models` key is repaired from the catalogue, while an explicit empty list stays empty;
6. `reasoningEfforts` accepts `{ level: wire }`, `['level']` or `false` and normalizes to a
   map; `defaultReasoningEffort` defaults to `''`;
7. `enabled` is `true` unless explicitly `false`;
8. `apiKeyEnv` defaults to `HKU_OPENAI_API_KEY`; `apiKeyEnvs` is trimmed, deduped and must
   not contain the primary; `keyRefs` is `[apiKeyEnv, ...apiKeyEnvs]`;
9. `headers` keeps only string values;
10. `urlContext` is `true` only when the stored value is literally `true`; it is meaningful
    only on a `gemini-completions` route.

### `lib/models.js`

The shipped catalogue plus `EFFORT_ORDER` and `EFFORT_LABEL`. Five helper shapes — plain,
OpenAI-reasoning, DeepSeek-reasoning, Gemini and Qwen — keep the list readable. Model ids
come from the HKU developer playbook, the Developer Portal API reference and live probing;
every shipped model declares `input: ['text']`.

Context windows are per model, transcribed from the GenAI app's **Model Information** panel
(Text Models), which publishes one row per model with provider, developer, type, file
support, context window and quota. The panel does not cover the Qwen family, so those rows
come from the Amazon Bedrock model cards. Capacity is grouped by family, so the catalogue
uses per-family constants instead of one gateway-wide default:

| Panel label | Constant | Applied to |
|---|---|---|
| 128k | `CONTEXT_128K` (128000) | DeepSeek V3.2; `o4-mini`, which the panel omits |
| 400k | `CONTEXT_400K` (400000) | GPT-5 nano, GPT-5 mini, GPT-5.1, GPT-5.3 codex |
| 1M | `CONTEXT_1M` (1048576) | GPT-4.1 family, GPT-5.4, GPT-5.5, GPT-6 family, DeepSeek V4 family, Kimi K3.1 Pro, every Gemini deployment |
| 32K | `CONTEXT_32K` (32768) | Qwen3 32B; the panel lists no Qwen capacity, so this comes from the Bedrock model card |
| 256K | `CONTEXT_256K` (262144) | Every other Qwen deployment, again from its Bedrock model card |

The panel lists no output ceiling, so `maxTokens` stays per protocol: `OUTPUT_16K` on the
OpenAI-compatible prefixes and `OUTPUT_64K` on Gemini. Bedrock's model cards do publish one,
so the Qwen entries use `OUTPUT_8K` (Qwen3 32B, 235B A22B, Next 80B, VL 235B) or
`OUTPUT_16K` (the three Coder deployments). Because `entry()` takes the context window as an
argument, a new model cannot silently inherit the wrong capacity.

These numbers are the **defaults** the settings page offers, not a ceiling on what a profile
may declare: every one of them is editable per model, and `npm run defaults` mirrors the
table into `client.js` (see “Capacities are defaults, not limits” below).

Ordering is meaningful: the first enabled model of a route is what `hku_llm_status` tests
when no model is named — which is why `hku-gemini` starts at `gemini-2.5-flash`, the
cheapest deployment, rather than at the flagship.

### `lib/convert.js`

`toChatMessages` / `toResponsesInput` / `toGeminiMessages` map the harness history:

| Harness role | Chat Completions | Responses | Gemini |
|---|---|---|---|
| `system`, `developer` | `role: 'system'` | `role: 'system'` / `'developer'`, `input_text` | `role: 'system'` |
| `user` | `role: 'user'` | `role: 'user'`, `input_text` | `role: 'user'` |
| `assistant` text | `content` string | `output_text` item | `content` string |
| `assistant` tool call | `tool_calls[]` | `function_call` item | dropped: the route cannot replay one |
| `tool` result | `role: 'tool'`, `tool_call_id` | `function_call_output` | folded into a `user` message |

Blocks with type `reasoning`, `tool-addition` and `tool-removal` carry no wire meaning and
are skipped. Anything else — notably `image` or `file` — throws `UNSUPPORTED_CONTENT`
instead of being silently dropped. The active tool set arrives separately in
`options.tools`; tools flagged `deferLoading` are not sent.

Gemini additionally needs two normalizations that its own API enforces:

- a `tool` result has no role of its own, so it becomes a `user` message that starts with
  `Tool result (<id>):`;
- two consecutive messages of the same role are a 400 on Vertex, so adjacent messages are
  merged into one, joined by a blank line.

### `lib/wire/gemini.js`

`buildGeminiBody({ model, options, maxTokens, route })` emits `{ model, messages }` and
nothing else, because the published schema has no place for `stream`, `max_tokens`,
`temperature` or `reasoning_effort`, and this gateway refuses what it does not model rather
than ignoring it. `route.urlContext` adds the service's one tool as
`tools: [{ url_context: {} }]`.

`parseGeminiStream(body, { contentType })` reads a JSON body, an SSE stream, a batched array
or a mislabelled body, and emits the shared event vocabulary. `eventsOf(value, state)` is
the whole decoder: it accepts the OpenAI envelope (`choices[].message` /
`choices[].delta`) and the Vertex envelope (`candidates[].content.parts[]`), treats
`part.thought` as reasoning, and reads usage from either vocabulary. Terminal handling
turns a prompt-level block into `CONTENT_FILTERED`, an empty body into `EMPTY_RESPONSE`, and
a body that parses as neither JSON nor SSE into `SERVER`.

### `lib/errors.js`

`CODE_BY_STATUS` maps 400/401/403/404/408/409/413/422/429; `5xx` becomes `SERVER`.
Two HKU-specific heuristics run first:

- **Oversize.** `400` + a body matching `/token balance/i` + a payload above ~1.5 MB →
  `CONTEXT_WINDOW_EXCEEDED`, with the actual MiB in the message and advice to compact.
- **Quota.** `400` + `/insufficient token|token balance/i` on a normal-sized body →
  `QUOTA`, pointing at the balance page.

Messages are composed as `HKU <route> / <model> request failed: HTTP <status> — <detail>`,
then `activityId` when present, then a size hint, then a route-specific hint (`404` names
the URL, `AUTH` names `apiKeyEnv`). `status` and `providerRetryAfterMs` are attached when
known; both assignments are guarded because an error object may be frozen.

### `lib/metadata.js`

`toModelInfo` (provider, id, name, modalities) and `toResolvedModelInfo` (adds context
window, default max tokens, reasoning efforts and default effort). `resolveEffortWire`
returns the exact string to send, or `undefined` — and `undefined` means "send nothing",
which leaves the gateway default in place.

### `lib/status-tool.js`

One tool with two actions. `status` reports routes, endpoints, enabled/disabled models and
per-reference credential state (`configured` / `missing` / `unknown`), plus whether the
adapter is registered and whether the settings rows are visible. `test` runs
`adapter.probe` — a 32-token call asking for `ok` — and returns text, latency and usage, or
the mapped failure.

The tool is the plugin's own health check and the fastest way to verify a change end to
end without browser control.

### `index.js`

Owns the wiring and nothing else: build the adapter with a credential resolver, sync the
adapter registration with `enabled`, declare providers to Settings, register the tool, and
dispose all three on teardown. Registration failures are logged and tolerated — a bad
settings entry must not take the plugin down.

---

## 9. The Client half

`client.js` is not imported; it is **loaded** by the Host's module table:

```js
window.__ModuleLoader__.load({
  id: 'dsh-hku-llm',
  factory(require) {
    const React = require('react')
    // ...register the section, return { inject: ['slots'], apply(ctx) { ... } }
  },
})
```

Consequences:

- no `import` statements and no bundler output — the browser runs this file as written;
- `react` is resolved through `require`, everything else through Host services;
- the module graph is composed **at boot**, which is why installing the plugin needs one
  DSH restart before the section appears.

### The slot

```js
ctx.slots.inject('settings.section', () =>
  ctx.slots.register({
    name: 'settings.section',
    id: 'hku-llm',
    order: 25,                     // between Agent presets and Plugin Market
    label: () => translate('nav'),
    inject: () => ({ controller, t: translate }),
  }, HkuSection),
)
```

### Remote access

Every Remote namespace is resolved per call through `ctx.get`, the guard-free optional
accessor:

```js
const remote = ctx.get('remote')            // container
remote.settings.describe()                  // namespaces, revisions, values
remote.settings.update(ns, patch, revision) // merge fields into one namespace
remote.settings.mutate(ns, ops, revision)   // serialized path writes
remote.credentials.describe(refs)           // configured state, not values
remote.credentials.set(ref, value)          // write-only
remote.credentials.unset(ref)
```

Never read `ctx.remote` as a property: Cordis throws
`cannot get property "remote" without inject`, and `test/client.test.js` deliberately
defines a throwing getter to catch a regression.

Remote results are either `{ ok, value }`, `{ ok: false, error }` or a plain value;
`unwrap()` normalizes all three.

### The controller

```js
controller.load()             // -> { available, writable, enabled, routes, keys }
controller.save(desired)      // -> boolean: did anything change
controller.setKey(ref, value)
controller.clearKey(ref)
```

`load` finds the `hku-llm` namespace, keeps its `revision`, derives key references from
`apiKeyEnv` + `apiKeyEnvs`, asks `credentials.describe` for their state, and marks a slot
`removable` only when it comes from `apiKeyEnvs`. A missing namespace means the plugin is
not installed in this profile; the page renders an explanation instead of an error.

`save` **diffs** the desired state against the last load and emits one partial
`settings.update` patch containing only real changes:

| Change | Patch |
|---|---|
| enable switch | `{ enabled }` |
| route display name | `{ providers: { id: { displayName } } }` |
| endpoint (after unlocking it) | `{ providers: { id: { baseURL } } }` |
| model toggle, or any add / remove / edit in the catalogue | `{ providers: { id: { models } } }` with the whole array |
| key slots | `{ providers: { id: { apiKeyEnvs } } }` |
| repairing a partial route object | `{ providers: { id: { displayName, baseURL, api, apiKeyEnv } } }`, only for the fields the profile lacks |

No changes means no `update` call and `false`. After a successful write the controller
adopts the written state locally, so a second save diffs against what is stored rather
than against the snapshot the page opened with. `revision` is carried between calls; a
stale revision fails the write rather than clobbering another editor.

The write is `update`, not `mutate`. A `mutate` `set` op fills missing parent nodes from
the schema defaults, so the first edit of one route would materialize the shipped
catalogue of every untouched route into the profile, freezing it against later plugin
releases. `update` merges the patch into the user layer instead, so only the fields the
user changed are stored.

### The catalogue editor

The Routes section keeps an editable draft of every route: `displayName`, `baseURL`,
`extraRefs`, and the complete `models` array in display order. Each model row carries the
gateway id, the picker label, the capacities, the input modalities, the reasoning levels
as one `level` / `level=wire` line, and the `enabled` flag.

Three rules keep the diff honest:

1. **One normalizer on both sides.** `normalizeModel()` fills schema defaults and keeps
   unknown fields; `load` stores the normalized form as `raw`, and `composeModel()` feeds
   the draft through the same normalizer. A model the user never opened therefore compares
   equal to what is stored and is not restated into the user layer.
2. **The whole array is the unit of change.** Adding, removing, renaming and retuning all
   write `models` in one patch, so the array order the page shows is the order stored,
   and a half-written row can never land as a partial array edit.
3. **Drafts win over reloads.** `dirty` guards `adopt()`, so a key write that reloads the
   page cannot discard a model the user just typed. A successful save clears `dirty`
   before the reload, which adopts the stored state.

Validation runs before any write, because the settings service only checks volatility, not
values: ids must be non-empty and unique within a route, capacities must be whole positive
numbers (blank means the catalogue default), and a default reasoning level must exist in
that model's `reasoningEfforts`. A refused draft leaves the page editable with one readable
notice instead of writing an invalid configuration. Key-slot actions validate too, because
they persist the open catalogue draft alongside the new reference.

Model ids are never renamed for the user; changing one is a real gateway-id change. Route
ids stay fixed even when the display name changes, because the id is the settings key and
the stem of every credential reference.

### Capacities are defaults, not limits

`lib/models.js` declares what the Model Information panel publishes; the page treats those
numbers as **defaults** and keeps whatever the user types:

- a retuned row shows `capacityDefault` (`Documented default: {contextWindow} context,
  {maxTokens} output tokens.`) next to a **Use default** action, which writes the shipped
  numbers back into the draft — an edit like any other, saved with the next **Save changes**;
- a row added with **Add model** follows the documented capacity of the id being typed
  until one of the two capacity fields is edited, tracked by `capacityTouched` on the draft
  (a draft-only field, so `composeModel()` never writes it);
- an id the catalogue does not know falls back to 128000 / 16000.

The page cannot read `lib/models.js` — it runs in the browser, with no import and no
bundler — so both tables live in marked blocks in `client.js`:

```
// <capacity-defaults>
const DOCUMENTED_CAPACITY = { 'gpt-5.4': [1048576, 16000], ... }
// </capacity-defaults>

// <route-defaults>
const DECLARED_ROUTES = { 'hku-gemini': { displayName, baseURL, api, apiKeyEnv }, ... }
// </route-defaults>
```

`scripts/sync-client-defaults.mjs` writes both blocks from `DEFAULT_PROVIDERS`, and
`npm run check` runs it with `--check`, so the copies cannot drift from the catalogue. Change
a capacity in `lib/models.js`, run `npm run defaults`, commit both.

The blocks are compared byte for byte, so `.gitattributes` checks every text file out with
LF — a Windows checkout would otherwise turn `client.js` into CRLF and fail the check on
content that never changed. The generator also reads and writes the file's existing line
ending, so an older CRLF checkout still passes and `npm run defaults` does not mix endings.

### Endpoints are locked by default

Every route card shows its endpoint, but the input is `readOnly` with a padlock button
(`lockIcon()`, inline SVG) until that button is clicked. The lock is deliberate: the field is
the one thing on the page that silently breaks every request when mistyped, so it needs a
second, explicit act.

- unlocking makes the input editable and shows `endpointUnlockedHint`; the value is stored by
  **Save changes** like any other edit;
- re-locking without saving discards the edit (`toggleLock()` restores the stored value), so
  the lock protects the stored URL rather than staging a new one;
- `validationProblem()` refuses a non-empty definition that is not a full `http(s)` URL;
- every successful write re-locks every route, because `clearDirty()` also resets the
  `unlocked` map.

### The model checkbox writes immediately

Clicking a model checkbox is a complete action, not a draft: it calls `setModelEnabled`,
which validates, replaces that route's `models` array and writes it in one `settings.update`,
then reloads. There is no **Save changes** step for a toggle.

Two consequences are deliberate:

- the endpoint is sent **as stored** (`desired({ models, baseURL })` pins `baseURL` to the
  loaded value), so an endpoint that happens to be unlocked for editing is not persisted
  half-typed by the click;
- the write is the whole `models` array — the only unit the profile stores — so the click is
  refused with a notice while the draft is invalid (for example an added row without an id).

### Partial route objects are hydrated and repaired

The settings service merges a patch into the user layer per route, so writing
`{ providers: { 'hku-gemini': { models } } }` replaces that route's stored object. A page
revision that wrote only `models` therefore left routes with no endpoint, and the route
disappeared from the picker.

Both halves now defend against it:

- `describeRoutes()` hydrates `displayName`, `baseURL`, `api` and `apiKeyEnv` from
  `DECLARED_ROUTES` for a shipped id, and keeps the raw values in `route.stored`;
- `save()` diffs against `route.stored`, so the next write puts the missing fields back and
  an untouched route still writes nothing;
- `normalizeRoutes()` on the Host side applies the same fallback, so the plugin serves the
  route again before anyone opens Settings.

### A newly shipped route appears without a config reset

`DECLARED_ROUTES` carries each shipped route's models, and `describeRoutes()` appends the
shipped ids the profile does not store (stored routes keep their order). That is what makes a
route added by a plugin upgrade visible in Settings even though the profile's `providers`
object predates it. The merged row compares against the catalogue baseline, so opening and
saving the page writes nothing; the first edit of that route writes its full model list along
with the edited field, because a metadata-only patch would store the route with no models.
The Host's `normalizeRoutes()` applies the same overlay, so the route is already served and
selectable before Settings is opened.

### Copy and locale

`COPY.en` / `COPY.zh` in `client.js` are the page strings. `locale/en.json` and
`locale/zh.json` carry only the plugin metadata (`meta.title`, `meta.description`) read by
plugin surfaces. Adding a language means adding both: a copy table and a locale file.

### UI conventions

- Inline styles only, using the `--dsw-alias-*` custom properties.
- The key input is a write-only password field; a saved value is never displayed.
- Every action goes through `run()`, which sets `busy`, reloads, and shows one notice.
- Disabled states follow `snapshot.writable`, so a read-only deployment renders a
  read-only page.

---

## 10. Testing

Everything runs outside DSH and needs no credential except `smoke`. The suites are plain
Vitest files under `test/`, so a failure names the file, the test, and the expected value.

| Suite | Proves | Cannot prove |
|---|---|---|
| `package.test.js` | the published artefact: every `exports` and `files` target exists, `lib/` is wholly shipped, the browser half has no top-level import, the locales share their keys, every module is reachable from `index.js`, README links resolve, and every suite is documented and wired into `npm test` and CI | that `npm pack` selects the right files |
| `plugin.test.js` | module graph loads; schema produces the four routes; adapter and directory registrations receive the expected arguments; status tool answers; the Qwen capacities match the Bedrock model cards; teardown releases everything; no error logs; `BUILD` matches the manifest version | real seam behavior |
| `errors.test.js` | failure mapping (401/404/429/5xx/plain-text/nested bodies), oversize vs quota heuristics, config normalization, catalogue merge for older profiles, partial-route repair, key-pool normalization | a real gateway |
| `sse.test.js` | event framing: one payload per blank line, multi-line data, CRLF, comments, frames split across reads, byte-split UTF-8, an unterminated tail, and reader cancellation | gateway framing quirks |
| `chunks.test.js` | the `StreamChunk` contract: sequential block indices, one open text or reasoning block, the tool-call lifecycle, a forced close on finish, the `{}` arguments default | how the seam consumes the sequence |
| `convert.test.js` | history translation for all three message shapes, tool calls and results, Gemini folding and adjacent merging, tool filtering, and the image/file refusal | how the harness assembles history |
| `wire-chat.test.js` | the Chat Completions request body and reply parser: finish mapping, usage detail, in-band errors | a live gateway |
| `wire-bedrock.test.js` | the Bedrock Qwen body drops `stop` and `stream_options`, keeps tools and the model id, and parses the façade's chunk stream, including Bedrock tool-use ids | a live gateway |
| `wire-responses.test.js` | the Responses request body and reply parser: `response.*` events, truncation, failure events | a live gateway |
| `wire-gemini.test.js` | Gemini protocol: the body carries only documented fields, every reply envelope parses, refusals are classified, one request dispatches through the real adapter | a live gateway |
| `adapter.test.js` | route and model gates, non-auth statuses are not retried, a 401 body that echoes the key is redacted, header precedence, fetch and mid-stream abort, empty answers, rotation order and TTLs | a broken network |
| `pool.test.js` | stubbed gateway: failover order, rotation cursor, disabled-model refusal, missing-credential refusal | network behavior |
| `client.test.js` | loader contract, slot registration and order, controller load/diff/save, catalogue add/remove/edit operations, documented-capacity defaults and their restore action, checkbox auto-save, endpoint lock/unlock, partial-route hydration and repair, missing shipped routes appearing and persisting on first edit, credential writes, guarded-service trap, initial render | a real browser |
| `smoke.mjs` | live text, reasoning, tool call, multi-turn tool history, unknown-model guard; the Responses, Gemini and Qwen routes with `--all`; Qwen alone with `--qwen` | failure paths that need a broken gateway |

Run them directly or through the manifest:

```bash
npx vitest run                        # every suite, once
npx vitest run test/sse.test.js       # one suite
npx vitest                            # watch mode
npm run defaults       # refresh client.js after editing lib/models.js
npm run check          # stubs + capacity sync + every suite (what CI runs)
```

`npm test` mounts the Host stubs first through `pretest`; a directly invoked `npx vitest` needs
`npm run stubs` once in a bare checkout. Vitest 5 itself needs Node 22.12 or newer, which is a
development-only constraint — the published plugin runs on any Node 22, because Vitest is not a
runtime dependency.

### How the fake gateway works

`pool.test.js` replaces `globalThis.fetch` with a function that inspects the `api-key`
header. The first key answers `401` with the gateway's real body, the second answers a
minimal SSE stream. That is enough to assert attempt order, cursor advance, and that the
stream text survived. Copy that shape for any new failover rule; restore the global in
`afterEach`, or the next test answers from the previous gateway.

### How the Client is exercised

`client.test.js` sets `globalThis.window.__ModuleLoader__.load` to capture the module
spec, calls the factory with a React stub, then drives the controller against a fake
Remote. The React stub only implements what one render needs — do not grow it into a
renderer; assert on the controller and on the tree instead.

### Continuous integration

`.github/workflows/ci.yml` runs the same suites on every push to `main` and on every pull
request, so a green local `npm run check` and a green CI run mean the same thing.

| Job | Runner | What it runs |
|---|---|---|
| `offline` | Ubuntu with Node 22 and 24; Windows with Node 22 | `npm install`, then `npm run check`; the Ubuntu/Node 22 run also does `npm pack --dry-run` and reads the file list |

Only `@deepseek-ai/schemastery` and Vitest are installed: the two Host peers stay optional and
the suites mount `dev/host-stubs` themselves, so CI needs no DeepSeek Harness install and no
credential. The Windows job is deliberate — `scripts/link-stubs.mjs` takes a different path
there (a junction, with a plain copy as fallback), every suite loads `lib/` with native
path separators, and Vitest runs on worker threads rather than forked processes.

CI proves the plugin works, not that the gateway answers: it holds no `HKU_TEST_KEY` and never
calls HKU, so a pull request from a fork runs the same thing as a push to `main`. The live wire
matrix is a manual, local step before a release, run with your own key:

```bash
HKU_TEST_KEY=… node scripts/smoke.mjs --all   # PowerShell: $env:HKU_TEST_KEY = '…'
HKU_TEST_KEY=… node scripts/smoke.mjs --qwen  # only the AWS Bedrock Qwen route
```

If you add a suite, name it `test/<name>.test.js`: the `include` glob in `vitest.config.js`
picks it up, CI runs it through `npm run check`, and `package.test.js` fails while
`DEVELOPMENT.md` does not list it.

---

## 11. Recipes

### Add a model from the settings page

No code: open **Settings → HKU GenAI**, press **Add model** on a route, and fill the
gateway id at minimum. Expand the row for the label, capacities, input types and reasoning
levels, then press **Save changes**. The write is `set ['providers', id, 'models']`; it
lands in the profile patch and never edits `lib/models.js`, so the shipped catalogue
remains the default for a fresh profile.

### Add a model to a shipped route

1. Add an entry in `lib/models.js` (`entry` / `reasoningEntry` / `deepseekEntry` / `geminiEntry`).
2. Give it a real `contextWindow`, `maxTokens`, and `input: ['text']` while images are not
   projected; add `reasoningEfforts` only if the gateway accepts `reasoning_effort`/
   `reasoning.effort` for that model.
3. If it should be on by default, do nothing — `enabled` defaults to true. Otherwise set
   `enabled: false` so it ships hidden behind a toggle.
4. Update the catalogue tables in `README.md`.
5. `npx vitest run test/pool.test.js` (it asserts a few ids), then `smoke` with the model.

### Add a vendor route

No code: edit the profile configuration. Point `baseURL` at any OpenAI-compatible prefix,
choose `api`, and list models. The adapter appends the protocol path. Document it in the
README only if it is worth supporting.

### Add a protocol

`lib/wire/<protocol>.js` exports `build<Protocol>Body({ model, options, maxTokens, route })`
and `parse<Protocol>Stream(body, { contentType })`; the latter yields the event vocabulary
from section 7. Then four touch points:

1. one entry each in `PATH_BY_API`, `BODY_BY_API` and `STREAM_BY_API` in `lib/adapter.js`;
   a protocol that selects the deployment in the path also needs a branch in `endpointFor()`,
   the way `bedrock-completions` has one;
2. the `api` union in `lib/config.js` **and** the `API_KINDS` set in `normalizeRoutes`
   (a value missing from the set silently falls back to `openai-responses`);
3. the `API_LABEL` map in `client.js`, so the route card shows a readable chip;
4. a suite under `test/` and a live case in `smoke.mjs`.

If the gateway can stream, send `accept: text/event-stream`; otherwise ask for the document
you actually want and let the parser sniff. Never send a field the published schema lacks:
this gateway validates a body before it answers (an unmodelled `tools` value is a 400), so
an undocumented field risks failing the whole route for no gain.

### Change the rotation or rejection policy

All of it lives in `lib/adapter.js`: `cursorOf`, `orderKeys`, `markRejected`, `clearRejected`.
The offline proof is `test/pool.test.js` — extend it before changing behavior, and keep the
"fail over only before output" property.

### Add a settings field

1. `lib/config.js`: add the field to `modelSchema` or `providerSchema` with a default —
   except for a field the catalogue in `lib/models.js` already declares per route
   (`api`, `baseURL`, `displayName`). A schema default is applied before `normalizeRoutes`
   runs, so it silently wins over the catalogue value; leave those three without one and let
   `normalizeRoutes` supply the fallback.
2. `normalizeRoutes()`: validate and default it for the runtime table.
3. `client.js`: read it in `load()`, render it in `HkuSection`, include it in `desired()`.
4. `controller.save()`: append one diff operation when it changed.
5. `test/client.test.js`: assert the operation; `test/plugin.test.js` if the
   registration shape changed.

### Add an error mapping

`lib/errors.js` first (status map or a heuristic), then `test/errors.test.js` with the exact
body and size that reproduces it. Keep the message actionable: what happened, and the one
thing the reader can do.

---

## 12. Packaging and release

### The manifest contract

| Field | Value | Why it matters |
|---|---|---|
| `name` | `dsh-hku-llm` | package name; also the `name` in `cordis.patch.yml` |
| `version` | `1.7.0` | must match `BUILD` in `client.js`; `test/plugin.test.js` enforces it |
| `private` | absent | the package is published; a stray `true` blocks `npm publish` |
| `type` | `module` | everything is ESM |
| `license`, `author`, `homepage`, `repository`, `bugs` | MIT, contributors, the GitHub URL | what the npm listing links to; relative README images resolve against `repository` |
| `publishConfig.access` | `public` | explicit for the first publish |
| `exports` | `.`, `./client`, `./locale/*.json`, `./icon`, `./package.json` | how the Host and the browser find each half |
| `files` | `index.js`, `client.js`, `lib/**`, `cordis.patch.yml`, `locale`, `icon.svg`, `LICENSE`, `README.md`, `README-zh-CN.md`, `README-zh-TW.md`, `DEVELOPMENT.md`, `docs/**/*.svg` | what a pack ships; `dev/`, `scripts/` and `test/` stay out |
| `peerDependencies` | `@deepseek-ai/dsh-llm`, `@deepseek-ai/dsh-tools` (≥ 0.2.0) | provided by the Host |
| `peerDependenciesMeta` | both `optional: true` | no package manager installs them, and a plain `npm install` of this package never resolves the Host's prerelease versions |
| `dependencies` | `@deepseek-ai/schemastery` | the only package the plugin resolves itself |
| `scripts.prepublishOnly` | `npm run check` | `npm publish` refuses to ship a red tree |
| `dsh.bundle.patch` | `./cordis.patch.yml` | how `install_bundle` inserts the row |
| `dsh.client` | `platform: web`, `immediately: true`, three client injects | how the browser half boots |
| `engines` | `node >= 22` | top-level await and modern fs helpers in the scripts |

### The bundle patch

```yaml
- insert:
    - id: hku-llm
      name: dsh-hku-llm
```

`id` must equal `export const name` — it is the settings namespace the page writes to. If
the two drift, the page renders "not active in this profile" while the Host half runs.

### Which README npm publishes

npm builds the package page from a `{README,README.*}` glob and takes the **first** match, and
that glob returns those names in reverse alphabetical order. A `README.zh-TW.md` would
therefore win over `README.md`, and the npm page would open in Traditional Chinese. The
translations are named with a hyphen (`README-zh-CN.md`, `README-zh-TW.md`) because that
pattern does not match `README.*`. Keep that shape: renaming them back silently changes which
document the package page shows.

### Bumping the version

Two files, one commit:

- `package.json` → `version`
- `client.js` → `const BUILD`

`BUILD` is printed next to the page title; it is how a screenshot identifies which module
build is actually loaded. A stale `BUILD` makes bug reports ambiguous.

### Release checklist

1. `npm run check` — every suite green. `prepublishOnly` runs the same command, so a red
   tree cannot be published.
2. `HKU_TEST_KEY=… node scripts/smoke.mjs --all` — every route, including the
   multi-turn tool history cases, the Gemini text cases and the Qwen text/tool/history
   cases. Use `--qwen` when only the Bedrock route changed and budget is tight.
3. Bump `version` and `BUILD` (the plugin check fails when they disagree); update the
   catalogue tables if models changed. The npm badge reads the published version, so no
   README edit is needed for a version bump.
4. `npm pack --dry-run` — read the file list: two halves, `lib/**`, the patch, locale, icon,
   the docs, and nothing from `dev/`, `scripts/` or `node_modules/`.
5. `npm publish` (add `--dry-run` first if you want the full report without uploading), then
   install the published spec into a clean profile (`plugin_manager
   action=install_bundle target=dsh-hku-llm`), restart DSH, confirm the section appears and
   `hku_llm_status` reports every route.
6. Toggle a model off, save, and confirm it disappears from the picker.
7. Add a second key slot, save, and confirm `apiKeyEnvs` reached the configuration.
8. Confirm the packed tree contains no `.credentials.yaml`, no `.env` and no captured
   session log — `node_modules/` is ignored, and `files` keeps the rest out.
9. Tag the release; attach a screenshot of the settings page if the UI changed.

---

## 13. Conventions

- **ESM, no build step.** If a change needs a bundler, it probably belongs in the Host.
- **No new runtime dependencies** beyond schemastery. Peer packages come from the Host.
- **Never log or persist a key.** References (`HKU_OPENAI_API_KEY`) are fine; values are
  not. Error text passes through `redactSecrets` before it leaves the adapter.
- **Comment the why.** The code is short; the non-obvious parts are gateway quirks,
  protocol differences and seam behavior.
- **Style:** two spaces, single quotes, no semicolons, trailing commas, arrow functions for
  callbacks. Match the file you are editing.
- **Keep the README honest.** Model tables, error tables and limits are user-facing claims;
  update them in the same change as the code.

---

## 14. Debugging

### Log lines to look for

| Message | Meaning |
|---|---|
| `hku-llm: registered routes …` | adapter registered for those ids |
| `hku-llm: routes withdrawn by configuration` | `enabled` is false, or no usable route remains |
| `hku-llm: credential <ref> was rejected with <status>; trying the next configured key` | failover happened |
| `hku-llm: could not resolve credential <ref> (…)` | credential seam failed for that reference |
| `hku-llm: could not register …` | seam call failed; the rest of the plugin still runs |

### Reproduce a failure without HKU

Stub `globalThis.fetch` exactly as `test/pool.test.js` does: return a `Response` with the
gateway's body and status. That covers 401, 404, 429, 5xx, the oversize 400 and the quota
400 without touching the network.

### Common failures

| Symptom | Cause | Fix |
|---|---|---|
| `ERR_MODULE_NOT_FOUND: @deepseek-ai/dsh-llm` | peers not resolvable | `npm run stubs` |
| Settings page missing after install | client graph composed at boot | restart DSH |
| `cannot get property "remote" without inject` | guarded access | use `ctx.get('remote')` |
| Page says the plugin is not active | namespace/id mismatch, or plugin not installed | `export const name` must be `hku-llm` |
| Adapter never registers | `enabled: false`, or every route was dropped | a route needs a non-empty `baseURL` |
| `UNKNOWN_MODEL` for a valid id | model toggled off | re-enable it, or check `modelOf` |
| `400 … Only the url_context tool` on `hku-gemini` | a body carried `tools` | the Gemini route projects no function definitions; check `api: gemini-completions` |
| `CONTENT_FILTERED` on `hku-gemini` | the service refused the prompt | rephrase it, or switch to another route |
| `smoke` exits 2 | `HKU_TEST_KEY` unset | export a Developer Portal key |
| Stub drift after a Host update | `dev/host-stubs` models an old seam | update the stubs and the suites together |

---

## 15. Known gaps

- **No image input.** Models declare `input: ['text']`; the harness substitutes
  placeholders. That includes Qwen3 VL, whose Bedrock deployment accepts images but receives
  none through this adapter. Projecting images would need a `convert.js` branch and a model
  capability flag.
- **No function calling on `hku-gemini`.** The gateway refuses every `tools` entry except
  its own `url_context`, so an agent session on that route cannot call tools. Opt in to
  `urlContext` on the route when you want Gemini to fetch URLs itself.
- **No token streaming on `hku-gemini`.** The operation is documented as a single
  response, so the answer arrives in one chunk after the whole completion. The parser would
  accept an SSE reply if the gateway ever sent one.
- **No stop sequences on `hku-qwen`.** The AWS Bedrock façade answers `500 Internal server
  error` when a body carries `stop`, so the adapter drops the field instead of failing the
  turn. A model stops on its own, hits the output cap, or is steered by the prompt.
- **No reasoning levels on `hku-qwen`.** The façade accepts `reasoning_effort` but returns no
  trace for the shipped deployments, so the catalogue declares no levels. The parser would
  surface a `reasoning_content` delta if one ever arrived.
- **Context windows are documented defaults, not live limits.** The Model Information panel
  advertises a context window per family (see `lib/models.js`) and no output ceiling, so the
  OpenAI-compatible and Gemini caps keep the per-protocol guess (16k, or 64k on Gemini). The
  Qwen entries use the Amazon Bedrock model cards instead, which publish both numbers.
  Retune a model on the settings page if the gateway caps lower.
- **Z.ai's GLM-5.2 is not shipped.** It has no verified Chat-Completions or Responses prefix
  on this gateway, so the catalogue omits it even though the panel lists a capacity.
- **The Gemini success path is fixture-tested only.** The endpoint, the `api-key` header and
  the documented body were verified live, but no successful reply could be observed at the
  time of writing: the account answered `Insufficient token.` (mapped to `QUOTA`) on every
  route, so the reply parser is proven against both published envelopes rather than a
  captured response.
- **No model discovery.** The gateway exposes no `/models`; the catalogue is configuration.
- **No replay state.** Assistant reasoning is not resent, so reasoning models re-think.
- **No protocol fallback.** A route speaks one protocol; if the Responses upstream is
  intermittent, the answer is to use `hku-chat`, not to retry on another protocol.
- **No per-request timeout** in the adapter; cancellation comes from the caller's signal.
- **Client bundle version is manual.** `BUILD` is not read from `package.json` because the
  browser half has no file-system access; the release checklist keeps them in sync.

---

`dsh-hku-llm` is an independent, unofficial project. It is not affiliated with, endorsed
by, sponsored by, or supported by The University of Hong Kong or any other university or
institution in Hong Kong, and it is not an official HKU plugin. See the
[disclaimer in the README](README.md#disclaimer).
