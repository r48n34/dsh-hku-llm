/**
 * Response-body fixtures shared by the protocol suites.
 *
 * Both streaming protocols deliver one `data:` payload per blank-line-terminated
 * event, and `lib/sse.js` is the only place a frame boundary can be lost: a body
 * chunk may end mid-line, mid-token, or inside a multi-byte character. Feeding a
 * reader one chunk at a time is what makes those boundaries real in a test
 * rather than assumed.
 */

export const encoder = new TextEncoder()

/**
 * A body that hands out one chunk per read, so an event can span reads.
 *
 * @param {Array<string | Uint8Array>} chunks
 * @returns {{ body: ReadableStream<Uint8Array>, cancelled: () => boolean }}
 */
export function bodyOf(chunks) {
  const queue = chunks.map(chunk => (typeof chunk === 'string' ? encoder.encode(chunk) : chunk))
  let index = 0
  let cancelled = false
  const body = new ReadableStream({
    pull(controller) {
      if (index < queue.length) controller.enqueue(queue[index++])
      else controller.close()
    },
    cancel() {
      cancelled = true
    },
  })
  return { body, cancelled: () => cancelled }
}

/** A body that never ends, for the reader-cancellation case. */
export function endlessBody(payload = 'data: tick\n\n') {
  let cancelled = false
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(encoder.encode(payload))
    },
    cancel() {
      cancelled = true
    },
  })
  return { body, cancelled: () => cancelled }
}

/** A body that is already closed and carries nothing. */
export function emptyBody() {
  return new Response('').body
}

/** Drain any async iterable into an array. */
export async function collect(iterable) {
  const out = []
  for await (const value of iterable) out.push(value)
  return out
}

/** Run a reader over a value that is not a body, and return what it threw. */
export async function failureOf(fn) {
  try {
    await fn()
    return undefined
  } catch (error) {
    return error
  }
}
