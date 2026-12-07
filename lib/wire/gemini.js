/**
 * HKU Gemini Service API — Chat Completions, as served by
 * `https://api.hku.hk/vertexai-gemini/chat/completions`.
 *
 * By default this is the narrowest of the gateway's protocols: the request body
 * carries a model id plus a `messages` array whose `content` is a plain string,
 * and the route asks for one JSON document instead of an event stream.
 *
 * A route may opt into more with `toolCalling: true`. The endpoint answers a
 * function-tool turn, streams `chat.completion.chunk` deltas, and accepts
 * `max_tokens` and `temperature`, even though the published schema does not
 * mention them. What it still refuses is structured tool history: any message
 * with `role: "tool"`/`role: "function"`, or an assistant message carrying a
 * `tool_calls` field, answers 500. A tool loop therefore has to be flattened —
 * calls rendered as assistant text and results as user text — which is what
 * `toGeminiMessages` does when tool calling is on.
 *
 * The envelope and framing stay unpromised: a reply may be an OpenAI
 * `chat.completion` or a Vertex `candidates` response, a JSON body or SSE. The
 * parser reads the content type and then sniffs the payload, so a mislabelled
 * reply still parses.
 */

import { LlmError } from '@deepseek-ai/dsh-llm'
import { readSse } from '../sse.js'
import { toChatTools, toGeminiMessages } from '../convert.js'

/** Finish reasons, in both the OpenAI and the Vertex spelling. */
const FINISH_KIND = {
  stop: 'stop',
  STOP: 'stop',
  length: 'max-tokens',
  MAX_TOKENS: 'max-tokens',
  // This route has no function calling, so a call the model asks for cannot be
  // replayed: it is dropped, and the turn ends as an ordinary stop.
  tool_calls: 'stop',
  function_call: 'stop',
  // A filtered stop is still a stop: the answer is simply what arrived before it.
  content_filter: 'stop',
  SAFETY: 'stop',
  RECITATION: 'stop',
  BLOCKLIST: 'stop',
  PROHIBITED_CONTENT: 'stop',
  SPII: 'stop',
  LANGUAGE: 'stop',
  OTHER: 'stop',
  MALFORMED_FUNCTION_CALL: 'stop',
}

/** Prompt-level refusals, reported as a failure rather than an empty answer. */
const BLOCK_REASON = /safety|blocklist|prohibited|policy|spii|recitation/i

function numberOrZero(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

/** Usage in either vocabulary: OpenAI `prompt_tokens` or Vertex `promptTokenCount`. */
function usageOf(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const inputTokens = numberOrZero(usage.prompt_tokens ?? usage.promptTokenCount)
  const outputTokens = numberOrZero(usage.completion_tokens ?? usage.candidatesTokenCount)
  const result = {
    inputTokens,
    outputTokens,
    totalTokens: numberOrZero(usage.total_tokens ?? usage.totalTokenCount) || inputTokens + outputTokens,
  }
  const reasoning = usage.completion_tokens_details?.reasoning_tokens ?? usage.thoughtsTokenCount
  if (Number.isFinite(Number(reasoning)) && reasoning !== null) result.reasoningTokens = Number(reasoning)
  const cached = usage.prompt_tokens_details?.cached_tokens ?? usage.cachedContentTokenCount
  if (Number.isFinite(Number(cached)) && cached !== null) result.cacheReadTokens = Number(cached)
  return result
}

/** OpenAI `content` may be a string or an array of text parts. */
function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const part of content) {
    if (part && typeof part.text === 'string') text += part.text
  }
  return text
}

function errorOf(error) {
  const message =
    typeof error === 'string'
      ? error
      : (error && (error.message || error.status || error.code)) || 'unknown error'
  return new LlmError(`HKU Gemini reported an error: ${message}`, 'SERVER')
}

/**
 * Request body for this route.
 *
 * Only the two documented fields are sent. The published schema has no place for
 * `stream`, `max_tokens`, `temperature` or `reasoning_effort`, and the policy
 * validates a body before it answers — an unmodelled `tools` value is a 400 — so
 * an undocumented field risks failing the whole route for no gain.
 */
export function buildGeminiBody({ model, options, route, maxTokens }) {
  const toolCalling = route != null && route.toolCalling === true
  const body = {
    model: model.id,
    messages: toGeminiMessages(options, { toolCalling }),
  }

  if (toolCalling) {
    // The operation streams, and accepts the two capacities the published schema
    // omits. Both are only sent on a route that asked for this behaviour.
    body.stream = true
    body.stream_options = { include_usage: true }
    if (Number.isFinite(maxTokens) && maxTokens > 0) body.max_tokens = Math.floor(maxTokens)
    if (Number.isFinite(options.temperature)) body.temperature = options.temperature

    const tools = toChatTools(options.tools)
    if (tools.length) {
      body.tools = tools
      body.tool_choice = 'auto'
    }
  }

  // `url_context` is the one tool the ITS offering exposes, and it must be the
  // only entry — the empty array is refused too, so the key is omitted entirely
  // unless the route asks for it, and never beside the harness tool set.
  if (route && route.urlContext && !body.tools) body.tools = [{ url_context: {} }]

  return body
}

/**
 * Turn one decoded reply into protocol-neutral events.
 *
 * @param {any} value one JSON document from the reply.
 * @param {{ sawText: boolean, finishKind: string, usage?: object, blockReason: string }} state
 */
function eventsOf(value, state) {
  const events = []
  if (!value || typeof value !== 'object') return events

  if (value.error) throw errorOf(value.error)
  if (value.promptFeedback?.blockReason) state.blockReason = String(value.promptFeedback.blockReason)

  // OpenAI envelope: a whole completion or a streamed chunk.
  if (Array.isArray(value.choices) && value.choices.length) {
    const choice = value.choices[0] || {}
    const message = choice.message && typeof choice.message === 'object' ? choice.message : {}
    const delta = choice.delta && typeof choice.delta === 'object' ? choice.delta : {}

    const reasoning = delta.reasoning_content ?? message.reasoning_content
    if (typeof reasoning === 'string' && reasoning) {
      events.push({ kind: 'reasoning-delta', text: reasoning })
    }

    const text = textOfContent(delta.content ?? message.content)
    if (text) events.push({ kind: 'text-delta', text })

    // Function calls arrive as OpenAI delta objects on a streamed chunk and as a
    // whole `tool_calls` array on a complete message.
    const calls = [
      ...(Array.isArray(delta.tool_calls) ? delta.tool_calls : []),
      ...(Array.isArray(message.tool_calls) ? message.tool_calls : []),
    ]
    for (const call of calls) {
      if (!call || typeof call !== 'object') continue
      const key = String(call.index ?? call.id ?? 0)
      if (call.id || call.function?.name) {
        state.sawTool = true
        events.push({ kind: 'tool-start', key, id: call.id, name: call.function?.name })
      }
      if (typeof call.function?.arguments === 'string' && call.function.arguments) {
        events.push({ kind: 'tool-delta', key, text: call.function.arguments })
      }
    }

    if (choice.finish_reason) state.finishKind = FINISH_KIND[choice.finish_reason] || 'stop'
  }

  // Vertex envelope: candidates carrying parts, with `thought` marking the trace.
  if (Array.isArray(value.candidates) && value.candidates.length) {
    const candidate = value.candidates[0] || {}
    for (const part of candidate.content?.parts || []) {
      if (!part || typeof part !== 'object') continue
      if (part.functionCall) {
        const call = part.functionCall
        const key = String(call.id ?? `vertex-${(state.toolSeq = (state.toolSeq ?? 0) + 1)}`)
        state.sawTool = true
        events.push({ kind: 'tool-start', key, id: call.id, name: call.name })
        events.push({ kind: 'tool-delta', key, text: JSON.stringify(call.args ?? {}) })
        continue
      }
      if (typeof part.text !== 'string' || !part.text) continue
      events.push({ kind: part.thought ? 'reasoning-delta' : 'text-delta', text: part.text })
    }
    if (candidate.finishReason) state.finishKind = FINISH_KIND[candidate.finishReason] || 'stop'
  }

  const usage = usageOf(value.usageMetadata) ?? usageOf(value.usage)
  if (usage) state.usage = usage

  return events
}

/** Read a whole response body as text (the JSON path). */
async function readText(body) {
  if (!body || typeof body.getReader !== 'function') return ''
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } finally {
    try {
      await reader.cancel()
    } catch {
      /* the stream may already be closed */
    }
  }
  return text
}

/** A JSON body that is really an event stream, and vice versa, still parses. */
function looksFramed(text) {
  return /^\s*(data|event):/m.test(text)
}

/** Decode an event stream into JSON documents, skipping heartbeats and comments. */
async function* sseDocuments(body) {
  for await (const payload of readSse(body)) {
    if (payload === '[DONE]') continue
    try {
      yield JSON.parse(payload)
    } catch {
      /* a comment, a heartbeat or a keep-alive: not a document */
    }
  }
}

/**
 * Turn the reply body into protocol-neutral events.
 *
 * @param {ReadableStream<Uint8Array>} body response body.
 * @param {{ contentType?: string }} [options] the response content type, when known.
 */
export async function* parseGeminiStream(body, options = {}) {
  const state = {
    sawText: false,
    sawTool: false,
    finishKind: 'stop',
    usage: undefined,
    blockReason: '',
    toolKeys: new Set(),
    toolSeq: 0,
  }
  const contentType = String(options.contentType || '')

  const emit = value => {
    if (Array.isArray(value)) return value.flatMap(item => eventsOf(item, state))
    return eventsOf(value, state)
  }

  const track = events => {
    for (const event of events) {
      if (event.kind === 'text-delta' || event.kind === 'reasoning-delta') state.sawText = true
      if (event.kind === 'tool-start') state.toolKeys.add(event.key)
    }
    return events
  }

  if (/text\/event-stream/i.test(contentType)) {
    for await (const value of sseDocuments(body)) yield* track(emit(value))
  } else {
    const text = (await readText(body)).trim()
    if (!text) throw new LlmError('HKU Gemini returned an empty body', 'EMPTY_RESPONSE')

    if (looksFramed(text)) {
      // The gateway labelled a stream as JSON: replay it through the same reader.
      for await (const value of sseDocuments(new Response(text).body)) yield* track(emit(value))
    } else {
      let value
      try {
        value = JSON.parse(text)
      } catch {
        throw new LlmError(
          `HKU Gemini returned a reply that is neither JSON nor an event stream: ${text.slice(0, 200)}`,
          'SERVER',
        )
      }
      yield* track(emit(value))
    }
  }

  // A prompt the policy refused never produced an answer, and reporting it as an
  // empty completion would invite a retry of the same refused request.
  if (!state.sawText && !state.sawTool && state.blockReason && BLOCK_REASON.test(state.blockReason)) {
    throw new LlmError(
      `HKU Gemini blocked the prompt (${state.blockReason}); rephrase it or switch to another route`,
      'CONTENT_FILTERED',
    )
  }

  for (const key of state.toolKeys) yield { kind: 'tool-end', key }
  if (state.usage) yield { kind: 'usage', usage: state.usage }
  yield { kind: 'finish', reason: { kind: state.sawTool ? 'tool-calls' : state.finishKind } }
}
