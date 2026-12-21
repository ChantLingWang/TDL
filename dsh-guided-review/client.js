/* Client half of dsh-guided-review. Registered through DSH's browser module loader.
 * All DSH interaction stays in this file; the Host owns its data model.
 */
window.__ModuleLoader__.load({
  id: 'dsh-guided-review',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'guidedReview'

    const ZH = {
      'menu.guided': '引导式 Review',
      'tab.title': '引导式 Review · 第 {turn} 轮',
      'tab.title.generic': '引导式 Review',
      'loading.title': '正在梳理本轮改动…',
      'loading.detail': 'AI 正在按入口到出口的顺序拆分本轮改动，并准备逐行注释，可能需要几十秒。',
      'error.title': '无法加载引导式 Review',
      'error.unknown': '请求失败。',
      'error.snapshot': '这一轮的变更快照已不可用（Host 可能已重启，或 Session 已释放）。',
      'error.address': '这个标签页的地址无法识别。',
      'error.retry': '重试',
      'error.original': '打开原始 diff',
      'empty.title': '本轮没有可逐步 review 的文本改动。',
      'empty.detail': '二进制文件、过大的文件，以及没有文本差分的轮次不会生成步骤。',
      'plan.fallback': 'AI 编排未生成，当前按文件顺序显示原始 diff。',
      'plan.fallbackRetry': '重新生成',
      'overview': '总览',
      'overview.title': '步骤总览',
      'overview.close': '收起总览',
      'overview.screenCount': '{n} 段',
      'regenerate': '重新生成',
      'regenerating': '生成中…',
      'original': '原始 diff',
      'step.progress': '第 {current} / {total} 步',
      'screen.progress': '本函数第 {current} / {total} 段',
      'screen.whole': '本函数完整显示',
      'step.hunkOnly': '原始 diff 片段',
      'step.lines': '第 {start}–{end} 行',
      'step.refs': '相关引用',
      'step.refLabel': '{label} · {path}:{line}',
      'step.notes': 'AI 注释只在这个 Review 里显示，不会写入源码；代码以 diff 为准。',
      'notes.loading': '正在为这一段生成逐行注释…',
      'notes.error': '这一段的逐行注释没有生成成功。',
      'notes.retry': '重试',
      'button.next': '下一步',
      'button.finish': '完成本轮 Review',
      'button.prev': '← 上一段',
      'button.restart': '从头再看',
      'button.close': '关闭',
      'completion.title': '本轮 Review 完成',
      'completion.detail': '本轮共 {steps} 个步骤、{screens} 段。',
      'completion.note': '本轮引导式 Review 已结束。',
      'ref.title': '代码引用',
      'ref.eyebrow': '引用代码 · {label}',
      'ref.lines': '{path} · 第 {start}–{end} 行',
      'ref.close': '关闭',
      'ref.context': '显示第 {start}–{end} 行（含上下文）',
      'ref.highlight': '引用范围',
      'progress.label': 'Review 进度 {percent}%',
      'header.screens': '{current} / {total} 段',
      'loaded.note': 'AI 编排',
      'fallback.note': '降级：文件顺序',
      'provenance.ai': 'AI 编排 · {model} · 代码以 diff 为准',
      'turnTail.button': '引导式 Review · 第 {turn} 轮',
      'turnTail.hint': '按入口到出口的顺序，逐段看这一轮的改动',
      'ref.legend': '▸ 引用范围',
      'regenerate.tip': '让 AI 重新梳理这一轮（会再次调用模型）',
    }
    const EN = {
      'menu.guided': 'Guided review',
      'tab.title': 'Guided review · turn {turn}',
      'tab.title.generic': 'Guided review',
      'loading.title': 'Organizing this turn…',
      'loading.detail': 'The model is ordering this turn’s changes from entry to exit and preparing line-by-line notes. This can take a few dozen seconds.',
      'error.title': 'Could not load guided review',
      'error.unknown': 'The request failed.',
      'error.snapshot': 'This turn\'s change snapshot is no longer available (the Host restarted or the Session was released).',
      'error.address': 'This tab address is not a guided review address.',
      'error.retry': 'Retry',
      'error.original': 'Open original diff',
      'empty.title': 'This turn has no text changes to step through.',
      'empty.detail': 'Binary or oversized files, and turns without text hunks, produce no steps.',
      'plan.fallback': 'The AI plan was not produced. Showing the original diff in file order.',
      'plan.fallbackRetry': 'Regenerate',
      'overview': 'Overview',
      'overview.title': 'Step overview',
      'overview.close': 'Close overview',
      'overview.screenCount': '{n} segments',
      'regenerate': 'Regenerate',
      'regenerating': 'Working…',
      'original': 'Original diff',
      'step.progress': 'Step {current} / {total}',
      'screen.progress': 'Function screen {current} / {total}',
      'screen.whole': 'Whole function shown',
      'step.hunkOnly': 'Original diff fragment',
      'step.lines': 'lines {start}–{end}',
      'step.refs': 'References',
      'step.refLabel': '{label} · {path}:{line}',
      'step.notes': 'AI notes appear only in this review and never change the source; the diff is the source of truth.',
      'notes.loading': 'Writing line-by-line notes for this segment…',
      'notes.error': 'Line-by-line notes could not be generated for this segment.',
      'notes.retry': 'Retry',
      'button.next': 'Next step',
      'button.finish': 'Finish review',
      'button.prev': '← Previous',
      'button.restart': 'Review again',
      'button.close': 'Close',
      'completion.title': 'Turn review complete',
      'completion.detail': 'This review covers {steps} steps and {screens} segments.',
      'completion.note': 'This guided review is finished.',
      'ref.title': 'Code reference',
      'ref.eyebrow': 'Code reference · {label}',
      'ref.lines': '{path} · lines {start}–{end}',
      'ref.close': 'Close',
      'ref.context': 'Showing lines {start}–{end} with context',
      'ref.highlight': 'Referenced range',
      'progress.label': 'Review progress {percent}%',
      'header.screens': '{current} / {total} segments',
      'loaded.note': 'AI plan',
      'fallback.note': 'Fallback: file order',
      'provenance.ai': 'AI plan · {model} · the diff is the source of truth',
      'turnTail.button': 'Guided review · turn {turn}',
      'turnTail.hint': 'Review this turn’s changes in execution order',
      'ref.legend': '▸ referenced range',
      'regenerate.tip': 'Ask the model to organize this turn again',
    }

    const COPY = { zh: ZH, en: EN }

    const REVIEW_PREFIX = 'dsh-resource://guided-review/session/'
    const CHANGES_PREFIX = 'dsh-resource://changes-review/session/'
    const REF_KIND = 'guided-review-ref'
    const REF_TAB_ID = 'dsh-guided-review/ref'
    const TAB_ID = 'dsh-guided-review'

    function parseAddress(address, prefix) {
      if (typeof address !== 'string' || !address.startsWith(prefix)) return null
      const parts = address.slice(prefix.length).split('/')
      if (parts.length !== 3) return null
      const [sessionId, seqText, turnText] = parts
      if (!/^\d+$/.test(seqText) || !/^[1-9]\d*$/.test(turnText)) return null
      try { return { sessionId: decodeURIComponent(sessionId), seq: Number(seqText), turn: Number(turnText) } } catch { return null }
    }
    function parseReviewAddress(address) { return parseAddress(address, REVIEW_PREFIX) }
    function parseChangesAddress(address) { return parseAddress(address, CHANGES_PREFIX) }
    function reviewAddress(c) { return REVIEW_PREFIX + encodeURIComponent(c.sessionId) + '/' + c.seq + '/' + c.turn }
    function changesAddress(c) { return CHANGES_PREFIX + encodeURIComponent(c.sessionId) + '/' + c.seq + '/' + c.turn }

    function uiLang() {
      const htmlLang = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang)
        || (typeof navigator !== 'undefined' && navigator.language) || 'zh'
      return String(htmlLang).toLowerCase().startsWith('en') ? 'en' : 'zh'
    }

    function nextScreenCoords(steps, stepIndex, screenIndex) {
      const step = steps[stepIndex]
      if (!step) return null
      if (screenIndex < step.screens.length - 1) return { step: stepIndex, screen: screenIndex + 1 }
      if (stepIndex < steps.length - 1) return { step: stepIndex + 1, screen: 0 }
      return null
    }

    let pluginCtx = null
    const turnsCache = new Map()

    function loadTurns(sessionId) {
      const now = Date.now()
      const cached = turnsCache.get(sessionId)
      if (cached && now - cached.at < 2000) return cached.promise
      const promise = fetch('/api/guided-review.turns?' + new URLSearchParams({ sessionId }).toString())
        .then(async (res) => {
          const body = await res.json()
          if (!res.ok || !body || body.ok !== true || !Array.isArray(body.turns)) throw new Error('turn lookup failed')
          return new Map(body.turns.map(t => [t.turn, t.seq]))
        })
      promise.catch(() => { if (turnsCache.get(sessionId)?.promise === promise) turnsCache.delete(sessionId) })
      turnsCache.set(sessionId, { at: now, promise })
      return promise
    }

    function turnNumberOf(turn) {
      if (Number.isInteger(turn)) return turn
      if (turn && typeof turn === 'object' && Number.isInteger(turn.turn)) return turn.turn
      return null
    }

    function GuidedReviewTurnTail({ sessionId, turn, t }) {
      const turnNumber = turnNumberOf(turn)
      const [seq, setSeq] = React.useState(null)
      React.useEffect(() => {
        let cancelled = false
        setSeq(null)
        if (typeof sessionId !== 'string' || turnNumber === null) return
        loadTurns(sessionId).then(map => { if (!cancelled) setSeq(map.get(turnNumber) ?? null) }).catch(() => {})
        return () => { cancelled = true }
      }, [sessionId, turnNumber])
      if (seq === null || turnNumber === null) return null
      const coords = { sessionId, seq, turn: turnNumber }
      return h('div', { className: 'dshgr-turn' },
        h(Styles),
        h('button', {
          type: 'button', className: 'dshgr-turnbtn', title: t('turnTail.hint'),
          onClick: () => pluginCtx.sidebarRight.openResource(reviewAddress(coords)),
        }, h('span', { 'aria-hidden': true }, '▤ '), t('turnTail.button', { turn: turnNumber }))
      )
    }

    function openOriginal(coords) {
      if (!coords || !pluginCtx) return
      pluginCtx.sidebarRight.openResource(changesAddress(coords), { params: { index: 0 } })
    }

    function openReference(coords, stepIndex, ref) {
      if (!pluginCtx) return
      pluginCtx.sidebarRight.openContent(REF_KIND, {
        label: ref.label, file: ref.file, startLine: ref.startLine, endLine: ref.endLine,
        snippetStart: ref.snippetStart, snippetEnd: ref.snippetEnd, lines: ref.lines,
      }, { key: 'guided-review-ref:' + coords.sessionId + ':' + coords.seq + ':' + coords.turn + ':' + stepIndex + ':' + ref.id, destination: 'float' })
    }

    const CSS = [
      '.dshgr-root { display:flex; flex-direction:column; min-height:100%; box-sizing:border-box; color:var(--dsw-alias-label-primary); font-family:var(--dsw-font-family); font-size:14px; line-height:1.5; }',
      '.dshgr-topbar { position:sticky; top:0; z-index:4; background:var(--dsw-alias-bg-base); padding:10px 16px 9px; border-bottom:0.5px solid var(--dsw-alias-border-l3); }',
      '.dshgr-topline { display:flex; align-items:center; justify-content:space-between; gap:10px; }',
      '.dshgr-overline { color:var(--dsw-alias-label-secondary); font-size:12px; font-weight:600; }',
      '.dshgr-actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:4px; }',
      '.dshgr-textbtn { border:0; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; padding:4px 7px; border-radius:var(--dsw-radius-sm); font:inherit; font-size:12px; }',
      '.dshgr-textbtn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }',
      '.dshgr-textbtn:focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset:1px; }',
      '.dshgr-textbtn:disabled { opacity:.5; cursor:default; }',
      '.dshgr-progress { height:4px; margin-top:8px; border-radius:99px; background:var(--dsw-alias-border-l3); overflow:hidden; }',
      '.dshgr-progress-i { height:100%; border-radius:99px; background:var(--dsw-alias-state-business-primary); transition:width 140ms ease; }',
      '.dshgr-topmeta { display:flex; justify-content:space-between; gap:10px; margin-top:6px; color:var(--dsw-alias-label-tertiary); font-size:12px; }',
      '.dshgr-main { padding:16px 16px 28px; display:flex; flex-direction:column; gap:12px; }',
      '.dshgr-stepeyebrow { color:var(--dsw-alias-label-tertiary); font-size:12px; font-weight:600; letter-spacing:.01em; }',
      '.dshgr-title { margin:2px 0 0; font-size:20px; line-height:1.35; font-weight:600; overflow-wrap:anywhere; }',
      '.dshgr-meta { display:flex; flex-wrap:wrap; gap:4px 12px; align-items:center; color:var(--dsw-alias-label-tertiary); font-size:12px; }',
      '.dshgr-path { font-family:var(--dsw-font-markdown-code-font-family); color:var(--dsw-alias-label-secondary); }',
      '.dshgr-annotation { margin:0; padding:12px 14px; border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); border-left:3px solid var(--dsw-alias-state-business-primary); color:var(--dsw-alias-label-primary); white-space:pre-wrap; line-height:1.7; font-size:14px; overflow-wrap:anywhere; }',
      '.dshgr-refs { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }',
      '.dshgr-refslabel { color:var(--dsw-alias-label-tertiary); font-size:12px; margin-right:2px; }',
      '.dshgr-refbtn { border:0.5px solid var(--dsw-alias-border-l3); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-link); border-radius:var(--dsw-radius-sm); padding:3px 8px; font:inherit; font-size:12px; cursor:pointer; text-align:left; max-width:100%; overflow-wrap:anywhere; }',
      '.dshgr-refbtn:hover { background:var(--dsw-alias-interactive-bg-hover); }',
      '.dshgr-refbtn:focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); }',
      '.dshgr-code { container-type:inline-size; border:0.5px solid var(--dsw-alias-border-l3); border-radius:var(--dsw-radius-md); overflow:auto; max-width:100%; background:var(--dsw-alias-markdown-code-block); padding:4px 0; font:var(--dsw-font-markdown-code-block); }',
      '.dshgr-note { display:grid; grid-template-columns:3.4em 1.5em minmax(0,1fr); position:sticky; left:0; box-sizing:border-box; width:calc(100cqw - 8px); background:var(--dsw-alias-bg-layer-1); border-top:0.5px solid var(--dsw-alias-border-l3); }',
      '.dshgr-notetext { grid-column:3; padding:2px 16px 4px 0; color:var(--dsw-alias-label-secondary); font-family:var(--dsw-font-family); font-size:12px; line-height:1.55; white-space:pre-wrap; overflow-wrap:anywhere; }',
      '.dshgr-codeinner { width:max-content; min-width:100%; }',
      '.dshgr-row { display:grid; grid-template-columns:3.4em 1.5em minmax(max-content,1fr); min-height:22px; line-height:22px; white-space:pre; }',
      '.dshgr-ln { padding-right:8px; text-align:right; color:var(--dsw-alias-label-tertiary); user-select:none; }',
      '.dshgr-sign { text-align:center; user-select:none; color:var(--dsw-alias-label-tertiary); }',
      '.dshgr-text { padding-right:16px; color:var(--dsw-alias-label-primary); }',
      '.dshgr-context .dshgr-text { color:var(--dsw-alias-label-secondary); }',
      '.dshgr-add { background:var(--dsw-alias-file-diff-added-bg); }',
      '.dshgr-del { background:var(--dsw-alias-file-diff-deleted-bg); }',
      '.dshgr-add .dshgr-ln { background:var(--dsw-alias-file-diff-added-gutter); color:var(--dsw-alias-file-diff-added-marker); box-shadow:inset 3px 0 0 var(--dsw-alias-file-diff-added-marker); }',
      '.dshgr-del .dshgr-ln { background:var(--dsw-alias-file-diff-deleted-gutter); color:var(--dsw-alias-file-diff-deleted-marker); box-shadow:inset 3px 0 0 var(--dsw-alias-file-diff-deleted-marker); }',
      '.dshgr-add .dshgr-sign { color:var(--dsw-alias-file-diff-added-marker); }',
      '.dshgr-del .dshgr-sign { color:var(--dsw-alias-file-diff-deleted-marker); }',
      '.dshgr-hint { color:var(--dsw-alias-label-tertiary); font-size:12px; }',
      '.dshgr-footer { position:sticky; bottom:0; z-index:3; display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:10px 16px; background:var(--dsw-alias-bg-base); border-top:0.5px solid var(--dsw-alias-border-l3); }',
      '.dshgr-footer .dshgr-grow { flex:1; }',
      '.dshgr-btn { border:0.5px solid var(--dsw-alias-border-l3); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); padding:7px 12px; font:inherit; font-size:13px; cursor:pointer; white-space:nowrap; }',
      '.dshgr-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); }',
      '.dshgr-btn:focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset:1px; }',
      '.dshgr-btn:disabled { opacity:.45; cursor:default; }',
      '.dshgr-btn-primary { border-color:var(--dsw-alias-state-business-primary); background:var(--dsw-alias-state-business-primary); color:var(--dsw-alias-label-primary-foreground); font-weight:600; }',
      '.dshgr-btn-primary:hover:not(:disabled) { background:var(--dsw-alias-state-business-primary); opacity:.92; }',
      '.dshgr-state { display:flex; flex-direction:column; align-items:flex-start; gap:10px; padding:28px 20px; }',
      '.dshgr-state h2 { margin:0; font-size:18px; }',
      '.dshgr-state p { margin:0; color:var(--dsw-alias-label-secondary); max-width:60ch; }',
      '.dshgr-spinner { width:22px; height:22px; border:2px solid var(--dsw-alias-border-l3); border-top-color:var(--dsw-alias-state-business-primary); border-radius:50%; animation:dshgr-spin .8s linear infinite; }',
      '.dshgr-spinner-sm { width:12px; height:12px; border-width:1.5px; }',
      '.dshgr-notestatus { display:flex; flex-wrap:wrap; align-items:center; gap:6px; color:var(--dsw-alias-label-tertiary); font-size:12px; }',
      '.dshgr-notestatus-error { color:var(--dsw-alias-label-secondary); }',
      '@keyframes dshgr-spin { to { transform:rotate(360deg); } }',
      '@media (prefers-reduced-motion: reduce) { .dshgr-spinner { animation:none; } .dshgr-progress-i { transition:none; } }',
      '.dshgr-banner { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:10px 12px; border:0.5px solid var(--dsw-alias-border-l3); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-secondary); font-size:12px; }',
      '.dshgr-banner strong { color:var(--dsw-alias-label-primary); }',
      '.dshgr-banner .dshgr-detail { color:var(--dsw-alias-label-tertiary); overflow-wrap:anywhere; }',
      '.dshgr-overview { display:flex; flex-direction:column; gap:2px; padding:4px 0; }',
      '.dshgr-ovhead { display:flex; align-items:center; justify-content:space-between; color:var(--dsw-alias-label-secondary); font-size:12px; font-weight:600; padding:6px 0; }',
      '.dshgr-ovitem { display:flex; gap:8px; align-items:flex-start; text-align:left; border:0; border-radius:var(--dsw-radius-sm); min-width:0; background:transparent; color:var(--dsw-alias-label-primary); padding:7px 8px; cursor:pointer; font:inherit; }',
      '.dshgr-ovitem:hover { background:var(--dsw-alias-interactive-bg-hover); }',
      '.dshgr-ovitem-active { background:var(--dsw-alias-interactive-bg-hover); box-shadow:inset 2px 0 0 var(--dsw-alias-state-business-primary); }',
      '.dshgr-ovitem:focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset:1px; }',
      '.dshgr-code:focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset:1px; }',
      '.dshgr-sr { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }',
      '.dshgr-prov { color:var(--dsw-alias-label-tertiary); font-size:11px; overflow-wrap:anywhere; }',
      '.dshgr-ovnum { color:var(--dsw-alias-label-tertiary); font-family:var(--dsw-font-markdown-code-font-family); font-size:12px; min-width:1.8em; padding-top:1px; }',
      '.dshgr-ovbody { display:flex; flex-direction:column; min-width:0; gap:2px; }',
      '.dshgr-ovtitle { font-size:13px; }',
      '.dshgr-ovpath { font-size:11px; color:var(--dsw-alias-label-tertiary); font-family:var(--dsw-font-markdown-code-font-family); overflow-wrap:anywhere; }',
      '.dshgr-completion { display:flex; flex-direction:column; align-items:flex-start; gap:10px; padding:30px 20px; }',
      '.dshgr-check { width:36px; height:36px; border-radius:50%; display:flex; align-items:center; justify-content:center; background:var(--dsw-alias-state-success-primary); color:var(--dsw-alias-label-primary-foreground); font-size:22px; }',
      '.dshgr-completion h2 { margin:0; font-size:20px; }',
      '.dshgr-completion p { margin:0; color:var(--dsw-alias-label-secondary); }',
      '.dshgr-refroot { display:flex; flex-direction:column; gap:10px; padding:16px; min-height:100%; box-sizing:border-box; color:var(--dsw-alias-label-primary); font-family:var(--dsw-font-family); font-size:13px; }',
      '.dshgr-refhead { display:flex; flex-direction:column; gap:4px; }',
      '.dshgr-refeyebrow { font-size:12px; color:var(--dsw-alias-label-tertiary); font-weight:600; }',
      '.dshgr-reftitle { font-size:16px; font-weight:600; margin:0; overflow-wrap:anywhere; }',
      '.dshgr-refmeta { color:var(--dsw-alias-label-tertiary); font-family:var(--dsw-font-markdown-code-font-family); font-size:12px; overflow-wrap:anywhere; }',
      '.dshgr-refhint { color:var(--dsw-alias-label-tertiary); font-size:12px; }',
      '.dshgr-refline-hl { background:var(--dsw-alias-interactive-bg-hover); box-shadow:inset 2px 0 0 var(--dsw-alias-state-business-primary); }',
      '.dshgr-turn { display:flex; flex-wrap:wrap; align-items:center; gap:4px 10px; padding:4px 0; }',
      '.dshgr-turnbtn { border:0; background:transparent; padding:0; color:var(--dsw-alias-link); font:inherit; font-size:12px; cursor:pointer; text-align:left; }',
      '.dshgr-turnbtn:hover { text-decoration:underline; }',
      '.dshgr-turnbtn:focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset:2px; }',

    ].join('\n')

    function Styles() { return h('style', { 'data-dsh-guided-review': '' }, CSS) }

    function readProgress(key) {
      try {
        const raw = window.localStorage.getItem('dsh-guided-review.progress.' + key)
        if (!raw) return null
        const value = JSON.parse(raw)
        if (!value || !Number.isInteger(value.step) || !Number.isInteger(value.screen)) return null
        return value
      } catch { return null }
    }
    function writeProgress(key, value) {
      try { window.localStorage.setItem('dsh-guided-review.progress.' + key, JSON.stringify(value)) } catch { /* storage unavailable */ }
    }

    function shortPath(path) {
      if (!path) return ''
      const parts = String(path).split(/[\\/]/)
      return parts.length <= 2 ? path : '…/' + parts.slice(-2).join('/')
    }

    function CodeBlock({ rows, label, notes }) {
      return h('div', { className: 'dshgr-code', tabIndex: 0, role: 'region', 'aria-label': label },
        h('div', { className: 'dshgr-codeinner' },
          rows.map((row, i) => h(React.Fragment, { key: i },
            h('div', { className: 'dshgr-row dshgr-' + row.kind + (row.hl ? ' dshgr-refline-hl' : '') },
              h('span', { className: 'dshgr-ln' }, row.new !== undefined ? String(row.new) : (row.old !== undefined ? String(row.old) : '')),
              h('span', { className: 'dshgr-sign' }, row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : (row.hl ? '▸' : '')),
              h('span', { className: 'dshgr-text' }, row.text === '' ? ' ' : row.text)
            ),
            notes && notes[i] ? h('div', { className: 'dshgr-note' },
              h('span', { className: 'dshgr-notetext' }, notes[i])
            ) : null
          ))
        )
      )
    }

    function RefPeek({ useTabInfo, t }) {
      const info = useTabInfo()
      const content = info.tab.navigation.params
      if (!content || !Array.isArray(content.lines)) {
        return h('div', { className: 'dshgr-refroot' }, h(Styles), h('p', null, t('error.unknown')))
      }
      const lines = content.lines.map(line => ({ kind: 'context', new: line.no, text: line.text, hl: line.no >= content.startLine && line.no <= content.endLine }))
      return h('div', { className: 'dshgr-refroot' },
        h(Styles),
        h('div', { className: 'dshgr-refhead' },
          h('div', { className: 'dshgr-refeyebrow' }, t('ref.title')),
          h('h2', { className: 'dshgr-reftitle' }, content.label),
          h('div', { className: 'dshgr-refmeta' }, t('ref.lines', { path: content.file, start: content.startLine, end: content.endLine }))
        ),
        h('div', { className: 'dshgr-refhint' }, t('ref.context', { start: content.snippetStart, end: content.snippetEnd }) + ' · ' + t('ref.legend')),
        h('div', null,
          h(CodeBlock, { rows: lines, label: t('ref.title') })
        ),
        h('div', null, h('button', { type: 'button', className: 'dshgr-btn', onClick: () => info.tab.actions.close() }, t('ref.close')))
      )
    }

    function RefTitle({ useTabInfo, t }) {
      const info = useTabInfo()
      const content = info.tab.navigation.params
      return h('span', null, content && content.label ? t('ref.eyebrow', { label: content.label }) : t('ref.title'))
    }

    function NoteStatus({ entry, onRetry, t }) {
      if (entry && entry.status === 'ready') return null
      if (entry && entry.status === 'error') {
        return h('div', { className: 'dshgr-notestatus dshgr-notestatus-error', role: 'alert' },
          h('span', null, t('notes.error')),
          h('button', { type: 'button', className: 'dshgr-textbtn', onClick: onRetry }, t('notes.retry'))
        )
      }
      return h('div', { className: 'dshgr-notestatus', role: 'status' },
        h('span', { className: 'dshgr-spinner dshgr-spinner-sm', 'aria-hidden': true }),
        t('notes.loading')
      )
    }

    function StepView({ step, index, total, screenIndex, t, onOpenRef, noteEntry, onRetryNotes }) {
      const screen = step.screens[screenIndex] || step.screens[0]
      const multiple = step.screens.length > 1
      const notes = noteEntry && noteEntry.status === 'ready' ? noteEntry.notes : null
      return h('section', { className: 'dshgr-main', 'aria-label': step.title },
        h('div', { className: 'dshgr-stepeyebrow' }, t('step.progress', { current: index + 1, total })),
        h('h1', { className: 'dshgr-title' }, step.title),
        h('div', { className: 'dshgr-meta' },
          h('code', { className: 'dshgr-path' }, step.fileDisplay),
          step.range ? h('span', null, t('step.lines', { start: step.range[0], end: step.range[1] })) : h('span', null, t('step.hunkOnly')),
          step.range ? h('span', null, multiple ? t('screen.progress', { current: screenIndex + 1, total: step.screens.length }) : t('screen.whole')) : null
        ),
        h('p', { className: 'dshgr-annotation' }, step.annotation),
        step.refs && step.refs.length > 0
          ? h('div', { className: 'dshgr-refs' },
              h('span', { className: 'dshgr-refslabel' }, t('step.refs')),
              step.refs.map(ref => h('button', {
                key: ref.id, type: 'button', className: 'dshgr-refbtn', title: ref.file,
                onClick: () => onOpenRef(ref),
              }, t('step.refLabel', { label: ref.label, path: shortPath(ref.file), line: ref.startLine }))))
          : null,
        h(CodeBlock, { rows: screen.rows, label: step.title, notes }),
        h(NoteStatus, { entry: noteEntry, onRetry: onRetryNotes, t }),
        h('div', { className: 'dshgr-hint' }, t('step.notes'))
      )
    }

    function Overview({ plan, stepIndex, onPick, onClose, t }) {
      return h('div', { className: 'dshgr-main' },
        h('div', { className: 'dshgr-ovhead' },
          h('span', null, t('overview.title')),
          h('button', { type: 'button', className: 'dshgr-textbtn', onClick: onClose }, t('overview.close'))
        ),
        h('div', { className: 'dshgr-overview' },
          plan.steps.map((step, i) => h('button', {
            key: i, type: 'button', className: 'dshgr-ovitem' + (i === stepIndex ? ' dshgr-ovitem-active' : ''),
            'aria-current': i === stepIndex ? 'step' : undefined,
            onClick: () => onPick(i),
          },
            h('span', { className: 'dshgr-ovnum' }, String(i + 1).padStart(2, '0')),
            h('span', { className: 'dshgr-ovbody' },
              h('span', { className: 'dshgr-ovtitle' }, step.title),
              h('span', { className: 'dshgr-ovpath' }, step.fileDisplay + ' · ' + t('overview.screenCount', { n: step.screens.length }))
            )
          ))
        )
      )
    }

    function GuidedReviewTab({ useTabInfo, t }) {
      const info = useTabInfo()
      const contentId = info.tab.contentId
      const coords = React.useMemo(() => parseReviewAddress(contentId), [contentId])
      const [reloadTick, setReloadTick] = React.useState(0)
      const [state, setState] = React.useState({ kind: 'loading' })
      const [stepIndex, setStepIndex] = React.useState(0)
      const [screenIndex, setScreenIndex] = React.useState(0)
      const [done, setDone] = React.useState(false)
      const [overviewOpen, setOverviewOpen] = React.useState(false)
      const topRef = React.useRef(null)
      const [, setNotesVersion] = React.useState(0)
      const notesRef = React.useRef(new Map())
      const notesGenerationRef = React.useRef(0)

      React.useEffect(() => {
        if (!coords) { setState({ kind: 'error', code: 'bad-address', message: '' }); return }
        let cancelled = false
        const controller = new AbortController()
        notesGenerationRef.current += 1
        notesRef.current = new Map()
        setNotesVersion(v => v + 1)
        setState({ kind: 'loading' })
        setOverviewOpen(false)
        const params = new URLSearchParams({ sessionId: coords.sessionId, seq: String(coords.seq), turn: String(coords.turn) })
        params.set('lang', uiLang())
        if (reloadTick > 0) params.set('refresh', '1')
        fetch('/api/guided-review.plan?' + params.toString(), { signal: controller.signal }).then(async (res) => {
          let body
          try { body = await res.json() } catch { throw Object.assign(new Error('Invalid response'), { code: 'bad-response' }) }
          if (!res.ok || !body || body.ok !== true) {
            const err = new Error(body && body.error && body.error.message ? body.error.message : 'HTTP ' + res.status)
            err.code = body && body.error ? body.error.code : 'http-' + res.status
            throw err
          }
          if (cancelled) return
          const plan = body.plan
          if (!plan || !Array.isArray(plan.steps)) throw new Error('Invalid plan payload')
          let nextStep = 0, nextScreen = 0, nextDone = false
          const saved = reloadTick > 0 ? null : readProgress(plan.key)
          if (saved && saved.step >= 0 && saved.step < plan.steps.length) {
            nextStep = saved.step
            const maxScreen = Math.max(0, plan.steps[saved.step].screens.length - 1)
            nextScreen = Math.min(Math.max(0, saved.screen), maxScreen)
            nextDone = saved.done === true
          }
          setStepIndex(nextStep); setScreenIndex(nextScreen); setDone(nextDone)
          setState({ kind: 'ready', plan })
        }).catch((err) => {
          if (cancelled) return
          setState({ kind: 'error', code: err.code || 'network', message: err.message || '' })
        })
        return () => { cancelled = true; controller.abort(); notesGenerationRef.current += 1 }
      }, [contentId, reloadTick])

      const plan = state.kind === 'ready' ? state.plan : null
      const steps = plan ? plan.steps : []
      const totalScreens = plan ? (plan.totals && plan.totals.screens) || steps.reduce((n, s) => n + s.screens.length, 0) : 0

      React.useEffect(() => {
        if (state.kind !== 'ready') return
        writeProgress(state.plan.key, { step: stepIndex, screen: screenIndex, done })
      }, [state, stepIndex, screenIndex, done])

      React.useEffect(() => {
        if (topRef.current && typeof topRef.current.scrollIntoView === 'function') topRef.current.scrollIntoView({ block: 'start', inline: 'nearest' })
      }, [stepIndex, screenIndex, state.kind])

      function ensureNotes(stepIdx, screenIdx) {
        if (state.kind !== 'ready' || !coords) return
        const key = stepIdx + ':' + screenIdx
        if (notesRef.current.has(key)) return
        const entry = { status: 'loading', notes: null, error: null }
        notesRef.current.set(key, entry)
        const gen = notesGenerationRef.current
        const params = new URLSearchParams({
          sessionId: coords.sessionId, seq: String(coords.seq), step: String(stepIdx), screen: String(screenIdx), lang: uiLang(),
        })
        setNotesVersion(v => v + 1)
        fetch('/api/guided-review.lines?' + params.toString()).then(async (res) => {
          let body
          try { body = await res.json() } catch { throw Object.assign(new Error('Invalid response'), { code: 'bad-response' }) }
          if (!res.ok || !body || body.ok !== true) {
            const err = new Error(body && body.error && body.error.message ? body.error.message : 'HTTP ' + res.status)
            err.code = body && body.error ? body.error.code : 'http-' + res.status
            throw err
          }
          if (!Array.isArray(body.notes)) throw new Error('Invalid notes payload')
          return body.notes
        }).then((notes) => {
          if (gen !== notesGenerationRef.current || notesRef.current.get(key) !== entry) return
          entry.status = 'ready'
          entry.notes = notes
          entry.error = null
          setNotesVersion(v => v + 1)
        }).catch((err) => {
          if (gen !== notesGenerationRef.current || notesRef.current.get(key) !== entry) return
          entry.status = 'error'
          entry.error = (err && err.message) || ''
          setNotesVersion(v => v + 1)
        })
      }

      function retryNotes(stepIdx, screenIdx) {
        notesRef.current.delete(stepIdx + ':' + screenIdx)
        ensureNotes(stepIdx, screenIdx)
      }

      React.useEffect(() => {
        if (state.kind !== 'ready' || done || !coords) return
        ensureNotes(stepIndex, screenIndex)
        const next = nextScreenCoords(steps, stepIndex, screenIndex)
        if (next) ensureNotes(next.step, next.screen)
      }, [state, stepIndex, screenIndex, done, coords])

      const currentStep = plan && plan.steps[stepIndex]
      const canAdvance = state.kind === 'ready' && !done && plan && steps.length > 0

      function advance() {
        if (!canAdvance) return
        const st = steps[stepIndex]
        if (!st) return
        if (screenIndex < st.screens.length - 1) { setScreenIndex(screenIndex + 1); return }
        if (stepIndex < steps.length - 1) { setStepIndex(stepIndex + 1); setScreenIndex(0); return }
        setDone(true)
      }
      function goBack() {
        if (state.kind !== 'ready' || !plan || steps.length === 0) return
        if (done) { setDone(false); return }
        if (screenIndex > 0) { setScreenIndex(screenIndex - 1); return }
        if (stepIndex > 0) {
          const prev = steps[stepIndex - 1]
          setStepIndex(stepIndex - 1)
          setScreenIndex(Math.max(0, prev.screens.length - 1))
        }
      }
      function pickStep(i) {
        setStepIndex(i); setScreenIndex(0); setDone(false); setOverviewOpen(false)
      }
      function restart() {
        setStepIndex(0); setScreenIndex(0); setDone(false); setOverviewOpen(false)
      }
      function regenerate() { setReloadTick(n => n + 1) }

      React.useEffect(() => {
        if (state.kind !== 'ready' || !info.tab.visible) return
        function onKey(event) {
          if (event.key === 'Escape' && overviewOpen) { event.preventDefault(); setOverviewOpen(false); return }
          if (overviewOpen || done) return
          if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return
          const target = event.target
          if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"], .dshgr-code, [role="menu"], [role="dialog"]')) return
          if (!(target && target.closest && target.closest('.dshgr-root'))) return
          if (event.key === 'ArrowRight') { event.preventDefault(); advance() }
          else if (event.key === 'ArrowLeft') { event.preventDefault(); goBack() }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [state, stepIndex, screenIndex, done, overviewOpen, info.tab.visible])

      if (state.kind === 'loading') {
        return h('div', { className: 'dshgr-root', 'data-dsh-guided-review-root': '' }, h(Styles),
          coords ? h('div', { className: 'dshgr-topbar' }, h('div', { className: 'dshgr-topline' },
            h('span', { className: 'dshgr-overline' }, t('tab.title', { turn: coords.turn })),
            h('div', { className: 'dshgr-actions' },
              h('button', { type: 'button', className: 'dshgr-textbtn', onClick: () => openOriginal(coords) }, t('original'))
            )
          )) : null,
          h('div', { className: 'dshgr-state', role: 'status', 'aria-live': 'polite' },
            h('div', { className: 'dshgr-spinner' }),
            h('h2', null, t('loading.title')),
            h('p', null, t('loading.detail'))
          )
        )
      }

      if (state.kind === 'error') {
        const title = state.code === 'snapshot-unavailable' ? t('error.snapshot') : t('error.title')
        return h('div', { className: 'dshgr-root', 'data-dsh-guided-review-root': '' }, h(Styles),
          h('div', { className: 'dshgr-state', role: 'alert' },
            h('h2', null, title),
            state.code !== 'snapshot-unavailable' && state.message ? h('p', null, state.message) : null,
            h('div', { className: 'dshgr-actions' },
              h('button', { type: 'button', className: 'dshgr-btn', onClick: regenerate }, t('error.retry')),
              coords ? h('button', { type: 'button', className: 'dshgr-btn', onClick: () => openOriginal(coords) }, t('error.original')) : null
            )
          )
        )
      }

      if (steps.length === 0) {
        return h('div', { className: 'dshgr-root', 'data-dsh-guided-review-root': '' }, h(Styles),
          h('div', { className: 'dshgr-state', role: 'status' },
            h('h2', null, t('empty.title')),
            h('p', null, t('empty.detail')),
            coords ? h('button', { type: 'button', className: 'dshgr-btn', onClick: () => openOriginal(coords) }, t('error.original')) : null
          )
        )
      }

      let screensBefore = 0
      for (let i = 0; i < stepIndex; i++) screensBefore += steps[i].screens.length
      const screenOrdinal = done ? totalScreens : Math.min(totalScreens, screensBefore + screenIndex + 1)
      const percent = totalScreens === 0 ? 100 : Math.round(screenOrdinal / totalScreens * 100)
      const noteEntry = notesRef.current.get(stepIndex + ':' + screenIndex)

      return h('div', { className: 'dshgr-root', 'data-dsh-guided-review-root': '' },
        h(Styles),
        h('div', { ref: topRef, style: { height: 0 } }),
        h('div', { className: 'dshgr-topbar' },
          h('div', { className: 'dshgr-topline' },
            h('span', { className: 'dshgr-overline' }, t('tab.title', { turn: plan.turn })),
            h('div', { className: 'dshgr-actions' },
              h('button', { type: 'button', className: 'dshgr-textbtn', 'aria-expanded': overviewOpen, onClick: () => setOverviewOpen(o => !o) }, overviewOpen ? t('overview.close') : t('overview')),
              h('button', { type: 'button', className: 'dshgr-textbtn', onClick: regenerate, disabled: state.kind !== 'ready', title: t('regenerate.tip') }, t('regenerate')),
              h('button', { type: 'button', className: 'dshgr-textbtn', onClick: () => openOriginal(coords) }, t('original'))
            )
          ),
          h('div', { className: 'dshgr-progress', role: 'progressbar', 'aria-label': t('progress.label', { percent }), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent },
            h('div', { className: 'dshgr-progress-i', style: { width: percent + '%' } })
          ),
          h('div', { className: 'dshgr-topmeta' },
            h('span', null, t('step.progress', { current: Math.min(stepIndex + 1, steps.length), total: steps.length })),
            h('span', null, t('header.screens', { current: screenOrdinal, total: totalScreens }))
          ),
          plan.source === 'ai' && plan.model
            ? h('div', { className: 'dshgr-prov' }, t('provenance.ai', { model: String(plan.model.provider || '') + '/' + String(plan.model.model || '') }))
            : null,
          h('div', { className: 'dshgr-sr', 'aria-live': 'polite', 'aria-atomic': 'true' },
            done ? t('completion.title') : (currentStep ? t('step.progress', { current: Math.min(stepIndex + 1, steps.length), total: steps.length }) + ' · ' + currentStep.title : ''))
        ),
        plan.source === 'fallback'
          ? h('div', { className: 'dshgr-main', style: { paddingBottom: 0 } },
              h('div', { className: 'dshgr-banner' },
                h('strong', null, t('plan.fallback')),
                plan.note ? h('span', { className: 'dshgr-detail' }, plan.note) : null,
                h('button', { type: 'button', className: 'dshgr-textbtn', onClick: regenerate }, t('plan.fallbackRetry'))
              )
            )
          : null,
        overviewOpen
          ? h(Overview, { plan, stepIndex, onPick: pickStep, onClose: () => setOverviewOpen(false), t })
          : (done
              ? h('div', { className: 'dshgr-completion' },
                  h('div', { className: 'dshgr-check', 'aria-hidden': true }, '✓'),
                  h('h2', null, t('completion.title')),
                  h('p', null, t('completion.detail', { steps: steps.length, screens: totalScreens })),
                  h('p', null, t('completion.note')),
                  h('div', { className: 'dshgr-actions' },
                    h('button', { type: 'button', className: 'dshgr-btn', onClick: restart }, t('button.restart')),
                    h('button', { type: 'button', className: 'dshgr-btn', onClick: () => openOriginal(coords) }, t('original'))
                  )
                )
              : h(StepView, {
                  step: currentStep, index: stepIndex, total: steps.length, screenIndex,
                  t, onOpenRef: (ref) => openReference(coords, stepIndex, ref),
                  noteEntry, onRetryNotes: () => retryNotes(stepIndex, screenIndex),
                })),
        (done || overviewOpen) ? null : h('div', { className: 'dshgr-footer' },
          h('button', { type: 'button', className: 'dshgr-btn', onClick: goBack, disabled: stepIndex === 0 && screenIndex === 0, 'aria-keyshortcuts': 'ArrowLeft' }, t('button.prev')),
          h('span', { className: 'dshgr-grow' }),
          h('button', {
            type: 'button', className: 'dshgr-btn dshgr-btn-primary', onClick: advance,
            disabled: state.kind !== 'ready', 'aria-keyshortcuts': 'ArrowRight',
          }, screenIndex < currentStep.screens.length - 1 || stepIndex < steps.length - 1
              ? t('button.next')
              : t('button.finish'))
        )
      )
    }

    function GuidedReviewMenu({ tab, dismiss, t }) {
      const coords = parseChangesAddress(tab && tab.contentId)
      if (!coords) return null
      return h(React.Fragment, null, h(Styles), h('button', {
        type: 'button', role: 'menuitem', className: 'dshgr-textbtn',
        style: { display: 'block', width: '100%', textAlign: 'left' },
        onClick: () => { dismiss(); pluginCtx.sidebarRight.openResource(reviewAddress(coords)) },
      }, '▤ ' + t('menu.guided')))
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        pluginCtx = ctx
        ctx.effect(() => ctx.locale.register(NS, COPY), 'guided-review: copy')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: 'guided-review',
          patterns: ['dsh-resource://guided-review/**'],
          priority: 'extension',
          canOpen: address => parseReviewAddress(address) !== null,
          title: address => { const c = parseReviewAddress(address); return c ? t('tab.title', { turn: c.turn }) : t('tab.title.generic') },
        }), 'guided-review: tab type')
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: REF_TAB_ID,
          kind: REF_KIND,
          priority: 'extension',
          title: () => t('ref.title'),
        }), 'guided-review: reference tab type')
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS,
        }, GuidedReviewTab)), 'guided-review: tab body')
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: REF_TAB_ID, locale: NS,
        }, RefPeek)), 'guided-review: reference tab body')
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title', key: REF_TAB_ID, locale: NS,
        }, RefTitle)), 'guided-review: reference tab title')
        ctx.effect(() => ctx.slots.inject('sidebar.right.tab.menu.item', () => ctx.slots.register({
          name: 'sidebar.right.tab.menu.item', id: 'guided-review.menu', locale: NS,
        }, GuidedReviewMenu)), 'guided-review: review menu item')
        ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: 'guided-review.turn-tail', locale: NS,
        }, GuidedReviewTurnTail)), 'guided-review: turn tail entry')
      },
    }
  },
})
