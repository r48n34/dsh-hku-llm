/**
 * Offline plugin check: runs `apply()` against a stub context.
 *
 * It proves the module graph loads, the schema produces the shipped routes, the
 * adapter and directory registrations receive the expected arguments, the
 * status tool answers, and teardown releases everything. No network, no Host.
 */

import { apply, Config, name, inject } from '../index.js'
import { readConfig } from '../lib/config.js'
import { DEFAULT_PROVIDERS } from '../lib/models.js'

/**
 * Context capacities transcribed from the GenAI app's Model Information panel,
 * keyed by the panel's own label. A new shipped model has to be added here with
 * its panel capacity, so the single blanket default cannot creep back in.
 */
const PANEL_CONTEXT = {
  'hku-responses': {
    'gpt-4.1-nano': '1M',
    'gpt-4.1-mini': '1M',
    'gpt-4.1': '1M',
    'o4-mini': '128k', // unlisted by the panel; kept at the shipped floor
    'gpt-5-nano': '400k',
    'gpt-5-mini': '400k',
    'gpt-5.1': '400k',
    'gpt-5.3-codex': '400k',
    'gpt-5.4': '1M',
    'gpt-5.5': '1M',
    'gpt-6-luna': '1M',
    'gpt-6.1-terra': '1M',
    'gpt-6.2-sol': '1M',
    'gpt-6.2-astra': '1M',
  },
  'hku-chat': {
    'DeepSeek-V4-Flash': '1M',
    'DeepSeek-V4.1-Flash-1017': '1M',
    'DeepSeek-V4-Pro': '1M',
    'DeepSeek-V3.2': '128k',
    'kimi-k3.1-pro': '1M',
  },
  'hku-gemini': {
    'gemini-2.5-flash': '1M',
    'gemini-3-flash-preview': '1M',
    'gemini-3.1-pro-preview': '1M',
    'gemini-3.5-flash': '1M',
    'gemini-4-carbon': '1M',
    'gemini-4-hydrogen': '1M',
  },
}

/** The token count each panel label is declared as. */
const PANEL_TOKENS = { '128k': 128000, '400k': 400000, '1M': 1048576 }

const calls = { adapters: [], directories: [], tools: [], effects: [], logs: [] }

const credentials = {
  resolve: async ref => (ref === 'HKU_OPENAI_API_KEY' ? { value: 'test-key', source: 'stub' } : undefined),
  describe: async ref => ({ configured: ref === 'HKU_OPENAI_API_KEY', source: 'stub', writable: true }),
}

const ctx = {
  logger: {
    info: message => calls.logs.push(['info', message]),
    warn: message => calls.logs.push(['warn', message]),
    error: message => calls.logs.push(['error', message]),
  },
  get: service => {
    if (service === 'credentials') return credentials
    if (service === 'llm') return ctx.llm
    return undefined
  },
  effect: factory => {
    calls.effects.push(factory())
  },
  llm: {
    registerAdapter: (providers, adapter) => {
      calls.adapters.push({ providers, adapter })
      return () => calls.adapters.pop()
    },
    registerConfigurableProviders: entries => {
      calls.directories.push(entries)
      return () => calls.directories.pop()
    },
    listConfigurableProviders: () =>
      (calls.directories[calls.directories.length - 1] || []).map(entry => ({
        provider: entry.provider,
        displayName: entry.displayName,
        settingsNs: entry.settingsNs,
        settingsPath: entry.settingsPath,
      })),
  },
  tools: {
    register: definition => {
      calls.tools.push(definition)
      return () => calls.tools.pop()
    },
  },
}

const problems = []
const check = (condition, message) => {
  if (!condition) problems.push(message)
}

apply(ctx, Config({}))

check(name === 'hku-llm', `name export is ${name}`)
check(inject.includes('llm') && inject.includes('credentials'), 'inject is missing a required service')
// The settings page reads the namespace's volatile projection and may only write volatile
// paths, so both fields have to be volatile, and the host has to unwrap the accessor.
check(
  typeof Config({}).enabled?.get === 'function',
  'the Config `enabled` field is not volatile: the settings page could neither read nor save it',
)
check(
  readConfig(Config({ enabled: false })).enabled === false,
  'a config with enabled: false still reads as enabled',
)
check(calls.adapters.length === 1, `expected one adapter registration, got ${calls.adapters.length}`)

const registration = calls.adapters[0]
if (registration) {
  check(
    registration.providers.join(',') === 'hku-responses,hku-chat,hku-gemini',
    `adapter routes are ${registration.providers.join(',')}`,
  )
  const adapter = registration.adapter
  check(typeof adapter.stream === 'function', 'adapter has no stream()')
  const info = adapter.providerInfo('hku-chat')
  check(info.id === 'hku-chat' && Boolean(info.name), 'providerInfo is wrong')
}

const entries = calls.directories[0] || []
check(entries.length === 3, `expected three directory entries, got ${entries.length}`)
for (const entry of entries) {
  check(entry.settingsNs === 'hku-llm', `directory settingsNs is ${entry.settingsNs}`)
  check(Array.isArray(entry.settingsPath) && entry.settingsPath[0] === 'providers', 'directory settingsPath is wrong')
  check(entry.declared === true, 'directory entry is not declared')
  check(typeof entry.defaultBaseURL === 'string' && entry.defaultBaseURL.startsWith('https://'), 'defaultBaseURL is wrong')
  check(entry.nativeAuth?.env?.[0] === 'HKU_OPENAI_API_KEY', 'nativeAuth env is wrong')
}

// Every shipped model must carry the capacity its panel family publishes, and the
// Gemini deployments must keep their larger output cap.
for (const [routeId, expected] of Object.entries(PANEL_CONTEXT)) {
  const shipped = DEFAULT_PROVIDERS[routeId]?.models || []
  const byId = new Map(shipped.map(model => [model.id, model]))
  check(
    shipped.length === Object.keys(expected).length,
    `${routeId} ships ${shipped.length} models but the panel table lists ${Object.keys(expected).length}`,
  )
  for (const [id, label] of Object.entries(expected)) {
    const model = byId.get(id)
    check(Boolean(model), `${routeId} does not ship ${id}`)
    if (!model) continue
    check(
      model.contextWindow === PANEL_TOKENS[label],
      `${routeId}/${id} declares ${model.contextWindow} of context; the panel says ${label} (${PANEL_TOKENS[label]})`,
    )
    const expectedMax = routeId === 'hku-gemini' ? 65536 : 16000
    check(model.maxTokens === expectedMax, `${routeId}/${id} declares maxTokens ${model.maxTokens}, expected ${expectedMax}`)
    check(Array.isArray(model.input) && model.input.join(',') === 'text', `${routeId}/${id} does not declare text-only input`)
  }
}

check(calls.tools.length === 1, `expected one tool, got ${calls.tools.length}`)
const tool = calls.tools[0]
if (tool) {
  check(tool.name === 'hku_llm_status', `tool name is ${tool.name}`)
  check(tool.parameters?.action?.required === true, 'tool action parameter is not required')
  const status = JSON.parse(
    await tool.execute({ action: 'status' }, { signal: new AbortController().signal }),
  )
  check(status.routeCount === 3, `status reports ${status.routeCount} routes`)
  check(status.adapterRegistered === true, 'status does not see the adapter')
  check(
    status.routes.every(route => route.credentials.every(entry => entry.state === 'configured')),
    `status does not see the credentials: ${JSON.stringify(status.routes.map(route => route.credentials))}`,
  )
  check(
    status.routes.every(route => Array.isArray(route.models.enabled) && route.models.enabled.length > 0),
    'status does not list enabled models',
  )
  check(
    Array.isArray(status.settingsRows) && status.settingsRows.length === 3,
    `status does not see the settings rows: ${JSON.stringify(status.settingsRows)}`,
  )
}

check(calls.effects.length === 1, 'no teardown effect was registered')
if (calls.effects[0]) calls.effects[0]()
check(calls.adapters.length === 0, 'teardown did not release the adapter registration')
check(calls.tools.length === 0, 'teardown did not release the tool')

const errors = calls.logs.filter(([level]) => level === 'error')
check(errors.length === 0, `apply logged errors: ${JSON.stringify(errors)}`)

if (problems.length) {
  console.error('plugin check failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log('plugin check passed')
console.log(`  routes: ${registration.providers.join(', ')}`)
console.log(`  tool:   ${tool.name}`)
console.log(`  logs:   ${JSON.stringify(calls.logs)}`)
