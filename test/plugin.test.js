/**
 * `apply()` against a stub context — the plugin seam without a Host.
 *
 * It proves the module graph loads, the schema produces the shipped routes, the
 * adapter and directory registrations receive the expected arguments, the
 * status tool answers, and teardown releases everything. No network, no Host.
 */

import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { apply, Config, inject, name } from '../index.js'
import { readConfig } from '../lib/config.js'
import { DEFAULT_PROVIDERS } from '../lib/models.js'
import { bodyOf } from './helpers/stream.js'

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

/**
 * A stub context with the seams `apply()` touches: the logger, the two service
 * lookups, the three registries and `ctx.effect`. Every registration records the
 * arguments it received and returns a disposer that releases itself, the way the
 * Host's registries do.
 */
function mount(config = Config({})) {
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

  apply(ctx, config)
  /** Run the teardown `apply()` registered, exactly as the Host would on unmount. */
  const dispose = () => {
    for (const effect of calls.effects) effect()
  }

  return {
    calls,
    ctx,
    config,
    dispose,
    registration: calls.adapters[0],
    directory: calls.directories[0],
    tool: calls.tools[0],
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the plugin module', () => {
  it('exports `hku-llm` as its settings namespace', () => {
    expect(name).toBe('hku-llm')
  })

  it('injects the LLM and credential services the Host must provide first', () => {
    expect(inject).toEqual(expect.arrayContaining(['llm', 'credentials']))
  })

  it('exposes `enabled` as a volatile field the settings page can read', () => {
    // The settings page reads the namespace's volatile projection and may only write
    // volatile paths, so both fields have to be volatile, and the host has to unwrap
    // the accessor.
    expect(Config({}).enabled).toMatchObject({ get: expect.any(Function) })
  })

  it('reads a config with `enabled: false` back as disabled', () => {
    expect(readConfig(Config({ enabled: false })).enabled).toBe(false)
  })

  it('prints the manifest version as the client build string', () => {
    // The page prints BUILD, and the npm listing prints package.json version; they
    // must agree.
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    const clientBuild = readFileSync(new URL('../client.js', import.meta.url), 'utf8').match(
      /const BUILD = '([^']+)'/,
    )?.[1]
    expect(clientBuild).toBe(manifest.version)
  })
})

describe('adapter registration', () => {
  it('registers exactly one adapter', () => {
    expect(mount().calls.adapters).toHaveLength(1)
  })

  it('registers the four shipped routes in catalogue order', () => {
    expect(mount().registration.providers).toEqual(['hku-responses', 'hku-chat', 'hku-gemini', 'hku-qwen'])
  })

  it('registers a shipped route the stored profile predates', () => {
    // The shape a 1.6.x profile stores: only the three routes that shipped then.
    const older = Config({
      providers: {
        'hku-responses': { models: [] },
        'hku-chat': { models: [] },
        'hku-gemini': { models: [] },
      },
    })
    const mounted = mount(older)
    expect(mounted.registration.providers).toEqual(['hku-responses', 'hku-chat', 'hku-gemini', 'hku-qwen'])
    expect(mounted.directory.map(entry => entry.provider)).toContain('hku-qwen')
  })

  it('registers an adapter that can stream', () => {
    expect(mount().registration.adapter).toMatchObject({ stream: expect.any(Function) })
  })

  it('answers `providerInfo` with the route id and a display name', () => {
    const { registration } = mount()
    expect(registration.adapter.providerInfo('hku-chat')).toMatchObject({
      id: 'hku-chat',
      name: expect.stringMatching(/\S/),
    })
  })
})

describe('the configurable-provider directory', () => {
  it('declares all four routes to Settings', () => {
    expect(mount().directory).toHaveLength(4)
  })

  it('declares the routes under their catalogue ids', () => {
    expect(mount().directory.map(entry => entry.provider)).toEqual([
      'hku-responses',
      'hku-chat',
      'hku-gemini',
      'hku-qwen',
    ])
  })

  it.each(['hku-responses', 'hku-chat', 'hku-gemini', 'hku-qwen'])(
    'declares %s with its settings path and credential reference',
    routeId => {
      const entry = mount().directory.find(candidate => candidate.provider === routeId)
      expect(entry).toMatchObject({
        settingsNs: 'hku-llm',
        settingsPath: ['providers', routeId],
        declared: true,
      })
      expect(entry.defaultBaseURL).toMatch(/^https:\/\//)
      expect(entry.nativeAuth.env).toEqual(['HKU_OPENAI_API_KEY'])
    },
  )
})

describe('the shipped catalogue', () => {
  // Every shipped model must carry the capacity its panel family publishes, and the
  // Gemini deployments must keep their larger output cap.
  it.each(Object.entries(PANEL_CONTEXT))(
    'ships %s at the capacities the Model Information panel publishes',
    (routeId, expected) => {
      const shipped = DEFAULT_PROVIDERS[routeId].models
      expect(shipped).toHaveLength(Object.keys(expected).length)

      const byId = new Map(shipped.map(model => [model.id, model]))
      for (const [id, label] of Object.entries(expected)) {
        const model = byId.get(id)
        expect(model, `${routeId} does not ship ${id}`).toBeDefined()
        if (!model) continue
        expect(model.contextWindow, `${routeId}/${id} context window`).toBe(PANEL_TOKENS[label])
        expect(model.maxTokens, `${routeId}/${id} output cap`).toBe(routeId === 'hku-gemini' ? 65536 : 16000)
        expect(model.input, `${routeId}/${id} input modalities`).toEqual(['text'])
      }
    },
  )
})

/**
 * Qwen capacities come from the Amazon Bedrock model cards rather than the
 * GenAI panel, which publishes no capacity for that family. Values are
 * `[contextWindow, maxTokens]`.
 */
const QWEN_CAPACITY = {
  'qwen3-32b': [32768, 8192],
  'qwen3-235b-a22b-2507': [262144, 8192],
  'qwen3-next-80b-a3b': [262144, 8192],
  'qwen3-coder-30b-a3b': [262144, 16000],
  'qwen3-coder-480b-a35b': [262144, 16000],
  'qwen3-coder-next': [262144, 16000],
  'qwen3-vl-235b-a22b': [262144, 8192],
}

describe('the shipped Qwen catalogue', () => {
  it('ships the seven deployments the portal publishes', () => {
    expect(DEFAULT_PROVIDERS['hku-qwen'].models.map(model => model.id)).toEqual(Object.keys(QWEN_CAPACITY))
  })

  it.each(Object.entries(QWEN_CAPACITY))('ships %s at its Bedrock capacities', (id, [contextWindow, maxTokens]) => {
    const model = DEFAULT_PROVIDERS['hku-qwen'].models.find(candidate => candidate.id === id)
    expect(model, `hku-qwen does not ship ${id}`).toBeDefined()
    if (!model) return
    expect(model.contextWindow).toBe(contextWindow)
    expect(model.maxTokens).toBe(maxTokens)
    expect(model.input).toEqual(['text'])
  })

  it('declares no reasoning levels, because the façade returns no trace', () => {
    for (const model of DEFAULT_PROVIDERS['hku-qwen'].models) {
      expect(model.reasoningEfforts).toBeUndefined()
    }
  })
})

describe('the status tool', () => {
  it('registers exactly one tool', () => {
    expect(mount().calls.tools).toHaveLength(1)
  })

  it('registers it as `hku_llm_status`', () => {
    expect(mount().tool.name).toBe('hku_llm_status')
  })

  it('requires the action parameter', () => {
    expect(mount().tool.parameters).toMatchObject({ action: { required: true } })
  })

  it('answers `status` with the routes, their credentials and the settings rows', async () => {
    const { tool } = mount()
    const status = JSON.parse(await tool.execute({ action: 'status' }, { signal: new AbortController().signal }))

    expect(status.routeCount).toBe(4)
    expect(status.routes).toHaveLength(4)
    expect(status.adapterRegistered).toBe(true)
    for (const route of status.routes) {
      for (const entry of route.credentials) {
        expect(entry.state, `${route.provider} credential ${entry.ref}`).toBe('configured')
      }
      expect(route.models.enabled.length, `${route.provider} enabled models`).toBeGreaterThan(0)
    }
    expect(status.settingsRows).toEqual(['hku-responses', 'hku-chat', 'hku-gemini', 'hku-qwen'])
  })

  it('answers `test` with one probe through the adapter', async () => {
    // The probe is the tool's one live call; the gateway is stubbed so the suite
    // still makes no request.
    vi.stubGlobal('fetch', async () =>
      new Response(
        bodyOf([
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],' +
            '"usage":{"prompt_tokens":12,"completion_tokens":1,"total_tokens":13}}\n\n',
          'data: [DONE]\n\n',
        ]).body,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    )

    const { tool } = mount()
    const result = JSON.parse(await tool.execute({ action: 'test' }, { signal: new AbortController().signal }))

    expect(result).toMatchObject({ ok: true, provider: 'hku-chat', text: 'ok', model: expect.stringMatching(/\S/) })
    expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 1, totalTokens: 13 })
  })
})

describe('teardown', () => {
  it('registers exactly one teardown effect', () => {
    expect(mount().calls.effects).toHaveLength(1)
  })

  it('disposes the adapter, the directory and the tool registration', () => {
    const { calls, dispose } = mount()
    dispose()
    expect(calls.adapters).toEqual([])
    expect(calls.directories).toEqual([])
    expect(calls.tools).toEqual([])
  })
})

describe('logging', () => {
  it('writes no error-level log through mount, status and teardown', async () => {
    const { calls, tool, dispose } = mount()
    await tool.execute({ action: 'status' }, { signal: new AbortController().signal })
    dispose()
    expect(calls.logs.filter(([level]) => level === 'error')).toEqual([])
  })
})
