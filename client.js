/**
 * HKU GenAI settings page.
 *
 * Registers one entry in the Settings navigation (`settings.section`) and edits
 * the Host plugin's own namespace through the settings Remote, so every change
 * lands in the profile's Cordis patch and reaches the next request without a
 * restart. Credentials go through the credential Remote, never through the
 * configuration file.
 *
 * The Routes section is a full catalogue editor: every model can be renamed,
 * re-pointed at another gateway id, retuned (context window, output cap, input
 * modalities, reasoning levels), added or removed. A save writes only what
 * actually changed, as path operations against the namespace, so an untouched
 * field never gets restated into the user layer.
 *
 * Every Remote namespace is resolved per call through `ctx.get`, the guard-free
 * optional accessor, so this module never reads a guarded service property and
 * a missing service surfaces as one readable message.
 */

window.__ModuleLoader__.load({
  id: 'dsh-hku-llm',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'hku-llm'
    const BUILD = '1.8.0'
    const KEY_STEM = 'HKU_OPENAI_API_KEY'
    const DEFAULT_CONTEXT_WINDOW = 128000
    const DEFAULT_MAX_TOKENS = 16000

    /** Human label for the wire protocol a route speaks, shown as a chip. */
    const API_LABEL = {
      'openai-responses': 'Responses',
      'openai-completions': 'Chat Completions',
      'gemini-completions': 'Gemini Chat',
      'bedrock-completions': 'Bedrock Chat',
    }

    // <capacity-defaults>
    // Generated from the shipped catalogue by `npm run defaults`; `npm run check` fails when it drifts.
    // Rows are `[contextWindow, maxTokens]` per model id — the defaults the settings page offers.
    const DOCUMENTED_CAPACITY = {
      'gpt-4.1-nano': [1048576, 16000],
      'gpt-4.1-mini': [1048576, 16000],
      'gpt-4.1': [1048576, 16000],
      'o4-mini': [128000, 16000],
      'gpt-5-nano': [400000, 16000],
      'gpt-5-mini': [400000, 16000],
      'gpt-5.1': [400000, 16000],
      'gpt-5.3-codex': [400000, 16000],
      'gpt-5.4': [1048576, 16000],
      'gpt-5.5': [1048576, 16000],
      'gpt-6-luna': [1048576, 16000],
      'gpt-6.1-terra': [1048576, 16000],
      'gpt-6.2-sol': [1048576, 16000],
      'gpt-6.2-astra': [1048576, 16000],
      'DeepSeek-V4-Flash': [1048576, 16000],
      'DeepSeek-V4.1-Flash-1017': [1048576, 16000],
      'DeepSeek-V4-Pro': [1048576, 16000],
      'DeepSeek-V3.2': [128000, 16000],
      'kimi-k3.1-pro': [1048576, 16000],
      'gemini-2.5-flash': [1048576, 65536],
      'gemini-3-flash-preview': [1048576, 65536],
      'gemini-3.1-pro-preview': [1048576, 65536],
      'gemini-3.5-flash': [1048576, 65536],
      'gemini-4-carbon': [1048576, 65536],
      'gemini-4-hydrogen': [1048576, 65536],
      'qwen3-32b': [32768, 8192],
      'qwen3-235b-a22b-2507': [262144, 8192],
      'qwen3-next-80b-a3b': [262144, 8192],
      'qwen3-coder-30b-a3b': [262144, 16000],
      'qwen3-coder-480b-a35b': [262144, 16000],
      'qwen3-coder-next': [262144, 16000],
      'qwen3-vl-235b-a22b': [262144, 8192],
    }
    // </capacity-defaults>

    // <route-defaults>
    // Generated from the shipped catalogue by `npm run defaults`; `npm run check` fails when it drifts.
    // A shipped route before any edit: the endpoint, protocol, label and models this page offers.
    const DECLARED_ROUTES = {
      'hku-responses': {
        displayName: "HKU OpenAI (Responses)",
        baseURL: "https://api.hku.hk/openai/v1",
        api: 'openai-responses',
        apiKeyEnv: 'HKU_OPENAI_API_KEY',
        models: [
          { id: 'gpt-4.1-nano', name: "GPT-4.1 nano", contextWindow: 1048576, maxTokens: 16000, input: ['text'] },
          { id: 'gpt-4.1-mini', name: "GPT-4.1 mini", contextWindow: 1048576, maxTokens: 16000, input: ['text'] },
          { id: 'gpt-4.1', name: "GPT-4.1", contextWindow: 1048576, maxTokens: 16000, input: ['text'] },
          { id: 'o4-mini', name: "o4-mini", contextWindow: 128000, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-5-nano', name: "GPT-5 nano", contextWindow: 400000, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-5-mini', name: "GPT-5 mini", contextWindow: 400000, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-5.1', name: "GPT-5.1", contextWindow: 400000, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-5.3-codex', name: "GPT-5.3 codex", contextWindow: 400000, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-5.4', name: "GPT-5.4", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-5.5', name: "GPT-5.5", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-6-luna', name: "GPT-6 luna", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-6.1-terra', name: "GPT-6.1 terra", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-6.2-sol', name: "GPT-6.2 sol", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
          { id: 'gpt-6.2-astra', name: "GPT-6.2 astra", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'low': 'low', 'medium': 'medium', 'high': 'high' }, defaultReasoningEffort: 'medium' },
        ],
      },
      'hku-chat': {
        displayName: "HKU Chat (Chat Completions)",
        baseURL: "https://api.hku.hk/deepseek/models",
        api: 'openai-completions',
        apiKeyEnv: 'HKU_OPENAI_API_KEY',
        models: [
          { id: 'DeepSeek-V4-Flash', name: "DeepSeek V4 Flash", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'high': 'high', 'max': 'max' } },
          { id: 'DeepSeek-V4.1-Flash-1017', name: "DeepSeek V4.1 Flash (1017)", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'high': 'high', 'max': 'max' } },
          { id: 'DeepSeek-V4-Pro', name: "DeepSeek V4 Pro", contextWindow: 1048576, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'high': 'high', 'max': 'max' } },
          { id: 'DeepSeek-V3.2', name: "DeepSeek V3.2", contextWindow: 128000, maxTokens: 16000, input: ['text'], reasoningEfforts: { 'high': 'high', 'max': 'max' } },
          { id: 'kimi-k3.1-pro', name: "Kimi K3.1 Pro", contextWindow: 1048576, maxTokens: 16000, input: ['text'] },
        ],
      },
      'hku-gemini': {
        displayName: "HKU Gemini (Chat Completions)",
        baseURL: "https://api.hku.hk/vertexai-gemini",
        api: 'gemini-completions',
        apiKeyEnv: 'HKU_OPENAI_API_KEY',
        models: [
          { id: 'gemini-2.5-flash', name: "Gemini 2.5 Flash", contextWindow: 1048576, maxTokens: 65536, input: ['text'] },
          { id: 'gemini-3-flash-preview', name: "Gemini 3 Flash (preview)", contextWindow: 1048576, maxTokens: 65536, input: ['text'] },
          { id: 'gemini-3.1-pro-preview', name: "Gemini 3.1 Pro (preview)", contextWindow: 1048576, maxTokens: 65536, input: ['text'] },
          { id: 'gemini-3.5-flash', name: "Gemini 3.5 Flash", contextWindow: 1048576, maxTokens: 65536, input: ['text'] },
          { id: 'gemini-4-carbon', name: "Gemini 4 Carbon", contextWindow: 1048576, maxTokens: 65536, input: ['text'] },
          { id: 'gemini-4-hydrogen', name: "Gemini 4 Hydrogen", contextWindow: 1048576, maxTokens: 65536, input: ['text'] },
        ],
      },
      'hku-qwen': {
        displayName: "HKU Qwen (Chat Completions)",
        baseURL: "https://api.hku.hk/bedrock",
        api: 'bedrock-completions',
        apiKeyEnv: 'HKU_OPENAI_API_KEY',
        models: [
          { id: 'qwen3-32b', name: "Qwen3 32B", contextWindow: 32768, maxTokens: 8192, input: ['text'] },
          { id: 'qwen3-235b-a22b-2507', name: "Qwen3 235B A22B (2507)", contextWindow: 262144, maxTokens: 8192, input: ['text'] },
          { id: 'qwen3-next-80b-a3b', name: "Qwen3 Next 80B A3B", contextWindow: 262144, maxTokens: 8192, input: ['text'] },
          { id: 'qwen3-coder-30b-a3b', name: "Qwen3 Coder 30B A3B", contextWindow: 262144, maxTokens: 16000, input: ['text'] },
          { id: 'qwen3-coder-480b-a35b', name: "Qwen3 Coder 480B A35B", contextWindow: 262144, maxTokens: 16000, input: ['text'] },
          { id: 'qwen3-coder-next', name: "Qwen3 Coder Next", contextWindow: 262144, maxTokens: 16000, input: ['text'] },
          { id: 'qwen3-vl-235b-a22b', name: "Qwen3 VL 235B A22B", contextWindow: 262144, maxTokens: 8192, input: ['text'] },
        ],
      },
    }
    // </route-defaults>

    const COPY = {
      en: {
        nav: 'HKU GenAI',
        title: 'HKU GenAI Models',
        intro:
          'Route model requests through the HKU Developer Portal gateway: OpenAI Responses, Chat Completions, Gemini and AWS Bedrock Qwen. Every route authenticates with the api-key header, which generic OpenAI-compatible settings cannot express.',
        loading: 'Loading configuration…',
        waiting: 'Waiting for the DSH Remote service…',
        unavailable:
          'The HKU plugin is not active in this profile, so there is nothing to configure here yet. Install dsh-hku-llm and reopen Settings.',
        enabled: 'Enable the HKU routes',
        enabledHint: 'Turning this off withdraws every route from the model picker without uninstalling the plugin.',
        keys: 'Developer Portal keys',
        keysHint:
          'Requests rotate across every configured key, and a key the gateway rejects is skipped in favour of the next one.',
        keyHint: 'Stored under the credential reference {ref}; the configuration file never holds it.',
        keyPlaceholder: 'Paste your Developer Portal key',
        addKey: 'Add key',
        removeKey: 'Remove',
        saveKey: 'Save key',
        clearKey: 'Clear',
        configured: 'Configured',
        missing: 'Not set',
        routes: 'Routes',
        endpoint: 'Endpoint',
        endpointLocked: 'Locked. Click the lock to edit this endpoint.',
        endpointUnlocked: 'Unlocked. Save your changes to store this endpoint.',
        endpointUnlockedHint: 'Editing — the new endpoint is stored with the next save.',
        unlockEndpoint: 'Unlock endpoint',
        lockEndpoint: 'Lock endpoint',
        endpointInvalid: 'The endpoint of "{id}" must be a full http(s) URL.',
        modelShown: 'Model shown in the picker',
        modelHidden: 'Model hidden from the picker',
        routeName: 'Route name',
        routeNameHint:
          'Shown in the model picker. The route id stays fixed, so the key references and saved credentials keep resolving.',
        models: 'Models',
        modelsHint:
          'Edit a model, add one the catalogue lacks, or remove one you never use. An unchecked model stays configured but leaves the picker.',
        modelCount: '{enabled} of {total} enabled',
        modelEnabled: 'Offer this model in the picker',
        modelId: 'Model id',
        modelName: 'Label',
        modelLess: 'Hide',
        modelMore: 'Edit',
        contextWindow: 'Context window',
        maxTokens: 'Max output tokens',
        capacityDefault:
          'Documented default for this model: {contextWindow} context, {maxTokens} output tokens.',
        resetCapacity: 'Use default',
        inputTypes: 'Input',
        inputText: 'Text',
        inputImage: 'Image',
        reasoning: 'Reasoning levels',
        reasoningHint:
          'Comma-separated, e.g. low, medium, high. Write level=value when the gateway expects a different string.',
        defaultEffort: 'Default level',
        addModel: 'Add model',
        removeModel: 'Remove',
        modelIdRequired: 'Every model needs a model id.',
        modelIdDuplicate: 'Two models in this route share the id "{id}".',
        capacityInvalid: 'Context window and max output tokens for "{id}" must be positive whole numbers.',
        effortInvalid: 'The default level of "{id}" is not one of its reasoning levels.',
        imageHint:
          'This adapter does not project images; requests with attachments still fail unless the upstream and the adapter both support them.',
        save: 'Save changes',
        saving: 'Saving…',
        saved: 'Saved',
        saveFailed: 'Could not save',
        keySaved: 'Key stored',
        keyFailed: 'Could not store the key',
        keyCleared: 'Key removed',
        keyAdded: 'Key slot added',
        keyRemoved: 'Key slot removed',
        testHint: 'To test a route, ask the agent to run hku_llm_status.',
        readOnly: 'This deployment does not allow configuration writes.',
        noModels: 'No models configured for this route. Add one below.',
      },
      zh: {
        nav: 'HKU 生成式 AI',
        title: 'HKU 生成式 AI 模型',
        intro:
          '通过港大开发者门户网关路由模型请求：OpenAI Responses、Chat Completions、Gemini 与 AWS Bedrock Qwen。所有线路都使用 api-key 请求头认证，通用的 OpenAI 兼容设置无法表达这一点。',
        loading: '正在读取配置…',
        waiting: '正在等待 DSH 远程服务…',
        unavailable: '当前配置档未启用 HKU 插件，暂无可配置项。请先安装 dsh-hku-llm 再打开设置。',
        enabled: '启用 HKU 线路',
        enabledHint: '关闭后所有线路都会从模型选择器撤下，但插件保持安装。',
        keys: '开发者门户密钥',
        keysHint: '请求会在已配置的密钥之间轮换，被网关拒绝的密钥会自动跳过并改用下一把。',
        keyHint: '保存在凭据引用 {ref} 下，配置文件不会包含密钥本身。',
        keyPlaceholder: '粘贴开发者门户密钥',
        addKey: '添加密钥',
        removeKey: '移除',
        saveKey: '保存密钥',
        clearKey: '清除',
        configured: '已配置',
        missing: '未设置',
        routes: '线路',
        endpoint: '接口地址',
        endpointLocked: '已锁定。点击锁图标后才能修改该接口地址。',
        endpointUnlocked: '已解锁。保存后才会写入该接口地址。',
        endpointUnlockedHint: '编辑中 —— 新接口地址会在下次保存时写入。',
        unlockEndpoint: '解锁接口地址',
        lockEndpoint: '锁定接口地址',
        endpointInvalid: '“{id}”的接口地址必须是完整的 http(s) 网址。',
        modelShown: '模型已在选择器中显示',
        modelHidden: '模型已从选择器中隐藏',
        routeName: '线路名称',
        routeNameHint: '显示在模型选择器中。线路 ID 固定不变，已保存的密钥引用和凭据会继续生效。',
        models: '模型',
        modelsHint: '可以编辑模型，补充目录中没有的模型，或删除不用的模型。取消勾选的模型仍保留在配置中，但不会出现在选择器里。',
        modelCount: '已启用 {enabled} / {total}',
        modelEnabled: '在模型选择器中提供此模型',
        modelId: '模型 ID',
        modelName: '显示名称',
        modelLess: '收起',
        modelMore: '编辑',
        contextWindow: '上下文窗口',
        maxTokens: '最大输出 tokens',
        capacityDefault: '此模型公布的默认值：上下文 {contextWindow}，输出 {maxTokens} tokens。',
        resetCapacity: '恢复默认',
        inputTypes: '输入类型',
        inputText: '文本',
        inputImage: '图片',
        reasoning: '推理等级',
        reasoningHint: '用逗号分隔，例如 low, medium, high；如果网关需要其他字符串，可写 等级=值。',
        defaultEffort: '默认等级',
        addModel: '添加模型',
        removeModel: '删除',
        modelIdRequired: '每个模型都需要模型 ID。',
        modelIdDuplicate: '该线路中有两个模型使用相同的 ID：{id}。',
        capacityInvalid: '“{id}”的上下文窗口和最大输出 tokens 必须是正整数。',
        effortInvalid: '“{id}”的默认等级不在已声明的推理等级中。',
        imageHint: '该适配器不会投射图片；带附件的请求仍会失败，除非上游与适配器都支持图片。',
        save: '保存修改',
        saving: '保存中…',
        saved: '已保存',
        saveFailed: '保存失败',
        keySaved: '密钥已保存',
        keyFailed: '密钥保存失败',
        keyCleared: '密钥已清除',
        keyAdded: '已添加密钥位',
        keyRemoved: '已移除密钥位',
        testHint: '如需测试线路，请让助手运行 hku_llm_status。',
        readOnly: '此部署不允许写入配置。',
        noModels: '该线路还没有配置模型，可在下方添加。',
      },
    }

    /** Remote calls answer `{ ok, value }` or `{ ok, error }`; plain values pass through. */
    function unwrap(result) {
      if (result && typeof result === 'object' && 'ok' in result) {
        if (!result.ok) {
          const error = result.error
          throw error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'remote call failed')
        }
        return result.value
      }
      return result
    }

    function messageOf(error) {
      return error && error.message ? error.message : String(error)
    }

    /** Read a Client service without tripping Cordis's inject guard. */
    function serviceOf(ctx, name) {
      try {
        if (typeof ctx.get === 'function') {
          const value = ctx.get(name)
          if (value) return value
        }
      } catch {
        /* guarded or absent */
      }
      if (name.indexOf('.') >= 0) return undefined
      try {
        return ctx[name]
      } catch {
        return undefined
      }
    }

    /** Resolve one Remote namespace lazily, per call. */
    function remoteNamespace(ctx, namespace) {
      let fromContainer
      try {
        const container = serviceOf(ctx, 'remote')
        fromContainer = container && container[namespace]
      } catch {
        fromContainer = undefined
      }
      const value = fromContainer || serviceOf(ctx, `remote.${namespace}`)
      if (!value) throw new Error(`the DSH "${namespace}" Remote service is unavailable`)
      return value
    }

    /** Whole, positive numbers only; anything else falls back to the catalogue default. */
    function positiveInt(value, fallback) {
      const number = Number(value)
      return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback
    }

    /**
     * The capacity the shipped catalogue declares for an id, or the generic floor for an
     * id it does not know. These are defaults, not limits: the page keeps whatever the
     * user types, and `resetCapacity` writes these numbers back on request.
     */
    function documentedCapacity(id) {
      const key = String(id === undefined || id === null ? '' : id).trim()
      const declared = Object.prototype.hasOwnProperty.call(DOCUMENTED_CAPACITY, key)
        ? DOCUMENTED_CAPACITY[key]
        : null
      return {
        contextWindow: declared ? declared[0] : DEFAULT_CONTEXT_WINDOW,
        maxTokens: declared ? declared[1] : DEFAULT_MAX_TOKENS,
        known: Boolean(declared),
      }
    }

    /** Whether a draft capacity is acceptable: blank means "use the default". */
    function validCapacity(value) {
      if (value === '' || value === null || value === undefined) return true
      const number = Number(value)
      return Number.isInteger(number) && number > 0
    }

    /** Accept `{ level: wireValue }`, `['level']`, or `false`; normalize to the map form. */
    function normalizeEfforts(value) {
      if (!value || value === false) return {}
      if (Array.isArray(value)) {
        const map = {}
        for (const level of value) if (typeof level === 'string' && level) map[level] = level
        return map
      }
      if (typeof value === 'object') {
        const map = {}
        for (const [level, wire] of Object.entries(value)) {
          if (!level) continue
          map[level] = typeof wire === 'string' && wire ? wire : level
        }
        return map
      }
      return {}
    }

    /**
     * The effective value of one catalogue model, with the schema defaults
     * filled in and unknown fields preserved.
     *
     * Both sides of a diff run through this helper, so a model the user did not
     * touch compares equal to its stored form and is never written back.
     */
    function normalizeModel(raw) {
      const value = { ...(raw && typeof raw === 'object' ? raw : {}) }
      value.id = typeof value.id === 'string' ? value.id : String(value.id === undefined ? '' : value.id)
      // A blank capacity means "the documented default for this id", not a fixed
      // floor, so clearing a field on a 1M model cannot silently halve its window.
      const documented = documentedCapacity(value.id)
      value.contextWindow = positiveInt(value.contextWindow, documented.contextWindow)
      value.maxTokens = positiveInt(value.maxTokens, documented.maxTokens)
      const input = Array.isArray(value.input)
        ? [...new Set(value.input.filter(entry => entry === 'text' || entry === 'image'))]
        : []
      value.input = input.length ? input : ['text']
      value.reasoningEfforts = normalizeEfforts(value.reasoningEfforts)
      value.defaultReasoningEffort =
        typeof value.defaultReasoningEffort === 'string' ? value.defaultReasoningEffort : ''
      value.enabled = value.enabled !== false
      if (typeof value.name !== 'string' || !value.name) delete value.name
      return value
    }

    /** Reasoning levels as one editable line: `low, high=HIGH`. */
    function formatEfforts(value) {
      const map = normalizeEfforts(value)
      return Object.entries(map)
        .map(([level, wire]) => (wire === level ? level : `${level}=${wire}`))
        .join(', ')
    }

    /** Parse the editable line back into a `{ level: wire }` map. */
    function parseEfforts(text) {
      const map = {}
      for (const entry of String(text === undefined || text === null ? '' : text).split(',')) {
        const part = entry.trim()
        if (!part) continue
        const at = part.indexOf('=')
        const level = (at >= 0 ? part.slice(0, at) : part).trim()
        const wire = (at >= 0 ? part.slice(at + 1) : part).trim()
        if (level) map[level] = wire || level
      }
      return map
    }

    /**
     * Build the stored model from its draft: the raw model carries fields this
     * page does not edit, so they are preserved instead of dropped.
     */
    function composeModel(model) {
      const draft = model && typeof model === 'object' ? model : {}
      const raw = draft.raw && typeof draft.raw === 'object' ? { ...draft.raw } : {}
      const value = normalizeModel({
        ...raw,
        id: typeof draft.id === 'string' ? draft.id.trim() : String(draft.id === undefined ? '' : draft.id).trim(),
        contextWindow: draft.contextWindow,
        maxTokens: draft.maxTokens,
        input: draft.input,
        reasoningEfforts: parseEfforts(draft.reasoning),
        defaultReasoningEffort: typeof draft.defaultEffort === 'string' ? draft.defaultEffort.trim() : '',
        enabled: draft.enabled !== false,
      })
      if (typeof draft.name === 'string' && draft.name.trim()) value.name = draft.name.trim()
      else delete value.name
      return value
    }

    /** Deterministic key order, so a diff never reports a change that is not one. */
    function canonical(value) {
      if (Array.isArray(value)) return value.map(canonical)
      if (value && typeof value === 'object') {
        const out = {}
        for (const key of Object.keys(value).sort()) out[key] = canonical(value[key])
        return out
      }
      return value
    }

    function sameValue(a, b) {
      return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
    }

    function duplicateIdsOf(models) {
      const seen = new Set()
      const duplicates = new Set()
      for (const model of models) {
        const id = typeof model.id === 'string' ? model.id.trim() : ''
        if (!id) continue
        if (seen.has(id)) duplicates.add(id)
        seen.add(id)
      }
      return duplicates
    }

    function createController(ctx) {
      let revision
      let loaded

      const describeRoutes = providers => {
        const table = providers && typeof providers === 'object' && !Array.isArray(providers) ? providers : {}
        // Stored routes keep their order; a shipped route the profile never
        // mentioned follows in catalogue order. The catalogue supplies its
        // endpoint, protocol, label and models, so a route added by a plugin
        // upgrade is visible — and savable — without clearing `providers`.
        const storedIds = Object.keys(table)
        const missingIds = Object.keys(DECLARED_ROUTES).filter(
          id => !Object.prototype.hasOwnProperty.call(table, id),
        )
        return [...storedIds, ...missingIds].map(id => {
          const route = table[id] || {}
          const present = Object.prototype.hasOwnProperty.call(table, id)
          // A profile can store a route object that lost its endpoint, protocol, label or
          // key reference (a settings write merges the route, it does not deep-merge it).
          // A shipped id therefore falls back to what the plugin declares, so the page
          // always shows a real endpoint and a save can write the missing fields back.
          const declared =
            Object.prototype.hasOwnProperty.call(DECLARED_ROUTES, id) ? DECLARED_ROUTES[id] : {}
          const stored = present
            ? {
                displayName: typeof route.displayName === 'string' ? route.displayName : '',
                baseURL: typeof route.baseURL === 'string' ? route.baseURL : '',
                api: typeof route.api === 'string' ? route.api : '',
                apiKeyEnv: typeof route.apiKeyEnv === 'string' ? route.apiKeyEnv : '',
              }
            : {
                // A route the profile never stored compares against the catalogue
                // baseline, so opening the page does not write every shipped route.
                // Once the user edits one field, that write also carries the models,
                // because the profile has none for this route yet.
                displayName: declared.displayName || '',
                baseURL: declared.baseURL || '',
                api: declared.api || '',
                apiKeyEnv: declared.apiKeyEnv || '',
              }
          const baseURL = stored.baseURL || declared.baseURL || ''
          const api = stored.api || declared.api || 'openai-responses'
          const apiKeyEnv = stored.apiKeyEnv || declared.apiKeyEnv || ''
          const extraRefs = (Array.isArray(route.apiKeyEnvs) ? route.apiKeyEnvs : []).filter(Boolean)
          const keyRefs = [...new Set([apiKeyEnv, ...extraRefs].filter(Boolean))]
          const sourceModels = Array.isArray(route.models)
            ? route.models
            : (Array.isArray(declared.models) ? declared.models : [])
          const models = sourceModels.map(raw => {
            const value = normalizeModel(raw)
            return {
              id: value.id,
              name: typeof value.name === 'string' ? value.name : '',
              label: value.name || value.id,
              enabled: value.enabled !== false,
              raw: value,
            }
          })
          return {
            id,
            displayName: stored.displayName || declared.displayName || id,
            api,
            baseURL,
            apiKeyEnv,
            keyRefs,
            extraRefs,
            models,
            // True until the profile stores this route. Its first edit writes the model
            // list along with the edited field, because a metadata-only patch would leave
            // the route in the profile with no models at all.
            missing: !present,
            // The comparison baseline: what the profile holds, or the catalogue values
            // for a route it does not store yet.
            stored,
          }
        })
      }

      /**
       * Fold a written state into the loaded snapshot, so the next save diffs
       * against what is stored rather than against what the page opened with.
       */
      const adopt = desired => {
        if (!loaded) return
        if (typeof desired.enabled === 'boolean') loaded.enabled = desired.enabled
        for (const route of loaded.routes) {
          const want = desired.routes && desired.routes[route.id]
          if (!want) continue
          if (typeof want.displayName === 'string') route.displayName = want.displayName.trim() || route.id
          if (typeof want.baseURL === 'string') route.baseURL = want.baseURL
          if (typeof want.api === 'string' && want.api) route.api = want.api
          if (typeof want.apiKeyEnv === 'string' && want.apiKeyEnv) route.apiKeyEnv = want.apiKeyEnv
          if (Array.isArray(want.models)) {
            route.models = want.models.map(model => {
              const value = composeModel(model)
              return {
                id: value.id,
                name: typeof value.name === 'string' ? value.name : '',
                label: value.name || value.id,
                enabled: value.enabled !== false,
                raw: value,
              }
            })
          }
          if (Array.isArray(want.extraRefs)) {
            route.extraRefs = [...want.extraRefs]
            route.keyRefs = [...new Set([route.apiKeyEnv, ...route.extraRefs].filter(Boolean))]
          }
          // After a write the profile holds exactly these values, so the next diff compares
          // against them and a repaired route is not written a second time.
          route.stored = {
            displayName: route.displayName,
            baseURL: route.baseURL,
            api: route.api,
            apiKeyEnv: route.apiKeyEnv,
          }
          route.missing = false
        }
        const known = new Map(loaded.keys.map(entry => [entry.ref, entry]))
        const refs = [...new Set(loaded.routes.flatMap(route => route.keyRefs))]
        loaded.keys = refs.map(ref => {
          const entry = known.get(ref)
          return {
            ref,
            configured: entry ? entry.configured : false,
            source: entry ? entry.source : undefined,
            // A reference another route names as its primary is not a spare slot: removing
            // it would unset a key that route still resolves.
            removable:
              !loaded.routes.some(route => route.apiKeyEnv === ref) &&
              loaded.routes.some(route => route.extraRefs.includes(ref)),
          }
        })
      }

      return {
        async load() {
          const described = unwrap(await remoteNamespace(ctx, 'settings').describe())
          const namespaces = (described && described.namespaces) || []
          const namespace = namespaces.find(entry => entry.ns === NS)
          if (!namespace) {
            loaded = { available: false, writable: false, enabled: false, routes: [], keys: [] }
            return loaded
          }

          revision = namespace.revision
          const value = namespace.value || {}
          const routes = describeRoutes(value.providers || {})

          const refs = [...new Set(routes.flatMap(route => route.keyRefs))]
          let credentials = {}
          if (refs.length) {
            try {
              credentials = unwrap(await remoteNamespace(ctx, 'credentials').describe(refs)) || {}
            } catch {
              credentials = {}
            }
          }

          loaded = {
            available: true,
            writable: described.writable !== false,
            enabled: value.enabled !== false,
            routes,
            keys: refs.map(ref => ({
              ref,
              configured: Boolean(credentials[ref] && credentials[ref].configured),
              source: credentials[ref] && credentials[ref].source,
              removable:
                !routes.some(route => route.apiKeyEnv === ref) &&
                routes.some(route => route.extraRefs.includes(ref)),
            })),
          }
          return loaded
        },

        /**
         * Diff the desired state against the last load and persist only changes.
         *
         * `desired.routes[id].models` is the complete catalogue in display
         * order; adding, removing, renaming and retuning a model are all one
         * `models` array replacement. The write is a partial `update` patch
         * rather than a path op: `mutate`'s `set` fills missing parents from
         * the schema defaults, which would materialize the shipped catalogue of
         * every untouched route into the profile on the first save. A patch
         * merges into the user layer instead, so the profile keeps only what
         * the user actually changed.
         */
        async save(desired) {
          if (!loaded || !loaded.available) return false
          const patch = {}

          if (typeof desired.enabled === 'boolean' && desired.enabled !== loaded.enabled) {
            patch.enabled = desired.enabled
          }

          const providers = {}
          for (const route of loaded.routes) {
            const want = desired.routes && desired.routes[route.id]
            if (!want) continue
            const change = {}

            if (typeof want.displayName === 'string') {
              const displayName = want.displayName.trim() || route.id
              if (displayName !== route.stored.displayName) change.displayName = displayName
            }

            // Compared against the profile, not the hydrated view: a route object that lost
            // its endpoint has one written back here, while an untouched route still writes
            // nothing.
            if (typeof want.baseURL === 'string' && want.baseURL !== route.stored.baseURL) {
              change.baseURL = want.baseURL
            }

            if (typeof want.api === 'string' && want.api && want.api !== route.stored.api) {
              change.api = want.api
            }

            if (typeof want.apiKeyEnv === 'string' && want.apiKeyEnv && want.apiKeyEnv !== route.stored.apiKeyEnv) {
              change.apiKeyEnv = want.apiKeyEnv
            }

            if (Array.isArray(want.models)) {
              const models = want.models.map(model => composeModel(model))
              if (!sameValue(models, route.models.map(model => model.raw))) change.models = models
            }

            if (
              Array.isArray(want.extraRefs) &&
              want.extraRefs.join('\u0000') !== route.extraRefs.join('\u0000')
            ) {
              change.apiKeyEnvs = [...want.extraRefs]
            }

            // The first edit of a route the profile never stored persists the whole
            // catalogue with it. A metadata-only patch would leave a partial route
            // object whose model list is empty, and that route would then answer
            // UNKNOWN_MODEL for every model.
            if (route.missing && Object.keys(change).length && Array.isArray(want.models)) {
              change.models = want.models.map(model => composeModel(model))
            }

            if (Object.keys(change).length) providers[route.id] = change
          }

          if (Object.keys(providers).length) patch.providers = providers
          if (!Object.keys(patch).length) return false

          const view = unwrap(await remoteNamespace(ctx, 'settings').update(NS, patch, revision))
          revision = view && view.revision
          adopt(desired)
          return true
        },

        async setKey(ref, value) {
          unwrap(await remoteNamespace(ctx, 'credentials').set(ref, value))
        },

        async clearKey(ref) {
          unwrap(await remoteNamespace(ctx, 'credentials').unset(ref))
        },
      }
    }

    const styles = {
      page: {
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
        padding: '4px 2px 28px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
      },
      title: { margin: 0, fontSize: 17, fontWeight: 600 },
      intro: { margin: 0, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' },
      card: {
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: 16,
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 12,
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      cardHead: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      cardTitle: { margin: 0, fontSize: 14, fontWeight: 600 },
      sectionTitle: { margin: 0, fontSize: 14, fontWeight: 600 },
      chip: {
        padding: '1px 7px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 11,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      },
      label: { display: 'block', marginBottom: 6, color: 'var(--dsw-alias-label-secondary)', fontSize: 12 },
      input: {
        width: '100%',
        boxSizing: 'border-box',
        padding: '8px 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        fontFamily: 'inherit',
      },
      inputInvalid: { borderColor: 'var(--dsw-alias-state-error-primary)' },
      // A locked endpoint still shows its value, but reads as text rather than a field.
      inputLocked: {
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'default',
      },
      iconButton: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 34,
        height: 34,
        padding: 0,
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
      },
      iconButtonOpen: {
        color: 'var(--dsw-alias-state-warn-primary)',
        borderColor: 'var(--dsw-alias-state-warn-primary)',
      },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      field: { display: 'flex', flexDirection: 'column', gap: 2 },
      button: {
        padding: '7px 13px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      buttonSmall: {
        padding: '5px 9px',
        borderRadius: 7,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 11.5,
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      hint: { margin: 0, color: 'var(--dsw-alias-label-secondary)', fontSize: 12, lineHeight: 1.5 },
      notice: { fontSize: 12, lineHeight: 1.5 },
      modelList: { display: 'flex', flexDirection: 'column', gap: 8 },
      modelCard: {
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '9px 10px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 9,
        background: 'var(--dsw-alias-bg-base)',
      },
      modelHead: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      modelFields: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 12px' },
      modelWide: { gridColumn: '1 / -1' },
      modelToggle: { display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' },
      modelName: {
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 11,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
    }

    /** Title row, with the build stamp so a screenshot identifies the loaded module. */
    function heading(t) {
      return h(
        'div',
        { style: { display: 'flex', alignItems: 'baseline', gap: 8 } },
        h('h2', { style: styles.title }, t('title')),
        h('span', { style: { ...styles.chip, fontSize: 10 } }, `v${BUILD}`),
      )
    }

    function stateColor(configured) {
      return configured ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-warn-primary)'
    }

    /**
     * Padlock glyph for the endpoint lock: closed while the URL is read-only, open while it
     * can be edited. Inline SVG so no icon package is required and `currentColor` themes it.
     */
    function lockIcon(open) {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: 14,
          height: 14,
          'aria-hidden': 'true',
          focusable: 'false',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('rect', { x: 3.6, y: 7, width: 8.8, height: 6.4, rx: 1.7 }),
        open ? h('path', { d: 'M8 7V5.2a2.4 2.4 0 0 1 4.8 0' }) : h('path', { d: 'M5.8 7V5.2a2.2 2.2 0 0 1 4.4 0V7' }),
      )
    }

    function HkuSection(props) {
      const controller = props.controller
      const t = props.t

      const [snapshot, setSnapshot] = React.useState(null)
      const [failure, setFailure] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const [enabled, setEnabled] = React.useState(true)
      const [routes, setRoutes] = React.useState([])
      const [keyDrafts, setKeyDrafts] = React.useState({})
      const [expanded, setExpanded] = React.useState({})
      // Endpoints are read-only until their lock icon is clicked, so an accidental click
      // in a URL field cannot break a route.
      const [unlocked, setUnlocked] = React.useState({})
      // Unsaved edits survive a reload, so saving a key cannot silently revert a
      // model the user just typed.
      const dirty = React.useRef(false)
      const draftSeq = React.useRef(0)

      const draftOf = React.useCallback(route => {
        return {
          id: route.id,
          displayName: route.displayName,
          api: route.api,
          baseURL: route.baseURL,
          apiKeyEnv: route.apiKeyEnv,
          extraRefs: [...route.extraRefs],
          models: route.models.map((model, index) => ({
            key: `${route.id}\u0000${index}\u0000${model.id}`,
            id: model.id,
            name: model.name,
            contextWindow: String(model.raw.contextWindow),
            maxTokens: String(model.raw.maxTokens),
            input: [...model.raw.input],
            reasoning: formatEfforts(model.raw.reasoningEfforts),
            defaultEffort: model.raw.defaultReasoningEffort,
            enabled: model.enabled,
            raw: model.raw,
          })),
        }
      }, [])

      const adopt = React.useCallback(
        value => {
          setSnapshot(value)
          if (!dirty.current) {
            setEnabled(value.enabled)
            setRoutes(value.routes.map(draftOf))
            return
          }
          // A key write can reload while a model draft is open; keep the draft,
          // but surface a route that appeared from outside this page.
          setRoutes(previous => {
            const known = new Set(previous.map(route => route.id))
            const added = value.routes.filter(route => !known.has(route.id)).map(draftOf)
            return added.length ? [...previous, ...added] : previous
          })
        },
        [draftOf],
      )

      const clearDirty = React.useCallback(() => {
        dirty.current = false
        // Everything the page held is now stored, so every endpoint locks again.
        setUnlocked({})
      }, [])

      const reload = React.useCallback(async () => {
        const value = await controller.load()
        adopt(value)
        return value
      }, [controller, adopt])

      React.useEffect(() => {
        if (!controller) return undefined
        let alive = true
        controller
          .load()
          .then(value => {
            if (alive) adopt(value)
          })
          .catch(error => {
            if (alive) setFailure(messageOf(error))
          })
        return () => {
          alive = false
        }
      }, [controller, adopt])

      const run = React.useCallback(
        async (label, action, success) => {
          setBusy(true)
          setNotice(null)
          try {
            await action()
            await reload()
            setNotice({ kind: 'ok', text: success || label })
          } catch (error) {
            setNotice({ kind: 'error', text: `${label}: ${messageOf(error)}` })
            // A rejected write may be a stale revision (another tab or the
            // Models page edited first); reload so a retry can succeed while
            // the draft stays open.
            try {
              await reload()
            } catch {
              /* keep the original failure on screen */
            }
          } finally {
            setBusy(false)
          }
        },
        [reload],
      )

      const desired = React.useCallback(
        overrides => {
          if (!snapshot) return null
          const routesById = {}
          for (const route of routes) {
            routesById[route.id] = {
              displayName: route.displayName,
              baseURL: route.baseURL,
              api: route.api,
              apiKeyEnv: route.apiKeyEnv,
              models: route.models,
              extraRefs: route.extraRefs,
            }
          }
          for (const [id, refs] of Object.entries((overrides && overrides.extraRefs) || {})) {
            if (routesById[id]) routesById[id].extraRefs = refs
          }
          // A one-click action (the model toggle) writes only what it changed: the model
          // list, plus the endpoint as stored, so an endpoint being unlocked for editing is
          // not persisted half-typed by an unrelated click.
          for (const [id, models] of Object.entries((overrides && overrides.models) || {})) {
            if (routesById[id]) routesById[id].models = models
          }
          for (const [id, baseURL] of Object.entries((overrides && overrides.baseURL) || {})) {
            if (routesById[id]) routesById[id].baseURL = baseURL
          }
          return { enabled, routes: routesById }
        },
        [snapshot, routes, enabled],
      )

      const changeRoute = React.useCallback((routeId, patch) => {
        dirty.current = true
        setRoutes(previous =>
          previous.map(route => (route.id === routeId ? { ...route, ...patch } : route)),
        )
      }, [])

      const changeModel = React.useCallback((routeId, key, patch) => {
        dirty.current = true
        setRoutes(previous =>
          previous.map(route =>
            route.id === routeId
              ? {
                  ...route,
                  models: route.models.map(model => (model.key === key ? { ...model, ...patch } : model)),
                }
              : route,
          ),
        )
      }, [])

      const addModel = React.useCallback(routeId => {
        draftSeq.current += 1
        const key = `new\u0000${draftSeq.current}`
        dirty.current = true
        setRoutes(previous =>
          previous.map(route =>
            route.id === routeId
              ? {
                  ...route,
                  models: [
                    ...route.models,
                    {
                      key,
                      id: '',
                      name: '',
                      contextWindow: String(DEFAULT_CONTEXT_WINDOW),
                      maxTokens: String(DEFAULT_MAX_TOKENS),
                      input: ['text'],
                      reasoning: '',
                      defaultEffort: '',
                      enabled: true,
                      raw: {},
                    },
                  ],
                }
              : route,
          ),
        )
        setExpanded(previous => ({ ...previous, [key]: true }))
      }, [])

      const removeModel = React.useCallback((routeId, key) => {
        dirty.current = true
        setRoutes(previous =>
          previous.map(route =>
            route.id === routeId
              ? { ...route, models: route.models.filter(model => model.key !== key) }
              : route,
          ),
        )
      }, [])

      const toggleExpanded = React.useCallback(key => {
        setExpanded(previous => ({ ...previous, [key]: !previous[key] }))
      }, [])

      /**
       * Unlock one endpoint for editing, or lock it again. Locking discards an unsaved
       * edit, because the lock exists to protect the stored URL rather than to stage one.
       */
      const toggleLock = React.useCallback(
        routeId => {
          const open = !unlocked[routeId]
          setUnlocked({ ...unlocked, [routeId]: open })
          if (open) return
          const stored = snapshot && snapshot.routes.find(route => route.id === routeId)
          const draft = routes.find(route => route.id === routeId)
          if (stored && draft && draft.baseURL !== stored.baseURL) {
            changeRoute(routeId, { baseURL: stored.baseURL })
          }
        },
        [unlocked, snapshot, routes, changeRoute],
      )

      /** First invalid draft, or null when the catalogue can be written safely. */
      const validationProblem = React.useCallback(() => {
        for (const route of routes) {
          const endpoint = route.baseURL.trim()
          if (!/^https?:\/\/[^\s]+$/i.test(endpoint)) return t('endpointInvalid', { id: route.id })
          const duplicates = duplicateIdsOf(route.models)
          for (const model of route.models) {
            const id = model.id.trim()
            if (!id) return t('modelIdRequired')
            if (duplicates.has(id)) return t('modelIdDuplicate', { id })
            if (!validCapacity(model.contextWindow) || !validCapacity(model.maxTokens)) {
              return t('capacityInvalid', { id })
            }
            const levels = parseEfforts(model.reasoning)
            const defaultEffort = model.defaultEffort.trim()
            if (defaultEffort && !Object.prototype.hasOwnProperty.call(levels, defaultEffort)) {
              return t('effortInvalid', { id })
            }
          }
        }
        return null
      }, [routes, t])

      if (failure) {
        return h('div', { style: styles.page }, heading(t), h('p', { style: styles.notice }, failure))
      }
      if (!snapshot) {
        return h(
          'div',
          { style: styles.page },
          heading(t),
          h('p', { style: styles.hint }, controller ? t('loading') : t('waiting')),
        )
      }
      if (!snapshot.available) {
        return h('div', { style: styles.page }, heading(t), h('p', { style: styles.hint }, t('unavailable')))
      }

      const nextKeyName = () => {
        const used = new Set(snapshot.keys.map(entry => entry.ref))
        let index = 2
        let name = `${KEY_STEM}_${index}`
        while (used.has(name)) {
          index += 1
          name = `${KEY_STEM}_${index}`
        }
        return name
      }

      const addKey = () => {
        // A key write also persists the current catalogue draft, so an invalid
        // draft must be refused here as well as on the save button.
        const problem = validationProblem()
        if (problem) {
          setNotice({ kind: 'error', text: problem })
          return
        }
        const name = nextKeyName()
        const overrides = {}
        for (const route of routes) overrides[route.id] = [...route.extraRefs, name]
        void run(
          t('keyFailed'),
          async () => {
            await controller.save(desired({ extraRefs: overrides }))
            clearDirty()
          },
          t('keyAdded'),
        )
      }

      const removeKey = ref => {
        const problem = validationProblem()
        if (problem) {
          setNotice({ kind: 'error', text: problem })
          return
        }
        const overrides = {}
        for (const route of routes) overrides[route.id] = route.extraRefs.filter(entry => entry !== ref)
        // A reference that is still some route's primary keeps its credential value.
        const stillPrimary = routes.some(route => route.apiKeyEnv === ref)
        void run(
          t('keyFailed'),
          async () => {
            await controller.save(desired({ extraRefs: overrides }))
            clearDirty()
            if (stillPrimary) return
            try {
              await controller.clearKey(ref)
            } catch {
              /* the slot is gone either way */
            }
          },
          t('keyRemoved'),
        )
      }

      /**
       * One click on a model checkbox is one write: the whole catalogue of that route is
       * persisted immediately, so hiding a model never needs a second confirmation. The
       * endpoint is sent as stored, so an endpoint that happens to be unlocked for editing
       * is not saved half-typed by an unrelated click.
       */
      const setModelEnabled = route => (model, next) => {
        const problem = validationProblem()
        if (problem) {
          setNotice({ kind: 'error', text: problem })
          return
        }
        const models = route.models.map(entry => (entry.key === model.key ? { ...entry, enabled: next } : entry))
        const baseURL = {}
        for (const entry of snapshot.routes) baseURL[entry.id] = entry.baseURL
        // An endpoint that is unlocked for editing is not part of this write, so its draft
        // has to survive the reload that follows: keep the page dirty and move the toggled
        // catalogue into the drafts, instead of re-locking everything.
        const keepEndpointDrafts = Object.keys(unlocked).length > 0
        void run(
          t('saveFailed'),
          async () => {
            await controller.save(desired({ models: { [route.id]: models }, baseURL }))
            if (!keepEndpointDrafts) {
              clearDirty()
              return
            }
            setRoutes(previous =>
              previous.map(entry => (entry.id === route.id ? { ...entry, models } : entry)),
            )
            dirty.current = true
          },
          next ? t('modelShown') : t('modelHidden'),
        )
      }

      const saveAll = () => {
        const problem = validationProblem()
        if (problem) {
          setNotice({ kind: 'error', text: problem })
          return
        }
        void run(
          t('saveFailed'),
          async () => {
            await controller.save(desired())
            clearDirty()
          },
          t('saved'),
        )
      }

      const saveDisabled = busy || !snapshot.writable

      const field = (label, control, hint, wide) =>
        h(
          'div',
          { style: wide ? { ...styles.field, ...styles.modelWide } : styles.field },
          h('span', { style: styles.label }, label),
          control,
          hint ? h('p', { style: styles.hint }, hint) : null,
        )

      const modelEditor = (route, model, duplicates) => {
        const open = expanded[model.key] === true
        const id = model.id.trim()
        const invalid = !id || duplicates.has(id)
        // A row added on this page follows the documented capacity of the id being
        // typed until a capacity is retuned by hand; a shipped row never moves on its own.
        const fresh = model.key.startsWith('new\u0000') && model.capacityTouched !== true
        const documented = documentedCapacity(id)
        const retuned =
          Number(model.contextWindow) !== documented.contextWindow ||
          Number(model.maxTokens) !== documented.maxTokens
        const resetCapacity = () => {
          changeModel(route.id, model.key, {
            contextWindow: String(documented.contextWindow),
            maxTokens: String(documented.maxTokens),
            capacityTouched: true,
          })
        }
        return h(
          'div',
          { key: model.key, style: styles.modelCard },
          h(
            'div',
            { style: styles.modelHead },
            h(
              'label',
              { style: styles.modelToggle, title: t('modelEnabled') },
              h('input', {
                type: 'checkbox',
                checked: model.enabled,
                disabled: saveDisabled,
                'aria-label': t('modelEnabled'),
                // Saved on click: hiding a model is a one-step action, not a draft.
                onChange: event => setModelEnabled(route)(model, event.target.checked),
              }),
            ),
            h('input', {
              type: 'text',
              style: {
                ...styles.input,
                ...(invalid ? styles.inputInvalid : {}),
                flex: '1 1 170px',
                width: 'auto',
              },
              value: model.id,
              placeholder: t('modelId'),
              title: t('modelId'),
              'aria-label': t('modelId'),
              spellCheck: false,
              disabled: saveDisabled,
              onChange: event => {
                const next = event.target.value
                const patch = { id: next }
                if (fresh) {
                  const capacity = documentedCapacity(next)
                  patch.contextWindow = String(capacity.contextWindow)
                  patch.maxTokens = String(capacity.maxTokens)
                }
                changeModel(route.id, model.key, patch)
              },
            }),
            h('input', {
              type: 'text',
              style: { ...styles.input, flex: '1 1 170px', width: 'auto' },
              value: model.name,
              placeholder: t('modelName'),
              title: t('modelName'),
              'aria-label': t('modelName'),
              disabled: saveDisabled,
              onChange: event => changeModel(route.id, model.key, { name: event.target.value }),
            }),
            h(
              'button',
              {
                type: 'button',
                style: styles.buttonSmall,
                disabled: busy,
                onClick: () => toggleExpanded(model.key),
              },
              open ? t('modelLess') : t('modelMore'),
            ),
            h(
              'button',
              {
                type: 'button',
                style: styles.buttonSmall,
                disabled: saveDisabled,
                onClick: () => removeModel(route.id, model.key),
              },
              t('removeModel'),
            ),
          ),
          open
            ? h(
                'div',
                { style: styles.modelFields },
                field(
                  t('contextWindow'),
                  h('input', {
                    type: 'number',
                    min: 1,
                    step: 1,
                    style: styles.input,
                    value: model.contextWindow,
                    'aria-label': t('contextWindow'),
                    disabled: saveDisabled,
                    onChange: event =>
                      changeModel(route.id, model.key, {
                        contextWindow: event.target.value,
                        capacityTouched: true,
                      }),
                  }),
                ),
                field(
                  t('maxTokens'),
                  h('input', {
                    type: 'number',
                    min: 1,
                    step: 1,
                    style: styles.input,
                    value: model.maxTokens,
                    'aria-label': t('maxTokens'),
                    disabled: saveDisabled,
                    onChange: event =>
                      changeModel(route.id, model.key, {
                        maxTokens: event.target.value,
                        capacityTouched: true,
                      }),
                  }),
                ),
                retuned
                  ? h(
                      'div',
                      { style: { ...styles.row, ...styles.modelWide } },
                      h(
                        'p',
                        { style: styles.hint },
                        t('capacityDefault', {
                          contextWindow: documented.contextWindow,
                          maxTokens: documented.maxTokens,
                        }),
                      ),
                      h(
                        'button',
                        { type: 'button', style: styles.buttonSmall, disabled: saveDisabled, onClick: resetCapacity },
                        t('resetCapacity'),
                      ),
                    )
                  : null,
                field(
                  t('inputTypes'),
                  h(
                    'div',
                    { style: styles.row },
                    h(
                      'label',
                      { style: styles.modelToggle },
                      h('input', {
                        type: 'checkbox',
                        checked: model.input.includes('text'),
                        disabled: saveDisabled,
                        onChange: event => {
                          const next = event.target.checked
                            ? [...new Set([...model.input, 'text'])]
                            : model.input.filter(entry => entry !== 'text')
                          changeModel(route.id, model.key, { input: next.length ? next : ['text'] })
                        },
                      }),
                      h('span', null, t('inputText')),
                    ),
                    h(
                      'label',
                      { style: styles.modelToggle },
                      h('input', {
                        type: 'checkbox',
                        checked: model.input.includes('image'),
                        disabled: saveDisabled,
                        onChange: event => {
                          const next = event.target.checked
                            ? [...new Set([...model.input, 'image'])]
                            : model.input.filter(entry => entry !== 'image')
                          changeModel(route.id, model.key, { input: next.length ? next : ['text'] })
                        },
                      }),
                      h('span', null, t('inputImage')),
                    ),
                  ),
                ),
                field(
                  t('defaultEffort'),
                  h('input', {
                    type: 'text',
                    style: styles.input,
                    value: model.defaultEffort,
                    placeholder: 'medium',
                    'aria-label': t('defaultEffort'),
                    disabled: saveDisabled,
                    onChange: event => changeModel(route.id, model.key, { defaultEffort: event.target.value }),
                  }),
                ),
                field(
                  t('reasoning'),
                  h('input', {
                    type: 'text',
                    style: styles.input,
                    value: model.reasoning,
                    placeholder: 'low, medium, high',
                    'aria-label': t('reasoning'),
                    disabled: saveDisabled,
                    onChange: event => changeModel(route.id, model.key, { reasoning: event.target.value }),
                  }),
                  t('reasoningHint'),
                  true,
                ),
                model.input.includes('image')
                  ? h('p', { style: { ...styles.hint, ...styles.modelWide } }, t('imageHint'))
                  : null,
              )
            : null,
        )
      }

      return h(
        'div',
        { style: styles.page },

        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          heading(t),
          h('p', { style: styles.intro }, t('intro')),
        ),

        h(
          'div',
          { style: styles.card },
          h(
            'label',
            { style: { ...styles.row, cursor: 'pointer' } },
            h('input', {
              type: 'checkbox',
              checked: enabled,
              disabled: saveDisabled,
              onChange: event => {
                dirty.current = true
                setEnabled(event.target.checked)
              },
            }),
            h('span', { style: { fontWeight: 600 } }, t('enabled')),
          ),
          h('p', { style: styles.hint }, t('enabledHint')),
        ),

        h('h3', { style: styles.sectionTitle }, t('keys')),
        h('p', { style: styles.hint }, t('keysHint')),

        ...snapshot.keys.map(entry =>
          h(
            'div',
            { key: `key-${entry.ref}`, style: styles.card },
            h(
              'div',
              { style: styles.cardHead },
              h('span', { style: styles.chip }, entry.ref),
              h(
                'span',
                { style: { ...styles.notice, color: stateColor(entry.configured) } },
                `● ${entry.configured ? t('configured') : t('missing')}`,
              ),
            ),
            h(
              'div',
              { style: styles.row },
              h('input', {
                type: 'password',
                autoComplete: 'new-password',
                'aria-label': entry.ref,
                style: { ...styles.input, flex: '1 1 240px', width: 'auto' },
                placeholder: t('keyPlaceholder'),
                value: keyDrafts[entry.ref] || '',
                disabled: saveDisabled,
                onChange: event => setKeyDrafts({ ...keyDrafts, [entry.ref]: event.target.value }),
              }),
              h(
                'button',
                {
                  type: 'button',
                  style: styles.button,
                  disabled: saveDisabled || !(keyDrafts[entry.ref] || '').trim(),
                  onClick: () => {
                    const value = (keyDrafts[entry.ref] || '').trim()
                    void run(
                      t('keyFailed'),
                      async () => {
                        await controller.setKey(entry.ref, value)
                        setKeyDrafts({ ...keyDrafts, [entry.ref]: '' })
                      },
                      t('keySaved'),
                    )
                  },
                },
                t('saveKey'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: styles.button,
                  disabled: saveDisabled || !entry.configured,
                  onClick: () => void run(t('keyFailed'), () => controller.clearKey(entry.ref), t('keyCleared')),
                },
                t('clearKey'),
              ),
              entry.removable
                ? h(
                    'button',
                    { type: 'button', style: styles.button, disabled: saveDisabled, onClick: () => removeKey(entry.ref) },
                    t('removeKey'),
                  )
                : null,
            ),
          ),
        ),

        h(
          'div',
          { style: styles.row },
          h(
            'button',
            { type: 'button', style: styles.button, disabled: saveDisabled, onClick: addKey },
            t('addKey'),
          ),
        ),

        h('h3', { style: styles.sectionTitle }, t('routes')),

        ...routes.map(route => {
          const duplicates = duplicateIdsOf(route.models)
          const enabledCount = route.models.filter(model => model.enabled !== false).length
          const openEndpoint = unlocked[route.id] === true
          return h(
            'div',
            { key: `route-${route.id}`, style: styles.card },
            h(
              'div',
              { style: styles.cardHead },
              h('h4', { style: styles.cardTitle }, route.displayName || route.id),
              h('span', { style: styles.chip }, route.id),
              h('span', { style: styles.chip, title: route.api }, API_LABEL[route.api] || route.api),
              h('span', { style: styles.hint }, t('modelCount', { enabled: enabledCount, total: route.models.length })),
            ),
            field(
              t('routeName'),
              h('input', {
                id: `hku-name-${route.id}`,
                type: 'text',
                style: styles.input,
                value: route.displayName,
                placeholder: route.id,
                'aria-label': t('routeName'),
                disabled: saveDisabled,
                onChange: event => changeRoute(route.id, { displayName: event.target.value }),
              }),
              t('routeNameHint'),
            ),
            field(
              t('endpoint'),
              h(
                'div',
                { style: styles.row },
                h('input', {
                  id: `hku-base-${route.id}`,
                  type: 'url',
                  style: {
                    ...styles.input,
                    flex: '1 1 300px',
                    width: 'auto',
                    ...(openEndpoint ? {} : styles.inputLocked),
                  },
                  value: route.baseURL,
                  readOnly: !openEndpoint,
                  title: openEndpoint ? t('endpointUnlocked') : t('endpointLocked'),
                  'aria-label': t('endpoint'),
                  'aria-readonly': openEndpoint ? 'false' : 'true',
                  spellCheck: false,
                  disabled: saveDisabled,
                  onChange: event => changeRoute(route.id, { baseURL: event.target.value }),
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    style: {
                      ...styles.iconButton,
                      ...(openEndpoint ? styles.iconButtonOpen : {}),
                    },
                    'aria-label': openEndpoint ? t('lockEndpoint') : t('unlockEndpoint'),
                    'aria-pressed': openEndpoint ? 'true' : 'false',
                    title: openEndpoint ? t('lockEndpoint') : t('unlockEndpoint'),
                    disabled: saveDisabled,
                    onClick: () => toggleLock(route.id),
                  },
                  lockIcon(openEndpoint),
                ),
              ),
              openEndpoint ? t('endpointUnlockedHint') : null,
            ),
            h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
              h('span', { style: styles.label }, t('models')),
              h('p', { style: styles.hint }, t('modelsHint')),
              route.models.length
                ? h(
                    'div',
                    { style: styles.modelList },
                    route.models.map(model => modelEditor(route, model, duplicates)),
                  )
                : h('p', { style: styles.hint }, t('noModels')),
              h(
                'div',
                { style: styles.row },
                h(
                  'button',
                  {
                    type: 'button',
                    style: styles.button,
                    disabled: saveDisabled,
                    onClick: () => addModel(route.id),
                  },
                  t('addModel'),
                ),
              ),
            ),
          )
        }),

        h(
          'div',
          { style: styles.row },
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: saveDisabled,
              onClick: saveAll,
            },
            busy ? t('saving') : t('save'),
          ),
          notice
            ? h(
                'span',
                {
                  style: {
                    ...styles.notice,
                    color:
                      notice.kind === 'ok'
                        ? 'var(--dsw-alias-state-success-primary)'
                        : 'var(--dsw-alias-state-error-primary)',
                  },
                },
                notice.text,
              )
            : null,
        ),

        h('p', { style: styles.hint }, snapshot.writable ? t('testHint') : t('readOnly')),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const controller = createController(ctx)

        const translate = (key, params) => {
          let active = 'en'
          try {
            // `ctx.get` is the guard-free accessor: `ctx.locale` throws unless this
            // module injects `locale`, which would leave every string in English.
            const service = typeof ctx.get === 'function' ? ctx.get('locale') : ctx.locale
            const locale = service && service.getLocale ? service.getLocale() : undefined
            active = locale && locale.active ? String(locale.active) : 'en'
          } catch {
            active = 'en'
          }
          const table = active.toLowerCase().startsWith('zh') ? COPY.zh : COPY.en
          let text = table[key] !== undefined ? table[key] : COPY.en[key]
          if (text === undefined) return key
          if (params) {
            for (const [name, value] of Object.entries(params)) text = text.split(`{${name}}`).join(String(value))
          }
          return text
        }

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'hku-llm',
              order: 25,
              label: () => translate('nav'),
              inject: () => ({ controller, t: translate }),
            },
            HkuSection,
          ),
        )
      },
    }
  },
})
