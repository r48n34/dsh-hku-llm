/**
 * Development stub for `@deepseek-ai/dsh-tools`.
 *
 * The real `defineTool` validates and wraps a tool definition for the Host
 * registry. The plugin only relies on it being the identity for a plain
 * definition object (`name`, `description`, `parameters`, `output`, `execute`),
 * which is exactly what the suites assert against.
 */

export const defineTool = definition => definition
