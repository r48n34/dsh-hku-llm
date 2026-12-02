/**
 * Offline checks for failure mapping and config normalization.
 *
 * These are the paths a live smoke test cannot reach on demand (401, 404, 429,
 * 5xx, malformed config), so they are asserted directly.
 */

import { httpFailure, transportFailure, emptyResponseFailure } from '../lib/errors.js'
import { normalizeRoutes } from '../lib/config.js'

const checks = []
const check = (label, condition, detail) => checks.push([label, condition, detail])

const auth = httpFailure(
  401,
  '{"statusCode":401,"message":"Access denied due to missing subscription key."}',
  { route: 'hku-chat', model: 'DeepSeek-V4-Flash', url: 'https://api.hku.hk/x' },
)
check('401 maps to AUTH', auth.code === 'AUTH', auth.code)
check('401 keeps the gateway detail', /Access denied/.test(auth.message), auth.message)
check('401 points at the credential', /apiKeyEnv/.test(auth.message), auth.message)
check('401 attaches the status', auth.status === 401, String(auth.status))

const notFound = httpFailure(404, '{"statusCode":404,"message":"Resource not found"}', {
  route: 'hku-responses',
  model: 'gpt-4.1-mini',
  url: 'https://api.hku.hk/openai/v1',
})
check('404 maps to NOT_FOUND', notFound.code === 'NOT_FOUND', notFound.code)
check('404 names the URL', /openai\/v1/.test(notFound.message), notFound.message)

const server = httpFailure(
  500,
  '{"statusCode":500,"message":"Internal server error","activityId":"abc-123"}',
  { route: 'hku-responses', model: 'gpt-4.1-mini', url: 'https://api.hku.hk/openai/v1' },
)
check('500 maps to SERVER', server.code === 'SERVER', server.code)
check('500 keeps the activityId', /abc-123/.test(server.message), server.message)

// The edge answers some refusals with plain text, and nested OpenAI error bodies.
const plain = httpFailure(400, 'Error in update token balance api.', { sizeBytes: 1000 })
check('plain-text body becomes the detail', /token balance/.test(plain.message), plain.message)
check('a balance 400 on a normal body maps to QUOTA', plain.code === 'QUOTA', plain.code)
check('QUOTA points at the balance page', /genai\.hku\.hk/.test(plain.message), plain.message)

const insufficient = httpFailure(400, 'Insufficient token.', { sizeBytes: 66_000 })
check('the other balance message also maps to QUOTA', insufficient.code === 'QUOTA', insufficient.code)

const malformed = httpFailure(400, '{"error":{"message":"Unsupported parameter: temperature"}}', { sizeBytes: 1000 })
check('a genuine bad request stays BAD_REQUEST', malformed.code === 'BAD_REQUEST', malformed.code)

const nested = httpFailure(400, '{"error":{"message":"Unsupported parameter: temperature","code":"invalid_request"}}', {})
check('nested error message is surfaced', /Unsupported parameter/.test(nested.message), nested.message)

const oversize = httpFailure(400, 'Error in update token balance api.', { sizeBytes: 2_600_000 })
check('oversized 400 maps to CONTEXT_WINDOW_EXCEEDED', oversize.code === 'CONTEXT_WINDOW_EXCEEDED', oversize.code)
check('oversized message names the size', /2\.5 MiB/.test(oversize.message), oversize.message)
check('oversized message suggests compacting', /compact/.test(oversize.message), oversize.message)

const rate = httpFailure(429, '{}', { retryAfter: '7' })
check('429 maps to RATE_LIMIT', rate.code === 'RATE_LIMIT', rate.code)
check('429 converts retry-after', rate.providerRetryAfterMs === 7000, String(rate.providerRetryAfterMs))

const transport = transportFailure(new Error('ECONNRESET'), {
  route: 'hku-chat',
  model: 'DeepSeek-V4-Flash',
  url: 'https://api.hku.hk/y',
})
check('network failure maps to TRANSPORT', transport.code === 'TRANSPORT', transport.code)

check('empty stream maps to EMPTY_RESPONSE', emptyResponseFailure({}).code === 'EMPTY_RESPONSE', '')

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
check('route without baseURL is dropped', Object.keys(routes).join(',') === 'good', Object.keys(routes).join(','))
check('trailing slash trimmed', routes.good.baseURL === 'https://a.example/v1', routes.good.baseURL)
check('unknown api falls back', routes.good.api === 'openai-responses', routes.good.api)
check('model without id dropped', routes.good.models.length === 1, String(routes.good.models.length))
check('bad capacity defaulted', routes.good.models[0].contextWindow === 128000, String(routes.good.models[0].contextWindow))
check('empty input defaulted', routes.good.models[0].input.join(',') === 'text', routes.good.models[0].input.join(','))
check('non-string headers filtered', Object.keys(routes.good.headers).join(',') === 'a', Object.keys(routes.good.headers).join(','))
check('array providers ignored', Object.keys(normalizeRoutes({ providers: [] })).length === 0, 'n/a')
check('models default to enabled', routes.good.models[0].enabled === true, String(routes.good.models[0].enabled))
check('primary key reference is kept', routes.good.keyRefs.join(',') === 'HKU_OPENAI_API_KEY', routes.good.keyRefs.join(','))

// A shipped id whose stored object lost its endpoint, protocol and label — the shape a
// partial settings write leaves behind — is repaired from the catalogue, not dropped.
const partial = normalizeRoutes({
  providers: {
    'hku-gemini': { models: [{ id: 'gemini-4-carbon' }] },
    'hku-typo': { models: [{ id: 'x' }] },
  },
})
check('partial shipped route is repaired', Boolean(partial['hku-gemini']), Object.keys(partial).join(','))
check(
  'repaired endpoint is the shipped one',
  partial['hku-gemini']?.baseURL === 'https://api.hku.hk/vertexai-gemini',
  String(partial['hku-gemini']?.baseURL),
)
check(
  'repaired protocol is the shipped one',
  partial['hku-gemini']?.api === 'gemini-completions',
  String(partial['hku-gemini']?.api),
)
check(
  'repaired label is the shipped one',
  partial['hku-gemini']?.displayName === 'HKU Gemini (Chat Completions)',
  String(partial['hku-gemini']?.displayName),
)
check('an unknown id still needs its endpoint', !partial['hku-typo'], Object.keys(partial).join(','))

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
check('extra key references deduped and trimmed', pooled.p.apiKeyEnvs.join(',') === 'KEY_B,KEY_C', pooled.p.apiKeyEnvs.join(','))
check('key pool starts with the primary', pooled.p.keyRefs.join(',') === 'KEY_A,KEY_B,KEY_C', pooled.p.keyRefs.join(','))
check('disabled model flag survives', pooled.p.models[0].enabled === false, String(pooled.p.models[0].enabled))

let failed = 0
for (const [label, condition, detail] of checks) {
  if (condition) continue
  failed += 1
  console.log(`  FAIL ${label} -> ${detail}`)
}

console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`)
process.exit(failed ? 1 : 0)
