/**
 * `lib/wire/responses.js` — the OpenAI Responses wire format.
 *
 * This gateway exposes the Responses API only: `/chat/completions` on the same
 * prefix answers 404. The request therefore carries the conversation as `input`
 * items, the system prompt as `instructions`, the output cap as
 * `max_output_tokens`, and the effort as a `reasoning: { effort }` object,
 * while the reply streams the typed `response.*` event vocabulary instead of
 * delta objects. The last block dispatches one request through the real
 * adapter, so route lookup, body building, parsing and assembly are proven
 * together without a network.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

import { HkuAdapter } from '../lib/adapter.js'
import { Config, normalizeRoutes } from '../lib/config.js'
import { buildResponsesBody, parseResponsesStream } from '../lib/wire/responses.js'
import { bodyOf, collect, failureOf } from './helpers/stream.js'

const routes = normalizeRoutes(Config({}))
const responsesRoute = routes['hku-responses'] ?? { models: [] }
const responsesModel = responsesRoute.models.find(model => model.id === 'gpt-5.5')

/** An SSE body built from payload strings, so no fixture has to hand-escape JSON. */
const sseBody = payloads => bodyOf(payloads.map(payload => `data: ${payload}\n\n`)).body

const kinds = events => events.map(event => event.kind)
const textOf = events => events.filter(event => event.kind === 'text-delta').map(event => event.text).join('')
const finishOf = events => events.find(event => event.kind === 'finish')
const usageOf = events => events.find(event => event.kind === 'usage')?.usage

describe('the shipped Responses catalogue', () => {
  it('names the model the fixtures drive', () => {
    expect(responsesModel?.id).toBe('gpt-5.5')
  })
})

describe('Responses request body', () => {
  const responsesBody = buildResponsesBody({
    model: responsesModel,
    maxTokens: 900.2,
    options: {
      system: 'Be brief.',
      messages: [
        { role: 'developer', content: [{ type: 'text', text: 'dev' }] },
        { role: 'user', content: [{ type: 'text', text: 'hi' }] },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'calling' },
            { type: 'tool-call', id: 'call_1', name: 'get_weather', arguments: '{"city":"HK"}' },
          ],
        },
        { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: '31C' }] },
      ],
      temperature: 0.5,
      reasoningEffort: 'medium',
      tools: [{ name: 'get_weather', parameters: { type: 'object', properties: {} } }],
    },
  })

  const bareResponses = buildResponsesBody({ model: responsesModel, maxTokens: Number.NaN, options: { messages: [] } })

  it('sends the resolved model id', () => {
    expect(responsesBody.model).toBe('gpt-5.5')
  })

  it('moves the system prompt into `instructions`', () => {
    expect(responsesBody.instructions).toBe('Be brief.')
  })

  it('sends no `messages` array', () => {
    expect(responsesBody).not.toHaveProperty('messages')
  })

  it('floors the output cap into `max_output_tokens`', () => {
    expect(responsesBody.max_output_tokens).toBe(900)
  })

  it('forwards the sampling temperature', () => {
    expect(responsesBody.temperature).toBe(0.5)
  })

  it('wraps the effort in a `reasoning: { effort }` object', () => {
    expect(responsesBody.reasoning).toEqual({ effort: 'medium' })
  })

  it('lets the gateway pick a tool automatically', () => {
    expect(responsesBody.tool_choice).toBe('auto')
  })

  it('projects tools without the Chat Completions `function` wrapper', () => {
    expect(responsesBody.tools).toHaveLength(1)
    expect(responsesBody.tools[0]).toMatchObject({ type: 'function', name: 'get_weather' })
    expect(responsesBody.tools[0]).not.toHaveProperty('function')
  })

  it('builds the conversation as an `input` array', () => {
    expect(responsesBody.input).toBeInstanceOf(Array)
  })

  it('maps each history turn to its `input` item type', () => {
    expect(responsesBody.input.map(item => item.role || item.type)).toEqual([
      'developer',
      'user',
      'assistant',
      'function_call',
      'function_call_output',
    ])
  })

  it('omits `instructions` when no system prompt is set', () => {
    expect(bareResponses).not.toHaveProperty('instructions')
  })

  it('omits `max_output_tokens` for a non-finite cap', () => {
    expect(bareResponses).not.toHaveProperty('max_output_tokens')
  })

  it('omits `reasoning` when no effort is requested', () => {
    expect(bareResponses).not.toHaveProperty('reasoning')
  })
})

describe('Responses reply', () => {
  /** A reasoning summary, an answer, a function call and usage. */
  const responsesReply = () =>
    collect(
      parseResponsesStream(
        sseBody([
          JSON.stringify({ type: 'response.reasoning_summary_text.delta', delta: 'think' }),
          JSON.stringify({ type: 'response.output_text.delta', delta: 'Hi' }),
          JSON.stringify({ type: 'response.output_text.delta', delta: ' there' }),
          JSON.stringify({
            type: 'response.output_item.added',
            item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'get_weather' },
          }),
          JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '{"city"' }),
          JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: ':"HK"}' }),
          JSON.stringify({
            type: 'response.output_item.done',
            item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'get_weather' },
          }),
          JSON.stringify({
            type: 'response.completed',
            response: {
              usage: {
                input_tokens: 5,
                output_tokens: 2,
                total_tokens: 7,
                output_tokens_details: { reasoning_tokens: 1 },
                input_tokens_details: { cached_tokens: 4 },
              },
            },
          }),
          '[DONE]',
        ]),
      ),
    )

  /** One typed event, parsed on its own. */
  const oneEvent = event => collect(parseResponsesStream(sseBody([JSON.stringify(event)])))

  it('emits reasoning, text, a tool call, usage and a finish in protocol order', async () => {
    expect(kinds(await responsesReply())).toEqual([
      'reasoning-delta',
      'text-delta',
      'text-delta',
      'tool-start',
      'tool-delta',
      'tool-delta',
      'tool-end',
      'usage',
      'finish',
    ])
  })

  it('joins the output text deltas into the answer', async () => {
    expect(textOf(await responsesReply())).toBe('Hi there')
  })

  it('reads a reasoning summary delta as a reasoning delta', async () => {
    const [first] = await responsesReply()
    expect(first).toEqual({ kind: 'reasoning-delta', text: 'think' })
  })

  it('closes a function call exactly once', async () => {
    const ends = (await responsesReply()).filter(event => event.kind === 'tool-end')
    expect(ends).toHaveLength(1)
  })

  it('carries the call id and name on the tool start', async () => {
    const start = (await responsesReply()).find(event => event.kind === 'tool-start')
    expect(start).toEqual({ kind: 'tool-start', key: 'fc_1', id: 'call_1', name: 'get_weather' })
  })

  it('reports the input, output and total token counts', async () => {
    expect(usageOf(await responsesReply())).toMatchObject({ inputTokens: 5, outputTokens: 2, totalTokens: 7 })
  })

  it('keeps the reasoning and cached token details', async () => {
    expect(usageOf(await responsesReply())).toMatchObject({ reasoningTokens: 1, cacheReadTokens: 4 })
  })

  it('finishes a function call as `tool-calls`', async () => {
    expect(finishOf(await responsesReply())?.reason).toEqual({ kind: 'tool-calls' })
  })

  it('reads `response.reasoning_text.delta` as a reasoning delta', async () => {
    const events = await oneEvent({ type: 'response.reasoning_text.delta', delta: 'deep' })
    expect(events[0]).toEqual({ kind: 'reasoning-delta', text: 'deep' })
  })

  it('maps an output-cap truncation to a max-tokens finish', async () => {
    const events = await oneEvent({
      type: 'response.incomplete',
      response: { incomplete_details: { reason: 'max_output_tokens' } },
    })
    expect(finishOf(events)?.reason).toEqual({ kind: 'max-tokens' })
  })

  it('finishes an incomplete response without a cap reason as `stop`', async () => {
    const events = await oneEvent({ type: 'response.incomplete', response: {} })
    expect(finishOf(events)?.reason).toEqual({ kind: 'stop' })
  })

  it('surfaces `response.failed` as a SERVER failure with the gateway detail', async () => {
    const error = await failureOf(() =>
      oneEvent({ type: 'response.failed', response: { error: { message: 'upstream died' } } }),
    )
    expect(error).toMatchObject({ code: 'SERVER' })
    expect(error?.message).toMatch(/upstream died/)
  })

  it('surfaces a bare `error` event as a SERVER failure', async () => {
    const error = await failureOf(() => oneEvent({ type: 'error', message: 'boom' }))
    expect(error).toMatchObject({ code: 'SERVER' })
  })

  it('finishes an empty stream with only a finish event', async () => {
    const events = await collect(parseResponsesStream(sseBody([])))
    expect(kinds(events)).toEqual(['finish'])
  })
})

describe('adapter dispatch', () => {
  // This request drives the `hku-responses` route, so the dispatch fixture lives
  // with the Responses material it exercises.
  const request = {
    provider: 'hku-responses',
    model: 'gpt-4.1-mini',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    maxTokens: 32,
  }

  const reply = [
    JSON.stringify({ type: 'response.output_text.delta', delta: 'dispatched' }),
    JSON.stringify({
      type: 'response.completed',
      response: { usage: { input_tokens: 3, output_tokens: 1, total_tokens: 4 } },
    }),
    '[DONE]',
  ]

  /** Drive one real adapter request through a stubbed gateway and keep both sides. */
  async function dispatch() {
    const sent = {}
    vi.stubGlobal('fetch', async (url, init) => {
      sent.url = url
      sent.headers = init.headers
      sent.body = JSON.parse(init.body)
      return new Response(reply.map(payload => `data: ${payload}\n\n`).join(''), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    const adapter = new HkuAdapter({
      routes: () => routes,
      resolveApiKeys: async () => [{ ref: 'HKU_TEST_KEY', key: 'HKU_TEST_KEY' }],
      logger: { info() {}, warn() {}, error() {} },
    })

    const chunks = []
    for await (const chunk of adapter.stream(request)) chunks.push(chunk)
    return { sent, chunks }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("posts to the route's `/responses` endpoint", async () => {
    const { sent } = await dispatch()
    expect(sent.url).toBe('https://api.hku.hk/openai/v1/responses')
  })

  it('authenticates with the `api-key` header', async () => {
    const { sent } = await dispatch()
    expect(sent.headers['api-key']).toBe('HKU_TEST_KEY')
  })

  it('asks the gateway for an event stream', async () => {
    const { sent } = await dispatch()
    expect(sent.headers.accept).toBe('text/event-stream')
  })

  it('sends no `messages` array to the Responses endpoint', async () => {
    const { sent } = await dispatch()
    expect(sent.body).not.toHaveProperty('messages')
  })

  it('sends the user turn as an `input_text` item', async () => {
    const { sent } = await dispatch()
    expect(sent.body.input).toEqual([{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }])
  })

  it('applies the requested output cap', async () => {
    const { sent } = await dispatch()
    expect(sent.body.max_output_tokens).toBe(32)
  })

  it('assembles the dispatched text', async () => {
    const { chunks } = await dispatch()
    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')).toBe('dispatched')
  })

  it('opens a text block for the reply', async () => {
    const { chunks } = await dispatch()
    expect(chunks).toContainEqual(expect.objectContaining({ type: 'block-start', blockType: 'text' }))
  })

  it('closes the text block with the assembled answer', async () => {
    const { chunks } = await dispatch()
    expect(chunks).toContainEqual({ type: 'block-end', index: 0, block: { type: 'text', text: 'dispatched' } })
  })

  it('ends the stream with a finish chunk', async () => {
    const { chunks } = await dispatch()
    expect(chunks.at(-1)).toMatchObject({ type: 'finish' })
  })

  it('finishes the dispatched answer as `stop`', async () => {
    const { chunks } = await dispatch()
    expect(chunks.at(-1).reason).toEqual({ kind: 'stop' })
  })

  it('reports the usage the gateway sent', async () => {
    const { chunks } = await dispatch()
    expect(chunks).toContainEqual({
      type: 'usage',
      usage: { inputTokens: 3, outputTokens: 1, totalTokens: 4 },
    })
  })
})
