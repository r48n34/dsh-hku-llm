/**
 * Server-sent events over a fetch response body.
 *
 * Both HKU protocols frame each event as one or more `data:` lines followed by
 * a blank line, and every payload carries its own `type` discriminator, so the
 * event name itself is not needed.
 */

/**
 * Yield the payload of each event as a string.
 * @param {ReadableStream<Uint8Array>} body response body stream.
 */
export async function* readSse(body) {
  if (!body || typeof body.getReader !== 'function') {
    throw new Error('the gateway response has no readable body')
  }

  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let data = []

  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })

      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        let line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (line.endsWith('\r')) line = line.slice(0, -1)

        if (line === '') {
          if (data.length) {
            const payload = data.join('\n')
            data = []
            yield payload
          }
          continue
        }
        if (line.startsWith(':')) continue

        const colon = line.indexOf(':')
        const field = colon < 0 ? line : line.slice(0, colon)
        if (field !== 'data') continue

        let valueText = colon < 0 ? '' : line.slice(colon + 1)
        if (valueText.startsWith(' ')) valueText = valueText.slice(1)
        data.push(valueText)
      }
    }

    if (data.length) yield data.join('\n')

    const tail = buffer.trim()
    if (tail.startsWith('data:')) yield tail.slice(5).trim()
  } finally {
    try {
      await reader.cancel()
    } catch {
      /* the stream may already be closed */
    }
  }
}
