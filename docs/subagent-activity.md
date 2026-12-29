# Async activity panel

**Async activity** is a read-only summary of observed subagent work on the current session branch, separate from [Agent activity](activity-and-editor.md). It distinguishes **role**, **execution state**, **work outcome** and **parent acceptance**. See the [README](../README.md#optional-pi-subagents-panel) for compatibility, recovery limits and how to opt out of the upstream automatic panels.

## Reference view and row layout

Example with two features (not a screenshot):

```text
╭─ Async activity ───────────────────────── features 2 · steps 6 · 3/6 done ─╮
│ ◐ 󰒍 F1 · Logowanie                                                        │
│  ├─ 󰢻 Implementacja · Zmiany gotowe · model-a · high · 8 turns            │
│ 󰝶 ├─ 󰛐 Przegląd · Brak walidacji sesji · model-b · high · 4 turns          │
│ ◐ └─ 󰂕 Testy · model-c · medium · 3 turns · 12000 token · 48s              │
│  󰒍 F2 · Eksport raportów · zablokowano: Brak środowiska do testów         │
│  ├─ 󰢻 Implementacja · Eksport gotowy · model-a · high · 6 turns            │
│  ├─ 󰛐 Przegląd · model-b · high · 2 turns · 8000 token · 31s              │
│  └─ 󰂕 Testy · model-c · medium                                            │
╰───────────────────────────────────────────────────────────────────────────╯
```

- Header: fixed `Async activity`, local up/down scroll controls `󰁝` / `󰁅` only for directions with hidden rows, and counters. Show `... N above` before the visible rows and `... N below` after them, omitting either line when its count is zero. Bound the viewport and scroll without changing totals or stealing normal editor navigation.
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
| complete / completed without a work outcome | ? · wynik niedostępny |
| failed |  |
| partial |  |
| paused |  |
| stopped |  |
| rejected |  |
| Unknown / missing | ? |

| Work outcome (finished work only) | Symbol | Default explanation |
| --- | --- | --- |
| complete |  | wynik pozytywny |
| passed |  | zaliczono |
| failed |  | niepowodzenie |
| partial |  | wynik częściowy |
| changes_required | 󰝶 | wymagane zmiany |
| rejected |  | odrzucono |
| blocked |  | zablokowano |
| not_verified |  | niezweryfikowano |
| stopped |  | zatrzymano |

While running, queued or paused, the panel shows execution state. For finished work with a recorded outcome, it shows the outcome symbol and explanation (or default text), subject to available width. A successfully finished process without outcome evidence shows `?` and `wynik niedostępny` for **every** role. Failed, rejected, stopped and partial execution keep their own icons when the work outcome is absent. `partial`, `blocked` and `not_verified` prefix the excerpt with distinct default explanations because they share ``. A coordinator reports its **own** run, not a roll-up of children. `acceptance: rejected` appears separately for ledger/parent rejection unless the execution state or work outcome already says `rejected`. `review-required` is not a negative review. A successful exit or positive outcome does not prove parent acceptance.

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
| `role`, `label` | `agent` then `role`; explicit launch/step `label` → `sessionName` or stage `name` → public display `description` → agent → short ID. Keep the first equally strong label. Never use raw `task` or `goal` (prompts), UUID labels or technical wrapper names. |
| `executionState` | Recognized `execution.status`, `status`, `state` or progress; final exit code only as execution fallback. `detached` is not completion. An active update cannot reopen a finished run. |
| `workOutcome`, explanation | Exact allowlist above. Final tool/async completion `structuredOutput` → saved wait projection → scoped nested lifecycle result → capability-gated observer `outcome`. Require a non-empty string `summary` or `reason` for structured output. Trust `outputPartial` and `structuredOutputFailed` only when absent or `false`, checking both the owner and selected self step in enriched snapshots. `true` suppresses the verdict; a malformed value also warns without discarding independently valid metadata. Reject wrong output types and unrecognized statuses. Only the dedicated observer projection may omit both strings. `outcomeSource` records provenance, not proof that the report is true. |
| `acceptance` | `acceptance.status` describes the ledger, not the work outcome or process exit. A parent decision is separate evidence (`acceptance.parentDecision`). |
| `model`, `requestedModel` | Actual model from `resolvedModel` or the agent's own assistant reply. `requestedModel` or launch/snapshot `model` is the display fallback when actual model is unknown. The compact view uses the observed model ID as-is. For requested models it omits the longest prefix that matches a provider and model in Pi's registry, preserving unresolved IDs intact. Both full values remain in the row data. |
| `thinking`, `turns` | `thinking`; `turnCount`, `activity.turnCount`, `progress.turnCount`, then `usage.turns`. |
| `tokens` | `tokens.total`, `activity.tokens`, `progress.tokens`, then `usage.input + usage.output` when both are known. |
| `durationMs` | `durationMs`, then the value in `activity`, `progress` or `progressSummary`, then `endedAt - startedAt` when valid. |

Coordinators are identified by **role**, not node kind. Flatten `workflow` and known chain/parallel containers; ignore `host-step`. In v1 a single local `step:0` under `subagent` can represent the owner's execution. For a confirmed single launch, fold compatible `step:0` and exact owner-ID steps into the owner even beside other lanes. Otherwise require an uncontradicted v1 shape (only one direct step, compatible roles, no child omissions or previously established self step). Never collapse a foreign native ID, another key or several steps by role. Keep the owner's state; visit nested runs **both** under the step and beside it. V1 cannot distinguish every one-lane projection from a single run; see the [observer proposal](pi-subagents-observer.md).

Scope keys by owner even when another root has the same text. Notification parents must provide a valid `runId` or `workflowRunId`; when both are present they must agree. In a notification child only, `runId: "unavailable"` represents a local stage, not a native ID, and requires an explicit `workflowKey`: 1–128 ASCII letters, digits, dots, underscores or hyphens, starting with a letter or digit. A later real ID for that owner's key upgrades the same row. Explicit result, inventory, child-event metadata or a validated snapshot step's `runId` binds an alias to a native run. In pi-subagents 0.91.0, a materialized workflow lane keeps its local `id` and separately supplies its child's native `runId`; merge the local row and reparent its descendants without folding a different native child into the owner's self step. An invalid explicit ID is not a request to fall back to the local key. A reused key is ambiguous: retain both native attempts, stop applying key-only updates and mark lower bounds. No joins by label, prompt, Fleet key, role order, model or fix-round count. Prefer sibling `startedAt` when all are known, otherwise branch call order where available, then stable observation order.

Feedback uses a single line of `summary` or `reason`. Strip ANSI, controls, directional overrides, excess whitespace and redundant summary prefixes. Reject recognizable JSON, paths, credentials, hashes, contract markers and process boilerplate; use the status text when no useful fragment survives. This is a conservative filter, **not** a general secret detector: report authors should keep display text non-sensitive. Limit text to 160 terminal cells, then fit with an ellipsis using Pi's Unicode width functions. Reserve a short outcome, keep whole metrics in priority order (model, thinking, turns, tokens, duration), and spend remaining width on the excerpt. Narrower views drop trailing metrics before clipping the title to leave some outcome text. The coordinator stays compact.

## Counts and acceptance examples

- `features`: distinct coordinator feature identities. Two launches with the same label but no explicit task ID remain distinct.
- `steps`: all observed non-coordinator agent stages after deduplication. `done`: only those stages with execution `complete`/`completed`, regardless of verdict or acceptance. Both include offscreen rows and exclude coordinators and wrappers.
- In the fixture, F1 is running; its completed reviewer requires changes, so it displays `󰝶` **and counts as done**. F2's own outcome is blocked, so it displays `` plus the reason; its paused reviewer and queued tester do not count as done. Together with the two completed workers this yields **2 features, 6 steps, 3/6 done**, even if only F1 fits on screen. Even `6/6 done` would not mean either feature was accepted.
- When the projection or recovery is incomplete, mark counters with `+` and say they are lower bounds. Scrolling alone is not missing evidence.

## Observation, refresh and recovery

- Pi `getBranch()` supplies launch calls, matching tool results and custom messages. Recognize `subagent`, `subagent_workflow` (`script`, `file`, `name` or the reply block) and `subagent_resume`; validation and status/control calls are not launches. Normalize `options.chain` while preserving original session data. Keep parallel child labels and inherited requested models. Legacy 0.90.0 arguments remain readable. Cache launch arguments by `toolCallId`: `tool_execution_end` has no `args`. Replay persisted additions at settlement, retaining earlier evidence. Bind native `asyncId`/`runId` from a validated launch (including resume or slash result), not a status/control lookup or a receipt whose saved arguments cannot establish a launch. Foreground indices are scoped to their owner. A notification alone cannot anchor an orphan. Use only `details.runs[]`/`childRuns[]`, not notification text or output paths.
- `subagent:async-started` and `subagent:async-complete` require the owning session ID/file and branch identity (known run, exact launch call or confirmed workflow parent). Completion can contain `results[]` with structured output and nested summaries. `childStatus` supplies workflow keys and sometimes native IDs/labels. Observe already-emitted `subagent_wait`, legacy `bg_wait` and `subagent-wait-subscription` `details.completions[]` for known runs only. Do not issue wait calls. `NestedRunSummary` can supply session names and metrics, not validated verdicts in 0.90–0.91.
- The read-only integration uses **in-process observer RPC v1**, not HTTP or `pi --mode rpc`. It subscribes to the request-specific reply before sending `ping` or `status`, validates the envelope, and unsubscribes on reply, timeout or disposal.
- If `ping` advertises snapshot v1, the adapter subscribes to advertised changes before the first status read. Use scoped typed event evidence immediately; `jobsChanged` invalidates the snapshot only for a v1 record. An advertised `processTerminal` v1 event with a known native run ID also invalidates it, but never supplies a work verdict or marks execution complete by itself. Bursts coalesce over 250 ms with at most one read in flight and one trailing refresh. There is no polling.
- A bounded, unavailable or unbound snapshot is not proof of an idle branch. No reply (including timeout) is normal without an observer. An incompatible v1 ping, snapshot or consumed event shape is reported in Pi; invalid data is skipped without removing prior evidence. Valid branch receipts and live events that can still be attributed safely remain usable; totals stay lower bounds while evidence is missing. Branch replacement or shutdown cancels old subscriptions and requests; late replies cannot update the new branch. A same-path compaction retains observed rows. Reload starts from branch history; 0.90–0.91 do not promise to replay all finished jobs or completion events. Missing snapshot launches/rows, omissions and unavailable identity are lower bounds. `tests/activity-observer.test.mjs` exercises two distinct coordinators and eight completed stages (ten scrollable rows) under both contracts.
- Calls made through codemode/`ctx.executeTool()` are admitted live only beneath an exact native call on the current branch; do not parse scripts. Preserve these calls across same-branch settlement, but drop them when their native root leaves the branch. Replay Pi's bounded `nestedCalls.calls[]` only as argument evidence. Pi omits nested result payloads and may omit large arguments, so these records alone cannot recover native run IDs or verdicts after reload. Missing bindings remain lower bounds; a matching label, script return value or unanchored notice cannot fill the gap.
- The panel performs local computation only: no extra model tokens, prompts, tools, context writes or model requests. Neither rendering nor scrolling reads the bus, session, registry or filesystem. No child transcript, reasoning, log or private module is needed.

## Nested results

With `asyncActivity.nestedResults` enabled (default, forced off for untrusted projects), an observer without `asyncActivityDetails` can use a pi-subagents 0.90–0.91 lifecycle v3 result. Only a branch launch receipt for a single background run and an already observed terminal child with its own native UUID qualify. The panel never discovers children on disk.

The adapter asynchronously checks exactly `<pi-subagents temp root>/async-subagent-results/nested/<parent UUID>/<child UUID>.json` (regular file, at most 256 KiB). It checks the receipt directory against the runtime temp root, the default `run-0` owner session against the active session file, and the child's directory, identity, single-run shape, state and role. No report-supplied paths are opened. Only display fields survive: session label, filtered structured verdict and excerpt, verified timing and usage, timeout flag and acceptance. A `true` completeness or capture-failure flag on the artifact skips enrichment; malformed flags at either level suppress the verdict but retain safe display fields. A safe opening sentence may survive when technical details later in the summary are unsuitable. A confirmed failed timeout without a verdict reads `przekroczono limit czasu`.

Identical projections share one read. A miss can retry once on a later update; there is no timer or file watcher. Late reads cannot cross branch resets or replace live verdicts. Custom session layouts, expired results, missing child IDs after reload or future incompatible formats can leave the verdict unavailable. The adapter does not generate completion messages in the chat.
