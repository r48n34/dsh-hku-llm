/**
 * Live smoke test for the HKU wire layer.
 *
 * Runs outside DSH: it builds the adapter directly, feeds it the same options
 * the agent loop would, and prints what came back. It needs a Developer Portal
 * key in `HKU_TEST_KEY` and only ever reads that environment variable.
 *
 *   node scripts/smoke.mjs            # chat text, reasoning, tool call, history
 *   node scripts/smoke.mjs --all      # also the Responses, Gemini and Qwen routes
 *   node scripts/smoke.mjs --qwen     # only the AWS Bedrock Qwen route
 */

import { Config, normalizeRoutes } from '../lib/config.js'
import { HkuAdapter } from '../lib/adapter.js'

const apiKey = process.env.HKU_TEST_KEY
if (!apiKey) {
  console.error('HKU_TEST_KEY is not set; export a Developer Portal key first')
  process.exit(2)
}

const routes = normalizeRoutes(Config({}))
// The adapter takes a pool, not one key: the same shape the Host's credential
// seam produces, so failover and rotation are exercised by the same code path.
const adapter = new HkuAdapter({
  routes: () => routes,
  resolveApiKeys: async () => [{ ref: 'HKU_TEST_KEY', key: apiKey }],
})

const tool = {
  name: 'get_weather',
  description: 'Get the current weather for a city.',
  parameters: {
    type: 'object',
    properties: { city: { type: 'string', description: 'City name' } },
    required: ['city'],
  },
}

let failures = 0

function ok(label, detail) {
  console.log(`  ok   ${label}${detail ? ` — ${detail}` : ''}`)
}

function bad(label, detail) {
  failures += 1
  console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
}

function summarize(chunks) {
  const text = chunks.filter(c => c.type === 'text-delta').map(c => c.text).join('')
  const reasoning = chunks.filter(c => c.type === 'reasoning-delta').map(c => c.text).join('')
  const tools = chunks.filter(c => c.type === 'block-end' && c.block?.type === 'tool-call').map(c => c.block)
  const finish = chunks.find(c => c.type === 'finish')
  const usage = chunks.find(c => c.type === 'usage')
  return { text, reasoning, tools, finish, usage }
}

async function collect(provider, model, options) {
  const chunks = []
  for await (const chunk of adapter.stream({ provider, model, ...options })) chunks.push(chunk)
  return chunks
}

function detailOf(chunks, { text, reasoning, tools, finish, usage }) {
  return [
    `${chunks.length} chunks`,
    `finish=${finish?.reason?.kind}`,
    text ? `text=${JSON.stringify(text.slice(0, 60))}` : 'no text',
    reasoning ? `reasoning=${reasoning.length}ch` : '',
    tools.length ? `tools=${tools.map(t => t.name).join(',')}` : '',
    usage ? `tokens=${usage.usage.inputTokens}/${usage.usage.outputTokens}` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

async function runCase(label, provider, model, { prompt = 'Say hello in five words.', options = {}, expectTool = false } = {}) {
  try {
    const chunks = await collect(provider, model, {
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      maxTokens: 2048,
      ...options,
    })
    const summary = summarize(chunks)
    const kind = summary.finish?.reason?.kind
    if (kind === 'error' || kind === 'aborted') {
      return bad(label, `finish=${kind} ${summary.finish?.reason?.failure?.message || ''}`)
    }
    if (expectTool && !summary.tools.length) return bad(label, 'no tool call returned')
    if (!expectTool && !summary.text && !summary.reasoning) return bad(label, `no content (finish=${kind})`)
    ok(label, detailOf(chunks, summary))
  } catch (error) {
    bad(label, `${error.code || 'ERROR'}: ${error.message}`)
  }
}

/** Multi-turn: assistant tool call plus its result must be replayable history. */
async function runHistoryCase(label, provider, model) {
  try {
    const chunks = await collect(provider, model, {
      maxTokens: 256,
      tools: [tool],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'What is the weather in Hong Kong? Call the tool.' }] },
        {
          role: 'assistant',
          content: [
            { type: 'tool-call', id: 'call_history_1', name: 'get_weather', arguments: '{"city":"Hong Kong"}' },
          ],
        },
        {
          role: 'tool',
          toolCallId: 'call_history_1',
          content: [{ type: 'text', text: '31C and sunny with light wind.' }],
        },
      ],
    })
    const summary = summarize(chunks)
    const kind = summary.finish?.reason?.kind
    if (kind === 'error' || kind === 'aborted') {
      return bad(label, `finish=${kind} ${summary.finish?.reason?.failure?.message || ''}`)
    }
    if (!/31|sunny|sun/i.test(summary.text)) {
      return bad(label, `answer ignored the tool result: ${JSON.stringify(summary.text.slice(0, 80))}`)
    }
    ok(label, detailOf(chunks, summary))
  } catch (error) {
    bad(label, `${error.code || 'ERROR'}: ${error.message}`)
  }
}

/** An unknown model must fail before any network I/O. */
async function runGuardCase() {
  try {
    await collect('hku-chat', 'definitely-not-a-model', { messages: [], maxTokens: 8 })
    bad('unknown model guard', 'no error raised')
  } catch (error) {
    if (error.code === 'UNKNOWN_MODEL') ok('unknown model guard', error.code)
    else bad('unknown model guard', `${error.code || 'ERROR'}: ${error.message}`)
  }
}

console.log('HKU wire smoke test')
console.log(`  routes: ${Object.keys(routes).join(', ')}`)

// `--qwen` isolates the AWS Bedrock route: it is the newest wire shape, and a
// release check often has budget for one route rather than all four.
const onlyQwen = process.argv.includes('--qwen')
const all = process.argv.includes('--all')

if (!onlyQwen) {
  await runCase('chat text', 'hku-chat', 'DeepSeek-V4-Flash')
  await runCase('chat reasoning', 'hku-chat', 'DeepSeek-V4-Pro', { options: { reasoningEffort: 'high' } })
  await runCase('chat tool call', 'hku-chat', 'DeepSeek-V4-Flash', {
    prompt: 'What is the weather in Hong Kong? Call the tool.',
    options: { tools: [tool] },
    expectTool: true,
  })
  await runHistoryCase('chat history', 'hku-chat', 'DeepSeek-V4-Flash')
  await runGuardCase()
}

if (all && !onlyQwen) {
  await runCase('responses text', 'hku-responses', 'gpt-4.1-mini')
  await runCase('responses tool call', 'hku-responses', 'gpt-4.1-mini', {
    prompt: 'What is the weather in Hong Kong? Call the tool.',
    options: { tools: [tool] },
    expectTool: true,
  })
  await runHistoryCase('responses history', 'hku-responses', 'gpt-4.1-mini')

  // The Gemini operation serves no function calling — its policy refuses every
  // `tools` entry but `url_context` — so it is exercised with text and history
  // only. A tool case here would fail on the gateway, not in the plugin.
  await runCase('gemini text', 'hku-gemini', 'gemini-2.5-flash')
  await runCase('gemini second prompt', 'hku-gemini', 'gemini-2.5-flash', {
    prompt: 'Summarise in one sentence why the sky appears blue.',
    options: { maxTokens: 512 },
  })
}

if (onlyQwen || all) {
  // The Bedrock façade streams Chat Completions chunks and accepts tools; it
  // refuses `stop` with a 500, which the builder strips before the request.
  await runCase('qwen text', 'hku-qwen', 'qwen3-32b')
  await runCase('qwen tool call', 'hku-qwen', 'qwen3-32b', {
    prompt: 'What is the weather in Hong Kong? Call the tool.',
    options: { tools: [tool] },
    expectTool: true,
  })
  await runHistoryCase('qwen history', 'hku-qwen', 'qwen3-32b')
}

console.log(failures ? `\n${failures} case(s) failed` : '\nall cases passed')
process.exit(failures ? 1 : 0)
