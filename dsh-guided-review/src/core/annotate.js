/**
 * Per-line review annotations: prompt construction and reply validation.
 * Pure functions; no DSH imports and no I/O.
 */
import { extractJsonObject } from './prompt.js'

export const MAX_NOTE_LENGTH = 500

const BASE_SYSTEM = [
  'You write line-by-line review notes for a human reading a code change in a guided review UI.',
  'You receive one small screen of that review: code rows with row ids, signs (+, - or space) and line numbers, plus a little surrounding context.',
  'The notes are shown directly under each code line inside the review UI only; they never modify the source.',
  'Return one JSON object with a note for every non-blank target row.',
  '',
  'Rules:',
  '1. Write in Simplified Chinese.',
  '2. Annotate every non-blank target row id exactly once. Blank target rows may be omitted. Do not annotate context rows outside the target list.',
  '3. Each note is one short sentence (at most about 60 Chinese characters): say what this line does, why it was changed, or what the reviewer should watch out for. Explain intent instead of restating the syntax. Do not invent behavior that the supplied rows and step summary do not support.',
  '4. "+" rows were added by this turn, "-" rows were deleted by this turn, and " " rows are unchanged context.',
  '5. Output ONLY JSON, no markdown fences or commentary: {"comments":[{"row":1,"text":"..."}]}',
].join('\n')

function systemPrompt(lang) {
  return lang === 'en' ? BASE_SYSTEM.replace('Write in Simplified Chinese.', 'Write in English.') : BASE_SYSTEM
}

function describeRow(row) {
  const no = row.new !== undefined ? row.new : (row.old !== undefined ? row.old : '')
  const sign = row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '
  return String(no).padStart(5, ' ') + ' ' + sign + ' ' + String(row.text)
}

/** Indexes of target rows that must receive a note (non-blank code rows). */
export function requiredRowIndexes(rows) {
  const out = []
  for (let i = 0; i < rows.length; i++) if (String(rows[i].text).trim() !== '') out.push(i)
  return out
}

/**
 * Build the annotator prompt for one screen of a plan step. Uses adjacent
 * screens of the same step as context (the plan itself has no file store).
 * @returns {{system:string,user:string,rows:any[]}}
 */
export function buildAnnotationPrompt(step, screenIndex, lang = 'zh') {
  const screen = step.screens[screenIndex]
  if (!screen) throw new Error('unknown screen')
  const rows = screen.rows
  let all = []
  let targetStart = -1
  for (let s = 0; s < step.screens.length; s++) {
    if (s === screenIndex) targetStart = all.length
    all = all.concat(step.screens[s].rows)
  }
  const targetEnd = targetStart + rows.length
  const before = all.slice(Math.max(0, targetStart - 12), targetStart)
  const after = all.slice(targetEnd, targetEnd + 8)
  const out = []
  out.push('FILE: ' + step.filePath)
  out.push('STEP: ' + step.title)
  out.push('STEP SUMMARY: ' + step.annotation)
  if (Array.isArray(step.range)) out.push('FUNCTION RANGE (after-file lines): ' + step.range[0] + '-' + step.range[1])
  else out.push('FRAGMENT: raw diff fragment with no after-file range')
  out.push('')
  if (before.length > 0) {
    out.push('CONTEXT BEFORE (do not annotate; line number, sign, code):')
    for (const row of before) out.push('    ' + describeRow(row))
    out.push('')
  }
  out.push('TARGET ROWS — segment ' + (screenIndex + 1) + ' of ' + step.screens.length + ' (row id | line sign code):')
  for (let i = 0; i < rows.length; i++) out.push('[' + (i + 1) + '] ' + describeRow(rows[i]))
  if (after.length > 0) {
    out.push('')
    out.push('CONTEXT AFTER (do not annotate; line number, sign, code):')
    for (const row of after) out.push('    ' + describeRow(row))
  }
  out.push('')
  out.push('Return the JSON object now.')
  return { system: systemPrompt(lang), user: out.join('\n'), rows }
}

function normalizeComments(raw) {
  const out = []
  const c = raw && raw.comments
  if (Array.isArray(c)) {
    for (let i = 0; i < c.length; i++) {
      const item = c[i]
      if (typeof item === 'string') out.push({ row: i + 1, text: item })
      else if (item && typeof item === 'object') out.push({ row: item.row ?? item.id ?? item.line, text: item.text ?? item.comment ?? item.note })
    }
    return out
  }
  if (c && typeof c === 'object') {
    for (const key of Object.keys(c)) {
      const value = c[key]
      out.push({ row: key, text: typeof value === 'string' ? value : value && (value.text ?? value.comment) })
    }
  }
  return out
}

/**
 * Parse the annotator reply for the given target rows.
 * Returns comments (0-based row index), the missing required row indexes and
 * whether every non-blank row has a note.
 */
export function parseAnnotationReply(text, rows) {
  const required = requiredRowIndexes(rows)
  const raw = extractJsonObject(text)
  if (raw === undefined) {
    return { ok: false, error: 'model reply did not contain a valid JSON object', comments: [], missing: required }
  }
  const notes = new Map()
  for (const item of normalizeComments(raw)) {
    const idx = Number(item.row) - 1
    if (!Number.isInteger(idx) || idx < 0 || idx >= rows.length) continue
    if (typeof item.text !== 'string') continue
    const note = item.text.trim()
    if (note === '') continue
    if (!notes.has(idx)) notes.set(idx, note.length > MAX_NOTE_LENGTH ? note.slice(0, MAX_NOTE_LENGTH) : note)
  }
  const comments = [...notes.entries()].sort((a, b) => a[0] - b[0]).map(([row, text]) => ({ row, text }))
  const missing = required.filter(i => !notes.has(i))
  return {
    ok: missing.length === 0,
    ...(missing.length === 0 ? {} : { error: 'missing notes for row(s) ' + missing.map(i => i + 1).join(', ') }),
    comments,
    missing,
  }
}

/** Map parsed comments to a notes array aligned with the target rows. */
export function commentsToNotes(rows, comments) {
  const notes = rows.map(() => null)
  for (const c of comments) if (c.row >= 0 && c.row < notes.length) notes[c.row] = c.text
  return notes
}
