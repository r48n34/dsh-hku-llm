/**
 * The HKU adapter: one class serving every configured route.
 *
 * HKU gateways authenticate with an `api-key` header instead of a bearer token,
 * which is the whole reason this adapter exists — the generic pi-ai routes in
 * this profile cannot express that header, so they answer 401. Everything else
 * is ordinary wire work: four endpoint shapes, one streaming loop, one chunk
 * assembler.
 */

import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import { ChunkAssembler } from './chunks.js'
import { emptyResponseFailure, httpFailure, transportFailure } from './errors.js'
import { toModelInfo, toResolvedModelInfo } from './metadata.js'
import { buildBedrockBody, parseBedrockStream } from './wire/bedrock.js'
import { buildChatBody, parseChatStream } from './wire/chat.js'
import { buildGeminiBody, parseGeminiStream } from './wire/gemini.js'
import { buildResponsesBody, parseResponsesStream } from './wire/responses.js'

/** Protocol path appended to a route's `baseURL`; Bedrock adds the model separately. */
const PATH_BY_API = {
  'openai-responses': '/responses',
  'openai-completions': '/chat/completions',
  'gemini-completions': '/chat/completions',
}

/**
 * Endpoint for one request.
 *
 * Bedrock selects the deployment in the path rather than in the body, so its
 * route needs the model id between the base URL and the operation, and the id
 * is encoded because it is user-editable on the settings page.
 */
function endpointFor(route, model) {
  if (route.api === 'bedrock-completions') {
    return `${route.baseURL}/model/${encodeURIComponent(model.id)}/chat/completions`
  }
  return route.baseURL + PATH_BY_API[route.api]
}

/** Request body per protocol; every builder ignores the fields it cannot express. */
const BODY_BY_API = {
  'openai-responses': buildResponsesBody,
  'openai-completions': buildChatBody,
  'gemini-completions': buildGeminiBody,
  'bedrock-completions': buildBedrockBody,
}

/** Reply parser per protocol; each one yields the same event vocabulary. */
const STREAM_BY_API = {
  'openai-responses': parseResponsesStream,
  'openai-completions': parseChatStream,
  'gemini-completions': parseGeminiStream,
  'bedrock-completions': parseBedrockStream,
}

/** Attribution header: no version, so it cannot drift from the manifest. */
const USER_AGENT = 'dsh-hku-llm'

function isAbort(error, signal) {
  if (signal && signal.aborted) return true
  return Boolean(error) && (error.name === 'AbortError' || error.code === 'ABORT_ERR')
}

function abortedFinish() {
  return {
    type: 'finish',
    reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'the HKU request was cancelled' } },
  }
}

async function safeText(response) {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

/**
 * Keep a resolved credential out of any text that can reach a session log.
 *
 * A gateway or an intermediary may echo request headers in an error body, and
 * this failure text is surfaced to the user and recorded with the turn.
 */
function redactSecrets(text, keys) {
  let out = text
  for (const entry of keys) {
    const secret = entry && entry.key
    if (typeof secret === 'string' && secret.length >= 8) out = out.split(secret).join('[redacted]')
  }
  return out
}

export class HkuAdapter extends LlmAdapter {
  /**
   * @param {{
   *   routes: () => Record<string, any>,
   *   resolveApiKeys: (route: any, signal?: AbortSignal) => Promise<Array<{ ref: string, key: string }>>,
   *   enabled?: () => boolean,
   *   logger?: { info: Function, warn: Function, error: Function },
   * }} options
   */
  constructor(options) {
    super()
    this.options = options
    /** Per-route rotation cursor, so consecutive requests spread across keys. */
    this.cursors = new Map()
    /** Per-key rejection deadline: a key the gateway refused is tried last. */
    this.rejected = new Map()
  }

  /** First key index for this route, wrapped to the current key count. */
  cursorOf(routeId, count) {
    if (count <= 0) return 0
    return (this.cursors.get(routeId) || 0) % count
  }

  rejectionKey(routeId, ref) {
    return `${routeId}\u0000${ref}`
  }

  isRejected(routeId, ref) {
    const until = this.rejected.get(this.rejectionKey(routeId, ref))
    return typeof until === 'number' && until > Date.now()
  }

  markRejected(routeId, ref, status) {
    const ttl = status === 429 ? 30_000 : 300_000
    this.rejected.set(this.rejectionKey(routeId, ref), Date.now() + ttl)
  }

  clearRejected(routeId, ref) {
    this.rejected.delete(this.rejectionKey(routeId, ref))
  }

  /**
   * Order the pool for one attempt: rotation order, then keys the gateway
   * recently refused last, so a dead key costs one failed attempt rather than
   * one per request.
   */
  orderKeys(routeId, keys) {
    const start = this.cursorOf(routeId, keys.length)
    const rotated = [...keys.slice(start), ...keys.slice(0, start)]
    const healthy = rotated.filter(entry => !this.isRejected(routeId, entry.ref))
    const rejected = rotated.filter(entry => this.isRejected(routeId, entry.ref))
    return [...healthy, ...rejected]
  }

  routeOf(provider) {
    const route = this.options.routes()[provider]
    if (!route) {
      throw new LlmError(`no HKU route is configured for provider "${provider}"`, 'NO_ADAPTER')
    }
    return route
  }

  /** Routes can be switched off from the settings page without a remount. */
  isEnabled() {
    return this.options.enabled ? Boolean(this.options.enabled()) : true
  }

  modelOf(route, modelId) {
    const model = route.models.find(candidate => candidate.id === modelId)
    if (!model) {
      const available = route.models.filter(candidate => candidate.enabled !== false).map(candidate => candidate.id)
      throw new LlmError(
        `model "${modelId}" is not in the HKU route "${route.id}" catalogue (available: ${available.join(', ') || 'none enabled'})`,
        'UNKNOWN_MODEL',
      )
    }
    if (model.enabled === false) {
      throw new LlmError(
        `model "${modelId}" is disabled in the HKU route "${route.id}"; enable it on the HKU GenAI settings page`,
        'UNKNOWN_MODEL',
      )
    }
    return model
  }

  providerInfo(provider) {
    const route = this.routeOf(provider)
    return { id: route.id, name: route.displayName }
  }

  async listModels(provider) {
    const route = this.routeOf(provider)
    if (!this.isEnabled()) return []
    return route.models
      .filter(model => model.enabled !== false)
      .map(model => toModelInfo(route.id, model))
  }

  async resolveModel(provider, model, _signal) {
    const route = this.routeOf(provider)
    if (!this.isEnabled()) {
      throw new LlmError('the HKU routes are disabled on the HKU GenAI settings page', 'NO_ADAPTER')
    }
    return toResolvedModelInfo(route.id, this.modelOf(route, model))
  }

  /** One small live call, used by the diagnostic tool. */
  async probe(provider, model, signal) {
    const started = Date.now()
    let text = ''
    let usage
    for await (const chunk of this.stream({
      provider,
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with the single word: ok' }] }],
      maxTokens: 32,
      signal,
    })) {
      if (chunk.type === 'text-delta') text += chunk.text
      else if (chunk.type === 'usage') usage = chunk.usage
    }
    return { ok: true, latencyMs: Date.now() - started, text: text.trim().slice(0, 200), usage }
  }

  async *stream(options) {
    const route = this.routeOf(options.provider)
    if (!this.isEnabled()) {
      throw new LlmError('the HKU routes are disabled on the HKU GenAI settings page', 'NO_ADAPTER')
    }
    const model = this.modelOf(route, options.model)
    const url = endpointFor(route, model)

    const keys = await this.options.resolveApiKeys(route, options.signal)
    if (!keys.length) {
      const refs = (route.keyRefs || [route.apiKeyEnv]).map(ref => `"${ref}"`).join(' or ')
      throw new LlmError(
        `no credential resolved for HKU route "${route.id}": set ${refs} on the HKU GenAI settings page, or export one before launching DSH`,
        'MISSING_CREDENTIAL',
      )
    }

    const maxTokens = Number.isFinite(options.maxTokens) ? options.maxTokens : model.maxTokens
    const buildBody = BODY_BY_API[route.api] || buildResponsesBody
    const body = buildBody({ model, options, maxTokens, route })

    const baseHeaders = {
      'content-type': 'application/json',
      // The Gemini operation answers one JSON document unless the route opted into
      // tool calling, which streams; the other two always stream. The reply parser
      // reads the content type it actually got, so a mislabelled body still parses.
      accept:
        route.api === 'gemini-completions' && route.toolCalling !== true
          ? 'application/json'
          : 'text/event-stream',
      'user-agent': USER_AGENT,
      ...route.headers,
    }
    const payload = JSON.stringify(body)
    const payloadBytes = new TextEncoder().encode(payload).length

    // Rotate the starting key across requests, and fall through to the next
    // configured key when the gateway rejects one before any output exists.
    const pool = this.orderKeys(route.id, keys)
    let response
    for (let attempt = 0; attempt < pool.length; attempt += 1) {
      const { ref, key } = pool[attempt]
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { ...baseHeaders, 'api-key': key },
          body: payload,
          signal: options.signal,
        })
      } catch (error) {
        if (isAbort(error, options.signal)) {
          yield abortedFinish()
          return
        }
        throw transportFailure(error, { route: route.id, model: model.id, url })
      }

      if (response.ok) {
        this.clearRejected(route.id, ref)
        this.cursors.set(route.id, (attempt + 1) % pool.length)
        break
      }

      const text = redactSecrets(await safeText(response), pool)
      const failure = httpFailure(response.status, text, {
        route: route.id,
        model: model.id,
        url,
        sizeBytes: payloadBytes,
        retryAfter: response.headers.get('retry-after') ?? undefined,
      })
      const rejectedKey = response.status === 401 || response.status === 403 || response.status === 429
      if (rejectedKey) this.markRejected(route.id, ref, response.status)
      if (rejectedKey && attempt < pool.length - 1) {
        this.options.logger?.warn?.(
          `hku-llm: credential ${ref} was rejected with ${response.status}; trying the next configured key`,
        )
        response = undefined
        continue
      }
      throw failure
    }

    if (!response || !response.ok) {
      throw new LlmError(`HKU ${route.id} / ${model.id} could not be reached with any configured key`, 'AUTH')
    }

    const parseStream = STREAM_BY_API[route.api] || parseResponsesStream
    // Only the Gemini parser reads the second argument; the other two ignore it,
    // so every protocol is called through the same shape.
    const events = parseStream(response.body, {
      contentType: response.headers.get('content-type') || '',
    })
    const assembler = new ChunkAssembler()

    try {
      for await (const event of events) {
        if (event.kind === 'finish' && !assembler.sawContent) {
          const failure = emptyResponseFailure({ route: route.id, model: model.id })
          assembler.handle({ kind: 'finish', reason: { kind: 'error', failure: { code: failure.code, message: failure.message } } })
        } else {
          assembler.handle(event)
        }
        for (const chunk of assembler.drain()) yield chunk
      }
    } catch (error) {
      if (isAbort(error, options.signal)) {
        yield abortedFinish()
        return
      }
      if (error instanceof LlmError) throw error
      throw new LlmError(
        `HKU ${route.id} / ${model.id} stream failed: ${error && error.message ? error.message : String(error)}`,
        'SERVER',
      )
    }

    if (!assembler.finished) {
      assembler.handle({ kind: 'finish', reason: { kind: 'stop' } })
      for (const chunk of assembler.drain()) yield chunk
    }
  }
}
