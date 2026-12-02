/**
 * `lib/sse.js` — event framing over a fetch response body.
 *
 * The reader is the only place a frame boundary can be lost, so these fixtures
 * feed the body in pieces and pin the tolerances the gateway actually relies on:
 * CRLF, comments, other fields, and an unterminated last event.
 */

import { describe, expect, it } from 'vitest'

import { readSse } from '../lib/sse.js'
import { bodyOf, collect, endlessBody, failureOf } from './helpers/stream.js'

/** Every payload the reader yields for the given chunks. */
async function payloads(chunks) {
  return collect(readSse(bodyOf(chunks).body))
}

describe('readSse framing', () => {
  it('yields one payload per blank-line-terminated event, without the terminator', async () => {
    await expect(payloads(['data: {"a":1}\n\n', 'data: {"b":2}\n\n'])).resolves.toEqual(['{"a":1}', '{"b":2}'])
  })

  it('joins a multi-line data field with newlines', async () => {
    // How a JSON body that a proxy wrapped would still arrive intact.
    await expect(payloads(['data: first\n', 'data: second\n\n'])).resolves.toEqual(['first\nsecond'])
  })

  it('strips CRLF framing emitted by intermediaries', async () => {
    await expect(payloads(['data: {"a":1}\r\n\r\n'])).resolves.toEqual(['{"a":1}'])
  })

  it('ignores comments and non-data fields', async () => {
    const chunks = [': keep-alive\nevent: message\nid: 7\nretry: 1000\ndata: payload\n\n']
    await expect(payloads(chunks)).resolves.toEqual(['payload'])
  })

  it('treats a lone blank line as a heartbeat, not an empty event', async () => {
    await expect(payloads(['\n', '\n'])).resolves.toEqual([])
  })

  it('accepts `data:` without the optional space', async () => {
    await expect(payloads(['data:{"x":1}\n\n'])).resolves.toEqual(['{"x":1}'])
  })

  it('yields an empty string for an empty data field', async () => {
    await expect(payloads(['data:\n\n'])).resolves.toEqual([''])
  })

  it('keeps a payload whole when its newline arrives in a later read', async () => {
    await expect(payloads(['data: {"hel', 'lo":1}\n', '\n'])).resolves.toEqual(['{"hello":1}'])
  })

  it('decodes a multi-byte character split across reads exactly once', async () => {
    // Streaming decode is the only reason this works: one byte per read forces
    // every character boundary to fall between chunks.
    const text = JSON.stringify({ text: 'héllo — 你好 🌏' })
    const bytes = new TextEncoder().encode(`data: ${text}\n\n`)
    const pieces = Array.from(bytes, byte => new Uint8Array([byte]))
    await expect(payloads(pieces)).resolves.toEqual([text])
  })
})

describe('readSse end of stream', () => {
  it('yields a final event that is only newline-terminated', async () => {
    await expect(payloads(['data: tail\n'])).resolves.toEqual(['tail'])
  })

  it('yields a final event that has no terminator at all', async () => {
    await expect(payloads(['data: raw'])).resolves.toEqual(['raw'])
  })

  it('passes the `[DONE]` sentinel through as payload', async () => {
    // Interpreting the sentinel belongs to the wire module, not the framer.
    await expect(payloads(['data: [DONE]\n\n'])).resolves.toEqual(['[DONE]'])
  })
})

describe('readSse failures and cancellation', () => {
  it('fails loudly when the response has no readable body', async () => {
    const error = await failureOf(() => collect(readSse(undefined)))
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toMatch(/no readable body/)
  })

  it('cancels the reader when a consumer stops early', async () => {
    // Without this, a long answer keeps the socket alive after the turn ends.
    const endless = endlessBody()
    const seen = []
    for await (const payload of readSse(endless.body)) {
      seen.push(payload)
      break
    }
    expect(seen).toEqual(['tick'])
    expect(endless.cancelled()).toBe(true)
  })
})
