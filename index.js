/**
 * `dsh-hku-llm` — HKU GenAI Developer Portal model routes for DeepSeek Harness.
 *
 * The HKU gateway authenticates with an `api-key` header, which no generic
 * provider route in this profile can express, so this plugin registers its own
 * adapter for the four endpoint shapes the gateway actually serves: OpenAI
 * Responses (`/openai/v1/responses`), OpenAI Chat Completions
 * (`/deepseek/models/chat/completions`), the Gemini Service API's Chat
 * Completions (`/vertexai-gemini/chat/completions`) and the AWS Bedrock Qwen
 * Chat Completions (`/bedrock/model/{deployment-id}/chat/completions`).
 *
 * @module dsh-hku-llm
 */

import { Config, normalizeRoutes, readConfig } from './lib/config.js'
import { HkuAdapter } from './lib/adapter.js'
import { registerStatusTool } from './lib/status-tool.js'

/** Settings namespace and profile entry id this plugin owns. */
export const name = 'hku-llm'

export const inject = ['llm', 'credentials', 'tools']

export { Config }

export function apply(ctx, config) {
  const routes = () => normalizeRoutes(config)
  const enabled = () => readConfig(config).enabled
  const table = routes()
  const ids = Object.keys(table)

  const adapter = new HkuAdapter({
    routes,
    enabled,
    logger: ctx.logger,
    resolveApiKeys: async route => {
      const credentials = ctx.get('credentials')
      if (!credentials) return []
      const refs = Array.isArray(route.keyRefs) && route.keyRefs.length ? route.keyRefs : [route.apiKeyEnv]
      const resolved = []
      for (const ref of refs) {
        try {
          const credential = await credentials.resolve(ref)
          if (credential && credential.value) resolved.push({ ref, key: credential.value })
        } catch (error) {
          ctx.logger.warn(`hku-llm: could not resolve credential ${ref} (${String(error)})`)
        }
      }
      return resolved
    },
  })

  let registration
  const syncRegistration = () => {
    const active = enabled()
    const current = Object.keys(routes())
    if (active && current.length && !registration) {
      try {
        registration = ctx.llm.registerAdapter(current, adapter)
        ctx.logger.info(`hku-llm: registered routes ${current.join(', ')}`)
      } catch (error) {
        ctx.logger.error(`hku-llm: could not register the HKU routes (${String(error)})`)
      }
    } else if ((!active || !current.length) && registration) {
      registration()
      registration = undefined
      ctx.logger.info('hku-llm: routes withdrawn by configuration')
    }
  }
  syncRegistration()
  // The settings page toggles `enabled` through a volatile field, which updates
  // the running config without remounting this plugin.
  if (typeof ctx.on === 'function') ctx.on('loader/volatile-update', syncRegistration)

  let directory
  if (ids.length) {
    try {
      directory = ctx.llm.registerConfigurableProviders(
        ids.map(id => ({
          provider: id,
          displayName: table[id].displayName,
          settingsNs: name,
          settingsPath: ['providers', id],
          declared: true,
          defaultBaseURL: table[id].baseURL,
          nativeAuth: { env: [table[id].apiKeyEnv], oauth: false },
        })),
      )
    } catch (error) {
      ctx.logger.warn(`hku-llm: could not declare the HKU providers to Settings (${String(error)})`)
    }
  }

  let statusTool
  try {
    statusTool = registerStatusTool(ctx, {
      routes,
      adapter,
      isRegistered: () => Boolean(registration),
    })
  } catch (error) {
    ctx.logger.warn(`hku-llm: could not register the hku_llm_status tool (${String(error)})`)
  }

  ctx.effect(() => () => {
    if (registration) registration()
    if (directory) directory()
    if (statusTool) statusTool()
  })
}
