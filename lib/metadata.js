/**
 * Route/model metadata in the vocabulary the LLM seam expects.
 */

import { EFFORT_LABEL, effortOrder } from './models.js'

/** Detached `LlmModelInfo` for one configured model. */
export function toModelInfo(routeId, model) {
  return {
    provider: routeId,
    id: model.id,
    name: model.name,
    inputModalities: model.input,
  }
}

/** Detached `LlmResolvedModelInfo` for one configured model. */
export function toResolvedModelInfo(routeId, model) {
  const efforts = effortOrder(Object.keys(model.reasoningEfforts || {})).map(id => ({
    id,
    name: EFFORT_LABEL[id] || id,
  }))

  const info = {
    provider: routeId,
    id: model.id,
    name: model.name,
    context: { contextWindow: model.contextWindow },
    defaultMaxTokens: model.maxTokens,
    inputModalities: model.input,
  }

  if (efforts.length) {
    info.reasoning = { efforts }
    if (model.defaultReasoningEffort && efforts.some(effort => effort.id === model.defaultReasoningEffort)) {
      info.reasoning.defaultEffort = model.defaultReasoningEffort
    }
  }

  return info
}

/**
 * Translate a requested level into the exact string this route sends.
 * `undefined` means "send nothing", which leaves the gateway default in effect.
 */
export function resolveEffortWire(model, effortId) {
  if (!effortId) return undefined
  const map = model.reasoningEfforts || {}
  if (Object.prototype.hasOwnProperty.call(map, effortId)) return map[effortId] || undefined
  if (Object.values(map).includes(effortId)) return effortId
  return undefined
}
