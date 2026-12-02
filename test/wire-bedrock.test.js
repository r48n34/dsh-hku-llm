/**
 * `lib/wire/bedrock.js` — the AWS Bedrock Chat Completions façade.
 *
 * This route speaks OpenAI Chat Completions at a path that selects the model,
 * so the suite pins the two places it intentionally diverges: the body carries
 * no `stop` (the façade answers 500 when the field is present, verified against
 * every shipped Qwen deployment) and no `stream_options` (usage already arrives
 * in the final chunk). Everything else — tools, usage, `[DONE]` — is the shared
 * Chat Completions contract, so the fixtures below are real gateway frames.
 */

import { describe, expect, it } from 'vitest'

import { Config, normalizeRoutes } from '../lib/config.js'
import { buildBedrockBody, parseBedrockStream } from '../lib/wire/bedrock.js'
import { bodyOf, collect, failureOf } from './helpers/stream.js'

const routes = normalizeRoutes(Config({}))
const qwenRoute = routes['hku-qwen']
const plainModel = qwenRoute.models.find(model => model.id === 'qwen3-32b')

/** An SSE body built from payload strings, so no fixture has to hand-escape JSON. */
const sseBody = payloads => bodyOf(payloads.map(payload => `data: ${payload}\n\n`)).body

const kinds = events => events.map(event => event.kind)
const textOf = events => events.filter(event => event.kind === 'text-delta').map(event => event.text).join('')
const finishOf = events => events.find(event => event.kind === 'finish')
const usageOf = events => events.find(event => event.kind === 'usage')?.usage

describe('the shipped Qwen catalogue', () => {
  it('registers the route under the Bedrock protocol', () => {
    expect(qwenRoute).toMatchObject({
      api: 'bedrock-completions',
      baseURL: 'https://api.hku.hk/bedrock',
    })
  })

  it('ships the seven deployments the portal publishes', () => {
    expect(qwenRoute.models.map(model => model.id)).toEqual([
      'qwen3-32b',
      'qwen3-235b-a22b-2507',
      'qwen3-next-80b-a3b',
      'qwen3-coder-30b-a3b',
      'qwen3-coder-480b-a35b',
      'qwen3-coder-next',
      'qwen3-vl-235b-a22b',
    ])
  })

  it('keeps the 32K deployment on its smaller window and output cap', () => {
    expect(plainModel).toMatchObject({ contextWindow: 32768, maxTokens: 8192 })
  })

  it('declares every Qwen deployment text-only', () => {
    for (const model of qwenRoute.models) expect(model.input).toEqual(['text'])
  })
})

describe('the Bedrock request body', () => {
  const history = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]

  const body = buildBedrockBody({
    model: plainModel,
    maxTokens: 123.9,
    options: {
      system: 'Be brief.',
      messages: history,
      temperature: 0.2,
      // The harness may ask for stop sequences; this route must not forward them.
      stop: ['END', 'STOP'],
      reasoningEffort: 'high',
      tools: [{ name: 'get_weather', description: 'Weather', parameters: { type: 'object', properties: {} } }],
    },
  })

  const minimal = buildBedrockBody({ model: plainModel, maxTokens: undefined, options: { messages: history } })

  it('sends the deployment id in the body as well as the path', () => {
    expect(body.model).toBe('qwen3-32b')
  })

  it('asks for a streamed reply', () => {
    expect(body.stream).toBe(true)
  })

  // The façade returns 500 when `stop` is present, so the field is dropped even
  // when the caller supplies it.
  it('never forwards stop sequences', () => {
    expect(body).not.toHaveProperty('stop')
  })

  // Usage arrives in the final chunk without asking, and the field is not part
  // of the published Qwen schema.
  it('does not send stream_options', () => {
    expect(body).not.toHaveProperty('stream_options')
  })

  it('floors the output cap into `max_tokens`', () => {
    expect(body.max_tokens).toBe(123)
  })

  it('forwards the sampling temperature', () => {
    expect(body.temperature).toBe(0.2)
  })

  it('lets the gateway pick a tool automatically', () => {
    expect(body.tool_choice).toBe('auto')
  })

  it('wraps each tool in the Chat Completions `function` envelope', () => {
    expect(body.tools).toHaveLength(1)
    expect(body.tools[0]).toMatchObject({ type: 'function', function: { name: 'get_weather' } })
  })

  it('puts the system prompt first in the message array', () => {
    expect(body.messages[0]).toEqual({ role: 'system', content: 'Be brief.' })
  })

  // No Qwen deployment declares a reasoning map, so the field stays out.
  it('omits `reasoning_effort` for a model with no declared levels', () => {
    expect(body).not.toHaveProperty('reasoning_effort')
  })

  it('omits `stop` and `stream_options` from a minimal body too', () => {
    expect(minimal).not.toHaveProperty('stop')
    expect(minimal).not.toHaveProperty('stream_options')
  })

  it('omits `max_tokens` when no output cap is requested', () => {
    expect(minimal).not.toHaveProperty('max_tokens')
  })

  it('omits `tools` and `tool_choice` when no tool is offered', () => {
    expect(minimal).not.toHaveProperty('tools')
    expect(minimal).not.toHaveProperty('tool_choice')
  })
})

describe('the Bedrock reply', () => {
  /** The frames a live qwen3-32b stream returned for "Reply with the single word: ok". */
  const chatReply = () =>
    collect(
      parseBedrockStream(
        sseBody([
          JSON.stringify({
            id: 'chatcmpl-1',
            object: 'chat.completion.chunk',
            model: 'qwen.qwen3-32b-v1:0',
            choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
          }),
          JSON.stringify({ choices: [{ index: 0, delta: { content: 'o' }, finish_reason: null }] }),
          JSON.stringify({ choices: [{ index: 0, delta: { content: 'k' }, finish_reason: null }] }),
          JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
          JSON.stringify({
            choices: [],
            usage: { prompt_tokens: 19, completion_tokens: 2, total_tokens: 21 },
          }),
          '[DONE]',
        ]),
      ),
    )

  /** One function call whose arguments arrive in two fragments. */
  const toolReply = () =>
    collect(
      parseBedrockStream(
        sseBody([
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'tooluse_1',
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
          JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
          JSON.stringify({ choices: [], usage: { prompt_tokens: 166, completion_tokens: 21, total_tokens: 187 } }),
          '[DONE]',
        ]),
      ),
    )

  it('emits text, usage and a finish in protocol order', async () => {
    expect(kinds(await chatReply())).toEqual(['text-delta', 'text-delta', 'usage', 'finish'])
  })

  it('joins the content deltas into the answer', async () => {
    expect(textOf(await chatReply())).toBe('ok')
  })

  it('reports usage that arrived without `stream_options`', async () => {
    expect(usageOf(await chatReply())).toMatchObject({ inputTokens: 19, outputTokens: 2, totalTokens: 21 })
  })

  it('finishes a plain answer as `stop`', async () => {
    expect(finishOf(await chatReply())?.reason).toEqual({ kind: 'stop' })
  })

  it('orders a tool call as start, argument deltas, end and finish', async () => {
    expect(kinds(await toolReply())).toEqual(['tool-start', 'tool-delta', 'tool-delta', 'tool-end', 'usage', 'finish'])
  })

  it('carries the Bedrock tool-use id and name on the start event', async () => {
    const [start] = await toolReply()
    expect(start).toMatchObject({ kind: 'tool-start', id: 'tooluse_1', name: 'get_weather' })
  })

  it('joins the argument fragments the gateway split', async () => {
    const deltas = (await toolReply()).filter(event => event.kind === 'tool-delta')
    expect(deltas.map(event => event.text).join('')).toBe('{"city":"HK"}')
  })

  it('finishes a tool call as `tool-calls`', async () => {
    expect(finishOf(await toolReply())?.reason).toEqual({ kind: 'tool-calls' })
  })

  it('maps `finish_reason` `length` to a max-tokens finish', async () => {
    const events = await collect(
      parseBedrockStream(sseBody([JSON.stringify({ choices: [{ delta: { content: 'cut' }, finish_reason: 'length' }] })])),
    )
    expect(finishOf(events)?.reason).toEqual({ kind: 'max-tokens' })
  })

  it('skips a malformed frame and keeps the answer around it', async () => {
    const events = await collect(
      parseBedrockStream(
        sseBody([JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }), '{not json']),
      ),
    )
    expect(textOf(events)).toBe('ok')
    expect(finishOf(events)?.reason).toEqual({ kind: 'stop' })
  })

  it('surfaces an in-band `error` chunk as a SERVER failure with the gateway detail', async () => {
    const error = await failureOf(() =>
      collect(parseBedrockStream(sseBody([JSON.stringify({ error: { message: 'bedrock throttled' } })]))),
    )
    expect(error).toMatchObject({ code: 'SERVER' })
    expect(error?.message).toMatch(/bedrock throttled/)
  })

  it('stops reading at the `[DONE]` sentinel', async () => {
    const events = await collect(
      parseBedrockStream(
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
    const events = await collect(parseBedrockStream(sseBody([])))
    expect(kinds(events)).toEqual(['finish'])
    expect(finishOf(events)?.reason).toEqual({ kind: 'stop' })
  })
})
