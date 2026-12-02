/**
 * OpenAI Chat Completions wire format, as served by
 * `https://api.hku.hk/deepseek/models/chat/completions`.
 *
 * The gateway streams `chat.completion.chunk` objects and, for reasoning
 * models, puts the thinking trace in a DeepSeek-style `reasoning_content`
 * delta next to `content`.
 */

import { LlmError } from '@deepseek-ai/dsh-llm'
import { readSse } from '../sse.js'
import { toChatMessages, toChatTools } from '../convert.js'
import { resolveEffortWire } from '../metadata.js'

const FINISH_KIND = {
  stop: 'stop',
  length: 'max-tokens',
  tool_calls: 'tool-calls',
  function_call: 'tool-calls',
  content_filter: 'stop',
}

export function buildChatBody({ model, options, maxTokens }) {
  const body = {
    model: model.id,
    messages: toChatMessages(options),
    stream: true,
    stream_options: { include_usage: true },
  }

  const tools = toChatTools(options.tools)
  if (tools.length) {
    body.tools = tools
    body.tool_choice = 'auto'
  }

  if (Number.isFinite(options.temperature)) body.temperature = options.temperature
  if (Number.isFinite(maxTokens) && maxTokens > 0) body.max_tokens = Math.floor(maxTokens)
  if (Array.isArray(options.stop) && options.stop.length) body.stop = options.stop

  const effort = resolveEffortWire(model, options.reasoningEffort)
  if (effort) body.reasoning_effort = effort

  return body
}

function usageOf(usage) {
  if (!usage) return undefined
  const inputTokens = Number(usage.prompt_tokens) || 0
  const outputTokens = Number(usage.completion_tokens) || 0
  const result = {
    inputTokens,
    outputTokens,
    totalTokens: Number(usage.total_tokens) || inputTokens + outputTokens,
  }
  const reasoning = usage.completion_tokens_details?.reasoning_tokens ?? usage.reasoning_tokens
  if (Number.isFinite(Number(reasoning)) && reasoning !== null) result.reasoningTokens = Number(reasoning)
  const cached = usage.prompt_tokens_details?.cached_tokens
  if (Number.isFinite(Number(cached)) && cached !== null) result.cacheReadTokens = Number(cached)
  return result
}

/** Turn the SSE body into protocol-neutral events. */
export async function* parseChatStream(body) {
  const toolKeys = new Set()
  let sawTool = false
  let finishKind = 'stop'
  let usage

  for await (const payload of readSse(body)) {
    if (payload === '[DONE]') break

    let chunk
    try {
      chunk = JSON.parse(payload)
    } catch {
      continue
    }

    if (chunk && chunk.error) {
      const message = typeof chunk.error === 'string' ? chunk.error : chunk.error.message
      throw new LlmError(`HKU Chat stream reported an error: ${message || 'unknown error'}`, 'SERVER')
    }

    const choice = chunk?.choices?.[0]
    const delta = choice?.delta

    if (typeof delta?.reasoning_content === 'string' && delta.reasoning_content) {
      yield { kind: 'reasoning-delta', text: delta.reasoning_content }
    }
    if (typeof delta?.content === 'string' && delta.content) {
      yield { kind: 'text-delta', text: delta.content }
    }

    for (const call of delta?.tool_calls || []) {
      const key = String(call.index ?? 0)
      if (call.id || call.function?.name) {
        sawTool = true
        toolKeys.add(key)
        yield { kind: 'tool-start', key, id: call.id, name: call.function?.name }
      }
      if (typeof call.function?.arguments === 'string' && call.function.arguments) {
        yield { kind: 'tool-delta', key, text: call.function.arguments }
      }
    }

    if (choice?.finish_reason) finishKind = FINISH_KIND[choice.finish_reason] || 'stop'
    if (chunk?.usage) usage = usageOf(chunk.usage)
  }

  for (const key of toolKeys) yield { kind: 'tool-end', key }
  if (usage) yield { kind: 'usage', usage }
  yield { kind: 'finish', reason: { kind: sawTool ? 'tool-calls' : finishKind } }
}
