# Verification record — 2026-12-21

Running DSH: **0.3.0-rc.4** (desktop profile, macOS). Package version **0.2.0**.
The plugin was installed as a local bundle (linked directory) and reloaded through DSH's
plugin manager (`set_plugin`, result: `application: applied`).

## Automated tests (current code)

- `npm test` passes: core, Host adapter integration (mocked DSH services), client module smoke test.
  - Core: 15-non-blank-line screen cap including deletions; deterministic logical-boundary chunking
    (32-line range → 15/15/2; deletion-heavy 55 displayed rows → 4 screens); EOF trailing deletions
    covered without a supplement; supplements contain only uncovered changed rows plus adjacent
    context; **blank changed lines do not create supplement steps**; shared hunk / unknown hunk id
    tolerance; planner prompt shape; per-line annotator prompt (zh/en), reply parsing, blank-row
    handling and missing-row reporting.
  - Host: AI plan + references (including Windows-style reference paths); `/api/guided-review.lines`
    generates and caches notes; caches are separated by `lang`; `refresh=1` clears that plan's
    notes; invalid step/screen/plan errors; missing-note repair retry; persistent missing notes → 502
    and retry (errors not cached); fallback plan still gets notes; **turn lookup uses
    `sessionQuery.listEvents` + `readEvent`** and returns only turns with live snapshots.
  - Client smoke: module loader entry, tab types, all five slot registrations.
- `node test/client.render.test.mjs` passes (React test renderer; react/react-test-renderer from
  `/tmp/gr-testdeps` on this machine): inline line notes under code rows, next-screen prefetch,
  step → segment → next function → completion, restart, overview, reference peek payload and
  rendering, menu entry, note generation failure and per-segment retry,
  **turn-tail component with the real `turn: { turn: N, ... }` TurnLocation prop shape** and turn-tail entry.

## Live walkthrough (DSH 0.3.0-rc.4, macOS)

- Plugin reloaded with `set_plugin` (`application: applied`, no warnings) and shown enabled in the
  Plugins page (`启用 引导式 Review = 1`) with the updated locale description.
- Opened the guided review from the built-in **Changes review** tab context menu
  (right-click tab chip → `引导式 Review`) for a completed turn with a one-file change.
- The model route was `deepseek-official/deepseek-flash`; the plan came back `source: ai` with
  2 steps / 2 segments. The first segment rendered the segment title, step note, references and an
  inline AI note under every non-blank code row. **Next** / **Previous** navigation and the second
  segment were exercised. (The second segment was a supplement for a blank added line; the current
  code no longer creates that kind of supplement.)
- The turn-tail entry was not visible during this walkthrough. Reading the installed DSH sources
  found two causes, both fixed in the current code and covered by tests:
  1. `conversation.chat.turnTail` owner `turn` is a `TurnLocation` object (`turn.turn` is the
     number), not an integer.
  2. `sessionQuery.filterEvents` only indexes events with semantic text; `workspace/changes` is
     log-only, so the turn lookup now uses `listEvents` + `readEvent`.

## Not verified for the current build

- The turn-tail entry fix (and the blank-line supplement removal) has not been re-checked in the
  live UI after the final Host change: the last plugin reload attempt timed out waiting for
  approval. The right-click **Changes review** tab entry remains available as a verified fallback.
- Windows installation and runtime were not exercised; the package was built and tested on macOS.
  The code has no platform-specific calls and reference paths accept both `/` and `\`.
- Dark theme, narrow-window visual review and a long real turn were not re-exercised for 0.2.0.
