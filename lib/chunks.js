/**
 * Protocol-neutral events turned into the seam's `StreamChunk` sequence.
 *
 * Wire modules emit small events; this assembler owns block indices, keeps one
 * text or reasoning block open at a time, and closes every open block before the
 * terminal `finish` chunk.
 */

export class ChunkAssembler {
  constructor() {
    this.nextIndex = 0
    this.text = null
    this.reasoning = null
    this.tools = new Map()
    this.pending = []
    this.sawContent = false
    this.finished = false
  }

  push(chunk) {
    this.pending.push(chunk)
  }

  drain() {
    const out = this.pending
    this.pending = []
    return out
  }

  ensureText() {
    if (this.text) return
    this.closeReasoning()
    this.text = { index: this.nextIndex++, buffer: '' }
    this.push({ type: 'block-start', index: this.text.index, blockType: 'text' })
  }

  closeText() {
    if (!this.text) return
    this.push({ type: 'block-end', index: this.text.index, block: { type: 'text', text: this.text.buffer } })
    this.text = null
  }

  ensureReasoning() {
    if (this.reasoning) return
    this.closeText()
    this.reasoning = { index: this.nextIndex++, buffer: '' }
    this.push({ type: 'block-start', index: this.reasoning.index, blockType: 'reasoning' })
  }

  closeReasoning() {
    if (!this.reasoning) return
    this.push({
      type: 'block-end',
      index: this.reasoning.index,
      block: { type: 'reasoning', text: this.reasoning.buffer },
    })
    this.reasoning = null
  }

  toolStart(key, id, name) {
    const existing = this.tools.get(key)
    if (existing) {
      if (id && !existing.id) existing.id = id
      if (name && !existing.name) existing.name = name
      return
    }
    const tool = { index: this.nextIndex++, id: id || `hku-tool-${key}`, name: name || '', args: '' }
    this.tools.set(key, tool)
    this.push({ type: 'block-start', index: tool.index, blockType: 'tool-call' })
  }

  toolDelta(key, delta) {
    this.toolStart(key, undefined, undefined)
    const tool = this.tools.get(key)
    tool.args += delta
    this.sawContent = true
    this.push({
      type: 'tool-call-delta',
      index: tool.index,
      id: tool.id,
      name: tool.name || undefined,
      argumentsDelta: delta,
    })
  }

  toolEnd(key) {
    const tool = this.tools.get(key)
    if (!tool) return
    this.sawContent = true
    this.push({
      type: 'block-end',
      index: tool.index,
      block: { type: 'tool-call', id: tool.id, name: tool.name, arguments: tool.args || '{}' },
    })
    this.tools.delete(key)
  }

  closeAll() {
    this.closeReasoning()
    this.closeText()
    for (const key of [...this.tools.keys()]) this.toolEnd(key)
  }

  handle(event) {
    switch (event.kind) {
      case 'reasoning-delta':
        if (!event.text) return
        this.ensureReasoning()
        this.reasoning.buffer += event.text
        this.sawContent = true
        this.push({ type: 'reasoning-delta', index: this.reasoning.index, text: event.text })
        return
      case 'text-delta':
        if (!event.text) return
        this.ensureText()
        this.text.buffer += event.text
        this.sawContent = true
        this.push({ type: 'text-delta', index: this.text.index, text: event.text })
        return
      case 'tool-start':
        this.sawContent = true
        this.toolStart(event.key, event.id, event.name)
        return
      case 'tool-delta':
        if (event.text) this.toolDelta(event.key, event.text)
        return
      case 'tool-end':
        this.toolEnd(event.key)
        return
      case 'usage':
        this.push({ type: 'usage', usage: event.usage })
        return
      case 'finish':
        this.closeAll()
        this.push({ type: 'finish', reason: event.reason })
        this.finished = true
        return
      default:
    }
  }
}
