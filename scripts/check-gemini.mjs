/**
 * Offline checks for the Gemini Service API protocol.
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

import { Config, normalizeRoutes } from '../lib/config.js'
import { HkuAdapter } from '../lib/adapter.js'
import { buildGeminiBody, parseGeminiStream } from '../lib/wire/gemini.js'
import { toGeminiMessages } from '../lib/convert.js'

const problems = []
const check = (condition, message) => {
  if (!condition) problems.push(message)
}

const bodyOf = text => new Response(text).body

async function collect(parseBody, options) {
  const events = []
  for await (const event of parseGeminiStream(parseBody, options)) events.push(event)
  return events
}

/** Drain a parser and return the text it produced, or the error it threw. */
async function textOf(parseBody, contentType = 'application/json') {
  try {
    const events = await collect(bodyOf(parseBody), { contentType })
    return { text: events.filter(event => event.kind === 'text-delta').map(event => event.text).join(''), events }
  } catch (error) {
    return { error }
  }
}

const route = normalizeRoutes(Config({}))['hku-gemini']
check(Boolean(route), 'the default catalogue lost the hku-gemini route')
check(route?.api === 'gemini-completions', `hku-gemini speaks ${route?.api}`)
check(route?.baseURL === 'https://api.hku.hk/vertexai-gemini', `hku-gemini baseURL is ${route?.baseURL}`)
check(route?.models.length === 6, `hku-gemini carries ${route?.models.length} models`)
check(
  route?.models.every(model => model.input.join(',') === 'text'),
  'a Gemini model declares a non-text modality',
)
check(
  route?.models.some(model => model.id === 'gemini-4-hydrogen'),
  'gemini-4-hydrogen is missing from the catalogue',
)
check(route?.urlContext === false, 'urlContext does not default to false')

// --- request body -------------------------------------------------------------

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
check(body.model === model.id, `body model is ${body.model}`)
check(
  JSON.stringify(Object.keys(body).sort()) === '["messages","model"]',
  `body carries unexpected top-level fields: ${Object.keys(body).join(',')}`,
)
check(
  body.messages.every(message => typeof message.content === 'string'),
  'a message content is not a plain string',
)
check(
  body.messages.every(message => ['system', 'user', 'assistant'].includes(message.role)),
  `body uses an unsupported role: ${body.messages.map(message => message.role).join(',')}`,
)
check(body.messages[0].role === 'system' && body.messages[0].content === 'Be brief.', 'the system prompt is not first')
check(
  !JSON.stringify(body).includes('tool_calls') && !JSON.stringify(body).includes('get_weather'),
  'a tool call reached the body',
)
check(
  body.messages.some(message => message.role === 'user' && /Tool result/.test(message.content) && /31C/.test(message.content)),
  'a tool result was dropped instead of folded',
)
check(
  body.messages.every((message, index) => index === 0 || body.messages[index - 1].role !== message.role),
  `adjacent roles were not merged: ${body.messages.map(message => message.role).join(',')}`,
)

// An empty turn has no meaning on this protocol and is refused, so it is omitted.
const withEmpty = toGeminiMessages({
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    { role: 'user', content: [] },
  ],
})
check(withEmpty.length === 1, `an empty turn was sent: ${JSON.stringify(withEmpty)}`)

// The only tool this gateway serves, and only when the route asks for it.
const withContext = buildGeminiBody({ ...request, route: { ...route, urlContext: true } })
check(
  JSON.stringify(withContext.tools) === '[{"url_context":{}}]',
  `url_context tool is ${JSON.stringify(withContext.tools)}`,
)

// An image is refused loudly, exactly as on the other routes.
const imageOptions = {
  messages: [{ role: 'user', content: [{ type: 'image', data: 'x' }] }],
}
try {
  toGeminiMessages(imageOptions)
  problems.push('an image block was accepted instead of refused')
} catch (error) {
  check(error.code === 'UNSUPPORTED_CONTENT', `image block raised ${error.code}`)
}

// --- reply shapes -------------------------------------------------------------

// OpenAI-shaped completion: the shape a translation layer is most likely to emit.
const openai = await textOf(
  JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: 'Hello there.' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 },
  }),
)
check(openai.text === 'Hello there.', `OpenAI-shaped body produced ${JSON.stringify(openai.text)}`)
const openaiUsage = openai.events?.find(event => event.kind === 'usage')?.usage
check(openaiUsage?.inputTokens === 9 && openaiUsage?.outputTokens === 3, `usage was ${JSON.stringify(openaiUsage)}`)
check(openai.events?.find(event => event.kind === 'finish')?.reason.kind === 'stop', 'OpenAI-shaped finish is not stop')

// Vertex-shaped reply: candidates with text parts and usageMetadata.
const vertex = await textOf(
  JSON.stringify({
    candidates: [
      { content: { role: 'model', parts: [{ text: 'Paris' }, { text: '.' }] }, finishReason: 'STOP' },
    ],
    usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, totalTokenCount: 6 },
  }),
)
check(vertex.text === 'Paris.', `Vertex-shaped body produced ${JSON.stringify(vertex.text)}`)
const vertexUsage = vertex.events?.find(event => event.kind === 'usage')?.usage
check(vertexUsage?.inputTokens === 4 && vertexUsage?.totalTokens === 6, `Vertex usage was ${JSON.stringify(vertexUsage)}`)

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
check(thinking.text === 'Answer.', `thought parts leaked into the text: ${JSON.stringify(thinking.text)}`)
check(
  thinking.events?.some(event => event.kind === 'reasoning-delta' && event.text === 'weighing options'),
  'thought parts were not reported as reasoning',
)

// MAX_TOKENS must reach the harness as a truncation, not a normal stop.
const truncated = await textOf(
  JSON.stringify({ candidates: [{ content: { parts: [{ text: 'partial' }] }, finishReason: 'MAX_TOKENS' }] }),
)
check(
  truncated.events?.find(event => event.kind === 'finish')?.reason.kind === 'max-tokens',
  'MAX_TOKENS did not map to max-tokens',
)

// A batched array is what a streaming Vertex call returns without SSE framing.
const batched = await textOf(
  JSON.stringify([
    { candidates: [{ content: { parts: [{ text: 'one ' }] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [{ text: 'two' }] }, finishReason: 'STOP' }] },
  ]),
)
check(batched.text === 'one two', `batched body produced ${JSON.stringify(batched.text)}`)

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
check(sse.text === 'Hello', `SSE body produced ${JSON.stringify(sse.text)}`)
check(sse.events?.find(event => event.kind === 'usage')?.usage.totalTokens === 4, 'SSE usage was not read')

// SSE that arrives labelled as JSON still parses.
const mislabelled = await textOf('data: {"candidates":[{"content":{"parts":[{"text":"streamed"}]}}]}\n\n', 'application/json')
check(mislabelled.text === 'streamed', `mislabelled stream produced ${JSON.stringify(mislabelled.text)}`)

// --- refusals -----------------------------------------------------------------

const inBandError = await textOf(JSON.stringify({ error: { message: 'model overloaded' } }))
check(inBandError.error?.code === 'SERVER', `in-band error raised ${inBandError.error?.code}`)
check(/model overloaded/.test(inBandError.error?.message || ''), 'in-band error lost the gateway detail')

const blocked = await textOf(
  JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' }, candidates: [] }),
)
check(blocked.error?.code === 'CONTENT_FILTERED', `a blocked prompt raised ${blocked.error?.code || 'nothing'}`)

const empty = await textOf('')
check(empty.error?.code === 'EMPTY_RESPONSE', `an empty body raised ${empty.error?.code || 'nothing'}`)

const garbage = await textOf('<html>not json</html>')
check(garbage.error?.code === 'SERVER', `a non-JSON body raised ${garbage.error?.code || 'nothing'}`)

// --- adapter dispatch ---------------------------------------------------------

const routes = normalizeRoutes(Config({}))
const adapter = new HkuAdapter({
  routes: () => routes,
  resolveApiKeys: async () => [{ ref: 'HKU_TEST_KEY', key: 'HKU_TEST_KEY' }],
  logger: { info() {}, warn() {}, error() {} },
})

let seen
globalThis.fetch = async (url, init) => {
  seen = { url, headers: init.headers, body: JSON.parse(init.body) }
  return new Response(
    JSON.stringify({
      choices: [{ index: 0, message: { role: 'assistant', content: 'dispatched' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

const chunks = []
for await (const chunk of adapter.stream({
  provider: 'hku-gemini',
  model: 'gemini-2.5-flash',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  maxTokens: 64,
  tools: [{ name: 'get_weather', parameters: { type: 'object', properties: {} } }],
})) {
  chunks.push(chunk)
}

check(seen?.url === 'https://api.hku.hk/vertexai-gemini/chat/completions', `dispatched to ${seen?.url}`)
check(seen?.headers['api-key'] === 'HKU_TEST_KEY', 'the api-key header is missing')
check(seen?.headers.accept === 'application/json', `accept header is ${seen?.headers.accept}`)
check(!('tools' in (seen?.body || {})), 'function definitions reached the gateway')
check(seen?.body?.messages?.length === 1, 'the dispatched messages are wrong')

const assembled = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
check(assembled === 'dispatched', `assembled text was ${JSON.stringify(assembled)}`)
check(
  chunks.some(chunk => chunk.type === 'block-start' && chunk.blockType === 'text'),
  'no text block was opened',
)
check(
  chunks.some(chunk => chunk.type === 'block-end' && chunk.block?.type === 'text'),
  'the text block was not closed',
)
check(chunks[chunks.length - 1]?.type === 'finish', 'the stream did not end with a finish')
check(chunks[chunks.length - 1]?.reason?.kind === 'stop', 'the finish was not a stop')

if (problems.length) {
  console.error('gemini check failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log('gemini check passed')
console.log(
  `  body: ${route.models.length} models · reply: JSON, SSE, batched · refusals: filtered, empty, in-band`,
)
