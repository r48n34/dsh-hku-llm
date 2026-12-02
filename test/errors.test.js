/**
 * `lib/errors.js` and `lib/config.js` — failure mapping and config normalization.
 *
 * These are the paths a live smoke test cannot reach on demand (401, 404, 429,
 * 5xx, malformed config), so they are asserted directly.
 */

import { describe, expect, it } from 'vitest'

import { emptyResponseFailure, httpFailure, transportFailure } from '../lib/errors.js'
import { Config, normalizeRoutes } from '../lib/config.js'

describe('failure mapping by status', () => {
  const auth = httpFailure(
    401,
    '{"statusCode":401,"message":"Access denied due to missing subscription key."}',
    { route: 'hku-chat', model: 'DeepSeek-V4-Flash', url: 'https://api.hku.hk/x' },
  )

  it('maps 401 to AUTH', () => {
    expect(auth.code).toBe('AUTH')
  })

  it('keeps the gateway detail on a 401', () => {
    expect(auth.message).toMatch(/Access denied/)
  })

  it('points a 401 at the apiKeyEnv credential', () => {
    expect(auth.message).toMatch(/apiKeyEnv/)
  })

  it('attaches the HTTP status to a 401', () => {
    expect(auth.status).toBe(401)
  })

  const notFound = httpFailure(404, '{"statusCode":404,"message":"Resource not found"}', {
    route: 'hku-responses',
    model: 'gpt-4.1-mini',
    url: 'https://api.hku.hk/openai/v1',
  })

  it('maps 404 to NOT_FOUND', () => {
    expect(notFound.code).toBe('NOT_FOUND')
  })

  it('names the URL to check on a 404', () => {
    expect(notFound.message).toMatch(/openai\/v1/)
  })

  const server = httpFailure(
    500,
    '{"statusCode":500,"message":"Internal server error","activityId":"abc-123"}',
    { route: 'hku-responses', model: 'gpt-4.1-mini', url: 'https://api.hku.hk/openai/v1' },
  )

  it('maps 500 to SERVER', () => {
    expect(server.code).toBe('SERVER')
  })

  it('keeps the activityId on a 500', () => {
    expect(server.message).toMatch(/abc-123/)
  })
})

describe('plain-text and nested error bodies', () => {
  // The edge answers some refusals with plain text, and nested OpenAI error bodies.
  const plain = httpFailure(400, 'Error in update token balance api.', { sizeBytes: 1000 })

  const insufficient = httpFailure(400, 'Insufficient token.', { sizeBytes: 66_000 })

  const malformed = httpFailure(400, '{"error":{"message":"Unsupported parameter: temperature"}}', {
    sizeBytes: 1000,
  })

  const nested = httpFailure(
    400,
    '{"error":{"message":"Unsupported parameter: temperature","code":"invalid_request"}}',
    {},
  )

  const oversize = httpFailure(400, 'Error in update token balance api.', { sizeBytes: 2_600_000 })

  it('uses a plain-text body as the failure detail', () => {
    expect(plain.message).toMatch(/token balance/)
  })

  it('maps a balance 400 on a normal body to QUOTA', () => {
    expect(plain.code).toBe('QUOTA')
  })

  it('points a QUOTA failure at the balance page', () => {
    expect(plain.message).toMatch(/genai\.hku\.hk/)
  })

  it('maps the other balance message to QUOTA', () => {
    expect(insufficient.code).toBe('QUOTA')
  })

  it('keeps a genuine bad request as BAD_REQUEST', () => {
    expect(malformed.code).toBe('BAD_REQUEST')
  })

  it('surfaces a nested OpenAI error message', () => {
    expect(nested.message).toMatch(/Unsupported parameter/)
  })

  it('maps an oversized balance 400 to CONTEXT_WINDOW_EXCEEDED', () => {
    expect(oversize.code).toBe('CONTEXT_WINDOW_EXCEEDED')
  })

  it('names the oversized body size in MiB', () => {
    expect(oversize.message).toMatch(/2\.5 MiB/)
  })

  it('suggests compacting the session on an oversized body', () => {
    expect(oversize.message).toMatch(/compact/)
  })
})

describe('rate limits, transport and empty responses', () => {
  const rate = httpFailure(429, '{}', { retryAfter: '7' })

  it('maps 429 to RATE_LIMIT', () => {
    expect(rate.code).toBe('RATE_LIMIT')
  })

  it('converts retry-after seconds to milliseconds', () => {
    expect(rate.providerRetryAfterMs).toBe(7000)
  })

  it('maps a network failure to TRANSPORT', () => {
    const transport = transportFailure(new Error('ECONNRESET'), {
      route: 'hku-chat',
      model: 'DeepSeek-V4-Flash',
      url: 'https://api.hku.hk/y',
    })

    expect(transport.code).toBe('TRANSPORT')
  })

  it('maps a stream with no content to EMPTY_RESPONSE', () => {
    expect(emptyResponseFailure({}).code).toBe('EMPTY_RESPONSE')
  })
})

describe('route normalization', () => {
  const routes = normalizeRoutes({
    providers: {
      good: {
        baseURL: 'https://a.example/v1/',
        api: 'weird',
        models: [{ id: 'm1', contextWindow: 0, maxTokens: -5, input: [] }, { name: 'no id' }],
        headers: { a: 'b', c: 5 },
      },
      noBase: { displayName: 'x' },
    },
  })

  it('drops a custom route without a baseURL', () => {
    expect(routes.good).toBeDefined()
    expect(routes.noBase).toBeUndefined()
  })

  it('adds every shipped route the stored profile does not mention', () => {
    expect(Object.keys(routes)).toEqual(['hku-responses', 'hku-chat', 'hku-gemini', 'hku-qwen', 'good'])
  })

  it('trims trailing slashes from a baseURL', () => {
    expect(routes.good.baseURL).toBe('https://a.example/v1')
  })

  it('falls back to Responses for an unknown protocol', () => {
    expect(routes.good.api).toBe('openai-responses')
  })

  it('drops a model without an id', () => {
    expect(routes.good.models).toHaveLength(1)
    expect(routes.good.models[0].id).toBe('m1')
  })

  it('defaults an unusable context window to 128k', () => {
    expect(routes.good.models[0].contextWindow).toBe(128000)
  })

  it('defaults empty model input to text', () => {
    expect(routes.good.models[0].input).toEqual(['text'])
  })

  it('filters headers whose value is not a string', () => {
    expect(routes.good.headers).toEqual({ a: 'b' })
  })

  it('ignores an array-shaped providers setting', () => {
    expect(normalizeRoutes({ providers: [] })).toEqual({})
  })

  it('enables models by default', () => {
    expect(routes.good.models[0].enabled).toBe(true)
  })

  it('keeps the primary key reference first', () => {
    expect(routes.good.keyRefs).toEqual(['HKU_OPENAI_API_KEY'])
  })
})

describe('catalogue merge for existing profiles', () => {
  // The shape a profile written by 1.6.x stores: the three routes that shipped
  // then, with their model lists. The plugin update adds hku-qwen to the
  // effective table even though the profile has never heard of it.
  const older = normalizeRoutes({
    providers: {
      'hku-responses': { models: [] },
      'hku-chat': { models: [] },
      'hku-gemini': { models: [] },
    },
  })

  it('adds the route the profile predates', () => {
    expect(older['hku-qwen']).toBeDefined()
    expect(older['hku-qwen']).toMatchObject({
      api: 'bedrock-completions',
      baseURL: 'https://api.hku.hk/bedrock',
      displayName: 'HKU Qwen (Chat Completions)',
    })
  })

  it('gives the added route its complete catalogue', () => {
    expect(older['hku-qwen'].models.map(model => model.id)).toEqual([
      'qwen3-32b',
      'qwen3-235b-a22b-2507',
      'qwen3-next-80b-a3b',
      'qwen3-coder-30b-a3b',
      'qwen3-coder-480b-a35b',
      'qwen3-coder-next',
      'qwen3-vl-235b-a22b',
    ])
  })

  it('keeps a stored empty model list empty', () => {
    expect(older['hku-chat'].models).toEqual([])
  })

  it('appends a custom route after the shipped ones', () => {
    const custom = normalizeRoutes({
      providers: {
        'hku-chat': { models: [] },
        mine: { baseURL: 'https://mine.example/v1', models: [{ id: 'm' }] },
      },
    })
    expect(Object.keys(custom)).toEqual(['hku-responses', 'hku-chat', 'hku-gemini', 'hku-qwen', 'mine'])
  })

  it('repairs a shipped route that lost its models list', () => {
    const partial = normalizeRoutes({ providers: { 'hku-gemini': { displayName: 'Mine' } } })
    expect(partial['hku-gemini'].displayName).toBe('Mine')
    expect(partial['hku-gemini'].models).toHaveLength(6)
  })
})

describe('partial-route repair', () => {
  // A shipped id whose stored object lost its endpoint, protocol and label — the shape a
  // partial settings write leaves behind — is repaired from the catalogue, not dropped.
  const partial = normalizeRoutes({
    providers: {
      'hku-gemini': { models: [{ id: 'gemini-4-carbon' }] },
      'hku-qwen': { models: [{ id: 'qwen3-32b' }] },
      'hku-typo': { models: [{ id: 'x' }] },
    },
  })

  it('repairs a shipped route whose fields were lost', () => {
    expect(partial['hku-gemini']).toBeDefined()
  })

  it('repairs the missing endpoint from the catalogue', () => {
    expect(partial['hku-gemini']).toMatchObject({ baseURL: 'https://api.hku.hk/vertexai-gemini' })
  })

  it('repairs the missing protocol from the catalogue', () => {
    expect(partial['hku-gemini']).toMatchObject({ api: 'gemini-completions' })
  })

  it('repairs the missing label from the catalogue', () => {
    expect(partial['hku-gemini']).toMatchObject({ displayName: 'HKU Gemini (Chat Completions)' })
  })

  it('repairs the Bedrock route from the catalogue too', () => {
    expect(partial['hku-qwen']).toMatchObject({
      baseURL: 'https://api.hku.hk/bedrock',
      api: 'bedrock-completions',
      displayName: 'HKU Qwen (Chat Completions)',
    })
  })

  it('still drops an unknown id without its own endpoint', () => {
    expect(partial['hku-typo']).toBeUndefined()
  })
})

describe('protocol repair through the real config pipeline', () => {
  // The suites above hand `normalizeRoutes` a raw object, but the plugin is
  // given a schema-resolved one. A `.default()` on `api` is applied at that
  // earlier step, so it would overwrite the protocol each shipped route
  // declares and send `hku-gemini` to `/responses` — a 404 on the live gateway.
  // Every case here therefore goes through `Config` first.
  const resolved = raw => normalizeRoutes(Config(raw))

  // The shape the settings page writes: models only, no endpoint, no protocol.
  const savedModelsOnly = {
    providers: {
      'hku-chat': { models: [{ id: 'DeepSeek-V4.1-Flash-1017', name: 'DeepSeek V4.1 Flash (1017)' }] },
      'hku-gemini': { models: [{ id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash' }] },
      'hku-qwen': { models: [{ id: 'qwen3-32b', name: 'Qwen3 32B' }] },
    },
  }

  it.each([
    ['hku-chat', 'openai-completions'],
    ['hku-gemini', 'gemini-completions'],
    ['hku-qwen', 'bedrock-completions'],
  ])('keeps %s on its declared %s protocol when settings omit it', (id, api) => {
    expect(resolved(savedModelsOnly)[id].api).toBe(api)
  })

  it('keeps the declared protocol for every shipped route at once', () => {
    const routes = resolved({
      providers: Object.fromEntries(
        ['hku-responses', 'hku-chat', 'hku-gemini', 'hku-qwen'].map(id => [id, { models: [] }]),
      ),
    })
    expect(routes['hku-responses'].api).toBe('openai-responses')
    expect(routes['hku-chat'].api).toBe('openai-completions')
    expect(routes['hku-gemini'].api).toBe('gemini-completions')
    expect(routes['hku-qwen'].api).toBe('bedrock-completions')
  })

  it('rejects an unknown protocol at normalization and falls back to Responses', () => {
    const routes = normalizeRoutes({
      providers: { custom: { api: 'bedrock-converse', baseURL: 'https://x.example/v1', models: [] } },
    })
    expect(routes.custom.api).toBe('openai-responses')
  })

  it('still honours a protocol the user set explicitly', () => {
    const routes = resolved({
      providers: { 'hku-chat': { api: 'openai-completions', models: [] } },
    })
    expect(routes['hku-chat'].api).toBe('openai-completions')
  })

  it('still falls back to Responses for a custom route that declares no protocol', () => {
    const routes = resolved({
      providers: { custom: { baseURL: 'https://x.example/v1', models: [] } },
    })
    expect(routes.custom.api).toBe('openai-responses')
  })
})

describe('key-pool normalization', () => {
  const pooled = normalizeRoutes({
    providers: {
      p: {
        baseURL: 'https://b.example/v1',
        apiKeyEnv: 'KEY_A',
        apiKeyEnvs: ['KEY_B', ' KEY_A ', '', 'KEY_C'],
        models: [{ id: 'm', enabled: false }],
      },
    },
  })

  it('dedupes and trims extra key references', () => {
    expect(pooled.p.apiKeyEnvs).toEqual(['KEY_B', 'KEY_C'])
  })

  it('starts the key pool with the primary key', () => {
    expect(pooled.p.keyRefs).toEqual(['KEY_A', 'KEY_B', 'KEY_C'])
  })

  it('keeps a disabled model flag', () => {
    expect(pooled.p.models[0].enabled).toBe(false)
  })
})
