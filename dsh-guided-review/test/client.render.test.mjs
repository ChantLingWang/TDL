import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire('/tmp/gr-testdeps/')
const React = require('react')
const TestRenderer = require('react-test-renderer')
const { act } = TestRenderer

let loaded = null
globalThis.window = {
  __ModuleLoader__: { load(entry) { loaded = entry } },
  addEventListener() {}, removeEventListener() {},
}
await import('../client.js')

const plan = {
  version: 1, key: 's1:5:4', sessionId: 's1', seq: 5, turn: 4, cwd: '/repo', source: 'ai', note: null,
  model: { provider: 'fake', model: 'fake' }, generatedAt: new Date().toISOString(),
  totals: { steps: 2, screens: 3, files: 1 },
  steps: [
    { index: 0, title: '入口：校验输入', annotation: '校验入参并继续调用 check。', fileIndex: 0, filePath: 'src/validate.ts', fileDisplay: 'src/validate.ts', range: [1, 6], hunks: ['0:0'],
      screens: [
        { rows: [{ kind: 'context', new: 1, text: 'export function validate(input) {' }, { kind: 'context', new: 2, text: '  if (!input) {' }, { kind: 'del', old: 3, text: '    return true' }, { kind: 'add', new: 3, text: '    return false' }, { kind: 'context', new: 4, text: '  }' }] },
        { rows: [{ kind: 'context', new: 5, text: '  return check(input)' }, { kind: 'context', new: 6, text: '}' }] },
      ],
      refs: [{ id: 's0r0', label: 'check 的实现', file: 'src/validate.ts', startLine: 7, endLine: 10, snippetStart: 4, snippetEnd: 10, lines: [{ no: 4, text: '  }' }, { no: 7, text: 'export function check(input) {' }, { no: 8, text: '  if (input.kind === "a") return 1' }, { no: 9, text: '  return 3' }, { no: 10, text: '}' }] }] },
    { index: 1, title: '出口：判断 kind', annotation: '根据 kind 返回不同数值。', fileIndex: 0, filePath: 'src/validate.ts', fileDisplay: 'src/validate.ts', range: [7, 10], hunks: ['0:1'],
      screens: [{ rows: [{ kind: 'context', new: 7, text: 'export function check(input) {' }, { kind: 'context', new: 8, text: '  if (input.kind === "a") return 1' }, { kind: 'del', old: 9, text: '  return 2' }, { kind: 'add', new: 9, text: '  return 3' }, { kind: 'context', new: 10, text: '}' }] }],
      refs: [] },
  ],
}

let fetches = []
let noteRequests = []
let notesMode = 'ok'
const planResponse = { ok: true, plan }
globalThis.fetch = async (url) => {
  const u = String(url)
  fetches.push(u)
  if (u.includes('/api/guided-review.health')) return { ok: true, json: async () => ({ ok: true }) }
  if (u.includes('/api/guided-review.turns')) return { ok: true, json: async () => ({ ok: true, turns: [{ turn: 4, seq: 5 }] }) }
  if (u.includes('/api/guided-review.lines')) {
    noteRequests.push(u)
    if (notesMode === 'fail') return { ok: false, status: 502, json: async () => ({ ok: false, error: { code: 'annotation-failed', message: 'no notes' } }) }
    const params = new URL(u, 'http://local').searchParams
    const step = Number(params.get('step'))
    const screen = Number(params.get('screen'))
    const rows = plan.steps[step].screens[screen].rows
    return { ok: true, status: 200, json: async () => ({ ok: true, notes: rows.map((row, i) => row.text.trim() ? 'AI注 ' + step + '-' + screen + '-' + i : null) }) }
  }
  return { ok: true, status: 200, json: async () => planResponse }
}

let lastCopy = null
function trans(key, params) {
  let s = (lastCopy && lastCopy.zh[key]) || key
  if (params) s = s.replace(/\{(\w+)\}/g, (m, n) => n in params ? String(params[n]) : m)
  return s
}

const registrations = [], types = [], openResourceCalls = [], openContentCalls = []
const ctx = {
  effect(fn) { const d = fn(); return d },
  slots: { inject(name, cb) { return cb() }, register(options, component) { registrations.push({ ...options, component }); return () => {} } },
  locale: { register(ns, copy) { lastCopy = copy; return () => {} }, bind() { return trans } },
  sidebarRightTabs: { register(def) { types.push(def); return () => {} } },
  sidebarRight: { openResource(...args) { openResourceCalls.push(args) }, openContent(...args) { openContentCalls.push(args) } },
}
const plugin = loaded.factory(name => { if (name === 'react') return React; throw new Error('unexpected require ' + name) })
await plugin.apply(ctx)

const Tab = registrations.find(r => r.key === 'dsh-guided-review').component
const Ref = registrations.find(r => r.key === 'dsh-guided-review/ref').component
const Menu = registrations.find(r => r.id === 'guided-review.menu').component
const info = { tab: { contentId: 'dsh-resource://guided-review/session/s1/5/4', visible: true, navigation: { params: undefined, revision: 0 } }, sidebar: {}, panel: {} }
const useTabInfo = () => info

function textOf(node) { return JSON.stringify(node.toJSON()) }
function findButton(text) { return renderer.root.findAllByType('button').find(b => b.props.children === text) }
function noteCount(r) { return r.root.findAllByType('div').filter(n => n.props.className === 'dshgr-note').length }
async function settle(n = 1) {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}

let renderer
await act(async () => { renderer = TestRenderer.create(React.createElement(Tab, { useTabInfo, t: trans })) })
await settle(2)
assert.ok(textOf(renderer).includes('入口：校验输入'), 'step title shown')
assert.ok(textOf(renderer).includes('校验入参并继续调用 check。'), 'annotation shown')
assert.equal(renderer.root.findAllByType('button').filter(b => b.props.children === '下一步').length, 1)
assert.equal(findButton('展开下一段'), undefined)
// Line-by-line notes arrive for the current segment (and the next one is prefetched).
assert.ok(textOf(renderer).includes('AI注 0-0-0'), 'first line note shown')
assert.ok(textOf(renderer).includes('AI注 0-0-4'), 'last line note of the first screen shown')
assert.equal(noteCount(renderer), 5)
assert.ok(noteRequests.some(u => u.includes('step=0') && u.includes('screen=0')))
assert.ok(noteRequests.some(u => u.includes('step=0') && u.includes('screen=1')), 'next screen is prefetched')
console.log('render step 1 screen 1 with line notes OK')
// Reference peek button exists and opens floating content.
const refButton = renderer.root.findAllByType('button').find(b => typeof b.props.children === 'string' && b.props.children.includes('check 的实现'))
assert.ok(refButton, 'reference button rendered')
assert.equal(openContentCalls.length, 0)
await act(async () => { refButton.props.onClick() })
assert.equal(openContentCalls.length, 1)
assert.equal(openContentCalls[0][0], 'guided-review-ref')
assert.equal(openContentCalls[0][2].destination, 'float')
assert.ok(openContentCalls[0][1].lines.length === 5)

await act(async () => { findButton('下一步').props.onClick() })
await settle()
assert.ok(textOf(renderer).includes('return check(input)'), 'second screen shown')
assert.ok(textOf(renderer).includes('AI注 0-1-0'), 'prefetched second-screen note shown')
assert.ok(findButton('下一步'), 'last screen of first function still shows next')
await act(async () => { findButton('下一步').props.onClick() })
await settle()
assert.ok(textOf(renderer).includes('出口：判断 kind'), 'second step shown')
assert.ok(textOf(renderer).includes('AI注 1-0-0'), 'second-step line note shown')
assert.ok(findButton('完成本轮 Review'), 'finish label')

await act(async () => { findButton('完成本轮 Review').props.onClick() })
assert.ok(textOf(renderer).includes('本轮 Review 完成'), 'completion screen')
assert.ok(findButton('从头再看'))
await act(async () => { findButton('从头再看').props.onClick() })
assert.ok(textOf(renderer).includes('入口：校验输入'))
console.log('completion and restart OK')

await act(async () => { findButton('总览').props.onClick() })
assert.ok(textOf(renderer).includes('步骤总览'))
assert.ok(textOf(renderer).includes('出口：判断 kind'))
console.log('overview OK')

// Render the reference tab body directly from the content handed to openContent.
const refContent = openContentCalls[0][1]
info.tab.navigation.params = refContent
let refRenderer
await act(async () => { refRenderer = TestRenderer.create(React.createElement(Ref, { useTabInfo, t: trans })) })
assert.ok(textOf(refRenderer).includes('check 的实现'))
assert.ok(textOf(refRenderer).includes('src/validate.ts'))
assert.equal(noteCount(refRenderer), 0)
console.log('reference peek render OK')

// Menu item only accepts built-in changes-review addresses and opens our tab.
info.tab.navigation.params = undefined
let menuRenderer
const menuTab = { contentId: 'dsh-resource://changes-review/session/s1/5/4' }
let dismissed = false
await act(async () => { menuRenderer = TestRenderer.create(React.createElement(Menu, { tab: menuTab, dismiss: () => { dismissed = true }, t: trans })) })
const menuBtn = menuRenderer.root.findByType('button')
assert.ok(textOf(menuRenderer).includes('引导式 Review'))
await act(async () => { menuBtn.props.onClick() })
assert.equal(dismissed, true)
assert.equal(openResourceCalls.length, 1)
assert.equal(openResourceCalls[0][0], 'dsh-resource://guided-review/session/s1/5/4')
console.log('menu entry OK')

// Annotation failures stay local to the segment and can be retried.
notesMode = 'fail'
let failRenderer
await act(async () => { failRenderer = TestRenderer.create(React.createElement(Tab, { useTabInfo, t: trans })) })
await settle(2)
assert.ok(textOf(failRenderer).includes('这一段的逐行注释没有生成成功。'))
const retryNotesBtn = failRenderer.root.findAllByType('button').find(b => b.props.children === '重试')
assert.ok(retryNotesBtn, 'retry notes button shown')
assert.equal(noteCount(failRenderer), 0)
const requestsBeforeRetry = noteRequests.length
notesMode = 'ok'
await act(async () => { retryNotesBtn.props.onClick() })
await settle(2)
assert.ok(noteRequests.length > requestsBeforeRetry, 'retry requests notes again')
assert.ok(textOf(failRenderer).includes('AI注 0-0-0'), 'notes shown after retry')
assert.equal(noteCount(failRenderer), 5)
await act(async () => { failRenderer.unmount() })
console.log('annotation error/retry OK')

console.log('client render tests OK; plan fetches', fetches.filter(x => x.includes('/api/guided-review.plan')).length, 'note fetches', noteRequests.length)
// The visible turn-tail entry: resolve turn to seq, then open the guided-review tab.
const TurnTail = registrations.find(r => r.name === 'conversation.chat.turnTail').component
const beforeOpen = openResourceCalls.length
let tailRenderer
await act(async () => { tailRenderer = TestRenderer.create(React.createElement(TurnTail, { sessionId: 's1', turn: { turn: 4 }, t: trans })) })
await settle(2)
assert.ok(textOf(tailRenderer).includes('引导式 Review · 第 4 轮'))
const tailButton = tailRenderer.root.findByType('button')
await act(async () => { tailButton.props.onClick() })
assert.equal(openResourceCalls.length, beforeOpen + 1)
assert.equal(openResourceCalls[openResourceCalls.length - 1][0], 'dsh-resource://guided-review/session/s1/5/4')
console.log('turn-tail entry OK')
