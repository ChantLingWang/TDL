import assert from 'node:assert/strict'
import { buildTurnModel, screenRows, chunkRows, countNonBlank, MAX_SCREEN_LINES } from '../src/core/diff.js'
import { materializeAiPlan, buildFallbackPlan } from '../src/core/plan.js'
import { buildPlannerPrompt, extractJsonObject } from '../src/core/prompt.js'
import { buildAnnotationPrompt, parseAnnotationReply, requiredRowIndexes, commentsToNotes } from '../src/core/annotate.js'

assert.equal(MAX_SCREEN_LINES, 15)

const after = [
  'function add(a, b) {',
  '  if (!a) return 0',
  '  return a + b',
  '}',
  '',
  'function main() {',
  '  return add(1, 2)',
  '}',
]
const summary = { turn: 3, cwd: '/tmp/x', files: [{ path: 'a.js', display: 'a.js', added: 1, deleted: 1 }] }
const diff = { kind: 'text', path: 'a.js', display: 'a.js', before: true, after: true, coarse: false, hunks: [{ oldStart: 2, oldLines: 3, newStart: 2, newLines: 3, lines: ['   if (!a) return 0', '-  return a - b', '+  return a + b', ' }'] }] }
const model = buildTurnModel({ sessionId: 's1', seq: 5, summary, diffs: [diff], afterTexts: [after] })

assert.equal(model.files[0].hunks[0].rows[1].kind, 'del')
assert.equal(model.files[0].hunks[0].rows[2].new, 3)
assert.deepEqual(screenRows(model.files[0], 1, 4).map(r => r.kind), ['context', 'context', 'del', 'add', 'context'])

// Ranges are materialized with deterministic <=15-line screens; model screens are ignored.
const valid = materializeAiPlan(model, { steps: [{ title: '全部', annotation: '入口到出口。', file: 0, hunks: ['0:0'], range: [1, 4], screens: [[1, 1]], refs: [] }] })
assert.equal(valid.ok, true, valid.error)
assert.equal(valid.steps.length, 1)
assert.equal(valid.steps[0].screens.length, 1)
assert.equal(valid.steps[0].screens[0].rows.length, 5)
assert.ok(valid.steps[0].screens[0].rows.some(r => r.kind === 'del' && r.text === '  return a - b'))
assert.ok(valid.steps[0].screens[0].rows.some(r => r.kind === 'add' && r.text === '  return a + b'))
const missing = materializeAiPlan(model, { steps: [{ title: 'x', annotation: 'y', file: 0, hunks: [], range: null }] })
assert.equal(missing.ok, false)

const fb = buildFallbackPlan(model, 'boom')
assert.equal(fb.source, 'fallback')
assert.equal(fb.steps.length, 1)
assert.equal(fb.steps[0].screens.length, 1)
assert.equal(fb.steps[0].screens[0].rows.length, 4)

const p = buildPlannerPrompt(model)
assert.ok(p.user.includes('HUNK 0:0'))
assert.ok(p.user.includes('function main'))
assert.ok(p.system.includes('at most 15 non-blank lines'))
assert.ok(!p.user.includes('"screens"'))
assert.equal(extractJsonObject('prefix {"a":1} suffix').a, 1)
assert.equal(extractJsonObject('no json'), undefined)

// Multiple function steps may share a hunk; steps with a valid range may list no hunks.
const shared = materializeAiPlan(model, { steps: [
  { title: '整个函数', annotation: '入口到出口。', file: 0, hunks: ['0:0'], range: [1, 4], refs: [] },
  { title: '子步骤', annotation: '同一 hunk 的另一个函数。', file: 0, hunks: [], range: [2, 3], refs: [] },
] })
assert.equal(shared.ok, true, shared.error)
assert.equal(shared.steps[1].hunks.length, 0)
assert.equal(shared.steps[1].screens.length, 1)

// Unknown hunk ids are navigation metadata only.
const extraId = materializeAiPlan(model, { steps: [{ title: '全部', annotation: '入口到出口。', file: 0, hunks: ['0:0', '99:9'], range: [1, 4], refs: [] }] })
assert.equal(extraId.ok, true, extraId.error)
assert.deepEqual(extraId.steps[0].hunks, ['0:0'])

// A >15-line range is split into screens no larger than 15 non-blank rows, without supplements.
const longAfter = Array.from({ length: 32 }, (_, i) => '  value' + (i + 1) + '()')
const longSummary = { turn: 4, cwd: '/tmp/x', files: [{ path: 'b.js', display: 'b.js', added: 32, deleted: 0 }] }
const longDiff = {
  kind: 'text', path: 'b.js', display: 'b.js', before: false, after: true, coarse: false,
  hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 32, lines: longAfter.map(line => '+' + line) }],
}
const longModel = buildTurnModel({ sessionId: 's2', seq: 1, summary: longSummary, diffs: [longDiff], afterTexts: [longAfter] })
const longPlan = materializeAiPlan(longModel, { steps: [{ title: '长函数', annotation: '按顺序。', file: 0, hunks: ['0:0'], range: [1, 32], refs: [] }] })
assert.equal(longPlan.ok, true, longPlan.error)
assert.equal(longPlan.steps.length, 1)
assert.ok(longPlan.steps[0].screens.length > 1, '32-line range must split')
assert.equal(longPlan.steps[0].screens.reduce((n, s) => n + s.rows.length, 0), 32)
for (const screen of longPlan.steps[0].screens) assert.ok(countNonBlank(screen.rows) <= MAX_SCREEN_LINES, 'screen must stay <=15 non-blank rows')
console.log('long-range screens OK', longPlan.steps[0].screens.map(s => s.rows.length))

// When a range exceeds the cap, the cut prefers the farthest logical boundary inside the window.
const boundaryRows = [{ kind: 'context', new: 1, text: 'function f() {' }]
for (let i = 2; i <= 11; i++) boundaryRows.push({ kind: 'context', new: i, text: '  work' + i + '()' })
boundaryRows.push({ kind: 'context', new: 12, text: '  const important = 1' })
for (let i = 13; i <= 18; i++) boundaryRows.push({ kind: 'context', new: i, text: '  work' + i + '()' })
const boundaryChunks = chunkRows(boundaryRows)
assert.equal(boundaryChunks.length, 2, 'boundary cut should produce two screens')
assert.equal(boundaryChunks[0].length, 11)
assert.equal(boundaryChunks[1].length, 7)
assert.equal(boundaryChunks[1][0].text, '  const important = 1')
for (const chunk of boundaryChunks) assert.ok(countNonBlank(chunk) <= MAX_SCREEN_LINES)
console.log('boundary-aware screens OK', boundaryChunks.map(c => c.length))

// Deletions anchored before a line are counted in the 15-line screen cap and can split anywhere.
const heavyAfter = Array.from({ length: 25 }, (_, i) => 'const x' + i + ' = ' + i)
const heavyRows = []
for (let i = 0; i < 30; i++) heavyRows.push({ kind: 'del', old: i + 1, text: 'deleted line ' + i })
heavyAfter.forEach((line, i) => heavyRows.push({ kind: 'context', old: 31 + i, new: i + 1, text: line }))
const heavyFile = {
  index: 0, path: 'x.ts', display: 'x.ts', kind: 'text', before: true, after: true, coarse: false,
  added: 0, deleted: 30, afterLines: heavyAfter,
  hunks: [{ id: '0:0', oldStart: 1, oldLines: 55, newStart: 1, newLines: 25, rows: heavyRows }],
}
const heavyModel = { sessionId: 'h1', seq: 1, turn: 1, cwd: '/tmp/x', files: [heavyFile] }
const heavyAllRows = screenRows(heavyFile, 1, 25)
assert.equal(heavyAllRows.length, 55)
const heavyChunks = chunkRows(heavyAllRows)
assert.ok(heavyChunks.length > 1, 'deletion-heavy range should split')
for (const chunk of heavyChunks) assert.ok(countNonBlank(chunk) <= MAX_SCREEN_LINES, 'chunk must stay <=15')
assert.equal(heavyChunks.reduce((n, c) => n + c.length, 0), heavyAllRows.length)
const heavyPlan = materializeAiPlan(heavyModel, { steps: [{ title: '删除为主', annotation: '大量删除。', file: 0, hunks: ['0:0'], range: [1, 25], refs: [] }] })
assert.equal(heavyPlan.ok, true, heavyPlan.error)
assert.equal(heavyPlan.steps.length, 1)
for (const screen of heavyPlan.steps[0].screens) assert.ok(countNonBlank(screen.rows) <= MAX_SCREEN_LINES)

// Deletions at end of file (anchored at afterLines.length + 1) are shown by a range reaching EOF.
const eofAfter = ['a', 'b', 'c', 'd2']
const eofSummary = { turn: 5, cwd: '/tmp/x', files: [{ path: 'e.js', display: 'e.js', added: 1, deleted: 3 }] }
const eofDiff = {
  kind: 'text', path: 'e.js', display: 'e.js', before: true, after: true, coarse: false,
  hunks: [{ oldStart: 1, oldLines: 6, newStart: 1, newLines: 4, lines: [' a', ' b', ' c', '-d', '+d2', '-TRASH1', '-TRASH2'] }],
}
const eofModel = buildTurnModel({ sessionId: 's3', seq: 1, summary: eofSummary, diffs: [eofDiff], afterTexts: [eofAfter] })
const eofRows = screenRows(eofModel.files[0], 1, 4)
assert.equal(eofRows.length, 7)
assert.deepEqual(eofRows.slice(-2).map(r => r.text), ['TRASH1', 'TRASH2'])
const eofPlan = materializeAiPlan(eofModel, { steps: [{ title: '整个文件', annotation: '入口到出口。', file: 0, hunks: ['0:0'], range: [1, 4], refs: [] }] })
assert.equal(eofPlan.ok, true, eofPlan.error)
assert.equal(eofPlan.steps.length, 1, 'EOF deletions must be covered without a supplement')
assert.ok(eofPlan.steps[0].screens[0].rows.some(r => r.kind === 'del' && r.text === 'TRASH2'))

// Missing changed lines get a supplement with only the uncovered rows (+ context neighbours).
const partialAfter = ['function one() {', '  return 1', '}', '', 'function two() {', '  return 2', '}', '', 'function three() {', '  return 3', '}', '']
const partialRows = [
  { kind: 'context', old: 1, new: 1, text: 'function one() {' },
  { kind: 'context', old: 2, new: 2, text: '  return 1' },
  { kind: 'context', old: 3, new: 3, text: '}' },
  { kind: 'context', old: 4, new: 4, text: '' },
  { kind: 'context', old: 5, new: 5, text: 'function two() {' },
  { kind: 'add', new: 6, text: '  return 2' },
  { kind: 'context', old: 6, new: 7, text: '}' },
  { kind: 'context', old: 7, new: 8, text: '' },
  { kind: 'context', old: 8, new: 9, text: 'function three() {' },
  { kind: 'add', new: 10, text: '  return 3' },
  { kind: 'context', old: 9, new: 11, text: '}' },
  { kind: 'context', old: 10, new: 12, text: '' },
]
const partialFile = {
  index: 0, path: 'p.js', display: 'p.js', kind: 'text', before: true, after: true, coarse: false,
  added: 2, deleted: 0, afterLines: partialAfter,
  hunks: [{ id: '0:0', oldStart: 1, oldLines: 10, newStart: 1, newLines: 12, rows: partialRows }],
}
const partialModel = { sessionId: 'p1', seq: 1, turn: 1, cwd: '/tmp/x', files: [partialFile] }
const partialPlan = materializeAiPlan(partialModel, { steps: [{ title: 'one', annotation: '入口。', file: 0, hunks: ['0:0'], range: [1, 3], refs: [] }] })
assert.equal(partialPlan.ok, true, partialPlan.error)
assert.equal(partialPlan.steps.length, 2)
const supplement = partialPlan.steps[1]
assert.equal(supplement.range, null)
assert.deepEqual(supplement.hunks, ['0:0'])
assert.match(supplement.title, /p\.js · hunk 1/)
assert.match(supplement.annotation, /补上/)
const supplementRows = supplement.screens.flatMap(sc => sc.rows)
const supplementNew = supplementRows.map(r => r.new).filter(n => n !== undefined)
assert.ok(supplementNew.includes(6) && supplementNew.includes(10))
assert.ok(!supplementNew.includes(2), 'already-covered context should not be repeated')
for (const screen of supplement.screens) assert.ok(countNonBlank(screen.rows) <= MAX_SCREEN_LINES)
const englishSupplement = materializeAiPlan(partialModel, { steps: [{ title: 'one', annotation: 'entry', file: 0, hunks: ['0:0'], range: [1, 3], refs: [] }] }, 'en')
assert.equal(englishSupplement.ok, true)
assert.match(englishSupplement.steps[1].annotation, /not cover these changed lines/)
console.log('partial-hunk supplement OK', supplement.screens.map(s => s.rows.length))

// Blank added lines are not reviewable coverage and must not create supplement steps.
const blankFile = {
  index: 0, path: 'blank.js', display: 'blank.js', kind: 'text', before: false, after: true, coarse: false,
  added: 2, deleted: 0, afterLines: ['const a = 1', ''],
  hunks: [{ id: '0:0', oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, rows: [
    { kind: 'add', new: 1, text: 'const a = 1' },
    { kind: 'add', new: 2, text: '   ' },
  ] }],
}
const blankPlan = materializeAiPlan({ sessionId: 'b1', seq: 1, turn: 1, cwd: '/tmp/x', files: [blankFile] }, { steps: [{ title: 'a', annotation: '入口。', file: 0, hunks: ['0:0'], range: [1, 1], refs: [] }] })
assert.equal(blankPlan.ok, true, blankPlan.error)
assert.equal(blankPlan.steps.length, 1, 'blank added lines must not create a supplement step')
console.log('blank-line coverage OK')

// Per-line annotator prompt and reply validation.
const validStep = valid.steps[0]
const annotateRows = validStep.screens[0].rows
const promptZh = buildAnnotationPrompt(validStep, 0, 'zh')
assert.ok(promptZh.system.includes('Simplified Chinese'))
assert.ok(promptZh.user.includes('FILE: a.js'))
assert.ok(promptZh.user.includes('TARGET ROWS'))
assert.ok(promptZh.user.includes('[1]'))
assert.equal(promptZh.rows.length, annotateRows.length)
const promptEn = buildAnnotationPrompt(validStep, 0, 'en')
assert.ok(promptEn.system.includes('Write in English.'))
const fullComments = annotateRows.map((row, i) => ({ row: i + 1, text: '注 ' + (i + 1) }))
const parsedAll = parseAnnotationReply(JSON.stringify({ comments: fullComments }), annotateRows)
assert.equal(parsedAll.ok, true)
assert.equal(parsedAll.missing.length, 0)
assert.equal(parsedAll.comments.length, annotateRows.length)
assert.deepEqual(commentsToNotes(annotateRows, parsedAll.comments)[0], '注 1')
const parsedMissing = parseAnnotationReply(JSON.stringify({ comments: fullComments.filter(c => c.row !== 3) }), annotateRows)
assert.equal(parsedMissing.ok, false)
assert.deepEqual(parsedMissing.missing, [2])
assert.equal(parsedMissing.comments.length, annotateRows.length - 1)
const parsedObject = parseAnnotationReply('prefix {"comments":{"1":"a","2":"b","3":"c","4":"d","5":"e"}} suffix', annotateRows)
assert.equal(parsedObject.ok, true)
assert.equal(parseAnnotationReply('no json here', annotateRows).ok, false)
assert.equal(parseAnnotationReply(JSON.stringify({ comments: [{ row: 1, text: '只写一行' }] }), annotateRows).ok, false)
const blankRows = [{ kind: 'context', new: 1, text: 'a' }, { kind: 'context', new: 2, text: '   ' }, { kind: 'context', new: 3, text: 'b' }]
assert.deepEqual(requiredRowIndexes(blankRows), [0, 2])
const blankParsed = parseAnnotationReply(JSON.stringify({ comments: [{ row: 1, text: 'x' }] }), blankRows)
assert.equal(blankParsed.ok, false)
assert.deepEqual(blankParsed.missing, [2])
const blankOk = parseAnnotationReply(JSON.stringify({ comments: [{ row: 1, text: 'x' }, { row: 3, text: 'y' }] }), blankRows)
assert.equal(blankOk.ok, true)
assert.deepEqual(commentsToNotes(blankRows, blankOk.comments), ['x', null, 'y'])
// Multi-screen step context for the annotator.
assert.ok(longPlan.steps[0].screens.length > 1)
const promptSecond = buildAnnotationPrompt(longPlan.steps[0], 1, 'zh')
assert.ok(promptSecond.user.includes('segment 2 of'))
assert.equal(promptSecond.rows.length, longPlan.steps[0].screens[1].rows.length)
console.log('core tests OK', JSON.stringify({ max: MAX_SCREEN_LINES, longScreens: longPlan.steps[0].screens.length, heavyChunks: heavyChunks.length, partialSteps: partialPlan.steps.length }))
