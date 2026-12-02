/**
 * OpenAI Responses wire format, as served by
 * `https://api.hku.hk/openai/v1/responses`.
 *
 * This gateway exposes the Responses API only: `/chat/completions` on the same
 * prefix answers 404. The stream is the standard `response.*` event sequence,
 * so text, reasoning summaries, function calls, and usage all arrive as typed
 * events rather than delta objects.
 */

import { LlmError } from '@deepseek-ai/dsh-llm'
import { readSse } from '../sse.js'
import { toResponsesInput, toResponsesTools } from '../convert.js'
import { resolveEffortWire } from '../metadata.js'

export function buildResponsesBody({ model, options, maxTokens }) {
  const body = {
    model: model.id,
    input: toResponsesInput(options),
    stream: true,
  }

  const instructions = typeof options.system === 'string' ? options.system.trim() : ''
  if (instructions) body.instructions = instructions

  const tools = toResponsesTools(options.tools)
  if (tools.length) {
    body.tools = tools
    body.tool_choice = 'auto'
  }

  if (Number.isFinite(options.temperature)) body.temperature = options.temperature
  if (Number.isFinite(maxTokens) && maxTokens > 0) body.max_output_tokens = Math.floor(maxTokens)

  const effort = resolveEffortWire(model, options.reasoningEffort)
  if (effort) body.reasoning = { effort }

  return body
}

function usageOf(usage) {
  if (!usage) return undefined
  const inputTokens = Number(usage.input_tokens) || 0
  const outputTokens = Number(usage.output_tokens) || 0
  const result = {
    inputTokens,
    outputTokens,
    totalTokens: Number(usage.total_tokens) || inputTokens + outputTokens,
  }
  const reasoning = usage.output_tokens_details?.reasoning_tokens
  if (Number.isFinite(Number(reasoning)) && reasoning !== null) result.reasoningTokens = Number(reasoning)
  const cached = usage.input_tokens_details?.cached_tokens
  if (Number.isFinite(Number(cached)) && cached !== null) result.cacheReadTokens = Number(cached)
  return result
}

/** Turn the SSE body into protocol-neutral events. */
export async function* parseResponsesStream(body) {
  const toolKeys = new Set()
  let sawTool = false
  let truncated = false
  let usage

  for await (const payload of readSse(body)) {
    if (payload === '[DONE]') break

    let event
    try {
      event = JSON.parse(payload)
    } catch {
      continue
    }

    switch (event?.type) {
      case 'response.output_text.delta':
        if (event.delta) yield { kind: 'text-delta', text: event.delta }
        break

      case 'response.reasoning_summary_text.delta':
      case 'response.reasoning_text.delta':
        if (event.delta) yield { kind: 'reasoning-delta', text: event.delta }
        break

      case 'response.output_item.added': {
        const item = event.item
        if (item?.type === 'function_call') {
          sawTool = true
          const key = String(item.id ?? item.call_id ?? toolKeys.size)
          toolKeys.add(key)
          yield { kind: 'tool-start', key, id: item.call_id ?? item.id, name: item.name }
        }
        break
      }

      case 'response.function_call_arguments.delta': {
        if (!event.delta) break
        const key = String(event.item_id ?? '')
        toolKeys.add(key)
        yield { kind: 'tool-delta', key, text: event.delta }
        break
      }

      case 'response.output_item.done': {
        const item = event.item
        if (item?.type === 'function_call') {
          const key = String(item.id ?? item.call_id ?? '')
          // The block is closed here, so the trailing sweep below must not close
          // it a second time; only a call that never got a done event needs that.
          toolKeys.delete(key)
          yield { kind: 'tool-end', key }
        }
        break
      }

      case 'response.completed':
      case 'response.incomplete': {
        const response = event.response || {}
        usage = usageOf(response.usage) ?? usage
        if (event.type === 'response.incomplete' && response.incomplete_details?.reason === 'max_output_tokens') {
          truncated = true
        }
        break
      }

      case 'response.failed': {
        const error = event.response?.error
        throw new LlmError(`HKU Responses stream failed: ${error?.message || 'unknown error'}`, 'SERVER')
      }

      case 'error': {
        throw new LlmError(`HKU Responses stream reported an error: ${event.message || 'unknown error'}`, 'SERVER')
      }

      default:
    }
  }

  if (usage) yield { kind: 'usage', usage }
  for (const key of toolKeys) yield { kind: 'tool-end', key }
  yield { kind: 'finish', reason: { kind: truncated ? 'max-tokens' : sawTool ? 'tool-calls' : 'stop' } }
}
