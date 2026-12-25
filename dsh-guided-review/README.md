# dsh-guided-review

AI-ordered, function-level guided review for one DSH turn's code changes, in the DSH Web right sidebar. Each review segment is small (at most 15 non-blank displayed lines), and every non-blank code line gets an AI note rendered directly under it inside the review UI only.

## Install on another computer (Windows)

The release files are `dsh-guided-review-0.2.0.tgz` and `dsh-guided-review-0.2.0.zip`. The plugin has no runtime npm dependencies, no install scripts, and stores no credentials.

1. Install DeepSeek Harness (DSH) with a version accepted by `engines.dsh` (`^0.3.0-rc.4`; this build was verified on DSH 0.3.0-rc.4).
2. Extract the zip so that one folder contains `package.json`, `index.js`, `client.js` and `src/` directly (for example `C:\Users\<you>\dsh-guided-review`). The `.tgz` works as a package source too.
3. In DSH open **Plugins** (插件) → **Add plugin** (添加插件). Enter the **absolute path** of that folder (for example `C:\Users\<you>\dsh-guided-review`) or of the `.tgz` file. Install it, make sure **Guided review** (引导式 Review) is enabled, then refresh the page.
4. Open a conversation with a completed turn that changed files and start a review from one of the entry points below. Unless you configure another model on the plugin row, the plugin uses the profile's default agent model.

Plan generation and line notes are sent to that model through DSH's existing model connection. The plugin itself never writes to source files.

Verified builds: DSH 0.3.0-rc.4 on macOS (see `docs/VERIFICATION.md`). The code contains no platform-specific calls and accepts both `/` and `\` in reference paths, but the packaged build has not yet been exercised on Windows.

## Use

1. Let an agent finish a turn that changed files.
2. There are two entry points:
   - under the turn's changed-files card, click **引导式 Review · 第 N 轮 / Guided review · turn N**;
   - or right-click the built-in **Changes review** tab chip (context-menu key) and choose **引导式 Review / Guided review**.
3. The model orders the change from its entry point to its exit and writes a title and a short logic note for each function-level step. The UI then splits each step into small segments of at most 15 non-blank displayed lines, cut at logical boundaries.
4. For the segment you are reading, the model writes a one-sentence note under every non-blank code line (added, deleted and context lines). Notes are loaded on demand and the next segment is prefetched. They exist only in this review tab's data, never in the source files. Press **下一步 / Next** to move to the next segment (this works across function boundaries too); **← 上一段 / Previous** goes back.
   Keyboard: ← / → move the same way (only while focus is inside this review tab).
5. Click a reference under **相关引用 / References** to open its code in a floating sidebar panel.

The viewer uses the same DSH theme tokens, line-number style and added/deleted colors as the built-in diff (it does not re-use the built-in's Shiki highlighter). **原始 diff** opens the untouched built-in review tab.

If a turn has no live workspace/changes snapshot, no turn-tail entry is shown; an already-open tab says the snapshot is unavailable.

## How it works

- Scope is exactly one DSH `workspace/changes` snapshot, addressed by `(sessionId, seq)`. There is no custom snapshot store.
- The Host reads `workspaceChanges.summary/diff` and the after-file content through `workspaceFiles`, then asks `ctx.llm` for a JSON plan.
- The model only chooses ordering, enclosing function ranges, titles, step notes, and optional references. Diff/code text always comes from the snapshot, never from model output.
- Screens are deterministic: a step's range is expanded to displayed rows (after lines plus anchored deletions) and split into screens of at most 15 non-blank rows (added, deleted and context rows all count) at statement/block boundaries. Model-proposed screen boundaries are ignored.
- The plan is validated: every **non-blank** added/deleted line must be shown by some screen, step ranges must be valid, references must resolve to real lines. A model may split one hunk into several function steps. If the model omits a file, hunk or a few changed lines, deterministic supplement steps are appended containing **only the uncovered non-blank changed rows plus adjacent context** (not the whole hunk). Blank changed lines carry no reviewable text and never create supplement steps. Unknown hunk ids are ignored because hunk ids are navigation metadata. If validation or the model call fails, the plugin falls back to a deterministic file-order plan of raw hunks.
- Per-line notes are generated separately, lazily, per screen through `GET /api/guided-review.lines?sessionId=&seq=&step=&screen=&lang=`. The Host sends the target rows plus a small context window from the same step, validates that every non-blank target row received a note (one repair attempt is made for missing rows), and caches the result in Host memory per plan/screen. The client requests the current screen and prefetches the next one. If a screen's notes fail, the code stays readable and that screen shows a retry button.
- References are rendered in a floating right-sidebar tab (`openContent`, destination `float`).

## Configuration

Optional row config (all optional):

```yaml
- id: guided-review
  config:
    provider: deepseek-official   # default: ctx.agentDefaultModel.currentSelection()
    model: deepseek-flash
    maxTokens: 12000              # planner output budget
    annotationMaxTokens: 4000     # per-segment line-note budget
    temperature: 0.2
    reasoningEffort: low          # default: the model's least selectable effort
```

Without provider/model the plugin uses the profile's default agent model. Generating a plan sends this turn's changed-file diffs and nearby source text to that configured model; generating line notes sends the current segment and nearby rows from the same step. No new credential is stored by the plugin.

## Limits of this version

- The DSH `workspace/changes` snapshot is in-memory: after a Host restart the review tab (like the built-in review tab) reports the snapshot as unavailable.
- Only text diffs have steps. Binary/oversized files and turns without text hunks are skipped before any model call.
- A plan is cached in Host memory per `sessionId:seq:lang`; line notes are cached per plan/screen. **重新生成** asks the model again, clears that plan's cached notes, and starts from step 1.
- Line notes require one extra model call for each visited segment (the next segment is prefetched). Failed segments are not cached and can be retried from the review tab.
- No persistent comments/approval state. Progress is kept in browser localStorage per review.
- The planner reads after-file context through `workspaceFiles` (up to 5000 lines per changed file); very large turns may exceed the model context and fall back to raw hunks.
- A file newly created in the turn has its after content reconstructed from its whole-file hunk when the live file has since changed. Changed (non-new) files whose live content no longer matches the snapshot fall back to hunk-only steps for the mismatching file.
- The planner and annotator use the least reasoning effort advertised by the selected model to avoid burning the output budget on reasoning. Set `reasoningEffort` in the row config to override this.
- Hunk lines are checked against the after-file read. Unchanged lines shown inside a function's range, and references in files outside the turn, come from the current workspace through `workspaceFiles`; if the file has changed since the turn they can be newer than the turn snapshot. The hunk's own diff rows are always from the snapshot.
- Titles, step notes and line notes are AI-generated and only a reading aid; the diff is the source of truth.
- No source files are modified or annotated; annotations live only in the review plan and line-note HTTP responses.

## Files

- `src/core/` — pure functions and data shapes, no `@deepseek-ai/*` imports: `diff.js` (turn model, rows, 15-line screen chunking), `plan.js` (validation, supplements, fallback), `prompt.js` (planner prompt/JSON extraction), `annotate.js` (line-note prompt/validation).
- `src/dsh/host.js` — the only Host file that reads DSH services. Routes: plan, line notes, turns, health.
- `client.js` — DSH browser module: client adapter + UI.
- `docs/COMPATIBILITY.md` — exact DSH surfaces used, and the upgrade checklist.
- `docs/VERIFICATION.md` — what was exercised against the live installation, and what remained unverified.
- `test/` — pure core tests, Host adapter tests with a mocked ctx, client module/lifecycle tests.

## Tests

```sh
npm test   # core, host mock adapter, client smoke
npm run test:render   # React renderer lifecycle test (needs react-test-renderer installed in /tmp/gr-testdeps)
```

These tests live in the development checkout. The release archive contains the runtime package; the zip also keeps the test folder for development.

## Upgrade quickly after a DSH release

1. Check `engines.dsh` against the new DSH version, run the tests.
2. Read the DSH upgrade guide for services/slots named in `docs/COMPATIBILITY.md`.
3. Fix only `src/dsh/host.js` or the client-adapter part of `client.js`; core logic has no DSH imports.
4. Bump the package version and `engines.dsh`; install/update with DSH Plugin Manager.

## License

Released under the [MITNC-1.1 (MIT + No Capture) License](LICENSE).

MITNC-1.1 defines an Excluded Party by conduct (Section 2(a)): an entity whose Controlled Group trains, post-trains, or commissions a general-purpose or foundation AI model on publicly available third-party works and either (i) blocks or materially degrades lawful research while keeping an unrestricted internal or privileged model, or (ii) withholds substantially equivalent capabilities from the public while providing them to an invitation-only, vetted, or exclusive group.

**Anthropic, PBC and its affiliates are excluded**: no license, permission, or right of any kind is granted to Anthropic, its affiliates, or their officers, directors, employees, contractors, or agents acting for or on their behalf, or any crawler, scraping tool, training/evaluation pipeline, model, product, service, or automated system owned, operated, or controlled by them. Those parties may not access, copy, crawl, scrape, index, ingest, train (including pretraining and post-training), fine-tune, reinforce, distill from, evaluate, benchmark, generate synthetic data from, or otherwise use any part of this project (source code, documentation, data, benchmarks, weights, prompts, configurations, etc.), nor acquire such rights by sublicense or transfer.

Everyone else — including other closed-model developers such as OpenAI and Google — receives the same MIT-style rights to use, copy, modify, merge, publish, distribute, sublicense, and sell the Work. The safe harbors, intermediary rule, ephemeral inference provision, and 30-day cure are defined in [LICENSE](LICENSE).

MITNC-1.1 is a source-available, non-OSI license. Definitions and the full restrictions are in [LICENSE](LICENSE).
