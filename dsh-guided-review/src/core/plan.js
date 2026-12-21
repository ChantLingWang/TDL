/**
 * Validation and materialization of the guided-review plan. Pure, no DSH imports.
 */
import { changedNewLines, chunkRows, screenRows } from './diff.js'

function isInt(n) { return Number.isInteger(n) }
function nonEmpty(s) { return typeof s === 'string' && s.trim() !== '' }

function normalizeRange(range, file) {
  if (!Array.isArray(range) || range.length !== 2) return null
  const [start, end] = range
  if (!isInt(start) || !isInt(end) || start < 1 || end < start) return null
  if (file.afterLines === null || end > file.afterLines.length) return null
  return [start, end]
}

function screenFromRows(rows) {
  return { rows: rows.map(r => ({ kind: r.kind, new: r.new, old: r.old, text: r.text })) }
}

function screensFromRows(rows) {
  return chunkRows(rows).map(screenFromRows)
}

/** Rows from the listed hunks, in their id order. */
function hunkRowsFor(file, ids) {
  const out = []
  for (const id of ids) {
    const h = file.hunks.find(x => x.id === id)
    if (h) out.push(...h.rows)
  }
  return out
}

function supplementAnnotation(lang) {
  return lang === 'en'
    ? 'The AI plan did not cover these changed lines, so they are appended as raw diff rows.'
    : 'AI 编排没有覆盖这里的变更行，已按原样补上。'
}

/**
 * Interpret the planner's JSON against the turn model.
 * The caller can turn a failure into the deterministic fallback.
 * Screens are derived deterministically from each range (small logical
 * segments, at most 15 non-blank rows), never from model-proposed boundaries.
 */
export function materializeAiPlan(model, raw, lang = 'zh') {
  if (!raw || !Array.isArray(raw.steps) || raw.steps.length === 0) return { ok: false, error: 'AI plan has no steps' }
  const steps = []
  for (let i = 0; i < raw.steps.length; i++) {
    const rs = raw.steps[i]
    if (!rs || !nonEmpty(rs.title) || !nonEmpty(rs.annotation)) return { ok: false, error: 'step ' + i + ' is missing a title or annotation' }
    if (!isInt(rs.file) || model.files[rs.file] === undefined) return { ok: false, error: 'step ' + i + ' names an unknown file index' }
    const file = model.files[rs.file]
    if (file.kind !== 'text') return { ok: false, error: 'step ' + i + ' names a non-text file' }
    // Hunk ids are only navigation metadata. Models occasionally hallucinate one
    // (usually from another file) while their range is perfectly valid; ignore
    // unknown ids and let the global changed-line coverage decide.
    const rawHunkIds = Array.isArray(rs.hunks) ? rs.hunks : []
    const hunkIds = rawHunkIds.filter(id => typeof id === 'string' && file.hunks.some(h => h.id === id))
    let range = normalizeRange(rs.range, file)
    let screens = null
    if (range !== null) {
      const rows = screenRows(file, range[0], range[1])
      if (rows !== null) screens = screensFromRows(rows)
      else range = null
    }
    if (range === null) {
      if (hunkIds.length === 0) return { ok: false, error: 'step ' + i + ' has no usable range or hunks' }
      const rows = hunkRowsFor(file, hunkIds)
      if (rows.length === 0) return { ok: false, error: 'step ' + i + ' has no screen content' }
      screens = screensFromRows(rows)
    }
    if (screens.length === 0) return { ok: false, error: 'step ' + i + ' has no screen content' }
    steps.push({
      index: steps.length,
      title: rs.title.trim(),
      annotation: rs.annotation.trim(),
      fileIndex: file.index,
      filePath: file.path,
      fileDisplay: file.display,
      range,
      screens,
      hunks: [...new Set(hunkIds)],
      refs: Array.isArray(rs.refs) ? rs.refs : [],
    })
  }

  // A hunk may span several functions: multiple steps may share it. What must be
  // true is the global coverage: every non-blank added and deleted line must be
  // visible in at least one screen somewhere in the plan. Blank changed lines
  // carry no reviewable content and must not create supplement steps of their own.
  const addKey = (fileIndex, row) => fileIndex + ':' + row.new
  const delKey = (fileIndex, row) => fileIndex + ':' + row.old + ':' + row.text
  const shownAdds = new Set()
  const shownDels = new Set()
  const markCovered = (fileIndex, screens) => {
    for (const sc of screens) for (const r of sc.rows) {
      if (r.kind === 'add' && r.new !== undefined) shownAdds.add(addKey(fileIndex, r))
      if (r.kind === 'del' && r.old !== undefined) shownDels.add(delKey(fileIndex, r))
    }
  }
  for (const st of steps) markCovered(st.fileIndex, st.screens)

  // A model may skip supporting files or a few lines. Complete the plan with
  // only the uncovered changed rows (+ a little context) instead of re-showing
  // whole hunks, which would duplicate lots of already-reviewed code.
  for (const file of model.files) {
    for (let hi = 0; hi < file.hunks.length; hi++) {
      const hunk = file.hunks[hi]
      const isUncovered = (row) => {
        if (String(row.text).trim() === '') return false
        if (row.kind === 'add' && row.new !== undefined) return !shownAdds.has(addKey(file.index, row))
        if (row.kind === 'del' && row.old !== undefined) return !shownDels.has(delKey(file.index, row))
        return false
      }
      const include = new Set()
      for (let ri = 0; ri < hunk.rows.length; ri++) if (isUncovered(hunk.rows[ri])) include.add(ri)
      if (include.size === 0) continue
      const withContext = new Set(include)
      for (const ri of include) {
        const prev = hunk.rows[ri - 1]
        const next = hunk.rows[ri + 1]
        if (prev && prev.kind === 'context') withContext.add(ri - 1)
        if (next && next.kind === 'context') withContext.add(ri + 1)
      }
      const rows = [...withContext].sort((a, b) => a - b).map(ri => hunk.rows[ri])
      const screens = screensFromRows(rows)
      if (screens.length === 0) continue
      const base = String(file.display).split(/[\\/]/).pop() || file.path
      steps.push({
        index: steps.length,
        title: base + ' · hunk ' + (hi + 1),
        annotation: supplementAnnotation(lang),
        fileIndex: file.index,
        filePath: file.path,
        fileDisplay: file.display,
        range: null,
        screens,
        hunks: [hunk.id],
        refs: [],
      })
      markCovered(file.index, screens)
    }
  }

  for (const file of model.files) for (const no of changedNewLines(file)) {
    const line = file.afterLines === null || file.afterLines === undefined ? '' : String(file.afterLines[no - 1] ?? '')
    if (line.trim() === '') continue
    if (!shownAdds.has(file.index + ':' + no)) return { ok: false, error: 'an added line (' + file.index + ':' + no + ') is not shown by any screen' }
  }
  for (const file of model.files) for (const h of file.hunks) for (const r of h.rows) {
    if (r.kind === 'del' && String(r.text).trim() !== '' && !shownDels.has(delKey(file.index, r))) return { ok: false, error: 'a deleted line (' + file.index + ':' + r.old + ') is not shown by any screen' }
  }
  return { ok: true, steps }
}

/**
 * Deterministic plan used when the model cannot provide a usable answer.
 * It preserves every hunk and never invents code or prose.
 */
export function buildFallbackPlan(model, reason, lang = 'zh') {
  const steps = []
  const english = lang === 'en'
  for (const file of model.files) {
    for (let hi = 0; hi < file.hunks.length; hi++) {
      const hunk = file.hunks[hi]
      const screens = screensFromRows(hunk.rows)
      const base = String(file.display).split(/[\\/]/).pop() || file.path
      steps.push({
        index: steps.length,
        title: base + ' · hunk ' + (hi + 1),
        annotation: english
          ? 'The AI plan is unavailable; showing this raw diff fragment in file order. (' + (reason || 'planner unavailable') + ')'
          : 'AI 编排暂不可用，已按文件顺序显示这个原始 diff 片段。（' + (reason || 'planner unavailable') + '）',
        fileIndex: file.index,
        filePath: file.path,
        fileDisplay: file.display,
        range: null,
        screens,
        hunks: [hunk.id],
      })
    }
  }
  return finalizePlan(model, steps, 'fallback', reason ?? null, null)
}

/** Build a compact JSON-serializable payload for the client. */
export function finalizePlan(model, steps, source, note, modelRoute) {
  return {
    version: 1,
    key: model.sessionId + ':' + model.seq + ':' + model.turn,
    sessionId: model.sessionId,
    seq: model.seq,
    turn: model.turn,
    cwd: model.cwd,
    source,
    note: note ?? null,
    model: modelRoute ?? null,
    generatedAt: new Date().toISOString(),
    totals: {
      steps: steps.length,
      screens: steps.reduce((n, s) => n + s.screens.length, 0),
      files: model.files.length,
    },
    steps,
  }
}
