# Async activity panel

**Async activity** is a read-only summary of observed subagent work on the current session branch, separate from [Agent activity](activity-and-editor.md). It distinguishes **role**, **execution state**, **work outcome** and **parent acceptance**. See the [README](../README.md#optional-pi-subagents-panel) for compatibility, recovery limits and how to opt out of the upstream automatic panels.

## Reference view and row layout

Example with two features (not a screenshot):

```text
╭─ Async activity 󰁝 󰁅 ──────────────────── features 2 · steps 6 · 3/6 done ─╮
│ ◐ 󰒍 F1 · Logowanie                                                        │
│  ├─ 󰢻 Implementacja · Zmiany gotowe · model-a · high · 8 turns            │
│ 󰝶 ├─ 󰛐 Przegląd · Brak walidacji sesji · model-b · high · 4 turns          │
│ ◐ └─ 󰂕 Testy · model-c · medium · 3 turns · 12000 token · 48s              │
│  󰒍 F2 · Eksport raportów · Brak środowiska do testów                      │
│  ├─ 󰢻 Implementacja · Eksport gotowy · model-a · high · 6 turns            │
│  ├─ 󰛐 Przegląd · model-b · high · 2 turns · 8000 token · 31s              │
│  └─ 󰂕 Testy · model-c · medium                                            │
╰───────────────────────────────────────────────────────────────────────────╯
```

- Header: fixed `Async activity`, local up/down scroll controls `󰁝` / `󰁅`, and counters. Bound the viewport, indicate hidden rows and scroll without changing totals or stealing normal editor navigation.
- Coordinator: symbol, normal role icon, feature label, then a short outcome explanation if available. No model, thinking, turns, tokens or duration on compact headings.
- Agent: symbol, tree branch, normal role icon, task label, then ` · `-separated outcome explanation, model name (actual model, falling back to requested; known provider prefix and `requested` label omitted), thinking, `N turns`, `N token`, duration and `acceptance: rejected` when applicable. Omit unavailable fields and their separators; unknown metrics are not zero. Standalone agents need no synthetic coordinator or branch.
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

While running, queued or paused, the panel shows execution state. For finished work with a recorded outcome, it shows the outcome symbol and explanation (or default text), subject to available width. A finished child without a recorded outcome shows `?` and `wynik nieodnotowany`; a standalone agent without outcome evidence keeps its execution symbol. A coordinator reports its **own** run, not a roll-up of children. `acceptance: rejected` appears separately unless the execution state or work outcome already says `rejected`. A successful exit or positive outcome does not prove parent acceptance.

### Running indicator

For coordinators and ordinary agents alike, cycle the leading status symbol through `◐ → ◓ → ◑ → ◒ → ◐` at 100 ms per frame (400 ms per rotation). The reference view shows the first frame. Only the status symbol changes; the role icon and the rest of the row stay in place.

- Use one shared timer and frame index for all visible `running` rows. Each tick repaints only the presentation: no API requests, file reads or rebuilding row data.
- When a row leaves `running`, immediately show the appropriate state or outcome symbol; do not wait for the next tick.
- Stop the timer when the panel is hidden or closed, or when no `running` row is visible (including after scrolling). With reduced motion enabled, use a static `◐` and no timer.
- The animation represents the recorded `running` state, not recent activity or proof that the process is alive.

Glyph legibility and equal cell width are part of [physical terminal acceptance](terminal-acceptance.md#existing-branch-activity--diagnostics).

## Data contract and identity

The adapters supply local rows to the renderer. These lookup paths describe source precedence, not fields guaranteed by the public snapshot.

| Local field | Source / rule |
| --- | --- |
| `id`, `parentId` | Native run IDs, confirmed child relationships and launch metadata. Scope local step IDs such as `step:0` to their owning run. |
| `featureId` | Coordinator's explicit `planTask.taskId`; feature counts fall back to the run identity. |
| `role`, `label` | `agent` then `role`; `label`, `sessionName`, `name`, then `task`/`description`, finally ID. Sparse updates do not overwrite stronger names. |
| `executionState` | `execution.status`, then `status`, then `state`. Unknown states such as `detached` do not imply completion. |
| `workOutcome`, explanation | Recognized `structuredOutput.status` plus a non-empty `summary` or `reason`; failed structured output, prose and exit codes do not qualify. |
| `acceptance` | `acceptance.status` describes the ledger, not the work outcome or process exit. A parent decision is separate evidence (`acceptance.parentDecision`). |
| `model`, `requestedModel` | Actual model from `resolvedModel` or the agent's own assistant reply. `requestedModel` or launch/snapshot `model` is the display fallback when actual model is unknown. The compact view uses the observed model ID as-is. For requested models it omits the longest prefix that matches a provider and model in Pi's registry, preserving unresolved IDs intact. Both full values remain in the row data. |
| `thinking`, `turns` | `thinking`; `turnCount`, `activity.turnCount`, `progress.turnCount`, then `usage.turns`. |
| `tokens` | `tokens.total`, `activity.tokens`, `progress.tokens`, then `usage.input + usage.output` when both are known. |
| `durationMs` | `durationMs`, then the value in `activity`, `progress` or `progressSummary`, then `endedAt - startedAt` when valid. |

Coordinators are identified by **role**, not node kind. The adapter flattens `workflow` wrappers, collapses a matching `subagent` and its own single `step`, and skips `host-step`. Live and saved rows merge by native identity or a confirmed alias, never by similar labels/prompts or opaque Fleet keys.

## Counts and acceptance examples

- `features`: distinct coordinator feature identities. Two launches with the same label but no explicit task ID remain distinct.
- `steps`: all observed non-coordinator agent stages after deduplication. `done`: only those stages with execution `complete`/`completed`, regardless of verdict or acceptance. Both include offscreen rows and exclude coordinators and wrappers.
- In the fixture, F1 is running; its completed reviewer requires changes, so it displays `󰝶` **and counts as done**. F2's own outcome is blocked, so it displays `` plus the reason; its paused reviewer and queued tester do not count as done. Together with the two completed workers this yields **2 features, 6 steps, 3/6 done**, even if only F1 fits on screen. Even `6/6 done` would not mean either feature was accepted.
- When the projection or recovery is incomplete, mark counters with `+` and say they are lower bounds. Scrolling alone is not missing evidence.

## Observation, refresh and recovery

- Pi supplies current-branch launch calls, tool results and notifications. The adapter binds status roots to native launch IDs before admitting them and their confirmed descendants. Foreground results with no separate run ID use the owning run and stable stage index. The extension does not read result artifacts from disk.
- The read-only integration uses **in-process observer RPC v1**, not HTTP or `pi --mode rpc`. It subscribes to the request-specific reply before sending `ping` or `status`, validates the envelope, and unsubscribes on reply, timeout or disposal.
- If `ping` advertises snapshot v1, the adapter subscribes to advertised changes before the first status read. Change events invalidate the view's snapshot rather than supplying records. Bursts coalesce over 250 ms with at most one read in flight and one trailing refresh. There is no polling.
- A bounded, unavailable or unbound snapshot is not proof of an idle branch. If RPC is unavailable, only evidenced branch history is shown. Branch replacement or shutdown cancels old subscriptions and requests; late replies cannot update the new branch.
