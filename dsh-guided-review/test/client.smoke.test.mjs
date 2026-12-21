import assert from 'node:assert/strict'

let loaded = null
globalThis.window = { __ModuleLoader__: { load(entry) { loaded = entry } } }
await import('../client.js')
assert.equal(loaded.id, 'dsh-guided-review')
const ReactStub = { createElement() { return null }, useMemo() {}, useState() { return [null, () => {}] }, useEffect() {}, useRef() { return { current: null } } }
const plugin = loaded.factory(name => { if (name === 'react') return ReactStub; throw new Error('unexpected require ' + name) })
assert.ok(Array.isArray(plugin.inject) && plugin.inject.includes('slots'))
const registrations = [], types = [], localeRegs = []
const ctx = {
  effect(fn) { const d = fn(); assert.ok(d === undefined || typeof d === 'function'); return d },
  slots: { inject(name, cb) { return cb() }, register(options, component) { registrations.push(options); return () => {} } },
  locale: { register(ns, copy) { localeRegs.push([ns, copy]); return () => {} }, bind() { return (k) => k } },
  sidebarRightTabs: { register(def) { types.push(def); return () => {} } },
  sidebarRight: { openResource() {}, openContent() {} },
}
globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) })
await plugin.apply(ctx)
assert.equal(localeRegs.length, 1)
assert.equal(types.length, 2)
assert.ok(types[0].canOpen('dsh-resource://guided-review/session/s1/5/4'))
assert.equal(types[0].canOpen('dsh-resource://guided-review/session/s1/x/4'), false)
assert.equal(types[1].kind, 'guided-review-ref')
assert.equal(registrations.length, 5)
assert.ok(registrations.some(r => r.name === 'conversation.chat.turnTail'))
assert.ok(registrations.some(r => r.name === 'sidebar.right.pane.tab.title' && r.key === 'dsh-guided-review/ref'))
assert.ok(registrations.some(r => r.name === 'sidebar.right.tab.menu.item'))
assert.ok(registrations.some(r => r.name === 'sidebar.right.pane.tab' && r.key === 'dsh-guided-review'))
assert.ok(registrations.some(r => r.name === 'sidebar.right.pane.tab' && r.key === 'dsh-guided-review/ref'))
console.log('client module smoke test OK', registrations.map(r => r.name + ':' + (r.key || r.id)))