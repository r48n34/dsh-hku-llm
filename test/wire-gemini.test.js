/**
 * `lib/wire/gemini.js` — the Gemini Service API protocol.
 *
 * The gateway serves one operation here (`chat/completions`), documents only a
 * model id and a string-`content` message array, and publishes no streaming
 * variant. Two things are therefore asserted over fixtures rather than live:
 *
 * - the request body never carries a field the published schema does not have
 *   (`stream`, `max_tokens`, `temperature`, any `tools` entry but `url_context`);
 * - the reply parser accepts every shape the service may answer with — an OpenAI
 *   `chat.completion`, a Vertex `candidates` envelope, SSE framing, a batched
 *   array — and reports refusals as failures instead of empty answers.
 *
 * The last block dispatches one request through the real adapter against a
 * stubbed `fetch`, so route lookup, body building, parsing and assembly are
 * proven together without a network or a credential.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Config, normalizeRoutes } from '../lib/config.js'
import { HkuAdapter } from '../lib/adapter.js'
import { buildGeminiBody, parseGeminiStream } from '../lib/wire/gemini.js'
import { toGeminiMessages } from '../lib/convert.js'
import { bodyOf, collect, failureOf } from './helpers/stream.js'

/** Drain the parser for one reply body and return the events it produced. */
async function eventsOf(text, contentType = 'application/json') {
  return collect(parseGeminiStream(bodyOf([text]).body, { contentType }))
}

/** Drain a parser and return the text it produced, or the error it threw. */
async function textOf(text, contentType = 'application/json') {
  try {
    const events = await eventsOf(text, contentType)
    return { text: events.filter(event => event.kind === 'text-delta').map(event => event.text).join(''), events }
  } catch (error) {
    return { error }
  }
}

const routes = normalizeRoutes(Config({}))
const route = routes['hku-gemini']
const model = route.models[0]

const request = {
  model,
  route,
  maxTokens: 4096,
  options: {
    system: 'Be brief.',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Hello' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Checking.' },
          { type: 'tool-call', id: 'call_1', name: 'get_weather', arguments: '{"city":"HK"}' },
        ],
      },
      { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: '31C' }] },
      { role: 'user', content: [{ type: 'text', text: 'Thanks' }] },
    ],
    tools: [
      {
        name: 'get_weather',
        description: 'Weather',
        parameters: { type: 'object', properties: { city: { type: 'string' } } },
      },
    ],
  },
}

const body = buildGeminiBody(request)
const withContext = buildGeminiBody({ ...request, route: { ...route, urlContext: true } })

const withEmpty = toGeminiMessages({
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    { role: 'user', content: [] },
  ],
})

// Reply fixtures, parsed once: the assertions below are about the events, not
// about re-reading the same body.

// OpenAI-shaped completion: the shape a translation layer is most likely to emit.
const openai = await textOf(
  JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: 'Hello there.' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 },
  }),
)

// Vertex-shaped reply: candidates with text parts and usageMetadata.
const vertex = await textOf(
  JSON.stringify({
    candidates: [
      { content: { role: 'model', parts: [{ text: 'Paris' }, { text: '.' }] }, finishReason: 'STOP' },
    ],
    usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, totalTokenCount: 6 },
  }),
)

// A thinking trace is reasoning, not answer text.
const thinking = await textOf(
  JSON.stringify({
    candidates: [
      {
        content: { parts: [{ text: 'weighing options', thought: true }, { text: 'Answer.' }] },
        finishReason: 'STOP',
      },
    ],
  }),
)

// MAX_TOKENS must reach the harness as a truncation, not a normal stop.
const truncated = await textOf(
  JSON.stringify({ candidates: [{ content: { parts: [{ text: 'partial' }] }, finishReason: 'MAX_TOKENS' }] }),
)

// A batched array is what a streaming Vertex call returns without SSE framing.
const batched = await textOf(
  JSON.stringify([
    { candidates: [{ content: { parts: [{ text: 'one ' }] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [{ text: 'two' }] }, finishReason: 'STOP' }] },
  ]),
)

// SSE with OpenAI-style deltas, even though this route is asked for JSON.
const sse = await textOf(
  [
    'data: {"choices":[{"delta":{"content":"Hel"},"finish_reason":null}]}',
    '',
    'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":2}}',
    '',
    'data: [DONE]',
    '',
    '',
  ].join('\n'),
  'text/event-stream',
)

// SSE that arrives labelled as JSON still parses.
const mislabelled = await textOf(
  'data: {"candidates":[{"content":{"parts":[{"text":"streamed"}]}}]}\n\n',
  'application/json',
)

const inBandError = await textOf(JSON.stringify({ error: { message: 'model overloaded' } }))
const blocked = await textOf(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' }, candidates: [] }))
const empty = await textOf('')
const garbage = await textOf('<html>not json</html>')

describe('the default hku-gemini route', () => {
  it('keeps the hku-gemini route in the default catalogue', () => {
    expect(route).toBeDefined()
  })

  it('speaks the gemini-completions protocol', () => {
    expect(route.api).toBe('gemini-completions')
  })

  it('targets the published Vertex Gemini base URL', () => {
    expect(route.baseURL).toBe('https://api.hku.hk/vertexai-gemini')
  })

  it('carries the six published Gemini deployments', () => {
    expect(route.models).toHaveLength(6)
  })

  it('declares every Gemini model as text-only', () => {
    for (const candidate of route.models) expect(candidate.input).toEqual(['text'])
  })

  it('offers gemini-4-hydrogen', () => {
    expect(route.models.map(candidate => candidate.id)).toContain('gemini-4-hydrogen')
  })

  it('leaves urlContext off by default', () => {
    expect(route.urlContext).toBe(false)
  })
})

describe('the request body', () => {
  it('sends the selected model id', () => {
    expect(body.model).toBe(model.id)
  })

  it('sends only model and messages at the top level', () => {
    expect(Object.keys(body).sort()).toEqual(['messages', 'model'])
  })

  it('sends every message content as a plain string', () => {
    for (const message of body.messages) expect(typeof message.content).toBe('string')
  })

  it('uses only the three documented roles', () => {
    for (const message of body.messages) expect(['system', 'user', 'assistant']).toContain(message.role)
  })

  it('puts the system prompt first', () => {
    expect(body.messages[0]).toMatchObject({ role: 'system', content: 'Be brief.' })
  })

  it('folds tool calls out instead of forwarding them', () => {
    // The policy refuses every tools entry but url_context, so a call the model
    // made previously cannot be replayed.
    expect(JSON.stringify(body)).not.toContain('tool_calls')
    expect(JSON.stringify(body)).not.toContain('get_weather')
  })

  it('folds a tool result into a user message', () => {
    const folded = body.messages.find(message => message.role === 'user' && /Tool result/.test(message.content))
    expect(folded).toBeDefined()
    expect(folded.content).toMatch(/31C/)
  })

  it('never leaves two adjacent messages of the same role', () => {
    for (let index = 1; index < body.messages.length; index += 1) {
      expect(body.messages[index].role).not.toBe(body.messages[index - 1].role)
    }
  })

  it('omits an empty turn instead of sending it', () => {
    // An empty turn has no meaning on this protocol and is refused, so it is omitted.
    expect(withEmpty).toHaveLength(1)
  })

  it('adds url_context as the only tool when the route asks for it', () => {
    // The only tool this gateway serves, and only when the route asks for it.
    expect(withContext.tools).toEqual([{ url_context: {} }])
  })

  it('refuses an image block with UNSUPPORTED_CONTENT', async () => {
    // An image is refused loudly, exactly as on the other routes.
    const error = await failureOf(() =>
      toGeminiMessages({ messages: [{ role: 'user', content: [{ type: 'image', data: 'x' }] }] }),
    )
    expect(error?.code).toBe('UNSUPPORTED_CONTENT')
  })
})

describe('reply shapes', () => {
  it('reads the text from an OpenAI chat.completion', () => {
    expect(openai.text).toBe('Hello there.')
  })

  it('reads usage from the OpenAI vocabulary', () => {
    const usage = openai.events?.find(event => event.kind === 'usage')?.usage
    expect(usage).toEqual({ inputTokens: 9, outputTokens: 3, totalTokens: 12 })
  })

  it('maps an OpenAI stop to a stop finish', () => {
    expect(openai.events?.find(event => event.kind === 'finish')?.reason).toEqual({ kind: 'stop' })
  })

  it('joins Vertex candidate parts into one answer', () => {
    expect(vertex.text).toBe('Paris.')
  })

  it('reads usage from the Vertex vocabulary', () => {
    const usage = vertex.events?.find(event => event.kind === 'usage')?.usage
    expect(usage).toEqual({ inputTokens: 4, outputTokens: 2, totalTokens: 6 })
  })

  it('keeps thought parts out of the answer text', () => {
    expect(thinking.text).toBe('Answer.')
  })

  it('reports thought parts as reasoning deltas', () => {
    expect(thinking.events).toContainEqual({ kind: 'reasoning-delta', text: 'weighing options' })
  })

  it('maps MAX_TOKENS to max-tokens', () => {
    expect(truncated.events?.find(event => event.kind === 'finish')?.reason).toEqual({ kind: 'max-tokens' })
  })

  it('replays a batched JSON array as one stream', () => {
    expect(batched.text).toBe('one two')
  })

  it('reads an SSE reply even when the route asked for JSON', () => {
    expect(sse.text).toBe('Hello')
  })

  it('reads usage from an SSE stream', () => {
    expect(sse.events?.find(event => event.kind === 'usage')?.usage?.totalTokens).toBe(4)
  })

  it('parses an event stream that is labelled as JSON', () => {
    expect(mislabelled.text).toBe('streamed')
  })
})

describe('refusals', () => {
  it('raises an in-band error as a SERVER failure', () => {
    expect(inBandError.error?.code).toBe('SERVER')
  })

  it('keeps the gateway detail in the in-band error message', () => {
    expect(inBandError.error?.message).toMatch(/model overloaded/)
  })

  it('classifies a blocked prompt as CONTENT_FILTERED', () => {
    expect(blocked.error?.code).toBe('CONTENT_FILTERED')
  })

  it('classifies an empty body as EMPTY_RESPONSE', () => {
    expect(empty.error?.code).toBe('EMPTY_RESPONSE')
  })

  it('classifies a non-JSON body as SERVER', () => {
    expect(garbage.error?.code).toBe('SERVER')
  })
})

describe('adapter dispatch', () => {
  let seen
  let chunks

  beforeEach(async () => {
    seen = undefined
    chunks = []
    const dispatchRoutes = normalizeRoutes(Config({}))
    const adapter = new HkuAdapter({
      routes: () => dispatchRoutes,
      resolveApiKeys: async () => [{ ref: 'HKU_TEST_KEY', key: 'HKU_TEST_KEY' }],
      logger: { info() {}, warn() {}, error() {} },
    })

    vi.stubGlobal('fetch', async (url, init) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) }
      return new Response(
        JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content: 'dispatched' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    for await (const chunk of adapter.stream({
      provider: 'hku-gemini',
      model: 'gemini-2.5-flash',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      maxTokens: 64,
      tools: [{ name: 'get_weather', parameters: { type: 'object', properties: {} } }],
    })) {
      chunks.push(chunk)
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("posts to the route's chat/completions URL", () => {
    expect(seen.url).toBe('https://api.hku.hk/vertexai-gemini/chat/completions')
  })

  it('authenticates with the api-key header', () => {
    expect(seen.headers['api-key']).toBe('HKU_TEST_KEY')
  })

  it('asks the gateway for a JSON reply', () => {
    expect(seen.headers.accept).toBe('application/json')
  })

  it('does not forward the harness tool set', () => {
    expect(seen.body).not.toHaveProperty('tools')
  })

  it('sends the conversation messages', () => {
    expect(seen.body.messages).toHaveLength(1)
  })

  it('assembles the reply text', () => {
    const assembled = chunks
      .filter(chunk => chunk.type === 'text-delta')
      .map(chunk => chunk.text)
      .join('')
    expect(assembled).toBe('dispatched')
  })

  it('opens a text block', () => {
    expect(chunks.filter(chunk => chunk.type === 'block-start').map(chunk => chunk.blockType)).toContain('text')
  })

  it('closes the text block', () => {
    expect(chunks.filter(chunk => chunk.type === 'block-end').map(chunk => chunk.block?.type)).toContain('text')
  })

  it('ends the stream with a finish chunk', () => {
    expect(chunks.at(-1).type).toBe('finish')
  })

  it('finishes with a stop reason', () => {
    expect(chunks.at(-1).reason).toEqual({ kind: 'stop' })
  })
})

// --- toolCalling opt-in -----------------------------------------------------
// The endpoint answers a function-tool turn and streams, but answers 500 to any
// structured tool history. The opt-in therefore projects the harness tools and
// flattens what cannot be replayed.

const toolRoute = { ...route, toolCalling: true }
const toolBody = buildGeminiBody({ ...request, route: toolRoute })

// A streamed OpenAI tool call, split across two chunks the way the gateway sends it.
const toolChunk = (toolCalls, finishReason) =>
  'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: toolCalls }, finish_reason: finishReason }] })
const openaiToolCall = await eventsOf(
  [
    toolChunk([{ index: 0, id: 'call_1', function: { name: 'get_weather', arguments: '{"city":' } }], null),
    '',
    toolChunk([{ index: 0, function: { arguments: '"HK"}' } }], 'tool_calls'),
    '',
    'data: [DONE]',
    '',
    '',
  ].join('\n'),
  'text/event-stream',
)

// A Vertex reply that carries the call as a part instead.
const vertexToolCall = await eventsOf(
  JSON.stringify({
    candidates: [
      { content: { parts: [{ functionCall: { name: 'get_weather', args: { city: 'HK' } } }] }, finishReason: 'STOP' },
    ],
  }),
)

describe('the toolCalling opt-in', () => {
  it('asks for a streamed reply', () => {
    expect(toolBody.stream).toBe(true)
  })

  it('asks for usage on the stream', () => {
    expect(toolBody.stream_options).toEqual({ include_usage: true })
  })

  it('sends the request output cap as max_tokens', () => {
    expect(toolBody.max_tokens).toBe(4096)
  })

  it('projects the harness tool set in Chat Completions form', () => {
    expect(toolBody.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'get_weather',
          description: 'Weather',
          parameters: { type: 'object', properties: { city: { type: 'string' } } },
        },
      },
    ])
  })

  it('lets the model choose a tool', () => {
    expect(toolBody.tool_choice).toBe('auto')
  })

  it('renders a replayed call as assistant text instead of a tool_calls field', () => {
    const assistant = toolBody.messages.find(message => message.role === 'assistant')
    expect(assistant.content).toContain('Called get_weather({"city":"HK"})')
    expect(JSON.stringify(toolBody)).not.toContain('"tool_calls"')
  })

  it('still folds the tool result into user text', () => {
    const folded = toolBody.messages.find(message => message.role === 'user' && /Tool result/.test(message.content))
    expect(folded.content).toMatch(/31C/)
  })

  it('keeps every message content a plain string', () => {
    for (const message of toolBody.messages) expect(typeof message.content).toBe('string')
  })

  it('prefers the harness tool set over url_context', () => {
    const both = buildGeminiBody({ ...request, route: { ...toolRoute, urlContext: true } })
    expect(both.tools[0].type).toBe('function')
  })

  it('turns a streamed OpenAI tool call into tool chunks', () => {
    expect(openaiToolCall.filter(event => event.kind === 'tool-start')).toEqual([
      { kind: 'tool-start', key: '0', id: 'call_1', name: 'get_weather' },
    ])
  })

  it('joins the streamed arguments of that call', () => {
    const argumentsText = openaiToolCall
      .filter(event => event.kind === 'tool-delta')
      .map(event => event.text)
      .join('')
    expect(argumentsText).toBe('{"city":"HK"}')
  })

  it('closes the call and reports a tool-calls finish', () => {
    expect(openaiToolCall).toContainEqual({ kind: 'tool-end', key: '0' })
    expect(openaiToolCall.find(event => event.kind === 'finish')?.reason).toEqual({ kind: 'tool-calls' })
  })

  it('reads a Vertex functionCall part', () => {
    expect(vertexToolCall).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'tool-start', name: 'get_weather' }),
        expect.objectContaining({ kind: 'tool-delta', text: '{"city":"HK"}' }),
      ]),
    )
  })

  it('still finishes a tool-calls stream as tool-calls', () => {
    expect(vertexToolCall.find(event => event.kind === 'finish')?.reason).toEqual({ kind: 'tool-calls' })
  })
})
