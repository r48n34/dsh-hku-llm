/**
 * The published artefact rather than the code.
 *
 * Everything here is a claim `npm publish` would otherwise make silently: every
 * `exports` target exists, every `files` entry exists and covers the whole of
 * `lib/`, the browser half carries no top-level import, the version the page
 * prints matches the manifest, every locale carries the same keys, every module
 * under `lib/` is reachable from the Host entry, the READMEs link only to files
 * that exist, and every suite is a Vitest file that is documented and wired into
 * `npm run check` and the CI workflow. A red result means the published package
 * would be incomplete or inconsistent, not that a feature is broken.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import * as plugin from '../index.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = path => readFileSync(join(root, path), 'utf8')

/** Walk a directory into forward-slash paths relative to the repository root. */
function walk(directory) {
  const out = []
  const visit = current => {
    for (const entry of readdirSync(join(root, current), { withFileTypes: true })) {
      const path = `${current}/${entry.name}`
      if (entry.isDirectory()) visit(path)
      else out.push(path.replaceAll(sep, '/'))
    }
  }
  visit(directory)
  return out.sort()
}

/** Windows paths differ in case, so path identity is compared case-insensitively. */
const pathKey = path => (process.platform === 'win32' ? path.toLowerCase() : path)

/** Flatten a locale document into its dotted key paths. */
function keyPaths(value, prefix = '') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix]
  return Object.keys(value)
    .sort()
    .flatMap(key => keyPaths(value[key], prefix ? `${prefix}.${key}` : key))
}

/** Every module reachable from an entry file through relative imports. */
function reachableFrom(entry) {
  const seen = new Set()
  const queue = [entry]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file) || !existsSync(file)) continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      queue.push(resolve(dirname(file), match[1]))
    }
  }
  return seen
}

const manifest = JSON.parse(read('package.json'))
const shipped = manifest.files ?? []
const libFiles = walk('lib')
const localeFiles = walk('locale')
const docsFiles = walk('docs')
const locales = localeFiles.map(path => [path, JSON.parse(read(path))])
const [referencePath, reference] = locales[0]
const scripts = manifest.scripts ?? {}
const checkCommand = scripts.check ?? ''
const readmes = ['README.md', 'README-zh-CN.md', 'README-zh-TW.md']
const development = read('DEVELOPMENT.md')
const testFiles = readdirSync(join(root, 'test'))
  .filter(name => name.endsWith('.test.js'))
  .sort()
const workflowPath = '.github/workflows/ci.yml'
const workflow = existsSync(join(root, workflowPath)) ? read(workflowPath) : ''
const reachable = new Set([...reachableFrom(join(root, 'index.js'))].map(pathKey))

// --- the manifest itself ------------------------------------------------------

describe('the manifest itself', () => {
  it('publishes as `dsh-hku-llm`', () => {
    expect(manifest.name).toBe('dsh-hku-llm')
  })

  it('carries a plain semantic version', () => {
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('is an ESM package', () => {
    expect(manifest.type).toBe('module')
  })

  it('requires Node 22 or newer', () => {
    expect(manifest.engines?.node).toBe('>=22')
  })

  it('is publishable, not private', () => {
    // A stray `private: true` makes npm publish refuse the package.
    expect(manifest).not.toHaveProperty('private')
  })

  it('is MIT licensed', () => {
    expect(manifest.license).toBe('MIT')
  })

  it('points at the GitHub repository', () => {
    expect(manifest.repository?.url).toMatch(/github\.com\/r48n34\/dsh-hku-llm/)
  })

  it('publishes with public access', () => {
    expect(manifest.publishConfig?.access).toBe('public')
  })

  it('accepts the Host LLM peer at 0.2.0 or newer', () => {
    expect(manifest.peerDependencies?.['@deepseek-ai/dsh-llm']).toBe('>=0.2.0')
  })

  it('marks the Host peers optional so a plain install skips them', () => {
    expect(manifest.peerDependenciesMeta?.['@deepseek-ai/dsh-llm']).toMatchObject({ optional: true })
  })

  it('depends on schemastery at runtime', () => {
    expect(manifest.dependencies?.['@deepseek-ai/schemastery']).toEqual(expect.any(String))
  })
})

// --- exports and the shipped file list ----------------------------------------

describe('exports and the shipped file list', () => {
  it.each(Object.entries(manifest.exports ?? {}))('resolves the %s export', (subpath, target) => {
    expect(typeof target, `export ${subpath} is not a plain path`).toBe('string')
    if (typeof target !== 'string') return

    if (target.includes('*')) {
      const directory = target.slice(0, target.indexOf('*')).replace(/\/$/, '')
      const files = existsSync(join(root, directory)) ? readdirSync(join(root, directory)) : []
      expect(
        files.filter(name => name.endsWith('.json')),
        `export ${subpath} matches nothing in ${directory}`,
      ).not.toHaveLength(0)
      return
    }
    expect(existsSync(join(root, target)), `export ${subpath} points at missing ${target}`).toBe(true)
  })

  for (const entry of [
    'index.js',
    'client.js',
    'cordis.patch.yml',
    'icon.svg',
    'LICENSE',
    'README.md',
    'README-zh-CN.md',
    'README-zh-TW.md',
    'DEVELOPMENT.md',
  ]) {
    it(`ships ${entry}`, () => {
      expect(shipped, `${entry} is not in files`).toContain(entry)
      expect(existsSync(join(root, entry)), `${entry} does not exist`).toBe(true)
    })
  }

  it('ships lib/ as a glob', () => {
    expect(shipped).toContain('lib/**/*.js')
  })

  it('ships the locale documents as a glob', () => {
    expect(shipped).toContain('locale/*.json')
  })

  it('ships the README images', () => {
    expect(shipped).toContain('docs/**/*.svg')
  })

  it('lists every files entry once', () => {
    expect(new Set(shipped).size).toBe(shipped.length)
  })

  it('keeps test/, scripts/ and dev/ out of the package', () => {
    expect(shipped.filter(entry => /^(?:test|scripts|dev)\//.test(entry))).toEqual([])
  })

  it('ships at least one lib module', () => {
    expect(libFiles.length).toBeGreaterThan(0)
  })

  it('ships only JavaScript under lib/', () => {
    expect(libFiles.filter(path => !path.endsWith('.js'))).toEqual([])
  })

  it('ships at least two locale documents', () => {
    expect(localeFiles.length).toBeGreaterThanOrEqual(2)
  })

  it('ships only JSON under locale/', () => {
    expect(localeFiles.filter(path => !path.endsWith('.json'))).toEqual([])
  })

  it('ships only SVG under docs/', () => {
    expect(docsFiles.filter(path => !path.endsWith('.svg'))).toEqual([])
  })

  it('ships the README logo', () => {
    expect(docsFiles.filter(path => path.endsWith('logo.svg'))).not.toHaveLength(0)
  })

  it('ships the translated READMEs', () => {
    expect(existsSync(join(root, 'README-zh-CN.md'))).toBe(true)
    expect(existsSync(join(root, 'README-zh-TW.md'))).toBe(true)
  })

  it('keeps the translations off the `README.*` names npm would publish first', () => {
    // The translations use hyphens because npm's `README.*` glob would otherwise
    // publish a translated file as the package page.
    expect(['README.zh-CN.md', 'README.zh-TW.md'].filter(path => existsSync(join(root, path)))).toEqual([])
  })
})

// --- the bundle patch and the Host entry --------------------------------------

describe('the bundle patch and the Host entry', () => {
  const patch = read('cordis.patch.yml')

  it('inserts the hku-llm row from the bundle patch', () => {
    expect(patch).toMatch(/id:\s*hku-llm/)
  })

  it('names the package in the bundle patch', () => {
    expect(patch).toMatch(/name:\s*dsh-hku-llm/)
  })

  it('points the manifest at the bundle patch', () => {
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
  })

  it('declares the browser half for the web platform', () => {
    expect(manifest.dsh?.client?.platform).toBe('web')
  })

  it('loads the browser half immediately', () => {
    expect(manifest.dsh?.client?.immediately).toBe(true)
  })

  it('injects at least one client service', () => {
    expect(Array.isArray(manifest.dsh?.client?.inject)).toBe(true)
    expect(manifest.dsh.client.inject.length).toBeGreaterThan(0)
  })

  it('exports `hku-llm` as the plugin name', () => {
    expect(plugin.name).toBe('hku-llm')
  })

  it('names the same id in the bundle patch and the plugin export', () => {
    const patchId = patch.match(/id:\s*(\S+)/)?.[1]
    expect(patchId).toBe('hku-llm')
    expect(plugin.name).toBe(patchId)
  })

  it('injects the LLM, credentials and tools services', () => {
    expect(plugin.inject).toEqual(['llm', 'credentials', 'tools'])
  })

  it('exports apply()', () => {
    expect(plugin.apply).toEqual(expect.any(Function))
  })

  it('exports a schemastery Config', () => {
    expect(plugin.Config).toBeTypeOf('function')
  })

  it('defaults the Config to enabled', () => {
    expect(plugin.Config({}).enabled?.get?.()).toBe(true)
  })
})

// --- the browser half ---------------------------------------------------------

describe('the browser half', () => {
  const client = read('client.js')

  it('carries no top-level import, because the browser loads it as written', () => {
    expect(client).not.toMatch(/^import\s/m)
  })

  it('registers through the module loader', () => {
    expect(client).toContain('window.__ModuleLoader__.load(')
  })

  it('declares the dsh-hku-llm module id', () => {
    expect(client).toMatch(/id:\s*'dsh-hku-llm'/)
  })

  it('uses hku-llm as its settings namespace', () => {
    expect(client).toMatch(/const NS = 'hku-llm'/)
  })

  it('prints the manifest version as its build string', () => {
    // A stale BUILD makes every bug report ambiguous about which module the page loaded.
    const build = client.match(/const BUILD = '([^']+)'/)?.[1]
    expect(build).toBe(manifest.version)
  })

  it('marks the capacity-defaults block the sync script rewrites', () => {
    expect(client).toContain('// <capacity-defaults>')
    expect(client).toContain('// </capacity-defaults>')
  })

  it('marks the route-defaults block the sync script rewrites', () => {
    expect(client).toContain('// <route-defaults>')
    expect(client).toContain('// </route-defaults>')
  })
})

// --- locale parity ------------------------------------------------------------

describe('locale parity', () => {
  it.each(locales)('%s names and describes the plugin', (path, value) => {
    expect(value.meta?.title, `${path} meta.title`).toMatch(/\S/)
    expect(value.meta?.description, `${path} meta.description`).toMatch(/\S/)
  })

  it.each(locales.slice(1))(`%s carries the same keys as ${referencePath}`, (path, value) => {
    expect(keyPaths(value)).toEqual(keyPaths(reference))
  })
})

// --- suite wiring -------------------------------------------------------------

describe('suite wiring', () => {
  it('runs the Vitest suites from `npm test`', () => {
    expect(scripts.test).toBe('vitest run')
  })

  it('runs the stubs, the default-sync check and Vitest from `npm run check`', () => {
    expect(checkCommand).toContain('vitest run')
    expect(checkCommand).toContain('scripts/sync-client-defaults.mjs --check')
    expect(checkCommand).toContain('scripts/link-stubs.mjs --quiet')
  })

  it('gates `npm publish` on `npm run check`', () => {
    expect(scripts.prepublishOnly).toBe('npm run check')
  })

  it('no longer shells out to a hand-rolled check suite', () => {
    // The repository moved from `scripts/check-*.mjs` to Vitest, so a check path
    // here would run files the migration deletes.
    expect(checkCommand).not.toMatch(/scripts\/check-/)
    expect(checkCommand).not.toMatch(/client-check|plugin-check/)
  })

  it('collects the suites through the Vitest config', () => {
    expect(existsSync(join(root, 'vitest.config.js'))).toBe(true)
    expect(read('vitest.config.js')).toMatch(/include:\s*\[\s*'test\/\*\*\/\*\.test\.js'/)
  })

  it('references only script files that exist', () => {
    const referenced = new Set()
    for (const command of Object.values(scripts)) {
      for (const match of String(command).matchAll(/scripts\/[^\s&]+/g)) referenced.add(match[0])
    }
    expect(referenced.size).toBeGreaterThan(0)
    expect([...referenced].filter(path => !existsSync(join(root, path)))).toEqual([])
  })

  it.each(testFiles)('%s is listed in DEVELOPMENT.md', file => {
    // A new suite is discovered by the `include` glob alone, so the guide's §10
    // table is the only place a reader learns it exists.
    expect(development).toContain(file)
  })

  it('documents the live smoke script', () => {
    expect(development).toContain('smoke.mjs')
  })
})

// --- documentation links ------------------------------------------------------

describe('documentation links', () => {
  it.each(readmes)('%s links only to README files that exist', file => {
    const missing = [...read(file).matchAll(/\]\((README[^)#]+\.md)\)/g)]
      .map(match => match[1])
      .filter(path => !existsSync(join(root, path)))
    expect(missing).toEqual([])
  })

  it.each(readmes)('%s references only images that exist', file => {
    const missing = [...read(file).matchAll(/src="((?:docs|locale)\/[^"]+)"/g)]
      .map(match => match[1])
      .filter(path => !existsSync(join(root, path)))
    expect(missing).toEqual([])
  })
})

// --- the CI workflow ----------------------------------------------------------

describe('the CI workflow', () => {
  it('ships a workflow file', () => {
    expect(existsSync(join(root, workflowPath))).toBe(true)
  })

  it('triggers on a push to main', () => {
    expect(workflow).toMatch(/push:/)
    expect(workflow).toMatch(/branches:\s*\[\s*main\s*\]/)
  })

  it('runs the offline suites through `npm run check`', () => {
    expect(workflow).toContain('npm run check')
  })

  it('verifies what npm would publish', () => {
    expect(workflow).toContain('npm pack --dry-run')
  })

  it('runs without a credential or a live call', () => {
    // CI proves the plugin works, not that the gateway answers: a secret on a
    // pull request would spend credits and be readable by forks. The workflow
    // may name the smoke script in prose; it must not invoke it.
    expect(workflow).not.toMatch(/HKU_TEST_KEY/)
    expect(workflow).not.toMatch(/secrets\./)
    expect(workflow).not.toMatch(/node\s+scripts\/smoke\.mjs/)
  })
})

// --- the module graph ---------------------------------------------------------

describe('the module graph', () => {
  it('keeps the browser half out of the Host entry', () => {
    expect([...reachable]).not.toContain(pathKey(join(root, 'client.js')))
  })

  it('reaches every lib module from index.js', () => {
    expect(libFiles.filter(path => !reachable.has(pathKey(join(root, path))))).toEqual([])
  })
})
