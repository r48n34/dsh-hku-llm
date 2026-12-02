/**
 * `client.js` — the browser half of the plugin.
 *
 * The module imports nothing: it hands its factory to the page's
 * `window.__ModuleLoader__` and receives React from the module table. This
 * suite fakes that table, runs the factory against a hook stub, and drives the
 * controller through a fake Remote surface — the same surface the settings host
 * provides, including the guarded `ctx.remote` property that must never be read.
 *
 * `client.js` is evaluated once, while the globals it reads at load time exist.
 * Every test then builds its own world — a fresh factory call, Remote and React
 * store — and renders the registered section as many times as its behaviour
 * needs, so no assertion depends on another test's page.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// The module spec `client.js` hands the page. It is captured while the module
// evaluates, so the global table has to exist before the import, which is why
// the import is dynamic rather than static.
let spec

beforeAll(async () => {
  vi.stubGlobal('window', {
    __ModuleLoader__: {
      load(candidate) {
        spec = candidate
      },
    },
  })
  await import('../client.js')
})

afterAll(() => {
  vi.unstubAllGlobals()
})

const NAMESPACE = 'hku-llm'

const ENDPOINT = 'https://api.hku.hk/deepseek/models'

/** The stored user layer the page reads. */
const FIXTURE_VALUE = {
  enabled: true,
  providers: {
    'hku-chat': {
      displayName: 'HKU Chat',
      api: 'openai-completions',
      baseURL: ENDPOINT,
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

/**
 * A stored route object that lost its endpoint, protocol, label and key
 * reference — what a settings write that replaced the route instead of merging
 * it leaves behind.
 */
const DAMAGED_VALUE = {
  enabled: true,
  providers: { 'hku-gemini': { models: [{ id: 'gemini-4-carbon', enabled: true }] } },
}

/** A profile that already stores the AWS Bedrock route the catalogue ships. */
const QWEN_VALUE = {
  enabled: true,
  providers: {
    'hku-qwen': {
      displayName: 'HKU Qwen (Chat Completions)',
      api: 'bedrock-completions',
      baseURL: 'https://api.hku.hk/bedrock',
      apiKeyEnv: 'HKU_OPENAI_API_KEY',
      models: [
        {
          id: 'qwen3-32b',
          name: 'Qwen3 32B',
          enabled: true,
          contextWindow: 32768,
          maxTokens: 8192,
          input: ['text'],
        },
      ],
    },
  },
}

const EXTRA_KEY_REFS = ['HKU_TEST_REF_2', 'HKU_TEST_REF_3']

/**
 * Minimal hook runtime: state, refs and deferred effects, enough to render the
 * section twice and drive a controlled input. Each world gets its own store, so
 * a promise a finished test left pending cannot write into the next test's page.
 */
function createReactStub() {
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

  return { React, store }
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

const inputsByLabel = (tree, label) => collectInputs(tree).filter(input => input.props['aria-label'] === label)
const inputByLabel = (tree, label) => collectInputs(tree).find(input => input.props['aria-label'] === label)
const inputById = (tree, id) => collectInputs(tree).find(input => input.props.id === id)
const inputWithValue = (tree, label, value) =>
  collectInputs(tree).find(input => input.props['aria-label'] === label && input.props.value === value)
const buttonByLabel = (tree, label) => collectButtons(tree).find(button => button.props['aria-label'] === label)
const buttonByText = (tree, text) => collectButtons(tree).find(button => (button.children || []).includes(text))
const stringsIn = tree =>
  collectNodes(tree)
    .flatMap(node => node.children || [])
    .filter(child => typeof child === 'string')

/** The model checkboxes, in catalogue order. */
const modelCheckboxes = tree => inputsByLabel(tree, 'Offer this model in the picker')

/** The checkbox of the model the fixture stores as disabled. */
const disabledModelCheckbox = tree => modelCheckboxes(tree).find(input => input.props.checked === false)

/** Let the promise chain a Remote call starts run to completion. */
const settle = async (turns = 2) => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

/** Every world built by the current test, so the guard assertion covers them all. */
const worlds = []

afterEach(async () => {
  await settle()
  const created = worlds.splice(0, worlds.length)
  for (const world of created) {
    expect(world.guardReads, 'the page reached for the guarded ctx.remote property').toEqual([])
  }
})

/**
 * One independent page: a fresh factory call with its own React store and its
 * own fake Remote, so a test can write or render without touching another one.
 */
function createWorld({ value = FIXTURE_VALUE } = {}) {
  const calls = { updates: [], credentials: [] }
  const guardReads = []
  const injectedKeys = []
  const requested = []
  let namespaceValue = structuredClone(value)
  let registered

  const remote = {
    settings: {
      describe: async () => ({
        ok: true,
        value: {
          writable: true,
          hasDocument: true,
          namespaces: [{ ns: NAMESPACE, revision: 7, value: namespaceValue }],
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
      set: async (ref, secret) => {
        calls.credentials.push(['set', ref, secret])
        return { ok: true, value: undefined }
      },
      unset: async ref => {
        calls.credentials.push(['unset', ref])
        return { ok: true, value: undefined }
      },
    },
  }

  const ctx = {
    // Optional access is the supported path: `get` answers the container.
    get(name) {
      return name === 'remote' ? remote : undefined
    },
    locale: { getLocale: () => ({ active: 'en' }) },
    slots: {
      inject(key, factory) {
        injectedKeys.push(key)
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
      guardReads.push('remote')
      throw new Error('cannot get property "remote" without inject')
    },
  })

  const { React, store } = createReactStub()
  const moduleExports = spec.factory(specifier => {
    requested.push(specifier)
    if (specifier !== 'react') throw new Error(`client.js required unexpected module ${specifier}`)
    return React
  })
  moduleExports.apply(ctx)

  const injected = registered.options.inject()
  const world = {
    calls,
    controller: injected.controller,
    guardReads,
    injectedKeys,
    load: async () => {
      world.snapshot = await injected.controller.load()
      return world.snapshot
    },
    moduleExports,
    requested,
    get registered() {
      return registered
    },
    store,
    t: injected.t,
  }
  worlds.push(world)
  return world
}

/** A world whose healthy profile is already loaded. */
async function fixtureWorld(options) {
  const world = createWorld(options)
  await world.load()
  return world
}

/** Render one pass of the section, running the effects it scheduled. */
function renderSection(world, props) {
  const { store } = world
  store.index = 0
  store.effects = []
  const tree = world.registered.Component(props)
  const effects = store.effects
  store.effects = []
  for (const effect of effects) effect()
  return tree
}

/** Render the page again after a state change, the way a re-render follows an event. */
function rerender(page) {
  page.tree = page.render()
  return page.tree
}

/** Mount the section the way the settings host does, then let its first load land. */
async function mountPage(options) {
  const world = createWorld(options)
  const render = () => renderSection(world, { controller: world.controller, t: world.t })
  const first = render()
  await settle()
  return { first, render, tree: render(), world }
}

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

/** The whole page state the section hands the controller. */
const desiredState = (snapshot, options = {}) => ({
  enabled: options.enabled === undefined ? true : options.enabled,
  routes: {
    'hku-chat': {
      displayName: options.displayName === undefined ? snapshot.routes[0].displayName : options.displayName,
      baseURL: ENDPOINT,
      models: options.models || snapshot.routes[0].models.map(model => modelDraft(model)),
      extraRefs: options.extraRefs || ['HKU_TEST_REF_2'],
    },
  },
})

/** Every loaded route, the way the component builds its desired state. */
const allRoutesDesired = snapshot => ({
  enabled: true,
  routes: Object.fromEntries(
    snapshot.routes.map(route => [
      route.id,
      {
        displayName: route.displayName,
        baseURL: route.baseURL,
        api: route.api,
        apiKeyEnv: route.apiKeyEnv,
        models: route.models.map(model => modelDraft(model)),
        extraRefs: [...route.extraRefs],
      },
    ]),
  ),
})

/** Rename a model, retune it, add one and remove another in one catalogue. */
function editedCatalogue(snapshot) {
  const models = snapshot.routes[0].models.map(model => modelDraft(model))
  models[0] = {
    ...models[0],
    name: 'Model A (renamed)',
    contextWindow: '200000',
    reasoning: 'low, high=max',
    defaultEffort: 'high',
  }
  models.push({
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
  return models.filter(model => model.id !== 'model-b')
}

/** The patch the route received on the last settings update. */
const lastRoutePatch = (world, routeId) => world.calls.updates.at(-1)?.patch?.providers?.[routeId] || {}

/** Save an edited catalogue and return the models array it wrote. */
async function catalogueSave() {
  const world = await fixtureWorld()
  const wrote = await world.controller.save(
    desiredState(world.snapshot, {
      displayName: 'HKU Chat (renamed)',
      models: editedCatalogue(world.snapshot),
    }),
  )
  const routePatch = lastRoutePatch(world, 'hku-chat')
  return { world, wrote, routePatch, models: routePatch.models }
}

/**
 * Write an edited catalogue first, then change only the key slots: the second
 * save is diffed against the state the first one adopted.
 */
async function keySlotChange() {
  const world = await fixtureWorld()
  await world.controller.save(
    desiredState(world.snapshot, {
      displayName: 'HKU Chat (renamed)',
      models: editedCatalogue(world.snapshot),
    }),
  )
  const wrote = await world.controller.save(desiredState(world.snapshot, { extraRefs: EXTRA_KEY_REFS }))
  return { world, wrote, routePatch: lastRoutePatch(world, 'hku-chat') }
}

/** Commit two key-slot changes, then save the same state a third time. */
async function repeatedKeySlotSave() {
  const world = await fixtureWorld()
  await world.controller.save(
    desiredState(world.snapshot, {
      displayName: 'HKU Chat (renamed)',
      models: editedCatalogue(world.snapshot),
    }),
  )
  await world.controller.save(desiredState(world.snapshot, { extraRefs: EXTRA_KEY_REFS }))
  const before = world.calls.updates.length
  const wrote = await world.controller.save(desiredState(world.snapshot, { extraRefs: EXTRA_KEY_REFS }))
  return { world, wrote, before }
}

/**
 * A blank capacity falls back to the documented default for that id, not to a
 * fixed floor: clearing the field on a 1M model must not silently drop it to
 * 128k.
 */
async function blankCapacitySave() {
  const world = await fixtureWorld()
  const wrote = await world.controller.save(
    desiredState(world.snapshot, {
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
  const models = lastRoutePatch(world, 'hku-chat').models || []
  return { world, wrote, model: models.find(model => model.id === 'gpt-5.4') }
}

/** A world whose profile stored a route object that lost its fields. */
async function damagedRouteWorld() {
  const world = await fixtureWorld({ value: DAMAGED_VALUE })
  return { world, route: world.snapshot.routes[0] }
}

/** Save the hydrated row the page shows for the damaged route. */
async function repairSave() {
  const { world, route } = await damagedRouteWorld()
  const wrote = await world.controller.save({
    enabled: true,
    routes: {
      'hku-gemini': {
        displayName: route.displayName,
        baseURL: route.baseURL,
        api: route.api,
        apiKeyEnv: route.apiKeyEnv,
        models: route.models.map(model => ({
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
  return { world, wrote, patch: lastRoutePatch(world, 'hku-gemini') }
}

/** Store a key and clear it again, through the credential Remote. */
async function credentialWrites() {
  const world = await fixtureWorld()
  await world.controller.setKey('HKU_TEST_REF', 'secret-value')
  await world.controller.clearKey('HKU_TEST_REF')
  return { world, calls: world.calls }
}

/** Mount the page, click the disabled model's checkbox, and let the write settle. */
async function toggledModelPage() {
  const page = await mountPage()
  const before = page.world.calls.updates.length
  disabledModelCheckbox(page.tree).props.onChange({ target: { checked: true } })
  await settle(6)
  return { page, before, patch: lastRoutePatch(page.world, 'hku-chat') }
}

/** Mount the page after adding a model row. */
async function pageWithAddedModel() {
  const page = await mountPage()
  buttonByText(page.tree, 'Add model').props.onClick()
  rerender(page)
  return page
}

/** Mount the page, add a model row, and type the given id into it. */
async function pageWithTypedRow(id) {
  const page = await pageWithAddedModel()
  inputWithValue(page.tree, 'Model id', '').props.onChange({ target: { value: id } })
  rerender(page)
  return page
}

/** The added gpt-5.4 row with its context window retuned by hand. */
async function retunedRowPage() {
  const page = await pageWithTypedRow('gpt-5.4')
  inputByLabel(page.tree, 'Context window').props.onChange({ target: { value: '200000' } })
  rerender(page)
  return page
}

/** The retuned row after its restore action was used. */
async function restoredRowPage() {
  const page = await retunedRowPage()
  buttonByText(page.tree, 'Use default').props.onClick()
  rerender(page)
  return page
}

/** Mount the page with the route endpoint unlocked for editing. */
async function unlockedPage() {
  const page = await mountPage()
  buttonByLabel(page.tree, 'Unlock endpoint').props.onClick()
  rerender(page)
  return page
}

/** The unlocked endpoint with an unsaved URL typed into it. */
async function editedEndpointPage() {
  const page = await unlockedPage()
  inputById(page.tree, 'hku-base-hku-chat').props.onChange({ target: { value: 'https://example.invalid/v1' } })
  rerender(page)
  return page
}

/** The endpoint locked again after an unsaved edit. */
async function relockedPage() {
  const page = await editedEndpointPage()
  buttonByLabel(page.tree, 'Lock endpoint').props.onClick()
  rerender(page)
  return page
}

describe('the module-loader contract', () => {
  it('hands the module table one spec carrying the plugin id', () => {
    expect(spec).toBeDefined()
    expect(spec).toMatchObject({ id: 'dsh-hku-llm' })
  })

  it('asks the module table for React and no other module', () => {
    const world = createWorld()
    expect(world.requested).toEqual(['react'])
  })

  it('exports a module with an apply function and a slots injection', () => {
    const world = createWorld()
    expect(world.moduleExports.apply).toBeTypeOf('function')
    expect(world.moduleExports.inject).toEqual(['slots'])
  })
})

describe('the settings section registration', () => {
  it('injects into the settings.section slot', () => {
    const world = createWorld()
    expect(world.injectedKeys).toEqual(['settings.section'])
  })

  it('registers the section under the id the profile stores', () => {
    const world = createWorld()
    expect(world.registered).toBeDefined()
    expect(world.registered.options).toMatchObject({ name: 'settings.section', id: 'hku-llm' })
  })

  it('places the section at order 25 of the settings navigation', () => {
    const world = createWorld()
    expect(world.registered.options.order).toBe(25)
  })

  it('labels the navigation entry from the English copy', () => {
    const world = createWorld()
    expect(world.registered.options.label()).toBe('HKU GenAI')
  })

  it('exports a component for the slot to render', () => {
    const world = createWorld()
    expect(world.registered.Component).toBeTypeOf('function')
  })

  it('hands the component a controller and a translate function', () => {
    const world = createWorld()
    const injected = world.registered.options.inject()
    expect(injected.controller).toBeDefined()
    expect(injected.t).toBeTypeOf('function')
  })

  it('translates a key and interpolates its parameters', () => {
    const world = createWorld()
    const { t } = world.registered.options.inject()
    expect(t('nav')).toBe('HKU GenAI')
    expect(t('keyHint', { ref: 'HKU_TEST_REF' })).toContain('HKU_TEST_REF')
    expect(t('keyHint', { ref: 'HKU_TEST_REF' })).not.toContain('{ref}')
    expect(t('modelCount', { enabled: 1, total: 2 })).toBe('1 of 2 enabled')
  })
})

describe('loading the stored namespace', () => {
  it('reports the namespace as available and enabled', async () => {
    const world = await fixtureWorld()
    expect(world.snapshot).toMatchObject({ available: true, enabled: true })
  })

  it('reads the stored route first and appends the shipped routes the profile predates', async () => {
    const world = await fixtureWorld()
    expect(world.snapshot.routes.map(route => route.id)).toEqual([
      'hku-chat',
      'hku-responses',
      'hku-gemini',
      'hku-qwen',
    ])
    expect(world.snapshot.routes[0].models).toHaveLength(2)
  })

  it('appends Qwen to the three routes a 1.6.x profile stores', async () => {
    const older = {
      enabled: true,
      providers: {
        'hku-responses': { models: [] },
        'hku-chat': { models: [] },
        'hku-gemini': { models: [] },
      },
    }
    const world = await fixtureWorld({ value: older })
    expect(world.snapshot.routes.map(route => route.id)).toEqual([
      'hku-responses',
      'hku-chat',
      'hku-gemini',
      'hku-qwen',
    ])
    expect(world.snapshot.routes.at(-1).models).toHaveLength(7)
  })

  it('offers the Qwen route with its catalogue models before the profile stores it', async () => {
    const world = await fixtureWorld()
    const qwen = world.snapshot.routes.find(route => route.id === 'hku-qwen')
    expect(qwen).toMatchObject({
      api: 'bedrock-completions',
      baseURL: 'https://api.hku.hk/bedrock',
      missing: true,
    })
    expect(qwen.models.map(model => model.id)).toHaveLength(7)
  })

  it('keeps the per-model enabled flag', async () => {
    const world = await fixtureWorld()
    expect(world.snapshot.routes[0].models[1]).toMatchObject({ id: 'model-b', enabled: false })
  })

  it('labels a model by its stored name', async () => {
    const world = await fixtureWorld()
    expect(world.snapshot.routes[0].models[0].label).toBe('Model A')
  })

  it('resolves the primary reference and the extra references into key slots', async () => {
    const world = await fixtureWorld()
    expect(world.snapshot.routes[0].extraRefs).toEqual(['HKU_TEST_REF_2'])
    expect(world.snapshot.keys.map(entry => entry.ref)).toEqual([
      'HKU_TEST_REF',
      'HKU_TEST_REF_2',
      'HKU_OPENAI_API_KEY',
    ])
  })

  it('reports every key slot as configured', async () => {
    const world = await fixtureWorld()
    expect(world.snapshot.keys.map(entry => entry.configured)).toEqual([true, true, true])
  })

  it('marks the extra reference removable and the primary one not', async () => {
    const world = await fixtureWorld()
    // The merged shipped routes add the default HKU_OPENAI_API_KEY reference; it is
    // a primary reference for them, so it is not removable either.
    expect(world.snapshot.keys.map(entry => entry.removable)).toEqual([false, true, false])
  })
})

describe('a save the page had nothing to change in', () => {
  it('reports no write and leaves the settings remote untouched', async () => {
    const world = await fixtureWorld()
    const wrote = await world.controller.save(desiredState(world.snapshot))
    expect(wrote).toBe(false)
    expect(world.calls.updates).toEqual([])
  })

  it('does not materialize the routes a plugin upgrade added', async () => {
    // The Web profile stores three routes; the fourth comes from the catalogue.
    // Opening and saving must not write it until the user edits it.
    const world = await fixtureWorld()
    const wrote = await world.controller.save(allRoutesDesired(world.snapshot))
    expect(wrote).toBe(false)
    expect(world.calls.updates).toEqual([])
  })
})

describe('a route added by a plugin upgrade', () => {
  /** The desired state with one Qwen model switched off. */
  const qwenToggle = snapshot => {
    const desired = allRoutesDesired(snapshot)
    desired.routes['hku-qwen'].models[0].enabled = false
    return desired
  }

  it('persists the complete Qwen catalogue on the first edit', async () => {
    const world = await fixtureWorld()
    const wrote = await world.controller.save(qwenToggle(world.snapshot))

    expect(wrote).toBe(true)
    const patch = lastRoutePatch(world, 'hku-qwen')
    expect(patch.models).toHaveLength(7)
    expect(patch.models[0]).toMatchObject({ id: 'qwen3-32b', enabled: false })
  })

  it('writes only the model list, so the catalogue still supplies the endpoint', async () => {
    const world = await fixtureWorld()
    await world.controller.save(qwenToggle(world.snapshot))
    expect(Object.keys(lastRoutePatch(world, 'hku-qwen'))).toEqual(['models'])
  })

  it('treats the route as stored after that write', async () => {
    const world = await fixtureWorld()
    const desired = qwenToggle(world.snapshot)
    await world.controller.save(desired)
    expect(await world.controller.save(desired)).toBe(false)
  })
})

describe('saving an edited catalogue', () => {
  it('reports a write', async () => {
    const { wrote } = await catalogueSave()
    expect(wrote).toBe(true)
  })

  it('writes the renamed route label', async () => {
    const { routePatch } = await catalogueSave()
    expect(routePatch.displayName).toBe('HKU Chat (renamed)')
  })

  it('replaces the models array instead of merging into it', async () => {
    const { models } = await catalogueSave()
    expect(models).toBeInstanceOf(Array)
    expect(models).toHaveLength(2)
  })

  it('carries a renamed and retuned model through', async () => {
    const { models } = await catalogueSave()
    expect(models.find(model => model.id === 'model-a')).toMatchObject({
      name: 'Model A (renamed)',
      contextWindow: 200000,
    })
  })

  it('writes a level=wire reasoning entry as its wire value', async () => {
    const { models } = await catalogueSave()
    expect(models.find(model => model.id === 'model-a').reasoningEfforts).toMatchObject({
      low: 'low',
      high: 'max',
    })
  })

  it('keeps the default reasoning level of the edited model', async () => {
    const { models } = await catalogueSave()
    expect(models.find(model => model.id === 'model-a').defaultReasoningEffort).toBe('high')
  })

  it('keeps the input modalities of an added model', async () => {
    const { models } = await catalogueSave()
    expect(models.find(model => model.id === 'model-c').input).toEqual(['text', 'image'])
  })

  it('drops a removed model from the written catalogue', async () => {
    const { models } = await catalogueSave()
    expect(models.map(model => model.id)).not.toContain('model-b')
  })
})

describe('a save that only changes key slots', () => {
  it('patches nothing but the key reference list', async () => {
    const { routePatch } = await keySlotChange()
    expect(Object.keys(routePatch)).toEqual(['apiKeyEnvs'])
  })

  it('writes the new reference alongside the existing one', async () => {
    const { routePatch } = await keySlotChange()
    expect(routePatch.apiKeyEnvs).toEqual(['HKU_TEST_REF_2', 'HKU_TEST_REF_3'])
  })
})

describe('a save that repeats the state it just wrote', () => {
  it('reports no write and does not touch settings again', async () => {
    const { world, wrote, before } = await repeatedKeySlotSave()
    expect(wrote).toBe(false)
    expect(world.calls.updates).toHaveLength(before)
  })
})

describe('a cleared capacity', () => {
  it('reports a write', async () => {
    const { wrote } = await blankCapacitySave()
    expect(wrote).toBe(true)
  })

  it('falls back to the documented default for that id, not to a fixed floor', async () => {
    const { model } = await blankCapacitySave()
    expect(model.contextWindow).toBe(1048576)
    expect(model.maxTokens).toBe(16000)
  })
})

describe("a profile that lost a route object's fields", () => {
  it('loads the route under the id it is stored as', async () => {
    const { route } = await damagedRouteWorld()
    expect(route.id).toBe('hku-gemini')
  })

  it('shows the endpoint the plugin declares for that id', async () => {
    const { route } = await damagedRouteWorld()
    expect(route.baseURL).toBe('https://api.hku.hk/vertexai-gemini')
  })

  it('shows the protocol the plugin declares for that id', async () => {
    const { route } = await damagedRouteWorld()
    expect(route.api).toBe('gemini-completions')
  })

  it('shows the label the plugin declares for that id', async () => {
    const { route } = await damagedRouteWorld()
    expect(route.displayName).toBe('HKU Gemini (Chat Completions)')
  })

  it('resolves the declared credential reference', async () => {
    const { route } = await damagedRouteWorld()
    expect(route.keyRefs).toEqual(['HKU_OPENAI_API_KEY'])
  })

  it('writes back a hydrated route instead of the partial object it read', async () => {
    const { wrote, patch } = await repairSave()
    expect(wrote).toBe(true)
    expect(patch).toMatchObject({
      displayName: 'HKU Gemini (Chat Completions)',
      baseURL: 'https://api.hku.hk/vertexai-gemini',
      api: 'gemini-completions',
      apiKeyEnv: 'HKU_OPENAI_API_KEY',
    })
  })
})

describe('a profile with the Bedrock route', () => {
  it('loads the Qwen route with the endpoint and protocol the catalogue declares', async () => {
    const world = await fixtureWorld({ value: QWEN_VALUE })
    expect(world.snapshot.routes[0]).toMatchObject({
      id: 'hku-qwen',
      displayName: 'HKU Qwen (Chat Completions)',
      baseURL: 'https://api.hku.hk/bedrock',
      api: 'bedrock-completions',
    })
  })

  it('keeps the Qwen capacities the catalogue ships on the model row', async () => {
    const world = await fixtureWorld({ value: QWEN_VALUE })
    expect(world.snapshot.routes[0].models[0].raw).toMatchObject({ contextWindow: 32768, maxTokens: 8192 })
  })

  it('shows a readable protocol label for the Bedrock protocol', async () => {
    const page = await mountPage({ value: QWEN_VALUE })
    const protocolChip = collectNodes(page.tree).find(node => node.props?.title === 'bedrock-completions')
    expect(protocolChip).toBeDefined()
    expect(protocolChip.children).toContain('Bedrock Chat')
  })
})

describe('credential writes', () => {
  it('stores a key under its credential reference', async () => {
    const { calls } = await credentialWrites()
    expect(calls.credentials[0]).toEqual(['set', 'HKU_TEST_REF', 'secret-value'])
  })

  it('clears a stored key through the credential remote', async () => {
    const { calls } = await credentialWrites()
    expect(calls.credentials[1]).toEqual(['unset', 'HKU_TEST_REF'])
  })
})

describe('the guarded service property', () => {
  it('reaches the Remote through ctx.get instead of reading the guarded property', async () => {
    const page = await mountPage()
    await page.world.load()
    await page.world.controller.setKey('HKU_TEST_REF', 'secret-value')
    await page.world.controller.save(desiredState(page.world.snapshot))
    rerender(page)
    expect(page.world.snapshot.available).toBe(true)
    expect(page.world.guardReads).toEqual([])
  })
})

describe('the rendered section', () => {
  it('renders a loading page before the first Remote answer arrives', async () => {
    const page = await mountPage()
    expect(stringsIn(page.first)).toContain('Loading configuration…')
  })

  it('offers the master switch and one checkbox per model', async () => {
    const page = await mountPage()
    const snapshot = await page.world.load()
    const modelCount = snapshot.routes.reduce((total, route) => total + route.models.length, 0)
    expect(modelCount).toBe(29)
    expect(collectInputs(page.tree).filter(input => input.props.type === 'checkbox')).toHaveLength(modelCount + 1)
  })

  it('shows the stored route name in its input', async () => {
    const page = await mountPage()
    const routeName = inputById(page.tree, 'hku-name-hku-chat')
    expect(routeName).toBeDefined()
    expect(routeName.props.value).toBe('HKU Chat')
  })

  it('shows a readable protocol label while keeping the stored value as its title', async () => {
    const page = await mountPage()
    const protocolChip = collectNodes(page.tree).find(node => node.props?.title === 'openai-completions')
    expect(protocolChip).toBeDefined()
    expect(protocolChip.children).toContain('Chat Completions')
  })

  it('renders one id input and one label input per model', async () => {
    const page = await mountPage()
    const snapshot = await page.world.load()
    const modelCount = snapshot.routes.reduce((total, route) => total + route.models.length, 0)
    expect(inputsByLabel(page.tree, 'Model id')).toHaveLength(modelCount)
    expect(inputsByLabel(page.tree, 'Label')).toHaveLength(modelCount)
  })

  it('renders the model the profile disables as unchecked', async () => {
    const page = await mountPage()
    const unchecked = collectInputs(page.tree).filter(
      input => input.props.type === 'checkbox' && input.props.checked === false,
    )
    expect(unchecked).toHaveLength(1)
  })

  it('offers the key, model, remove and save actions', async () => {
    const page = await mountPage()
    const labels = collectButtons(page.tree)
      .map(button => (button.children || []).find(child => typeof child === 'string'))
      .filter(Boolean)
    expect(labels).toContain('Add key')
    expect(labels).toContain('Add model')
    expect(labels).toContain('Remove')
    expect(labels).toContain('Save changes')
  })
})

describe('a model checkbox click', () => {
  it('saves the click as exactly one settings update', async () => {
    const { page, before } = await toggledModelPage()
    expect(page.world.calls.updates).toHaveLength(before + 1)
  })

  it('patches only the model catalogue of that route', async () => {
    const { patch } = await toggledModelPage()
    expect(Object.keys(patch)).toEqual(['models'])
  })

  it('persists the new enabled flag on that model', async () => {
    const { patch } = await toggledModelPage()
    expect(patch.models.find(model => model.id === 'model-b').enabled).toBe(true)
  })

  it('re-renders the toggled model as checked', async () => {
    const { page } = await toggledModelPage()
    rerender(page)
    // The stored hku-chat route renders first, so its two models are the first two.
    expect(modelCheckboxes(page.tree).slice(0, 2).map(input => input.props.checked)).toEqual([true, true])
  })
})

describe('editing a model id', () => {
  it('keeps a typed id in the draft for the next render', async () => {
    const page = await mountPage()
    const idInput = inputWithValue(page.tree, 'Model id', 'model-a')
    expect(idInput).toBeDefined()
    idInput.props.onChange({ target: { value: 'model-a2' } })
    rerender(page)
    expect(inputWithValue(page.tree, 'Model id', 'model-a2')).toBeDefined()
  })
})

describe('adding a model', () => {
  it('offers an Add model action', async () => {
    const page = await mountPage()
    expect(buttonByText(page.tree, 'Add model')).toBeDefined()
  })

  it('appends a row with an empty model id', async () => {
    const page = await pageWithAddedModel()
    const snapshot = await page.world.load()
    const modelCount = snapshot.routes.reduce((total, route) => total + route.models.length, 0)
    const ids = inputsByLabel(page.tree, 'Model id').map(input => input.props.value)
    expect(ids).toHaveLength(modelCount + 1)
    expect(ids).toContain('')
  })

  it('opens the added row so its parameters can be edited', async () => {
    const page = await pageWithAddedModel()
    expect(inputByLabel(page.tree, 'Context window')).toBeDefined()
  })
})

describe('the documented defaults', () => {
  it('starts a typed gpt-5.4 row at the documented capacities', async () => {
    // Only the added row is expanded, so these are its two capacity inputs.
    const page = await pageWithTypedRow('gpt-5.4')
    expect(inputByLabel(page.tree, 'Context window').props.value).toBe('1048576')
    expect(inputByLabel(page.tree, 'Max output tokens').props.value).toBe('16000')
  })

  it('keeps the generic floor for an id the catalogue does not ship', async () => {
    const page = await pageWithTypedRow('my-gateway-model')
    expect(inputByLabel(page.tree, 'Context window').props.value).toBe('128000')
  })

  it('keeps the capacity the user typed', async () => {
    const page = await retunedRowPage()
    expect(inputByLabel(page.tree, 'Context window').props.value).toBe('200000')
  })

  it('shows the documented figures under a retuned row', async () => {
    const page = await retunedRowPage()
    const note = collectNodes(page.tree)
      .map(node => (node.children || []).find(child => typeof child === 'string' && child.startsWith('Documented default')))
      .find(Boolean)
    expect(note).toBeDefined()
    expect(note).toContain('1048576')
    expect(note).toContain('16000')
  })

  it('offers a restore action for a retuned capacity', async () => {
    const page = await retunedRowPage()
    expect(buttonByText(page.tree, 'Use default')).toBeDefined()
  })

  it('restores both capacities from the restore action', async () => {
    const page = await restoredRowPage()
    expect(inputByLabel(page.tree, 'Context window').props.value).toBe('1048576')
    expect(inputByLabel(page.tree, 'Max output tokens').props.value).toBe('16000')
  })

  it('withdraws the restore action once the figures match the defaults', async () => {
    const page = await restoredRowPage()
    expect(buttonByText(page.tree, 'Use default')).toBeUndefined()
  })
})

describe('the endpoint lock', () => {
  it('shows the stored endpoint read-only', async () => {
    const page = await mountPage()
    const endpoint = inputById(page.tree, 'hku-base-hku-chat')
    expect(endpoint).toBeDefined()
    expect(endpoint.props.readOnly).toBe(true)
    expect(endpoint.props.value).toBe(ENDPOINT)
  })

  it('offers an unlock action for a locked endpoint', async () => {
    const page = await mountPage()
    expect(buttonByLabel(page.tree, 'Unlock endpoint')).toBeDefined()
  })

  it('lets the endpoint be edited once it is unlocked', async () => {
    const page = await unlockedPage()
    expect(inputById(page.tree, 'hku-base-hku-chat').props.readOnly).toBe(false)
  })

  it('offers a lock action while the endpoint is unlocked', async () => {
    const page = await unlockedPage()
    expect(buttonByLabel(page.tree, 'Lock endpoint')).toBeDefined()
  })

  it('explains that the typed endpoint is stored with the next save', async () => {
    const page = await unlockedPage()
    expect(stringsIn(page.tree)).toContain('Editing — the new endpoint is stored with the next save.')
  })

  it('keeps a typed endpoint in the draft while it is unlocked', async () => {
    const page = await editedEndpointPage()
    expect(inputById(page.tree, 'hku-base-hku-chat').props.value).toBe('https://example.invalid/v1')
  })

  it('discards the unsaved edit and restores the stored URL when locked again', async () => {
    const page = await relockedPage()
    expect(inputById(page.tree, 'hku-base-hku-chat').props.readOnly).toBe(true)
    expect(inputById(page.tree, 'hku-base-hku-chat').props.value).toBe(ENDPOINT)
  })
})
