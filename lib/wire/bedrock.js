/**
 * AWS Bedrock Chat Completions, as served by
 * `https://api.hku.hk/bedrock/model/{deployment-id}/chat/completions`.
 *
 * The gateway puts the deployment in the path and answers an ordinary OpenAI
 * `chat.completion.chunk` stream, so the request body and the reply parser are
 * the Chat Completions ones. Two fields are trimmed for this façade:
 *
 * - `stop` makes the policy answer `500 Internal server error` before the model
 *   is reached (verified against every shipped Qwen deployment), so stop
 *   sequences are dropped rather than forwarded;
 * - `stream_options` is undocumented here and unnecessary: the gateway already
 *   reports usage in the final chunk, so a body carries only documented fields.
 *
 * Streaming, tool calls and usage work, which is why this is a route of its own
 * rather than a wrapper around `hku-chat`: only the URL and those two fields
 * differ, and keeping them in one module makes the divergence explicit.
 */

import { buildChatBody, parseChatStream } from './chat.js'

/** Build the body for the Bedrock façade: Chat Completions minus its quirks. */
export function buildBedrockBody(context) {
  const body = buildChatBody(context)
  delete body.stop
  delete body.stream_options
  return body
}

/** The façade streams Chat Completions chunks; delegate to the shared parser. */
export function parseBedrockStream(body, meta) {
  return parseChatStream(body, meta)
}
