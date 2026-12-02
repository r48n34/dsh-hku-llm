/**
 * Keep the Client's copies of the shipped catalogue in step with `lib/models.js`.
 *
 * `client.js` is loaded by the browser as written — no `import`, no bundler — so the
 * settings page cannot read the catalogue at runtime. It needs two things from it:
 *
 * 1. the capacities behind a retuned model and the prefill for a row added with
 *    **Add model** (`capacity-defaults`);
 * 2. the endpoint, protocol and label a route has before any edit, so a profile whose
 *    stored route object lost those fields still renders, and a save can repair it
 *    (`route-defaults`).
 *
 * `lib/models.js` stays the single source of truth: `npm run check` runs this script with
 * `--check` and fails when either copy has drifted, which is the prompt to run
 * `npm run defaults`.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DEFAULT_PROVIDERS } from '../lib/models.js'

const clientPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'client.js')

/** Quote a value the way the file already writes strings. */
function quote(value) {
  return /^[A-Za-z0-9._-]+$/.test(value) ? `'${value}'` : JSON.stringify(value)
}

/** One catalogue model as the object literal the settings page can prefill. */
function modelLiteral(model) {
  const fields = [
    `id: ${quote(model.id)}`,
    `name: ${JSON.stringify(model.name)}`,
    `contextWindow: ${model.contextWindow}`,
    `maxTokens: ${model.maxTokens}`,
    `input: [${model.input.map(quote).join(', ')}]`,
  ]
  const efforts = Object.entries(model.reasoningEfforts || {})
  if (efforts.length) {
    fields.push(`reasoningEfforts: { ${efforts.map(([level, wire]) => `${quote(level)}: ${quote(wire)}`).join(', ')} }`)
  }
  if (model.defaultReasoningEffort) fields.push(`defaultReasoningEffort: ${quote(model.defaultReasoningEffort)}`)
  if (model.enabled === false) fields.push('enabled: false')
  return `{ ${fields.join(', ')} }`
}

/** One row per shipped model, in catalogue order: `'model-id': [contextWindow, maxTokens]`. */
function capacityBlock() {
  const rows = []
  let count = 0
  for (const provider of Object.values(DEFAULT_PROVIDERS)) {
    for (const model of provider.models) {
      rows.push(`      ${quote(model.id)}: [${model.contextWindow}, ${model.maxTokens}],`)
      count += 1
    }
  }

  return {
    name: 'capacity-defaults',
    count,
    text: [
      '    // <capacity-defaults>',
      '    // Generated from the shipped catalogue by `npm run defaults`; `npm run check` fails when it drifts.',
      '    // Rows are `[contextWindow, maxTokens]` per model id — the defaults the settings page offers.',
      '    const DOCUMENTED_CAPACITY = {',
      ...rows,
      '    }',
      '    // </capacity-defaults>',
    ].join('\n'),
  }
}

/** One entry per shipped route: what it looks like before the user edits it. */
function routeBlock() {
  const rows = []
  let count = 0
  for (const [id, provider] of Object.entries(DEFAULT_PROVIDERS)) {
    rows.push(
      `      ${quote(id)}: {`,
      `        displayName: ${JSON.stringify(provider.displayName)},`,
      `        baseURL: ${JSON.stringify(provider.baseURL)},`,
      `        api: ${quote(provider.api)},`,
      `        apiKeyEnv: ${quote(provider.apiKeyEnv)},`,
      '        models: [',
      ...provider.models.map(model => `          ${modelLiteral(model)},`),
      '        ],',
      '      },',
    )
    count += 1
  }

  return {
    name: 'route-defaults',
    count,
    text: [
      '    // <route-defaults>',
      '    // Generated from the shipped catalogue by `npm run defaults`; `npm run check` fails when it drifts.',
      '    // A shipped route before any edit: the endpoint, protocol, label and models this page offers.',
      '    const DECLARED_ROUTES = {',
      ...rows,
      '    }',
      '    // </route-defaults>',
    ].join('\n'),
  }
}

const blocks = [capacityBlock(), routeBlock()]
let source = readFileSync(clientPath, 'utf8')
const checkOnly = process.argv.includes('--check')

// A Windows checkout with `core.autocrlf=true` hands us CRLF. The generated blocks
// are line-ending agnostic, so compare and rewrite with the file's own ending
// instead of reporting a false drift. `.gitattributes` asks for LF in the first
// place; this keeps `npm run check` honest in a checkout that already has CRLF.
const firstNewline = source.indexOf('\n')
const eol = firstNewline > 0 && source[firstNewline - 1] === '\r' ? '\r\n' : '\n'
const stale = []
let changed = false

for (const block of blocks) {
  const start = source.indexOf(`// <${block.name}>`)
  const end = source.indexOf(`// </${block.name}>`)
  if (start < 0 || end < start) {
    console.error(`cannot find the ${block.name} markers in client.js`)
    process.exit(1)
  }

  // Replace whole lines so rerunning the generator is idempotent.
  const lineStart = source.lastIndexOf('\n', start) + 1
  const endLine = source.indexOf('\n', end)
  const lineEnd = endLine < 0 ? source.length : endLine + 1
  const current = source.slice(lineStart, lineEnd)
  const next = `${block.text.replaceAll('\n', eol)}${eol}`

  if (current === next) {
    console.log(`${block.name} are current (${block.count})`)
    continue
  }

  if (checkOnly) {
    stale.push(block)
    continue
  }

  source = `${source.slice(0, lineStart)}${next}${source.slice(lineEnd)}`
  changed = true
  console.log(`${block.name} written (${block.count})`)
}

if (stale.length) {
  console.error('client.js is stale; run `npm run defaults`')
  for (const block of stale) console.error(`  - ${block.name}`)
  process.exit(1)
}

if (changed) writeFileSync(clientPath, source, 'utf8')
