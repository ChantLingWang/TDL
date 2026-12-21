/**
 * DSH adapter for dsh-guided-review.
 *
 * This is the ONLY Host file that reads DSH services. It translates
 * workspaceChanges / workspaceFiles / llm calls into the plain data model in
 * src/core and exposes a small self-owned HTTP API to our browser UI.
 */
import { buildTurnModel } from '../core/diff.js'
import { buildPlannerPrompt, extractJsonObject } from '../core/prompt.js'
import { buildFallbackPlan, finalizePlan, materializeAiPlan } from '../core/plan.js'
import { buildAnnotationPrompt, commentsToNotes, parseAnnotationReply, requiredRowIndexes } from '../core/annotate.js'

export const inject = ['connection', 'workspaceChanges', 'workspaceFiles', 'llm']

const PLUGIN_NAME = 'dsh-guided-review'
const PLUGIN_VERSION = '0.2.0'
const PLAN_TIMEOUT_MS = 180_000
const ANNOTATION_TIMEOUT_MS = 90_000
const MAX_CACHED_PLANS = 40
const ANNOTATION_MAX_TOKENS = 4000
function jsonResponse(value, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store' } })
}

function failure(code, message, status) {
  return jsonResponse({ ok: false, error: { code, message } }, status)
}

function errorText(error) {
  return String(error instanceof Error ? error.message : error).replace(/\s+/g, ' ').slice(0, 240)
}

function queryInt(value) {
  if (value === null || !/^\d+$/.test(value)) return undefined
  const n = Number(value)
  return Number.isSafeInteger(n) ? n : undefined
}

/** Compare workspace paths across platforms (Windows separators included). */
function slashPath(value) {
  return String(value).replace(/\\/g, '/')
}

/** Read a complete UTF-8 after-file page through the composed workspace filesystem. */
async function readAfterLines(ctx, scope, path, signal) {
  const page = await ctx.workspaceFiles.read(scope, path, { offset: 1, limit: 5000 }, signal)
  if (page.lines === 0) return []
  const lines = page.text.split('\n')
  if (lines.length > page.lines) lines.length = page.lines
  return lines
}

/**
 * Load one turn's summary, per-file diffs and after-text context.
 * Returns undefined when DSH no longer serves the turn snapshot.
 */
async function loadTurn(ctx, sessionId, seq, signal) {
  const summary = ctx.workspaceChanges.summary(sessionId, seq)
  if (summary === undefined) return undefined
  const diffs = new Array(summary.files.length)
  for (let i = 0; i < summary.files.length; i++) {
    signal.throwIfAborted()
    try {
      diffs[i] = await ctx.workspaceChanges.diff(sessionId, seq, i, signal)
    } catch (error) {
      if (signal.aborted) throw error
      diffs[i] = undefined
    }
  }
  let scope
  try { scope = await ctx.workspaceFiles.scopeOf(sessionId, signal) } catch { scope = undefined }
  const afterTexts = new Array(summary.files.length).fill(null)
  if (scope !== undefined) {
    for (let i = 0; i < summary.files.length; i++) {
      signal.throwIfAborted()
      const diff = diffs[i]
      if (diff === undefined || diff.kind !== 'text' || !diff.after) continue
      try { afterTexts[i] = await readAfterLines(ctx, scope, summary.files[i].path, signal) } catch { afterTexts[i] = null }
    }
  }
  return { model: buildTurnModel({ sessionId, seq, summary, diffs, afterTexts }), scope }
}

/** Prefer an explicit plugin config route, then DSH's default agent model. */
async function resolveRoute(ctx, config) {
  if (typeof config.provider === 'string' && config.provider !== ''
    && typeof config.model === 'string' && config.model !== '') {
    return { provider: config.provider, model: config.model }
  }
  try {
    const defaults = ctx.get('agentDefaultModel')
    const selection = defaults && typeof defaults.currentSelection === 'function' ? defaults.currentSelection() : undefined
    if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
      return { provider: selection.provider, model: selection.model }
    }
  } catch { /* optional service missing */ }
  try {
    for (const provider of ctx.llm.listProviders()) {
      try {
        const models = await ctx.llm.listModels(provider.id)
        if (models.length > 0) return { provider: provider.id, model: models[0].id }
      } catch { /* try the next provider */ }
    }
  } catch { /* no provider */ }
  return null
}

/** The model's least selectable reasoning effort, unless the row config overrides it. */
async function resolveEffort(ctx, route, config, signal) {
  if (typeof config.reasoningEffort === 'string' && config.reasoningEffort !== '') return config.reasoningEffort
  try {
    const info = await ctx.llm.resolveModelInfo(route.provider, route.model, signal)
    const efforts = info && info.reasoning && info.reasoning.efforts
    if (efforts && efforts.length > 0) return efforts[0].id
  } catch { /* no reasoning controls */ }
  return undefined
}

/** Stream one model call through ctx.llm and collect its text. */
async function callModel(ctx, route, options) {
  const {
    system, user, maxTokens, temperature, reasoningEffort, signal,
  } = options
  const stream = ctx.llm.stream({
    provider: route.provider,
    model: route.model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
    maxTokens,
    temperature,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    signal,
  })
  let text = ''
  let reason
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') text += chunk.text
    else if (chunk.type === 'finish') reason = chunk.reason
  }
  if (reason && reason.kind === 'error') {
    const failed = reason.failure
    throw new Error(failed && failed.message ? failed.message : 'model request failed')
  }
  if (reason && reason.kind === 'aborted') throw new Error('model request aborted')
  return text
}

/** Ask the configured model for one plan and validate its JSON against the turn model. */
async function generateAiPlan(ctx, model, config, signal, lang = 'zh') {
  const route = await resolveRoute(ctx, config)
  if (route === null) throw new Error('no configured model route')
  const prompt = buildPlannerPrompt(model, lang)
  const reasoningEffort = await resolveEffort(ctx, route, config, signal)
  const text = await callModel(ctx, route, {
    system: prompt.system,
    user: prompt.user,
    maxTokens: Number.isInteger(config.maxTokens) ? config.maxTokens : 12000,
    temperature: typeof config.temperature === 'number' ? config.temperature : 0.2,
    reasoningEffort,
    signal,
  })
  const raw = extractJsonObject(text)
  if (raw === undefined) throw new Error('model reply did not contain a valid JSON object')
  const validated = materializeAiPlan(model, raw, lang)
  if (!validated.ok) throw new Error('invalid plan: ' + validated.error)
  const plan = finalizePlan(model, validated.steps, 'ai', null, { provider: route.provider, model: route.model })
  await attachReferences(ctx, model, plan, signal)
  return plan
}

/**
 * Resolve the model's optional reference requests into actual numbered code
 * lines. Unknown paths or out-of-range lines are dropped; they never explode
 * the step view.
 */
async function attachReferences(ctx, model, plan, signal) {
  for (const step of plan.steps) {
    const out = []
    const rawRefs = Array.isArray(step.refs) ? step.refs : []
    for (const ref of rawRefs.slice(0, 3)) {
      if (!ref || typeof ref.label !== 'string' || ref.label.trim() === '') continue
      if (typeof ref.file !== 'string' || ref.file === '') continue
      if (!Number.isInteger(ref.startLine) || !Number.isInteger(ref.endLine) || ref.startLine < 1 || ref.endLine < ref.startLine) continue
      if (ref.endLine - ref.startLine > 120) continue
      const refFile = slashPath(ref.file).replace(/^\.\//, '')
      let listed = model.files.find(f => slashPath(f.path) === refFile || slashPath(f.display) === refFile)
      if (listed === undefined) listed = model.files.find(f => slashPath(f.display).endsWith('/' + refFile) || slashPath(f.path).endsWith('/' + refFile))
      let lines
      if (listed && listed.afterLines !== null) {
        if (ref.endLine > listed.afterLines.length) continue
        lines = listed.afterLines
      } else {
        try {
          const scope = await ctx.workspaceFiles.scopeOf(plan.sessionId, signal)
          if (scope === undefined) continue
          const from = Math.max(1, ref.startLine - 3)
          const to = ref.endLine + 3
          const page = await ctx.workspaceFiles.read(scope, listed ? listed.path : refFile, { offset: from, limit: to - from + 1 }, signal)
          if (page.lines === 0) continue
          lines = page.text.split('\n')
        } catch { continue }
      }
      const from = Math.max(1, ref.startLine - 3)
      const to = Math.min(lines.length, ref.endLine + 3)
      if (to < ref.startLine) continue
      const snippet = []
      for (let no = from; no <= to; no++) snippet.push({ no, text: lines[no - 1] })
      out.push({ id: 's' + step.index + 'r' + out.length, label: ref.label.trim().slice(0, 120), file: refFile, startLine: ref.startLine, endLine: ref.endLine, snippetStart: from, snippetEnd: to, lines: snippet })
    }
    step.refs = out
  }
}

/**
 * Ask the model for per-line notes for one screen. Every non-blank target row
 * must receive a note; one repair attempt is made with the missing row ids.
 */
async function generateScreenNotes(ctx, step, screenIndex, config, lang, signal) {
  const route = await resolveRoute(ctx, config)
  if (route === null) throw new Error('no configured model route')
  const rows = step.screens[screenIndex].rows
  const required = requiredRowIndexes(rows)
  if (required.length === 0) return rows.map(() => null)
  const collected = new Map()
  const reasoningEffort = await resolveEffort(ctx, route, config, signal)
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = buildAnnotationPrompt(step, screenIndex, lang)
    let user = prompt.user
    if (attempt > 0) {
      const missed = required.filter(i => !collected.has(i))
      user += '\n\nYour previous reply missed target rows: ' + missed.map(i => i + 1).join(', ')
        + '. Return the complete JSON object again, with one note for every non-blank target row.'
    }
    const text = await callModel(ctx, route, {
      system: prompt.system,
      user,
      maxTokens: Number.isInteger(config.annotationMaxTokens) ? config.annotationMaxTokens : ANNOTATION_MAX_TOKENS,
      temperature: typeof config.temperature === 'number' ? config.temperature : 0.2,
      reasoningEffort,
      signal,
    })
    const parsed = parseAnnotationReply(text, rows)
    for (const c of parsed.comments) if (!collected.has(c.row)) collected.set(c.row, c.text)
    if (required.every(i => collected.has(i))) break
  }
  const missing = required.filter(i => !collected.has(i))
  if (missing.length > 0) throw new Error('model reply missed per-line notes for ' + missing.length + ' row(s)')
  return commentsToNotes(rows, [...collected.entries()].map(([row, text]) => ({ row, text })))
}

/** Copy-safe planner failure text. */
function fallbackNote(error) {
  return errorText(error) || 'planner unavailable'
}

/**
 * Host plugin body. Keeps a small in-memory plan cache keyed by Session + seq + lang;
 * the underlying snapshot has the same lifetime, so no disk state is needed.
 */
export function apply(ctx, config = {}) {
  const plans = new Map()
  const pending = new Map()
  const annotations = new Map()
  const annotationPending = new Map()
  const lifetime = new AbortController()

  ctx.effect(() => async () => {
    lifetime.abort()
    const tasks = [...pending.values()]
    for (const perPlan of annotationPending.values()) for (const task of perPlan.values()) tasks.push(task)
    await Promise.allSettled(tasks)
    plans.clear()
    pending.clear()
    annotations.clear()
    annotationPending.clear()
  }, 'guided-review: plan cache lifetime')

  function cacheKey(sessionId, seq, lang) { return sessionId + ':' + seq + ':' + lang }
  function clearAnnotations(key) { annotations.delete(key); annotationPending.delete(key) }

  async function getPlan(sessionId, seq, refresh, requestSignal, lang = 'zh') {
    const key = cacheKey(sessionId, seq, lang)
    if (!refresh && plans.has(key)) return plans.get(key)
    if (pending.has(key)) return pending.get(key)
    if (refresh) clearAnnotations(key)
    let task
    task = (async () => {
      const signal = AbortSignal.any([requestSignal, lifetime.signal, AbortSignal.timeout(PLAN_TIMEOUT_MS)])
      const loaded = await loadTurn(ctx, sessionId, seq, signal)
      if (loaded === undefined) return undefined
      let plan
      const textHunks = loaded.model.files.reduce((n, f) => n + f.hunks.length, 0)
      if (textHunks === 0) {
        plan = buildFallbackPlan(loaded.model, lang === 'en' ? 'no text hunks' : '没有文本 diff', lang)
      } else {
        try {
          plan = await generateAiPlan(ctx, loaded.model, config, signal, lang)
        } catch (error) {
          if (requestSignal.aborted || lifetime.signal.aborted) throw error
          plan = buildFallbackPlan(loaded.model, fallbackNote(error), lang)
        }
      }
      if (plans.size >= MAX_CACHED_PLANS) {
        for (const oldKey of plans.keys()) {
          if (oldKey === key) continue
          plans.delete(oldKey)
          clearAnnotations(oldKey)
          break
        }
      }
      plans.set(key, plan)
      clearAnnotations(key)
      return plan
    })()
    pending.set(key, task)
    const clear = () => { if (pending.get(key) === task) pending.delete(key) }
    task.then(clear, clear)
    return task
  }

  /**
   * Return the turns of one Session that still have a live workspaceChanges
   * snapshot. This lets the visible turn-tail entry point resolve turn -> seq.
   */
  async function handleTurns(request) {
    const url = new URL(request.url)
    const sessionId = url.searchParams.get('sessionId')
    if (!sessionId) return failure('bad-request', 'sessionId is required', 400)
    const sessionQuery = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : undefined
    if (!sessionQuery || typeof sessionQuery.listEvents !== 'function' || typeof sessionQuery.readEvent !== 'function') {
      return failure('session-query-unavailable', 'session query service is unavailable', 503)
    }
    try {
      // filterEvents only sees events with semantic text; workspace/changes is log-only.
      // Read the lightweight event records and inspect the matching seqs instead.
      const records = await sessionQuery.listEvents(sessionId)
      const recent = records.filter(record => record.type === 'workspace/changes').slice(-200)
      const byTurn = new Map()
      for (const record of recent) {
        const seq = record.seq
        if (ctx.workspaceChanges.summary(sessionId, seq) === undefined) continue
        const read = await sessionQuery.readEvent({ sessionId, seq, before: 0, after: 0 }, request.signal)
        const data = read && read.target && read.target.data
        if (!data || !Number.isInteger(data.turn)) continue
        const previous = byTurn.get(data.turn)
        if (previous === undefined || seq > previous.seq) byTurn.set(data.turn, { turn: data.turn, seq })
      }
      const turns = [...byTurn.values()].sort((a, b) => a.turn - b.turn)
      return jsonResponse({ ok: true, turns })
    } catch (error) {
      return failure('turns-failed', errorText(error), 500)
    }
  }

  async function handlePlan(request) {
    const url = new URL(request.url)
    const sessionId = url.searchParams.get('sessionId')
    const seq = queryInt(url.searchParams.get('seq'))
    if (!sessionId || seq === undefined) return failure('bad-request', 'sessionId and seq are required', 400)
    const refresh = url.searchParams.get('refresh') === '1'
    const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'zh'
    try {
      const plan = await getPlan(sessionId, seq, refresh, request.signal, lang)
      if (plan === undefined) {
        return failure('snapshot-unavailable', '这一轮的变更快照已不可用（Host 可能已重启，或 Session 已释放）。', 404)
      }
      return jsonResponse({ ok: true, plan })
    } catch (error) {
      if (request.signal.aborted) return failure('aborted', 'request aborted', 499)
      return failure('plan-failed', errorText(error), 500)
    }
  }

  async function handleLines(request) {
    const url = new URL(request.url)
    const sessionId = url.searchParams.get('sessionId')
    const seq = queryInt(url.searchParams.get('seq'))
    const stepIndex = queryInt(url.searchParams.get('step'))
    const screenIndex = queryInt(url.searchParams.get('screen'))
    if (!sessionId || seq === undefined || stepIndex === undefined || screenIndex === undefined) {
      return failure('bad-request', 'sessionId, seq, step and screen are required', 400)
    }
    const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'zh'
    const key = cacheKey(sessionId, seq, lang)
    const plan = plans.get(key)
    if (plan === undefined) {
      return failure('plan-not-cached', lang === 'en'
        ? 'The review plan for this segment is no longer cached on the Host. Reopen or regenerate the review.'
        : '这一段的 Review 计划已不在 Host 内存中，请重新打开或重新生成。', 409)
    }
    const step = plan.steps[stepIndex]
    if (!step) return failure('unknown-step', 'step is out of range', 404)
    const screen = step.screens[screenIndex]
    if (!screen) return failure('unknown-screen', 'screen is out of range', 404)
    const screenKey = stepIndex + ':' + screenIndex
    const cached = annotations.get(key)
    if (cached !== undefined && cached.has(screenKey)) return jsonResponse({ ok: true, notes: cached.get(screenKey) })
    let perPending = annotationPending.get(key)
    if (perPending === undefined) { perPending = new Map(); annotationPending.set(key, perPending) }
    let task = perPending.get(screenKey)
    if (task === undefined) {
      task = (async () => {
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(ANNOTATION_TIMEOUT_MS)])
        const notes = await generateScreenNotes(ctx, step, screenIndex, config, lang, signal)
        // Cache only if this exact plan is still current (a refresh may have replaced it).
        if (plans.get(key) === plan) {
          let perPlan = annotations.get(key)
          if (perPlan === undefined) { perPlan = new Map(); annotations.set(key, perPlan) }
          perPlan.set(screenKey, notes)
        }
        return notes
      })()
      perPending.set(screenKey, task)
      const clear = () => {
        const p = annotationPending.get(key)
        if (p && p.get(screenKey) === task) {
          p.delete(screenKey)
          if (p.size === 0) annotationPending.delete(key)
        }
      }
      task.then(clear, clear)
    }
    try {
      const notes = await task
      return jsonResponse({ ok: true, notes })
    } catch (error) {
      return failure('annotation-failed', errorText(error), 502)
    }
  }

  const routes = [
    {
      path: '/api/guided-review.health',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => jsonResponse({ ok: true, name: PLUGIN_NAME, version: PLUGIN_VERSION, cached: plans.size, pending: pending.size }),
    },
    {
      path: '/api/guided-review.plan',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: handlePlan,
    },
    {
      path: '/api/guided-review.lines',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: handleLines,
    },
    {
      path: '/api/guided-review.turns',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: handleTurns,
    },
  ]
  for (const route of routes) ctx.effect(() => ctx.connection.fetch.register(route), 'guided-review: ' + route.path)
}
