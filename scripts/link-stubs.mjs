#!/usr/bin/env node
/**
 * Mount or unmount the development stubs of the Host packages.
 *
 * The plugin declares `@deepseek-ai/dsh-llm` and `@deepseek-ai/dsh-tools` as
 * peer dependencies: at runtime DeepSeek Harness provides them, and `.npmrc`
 * deliberately keeps pnpm from installing copies. That means a bare checkout
 * cannot resolve them, and every offline suite fails with
 * `ERR_MODULE_NOT_FOUND`.
 *
 * This script links `dev/host-stubs/<pkg>` into `node_modules/<pkg>` so the
 * suites run without a Host install. It never replaces a package that is not
 * one of our stubs, so running it inside a profile that provides the real
 * packages is a no-op.
 *
 *   node scripts/link-stubs.mjs            # link, report
 *   node scripts/link-stubs.mjs --quiet    # link, stay silent unless something failed
 *   node scripts/link-stubs.mjs --unlink   # remove the stubs again
 *
 * IMPORTANT: while these links exist, the plugin resolves the *stub* packages
 * instead of the ones DeepSeek Harness provides. That is fine for the offline
 * suites and wrong for a live install, so run `--unlink` before installing this
 * directory as a bundle.
 *
 * Windows note: a junction is a directory reparse point, so `lstat` reports it
 * as a plain directory and the portable `realpath` does not resolve it. Both
 * are handled explicitly here: `realpathSync.native` resolves the target, and
 * `rmdir` removes the junction without touching the stub it points at.
 */

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const stubRoot = join(root, 'dev', 'host-stubs')
const installRoot = join(root, 'node_modules')
const quiet = process.argv.includes('--quiet')
const unlink = process.argv.includes('--unlink')

const STUB_VERSION = '0.0.0-dev-stub'

/** Native real path; unlike `realpath`, it resolves Windows junctions. */
function nativePath(target) {
  try {
    return realpathSync.native(target)
  } catch {
    return undefined
  }
}

function samePath(a, b) {
  const left = resolve(a)
  const right = resolve(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

function contains(parent, candidate) {
  const rest = relative(parent, candidate)
  return rest !== '' && !rest.startsWith('..') && !isAbsolute(rest)
}

/**
 * Describe a destination without following anything that is not ours.
 * States: absent, broken-link, link, junction, directory.
 */
function inspect(target) {
  let stats
  try {
    stats = lstatSync(target)
  } catch {
    return { state: 'absent' }
  }

  const realPath = nativePath(target)
  if (!realPath) return { state: 'broken-link' }
  if (stats.isSymbolicLink()) return { state: 'link', realPath }
  if (!samePath(realPath, target)) return { state: 'junction', realPath }
  return { state: 'directory', realPath }
}

/** A copied or linked stub is identifiable by its version marker. */
function isOurStub(path) {
  try {
    const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
    return manifest.version === STUB_VERSION
  } catch {
    return false
  }
}

function link(source, destination) {
  mkdirSync(dirname(destination), { recursive: true })
  try {
    symlinkSync(source, destination, process.platform === 'win32' ? 'junction' : 'dir')
    return 'linked'
  } catch (error) {
    // Junctions normally work without elevation, but a locked-down filesystem
    // can still refuse them; a copy keeps the suites runnable either way.
    try {
      cpSync(source, destination, { recursive: true })
      return `copied (${error.code || error.message})`
    } catch (copyError) {
      throw new Error(`could not link or copy ${source} -> ${destination}: ${copyError.message}`)
    }
  }
}

/** Remove one mount point without ever walking through it. */
function unlinkOne(destination, state) {
  if (state === 'junction') {
    // rmdir removes the reparse point itself; a recursive remove could walk
    // into the stub tree and delete the sources.
    rmdirSync(destination)
  } else {
    rmSync(destination, { force: true })
  }
}

if (!existsSync(stubRoot)) {
  console.error(`link-stubs: ${stubRoot} is missing; nothing to mount`)
  process.exit(1)
}

const stubs = readdirSync(stubRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => {
    const directory = join(stubRoot, entry.name)
    const manifestPath = join(directory, 'package.json')
    if (!existsSync(manifestPath)) throw new Error(`${directory} has no package.json`)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (!manifest.name) throw new Error(`${manifestPath} has no name field`)
    return { name: manifest.name, source: directory, realSource: nativePath(directory) }
  })

const problems = []
const results = []

for (const stub of stubs) {
  const destination = join(installRoot, ...stub.name.split('/'))
  const existing = inspect(destination)
  let action

  if (unlink) {
    const pointsAtStub =
      (existing.state === 'link' || existing.state === 'junction') &&
      existing.realPath &&
      (samePath(existing.realPath, stub.realSource) || contains(stubRoot, existing.realPath))

    if (pointsAtStub) {
      unlinkOne(destination, existing.state)
      action = 'removed link'
    } else if (existing.state === 'directory' && isOurStub(destination)) {
      rmSync(destination, { recursive: true, force: true })
      action = 'removed copy'
    } else if (existing.state === 'absent') {
      action = 'nothing to remove'
    } else {
      action = 'left alone (not our stub)'
    }

    results.push({ name: stub.name, action })
    continue
  }

  if (existing.state === 'absent' || existing.state === 'broken-link') {
    if (existing.state === 'broken-link') unlinkOne(destination, existing.state)
    action = link(stub.source, destination)
  } else if (existing.state === 'link' || existing.state === 'junction') {
    const ours =
      existing.realPath &&
      (samePath(existing.realPath, stub.realSource) || contains(stubRoot, existing.realPath))
    action = ours ? 'already linked' : `skipped (links elsewhere: ${existing.realPath})`
    if (!ours) problems.push(`${stub.name} is linked outside this repo; leaving it alone`)
  } else if (isOurStub(destination)) {
    action = 'already present'
  } else {
    action = 'skipped (a real package is installed)'
    if (!quiet) problems.push(`${stub.name} is a real install; the stubs were not needed`)
  }

  results.push({ name: stub.name, action })
}

if (!quiet) {
  for (const result of results) console.log(`  ${result.action.padEnd(42)} ${result.name}`)
  if (unlink) {
    const removed = results.filter(result => result.action.startsWith('removed'))
    console.log(`removed ${removed.length} host stub(s); the plugin resolves the Host packages again`)
  } else {
    const mounted = results.filter(result => result.action.startsWith('linked') || result.action.startsWith('copied'))
    if (mounted.length) {
      console.log(`mounted ${mounted.length} host stub(s) into ${installRoot.split(sep).join('/')}`)
      console.log('run with --unlink before installing this directory as a bundle')
    }
  }
}

const fatal = problems.filter(problem => !problem.includes('real install'))
if (fatal.length) {
  console.error('link-stubs:')
  for (const problem of fatal) console.error(`  - ${problem}`)
  process.exit(1)
}
