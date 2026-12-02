/**
 * `lib/wire/chat.js` — the OpenAI Chat Completions wire format.
 *
 * The request builder and reply parser are the seam between the harness and the
 * gateway, and the HKU Chat Completions prefix differs from the generic OpenAI
 * shape in ways a fixture can pin: the body carries `max_tokens` and a bare
 * `reasoning_effort` string, reasoning models stream their thinking trace in a
 * DeepSeek-style `reasoning_content` delta beside `content`, and the answer
 * arrives as `chat.completion.chunk` objects ended by a `[DONE]` sentinel.
 */

import { describe, expect, it } from 'vitest'

import { Config, normalizeRoutes } from '../lib/config.js'
import { buildChatBody, parseChatStream } from '../lib/wire/chat.js'
import { bodyOf, collect, failureOf } from './helpers/stream.js'

const routes = normalizeRoutes(Config({}))
const chatRoute = routes['hku-chat'] ?? { models: [] }
const reasoningModel = chatRoute.models.find(model => model.id === 'DeepSeek-V4-Pro')
const plainModel = chatRoute.models.find(model => model.id === 'kimi-k3.1-pro')

/** An SSE body built from payload strings, so no fixture has to hand-escape JSON. */
const sseBody = payloads => bodyOf(payloads.map(payload => `data: ${payload}\n\n`)).body

const kinds = events => events.map(event => event.kind)
const textOf = events => events.filter(event => event.kind === 'text-delta').map(event => event.text).join('')
const finishOf = events => events.find(event => event.kind === 'finish')
const usageOf = events => events.find(event => event.kind === 'usage')?.usage

describe('the shipped Chat Completions catalogue', () => {
  it('names the reasoning and plain models the fixtures drive', () => {
    expect(reasoningModel?.id).toBe('DeepSeek-V4-Pro')
    expect(plainModel?.id).toBe('kimi-k3.1-pro')
  })
})

describe('Chat Completions request body', () => {
  const history = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]

  const chatBody = buildChatBody({
    model: reasoningModel,
    maxTokens: 123.9,
    options: {
      system: 'Be brief.',
      messages: history,
      temperature: 0.2,
      stop: ['END'],
      reasoningEffort: 'max',
      tools: [{ name: 'get_weather', description: 'Weather', parameters: { type: 'object', properties: {} } }],
    },
  })

  const minimalChat = buildChatBody({ model: reasoningModel, maxTokens: undefined, options: { messages: history } })

  const plainBody = buildChatBody({
    model: plainModel,
    maxTokens: 10,
    options: { messages: [], reasoningEffort: 'high' },
  })

  const mappedBody = buildChatBody({
    model: { id: 'mapped', maxTokens: 1, reasoningEfforts: { high: 'high_budget' } },
    maxTokens: 10,
    options: { messages: [], reasoningEffort: 'high' },
  })

  it('sends the resolved model id', () => {
    expect(chatBody.model).toBe('DeepSeek-V4-Pro')
  })

  it('asks for a streamed reply that includes the usage report', () => {
    expect(chatBody.stream).toBe(true)
    expect(chatBody.stream_options).toEqual({ include_usage: true })
  })

  it('floors the output cap into `max_tokens`', () => {
    expect(chatBody.max_tokens).toBe(123)
  })

  it('forwards the sampling temperature', () => {
    expect(chatBody.temperature).toBe(0.2)
  })

  it('forwards the stop sequences as an array', () => {
    expect(chatBody.stop).toEqual(['END'])
  })

  it('sends the requested effort as a bare `reasoning_effort` string', () => {
    expect(chatBody.reasoning_effort).toBe('max')
  })

  it('lets the gateway pick a tool automatically', () => {
    expect(chatBody.tool_choice).toBe('auto')
  })

  it('wraps each tool in the Chat Completions `function` envelope', () => {
    expect(chatBody.tools).toHaveLength(1)
    expect(chatBody.tools[0]).toMatchObject({
      type: 'function',
      function: { name: 'get_weather', description: 'Weather' },
    })
  })

  it('puts the system prompt first in the message array', () => {
    expect(chatBody.messages[0]).toEqual({ role: 'system', content: 'Be brief.' })
  })

  it('omits `tools` and `tool_choice` when no tool is offered', () => {
    expect(minimalChat).not.toHaveProperty('tools')
    expect(minimalChat).not.toHaveProperty('tool_choice')
  })

  it('omits `max_tokens` when no output cap is requested', () => {
    expect(minimalChat).not.toHaveProperty('max_tokens')
  })

  it('omits `temperature` and `stop` when they are unset', () => {
    expect(minimalChat).not.toHaveProperty('temperature')
    expect(minimalChat).not.toHaveProperty('stop')
  })

  it('omits `reasoning_effort` when no effort is requested', () => {
    expect(minimalChat).not.toHaveProperty('reasoning_effort')
  })

  // A model with no declared levels must not send a field the gateway ignores.
  it('omits `reasoning_effort` for a model that declares no levels', () => {
    expect(plainBody).not.toHaveProperty('reasoning_effort')
  })

  // The declared map is what the gateway sees, not the harness level name.
  it('sends the declared wire value for a mapped effort', () => {
    expect(mappedBody.reasoning_effort).toBe('high_budget')
  })
})

describe('Chat Completions reply', () => {
  /** A reasoning trace, a two-part answer, usage and a stop. */
  const chatReply = () =>
    collect(
      parseChatStream(
        sseBody([
          JSON.stringify({ choices: [{ delta: { reasoning_content: 'thinking' }, finish_reason: null }] }),
          JSON.stringify({ choices: [{ delta: { content: 'Hel' }, finish_reason: null }] }),
          JSON.stringify({ choices: [{ delta: { content: 'lo' }, finish_reason: null }] }),
          JSON.stringify({
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: 9,
              completion_tokens: 2,
              total_tokens: 11,
              completion_tokens_details: { reasoning_tokens: 4 },
              prompt_tokens_details: { cached_tokens: 3 },
            },
          }),
          '[DONE]',
        ]),
      ),
    )

  /** One function call whose arguments arrive in two fragments. */
  const toolReply = () =>
    collect(
      parseChatStream(
        sseBody([
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_1',
                      type: 'function',
                      function: { name: 'get_weather', arguments: '{"city"' },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          }),
          JSON.stringify({
            choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':"HK"}' } }] }, finish_reason: null }],
          }),
          JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
        ]),
      ),
    )

  it('emits reasoning, text, usage and a finish in protocol order', async () => {
    expect(kinds(await chatReply())).toEqual(['reasoning-delta', 'text-delta', 'text-delta', 'usage', 'finish'])
  })

  it('joins the content deltas into the answer', async () => {
    expect(textOf(await chatReply())).toBe('Hello')
  })

  it('reads `reasoning_content` as a reasoning delta', async () => {
    const [first] = await chatReply()
    expect(first).toEqual({ kind: 'reasoning-delta', text: 'thinking' })
  })

  it('reports the prompt, completion and total token counts', async () => {
    expect(usageOf(await chatReply())).toMatchObject({ inputTokens: 9, outputTokens: 2, totalTokens: 11 })
  })

  it('keeps the reasoning token count from `completion_tokens_details`', async () => {
    expect(usageOf(await chatReply())?.reasoningTokens).toBe(4)
  })

  it('keeps the cached token count from `prompt_tokens_details`', async () => {
    expect(usageOf(await chatReply())?.cacheReadTokens).toBe(3)
  })

  it('finishes a plain answer as `stop`', async () => {
    expect(finishOf(await chatReply())?.reason).toEqual({ kind: 'stop' })
  })

  it('orders a tool call as start, argument deltas, end and finish', async () => {
    expect(kinds(await toolReply())).toEqual(['tool-start', 'tool-delta', 'tool-delta', 'tool-end', 'finish'])
  })

  it('carries the tool call id and name on the start event', async () => {
    const [start] = await toolReply()
    expect(start).toMatchObject({ kind: 'tool-start', id: 'call_1', name: 'get_weather' })
  })

  it('forwards the argument fragments in order', async () => {
    const deltas = (await toolReply()).filter(event => event.kind === 'tool-delta')
    expect(deltas.map(event => event.text).join('')).toBe('{"city":"HK"}')
  })

  it('closes the tool block with the same key the start used', async () => {
    const events = await toolReply()
    expect(events.find(event => event.kind === 'tool-end')?.key).toBe(events[0].key)
  })

  it('finishes a tool call as `tool-calls`', async () => {
    expect(finishOf(await toolReply())?.reason).toEqual({ kind: 'tool-calls' })
  })

  it('maps `finish_reason` `length` to a max-tokens finish', async () => {
    const events = await collect(
      parseChatStream(sseBody([JSON.stringify({ choices: [{ delta: { content: 'cut' }, finish_reason: 'length' }] })])),
    )
    expect(finishOf(events)?.reason).toEqual({ kind: 'max-tokens' })
  })

  it('maps `finish_reason` `content_filter` to a stop finish', async () => {
    const events = await collect(
      parseChatStream(
        sseBody([JSON.stringify({ choices: [{ delta: { content: 'blocked' }, finish_reason: 'content_filter' }] })]),
      ),
    )
    expect(finishOf(events)?.reason).toEqual({ kind: 'stop' })
  })

  // A malformed frame is skipped rather than aborting the answer.
  it('skips a malformed frame and keeps the answer around it', async () => {
    const events = await collect(
      parseChatStream(
        sseBody([JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }), '{not json']),
      ),
    )
    expect(textOf(events)).toBe('ok')
    expect(finishOf(events)?.reason).toEqual({ kind: 'stop' })
  })

  // An error reported inside the stream is a failure, not an empty answer.
  it('surfaces an in-band `error` chunk as a SERVER failure with the gateway detail', async () => {
    const error = await failureOf(() =>
      collect(parseChatStream(sseBody([JSON.stringify({ error: { message: 'model overloaded' } })]))),
    )
    expect(error).toMatchObject({ code: 'SERVER' })
    expect(error?.message).toMatch(/model overloaded/)
  })

  it('stops reading at the `[DONE]` sentinel', async () => {
    const events = await collect(
      parseChatStream(
        sseBody([
          JSON.stringify({ choices: [{ delta: { content: 'kept' }, finish_reason: null }] }),
          '[DONE]',
          JSON.stringify({ choices: [{ delta: { content: 'ignored' }, finish_reason: 'stop' }] }),
        ]),
      ),
    )
    expect(textOf(events)).toBe('kept')
  })

  it('finishes an empty stream as `stop`', async () => {
    const events = await collect(parseChatStream(sseBody([])))
    expect(kinds(events)).toEqual(['finish'])
    expect(finishOf(events)?.reason).toEqual({ kind: 'stop' })
  })
})
