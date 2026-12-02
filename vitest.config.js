/**
 * Vitest configuration for the offline suites.
 *
 * Every suite drives `lib/` (or the plugin entry point) directly, and the Host
 * peers come from `dev/host-stubs` through `npm run stubs`, so a run needs no
 * network, no credential and no DeepSeek Harness install. `test/client.test.js`
 * fakes the browser globals it needs, which is why the environment stays `node`
 * and no jsdom is involved.
 */

import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    environment: 'node',
    // Worker threads rather than forked processes: nothing here needs process
    // isolation, threads start faster, and `fork` is unavailable in some
    // sandboxes and restricted containers.
    pool: 'threads',
    // A leaked `globalThis.fetch`, `window` or `__ModuleLoader__` would let the
    // next file prove the wrong thing, so each file gets its own context.
    isolate: true,
    clearMocks: true,
    reporters: ['default'],
  },
})
