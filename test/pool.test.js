/**
 * `lib/adapter.js` — per-model enablement and the credential pool.
 *
 * A stubbed `fetch` stands in for the gateway: the first key is rejected with
 * 401, the second answers a minimal SSE stream. This proves rotation, failover,
 * and disabled-model rejection without any network or credential.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Config, normalizeRoutes } from '../lib/config.js'
import { HkuAdapter } from '../lib/adapter.js'

const KEY_A = 'HKU_TEST_KEY_A'
const KEY_B = 'HKU_TEST_KEY_B'

/** The SSE stream a healthy key answers with. */
const SSE_REPLY = [
  'data: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}',
  '',
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}}',
  '',
  'data: [DONE]',
  '',
  '',
].join('\n')

const request = {
  provider: 'hku-chat',
  model: 'DeepSeek-V4-Flash',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  maxTokens: 16,
}

/** Fresh routes per test, carrying the two-key pool the fixtures rotate over. */
function testRoutes() {
  const routes = normalizeRoutes(Config({}))
  const chat = routes['hku-chat']
  chat.apiKeyEnvs = [KEY_B]
  chat.keyRefs = [KEY_A, KEY_B]
  return routes
}

function adapterFor(routes, keys) {
  return new HkuAdapter({
    routes: () => routes,
    resolveApiKeys: async () => keys.map(ref => ({ ref, key: ref })),
    logger: { info() {}, warn() {}, error() {} },
  })
}

/** A gateway where KEY_A is rejected with 401 and every other key answers SSE. */
function stubGateway(calls) {
  vi.stubGlobal('fetch', async (_url, init) => {
    const key = init.headers['api-key']
    calls.push(key)
    if (key === KEY_A) {
      return new Response('{"statusCode":401,"message":"Access denied due to missing subscription key."}', {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(SSE_REPLY, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  })
}

/** Drain one adapter stream into its chunks. */
async function stream(adapter, options) {
  const chunks = []
  for await (const chunk of adapter.stream(options)) chunks.push(chunk)
  return chunks
}

const textOf = chunks => chunks
  .filter(chunk => chunk.type === 'text-delta')
  .map(chunk => chunk.text)
  .join('')

let routes
let calls
let adapter

beforeEach(() => {
  routes = testRoutes()
  calls = []
  stubGateway(calls)
  adapter = adapterFor(routes, [KEY_A, KEY_B])
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the default route catalogue', () => {
  it('keeps the hku-chat route in the default catalogue', () => {
    expect(routes['hku-chat']).toBeDefined()
  })

  it('offers gpt-6.2-astra on the Responses route', () => {
    expect(routes['hku-responses'].models.map(model => model.id)).toContain('gpt-6.2-astra')
  })

  it('offers gpt-6.1-terra on the Responses route', () => {
    expect(routes['hku-responses'].models.map(model => model.id)).toContain('gpt-6.1-terra')
  })

  it('offers gpt-6.2-sol on the Responses route', () => {
    expect(routes['hku-responses'].models.map(model => model.id)).toContain('gpt-6.2-sol')
  })

  it('offers gpt-6-luna on the Responses route', () => {
    expect(routes['hku-responses'].models.map(model => model.id)).toContain('gpt-6-luna')
  })
})

describe('failover to a working key', () => {
  let first

  beforeEach(async () => {
    first = await stream(adapter, request)
  })

  it('makes two gateway attempts', () => {
    expect(calls).toHaveLength(2)
  })

  it('tries the rejected key before the healthy one', () => {
    expect(calls).toEqual([KEY_A, KEY_B])
  })

  it('streams the text produced by the healthy key', () => {
    expect(textOf(first)).toBe('hello')
  })

  it('ends the turn with a stop finish', () => {
    expect(first.find(chunk => chunk.type === 'finish')?.reason).toEqual({ kind: 'stop' })
  })
})

describe('rotation after a rejection', () => {
  beforeEach(async () => {
    // First request: the rejected key is followed by the working one.
    await stream(adapter, request)
    calls.length = 0
    // Second request: the healthy key goes first.
    await stream(adapter, request)
  })

  it('makes a single attempt on the next request', () => {
    expect(calls).toHaveLength(1)
  })

  it('starts the next request at the healthy key', () => {
    expect(calls).toEqual([KEY_B])
  })
})

describe('a disabled model', () => {
  beforeEach(() => {
    routes['hku-chat'].models.find(model => model.id === 'DeepSeek-V4-Flash').enabled = false
  })

  it('is omitted from the model list', async () => {
    const listed = await adapter.listModels('hku-chat')
    expect(listed.map(model => model.id)).not.toContain('DeepSeek-V4-Flash')
  })

  it('is refused with UNKNOWN_MODEL', async () => {
    await expect(stream(adapter, request)).rejects.toMatchObject({ code: 'UNKNOWN_MODEL' })
  })

  it('is refused with a message that says it is disabled', async () => {
    await expect(stream(adapter, request)).rejects.toThrow(/disabled/)
  })
})

describe('a route with no credential', () => {
  it('refuses the request with MISSING_CREDENTIAL before any attempt', async () => {
    const bare = adapterFor(routes, [])
    await expect(stream(bare, { ...request, model: 'DeepSeek-V4-Pro' })).rejects.toMatchObject({
      code: 'MISSING_CREDENTIAL',
    })
    expect(calls).toEqual([])
  })

  it('names a credential reference the user can set', async () => {
    const bare = adapterFor(routes, [])
    await expect(stream(bare, { ...request, model: 'DeepSeek-V4-Pro' })).rejects.toThrow(/HKU_TEST_KEY_A/)
  })
})
