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
    Schema.const('bedrock-completions'),
  ]).description('Wire protocol spoken by this route.'),
  baseURL: Schema.string().description('Endpoint prefix; the adapter appends the protocol path and, on Bedrock, the model id.'),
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
  toolCalling: Schema.boolean()
    .description(
      'Opt the Gemini route into what the endpoint now serves: the harness tool set, token streaming, ' +
        'max_tokens and temperature. Tool history is flattened to text because the gateway answers 500 ' +
        'to a structured role:"tool" or assistant tool_calls message.',
    )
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
const API_KINDS = new Set([
  'openai-responses',
  'openai-completions',
  'gemini-completions',
  'bedrock-completions',
])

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
 * Normalize one stored or shipped route object into the runtime table.
 *
 * A shipped id may arrive as `{}` because the profile predates the route. The
 * catalogue then supplies the endpoint, protocol, label and model list, while
 * anything the profile does store still wins. A stored empty `models` array is
 * kept, because removing every model is a real choice; only a missing list is
 * repaired from the catalogue.
 */
function normalizeRoute(id, value, declared) {
  // The shipped catalogue is the fallback for a shipped id only; an unknown id
  // still needs its own endpoint or it is not a route.
  const baseURL =
    typeof value.baseURL === 'string' && value.baseURL.trim()
      ? value.baseURL.trim().replace(/\/+$/, '')
      : (declared ? declared.baseURL : '')
  if (!baseURL) return undefined

  const sourceModels = Array.isArray(value.models)
    ? value.models
    : (declared && Array.isArray(declared.models) ? declared.models : [])
  const models = sourceModels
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

  return {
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
    toolCalling: value.toolCalling === true,
    models,
  }
}

/**
 * Turn the validated Config into the route table the adapter reads.
 *
 * The stored `providers` object is an overlay on the shipped catalogue, not a
 * replacement for it. A profile written before a route shipped therefore gains
 * that route — with its catalogue models — without the user clearing
 * `providers`, and a stored id always overrides the catalogue entry. Custom
 * routes append after the shipped ones.
 */
export function normalizeRoutes(raw) {
  const providers = readConfig(raw).providers
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return {}

  const shipped = Object.keys(DEFAULT_PROVIDERS)
  const custom = Object.keys(providers).filter(
    id => !Object.prototype.hasOwnProperty.call(DEFAULT_PROVIDERS, id),
  )

  const routes = {}
  for (const id of [...shipped, ...custom]) {
    const stored = Object.prototype.hasOwnProperty.call(providers, id) ? providers[id] : {}
    if (!id || !stored || typeof stored !== 'object') continue
    const declared = Object.prototype.hasOwnProperty.call(DEFAULT_PROVIDERS, id)
      ? DEFAULT_PROVIDERS[id]
      : undefined
    const route = normalizeRoute(id, stored, declared)
    if (route) routes[id] = route
  }
  return routes
}
