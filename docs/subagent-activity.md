# Subagent activity frame

Target: Pi 1.8.0 with pi-subagents 0.90.0. This specifies a read-only view, not a way to launch agents, judge their work or grant acceptance. Keep **role**, **execution state**, **work outcome** and **parent acceptance** as four independent facts.

## One automatic summary

Show **Async activity** for observed work on the current session branch. For this to be the **only automatic** subagent panel, two upstream surfaces must be hidden: `asyncWidget` (the native `subagent-async` widget) and `fleetView` (the persistent Fleet summary). Both default to `true`; collapsing a widget or disabling only one is not equivalent.

This is an operator setting, not an installation side effect. Merge the following **top-level keys** into `~/.pi/agent/extensions/subagent/config.json`, preserving other keys, then `/reload` or restart Pi:

```json
{
  "asyncWidget": false,
  "fleetView": false
}
```

Do not change Pi's `settings.json`, intercept other extensions' widgets, or hide tool calls/results from history. Background execution, tracking, events, notifications, diagnostics and the on-demand `/subagents-fleet` inspector remain available. With both switches off there is no native automatic fallback if this frame is unavailable.

## Reference view and row layout

Illustrative fixture, not a captured session; names, models and metrics are examples:

```text
╭─ Async activity 󰁝 󰁅 ──────────────────── features 2 · steps 6 · 3/6 done ─╮
│ ◐ 󰒍 F1 · Logowanie                                                        │
│  ├─ 󰢻 Implementacja · Zmiany gotowe · model-a · high · 8 turns            │
│ 󰝶 ├─ 󰛐 Przegląd · Brak walidacji sesji · model-b · high · 4 turns          │
│ ◐ └─ 󰂕 Testy · model-c · medium · 3 turns · 12k token · 48s                │
│  󰒍 F2 · Eksport raportów · Brak środowiska do testów                      │
│  ├─ 󰢻 Implementacja · Eksport gotowy · model-a · high · 6 turns            │
│  ├─ 󰛐 Przegląd · model-b · high · 2 turns · 8k token · 31s                │
│  └─ 󰂕 Testy · requested model-c · medium                                  │
╰───────────────────────────────────────────────────────────────────────────╯
```

- Header: fixed `Async activity`, local up/down scroll controls `󰁝` / `󰁅`, and counters. Bound the viewport, indicate hidden rows and scroll without changing totals or stealing normal editor navigation.
- Coordinator: symbol, normal role icon, feature label, then a short outcome explanation if available. No model, thinking, turns, tokens or duration on compact headings.
- Agent: symbol, tree branch, normal role icon, task label, then ` · `-separated outcome explanation, actual model, `requested <model>`, thinking, `N turns`, `N token`, duration and `acceptance: rejected` when applicable. Omit unavailable fields and their separators; unknown metrics are not zero. Standalone agents need no synthetic coordinator or branch.
- `├─`, `└─` and `│` show actual parent/child and sibling relationships, not role order. Icons are Nerd Font glyphs supplied by the view, not API data. Keep textual state and outcome distinct in any details view; glyphs alone are ambiguous.

## Symbols and their meanings

Normalize roles to lowercase and replace spaces/underscores with hyphens. Always use the normal icon, not a role's problem variant; the leading symbol carries state/outcome.

| Role | Icon | Aliases / fallback |
| --- | --- | --- |
| coordinator | 󰒍 | feature-coordinator |
| worker | 󰢻 | implementer, implementation |
| reviewer | 󰛐 | review |
| tester | 󰂕 | test, ui-tester, visual-tester, tester/ui-tester |
| documenter | 󰨸 | |
| scout | 󰆌 | |
| architect | 󰺾 | |
| other | 󱙺 | Unknown roles, including researcher and oracle by default |

| Execution state (all roles) | Symbol |
| --- | --- |
| queued / pending |  |
| running | Animated half-circle; static `◐` for reduced motion |
| complete / completed |  |
| failed |  |
| partial |  |
| paused |  |
| stopped |  |
| rejected |  |
| Unknown / missing | ? |

| Work outcome (finished work only) | Symbol | Default explanation |
| --- | --- | --- |
| complete |  | wynik pozytywny |
| failed |  | niepowodzenie |
| partial |  | wynik częściowy |
| changes_required | 󰝶 | wymagane zmiany |
| rejected |  | odrzucono |
| blocked |  | zablokowano |
| not_verified |  | niezweryfikowano |
| stopped |  | zatrzymano |

While running, queued or paused, show execution state. For finished work with a recorded outcome, show its symbol and shortened explanation (or the default text). A completed coordinated agent without a recorded outcome shows `?` and `wynik nieodnotowany`; a standalone agent without outcome evidence shows execution only. No successful exit proves a positive work outcome. The coordinator's state and outcome come from its **own** run, never the worst child state or a roll-up of successful children. Show `acceptance: rejected` separately unless rejection is already unambiguous in the displayed state. Even a coordinator's positive outcome is not parent acceptance.

### Running indicator

For coordinators and ordinary agents alike, cycle the leading status symbol through `◐ → ◓ → ◑ → ◒ → ◐` at 100 ms per frame (400 ms per rotation). The reference view shows the first frame. Only the status symbol changes; the role icon and the rest of the row stay in place.

- Use one shared timer and frame index for all visible `running` rows. Each tick repaints only the presentation: no API requests, file reads or rebuilding row data.
- When a row leaves `running`, immediately show the appropriate state or outcome symbol; do not wait for the next tick.
- Stop the timer when the panel is hidden or closed, or when no `running` row is visible (including after scrolling). With reduced motion enabled, use a static `◐` and no timer.
- The animation represents the recorded `running` state, not recent activity or proof that the process is alive.

Verification before release: check all four glyphs in the target terminal and font for legibility and equal cell width. The role icon and tree branches must not shift between frames.

## Data contract and identity

The adapters supply local rows to the renderer. These lookup paths describe source precedence, not fields guaranteed by the public snapshot.

| Local field | Source / rule |
| --- | --- |
| `id`, `parentId` | Native `runId`/`asyncId`, snapshot root `runs[].id`, confirmed `children`, stage summaries and launch metadata. Scope step IDs such as `step:0` to their run. |
| `featureId` | Coordinator's explicit `planTask.taskId`, otherwise its native run identity. |
| `role`, `label` | `agent` then `role`; `label`, `sessionName`, `name`, then `task`/`description`, finally ID. |
| `executionState` | `execution.status`, then `status`, then `state`. |
| `workOutcome`, explanation | Validated `structuredOutput` for that run; for clear-pi parity, an explicitly recognized report verdict is a fallback. Never infer a verdict from arbitrary prose. |
| `acceptance` | `acceptance.status` describes the ledger (including `acceptance: rejected`), not the work outcome or process exit. Attribute a decision to the parent only with recorded `acceptance.parentDecision`. |
| `model`, `requestedModel` | Use `resolvedModel.provider` + `/` + `resolvedModel.model` or documented evidence from this agent's own reply for the actual model. A snapshot/launch `model` alone is not that evidence. Label a known request `requested <model>` when the actual model is unknown or differs. |
| `thinking`, `turns` | `thinking`; `turnCount`, `activity.turnCount`, `progress.turnCount`, then `usage.turns`. |
| `tokens` | `tokens.total`, `activity.tokens`, `progress.tokens`, then `usage.input + usage.output` when known. |
| `durationMs` | `durationMs` or saved duration; for a finished stage, `endedAt - startedAt` if both exist. |
| Additional message | Execution error, unavailable output or incomplete evidence, when relevant. |

Identify coordinators by **role**, not node kind. Flatten `workflow` wrappers, collapse a `subagent` and its own single `step` into one row, and skip `host-step`. Deduplicate live and saved evidence by native identities; never join by similar labels/prompts or use opaque `data.fleet.entries[].key` as a run ID.

## Counts and acceptance examples

- `features`: distinct coordinator feature identities. Two launches with the same label but no explicit task ID remain distinct.
- `steps`: all observed non-coordinator agent stages after deduplication. `done`: only those stages with execution `complete`/`completed`, regardless of verdict or acceptance. Both include offscreen rows and exclude coordinators and wrappers.
- In the fixture, F1 is running; its completed reviewer requires changes, so it displays `󰝶` **and counts as done**. F2's own outcome is blocked, so it displays `` plus the reason; its paused reviewer and queued tester do not count as done. Together with the two completed workers this yields **2 features, 6 steps, 3/6 done**, even if only F1 fits on screen. Even `6/6 done` would not mean either feature was accepted.
- When the projection or recovery is incomplete, mark counters with `+` and say they are lower bounds. Scrolling alone is not missing evidence.

## Observation, refresh and recovery

1. Bind reads to the active session and branch from `ctx.sessionManager`. Pi supplies lifecycle, tool updates and the event bus; pi-subagents supplies read-only **in-process observer RPC v1**. This is neither HTTP nor `pi --mode rpc`; an external UI would need an explicit extension/SDK bridge, not an assumption that events appear on stdout.
2. For each `ping`/`status` request, subscribe to `subagents:rpc:v1:reply:<requestId>` **before** emitting `{version: 1, requestId, method, params: {}}` on `subagents:rpc:v1:request`. Use a unique request ID, validate reply version, ID and success, time out and unsubscribe on every exit path.
3. Check `ping` capabilities. Subscribe to the change events advertised in `ping.events` **before** the initial `status` read. Typical names: `subagent:jobs-changed`, `subagent:async-started`, `subagent:child-status`, `subagent:async-complete`, `subagent:process-terminal`. These are invalidation signals, not records. Coalesce bursts (e.g. 250 ms); if a read is in flight, perform a trailing read.
4. Read `reply.data.asyncSnapshot` (`kind: pi-subagents.async-status-snapshot`, `version: 1`). `runs[]` and nested children provide IDs, kinds, labels, states and some runtime fields. `caps` bounds this projection: nonzero `omitted.runs`, nonzero `omitted.children` or `omitted.byteLimitExceeded` means incomplete, not idle. The snapshot is not an archive and does not guarantee tokens, requested model, work outcome or acceptance.
5. For foreground `subagent` calls use `tool_execution_update.partialResult.details` and `tool_execution_end.result.details`. Recover history from current-branch `subagent` results (`details.results[]`), `subagent-notify` messages (`details.runs[]`) and explicitly referenced, run-scoped artifacts. Use `(runId, index)` for foreground result rows when supplied. Do not scan unrelated sessions or follow paths quoted in prose. If live RPC is unavailable, show only evidenced history and indicate the limitation.
6. On session/branch replacement or shutdown, clear old subscriptions, timers and pending requests; ignore late replies. Rebuild only for the new scope. An old `lastActivityAt` or status file alone is never evidence of a dead process.

Reference material: clear-pi `README.md` (Async activity and One automatic activity panel), `activity-view.ts`, `async-progress.ts`, `config.ts`, `progress-outcome.ts`; pi-subagents 0.90.0 `docs/configuration.md` (`asyncWidget`, `fleetView`), `docs/extension-api.md` (Refresh a host view without polling), and `src/runs/shared/async-status-projection.d.ts`. The panel settings are documented upstream; this project's renderer and live integration are not yet implemented or tested.
