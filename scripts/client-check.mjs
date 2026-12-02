/**
 * Offline check for the Client half.
 *
 * Loads `client.js` the way the browser module table does, runs the factory
 * with a React stub, verifies the settings-section registration, drives the
 * controller against a fake Remote surface, and renders the initial state.
 */

const problems = []
const check = (condition, message) => {
  if (!condition) problems.push(message)
}

let spec
globalThis.window = {
  __ModuleLoader__: {
    load(candidate) {
      spec = candidate
    },
  },
}

// Minimal hook runtime: state, refs and deferred effects, enough to render the
// section twice and drive a controlled input.
const store = { states: [], refs: [], index: 0, effects: [] }
const React = {
  createElement(type, props, ...children) {
    return { type, props: props || {}, children }
  },
  useState(initial) {
    const index = store.index++
    if (!(index in store.states)) store.states[index] = typeof initial === 'function' ? initial() : initial
    const set = next => {
      store.states[index] = typeof next === 'function' ? next(store.states[index]) : next
    }
    return [store.states[index], set]
  },
  useCallback(fn) {
    return fn
  },
  useEffect(fn) {
    store.effects.push(fn)
  },
  useRef(initial) {
    const index = store.index++
    if (!(index in store.refs)) store.refs[index] = { current: initial }
    return store.refs[index]
  },
}

function renderSection(Component, props) {
  store.index = 0
  store.effects = []
  const tree = Component(props)
  const effects = store.effects
  store.effects = []
  for (const effect of effects) effect()
  return tree
}

function collectInputs(tree, out = []) {
  if (!tree || typeof tree !== 'object') return out
  if (Array.isArray(tree)) {
    for (const node of tree) collectInputs(node, out)
    return out
  }
  if (tree.type === 'input') out.push(tree)
  for (const child of tree.children || []) collectInputs(child, out)
  return out
}

function collectButtons(tree, out = []) {
  if (!tree || typeof tree !== 'object') return out
  if (Array.isArray(tree)) {
    for (const node of tree) collectButtons(node, out)
    return out
  }
  if (tree.type === 'button') out.push(tree)
  for (const child of tree.children || []) collectButtons(child, out)
  return out
}

function collectNodes(tree, out = []) {
  if (!tree || typeof tree !== 'object') return out
  if (Array.isArray(tree)) {
    for (const node of tree) collectNodes(node, out)
    return out
  }
  out.push(tree)
  for (const child of tree.children || []) collectNodes(child, out)
  return out
}

const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
}

await import('../client.js')

check(Boolean(spec), 'client.js did not call window.__ModuleLoader__.load')
check(spec?.id === 'dsh-hku-llm', `module id is ${spec?.id}`)

const moduleExports = spec.factory(specifier => {
  check(specifier === 'react', `factory required unexpected module ${specifier}`)
  return React
})

check(typeof moduleExports.apply === 'function', 'client module has no apply()')
check(Array.isArray(moduleExports.inject), 'client module has no inject list')

// --- fake Host + Remote surface -------------------------------------------

const calls = { updates: [], credentials: [] }

/** The stored user layer the page reads; tests swap it to model a damaged profile. */
const fixtureValue = {
  enabled: true,
  providers: {
    'hku-chat': {
      displayName: 'HKU Chat',
      api: 'openai-completions',
      baseURL: 'https://api.hku.hk/deepseek/models',
      apiKeyEnv: 'HKU_TEST_REF',
      apiKeyEnvs: ['HKU_TEST_REF_2'],
      models: [
        {
          id: 'model-a',
          name: 'Model A',
          enabled: true,
          contextWindow: 128000,
          maxTokens: 16000,
          input: ['text'],
          reasoningEfforts: { low: 'low' },
          defaultReasoningEffort: 'low',
        },
        {
          id: 'model-b',
          name: 'Model B',
          enabled: false,
          contextWindow: 128000,
          maxTokens: 16000,
          input: ['text'],
        },
      ],
    },
  },
}

let namespaceValue = fixtureValue

const remote = {
  settings: {
    describe: async () => ({
      ok: true,
      value: {
        writable: true,
        hasDocument: true,
        namespaces: [{ ns: 'hku-llm', revision: 7, value: namespaceValue }],
      },
    }),
    update: async (ns, patch, revision) => {
      calls.updates.push({ ns, patch, revision })
      // Apply the patch the way the profile does, so a reload after a write sees it.
      if (typeof patch.enabled === 'boolean') namespaceValue = { ...namespaceValue, enabled: patch.enabled }
      if (patch.providers) {
        const providers = { ...(namespaceValue.providers || {}) }
        for (const [id, change] of Object.entries(patch.providers)) {
          providers[id] = { ...(providers[id] || {}), ...change }
        }
        namespaceValue = { ...namespaceValue, providers }
      }
      return { ok: true, value: { ns, revision: (revision || 0) + 1, value: {} } }
    },
  },
  credentials: {
    describe: async refs => ({
      ok: true,
      value: Object.fromEntries(refs.map(ref => [ref, { configured: true, source: 'stored' }])),
    }),
    set: async (ref, value) => {
      calls.credentials.push(['set', ref, value.length])
      return { ok: true, value: undefined }
    },
    unset: async ref => {
      calls.credentials.push(['unset', ref])
      return { ok: true, value: undefined }
    },
  },
}

let registered
const ctx = {
  // Optional access is the supported path: `get` answers the container.
  get(name) {
    return name === 'remote' ? remote : undefined
  },
  locale: { getLocale: () => ({ active: 'en' }) },
  slots: {
    inject(key, factory) {
      check(key === 'settings.section', `injected into ${key}`)
      factory()
    },
    register(options, Component) {
      registered = { options, Component }
      return () => {}
    },
  },
}

// The guarded property must never be touched: reading it produced
// `cannot get property "remote" without inject` in the running page.
Object.defineProperty(ctx, 'remote', {
  get() {
    problems.push('the page read the guarded ctx.remote property instead of ctx.get("remote")')
    throw new Error('cannot get property "remote" without inject')
  },
})

moduleExports.apply(ctx)

check(Boolean(registered), 'apply did not register a settings section')
check(registered?.options.name === 'settings.section', `slot is ${registered?.options.name}`)
check(registered?.options.id === 'hku-llm', `section id is ${registered?.options.id}`)
check(typeof registered?.options.order === 'number', 'section has no order')
check(registered?.options.label?.() === 'HKU GenAI', `nav label is ${registered?.options.label?.()}`)
check(typeof registered?.Component === 'function', 'no section component')

const injected = registered?.options.inject?.()
check(Boolean(injected?.controller), 'inject did not provide a controller')
check(injected?.t('nav') === 'HKU GenAI', 'translate failed for nav')
check(
  injected?.t('keyHint', { ref: 'HKU_TEST_REF' }).includes('HKU_TEST_REF'),
  'translate did not interpolate the reference',
)
check(injected?.t('modelCount', { enabled: 1, total: 2 }).includes('1'), 'translate did not interpolate the model count')

// --- controller against the fake Remote ------------------------------------

const snapshot = await injected.controller.load()
check(snapshot.available === true, 'load reported unavailable')
check(snapshot.enabled === true, 'load lost the enabled flag')
check(snapshot.routes.length === 1, `load returned ${snapshot.routes.length} routes`)
check(snapshot.keys.length === 2, `load returned ${snapshot.keys.length} key slots`)
check(snapshot.keys.every(entry => entry.configured), 'load lost the credential state')
check(snapshot.routes[0].models.length === 2, 'load lost the model list')
check(snapshot.routes[0].models[1].enabled === false, 'load lost the per-model enabled flag')
check(snapshot.routes[0].models[0].label === 'Model A', 'load lost the model label')
check(snapshot.routes[0].extraRefs.join(',') === 'HKU_TEST_REF_2', 'load lost the extra key references')
check(snapshot.keys[1].removable === true, 'an extra key slot is not removable')

// Captured before the write tests adopt new state, so the summary reports the fixture
// the page was opened with rather than whatever the last save left behind.
const fixtureModels = snapshot.routes[0].models
  .map(model => `${model.id}${model.enabled ? '' : ' (off)'}`)
  .join(', ')
const fixtureKeys = snapshot.keys.map(entry => entry.ref).join(', ')

/** Draft a model row the way the page holds it: strings for the inputs. */
const modelDraft = (model, patch = {}) => ({
  id: model.id,
  name: model.name,
  contextWindow: String(model.raw.contextWindow),
  maxTokens: String(model.raw.maxTokens),
  input: [...model.raw.input],
  reasoning: Object.entries(model.raw.reasoningEfforts || {})
    .map(([level, wire]) => (wire === level ? level : `${level}=${wire}`))
    .join(', '),
  defaultEffort: model.raw.defaultReasoningEffort,
  enabled: model.enabled,
  raw: model.raw,
  ...patch,
})

const desiredState = (options = {}) => ({
  enabled: options.enabled === undefined ? true : options.enabled,
  routes: {
    'hku-chat': {
      displayName: options.displayName === undefined ? snapshot.routes[0].displayName : options.displayName,
      baseURL: 'https://api.hku.hk/deepseek/models',
      models: options.models || snapshot.routes[0].models.map(model => modelDraft(model)),
      extraRefs: options.extraRefs || ['HKU_TEST_REF_2'],
    },
  },
})

// An untouched page must not restate anything into the user layer.
const untouched = await injected.controller.save(desiredState())
check(untouched === false, 'an unchanged save reported a write')
check(calls.updates.length === 0, 'an unchanged save still wrote to settings')

// Rename a model, retune it, add one and remove another in a single save.
const editedModels = snapshot.routes[0].models.map(model => modelDraft(model))
editedModels[0] = {
  ...editedModels[0],
  name: 'Model A (renamed)',
  contextWindow: '200000',
  reasoning: 'low, high=max',
  defaultEffort: 'high',
}
editedModels.push({
  id: 'model-c',
  name: 'Model C',
  contextWindow: '64000',
  maxTokens: '8000',
  input: ['text', 'image'],
  reasoning: '',
  defaultEffort: '',
  enabled: true,
  raw: {},
})
const keptModels = editedModels.filter(model => model.id !== 'model-b')

const changed = await injected.controller.save(
  desiredState({ displayName: 'HKU Chat (renamed)', models: keptModels }),
)
check(changed === true, 'an edited catalogue did not report a write')

const editedPatch = calls.updates.at(-1)?.patch || {}
const routePatch = editedPatch.providers?.['hku-chat'] || {}
check(routePatch.displayName === 'HKU Chat (renamed)', `displayName patch was ${JSON.stringify(routePatch.displayName)}`)

const modelsValue = routePatch.models
check(Array.isArray(modelsValue), 'an edited catalogue did not write the models array')
check(modelsValue?.length === 2, `the models array has ${modelsValue?.length} entries`)
const modelA = modelsValue?.find(model => model.id === 'model-a')
const modelC = modelsValue?.find(model => model.id === 'model-c')
check(modelA?.name === 'Model A (renamed)', `the renamed model is ${JSON.stringify(modelA?.name)}`)
check(modelA?.contextWindow === 200000, `the context window is ${JSON.stringify(modelA?.contextWindow)}`)
check(modelA?.reasoningEfforts?.high === 'max', 'the custom reasoning wire value was not written')
check(modelA?.defaultReasoningEffort === 'high', 'the default reasoning level was not written')
check(modelC?.input.join(',') === 'text,image', 'the added model lost its input modalities')
check(!modelsValue?.some(model => model.id === 'model-b'), 'the removed model is still in the array')

// A second save against the adopted state patches only the key slots, so the
// profile never restates fields the user did not touch.
await injected.controller.save(desiredState({ extraRefs: ['HKU_TEST_REF_2', 'HKU_TEST_REF_3'] }))
const keyPatch = calls.updates.at(-1)?.patch || {}
const keyRoutePatch = keyPatch.providers?.['hku-chat'] || {}
check(Object.keys(keyRoutePatch).join(',') === 'apiKeyEnvs', `a key change patched ${Object.keys(keyRoutePatch).join(',')}`)
check(
  keyRoutePatch.apiKeyEnvs?.join(',') === 'HKU_TEST_REF_2,HKU_TEST_REF_3',
  `apiKeyEnvs patch was ${JSON.stringify(keyRoutePatch.apiKeyEnvs)}`,
)

// No change means no write at all.
const before = calls.updates.length
const unchangedAgain = await injected.controller.save(
  desiredState({ extraRefs: ['HKU_TEST_REF_2', 'HKU_TEST_REF_3'] }),
)
check(unchangedAgain === false, 'an unchanged save reported a write')
check(calls.updates.length === before, 'an unchanged save still wrote to settings')

// A blank capacity falls back to the documented default for that id, not to a fixed floor:
// clearing the field on a 1M model must not silently drop it to 128k.
const blankSave = await injected.controller.save(
  desiredState({
    models: [
      {
        id: 'gpt-5.4',
        name: 'GPT-5.4',
        contextWindow: '',
        maxTokens: '',
        input: ['text'],
        reasoning: '',
        defaultEffort: '',
        enabled: true,
        raw: {},
      },
    ],
  }),
)
check(blankSave === true, 'clearing a capacity did not report a write')
const blankModel = (calls.updates.at(-1)?.patch?.providers?.['hku-chat']?.models || []).find(
  model => model.id === 'gpt-5.4',
)
check(blankModel?.contextWindow === 1048576, `a blank context window was saved as ${blankModel?.contextWindow}`)
check(blankModel?.maxTokens === 16000, `a blank output cap was saved as ${blankModel?.maxTokens}`)

// A stored route object that lost its endpoint, protocol and label — what a settings write
// that replaced the route instead of merging it leaves behind — is hydrated for display and
// written back on the next save, instead of rendering an empty endpoint forever.
namespaceValue = {
  enabled: true,
  providers: { 'hku-gemini': { models: [{ id: 'gemini-4-carbon', enabled: true }] } },
}

const damaged = await injected.controller.load()
const damagedRoute = damaged.routes[0]
check(damagedRoute?.id === 'hku-gemini', `the damaged profile loaded ${damagedRoute?.id}`)
check(
  damagedRoute?.baseURL === 'https://api.hku.hk/vertexai-gemini',
  `the damaged profile shows endpoint ${JSON.stringify(damagedRoute?.baseURL)}`,
)
check(damagedRoute?.api === 'gemini-completions', `the damaged profile speaks ${JSON.stringify(damagedRoute?.api)}`)
check(
  damagedRoute?.displayName === 'HKU Gemini (Chat Completions)',
  `the damaged profile is labelled ${JSON.stringify(damagedRoute?.displayName)}`,
)
check(damagedRoute?.keyRefs.join(',') === 'HKU_OPENAI_API_KEY', `the damaged profile has keys ${damagedRoute?.keyRefs?.join(',')}`)

const repaired = await injected.controller.save({
  enabled: true,
  routes: {
    'hku-gemini': {
      displayName: damagedRoute.displayName,
      baseURL: damagedRoute.baseURL,
      api: damagedRoute.api,
      apiKeyEnv: damagedRoute.apiKeyEnv,
      models: damagedRoute.models.map(model => ({
        id: model.id,
        contextWindow: String(model.raw.contextWindow),
        maxTokens: String(model.raw.maxTokens),
        input: [...model.raw.input],
        enabled: model.enabled,
        raw: model.raw,
      })),
      extraRefs: [],
    },
  },
})
check(repaired === true, 'a damaged route was not repaired on save')
const repairedPatch = calls.updates.at(-1)?.patch?.providers?.['hku-gemini'] || {}
check(
  repairedPatch.baseURL === 'https://api.hku.hk/vertexai-gemini',
  `the repair did not write the endpoint: ${JSON.stringify(repairedPatch.baseURL)}`,
)
check(repairedPatch.api === 'gemini-completions', `the repair did not write the protocol: ${JSON.stringify(repairedPatch.api)}`)
check(
  repairedPatch.apiKeyEnv === 'HKU_OPENAI_API_KEY',
  `the repair did not write the credential reference: ${JSON.stringify(repairedPatch.apiKeyEnv)}`,
)
check(
  repairedPatch.displayName === 'HKU Gemini (Chat Completions)',
  `the repair did not write the label: ${JSON.stringify(repairedPatch.displayName)}`,
)

// Back to a healthy profile for the rendered-page tests.
namespaceValue = fixtureValue
await injected.controller.load()

await injected.controller.setKey('HKU_TEST_REF', 'secret-value')
await injected.controller.clearKey('HKU_TEST_REF')
check(calls.credentials[0]?.[0] === 'set' && calls.credentials[0]?.[1] === 'HKU_TEST_REF', 'setKey did not store the key')
check(calls.credentials[0]?.[2] === 'secret-value'.length, 'setKey sent the wrong value')
check(calls.credentials[1]?.[0] === 'unset', 'clearKey did not clear the key')

// --- rendered section --------------------------------------------------------

const first = renderSection(registered.Component, { controller: injected.controller, t: injected.t })
check(Boolean(first), 'component rendered nothing')
await settle()

const loaded = renderSection(registered.Component, { controller: injected.controller, t: injected.t })
const inputs = collectInputs(loaded)
const checkboxes = inputs.filter(input => input.props.type === 'checkbox')
check(checkboxes.length >= 3, `expected the enable and model checkboxes, got ${checkboxes.length}`)

const routeName = inputs.find(input => input.props.id === 'hku-name-hku-chat')
check(Boolean(routeName), 'the route name input is missing')
check(routeName?.props.value === 'HKU Chat', `the route name value is ${JSON.stringify(routeName?.props.value)}`)

// The protocol chip shows a readable label and keeps the stored value as its title,
// so a route speaking a protocol the page has never seen still renders something.
const protocolChip = collectNodes(loaded).find(node => node.props?.title === 'openai-completions')
check(Boolean(protocolChip), 'the route card has no protocol chip')
check(
  (protocolChip?.children || []).includes('Chat Completions'),
  `the protocol chip reads ${JSON.stringify(protocolChip?.children)}`,
)

const modelIds = inputs.filter(input => input.props['aria-label'] === 'Model id')
check(modelIds.length === 2, `expected two model id inputs, got ${modelIds.length}`)
const modelNames = inputs.filter(input => input.props['aria-label'] === 'Label')
check(modelNames.length === 2, `expected two model label inputs, got ${modelNames.length}`)

const modelB = inputs.find(input => input.props.value === undefined && input.props.checked === false)
check(Boolean(modelB), 'the disabled model did not render unchecked')

// A checkbox click is a write on its own: no Save changes step, one settings update.
const updatesBeforeToggle = calls.updates.length
if (modelB) modelB.props.onChange({ target: { checked: true } })
for (let tick = 0; tick < 6; tick += 1) await new Promise(resolve => setTimeout(resolve, 0))

check(
  calls.updates.length === updatesBeforeToggle + 1,
  `a checkbox click wrote ${calls.updates.length - updatesBeforeToggle} times`,
)
const togglePatch = calls.updates.at(-1)?.patch?.providers?.['hku-chat'] || {}
check(Object.keys(togglePatch).join(',') === 'models', `a checkbox click patched ${Object.keys(togglePatch).join(',')}`)
const toggledModel = (togglePatch.models || []).find(model => model.id === 'model-b')
check(toggledModel?.enabled === true, `the checkbox click persisted enabled=${JSON.stringify(toggledModel?.enabled)}`)

const toggled = collectInputs(
  renderSection(registered.Component, { controller: injected.controller, t: injected.t }),
).filter(input => input.props.type === 'checkbox')
check(toggled.some(input => input.props.checked === false) === false, 'toggling a model did not re-render it as checked')

// Editing an id keeps it in the draft, so the next save writes the new id.
const idInput = collectInputs(
  renderSection(registered.Component, { controller: injected.controller, t: injected.t }),
).find(input => input.props['aria-label'] === 'Model id' && input.props.value === 'model-a')
check(Boolean(idInput), 'the first model id input is missing')
if (idInput) idInput.props.onChange({ target: { value: 'model-a2' } })
const editedTree = renderSection(registered.Component, { controller: injected.controller, t: injected.t })
check(
  collectInputs(editedTree).some(input => input.props['aria-label'] === 'Model id' && input.props.value === 'model-a2'),
  'a typed model id did not survive the next render',
)

// Add model appends an expanded row with the catalogue defaults.
const addModelButton = collectButtons(editedTree).find(
  button => (button.children || []).find(child => child === 'Add model') !== undefined,
)
check(Boolean(addModelButton), 'the Add model action is missing')
if (addModelButton) addModelButton.props.onClick()
const addedTree = renderSection(registered.Component, { controller: injected.controller, t: injected.t })
const addedIds = collectInputs(addedTree).filter(input => input.props['aria-label'] === 'Model id')
check(addedIds.length === 3, `Add model rendered ${addedIds.length} id inputs`)
check(
  addedIds.some(input => input.props.value === ''),
  'the added model row has no empty id input',
)
check(
  collectInputs(addedTree).some(input => input.props['aria-label'] === 'Context window'),
  'the added model row did not expand its parameters',
)

// --- documented defaults -----------------------------------------------------
// The shipped capacities are defaults, not limits: a row added here starts from the
// capacity the catalogue declares for the id being typed, and after a retune the page
// shows that documented figure with an action that restores it.

const addedRow = collectInputs(addedTree).find(
  input => input.props['aria-label'] === 'Model id' && input.props.value === '',
)
check(Boolean(addedRow), 'the added row has no empty id input to type into')
if (addedRow) addedRow.props.onChange({ target: { value: 'gpt-5.4' } })

const typedTree = renderSection(registered.Component, { controller: injected.controller, t: injected.t })
// Only the added row is expanded, so these are its two capacity inputs.
const typedContext = collectInputs(typedTree).find(input => input.props['aria-label'] === 'Context window')
const typedOutput = collectInputs(typedTree).find(input => input.props['aria-label'] === 'Max output tokens')
check(typedContext?.props.value === '1048576', `a typed gpt-5.4 row starts at context ${typedContext?.props.value}`)
check(typedOutput?.props.value === '16000', `a typed gpt-5.4 row starts at output ${typedOutput?.props.value}`)

// An id the catalogue does not ship keeps the generic floor.
const otherRow = collectInputs(typedTree).find(
  input => input.props['aria-label'] === 'Model id' && input.props.value === 'gpt-5.4',
)
if (otherRow) otherRow.props.onChange({ target: { value: 'my-gateway-model' } })
const unknownTree = renderSection(registered.Component, { controller: injected.controller, t: injected.t })
const unknownContext = collectInputs(unknownTree).find(input => input.props['aria-label'] === 'Context window')
check(unknownContext?.props.value === '128000', `an unknown id starts at context ${unknownContext?.props.value}`)

// Retuning the capacity reveals the documented figure and a restore action.
if (otherRow) otherRow.props.onChange({ target: { value: 'gpt-5.4' } })
collectInputs(renderSection(registered.Component, { controller: injected.controller, t: injected.t }))
  .find(input => input.props['aria-label'] === 'Context window')
  ?.props.onChange({ target: { value: '200000' } })

const retunedTree = renderSection(registered.Component, { controller: injected.controller, t: injected.t })
const retunedContext = collectInputs(retunedTree).find(input => input.props['aria-label'] === 'Context window')
check(retunedContext?.props.value === '200000', `the retuned context is ${retunedContext?.props.value}`)

const noteText = collectNodes(retunedTree)
  .map(node => (node.children || []).find(child => typeof child === 'string' && child.startsWith('Documented default')))
  .find(Boolean)
check(Boolean(noteText), 'a retuned model does not show its documented default')
check(
  Boolean(noteText) && noteText.includes('1048576') && noteText.includes('16000'),
  `the documented-default note reads ${JSON.stringify(noteText)}`,
)

const resetButton = collectButtons(retunedTree).find(button => (button.children || []).includes('Use default'))
check(Boolean(resetButton), 'a retuned model has no restore action')
if (resetButton) resetButton.props.onClick()

const restoredTree = renderSection(registered.Component, { controller: injected.controller, t: injected.t })
const restoredContext = collectInputs(restoredTree).find(input => input.props['aria-label'] === 'Context window')
const restoredOutput = collectInputs(restoredTree).find(input => input.props['aria-label'] === 'Max output tokens')
check(restoredContext?.props.value === '1048576', `restoring left the context at ${restoredContext?.props.value}`)
check(restoredOutput?.props.value === '16000', `restoring left the output at ${restoredOutput?.props.value}`)
check(
  !collectButtons(restoredTree).some(button => (button.children || []).includes('Use default')),
  'the restore action is still offered after restoring the default',
)

// --- the endpoint lock -------------------------------------------------------
// Every endpoint stays visible, but read-only until its lock icon is clicked.

const renderPage = () => renderSection(registered.Component, { controller: injected.controller, t: injected.t })
const endpointOf = tree => collectInputs(tree).find(input => input.props.id === 'hku-base-hku-chat')
const lockButtonOf = (tree, label) => collectButtons(tree).find(button => button.props['aria-label'] === label)

const lockedTree = renderPage()
const lockedEndpoint = endpointOf(lockedTree)
check(Boolean(lockedEndpoint), 'the endpoint input is missing')
check(lockedEndpoint?.props.readOnly === true, 'the endpoint is editable before unlocking')
check(
  lockedEndpoint?.props.value === 'https://api.hku.hk/deepseek/models',
  `the endpoint reads ${JSON.stringify(lockedEndpoint?.props.value)}`,
)
check(Boolean(lockButtonOf(lockedTree, 'Unlock endpoint')), 'the unlock action is missing')

const unlock = lockButtonOf(lockedTree, 'Unlock endpoint')
if (unlock) unlock.props.onClick()
const openTree = renderPage()
const openEndpoint = endpointOf(openTree)
check(openEndpoint?.props.readOnly === false, 'unlocking left the endpoint read-only')
check(Boolean(lockButtonOf(openTree, 'Lock endpoint')), 'the lock action is missing after unlocking')
check(
  collectNodes(openTree).some(node => (node.children || []).includes('Editing — the new endpoint is stored with the next save.')),
  'the unlocked hint is missing',
)

// Re-locking discards the unsaved edit: the lock protects the stored endpoint.
if (openEndpoint) openEndpoint.props.onChange({ target: { value: 'https://example.invalid/v1' } })
const typedEndpoint = endpointOf(renderPage())
check(
  typedEndpoint?.props.value === 'https://example.invalid/v1',
  `typing an endpoint left the draft at ${JSON.stringify(typedEndpoint?.props.value)}`,
)
const relock = lockButtonOf(renderPage(), 'Lock endpoint')
if (relock) relock.props.onClick()
const relockedTree = renderPage()
const relockedEndpoint = endpointOf(relockedTree)
check(relockedEndpoint?.props.readOnly === true, 're-locking left the endpoint editable')
check(
  relockedEndpoint?.props.value === 'https://api.hku.hk/deepseek/models',
  `re-locking kept ${JSON.stringify(relockedEndpoint?.props.value)}`,
)

const buttons = collectButtons(loaded)
  .map(button => (button.children || []).find(child => typeof child === 'string'))
  .filter(Boolean)
check(buttons.includes('Add key'), `key actions missing from the page: ${buttons.join(', ')}`)
check(buttons.includes('Add model'), `model actions missing from the page: ${buttons.join(', ')}`)
check(buttons.includes('Remove'), `a model remove action is missing from the page: ${buttons.join(', ')}`)
check(buttons.includes('Save changes'), `save action missing from the page: ${buttons.join(', ')}`)

if (problems.length) {
  console.error('client check failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log('client check passed')
console.log('  slot:      settings.section')
console.log(`  section:   ${registered.options.id} (order ${registered.options.order})`)
console.log(`  keys:      ${fixtureKeys}`)
console.log(`  models:    ${fixtureModels}`)
console.log(`  updates:   ${calls.updates.length}, credential writes: ${calls.credentials.length}`)
