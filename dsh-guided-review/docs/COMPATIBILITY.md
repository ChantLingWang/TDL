# DSH compatibility surface

Verified against DSH **0.3.0-rc.4**. `engines.dsh` starts at `^0.3.0-rc.4`.
Everything below is the complete list of DSH contracts the plugin consumes; all
Host access is in `src/dsh/host.js` and all Client access is in `client.js`.

## Host contracts

| Surface | Use | Expected shape |
|---|---|---|
| ESM package export | `index.js` re-exports `apply` / `inject` | Loader plugin form: `apply(ctx, config)` is called. |
| `ctx.effect` | Owns routes, caches and cleanup | Returns a disposer; callback receives cleanup. |
| `ctx.connection.fetch.register` | `/api/guided-review.health`, `/api/guided-review.plan`, `/api/guided-review.lines`, `/api/guided-review.turns` | `{path, methods:['GET'], requestBody:'buffered', fetch(Request)->Promise<Response>}`; returns async disposer. Authenticated by DSH before our handler. |
| `ctx.workspaceChanges.summary(sessionId, seq)` | Turn summary | `{turn,cwd,files:[{path,display,added,deleted}],...}` or `undefined` when the snapshot is gone. |
| `ctx.workspaceChanges.diff(sessionId, seq, index, signal)` | File hunks | `{kind:'text',before,after,coarse,hunks:[{oldStart,oldLines,newStart,newLines,lines:('+'|'-'|' ')+text}]}` or `binary` / `oversized` / `undefined`. |
| `ctx.workspaceFiles.scopeOf(sessionId, signal?)` | Session file scope | Resolvable scope or `undefined`. |
| `ctx.workspaceFiles.read(scope, path, {offset,limit}, signal)` | Full after-file context | `{text,lines,eof,...}`; `text` is lines joined with `\n` without a trailing newline. |
| `ctx.llm.stream(opts)` | Planner model call and per-screen line-note calls | Async iterable of `text-delta` / `finish` chunks; `opts = {provider,model,system,messages,maxTokens,temperature,signal}`. Both calls use the same shape; line notes add `reasoningEffort` like the planner. |
| `ctx.llm.listProviders()` / `listModels(provider)` | Route fallback | Provider list and model catalog. |
| `ctx.llm.resolveModelInfo(provider, model, signal?)` | Choose the least reasoning effort (and optional metadata) | May return `{reasoning:{efforts:[{id}],defaultEffort}}`; missing reasoning is fine. Optional. |
| `ctx.get('agentDefaultModel')` | Default route | `currentSelection() -> {provider,model,...}`, optional. |
| `ctx.get('sessionQuery').listEvents/readEvent` | Turn-list lookup for the visible turn-tail entry | `listEvents(sessionId)` returns event records with `{seq,type}`; `readEvent({sessionId,seq,before:0,after:0},signal)` returns `{target:{data}}`; `workspace/changes` data carries `{turn}`. Do not use `filterEvents` here: it only indexes events with semantic text, and `workspace/changes` is log-only. Optional: route is 503 without the service. |
| `ctx.inject = ['connection','workspaceChanges','workspaceFiles','llm']` | Activation | Service names above must be present. |

## Client contracts

| Surface | Use | Expected shape |
|---|---|---|
| `window.__ModuleLoader__.load({id,factory})` | Browser entry | The factory returns the plugin shape; `require('react')` uses the shared baseline module. |
| `ctx.locale.register(ns,{zh,en})` / `ctx.locale.bind(ns)` | Copy | Returns candidate translations; slot registrations also take `locale: 'guidedReview'` for the injected `t`. |
| `ctx.sidebarRightTabs.register(defn)` | Tab types | `{id,kind,patterns?,priority,canOpen?,title}` for `guided-review`; a page type for `guided-review-ref`. Returns disposer. |
| `ctx.slots.inject(name, callback)` / `ctx.slots.register(opts, Component)` | UI seats | `sidebar.right.pane.tab` (keyed by our definition ids), `sidebar.right.pane.tab.title`, `sidebar.right.tab.menu.item` (list), `conversation.chat.turnTail` (list; owner `{turn: TurnLocation, seq, openFile}` + session runtime props; the turn number is `turn.turn`, not the object itself). |
| Slot standard props `useTabInfo`, `t`, `sessionId` | Tab body context | `useTabInfo().tab.contentId` is the address; `.navigation.params` is the openContent payload; `.tab.visible`, `.tab.actions.close()`. |
| `ctx.sidebarRight.openResource(address, opts)` | Open built-in review | Opens/reveals the existing `dsh-resource://changes-review/session/<sid>/<seq>/<turn>` tab with optional `{params}`. |
| `ctx.sidebarRight.openContent(kind, content, opts)` | Reference peek | `kind='guided-review-ref'` page; `opts={key,destination:'float'}`; content arrives as `navigation.params`. |
| Built-in `changes-review` address | Entry menu matching | `dsh-resource://changes-review/session/<encoded-session-id>/<seq>/<turn>`; tab record field is `contentId`. |
| Theme tokens | Diff / UI colors | `--dsw-alias-*`, `--dsw-font-*`, `--dsw-radius-*`, `--dsw-focus-ring-width` + `--dsw-focus-ring-color` (with `--dsw-alias-state-business-primary` fallback, as the ship styles do); no hard-coded colors. |

## Upgrade checklist (minutes, not a rewrite)

1. Run `node test/core.test.mjs`, `node test/host.integration.test.mjs`, `node test/client.smoke.test.mjs`; they encode the data shapes above (including the line-note route and 15-row segmentation), then `node test/client.render.test.mjs` for the React flow.
2. Read the installed DSH upgrade guide for the new release (services/slots named here).
3. Check the actual installed source/README for a renamed service, route field, slot prop or theme token.
4. Change only `src/dsh/host.js` or the small adapter section of `client.js`. `src/core/` imports no `@deepseek-ai/*`.
5. Bump `package.json` version and `engines.dsh` (currently `^0.3.0-rc.4`), then update through DSH Plugin Manager (the bundle is installed by local directory link).
6. Re-run tests and exercise the turn review tab once.

## Vendoring policy

No DSH source is modified or monkeypatched. The current build has not vendored
any DSH source file: diff markup and row layout were implemented locally from
the same token vocabulary and hunk data. If a future UI needs a copied DSH file,
put it under `src/vendor/dsh-ui/`, keep the MIT copyright/license text, record
package + file + DSH version + commit in a `PROVENANCE.md`, and keep it out of
`src/core/`.
