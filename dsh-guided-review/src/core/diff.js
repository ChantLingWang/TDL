/**
 * Pure diff helpers for guided review. No DSH imports and no I/O.
 */

/** Hard cap on non-blank displayed rows per screen (adds, deletes and context). */
export const MAX_SCREEN_LINES = 15
/** Prefer cutting at a logical boundary once a screen has this many non-blank rows. */
const PREFERRED_MIN_LINES = 5

/**
 * Turn one DSH hunk into numbered rows.
 * @param {{oldStart:number,oldLines:number,newStart:number,newLines:number,lines:string[]}} hunk
 * @returns {{kind:'add'|'del'|'context',old:number|undefined,new:number|undefined,text:string}[]}
 */
export function hunkRows(hunk) {
  let oldNo = hunk.oldStart
  let newNo = hunk.newStart
  return hunk.lines.map((line) => {
    const text = line.slice(1)
    if (line[0] === '+') return { kind: 'add', old: undefined, new: newNo++, text }
    if (line[0] === '-') return { kind: 'del', old: oldNo++, new: undefined, text }
    const row = { kind: 'context', old: oldNo++, new: newNo++, text }
    return row
  })
}

/**
 * Build the internal model consumed by plan building and prompt building.
 * @param {{sessionId:string,seq:number,summary:any,diffs:any[],afterTexts:(string[]|null)[]}} input
 */
export function buildTurnModel(input) {
  const { sessionId, seq, summary, diffs, afterTexts } = input
  const files = summary.files.map((file, index) => {
    const d = diffs[index]
    const kind = d === undefined || d === null ? 'unavailable' : d.kind
    let hunks = []
    if (d && d.kind === 'text') {
      hunks = d.hunks.map((h, hi) => ({
        id: index + ':' + hi,
        oldStart: h.oldStart,
        oldLines: h.oldLines,
        newStart: h.newStart,
        newLines: h.newLines,
        rows: hunkRows(h),
      }))
    }
    let afterLines = afterTexts[index] ?? null
    if (afterLines !== null && d && d.kind === 'text' && !sameAfterText(d, afterLines)) afterLines = null
    if (afterLines === null && d && d.kind === 'text' && d.before === false && d.after === true && d.coarse !== true) afterLines = reconstructAddedFile(d)
    return {
      index,
      path: file.path,
      display: file.display,
      added: file.added,
      deleted: file.deleted,
      binary: file.binary === true,
      oversized: file.oversized === true,
      kind,
      before: d?.before === true,
      after: d?.after === true,
      coarse: d?.coarse === true,
      hunks,
      afterLines,
    }
  })
  return { sessionId, seq, turn: summary.turn, cwd: summary.cwd, files }
}

/**
 * The after-file content read from the live workspace is usable only while the
 * snapshot rows still agree with it. If any after-side line differs, drop it.
 */
function sameAfterText(diff, lines) {
  for (const hunk of diff.hunks) {
    for (const row of hunkRows(hunk)) {
      if (row.new === undefined) continue
      const actual = lines[row.new - 1]
      if (actual === undefined) return false
      const a = String(actual).replace(/\r$/, '')
      const b = String(row.text).replace(/\r$/, '')
      if (a !== b) return false
    }
  }
  return true
}

/**
 * A file created in this turn has its whole after content in the new-side hunk
 * rows. Reconstruct it when the live file has been edited since the snapshot.
 */
function reconstructAddedFile(diff) {
  let max = 0
  for (const hunk of diff.hunks) max = Math.max(max, hunk.newStart + hunk.newLines - 1)
  if (max < 1) return null
  const lines = new Array(max)
  for (const hunk of diff.hunks) {
    for (const row of hunkRows(hunk)) {
      if (row.new === undefined) continue
      if (row.new < 1 || row.new > max || lines[row.new - 1] !== undefined) return null
      lines[row.new - 1] = row.text
    }
  }
  for (let i = 0; i < max; i++) if (lines[i] === undefined) return null
  return lines
}

/** Collect the changed new-side line numbers of a file. */
export function changedNewLines(file) {
  const out = new Set()
  for (const hunk of file.hunks) for (const row of hunk.rows) if (row.kind === 'add' && row.new !== undefined) out.add(row.new)
  return out
}

/** Every new-side line number present in the hunks (adds and context). */
export function hunkNewLines(file) {
  const out = new Set()
  for (const hunk of file.hunks) for (const row of hunk.rows) if (row.new !== undefined) out.add(row.new)
  return out
}

/**
 * Deletions are anchored before a new-side line number. Deletions at the end
 * of a hunk use the line just after the hunk (afterLines.length + 1 at EOF).
 */
export function deletionAnchors(file) {
  const byNew = new Map()
  const add = (newNo, row) => {
    const list = byNew.get(newNo)
    if (list) list.push(row)
    else byNew.set(newNo, [row])
  }
  for (const hunk of file.hunks) {
    let pending = []
    for (const row of hunk.rows) {
      if (row.kind === 'del') { pending.push(row); continue }
      if (pending.length > 0) { for (const d of pending) add(row.new, d); pending = [] }
    }
    if (pending.length > 0) {
      const anchor = hunk.newStart + hunk.newLines
      for (const d of pending) add(anchor, d)
    }
  }
  return byNew
}

/** Number of displayed rows whose text is not blank. */
export function countNonBlank(rows) {
  let n = 0
  for (const row of rows) if (String(row.text).trim() !== '') n++
  return n
}

/**
 * Expand a line range into review rows: the complete after lines plus any
 * deleted lines anchored inside that range (including trailing deletions at EOF).
 * @param {any} file the internal file model
 * @param {number} start 1-based inclusive line in the after file
 * @param {number} end 1-based inclusive line in the after file
 */
export function screenRows(file, start, end) {
  if (file.afterLines === null) return null
  const n = file.afterLines.length
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > n) return null
  const adds = changedNewLines(file)
  const anchors = deletionAnchors(file)
  const rows = []
  for (let no = start; no <= end; no++) {
    const dels = anchors.get(no)
    if (dels) for (const d of dels) rows.push({ kind: 'del', old: d.old, text: d.text })
    rows.push({ kind: adds.has(no) ? 'add' : 'context', new: no, text: file.afterLines[no - 1] })
  }
  // Trailing deletions of a hunk that ends at EOF are anchored at n + 1.
  if (end === n) {
    const dels = anchors.get(n + 1)
    if (dels) for (const d of dels) rows.push({ kind: 'del', old: d.old, text: d.text })
  }
  return rows
}

const BOUNDARY_RE = /^\s*(?:\}|\]|\)|else\b|if\b|for\b|while\b|switch\b|try\b|catch\b|finally\b|case\b|default\b|def\b|class\b|func\b|function\b|return\b|export\b|import\b|const\b|let\b|var\b|#|\/\/|\/\*|\*)/

/** A row where a new screen may start: a statement/block opener or after a blank line. */
function isBoundaryRow(rows, index) {
  const row = rows[index]
  if (!row) return false
  const text = String(row.text)
  if (text.trim() === '') return false
  // Do not break a run of deleted lines unless the line cap forces it.
  if (row.kind === 'del' && index > 0 && rows[index - 1].kind === 'del') return false
  if (BOUNDARY_RE.test(text)) return true
  const prev = rows[index - 1]
  return index > 0 && prev !== undefined && String(prev.text).trim() === ''
}

/**
 * Split displayed rows into screens of at most `max` non-blank rows. Cuts prefer
 * logical boundaries (statement/block openers, blank-line separators) once a
 * screen has a few lines; the hard cap also counts anchored deletions.
 * @param {any[]} rows
 * @param {number} max
 * @returns {any[][]}
 */
export function chunkRows(rows, max = MAX_SCREEN_LINES) {
  if (!Array.isArray(rows) || rows.length === 0) return []
  // Short units stay whole; boundaries only matter once the unit exceeds the cap.
  if (countNonBlank(rows) <= max) return [rows]
  const weight = (row) => (String(row.text).trim() !== '' ? 1 : 0)
  const screens = []
  let i = 0
  while (i < rows.length) {
    let nonBlank = 0
    let far = i
    let j = i
    for (; j < rows.length; j++) {
      const add = weight(rows[j])
      if (nonBlank + add > max) break
      nonBlank += add
      far = j
    }
    if (far === rows.length - 1) {
      screens.push(rows.slice(i))
      break
    }
    // Prefer the farthest logical boundary that still fits in this screen.
    let cut = far
    let cumulative = 0
    for (let k = i; k < far; k++) {
      cumulative += weight(rows[k])
      if (cumulative >= PREFERRED_MIN_LINES && isBoundaryRow(rows, k + 1)) cut = k
    }
    screens.push(rows.slice(i, cut + 1))
    i = cut + 1
  }
  return screens
}
