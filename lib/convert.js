/**
 * Harness request history translated into the gateway's three wire vocabularies.
 *
 * HKU routes are text-only, so an image or file block is refused loudly instead
 * of being dropped. Tool-change blocks carry no wire meaning and are ignored;
 * the active tool set arrives separately through `GenerateOptions.tools`.
 */

import { LlmError } from '@deepseek-ai/dsh-llm'

function unsupported(block, where) {
  throw new LlmError(
    `HKU routes accept text only, but ${where} carries a ${block.type} block; select a text-only model or remove the attachment`,
    'UNSUPPORTED_CONTENT',
  )
}

function textOf(message, where) {
  const blocks = Array.isArray(message.content) ? message.content : []
  let text = ''
  for (const block of blocks) {
    if (!block) continue
    switch (block.type) {
      case 'text':
        text += block.text ?? ''
        break
      case 'reasoning':
      case 'tool-call':
      case 'tool-addition':
      case 'tool-removal':
        break
      default:
        unsupported(block, where)
    }
  }
  return text
}

function toolCallsOf(message, where) {
  const blocks = Array.isArray(message.content) ? message.content : []
  let text = ''
  const calls = []
  for (const block of blocks) {
    if (!block) continue
    switch (block.type) {
      case 'text':
        text += block.text ?? ''
        break
      case 'tool-call':
        calls.push(block)
        break
      case 'reasoning':
      case 'tool-addition':
      case 'tool-removal':
        break
      default:
        unsupported(block, where)
    }
  }
  return { text, calls }
}

function argumentsOf(call) {
  return typeof call.arguments === 'string' && call.arguments ? call.arguments : '{}'
}

/** Build the `messages` array for OpenAI Chat Completions. */
export function toChatMessages(options) {
  const messages = []
  const system = typeof options.system === 'string' ? options.system.trim() : ''
  if (system) messages.push({ role: 'system', content: system })

  for (const message of options.messages || []) {
    if (!message) continue
    switch (message.role) {
      case 'system':
      case 'developer': {
        const text = textOf(message, `${message.role} message`)
        if (text) messages.push({ role: 'system', content: text })
        break
      }
      case 'user': {
        messages.push({ role: 'user', content: textOf(message, 'user message') })
        break
      }
      case 'assistant': {
        const { text, calls } = toolCallsOf(message, 'assistant history')
        if (!text && !calls.length) break
        const entry = { role: 'assistant', content: text }
        if (calls.length) {
          entry.tool_calls = calls.map(call => ({
            id: String(call.id),
            type: 'function',
            function: { name: call.name, arguments: argumentsOf(call) },
          }))
        }
        messages.push(entry)
        break
      }
      case 'tool': {
        const text = textOf(message, 'tool result')
        messages.push({
          role: 'tool',
          tool_call_id: String(message.toolCallId ?? ''),
          content: message.isError ? `Error: ${text}` : text,
        })
        break
      }
      default:
    }
  }

  return messages
}

/**
 * Fold one alternating conversation into the shape the Gemini service documents.
 *
 * Its message is `{ role, content }` with a plain string body, and its three
 * roles are `system`, `user` and `assistant` â€” no `tool` role and no
 * `tool_calls`. A turn that cannot be represented is folded rather than dropped,
 * because a session that switches route mid-conversation replays its whole
 * history through this function:
 *
 * - a tool call is not replayable, so only the assistant text survives;
 * - a tool result becomes a `user` message carrying the text.
 *
 * Vertex rejects two consecutive messages of the same role, so adjacent messages
 * are merged after mapping.
 */
export function toGeminiMessages(options, config = {}) {
  const toolCalling = config.toolCalling === true
  const messages = []
  const system = typeof options.system === 'string' ? options.system.trim() : ''
  if (system) messages.push({ role: 'system', content: system })

  for (const message of options.messages || []) {
    if (!message) continue
    switch (message.role) {
      case 'system':
      case 'developer': {
        const text = textOf(message, `${message.role} message`)
        if (text) messages.push({ role: 'system', content: text })
        break
      }
      case 'user':
        messages.push({ role: 'user', content: textOf(message, 'user message') })
        break
      case 'assistant': {
        const { text, calls } = toolCallsOf(message, 'assistant history')
        // A structured `tool_calls` field on an assistant message is a 500 on this
        // endpoint. With tool calling on, the calls are rendered as ordinary
        // assistant text instead, so the model can still see what it asked for.
        const rendered =
          toolCalling && calls.length
            ? [text, ...calls.map(call => `Called ${call.name}(${argumentsOf(call)})`)].filter(Boolean).join('\n')
            : text
        if (rendered) messages.push({ role: 'assistant', content: rendered })
        break
      }
      case 'tool': {
        const text = textOf(message, 'tool result')
        const label = message.toolCallId ? ` (${message.toolCallId})` : ''
        messages.push({
          role: 'user',
          content: `Tool result${label}:\n${message.isError ? `Error: ${text}` : text}`,
        })
        break
      }
      default:
    }
  }

  return mergeAdjacent(messages)
}

/** Join back-to-back messages of the same role into one, dropping empty turns. */
function mergeAdjacent(messages) {
  const merged = []
  for (const message of messages) {
    // An empty `content` has no meaning on this protocol and Gemini answers it
    // with a 400, so an empty turn is omitted rather than sent.
    if (!message.content) continue
    const last = merged[merged.length - 1]
    if (last && last.role === message.role) {
      last.content = `${last.content}\n\n${message.content}`
      continue
    }
    merged.push({ role: message.role, content: message.content })
  }
  return merged
}

/** Build the `input` items for the OpenAI Responses API. */
export function toResponsesInput(options) {
  const input = []

  for (const message of options.messages || []) {
    if (!message) continue
    switch (message.role) {
      case 'system':
      case 'developer': {
        const text = textOf(message, `${message.role} message`)
        if (text) {
          input.push({
            role: message.role === 'developer' ? 'developer' : 'system',
            content: [{ type: 'input_text', text }],
          })
        }
        break
      }
      case 'user': {
        input.push({ role: 'user', content: [{ type: 'input_text', text: textOf(message, 'user message') }] })
        break
      }
      case 'assistant': {
        const { text, calls } = toolCallsOf(message, 'assistant history')
        if (text) input.push({ role: 'assistant', content: [{ type: 'output_text', text }] })
        for (const call of calls) {
          input.push({
            type: 'function_call',
            call_id: String(call.id),
            name: call.name,
            arguments: argumentsOf(call),
          })
        }
        break
      }
      case 'tool': {
        const text = textOf(message, 'tool result')
        input.push({
          type: 'function_call_output',
          call_id: String(message.toolCallId ?? ''),
          output: message.isError ? `Error: ${text}` : text,
        })
        break
      }
      default:
    }
  }

  return input
}

/** Active tools in Chat Completions form. */
export function toChatTools(tools) {
  return (tools || [])
    .filter(tool => tool && tool.name && !tool.deferLoading)
    .map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description || '',
        parameters: tool.parameters || { type: 'object', properties: {} },
      },
    }))
}

/** Active tools in Responses form. */
export function toResponsesTools(tools) {
  return (tools || [])
    .filter(tool => tool && tool.name && !tool.deferLoading)
    .map(tool => ({
      type: 'function',
      name: tool.name,
      description: tool.description || '',
      parameters: tool.parameters || { type: 'object', properties: {} },
    }))
}
