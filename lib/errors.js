/**
 * HTTP and transport failures translated into `LlmError` with stable codes.
 *
 * The HKU gateway answers unknown paths with a plain 404 and reports backend
 * faults as a 500 carrying an `activityId`; that id is the only handle HKU IT
 * can use, so every 5xx message keeps it.
 */

import { LlmError } from '@deepseek-ai/dsh-llm'

const CODE_BY_STATUS = {
  400: 'BAD_REQUEST',
  401: 'AUTH',
  403: 'AUTH',
  404: 'NOT_FOUND',
  408: 'TIMEOUT',
  409: 'CONFLICT',
  413: 'CONTEXT_WINDOW_EXCEEDED',
  422: 'BAD_REQUEST',
  429: 'RATE_LIMIT',
}

/**
 * The HKU edge rejects request bodies above roughly 2 MiB, and it reports that
 * as a plain-text 400 from its balance step rather than a JSON error.
 */
const OVERSIZE_BODY_BYTES = 1_500_000
const OVERSIZE_PATTERN = /token balance/i
/** Both balance messages the edge uses when the account cannot pay for a request. */
const BALANCE_PATTERN = /insufficient token|token balance/i

function readBody(text) {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  if (!trimmed) return {}
  try {
    const parsed = JSON.parse(trimmed)
    if (parsed && typeof parsed === 'object') return parsed
    return { message: String(parsed) }
  } catch {
    // The edge answers some failures with plain text, so keep it as the detail.
    return { plainText: trimmed }
  }
}

/** Pull a human-readable reason out of either body shape. */
function detailOf(body) {
  if (typeof body.message === 'string' && body.message) return body.message
  if (typeof body.error === 'string' && body.error) return body.error
  if (body.error && typeof body.error === 'object') {
    const parts = [body.error.message, body.error.code].filter(value => typeof value === 'string' && value)
    if (parts.length) return parts.join(' ')
  }
  if (typeof body.detail === 'string' && body.detail) return body.detail
  if (typeof body.plainText === 'string' && body.plainText) return body.plainText.slice(0, 300)
  return ''
}

function describeStatus(status) {
  return `HTTP ${status}`
}

/** Attach optional failure metadata without assuming the error object is mutable. */
function decorate(error, status, retryAfterMs) {
  try {
    error.status = status
  } catch {
    /* frozen error: the message still carries the status */
  }
  if (retryAfterMs !== undefined) {
    try {
      error.providerRetryAfterMs = retryAfterMs
    } catch {
      /* frozen error */
    }
  }
  return error
}

/**
 * Build the failure for a non-2xx gateway response.
 * @param {number} status HTTP status.
 * @param {string} text response body.
 * @param {{ route?: string, model?: string, url?: string, retryAfter?: string, sizeBytes?: number }} context
 */
export function httpFailure(status, text, context = {}) {
  const body = readBody(text)
  const detail = detailOf(body)
  const activityId = typeof body.activityId === 'string' ? body.activityId : ''
  const sizeBytes = Number(context.sizeBytes) || 0

  // A 400 from the balance step on a multi-megabyte body is the edge refusing
  // the request size, not a bad argument: report it as a context failure so the
  // caller compacts instead of retrying the same payload.
  const oversize = status === 400 && sizeBytes > OVERSIZE_BODY_BYTES && OVERSIZE_PATTERN.test(detail)
  // Every other balance complaint on a normal-sized body is the account running
  // out of AI credits, not a malformed request.
  const exhausted = status === 400 && !oversize && BALANCE_PATTERN.test(detail)

  const code = oversize
    ? 'CONTEXT_WINDOW_EXCEEDED'
    : exhausted
      ? 'QUOTA'
      : CODE_BY_STATUS[status] || (status >= 500 ? 'SERVER' : 'UNKNOWN')
  const where = [context.route, context.model].filter(Boolean).join(' / ')
  const parts = [`HKU${where ? ` ${where}` : ''} request failed: ${describeStatus(status)}`]
  if (detail) parts.push(detail)
  if (activityId) parts.push(`activityId ${activityId}`)
  if (oversize) {
    const mib = (sizeBytes / 1048576).toFixed(1)
    parts.push(
      `the request body was ${mib} MiB and the HKU gateway rejects bodies above roughly 2 MiB; start a new session or compact this one, then retry`,
    )
  } else if (exhausted) {
    parts.push(
      'the HKU account has no AI credits left for this request; check the remaining balance at https://genai.hku.hk (staff credits are replenished monthly)',
    )
  } else if (sizeBytes > 1048576) {
    parts.push(`request body ${(sizeBytes / 1048576).toFixed(1)} MiB`)
  }
  if (code === 'NOT_FOUND') parts.push(`check the route baseURL (${context.url || 'unset'})`)
  if (code === 'AUTH') parts.push('check the apiKeyEnv credential reference in the HKU GenAI settings page')

  let retryAfterMs
  const retryAfter = Number(context.retryAfter)
  if (Number.isFinite(retryAfter) && retryAfter >= 0) retryAfterMs = retryAfter * 1000

  return decorate(new LlmError(parts.join(' — '), code), status, retryAfterMs)
}

/** Build the failure for a request that never produced a usable response. */
export function transportFailure(error, context = {}) {
  const where = [context.route, context.model].filter(Boolean).join(' / ')
  const reason = error && typeof error.message === 'string' ? error.message : String(error)
  const failure = new LlmError(`HKU${where ? ` ${where}` : ''} request could not reach ${context.url || 'the gateway'}: ${reason}`, 'TRANSPORT')
  return decorate(failure, undefined, undefined)
}

/** Build the failure for a stream that ended without content or a tool call. */
export function emptyResponseFailure(context = {}) {
  const where = [context.route, context.model].filter(Boolean).join(' / ')
  return new LlmError(
    `HKU${where ? ` ${where}` : ''} returned no text, reasoning, or tool call`,
    'EMPTY_RESPONSE',
  )
}
