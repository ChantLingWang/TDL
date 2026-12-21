import assert from 'node:assert/strict'
import { apply } from '../src/dsh/host.js'

const after = [
  'export function validate(input) {',
  '  if (!input) {',
  '    return false',
  '  }',
  '  return check(input)',
  '}',
  'export function check(input) {',
  '  if (input.kind === "a") return 1',
  '  return 3',
  '}',
]
const summary = { turn: 4, cwd: '/repo', files: [{ path: 'src/validate.ts', display: 'src/validate.ts', added: 2, deleted: 1 }] }
const diffs = [{
  kind: 'text', path: 'src/validate.ts', display: 'src/validate.ts', before: true, after: true, coarse: false,
  hunks: [
    { oldStart: 1, oldLines: 6, newStart: 1, newLines: 6, lines: [' export function validate(input) {', '   if (!input) {', '-    return true', '+    return false', '   }', '   return check(input)', ' }'] },
    { oldStart: 7, oldLines: 4, newStart: 7, newLines: 4, lines: [' export function check(input) {', '   if (input.kind === "a") return 1', '-  return 2', '+  return 3', ' }'] },
  ],
}]
const aiPlan = { steps: [
  { title: '入口：校验输入', annotation: '校验入参并继续调用 check。', file: 0, hunks: ['0:0'], range: [1, 6], refs: [{ label: 'check 的实现', file: 'src/validate.ts', startLine: 7, endLine: 10 }] },
  { title: '出口：判断 kind', annotation: '根据 kind 返回不同数值。', file: 0, hunks: ['0:1'], range: [7, 10], refs: [{ label: '反斜杠路径引用', file: 'src\\validate.ts', startLine: 7, endLine: 10 }] },
] }

function makeHarness(opts = {}) {
  const routes = new Map()
  const cleanups = []
  let planCalls = 0
  let noteCalls = 0
  let annotationAttempts = 0
  let llmMode = opts.llmMode || 'ok'
  let annotationMode = opts.annotationMode || 'ok'
  const annotationPrompts = []
  const ctx = {
    connection: { fetch: { register(route) { routes.set(route.path, route); return async () => {} } } },
    effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d) },
    workspaceChanges: {
      summary(sessionId, seq) { return seq === 4 ? summary : undefined },
      async diff(sessionId, seq, index) { return index === 0 ? diffs[0] : undefined },
    },
    workspaceFiles: {
      async scopeOf() { return { sessionId: 's1' } },
      async read(scope, path, range) {
        if (path !== 'src/validate.ts') throw new Error('not found')
        const start = range.offset
        const list = after.slice(start - 1, start - 1 + range.limit)
        return { offset: start, lines: list.length, text: list.join('\n'), eof: start - 1 + list.length >= after.length }
      },
    },
    llm: {
      listProviders() { return [{ id: 'fake', name: 'Fake' }] },
      async listModels() { return [{ id: 'fake-model', name: 'Fake model' }] },
      stream(llmOpts) {
        const fileName = opts.name || 'h'
        const isAnnotation = typeof llmOpts.system === 'string' && llmOpts.system.includes('line-by-line review notes')
        let text
        if (isAnnotation) {
          noteCalls++
          annotationPrompts.push({ system: llmOpts.system, user: llmOpts.messages[0].content[0].text, maxTokens: llmOpts.maxTokens })
          if (annotationMode === 'missing-once' && annotationAttempts++ === 0) text = JSON.stringify({ comments: [{ row: 1, text: '只有第一行' }] })
          else if (annotationMode === 'missing-always') text = JSON.stringify({ comments: [{ row: 1, text: '只有第一行' }] })
          else text = JSON.stringify({ comments: Array.from({ length: 24 }, (_, i) => ({ row: i + 1, text: fileName + ' note ' + (i + 1) })) })
        } else {
          planCalls++
          text = llmMode === 'garbage' ? 'not json at all' : JSON.stringify(aiPlan)
        }
        return (async function* () {
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
    get(name) { if (name === 'sessionQuery') return opts.sessionQuery; return undefined },
  }
  apply(ctx, {})
  function route(name) { return routes.get('/api/guided-review.' + name) }
  async function call(url) { return routes.get('/api/guided-review.plan').fetch(new Request('http://local' + url)) }
  async function callLines(url) { return routes.get('/api/guided-review.lines').fetch(new Request('http://local' + url)) }
  return {
    ctx, routes, call, callLines, route, cleanups, annotationPrompts,
    get planCalls() { return planCalls }, get noteCalls() { return noteCalls }, get llmCalls() { return planCalls + noteCalls },
    set llmMode(v) { llmMode = v }, set annotationMode(v) { annotationMode = v },
  }
}

const h = makeHarness()
let res = await h.call('/api/guided-review.plan?sessionId=s1&seq=4')
assert.equal(res.status, 200)
let body = await res.json()
assert.equal(body.ok, true)
assert.equal(body.plan.source, 'ai')
assert.equal(body.plan.steps.length, 2)
assert.equal(body.plan.steps[0].screens.length, 1)
assert.equal(body.plan.steps[0].screens[0].rows.length, 7)
assert.ok(body.plan.steps[0].screens[0].rows.some(r => r.kind === 'del' && r.text === '    return true'))
assert.ok(body.plan.steps[0].screens[0].rows.some(r => r.kind === 'add' && r.text === '    return false'))
assert.equal(body.plan.steps[0].refs.length, 1)
assert.equal(body.plan.steps[0].refs[0].lines.length, 7)
assert.equal(body.plan.steps[0].refs[0].lines[3].no, 7)
assert.equal(body.plan.steps[1].refs.length, 1, 'Windows-style reference paths must resolve')
assert.equal(body.plan.steps[1].refs[0].file, 'src/validate.ts')
assert.equal(body.plan.totals.screens, 2)
assert.equal(h.planCalls, 1)
res = await h.call('/api/guided-review.plan?sessionId=s1&seq=4')
body = await res.json()
assert.equal(h.planCalls, 1, 'cached plan must not call the model again')

// Per-line notes: generated on demand, validated, cached per screen.
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0')
assert.equal(res.status, 200)
body = await res.json()
assert.equal(body.ok, true)
assert.equal(body.notes.length, 7)
for (let i = 0; i < body.notes.length; i++) assert.equal(body.notes[i], 'h note ' + (i + 1))
assert.equal(h.noteCalls, 1)
assert.equal(h.planCalls, 1, 'line notes must not trigger a new plan')
assert.equal(h.annotationPrompts[0].maxTokens, 4000)
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0')
body = await res.json()
assert.equal(h.noteCalls, 1, 'cached notes must not call the model again')
assert.equal(body.notes.length, 7)
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=1&screen=0')
body = await res.json()
assert.equal(body.ok, true)
assert.equal(body.notes.length, 5)
assert.equal(h.noteCalls, 2)
console.log('host line-notes path OK')

// Request validation and cache errors.
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0')
assert.equal(res.status, 400)
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=9&screen=0')
assert.equal(res.status, 404)
body = await res.json()
assert.equal(body.error.code, 'unknown-step')
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=9')
assert.equal(res.status, 404)
body = await res.json()
assert.equal(body.error.code, 'unknown-screen')
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=99&step=0&screen=0')
assert.equal(res.status, 409)
body = await res.json()
assert.equal(body.error.code, 'plan-not-cached')

// Language is part of the plan cache key.
res = await h.call('/api/guided-review.plan?sessionId=s1&seq=4&lang=en')
body = await res.json()
assert.equal(body.plan.source, 'ai')
assert.equal(h.planCalls, 2)
res = await h.call('/api/guided-review.plan?sessionId=s1&seq=4&lang=en')
body = await res.json()
assert.equal(h.planCalls, 2, 'same-language plan must be cached')
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0&lang=en')
body = await res.json()
assert.equal(body.ok, true)
assert.equal(h.noteCalls, 3)
assert.ok(h.annotationPrompts[h.annotationPrompts.length - 1].system.includes('Write in English.'))
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0&lang=en')
assert.equal(h.noteCalls, 3)

// Refresh regenerates the plan and clears its cached notes.
res = await h.call('/api/guided-review.plan?sessionId=s1&seq=4&refresh=1')
body = await res.json()
assert.equal(res.status, 200)
assert.equal(body.plan.source, 'ai')
assert.equal(h.planCalls, 3)
res = await h.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0')
body = await res.json()
assert.equal(body.ok, true)
assert.equal(h.noteCalls, 4, 'refresh must clear cached notes')
res = await h.call('/api/guided-review.plan?sessionId=s1&seq=99')
assert.equal(res.status, 404)
body = await res.json()
assert.equal(body.error.code, 'snapshot-unavailable')
console.log('host validation/caching OK')

// Missing notes trigger one repair attempt; persistent misses become a 502.
const hm = makeHarness({ name: 'repair', annotationMode: 'missing-once' })
res = await hm.call('/api/guided-review.plan?sessionId=s1&seq=4')
assert.equal(res.status, 200)
res = await hm.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0')
body = await res.json()
assert.equal(res.status, 200)
assert.equal(body.ok, true)
assert.equal(hm.noteCalls, 2)
assert.equal(body.notes[0], '只有第一行')
assert.equal(body.notes.length, 7)
for (let i = 1; i < body.notes.length; i++) assert.equal(body.notes[i], 'repair note ' + (i + 1))
const hma = makeHarness({ annotationMode: 'missing-always' })
await hma.call('/api/guided-review.plan?sessionId=s1&seq=4')
res = await hma.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0')
assert.equal(res.status, 502)
body = await res.json()
assert.equal(body.error.code, 'annotation-failed')
assert.equal(hma.noteCalls, 2)
// Annotations can be retried after a failure (errors are not cached).
hma.annotationMode = 'ok'
res = await hma.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0')
body = await res.json()
assert.equal(res.status, 200)
assert.equal(body.notes.length, 7)
console.log('host annotation repair/error paths OK')

// Fallback plan path.
const hf = makeHarness({ llmMode: 'garbage' })
res = await hf.call('/api/guided-review.plan?sessionId=s1&seq=4')
body = await res.json()
assert.equal(body.ok, true)
assert.equal(body.plan.source, 'fallback')
assert.equal(body.plan.steps.length, 2)
assert.ok(body.plan.note)
// Notes can still be generated for fallback steps.
res = await hf.callLines('/api/guided-review.lines?sessionId=s1&seq=4&step=0&screen=0')
const fallbackNotes = await res.json()
assert.equal(res.status, 200)
assert.equal(fallbackNotes.ok, true)
assert.equal(fallbackNotes.notes.length, 7)
console.log('host integration (fallback path) OK; planCalls', hf.planCalls, 'noteCalls', hf.noteCalls)

// Turn lookup route for the visible turn-tail entry.
const lookup = {
  async listEvents(sessionId) {
    return [
      { seq: 4, type: 'workspace/changes' },
      { seq: 5, type: 'assistant/message' },
      { seq: 99, type: 'workspace/changes' },
    ]
  },
  async readEvent(req) { return { target: { data: { turn: req.seq === 4 ? 4 : 7 } } } },
}
const ht = makeHarness({ sessionQuery: lookup })
res = await ht.route('turns').fetch(new Request('http://local/api/guided-review.turns?sessionId=s1'))
assert.equal(res.status, 200)
body = await res.json()
assert.deepEqual(body.turns, [{ turn: 4, seq: 4 }])
const htnone = makeHarness()
res = await htnone.route('turns').fetch(new Request('http://local/api/guided-review.turns?sessionId=s1'))
assert.equal(res.status, 503)
console.log('host turn lookup route OK')
