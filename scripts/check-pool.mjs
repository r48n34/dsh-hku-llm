/**
 * Offline checks for per-model enablement and the credential pool.
 *
 * A stubbed `fetch` stands in for the gateway: the first key is rejected with
 * 401, the second answers a minimal SSE stream. This proves rotation, failover,
 * and disabled-model rejection without any network or credential.
 */

import { Config, normalizeRoutes } from '../lib/config.js'
import { HkuAdapter } from '../lib/adapter.js'

const problems = []
const check = (condition, message) => {
  if (!condition) problems.push(message)
}

const routes = normalizeRoutes(Config({}))
const chat = routes['hku-chat']
check(Boolean(chat), 'the default catalogue lost the hku-chat route')
check(routes['hku-responses'].models.some(model => model.id === 'gpt-6.2-astra'), 'gpt-6.2-astra is missing from the catalogue')
check(routes['hku-responses'].models.some(model => model.id === 'gpt-6.1-terra'), 'gpt-6.1-terra is missing from the catalogue')
check(routes['hku-responses'].models.some(model => model.id === 'gpt-6.2-sol'), 'gpt-6.2-sol is missing from the catalogue')
check(routes['hku-responses'].models.some(model => model.id === 'gpt-6-luna'), 'gpt-6-luna is missing from the catalogue')

chat.apiKeyEnvs = ['HKU_TEST_KEY_B']
chat.keyRefs = ['HKU_TEST_KEY_A', 'HKU_TEST_KEY_B']

const calls = []
globalThis.fetch = async (_url, init) => {
  const key = init.headers['api-key']
  calls.push(key)
  if (key === 'HKU_TEST_KEY_A') {
    return new Response('{"statusCode":401,"message":"Access denied due to missing subscription key."}', {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  }
  const sse = [
    'data: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}',
    '',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}}',
    '',
    'data: [DONE]',
    '',
    '',
  ].join('\n')
  return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

const adapter = new HkuAdapter({
  routes: () => routes,
  resolveApiKeys: async () => [
    { ref: 'HKU_TEST_KEY_A', key: 'HKU_TEST_KEY_A' },
    { ref: 'HKU_TEST_KEY_B', key: 'HKU_TEST_KEY_B' },
  ],
  logger: { info() {}, warn() {}, error() {} },
})

const stream = async options => {
  const chunks = []
  for await (const chunk of adapter.stream(options)) chunks.push(chunk)
  return chunks
}

const request = {
  provider: 'hku-chat',
  model: 'DeepSeek-V4-Flash',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  maxTokens: 16,
}

// First request: the rejected key is followed by the working one.
const first = await stream(request)
const text = first.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
const finish = first.find(chunk => chunk.type === 'finish')
check(calls.length === 2, `expected two gateway attempts, got ${calls.length}`)
check(calls[0] === 'HKU_TEST_KEY_A' && calls[1] === 'HKU_TEST_KEY_B', `attempt order was ${calls.join(' -> ')}`)
check(text === 'hello', `stream text was ${JSON.stringify(text)}`)
check(finish?.reason?.kind === 'stop', `finish was ${finish?.reason?.kind}`)

// Second request: the cursor advanced, so the healthy key goes first.
calls.length = 0
await stream(request)
check(calls.length === 1, `rotation should start at the healthy key, got ${calls.length} attempts`)
check(calls[0] === 'HKU_TEST_KEY_B', `rotation started at ${calls[0]}`)

// Disabled models are not offered and cannot be called.
const target = chat.models.find(model => model.id === 'DeepSeek-V4-Flash')
target.enabled = false
const listed = await adapter.listModels('hku-chat')
check(!listed.some(model => model.id === 'DeepSeek-V4-Flash'), 'a disabled model is still listed')
try {
  await stream(request)
  problems.push('a disabled model was dispatched instead of failing')
} catch (error) {
  check(error.code === 'UNKNOWN_MODEL', `disabled model raised ${error.code}: ${error.message}`)
  check(/disabled/.test(error.message), `disabled-model message does not say so: ${error.message}`)
}

// Missing credentials are reported before any request.
const bare = new HkuAdapter({
  routes: () => routes,
  resolveApiKeys: async () => [],
  logger: { info() {}, warn() {}, error() {} },
})
try {
  for await (const _chunk of bare.stream({ ...request, model: 'DeepSeek-V4-Pro' })) {
    /* drain */
  }
  problems.push('a route with no credential still dispatched')
} catch (error) {
  check(error.code === 'MISSING_CREDENTIAL', `missing key raised ${error.code}`)
  check(/HKU_TEST_KEY_A/.test(error.message), 'missing-key message does not name the reference')
}

if (problems.length) {
  console.error('pool check failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log('pool check passed')
console.log(`  failover: ${calls.length ? 'exercised' : 'ok'} · rotation: ok · disabled model: rejected`)
