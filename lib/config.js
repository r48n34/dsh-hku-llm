/**
 * Plugin configuration: the route table the adapter serves.
 *
 * The profile shape deliberately mirrors `@deepseek-ai/dsh-llm-pi-ai` — a
 * `providers` dictionary keyed by route id, each with `displayName`, `api`,
 * `baseURL`, `apiKeyEnv`, `headers`, and a `models` array using
 * `id`/`name`/`contextWindow`/`maxTokens`/`input`. Settings surfaces already
 * know how to edit that shape, so the routes appear in Settings → Models with
 * no client code of our own.
 */

import Schema from '@deepseek-ai/schemastery'
import { DEFAULT_PROVIDERS } from './models.js'

/** Credential reference that already holds a Developer Portal key in this profile. */
export const DEFAULT_API_KEY_ENV = 'HKU_OPENAI_API_KEY'

const modelSchema = Schema.object({
  id: Schema.string().required(),
  name: Schema.string(),
  contextWindow: Schema.natural().default(128000),
  maxTokens: Schema.natural().default(16000),
  input: Schema.array(Schema.union([Schema.const('text'), Schema.const('image')])).default(['text']),
  reasoningEfforts: Schema.dict(Schema.string()).default({}),
  defaultReasoningEffort: Schema.string().default(''),
  enabled: Schema.boolean().description('Offer this model in the picker and accept requests for it.').default(true),
})

const providerSchema = Schema.object({
  displayName: Schema.string(),
  // Deliberately no `.default()`: a default here is applied by the schema before
  // `normalizeRoutes` sees the object, which would overwrite the protocol a
  // shipped route declares in the catalogue and send, say, `hku-gemini` to
  // `/responses`. An absent `api` must stay absent so the catalogue can supply
  // it; `normalizeRoutes` still falls back to Responses for an unknown id.
  api: Schema.union([
    Schema.const('openai-responses'),
    Schema.const('openai-completions'),
    Schema.const('gemini-completions'),
  ]).description('Wire protocol spoken by this route.'),
  baseURL: Schema.string().description('Endpoint prefix; the protocol path is appended by the adapter.'),
  apiKeyEnv: Schema.string()
    .role('credential-ref')
    .description('Primary credential reference resolved for every request.')
    .default(DEFAULT_API_KEY_ENV),
  apiKeyEnvs: Schema.array(Schema.string())
    .role('credential-ref')
    .description('Additional credential references; requests rotate across every configured key.')
    .default([]),
  headers: Schema.dict(Schema.string()).description('Extra deployment headers; the credential header always wins.'),
  urlContext: Schema.boolean()
    .description('Send the Gemini url_context tool, the only tool that gateway offers.')
    .default(false),
  models: Schema.array(modelSchema).default([]),
})

export const Config = Schema.object({
  // Both fields are volatile: the settings page reads the namespace's volatile
  // projection and may only write volatile paths, so a non-volatile `enabled`
  // could neither be shown nor saved, and the running host would never see it.
  enabled: Schema.boolean()
    .description('Withdraw every route while keeping the plugin mounted.')
    .default(true)
    .volatile(),
  providers: Schema.dict(providerSchema).default(DEFAULT_PROVIDERS).volatile(),
})

function positiveInt(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback
}

/** Accept `{ level: wireValue }`, `['level']`, or `false`; normalize to the map form. */
function normalizeEfforts(value) {
  if (!value || value === false) return {}
  if (Array.isArray(value)) {
    const map = {}
    for (const level of value) if (typeof level === 'string' && level) map[level] = level
    return map
  }
  if (typeof value === 'object') {
    const map = {}
    for (const [level, wire] of Object.entries(value)) {
      if (!level) continue
      map[level] = typeof wire === 'string' && wire ? wire : level
    }
    return map
  }
  return {}
}

function plainHeaders(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const headers = {}
  for (const [name, text] of Object.entries(value)) {
    if (typeof name === 'string' && name && typeof text === 'string') headers[name] = text
  }
  return headers
}

/** Every wire protocol a route may speak; anything else falls back to Responses. */
const API_KINDS = new Set(['openai-responses', 'openai-completions', 'gemini-completions'])

/**
 * Unwrap a Cordis `Volatile` field.
 *
 * A `.volatile()` schema field is handed to the plugin as a live accessor
 * (`{ get(), set() }`) rather than a plain value, so every read goes through
 * `get()` and picks up settings writes without a reload. Plain values pass
 * through untouched, and the accessor's value may be a primitive (`enabled`
 * holds a boolean) or an object (`providers` holds the route dict).
 */
export function unwrapVolatile(value) {
  if (value && typeof value === 'object' && typeof value.get === 'function' && !('displayName' in value)) {
    try {
      const inner = value.get()
      if (inner !== value) return inner
    } catch {
      /* not a Volatile after all */
    }
  }
  return value
}

/** Effective `{ enabled, providers }` for a raw plugin config. */
export function readConfig(raw) {
  const config = unwrapVolatile(raw) || {}
  return {
    // `enabled` is volatile, so it arrives as an accessor like `providers` does.
    enabled: unwrapVolatile(config.enabled) !== false,
    providers: unwrapVolatile(config.providers),
  }
}

/**
 * Turn the validated Config into the route table the adapter reads.
 * Routes without a usable `baseURL` are dropped rather than failing activation,
 * so a half-written draft cannot take the plugin down — but a route id this plugin
 * ships carries its own endpoint, protocol and label, so a stored object that lost
 * those fields (a partial settings write) is repaired instead of disappearing.
 */
export function normalizeRoutes(raw) {
  const providers = readConfig(raw).providers
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return {}

  const routes = {}
  for (const [id, value] of Object.entries(providers)) {
    if (!id || !value || typeof value !== 'object') continue

    // The shipped catalogue is the fallback for a shipped id only; an unknown id
    // still needs its own endpoint or it is not a route.
    const declared = Object.prototype.hasOwnProperty.call(DEFAULT_PROVIDERS, id) ? DEFAULT_PROVIDERS[id] : undefined
    const baseURL =
      typeof value.baseURL === 'string' && value.baseURL.trim()
        ? value.baseURL.trim().replace(/\/+$/, '')
        : (declared ? declared.baseURL : '')
    if (!baseURL) continue

    const models = (Array.isArray(value.models) ? value.models : [])
      .filter(model => model && typeof model.id === 'string' && model.id)
      .map(model => ({
        id: model.id,
        name: typeof model.name === 'string' && model.name ? model.name : model.id,
        contextWindow: positiveInt(model.contextWindow, 128000),
        maxTokens: positiveInt(model.maxTokens, 16000),
        input: Array.isArray(model.input) && model.input.length ? model.input : ['text'],
        reasoningEfforts: normalizeEfforts(model.reasoningEfforts),
        defaultReasoningEffort:
          typeof model.defaultReasoningEffort === 'string' ? model.defaultReasoningEffort : '',
        enabled: model.enabled !== false,
      }))

    const apiKeyEnv =
      typeof value.apiKeyEnv === 'string' && value.apiKeyEnv.trim() ? value.apiKeyEnv.trim() : DEFAULT_API_KEY_ENV
    const apiKeyEnvs = [...new Set(
      (Array.isArray(value.apiKeyEnvs) ? value.apiKeyEnvs : [])
        .filter(ref => typeof ref === 'string' && ref.trim())
        .map(ref => ref.trim())
        .filter(ref => ref !== apiKeyEnv),
    )]

    routes[id] = {
      id,
      displayName:
        typeof value.displayName === 'string' && value.displayName
          ? value.displayName
          : (declared ? declared.displayName : id),
      api: API_KINDS.has(value.api) ? value.api : (declared ? declared.api : 'openai-responses'),
      baseURL,
      apiKeyEnv,
      apiKeyEnvs,
      keyRefs: [apiKeyEnv, ...apiKeyEnvs],
      headers: plainHeaders(value.headers),
      urlContext: value.urlContext === true,
      models,
    }
  }
  return routes
}
