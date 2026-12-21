/**
 * Prompt construction and JSON extraction for the review planner. Pure functions.
 */

/** The planning contract sent as the system prompt. */
export const PLANNER_SYSTEM = [
  'You are a meticulous code-review planner for a human reviewer.',
  'You receive the changed files of ONE DSH turn: numbered after-file context and numbered diff hunks.',
  'Return one JSON object that organizes the change into a guided, sequential review.',
  '',
  'Rules:',
  '1. Order the review like an execution walkthrough: start at the primary entry point of the changed behavior and follow the call flow to its exit. Put secondary entry points after it, then supporting changes (types, config, tests, docs). Do not use file order or line order as the ordering principle.',
  '2. A step is one function-scope unit (or the closest comparable logical unit). Tiny functions are still their own steps. "hunks" lists associated hunk ids; a hunk that spans several functions may be shared by several steps, and a sub-step may list none when its range is valid. Every hunk id must appear at least once in the plan, and the union of all steps must show every changed line in every file (do not omit config, docs, locale, licence or tests).',
  '3. Give "range": [startLine, endLine] in the turn-end file (after-file line numbers) for the complete enclosing function/logical unit. Use the numbered context to choose it. A range must not span multiple functions, a class, or a whole file, and ranges of steps in the same file must not overlap or contain one another. Use null only if the file has no after text.',
  '4. You do not choose screen boundaries. The review UI automatically splits each range into small segments of at most 15 non-blank lines at logical boundaries. Do not return a "screens" field.',
  '5. "title": a short, intent-oriented title (<=24 Chinese characters or <=12 English words). "annotation": 2-5 complete sentences explaining what this code does, its role in the flow, and anything the reviewer must notice. Base it only on the supplied code; never invent behavior. Write in Simplified Chinese.',
  '6. "refs": zero to three useful references for this step, each {"label":"...","file":"workspace-relative path","startLine":N,"endLine":N}. Use only line numbers visible in the supplied material. Prefer definitions, callers, and types that make this step easier to understand.',
  '7. Output ONLY the JSON object, without markdown fences or commentary. Example shape:',
  '{"steps":[{"title":"入口：解析并校验请求","annotation":"这里...","file":0,"hunks":["0:0"],"range":[12,44],"refs":[{"label":"请求类型","file":"src/types.ts","startLine":5,"endLine":12}]}]}',
].join('\n')

function padNo(no, width = 5) { return String(no).padStart(width, ' ') }

function numberedContext(file, maxLines = 700) {
  const lines = file.afterLines
  if (!lines || lines.length === 0) return '(no after-file context available)'
  const chosen = new Set()
  if (lines.length <= maxLines) {
    for (let no = 1; no <= lines.length; no++) chosen.add(no)
  } else {
    for (const hunk of file.hunks) {
      const from = Math.max(1, hunk.newStart - 60)
      const to = Math.min(lines.length, hunk.newStart + Math.max(hunk.newLines, 1) + 60)
      for (let no = from; no <= to; no++) chosen.add(no)
    }
  }
  if (chosen.size === 0) return '(no line context; choose only from the hunks below)'
  const sorted = [...chosen].sort((a, b) => a - b)
  const out = []
  let prev = 0
  for (const no of sorted) {
    if (prev !== 0 && no !== prev + 1) out.push('   ...   | ...')
    out.push(padNo(no) + '| ' + lines[no - 1])
    prev = no
  }
  if (sorted[sorted.length - 1] < lines.length) out.push('   ...   | (context continues; not shown)')
  return out.join('\n')
}

function numberedHunks(file) {
  if (file.hunks.length === 0) return '(no text hunks for this file)'
  const out = []
  for (const hunk of file.hunks) {
    out.push('HUNK ' + hunk.id + '  @@ -' + hunk.oldStart + ',' + hunk.oldLines + ' +' + hunk.newStart + ',' + hunk.newLines + ' @@')
    for (const row of hunk.rows) {
      const no = row.new !== undefined ? row.new : row.old
      const sign = row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '
      out.push('  ' + padNo(no) + sign + ' ' + row.text)
    }
  }
  return out.join('\n')
}

/**
 * Build the single user message handed to the planning model.
 * @param {any} model internal turn model.
 */
export function buildPlannerPrompt(model, lang = 'zh') {
  const parts = []
  parts.push('TURN ' + model.turn + ' · cwd: ' + model.cwd)
  parts.push('CHANGED FILES: ' + model.files.length)
  for (const file of model.files) {
    parts.push('')
    parts.push('==================== FILE ' + file.index + ' ====================')
    parts.push('path: ' + file.path)
    parts.push('display: ' + file.display)
    parts.push('status: ' + (file.kind === 'text' ? 'text' : file.kind) + ' · +' + file.added + ' -' + file.deleted + (file.coarse ? ' · coarse (line comparison degraded)' : ''))
    if (file.kind !== 'text') {
      parts.push('This file is ' + file.kind + '; do not create a step for it.')
      continue
    }
    parts.push('AFTER-FILE CONTEXT (line numbers are after-file line numbers; blank lines exist but do not count toward screen limits):')
    parts.push(numberedContext(file))
    parts.push('HUNKS:')
    parts.push(numberedHunks(file))
  }
  const system = lang === 'en' ? PLANNER_SYSTEM.replace('Write in Simplified Chinese.', 'Write in English.') : PLANNER_SYSTEM
  return {
    system,
    user: parts.join('\n') + '\n\nReturn the JSON plan now.',
  }
}

/**
 * Extract the first balanced JSON object from a model reply. Returns undefined
 * when the reply contains no parseable JSON object.
 */
export function extractJsonObject(text) {
  if (typeof text !== 'string') return undefined
  let start = -1
  for (let i = 0; i < text.length; i++) if (text[i] === '{') { start = i; break }
  if (start < 0) return undefined
  let depth = 0, inString = false, escape = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (escape) escape = false
      else if (c === '\\') escape = true
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') { inString = true; continue }
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)) } catch { return undefined }
      }
    }
  }
  return undefined
}
