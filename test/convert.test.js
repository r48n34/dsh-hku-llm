/**
 * `lib/convert.js` — harness history translated into each protocol's wire shape.
 *
 * Every rule here is a gateway requirement rather than a preference: a tool
 * result needs a call id on Chat Completions, a function call is a separate input
 * item on Responses, and Gemini merges adjacent turns because Vertex refuses two
 * messages of the same role. The translator is also the guard that refuses
 * images and files instead of silently dropping them.
 */

import { describe, expect, it } from 'vitest'

import { toChatMessages, toChatTools, toGeminiMessages, toResponsesInput, toResponsesTools } from '../lib/convert.js'

const user = text => ({ role: 'user', content: [{ type: 'text', text }] })

/** Collect the error a conversion throws, so a refusal can be asserted by code. */
function refusalOf(fn) {
  try {
    fn()
  } catch (error) {
    return error
  }
  throw new Error('expected the conversion to refuse the block, but it did not throw')
}

describe('Chat Completions', () => {
  const chat = toChatMessages({
    system: '  Be brief.  ',
    messages: [
      { role: 'developer', content: [{ type: 'text', text: 'developer note' }] },
      user('first'),
      { role: 'user', content: [{ type: 'text', text: ' and ' }, { type: 'text', text: 'second' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Calling the tool.' },
          { type: 'reasoning', text: 'internal' },
          { type: 'tool-addition', tool: { name: 'get_weather' } },
          { type: 'tool-call', id: 'call_1', name: 'get_weather', arguments: '{"city":"HK"}' },
        ],
      },
      { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: '31C' }] },
      { role: 'tool', toolCallId: 'call_2', isError: true, content: [{ type: 'text', text: 'timeout' }] },
    ],
  })
  const assistant = chat[4]

  // A tool call whose arguments the harness never recorded still has to be JSON.
  const emptyArguments = toChatMessages({
    messages: [
      {
        role: 'assistant',
        content: [
          { type: 'tool-call', id: 'call_3', name: 'noop' },
          { type: 'tool-call', id: 'call_4', name: 'noop', arguments: { city: 'HK' } },
        ],
      },
    ],
  })

  it('turns the system prompt into a trimmed system message', () => {
    expect(chat[0]).toEqual({ role: 'system', content: 'Be brief.' })
  })

  it('turns a developer message into a system message', () => {
    expect(chat[1]).toEqual({ role: 'system', content: 'developer note' })
  })

  it('keeps a user message body as a single string', () => {
    expect(chat[2]).toEqual({ role: 'user', content: 'first' })
  })

  it('concatenates adjacent text blocks in one user message', () => {
    expect(chat[3]).toEqual({ role: 'user', content: ' and second' })
  })

  it('keeps assistant text and skips reasoning and tool bookkeeping', () => {
    expect(assistant).toMatchObject({ role: 'assistant', content: 'Calling the tool.' })
  })

  it('records the assistant tool call as a single function entry', () => {
    expect(assistant.tool_calls).toHaveLength(1)
    expect(assistant.tool_calls[0]).toMatchObject({ type: 'function', id: 'call_1' })
  })

  it('keeps the tool call name and arguments unchanged', () => {
    expect(assistant.tool_calls[0].function).toEqual({ name: 'get_weather', arguments: '{"city":"HK"}' })
  })

  it('shapes a tool result with its call id and text', () => {
    expect(chat[5]).toEqual({ role: 'tool', tool_call_id: 'call_1', content: '31C' })
  })

  it('does not leak reasoning into a tool result', () => {
    expect(chat[5].content).not.toContain('internal')
  })

  it('prefixes an error tool result with `Error:`', () => {
    expect(chat[6]).toEqual({ role: 'tool', tool_call_id: 'call_2', content: 'Error: timeout' })
  })

  it('defaults missing tool-call arguments to an empty JSON object', () => {
    expect(emptyArguments[0].tool_calls[0].function.arguments).toBe('{}')
  })

  it('normalizes non-string tool-call arguments to an empty JSON object', () => {
    expect(emptyArguments[0].tool_calls[1].function.arguments).toBe('{}')
  })

  it('drops turns that carry no text or tool call', () => {
    // A turn that carried only reasoning or tool bookkeeping has nothing to send.
    const invisible = toChatMessages({
      messages: [
        { role: 'assistant', content: [{ type: 'reasoning', text: 'thinking' }] },
        { role: 'assistant', content: [{ type: 'tool-removal', tool: { name: 'x' } }] },
        { role: 'assistant', content: [] },
        null,
        { role: 'unknown-role', content: [] },
      ],
    })

    expect(invisible).toEqual([])
  })

  it('gives a tool result without a call id an empty tool_call_id', () => {
    const chatMissingId = toChatMessages({ messages: [{ role: 'tool', content: [{ type: 'text', text: 'x' }] }] })
    expect(chatMissingId).toEqual([{ role: 'tool', tool_call_id: '', content: 'x' }])
  })
})

describe('Responses', () => {
  const responses = toResponsesInput({
    system: 'ignored: Responses carries instructions separately',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'system note' }] },
      { role: 'developer', content: [{ type: 'text', text: 'developer note' }] },
      user('question'),
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Calling.' },
          { type: 'tool-call', id: 'call_1', name: 'get_weather', arguments: '{"city":"HK"}' },
        ],
      },
      { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: '31C' }] },
      { role: 'tool', toolCallId: 'call_2', isError: true, content: [{ type: 'text', text: 'boom' }] },
      { role: 'assistant', content: [{ type: 'reasoning', text: 'nothing to send' }] },
    ],
  })

  it('produces one item per representable message, call and tool result', () => {
    expect(responses).toHaveLength(7)
  })

  it('turns a system message into an input_text item', () => {
    expect(responses[0]).toEqual({ role: 'system', content: [{ type: 'input_text', text: 'system note' }] })
  })

  it('preserves the developer role', () => {
    expect(responses[1]).toEqual({ role: 'developer', content: [{ type: 'input_text', text: 'developer note' }] })
  })

  it('turns a user message into an input_text item', () => {
    expect(responses[2]).toEqual({ role: 'user', content: [{ type: 'input_text', text: 'question' }] })
  })

  it('turns assistant text into an output_text item', () => {
    expect(responses[3]).toEqual({ role: 'assistant', content: [{ type: 'output_text', text: 'Calling.' }] })
  })

  it('emits a function_call item carrying the call id', () => {
    expect(responses[4]).toMatchObject({ type: 'function_call', call_id: 'call_1' })
  })

  it('keeps the function name and arguments on the call item', () => {
    expect(responses[4]).toMatchObject({ name: 'get_weather', arguments: '{"city":"HK"}' })
  })

  it('emits a function_call_output item for a tool result', () => {
    expect(responses[5]).toEqual({ type: 'function_call_output', call_id: 'call_1', output: '31C' })
  })

  it('prefixes an error tool output with `Error:`', () => {
    expect(responses[6].output).toBe('Error: boom')
  })

  it('ignores the system option, because instructions travel separately', () => {
    expect(JSON.stringify(responses)).not.toContain('ignored: Responses')
  })
})

describe('Gemini', () => {
  const gemini = toGeminiMessages({
    system: 'Be brief.',
    messages: [
      { role: 'developer', content: [{ type: 'text', text: 'developer note' }] },
      user('question'),
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Calling.' },
          { type: 'tool-call', id: 'call_1', name: 'get_weather', arguments: '{"city":"HK"}' },
        ],
      },
      { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: '31C' }] },
      { role: 'user', content: [{ type: 'text', text: 'thanks' }] },
      { role: 'tool', isError: true, content: [{ type: 'text', text: 'failed' }] },
    ],
  })

  it('merges adjacent system turns into one message', () => {
    expect(gemini[0]).toEqual({ role: 'system', content: 'Be brief.\n\ndeveloper note' })
  })

  it('keeps the first user turn as its own message', () => {
    expect(gemini[1]).toEqual({ role: 'user', content: 'question' })
  })

  it('keeps assistant text and drops the tool call', () => {
    expect(gemini[2]).toEqual({ role: 'assistant', content: 'Calling.' })
  })

  it('keeps tool calls out of the Gemini history', () => {
    expect(JSON.stringify(gemini)).not.toContain('get_weather')
  })

  it('folds the whole history into four turns', () => {
    expect(gemini).toHaveLength(4)
  })

  it('folds a tool result into a user turn labelled with the call id', () => {
    expect(gemini[3].role).toBe('user')
    expect(gemini[3].content).toMatch(/^Tool result \(call_1\):\n31C/)
  })

  it('appends a later user turn and error result to the same turn', () => {
    expect(gemini[3].content).toMatch(/thanks\n\nTool result:\nError: failed$/)
  })

  it('never leaves two adjacent messages with the same role', () => {
    for (let index = 1; index < gemini.length; index += 1) {
      expect(gemini[index].role).not.toBe(gemini[index - 1].role)
    }
  })

  it('sends only non-empty string content', () => {
    for (const message of gemini) {
      expect(message.content).toBeTypeOf('string')
      expect(message.content.length).toBeGreaterThan(0)
    }
  })

  it('omits empty turns instead of sending them', () => {
    // Empty turns are a Vertex 400, so they are omitted rather than sent.
    const withEmpty = toGeminiMessages({
      messages: [user('hi'), { role: 'user', content: [] }, { role: 'assistant', content: [] }],
    })

    expect(withEmpty).toEqual([{ role: 'user', content: 'hi' }])
  })
})

describe('tool projections', () => {
  const tools = [
    { name: 'get_weather', description: 'Weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } },
    { name: 'deferred', deferLoading: true },
    { description: 'no name' },
    null,
    { name: 'bare' },
  ]
  const chatTools = toChatTools(tools)
  const responsesTools = toResponsesTools(tools)

  it('keeps only named, non-deferred Chat Completions tools', () => {
    expect(chatTools).toHaveLength(2)
    expect(chatTools.map(tool => tool.function.name)).toEqual(['get_weather', 'bare'])
  })

  it('tags every Chat Completions tool as a function', () => {
    for (const tool of chatTools) expect(tool.type).toBe('function')
  })

  it('keeps the Chat Completions tool parameter schema', () => {
    expect(chatTools[0].function.parameters).toEqual({
      type: 'object',
      properties: { city: { type: 'string' } },
    })
  })

  it('defaults a missing tool description to an empty string', () => {
    expect(chatTools[1].function.description).toBe('')
  })

  it('defaults a missing parameter schema to an empty object schema', () => {
    expect(chatTools[1].function.parameters).toEqual({ type: 'object', properties: {} })
  })

  it('keeps only named, non-deferred Responses tools', () => {
    expect(responsesTools).toHaveLength(2)
    expect(responsesTools.map(tool => tool.name)).toEqual(['get_weather', 'bare'])
  })

  it('emits Responses tools in the flat shape without the chat wrapper', () => {
    expect(responsesTools[0]).toMatchObject({ type: 'function', name: 'get_weather' })
    expect(responsesTools[0]).not.toHaveProperty('function')
  })

  it('keeps the Responses tool parameter schema', () => {
    expect(responsesTools[0].parameters).toEqual({
      type: 'object',
      properties: { city: { type: 'string' } },
    })
  })

  it('returns no tools when the tool set is missing', () => {
    expect(toChatTools(undefined)).toEqual([])
    expect(toResponsesTools(undefined)).toEqual([])
  })
})

describe('refusals', () => {
  const imageMessages = [{ role: 'user', content: [{ type: 'image', data: 'x' }] }]
  const fileMessages = [{ role: 'tool', toolCallId: 'x', content: [{ type: 'file', data: 'x' }] }]

  for (const [label, convert] of [
    ['chat', toChatMessages],
    ['responses', toResponsesInput],
    ['gemini', toGeminiMessages],
  ]) {
    it(`refuses an image on ${label} with an UNSUPPORTED_CONTENT error`, () => {
      expect(refusalOf(() => convert({ messages: imageMessages })).code).toBe('UNSUPPORTED_CONTENT')
    })

    it(`names the user turn in the ${label} image refusal`, () => {
      expect(() => convert({ messages: imageMessages })).toThrow(/user message/)
    })

    it(`refuses a file tool result on ${label} with an UNSUPPORTED_CONTENT error`, () => {
      expect(refusalOf(() => convert({ messages: fileMessages })).code).toBe('UNSUPPORTED_CONTENT')
    })
  }
})
