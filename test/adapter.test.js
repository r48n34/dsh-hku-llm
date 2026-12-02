/**
 * `lib/adapter.js` — the streaming loop every HKU route goes through.
 *
 * A live gateway cannot be asked for these edges, so fake gateways sit in front
 * of `fetch`: an unknown route or a withdrawn plugin fails before any I/O, a
 * non-auth status is not retried, a 401 body that echoes the key comes back
 * redacted, configuration headers cannot replace the credential header, an abort
 * is a finish rather than a throw, a stream that produced nothing is a failure
 * rather than an empty answer, and the rotation bookkeeping keeps the documented
 * order and TTLs. The protocol URL and the output-cap precedence are pinned at
 * the same request seam.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Config, normalizeRoutes } from '../lib/config.js'
import { HkuAdapter } from '../lib/adapter.js'
import { collect, encoder, failureOf } from './helpers/stream.js'

const routes = normalizeRoutes(Config({}))
const SECRET = 'sk-hku-test-secret-123456'

/**
 * The route table built from what the settings page actually persists: a
 * `models` list and nothing else, no `baseURL`, no `api`. The shipped
 * `Config({})` above cannot catch a protocol regression, because its catalogue
 * carries `api` explicitly; this shape can.
 */
const savedRoutes = normalizeRoutes(
  Config({
    providers: {
      'hku-chat': { models: [{ id: 'DeepSeek-V4-Flash', name: 'DeepSeek V4 Flash' }] },
      'hku-gemini': { models: [{ id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' }] },
      'hku-qwen': { models: [{ id: 'qwen3-32b', name: 'Qwen3 32B' }] },
    },
  }),
)

const request = {
  provider: 'hku-chat',
  model: 'DeepSeek-V4-Flash',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  maxTokens: 16,
}

/** An adapter over the shipped routes, with one resolvable credential. */
function adapterFor(overrides = {}) {
  return new HkuAdapter({
    routes: () => routes,
    resolveApiKeys: async () => [{ ref: 'HKU_TEST_KEY', key: SECRET }],
    logger: { info() {}, warn() {}, error() {} },
    ...overrides,
  })
}

/** Two credentials, so a status can be tried against a second one. */
const twoKeys = async () => [
  { ref: 'KEY_A', key: 'key-A-123456' },
  { ref: 'KEY_B', key: 'key-B-123456' },
]

/** A deep copy of the shipped routes, for one test to edit. */
const copyRoutes = () => structuredClone(routes)

/** The shipped routes with one model switched off, as a settings write would. */
function routesWithoutModel(routeId, modelId) {
  const copy = copyRoutes()
  copy[routeId].models.find(model => model.id === modelId).enabled = false
  return copy
}

/** The shipped routes with extra deployment headers on one route. */
function routesWithHeaders(routeId, headers) {
  const copy = copyRoutes()
  copy[routeId].headers = headers
  return copy
}

const spoofed = routesWithHeaders('hku-chat', { 'api-key': 'attacker', 'x-deployment': 'blue' })

/** A minimal successful Chat Completions stream. */
const okReply = text =>
  new Response(
    [
      JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] }),
      JSON.stringify({
        choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    ]
      .map(payload => `data: ${payload}\n\n`)
      .join(''),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  )

/** The error a synchronous call throws, or `undefined` when it does not. */
function thrownBy(fn) {
  try {
    fn()
    return undefined
  } catch (error) {
    return error
  }
}

/**
 * Capture the URL, headers and decoded JSON body of one request.
 *
 * The reply is a valid Chat Completions stream so a route's parser accepts it,
 * whichever protocol the route speaks.
 */
async function sentRequest(adapter, options = request) {
  let seen
  vi.stubGlobal('fetch', async (url, init) => {
    seen = { url, headers: init.headers, body: JSON.parse(init.body) }
    return okReply('ok')
  })
  await collect(adapter.stream(options))
  return seen
}

/** Key refs in the order `orderKeys` returned them. */
const refs = entries => entries.map(entry => entry.ref).join(',')

beforeEach(() => {
  // No test may reach the network: a call that slips past the fake gateway fails
  // loudly here instead of touching the real HKU endpoint.
  vi.stubGlobal('fetch', () => {
    throw new Error('a test reached the network')
  })
})

afterEach(() => {
  // A leaked clock or fake gateway would let the next test prove the wrong thing.
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('route and model gates', () => {
  it('rejects a provider that is not a configured route, naming it in the message', async () => {
    const failure = await failureOf(() => collect(adapterFor().stream({ ...request, provider: 'hku-nope' })))
    expect(failure).toMatchObject({ code: 'NO_ADAPTER' })
    expect(failure.message).toMatch(/hku-nope/)
  })

  it('reports providerInfo for an unknown provider as NO_ADAPTER', () => {
    expect(thrownBy(() => adapterFor().providerInfo('hku-nope'))).toMatchObject({ code: 'NO_ADAPTER' })
  })

  it('does not dispatch a request while the routes are disabled', async () => {
    const failure = await failureOf(() => collect(adapterFor({ enabled: () => false }).stream(request)))
    expect(failure).toMatchObject({ code: 'NO_ADAPTER' })
  })

  it('lists no models while the routes are disabled', async () => {
    await expect(adapterFor({ enabled: () => false }).listModels('hku-chat')).resolves.toEqual([])
  })

  it('refuses to resolve a model while the routes are disabled', async () => {
    await expect(adapterFor({ enabled: () => false }).resolveModel('hku-chat', request.model)).rejects.toMatchObject({
      code: 'NO_ADAPTER',
    })
  })

  it('reports itself enabled unless the settings switch turns the routes off', () => {
    expect(adapterFor().isEnabled()).toBe(true)
    expect(adapterFor({ enabled: () => false }).isEnabled()).toBe(false)
  })

  it('reports an unknown model with the enabled ids it could have used', async () => {
    const failure = await failureOf(() => collect(adapterFor().stream({ ...request, model: 'not-a-model' })))
    expect(failure).toMatchObject({ code: 'UNKNOWN_MODEL' })
    expect(failure.message).toMatch(/available:/)
  })

  it('fails every gate before a request reaches the gateway', async () => {
    const fetch = vi.fn(async () => okReply('unexpected'))
    vi.stubGlobal('fetch', fetch)

    const failures = [
      await failureOf(() => collect(adapterFor().stream({ ...request, provider: 'hku-nope' }))),
      await failureOf(() => collect(adapterFor({ enabled: () => false }).stream(request))),
      await failureOf(() => collect(adapterFor().stream({ ...request, model: 'not-a-model' }))),
      await failureOf(() =>
        collect(adapterFor({ routes: () => routesWithoutModel('hku-chat', request.model) }).stream(request)),
      ),
    ]

    expect(failures.map(failure => failure?.code)).toEqual([
      'NO_ADAPTER',
      'NO_ADAPTER',
      'UNKNOWN_MODEL',
      'UNKNOWN_MODEL',
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('resolves the key pool for the route that serves the request', async () => {
    const resolveApiKeys = vi.fn(async () => [{ ref: 'HKU_TEST_KEY', key: SECRET }])
    const { headers } = await sentRequest(adapterFor({ resolveApiKeys }))

    expect(resolveApiKeys).toHaveBeenCalledWith(routes['hku-chat'], undefined)
    expect(headers['api-key']).toBe(SECRET)
  })

  it('fails with MISSING_CREDENTIAL when no key resolves, naming the reference to set', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    const failure = await failureOf(() => collect(adapterFor({ resolveApiKeys: async () => [] }).stream(request)))

    expect(failure).toMatchObject({ code: 'MISSING_CREDENTIAL' })
    expect(failure.message).toContain('HKU_OPENAI_API_KEY')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('hides a disabled model from the route listing', async () => {
    const adapter = adapterFor({ routes: () => routesWithoutModel('hku-chat', request.model) })
    const listed = await adapter.listModels('hku-chat')
    expect(listed.map(model => model.id)).not.toContain(request.model)
  })

  it('refuses a disabled model with a message that says it is disabled', async () => {
    const failure = await failureOf(() =>
      collect(adapterFor({ routes: () => routesWithoutModel('hku-chat', request.model) }).stream(request)),
    )
    expect(failure).toMatchObject({ code: 'UNKNOWN_MODEL' })
    expect(failure.message).toMatch(/disabled/)
  })
})

describe("statuses that are not the key's fault", () => {
  it('does not retry a 404 with the next configured key', async () => {
    let attempts = 0
    vi.stubGlobal('fetch', async () => {
      attempts += 1
      return new Response('{"statusCode":404,"message":"Resource not found"}', { status: 404 })
    })

    const failure = await failureOf(() => collect(adapterFor({ resolveApiKeys: twoKeys }).stream(request)))

    expect(failure).toMatchObject({ code: 'NOT_FOUND' })
    expect(attempts).toBe(1)
  })

  it('does not retry a 400 even with another key configured', async () => {
    let attempts = 0
    vi.stubGlobal('fetch', async () => {
      attempts += 1
      return new Response('{"message":"model not supported"}', { status: 400 })
    })

    const failure = await failureOf(() => collect(adapterFor({ resolveApiKeys: twoKeys }).stream(request)))

    expect(failure).toMatchObject({ code: 'BAD_REQUEST' })
    expect(attempts).toBe(1)
  })

  // A 401 on every key exhausts the pool and reports the last failure as AUTH.
  it('reports AUTH with the credential reference once a two-key pool is exhausted', async () => {
    let attempts = 0
    vi.stubGlobal('fetch', async () => {
      attempts += 1
      return new Response('{"statusCode":401,"message":"Access denied due to missing subscription key."}', {
        status: 401,
      })
    })

    const failure = await failureOf(() => collect(adapterFor({ resolveApiKeys: twoKeys }).stream(request)))

    expect(failure).toMatchObject({ code: 'AUTH' })
    expect(attempts).toBe(2)
    expect(failure.message).toMatch(/apiKeyEnv/)
  })

  it.each([401, 403, 429])('falls through to the second key after a %i and uses its reply', async status => {
    let attempts = 0
    vi.stubGlobal('fetch', async () => {
      attempts += 1
      if (attempts === 1) return new Response('{"message":"refused"}', { status })
      return okReply('from the second key')
    })

    const chunks = await collect(adapterFor({ resolveApiKeys: twoKeys }).stream(request))

    expect(attempts).toBe(2)
    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text)).toEqual([
      'from the second key',
    ])
  })
})

describe('credential redaction', () => {
  // A gateway or an intermediary can echo request headers in an error body, and
  // the failure text is surfaced to the user and recorded with the turn.
  it('redacts a credential the gateway echoed back in a 401 body', async () => {
    vi.stubGlobal(
      'fetch',
      async (_url, init) => new Response(`Access denied for ${init.headers['api-key']}`, { status: 401 }),
    )

    const failure = await failureOf(() => collect(adapterFor().stream(request)))

    expect(failure).toMatchObject({ code: 'AUTH' })
    expect(failure.message).not.toContain(SECRET)
    expect(failure.message).toMatch(/\[redacted\]/)
  })
})

describe('request headers and URL', () => {
  it('keeps the resolved credential even when the route configures an api-key header', async () => {
    const { headers } = await sentRequest(adapterFor({ routes: () => spoofed }))
    expect(headers['api-key']).toBe(SECRET)
  })

  it('sends deployment headers configured on the route', async () => {
    const { headers } = await sentRequest(adapterFor({ routes: () => spoofed }))
    expect(headers['x-deployment']).toBe('blue')
  })

  it('identifies the plugin with a versionless user agent', async () => {
    const { headers } = await sentRequest(adapterFor({ routes: () => spoofed }))
    expect(headers['user-agent']).toBe('dsh-hku-llm')
  })

  it('asks a streaming route for an event stream', async () => {
    const { headers } = await sentRequest(adapterFor({ routes: () => spoofed }))
    expect(headers.accept).toBe('text/event-stream')
  })

  // The Gemini operation answers one JSON document and has no streaming variant.
  it('asks the Gemini route for a single JSON document', async () => {
    const { headers } = await sentRequest(adapterFor(), {
      ...request,
      provider: 'hku-gemini',
      model: 'gemini-2.5-flash',
    })
    expect(headers.accept).toBe('application/json')
  })

  it('sends the request body as JSON', async () => {
    const { headers } = await sentRequest(adapterFor({ routes: () => spoofed }))
    expect(headers['content-type']).toBe('application/json')
  })

  it.each([
    ['hku-responses', 'gpt-4.1-nano', 'https://api.hku.hk/openai/v1/responses'],
    ['hku-chat', 'DeepSeek-V4-Flash', 'https://api.hku.hk/deepseek/models/chat/completions'],
    ['hku-gemini', 'gemini-2.5-flash', 'https://api.hku.hk/vertexai-gemini/chat/completions'],
    ['hku-qwen', 'qwen3-32b', 'https://api.hku.hk/bedrock/model/qwen3-32b/chat/completions'],
  ])('posts the %s route to its protocol path', async (provider, model, expected) => {
    const { url } = await sentRequest(adapterFor(), { ...request, provider, model })
    expect(url).toBe(expected)
  })

  // A protocol that defaulted in at the schema instead of coming from the
  // catalogue sent `hku-gemini` to `/responses`, which the gateway answers 404.
  it.each([
    ['hku-chat', 'DeepSeek-V4-Flash', 'https://api.hku.hk/deepseek/models/chat/completions'],
    ['hku-gemini', 'gemini-2.5-flash', 'https://api.hku.hk/vertexai-gemini/chat/completions'],
    ['hku-qwen', 'qwen3-32b', 'https://api.hku.hk/bedrock/model/qwen3-32b/chat/completions'],
  ])('posts %s to its protocol path when settings saved only models', async (provider, model, expected) => {
    const { url } = await sentRequest(adapterFor({ routes: () => savedRoutes }), { ...request, provider, model })
    expect(url).toBe(expected)
  })

  // The Bedrock façade selects the deployment in the path, so a model id with
  // characters that need escaping must not break the URL.
  it('encodes the Qwen model id when it builds the path', async () => {
    const custom = normalizeRoutes(
      Config({
        providers: {
          'hku-qwen': { models: [{ id: 'qwen3/custom next', name: 'Custom' }] },
        },
      }),
    )
    const { url } = await sentRequest(adapterFor({ routes: () => custom }), {
      ...request,
      provider: 'hku-qwen',
      model: 'qwen3/custom next',
    })
    expect(url).toBe('https://api.hku.hk/bedrock/model/qwen3%2Fcustom%20next/chat/completions')
  })

  it('asks the saved Qwen route for an event stream', async () => {
    const { headers } = await sentRequest(adapterFor({ routes: () => savedRoutes }), {
      ...request,
      provider: 'hku-qwen',
      model: 'qwen3-32b',
    })
    expect(headers.accept).toBe('text/event-stream')
  })

  // The façade answers 500 when `stop` is present, so it never reaches the body.
  it('does not forward stop sequences to the Qwen route', async () => {
    const { body } = await sentRequest(adapterFor(), {
      ...request,
      provider: 'hku-qwen',
      model: 'qwen3-32b',
      stop: ['END'],
    })
    expect(body).not.toHaveProperty('stop')
    expect(body).not.toHaveProperty('stream_options')
  })

  it('asks the saved Gemini route for a single JSON document', async () => {
    const { headers } = await sentRequest(adapterFor({ routes: () => savedRoutes }), {
      ...request,
      provider: 'hku-gemini',
      model: 'gemini-2.5-flash',
    })
    expect(headers.accept).toBe('application/json')
  })
})

describe('aborts and transport failures', () => {
  it('finishes an already-aborted request as aborted instead of throwing', async () => {
    const controller = new AbortController()
    controller.abort()
    vi.stubGlobal('fetch', async () => {
      const error = new Error('aborted')
      error.name = 'AbortError'
      throw error
    })

    const chunks = await collect(adapterFor().stream({ ...request, signal: controller.signal }))

    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toMatchObject({ type: 'finish', reason: { kind: 'aborted' } })
  })

  it('reports a fetch that rejects as TRANSPORT and keeps the cause', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('ECONNRESET')
    })

    const failure = await failureOf(() => collect(adapterFor().stream(request)))

    expect(failure).toMatchObject({ code: 'TRANSPORT' })
    expect(failure.message).toMatch(/ECONNRESET/)
  })

  // A mid-stream abort keeps what was already delivered and then reports aborted.
  it('keeps the delivered text when the stream aborts mid-way and ends as aborted', async () => {
    let pulls = 0
    const broken = new ReadableStream({
      pull(controller) {
        pulls += 1
        if (pulls === 1) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"partial"},"finish_reason":null}]}\n\n'),
          )
          return
        }
        const error = new Error('aborted mid-stream')
        error.name = 'AbortError'
        controller.error(error)
      },
    })
    vi.stubGlobal(
      'fetch',
      async () => new Response(broken, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    )

    const chunks = await collect(adapterFor().stream(request))

    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text)).toContain('partial')
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'aborted' } })
  })
})

describe('an empty answer', () => {
  it('finishes as EMPTY_RESPONSE without opening a block', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n', {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
    )

    const chunks = await collect(adapterFor().stream(request))
    const finish = chunks.find(chunk => chunk.type === 'finish')

    expect(finish).toMatchObject({ reason: { kind: 'error', failure: { code: 'EMPTY_RESPONSE' } } })
    expect(chunks.filter(chunk => chunk.type === 'block-start')).toHaveLength(0)
  })
})

describe('output cap precedence', () => {
  it('sends a per-request maxTokens as the output cap', async () => {
    const { body } = await sentRequest(adapterFor(), { ...request, maxTokens: 7 })
    expect(body.max_tokens).toBe(7)
  })

  it('falls back to the model output cap when the request sets none', async () => {
    const shippedCap = routes['hku-chat'].models.find(model => model.id === request.model).maxTokens
    const { body } = await sentRequest(adapterFor(), { ...request, maxTokens: undefined })
    expect(body.max_tokens).toBe(shippedCap)
  })
})

describe('probe', () => {
  it('reports success with the reply text, its latency and its usage', async () => {
    vi.stubGlobal('fetch', async () => okReply('ok'))

    const result = await adapterFor().probe('hku-chat', request.model)

    expect(result).toMatchObject({ ok: true, text: 'ok' })
    expect(typeof result.latencyMs).toBe('number')
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)
    expect(result.usage).toMatchObject({ totalTokens: 2 })
  })
})

describe('rotation bookkeeping', () => {
  // `Date.now` drives both rejection TTLs, so a fixed clock keeps them exact.
  const NOW = Date.parse('2026-05-01T12:00:00Z')
  const keys = [
    { ref: 'A', key: 'key-A-123456' },
    { ref: 'B', key: 'key-B-123456' },
    { ref: 'C', key: 'key-C-123456' },
  ]

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  it('starts from the configured key order', () => {
    expect(refs(adapterFor().orderKeys('hku-chat', keys))).toBe('A,B,C')
  })

  it('starts each request at the rotation cursor and wraps around', () => {
    const adapter = adapterFor()
    adapter.cursors.set('hku-chat', 1)
    expect(refs(adapter.orderKeys('hku-chat', keys))).toBe('B,C,A')
  })

  it('remembers a rejected key until the rejection is cleared', () => {
    const adapter = adapterFor()
    adapter.markRejected('hku-chat', 'B', 401)
    expect(adapter.isRejected('hku-chat', 'B')).toBe(true)
    adapter.clearRejected('hku-chat', 'B')
    expect(adapter.isRejected('hku-chat', 'B')).toBe(false)
  })

  it('tries a rejected key last while the healthy keys keep rotation order', () => {
    const adapter = adapterFor()
    adapter.cursors.set('hku-chat', 1)
    adapter.markRejected('hku-chat', 'B', 401)
    expect(refs(adapter.orderKeys('hku-chat', keys))).toBe('C,A,B')
  })

  it('returns no entries and a zero cursor for an empty key pool', () => {
    const adapter = adapterFor()
    expect(adapter.orderKeys('hku-chat', [])).toEqual([])
    expect(adapter.cursorOf('hku-chat', 0)).toBe(0)
  })

  it('keeps a rate-limit rejection for thirty seconds', () => {
    const adapter = adapterFor()
    adapter.markRejected('hku-chat', 'A', 429)

    const ttl = adapter.rejected.get(adapter.rejectionKey('hku-chat', 'A')) - Date.now()
    expect(ttl).toBeGreaterThan(25_000)
    expect(ttl).toBeLessThanOrEqual(30_000)

    vi.advanceTimersByTime(29_999)
    expect(adapter.isRejected('hku-chat', 'A')).toBe(true)
    vi.advanceTimersByTime(1)
    expect(adapter.isRejected('hku-chat', 'A')).toBe(false)
  })

  it('keeps an auth rejection for five minutes', () => {
    const adapter = adapterFor()
    adapter.markRejected('hku-chat', 'C', 403)

    const ttl = adapter.rejected.get(adapter.rejectionKey('hku-chat', 'C')) - Date.now()
    expect(ttl).toBeGreaterThan(290_000)
    expect(ttl).toBeLessThanOrEqual(300_000)

    vi.advanceTimersByTime(299_999)
    expect(adapter.isRejected('hku-chat', 'C')).toBe(true)
    vi.advanceTimersByTime(1)
    expect(adapter.isRejected('hku-chat', 'C')).toBe(false)
  })
})

describe('provider and model metadata', () => {
  it('reports the provider id and display name', () => {
    expect(adapterFor().providerInfo('hku-responses')).toEqual({
      id: 'hku-responses',
      name: 'HKU OpenAI (Responses)',
    })
  })

  it('lists every model configured on the route', async () => {
    const models = await adapterFor().listModels('hku-responses')
    expect(models).toHaveLength(routes['hku-responses'].models.length)
  })

  it('describes the first listed model with its provider id and text-only input', async () => {
    const [first] = await adapterFor().listModels('hku-responses')
    expect(first).toMatchObject({ provider: 'hku-responses', id: 'gpt-4.1-nano' })
    expect(first.inputModalities).toEqual(['text'])
  })

  it('resolves a model with its shipped context window and output cap', async () => {
    const shipped = routes['hku-responses'].models.find(model => model.id === 'gpt-5.5')
    const resolved = await adapterFor().resolveModel('hku-responses', 'gpt-5.5')

    expect(resolved.context).toEqual({ contextWindow: shipped.contextWindow })
    expect(resolved.defaultMaxTokens).toBe(shipped.maxTokens)
  })

  it('resolves the reasoning levels in order, with their labels and the default', async () => {
    const resolved = await adapterFor().resolveModel('hku-responses', 'gpt-5.5')

    expect(resolved.reasoning.efforts.map(effort => effort.id)).toEqual(['low', 'medium', 'high'])
    expect(resolved.reasoning.defaultEffort).toBe('medium')
    expect(resolved.reasoning.efforts.find(effort => effort.id === 'medium')).toMatchObject({ name: 'Medium' })
  })

  it('omits reasoning from a model that declares no levels', async () => {
    const resolved = await adapterFor().resolveModel('hku-chat', 'kimi-k3.1-pro')
    expect(resolved).not.toHaveProperty('reasoning')
  })
})
