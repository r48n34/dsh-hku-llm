/**
 * Development stub for `@deepseek-ai/dsh-llm`.
 *
 * The real package ships inside DeepSeek Harness. `scripts/link-stubs.mjs`
 * mounts this copy as `node_modules/@deepseek-ai/dsh-llm` so the offline suites
 * run in a bare checkout, without a Host install and without a network.
 *
 * Only the surface the plugin uses is modelled: subclassing `LlmAdapter` and
 * throwing `LlmError(message, code)` with a stable `code`. Anything the plugin
 * expects from the seam beyond that is asserted by the suites themselves, so a
 * change to the real seam must be mirrored here — this file is documentation of
 * the contract, not a replacement for it.
 */

export class LlmAdapter {}

export class LlmError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'LlmError'
    this.code = code
  }
}

export const assertUsableApiKey = key => {
  if (typeof key !== 'string' || !key.trim()) throw new LlmError('empty API key', 'MISSING_CREDENTIAL')
  return key
}
