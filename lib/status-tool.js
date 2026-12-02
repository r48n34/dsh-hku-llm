/**
 * `hku_llm_status` — the plugin's own health check.
 *
 * It answers the two questions a failing route raises: "is the route and its
 * credential in place?" and "does one live call actually work?". The second
 * action is also how this plugin is verified without browser control.
 */

import { defineTool } from '@deepseek-ai/dsh-tools'

function credentialState(credentials, ref) {
  if (!credentials) return Promise.resolve({ state: 'unknown', detail: 'no credential service' })
  return credentials
    .describe(ref)
    .then(info =>
      info.configured
        ? { state: 'configured', detail: info.source || 'stored' }
        : { state: 'missing', detail: `set ${ref} in Settings → Models or in the launch environment` },
    )
    .catch(error => ({ state: 'unknown', detail: String(error && error.message ? error.message : error) }))
}

/** Providers this plugin declared to configuration surfaces, when the seam can answer. */
function settingsRows(ctx, ids) {
  const llm = ctx.get('llm')
  if (!llm || typeof llm.listConfigurableProviders !== 'function') return null
  try {
    const entries = llm.listConfigurableProviders()
    return entries.filter(entry => ids.includes(entry.provider)).map(entry => entry.provider)
  } catch {
    return null
  }
}

export function registerStatusTool(ctx, { routes, adapter, isRegistered }) {
  return ctx.tools.register(
    defineTool({
      name: 'hku_llm_status',
      description:
        'Inspect the HKU model routes this plugin serves: configured routes, their models, credential state, and one optional live test call.',
      parameters: {
        action: {
          type: 'string',
          required: true,
          description: 'Use "status" for configuration and credential state, or "test" to make one small live call.',
        },
        provider: {
          type: 'string',
          description: 'Route id to test, such as hku-chat, hku-responses, hku-gemini or hku-qwen. Defaults to hku-chat.',
        },
        model: {
          type: 'string',
          description: 'Model id for the test call. Defaults to the first model of the chosen route.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, exec) {
        const table = routes()
        const ids = Object.keys(table)

        if (args.action === 'test') {
          const provider = args.provider || (table['hku-chat'] ? 'hku-chat' : ids[0])
          if (!provider || !table[provider]) {
            return JSON.stringify({ ok: false, message: `unknown route "${provider}"`, routes: ids }, null, 2)
          }
          const model = args.model || table[provider].models.find(candidate => candidate.enabled !== false)?.id
          if (!model) {
            return JSON.stringify({ ok: false, message: `route "${provider}" has no enabled models` }, null, 2)
          }
          try {
            const result = await adapter.probe(provider, model, exec.signal)
            return JSON.stringify({ ok: true, provider, model, ...result }, null, 2)
          } catch (error) {
            return JSON.stringify(
              {
                ok: false,
                provider,
                model,
                code: error && error.code ? error.code : 'UNKNOWN',
                message: error && error.message ? error.message : String(error),
              },
              null,
              2,
            )
          }
        }

        const credentials = ctx.get('credentials')
        const routeInfo = []
        for (const id of ids) {
          const route = table[id]
          const keyRefs = Array.isArray(route.keyRefs) && route.keyRefs.length ? route.keyRefs : [route.apiKeyEnv]
          const credentialsInfo = []
          for (const ref of keyRefs) {
            credentialsInfo.push({ ref, ...(await credentialState(credentials, ref)) })
          }
          routeInfo.push({
            provider: id,
            displayName: route.displayName,
            api: route.api,
            baseURL: route.baseURL,
            apiKeyEnv: route.apiKeyEnv,
            apiKeyEnvs: route.apiKeyEnvs || [],
            models: {
              enabled: route.models.filter(model => model.enabled !== false).map(model => model.id),
              disabled: route.models.filter(model => model.enabled === false).map(model => model.id),
            },
            credentials: credentialsInfo,
          })
        }

        return JSON.stringify(
          {
            plugin: 'dsh-hku-llm',
            adapterRegistered: isRegistered(),
            routeCount: routeInfo.length,
            settingsRows: settingsRows(ctx, ids),
            routes: routeInfo,
          },
          null,
          2,
        )
      },
    }),
  )
}
