/**
 * `lib/chunks.js` — the `StreamChunk` assembler.
 *
 * The assembler owns the invariants the LLM seam depends on — block indices
 * start at zero and never repeat, one text or reasoning block is open at a time,
 * every block-start gets exactly one block-end, and `finish` is last — so a wire
 * module cannot get them wrong by itself. These fixtures drive it directly with
 * the protocol-neutral event vocabulary that every parser produces.
 */

import { describe, expect, it } from 'vitest'

import { ChunkAssembler } from '../lib/chunks.js'

/** Feed a whole event sequence, draining after each event like the adapter does. */
function assemble(events) {
  const assembler = new ChunkAssembler()
  const chunks = []
  for (const event of events) {
    assembler.handle(event)
    for (const chunk of assembler.drain()) chunks.push(chunk)
  }
  return { chunks, assembler }
}

const kinds = chunks => chunks.map(chunk => chunk.type)
const starts = chunks => chunks.filter(chunk => chunk.type === 'block-start')
const ends = chunks => chunks.filter(chunk => chunk.type === 'block-end')

describe('a text-only turn', () => {
  const turn = assemble([
    { kind: 'text-delta', text: 'Hello' },
    { kind: 'text-delta', text: ', world' },
    { kind: 'usage', usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 } },
    { kind: 'finish', reason: { kind: 'stop' } },
  ])

  it('emits start, deltas, usage, end, finish — in that order', () => {
    expect(kinds(turn.chunks)).toEqual(['block-start', 'text-delta', 'text-delta', 'usage', 'block-end', 'finish'])
  })

  it('opens the text block at index 0 and keeps every delta on it', () => {
    expect(turn.chunks[0]).toMatchObject({ type: 'block-start', blockType: 'text', index: 0 })
    for (const delta of turn.chunks.filter(chunk => chunk.type === 'text-delta')) expect(delta.index).toBe(0)
  })

  it('closes the block with the accumulated text', () => {
    expect(ends(turn.chunks)[0].block).toEqual({ type: 'text', text: 'Hello, world' })
  })

  it('passes usage and the finish reason through', () => {
    expect(turn.chunks.find(chunk => chunk.type === 'usage').usage.totalTokens).toBe(16)
    expect(turn.chunks.find(chunk => chunk.type === 'finish').reason).toEqual({ kind: 'stop' })
  })

  it('records content and completion on the assembler', () => {
    expect(turn.assembler.finished).toBe(true)
    expect(turn.assembler.sawContent).toBe(true)
  })
})

describe('reasoning and text are mutually exclusive', () => {
  it('closes a reasoning block before opening the text block', () => {
    const { chunks } = assemble([
      { kind: 'reasoning-delta', text: 'thinking' },
      { kind: 'text-delta', text: 'answer' },
      { kind: 'finish', reason: { kind: 'stop' } },
    ])

    expect(kinds(chunks)).toEqual([
      'block-start',
      'reasoning-delta',
      'block-end',
      'block-start',
      'text-delta',
      'block-end',
      'finish',
    ])
    expect(starts(chunks)[0]).toMatchObject({ index: 0, blockType: 'reasoning' })
    expect(starts(chunks)[1]).toMatchObject({ index: 1, blockType: 'text' })
    expect(ends(chunks)[0].block).toEqual({ type: 'reasoning', text: 'thinking' })
  })

  it('closes a text block before opening a reasoning block', () => {
    const { chunks } = assemble([
      { kind: 'text-delta', text: 'visible' },
      { kind: 'reasoning-delta', text: 'hidden' },
      { kind: 'finish', reason: { kind: 'stop' } },
    ])

    expect(kinds(chunks)).toEqual([
      'block-start',
      'text-delta',
      'block-end',
      'block-start',
      'reasoning-delta',
      'block-end',
      'finish',
    ])
    expect(ends(chunks).map(chunk => chunk.block.text)).toEqual(['visible', 'hidden'])
  })
})

describe('tool calls', () => {
  it('opens a tool block, forwards argument deltas, and closes with the parsed arguments', () => {
    const { chunks } = assemble([
      { kind: 'tool-start', key: '0', id: 'call_1', name: 'get_weather' },
      { kind: 'tool-delta', key: '0', text: '{"city"' },
      { kind: 'tool-delta', key: '0', text: ':"HK"}' },
      { kind: 'tool-end', key: '0' },
      { kind: 'finish', reason: { kind: 'tool-calls' } },
    ])

    expect(chunks[0]).toMatchObject({ type: 'block-start', blockType: 'tool-call', index: 0 })
    expect(
      chunks
        .filter(chunk => chunk.type === 'tool-call-delta')
        .map(chunk => chunk.argumentsDelta)
        .join(''),
    ).toBe('{"city":"HK"}')
    expect(ends(chunks)[0].block).toEqual({
      type: 'tool-call',
      id: 'call_1',
      name: 'get_weather',
      arguments: '{"city":"HK"}',
    })
  })

  it('opens the block from a bare delta, with a generated id', () => {
    // A gateway may start with arguments and never announce the call.
    const { chunks } = assemble([
      { kind: 'tool-delta', key: '9', text: '{}' },
      { kind: 'finish', reason: { kind: 'tool-calls' } },
    ])

    expect(starts(chunks)[0].blockType).toBe('tool-call')
    expect(chunks.find(chunk => chunk.type === 'tool-call-delta').id).toBe('hku-tool-9')
    expect(ends(chunks)[0].block.arguments).toBe('{}')
  })

  it('defaults missing arguments to `{}`', () => {
    const { chunks } = assemble([
      { kind: 'tool-start', key: 'a', id: 'call_2', name: 'noop' },
      { kind: 'tool-end', key: 'a' },
    ])
    expect(ends(chunks)[0].block.arguments).toBe('{}')
  })

  it('lets a repeated start fill in a missing id and name, without opening a second block', () => {
    const { chunks } = assemble([
      { kind: 'tool-start', key: '0' },
      { kind: 'tool-start', key: '0', id: 'call_9', name: 'late' },
      { kind: 'tool-end', key: '0' },
    ])

    expect(starts(chunks)).toHaveLength(1)
    expect(ends(chunks)[0].block.name).toBe('late')
    // The block-start already emitted an id, and it cannot be rewritten.
    expect(ends(chunks)[0].block.id).toBe('hku-tool-0')
  })

  it('ignores an end for a block that never started', () => {
    const { chunks } = assemble([{ kind: 'tool-end', key: 'missing' }])
    expect(chunks).toEqual([])
  })
})

describe('finish closes whatever is open', () => {
  it('closes an open text block before the finish chunk', () => {
    const { chunks } = assemble([{ kind: 'text-delta', text: 'tail' }, { kind: 'finish', reason: { kind: 'stop' } }])
    expect(kinds(chunks)).toEqual(['block-start', 'text-delta', 'block-end', 'finish'])
    expect(chunks.at(-1).type).toBe('finish')
  })

  it('closes every open tool block, in the order they opened', () => {
    const { chunks } = assemble([
      { kind: 'tool-start', key: '0', id: 'a', name: 'one' },
      { kind: 'tool-start', key: '1', id: 'b', name: 'two' },
      { kind: 'finish', reason: { kind: 'tool-calls' } },
    ])

    expect(ends(chunks).map(chunk => chunk.block.id)).toEqual(['a', 'b'])
    expect(chunks.at(-1).type).toBe('finish')
  })

  it('opens sequential indices and closes each block exactly once in a mixed turn', () => {
    const { chunks } = assemble([
      { kind: 'reasoning-delta', text: 'r' },
      { kind: 'tool-start', key: '0', id: 'a', name: 'x' },
      { kind: 'tool-start', key: '1', id: 'b', name: 'y' },
      { kind: 'text-delta', text: 't' },
      { kind: 'finish', reason: { kind: 'stop' } },
    ])

    expect(starts(chunks).map(chunk => chunk.index)).toEqual([0, 1, 2, 3])
    for (const start of starts(chunks)) {
      expect(ends(chunks).filter(chunk => chunk.index === start.index)).toHaveLength(1)
    }
  })
})

describe('empty and unknown events', () => {
  it('emits nothing for empty deltas and does not count them as content', () => {
    const { chunks, assembler } = assemble([
      { kind: 'text-delta', text: '' },
      { kind: 'reasoning-delta', text: '' },
      { kind: 'tool-delta', key: '0', text: '' },
    ])
    expect(chunks).toEqual([])
    expect(assembler.sawContent).toBe(false)
  })

  it('counts a tool start as content but not as completion', () => {
    const { assembler } = assemble([{ kind: 'tool-start', key: '0', id: 'x', name: 'y' }])
    expect(assembler.sawContent).toBe(true)
    expect(assembler.finished).toBe(false)
  })

  it('ignores an unknown event kind', () => {
    const { chunks } = assemble([{ kind: 'not-a-real-event' }, { kind: 'finish', reason: { kind: 'stop' } }])
    expect(kinds(chunks)).toEqual(['finish'])
  })
})

describe('drain and reason identity', () => {
  it('drains the queued chunks exactly once', () => {
    const assembler = new ChunkAssembler()
    assembler.push({ type: 'queued' })
    expect(assembler.drain()).toEqual([{ type: 'queued' }])
    expect(assembler.drain()).toEqual([])
  })

  it('forwards the finish reason by reference instead of copying it', () => {
    const reason = { kind: 'max-tokens' }
    const [finish] = assemble([{ kind: 'finish', reason }]).chunks
    expect(finish.reason).toBe(reason)
  })
})
