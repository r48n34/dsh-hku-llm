/**
 * The default HKU route catalogue.
 *
 * Capacities are transcribed from the **Model Information** panel of the GenAI
 * app (`https://genai.hku.hk/` → Model Information → Text Models), which lists
 * one row per model with its provider, developer, type, file support, context
 * window and quota. That panel groups capacity by model family rather than by
 * route, so a single gateway-wide constant would be wrong in both directions:
 *
 * | Provider                           | Developer    | Models                                              | Context |
 * |------------------------------------|--------------|-----------------------------------------------------|---------|
 * | Microsoft Foundry in Azure         | OpenAI       | GPT-4.1 nano, mini, 4.1                             | 1M      |
 * | Microsoft Foundry in Azure         | OpenAI       | GPT-5 nano, mini, 5.1, 5.3 codex                     | 400k    |
 * | Microsoft Foundry in Azure         | OpenAI       | GPT-5.4, 5.5, 6 luna, 6.1 terra, 6.2 sol, 6.2 astra  | 1M      |
 * | Microsoft Foundry in Azure         | DeepSeek     | DeepSeek V3.2                                       | 128k    |
 * | Microsoft Foundry in Azure         | DeepSeek     | DeepSeek V4 Flash, V4 Pro, V4.1 Flash 1017           | 1M      |
 * | Microsoft Foundry in Azure         | Moonshot AI  | Kimi K3.1 Pro                                       | 1M      |
 * | Google Gemini Enterprise platform  | Google       | Gemini 3 Flash, 3.5 Flash, 3.1 Pro, 4 Carbon, 4 Hydrogen | 1M  |
 * | Google Gemini Enterprise platform  | Z.ai         | GLM-5.2                                             | 200k    |
 * | AWS Bedrock                        | Alibaba      | Qwen3 32B, 235B A22B, Next 80B, Coder 30B/480B/Next, VL 235B | 32k / 256k |
 *
 * `1M` is declared as 1048576 tokens (the number the panel's Gemini and OpenAI
 * deployments actually expose), `400k` as 400000, `128k` as 128000. The panel
 * publishes no capacity for the Qwen family, so those entries use the Amazon
 * Bedrock model cards: 32768 for Qwen3 32B and 262144 for the 256K deployments.
 *
 * The panel publishes no output ceiling, so `maxTokens` keeps the historical
 * per-protocol value: 16k on the OpenAI-compatible prefixes, 64k on Gemini.
 * Bedrock's model cards do publish one, so Qwen3 32B, 235B A22B, Next 80B and
 * VL 235B are capped at 8192 and the Coder deployments at 16000.
 *
 * Four endpoint shapes exist on the gateway, so the plugin ships one route for
 * each. The Qwen deployments sit behind the AWS Bedrock façade, which selects
 * the model in the path and speaks Chat Completions. Z.ai's GLM-5.2 remains
 * unshipped: it needs an endpoint this plugin has no verified Chat-Completions
 * or Responses prefix for. `o4-mini` is shipped but unlisted by the panel, so
 * it keeps the 128k floor.
 *
 * Every model declares text-only input: the adapter does not project images, so
 * narrowing the modality lets the harness substitute deterministic image
 * placeholders instead of failing the turn. That includes Qwen3 VL, which is
 * vision-capable on Bedrock but receives no images through this adapter.
 */

const OPENAI_REASONING = { low: 'low', medium: 'medium', high: 'high' }
const DEEPSEEK_REASONING = { high: 'high', max: 'max' }

/** Context windows exactly as the Model Information panel labels them. */
const CONTEXT_128K = 128000
const CONTEXT_400K = 400000
const CONTEXT_1M = 1048576

/** Qwen capacities from the Amazon Bedrock model cards; the panel lists none. */
const CONTEXT_32K = 32768
const CONTEXT_256K = 262144

/** Output ceilings, per protocol; the panel publishes none. */
const OUTPUT_16K = 16000
const OUTPUT_64K = 65536

/** Bedrock's published ceiling for the 8K Qwen deployments. */
const OUTPUT_8K = 8192

/**
 * One catalogue entry. `contextWindow` is explicit because the panel varies it
 * per model, so it can no longer be supplied by a shared default.
 */
const entry = (id, name, contextWindow, extra = {}) => ({
  id,
  name,
  contextWindow,
  maxTokens: OUTPUT_16K,
  input: ['text'],
  ...extra,
})

/** A reasoning entry: the level picker offers low, medium and high. */
const reasoningEntry = (id, name, contextWindow) =>
  entry(id, name, contextWindow, {
    reasoningEfforts: OPENAI_REASONING,
    defaultReasoningEffort: 'medium',
  })

/** A DeepSeek-family reasoning entry: the level picker offers high and max. */
const deepseekEntry = (id, name, contextWindow) =>
  entry(id, name, contextWindow, { reasoningEfforts: DEEPSEEK_REASONING })

/** A Gemini deployment, which caps output at 64k rather than 16k. */
const geminiEntry = (id, name) => entry(id, name, CONTEXT_1M, { maxTokens: OUTPUT_64K })

/** A Qwen deployment: Bedrock publishes both its context window and its output cap. */
const qwenEntry = (id, name, contextWindow, maxTokens) =>
  entry(id, name, contextWindow, { maxTokens })

/** Canonical ordering of the reasoning levels this plugin understands. */
export const EFFORT_ORDER = ['off', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** Human labels for the reasoning levels exposed to model pickers. */
export const EFFORT_LABEL = {
  off: 'Off',
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
}

export const DEFAULT_PROVIDERS = {
  'hku-responses': {
    displayName: 'HKU OpenAI (Responses)',
    api: 'openai-responses',
    baseURL: 'https://api.hku.hk/openai/v1',
    apiKeyEnv: 'HKU_OPENAI_API_KEY',
    headers: {},
    models: [
      // Model Information: OpenAI · general purpose · 1M context.
      entry('gpt-4.1-nano', 'GPT-4.1 nano', CONTEXT_1M),
      entry('gpt-4.1-mini', 'GPT-4.1 mini', CONTEXT_1M),
      entry('gpt-4.1', 'GPT-4.1', CONTEXT_1M),
      // Unlisted by the panel; kept at the 128k floor the catalogue shipped with.
      reasoningEntry('o4-mini', 'o4-mini', CONTEXT_128K),
      // Model Information: OpenAI · reasoning · 400k context.
      reasoningEntry('gpt-5-nano', 'GPT-5 nano', CONTEXT_400K),
      reasoningEntry('gpt-5-mini', 'GPT-5 mini', CONTEXT_400K),
      reasoningEntry('gpt-5.1', 'GPT-5.1', CONTEXT_400K),
      reasoningEntry('gpt-5.3-codex', 'GPT-5.3 codex', CONTEXT_400K),
      // Model Information: OpenAI · reasoning · 1M context.
      reasoningEntry('gpt-5.4', 'GPT-5.4', CONTEXT_1M),
      reasoningEntry('gpt-5.5', 'GPT-5.5', CONTEXT_1M),
      reasoningEntry('gpt-6-luna', 'GPT-6 luna', CONTEXT_1M),
      reasoningEntry('gpt-6.1-terra', 'GPT-6.1 terra', CONTEXT_1M),
      reasoningEntry('gpt-6.2-sol', 'GPT-6.2 sol', CONTEXT_1M),
      reasoningEntry('gpt-6.2-astra', 'GPT-6.2 astra', CONTEXT_1M),
    ],
  },
  'hku-chat': {
    displayName: 'HKU Chat (Chat Completions)',
    api: 'openai-completions',
    baseURL: 'https://api.hku.hk/deepseek/models',
    apiKeyEnv: 'HKU_OPENAI_API_KEY',
    headers: {},
    models: [
      // Model Information: DeepSeek · reasoning · 1M context.
      deepseekEntry('DeepSeek-V4-Flash', 'DeepSeek V4 Flash', CONTEXT_1M),
      deepseekEntry('DeepSeek-V4.1-Flash-1017', 'DeepSeek V4.1 Flash (1017)', CONTEXT_1M),
      deepseekEntry('DeepSeek-V4-Pro', 'DeepSeek V4 Pro', CONTEXT_1M),
      // Model Information: DeepSeek · general purpose · 128k context. The panel
      // types V3.2 as general purpose, but this route has always sent it the
      // DeepSeek reasoning levels, so those stay declared.
      deepseekEntry('DeepSeek-V3.2', 'DeepSeek V3.2', CONTEXT_128K),
      // Model Information: Moonshot AI · reasoning · 1M context.
      entry('kimi-k3.1-pro', 'Kimi K3.1 Pro', CONTEXT_1M),
    ],
  },
  'hku-gemini': {
    displayName: 'HKU Gemini (Chat Completions)',
    api: 'gemini-completions',
    baseURL: 'https://api.hku.hk/vertexai-gemini',
    apiKeyEnv: 'HKU_OPENAI_API_KEY',
    headers: {},
    // The deployment list published under the Gemini Service API's Chat
    // Completions operation. Model Information lists all of them at 1M context;
    // the image deployments belong to Generate Content, which this plugin does
    // not speak yet.
    models: [
      geminiEntry('gemini-2.5-flash', 'Gemini 2.5 Flash'),
      geminiEntry('gemini-3-flash-preview', 'Gemini 3 Flash (preview)'),
      geminiEntry('gemini-3.1-pro-preview', 'Gemini 3.1 Pro (preview)'),
      geminiEntry('gemini-3.5-flash', 'Gemini 3.5 Flash'),
      geminiEntry('gemini-4-carbon', 'Gemini 4 Carbon'),
      geminiEntry('gemini-4-hydrogen', 'Gemini 4 Hydrogen'),
    ],
  },
  'hku-qwen': {
    displayName: 'HKU Qwen (Chat Completions)',
    api: 'bedrock-completions',
    baseURL: 'https://api.hku.hk/bedrock',
    apiKeyEnv: 'HKU_OPENAI_API_KEY',
    headers: {},
    // The deployments the Developer Portal publishes under the AWS Bedrock
    // Qwen Service API's Chat Completions operation. The adapter puts the model
    // in the path and never sends `stop`, which this façade rejects with a 500.
    models: [
      qwenEntry('qwen3-32b', 'Qwen3 32B', CONTEXT_32K, OUTPUT_8K),
      qwenEntry('qwen3-235b-a22b-2507', 'Qwen3 235B A22B (2507)', CONTEXT_256K, OUTPUT_8K),
      qwenEntry('qwen3-next-80b-a3b', 'Qwen3 Next 80B A3B', CONTEXT_256K, OUTPUT_8K),
      qwenEntry('qwen3-coder-30b-a3b', 'Qwen3 Coder 30B A3B', CONTEXT_256K, OUTPUT_16K),
      qwenEntry('qwen3-coder-480b-a35b', 'Qwen3 Coder 480B A35B', CONTEXT_256K, OUTPUT_16K),
      qwenEntry('qwen3-coder-next', 'Qwen3 Coder Next', CONTEXT_256K, OUTPUT_16K),
      qwenEntry('qwen3-vl-235b-a22b', 'Qwen3 VL 235B A22B', CONTEXT_256K, OUTPUT_8K),
    ],
  },
}

/** Sort declared effort ids into the canonical order, unknown ids last. */
export function effortOrder(ids) {
  return [...ids].sort((a, b) => {
    const ai = EFFORT_ORDER.indexOf(a)
    const bi = EFFORT_ORDER.indexOf(b)
    if (ai < 0 && bi < 0) return a.localeCompare(b)
    if (ai < 0) return 1
    if (bi < 0) return -1
    return ai - bi
  })
}
