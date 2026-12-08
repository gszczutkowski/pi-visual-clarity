# Architecture review: what crosses each boundary?

Scope: the [requirements](architecture.md) and [Async activity spec](subagent-activity.md), checked against the installed **Pi 1.8.0 / pi-subagents 0.90.0**. This checkout contains specifications, not an extension. Statements about upstream contracts below are findings; the local model and acceptance envelope are proposals, not implemented classes or a change in requirements.

**Decision:** keep the two input adapters, one branch-local store, independent views and one Pi UI bridge. Do not promise full transcript replacement using public APIs, a complete async tree, or confirmed clipboard writes on every terminal. Prototype the transcript and copy paths before investing in styling.

## Data flow

```mermaid
flowchart TD
  P[Pi: branch entries, live messages, tools, footer facts] --> PA[PiAdapter]
  S[pi-subagents: status snapshot, changes, referenced results] --> SA[SubagentsAdapter]
  PA -->|branch anchors and subagent tool or notify envelopes| SA
  PA -->|scope, messages, tools, footer facts| ST[BranchStore: normalized facts in RAM]
  SA -->|identified runs, stages, coverage| ST
  D[Process console.warn / error] --> DC[Diagnostics: opt-in mirror]
  DC -->|always forward once| OC[Previous console method]
  DC -->|bounded local writes| L[Per-process diagnostic log]
  DC -->|saved error only, if activity group open| ST
  ST --> PS[PresentationState: group, deduplicate, count]
  PS -->|footer facts| F[FooterView]
  PS -->|ordered groups and copy source| C[ConversationView: prompt, activity, answer]
  PS -->|prepared tree rows and totals| A[AsyncActivityView]
  F & C & A --> B[PiUiBridge]
  B -->|footer, guarded transcript, widget, repaint| T[Interactive Pi terminal]
  T -->|input on a visible control| B
  B -->|viewport, working status and click| E[Prompt editor navigation]
  E -->|border controls and native cursor movement| B
  B -->|copy plain text on user action| CB[Clipboard]
  CB -->|confirmed, unconfirmed or failed| B
```

An entry point binds the current scope and owns disposal. `BranchStore` and `PresentationState` can be a single module: one set of facts, several read-only projections. The bridge translates input to view actions (copy, scroll, disclose); it does not interpret tool results. The footer factory is also an *input*: the bridge passes Pi's read-only footer provider to the Pi adapter, never to the store. No write-back to session entries, model messages, subagent runs, other widgets or operator settings.

## Contract inventory and gaps

| Owner | Reads → supplies / sets | Where the guarantee ends |
| --- | --- | --- |
| PiAdapter | `ctx.sessionManager.getSessionId()/getLeafId()/getBranch()`, `message_start/update/end`, `tool_execution_*`, `turn_end`, `agent_settled` → ordered visible text, available thinking, tool IDs/results, stream state and persisted anchors. Pass just the relevant tool/notify envelope to SubagentsAdapter. | Live message events do not carry a persisted entry ID. Use provisional slots; reconcile with `turn_end.messageEntryId/toolResultEntryIds` or the committed branch. Do not join by equal text. Never expose a thinking signature, hidden/redacted thinking or image bytes as text. |
| PiAdapter (footer) | `ctx.cwd`, `ctx.model`, `ctx.getContextUsage()`, thinking level; footer provider's `getGitBranch()`, `getExtensionStatuses()`, `onBranchChange()` → scalar facts. | Use the [required footer layout and narrowing order](architecture.md#footer-layout). Optional metrics need identified local sources; do not make external quota/account calls. |
| SubagentsAdapter | In-process `ping` + `status`, advertised invalidations; foreground tool `details.results[]`, branch `subagent-notify.details.runs[]`, optionally typed run-scoped artifact references → scoped runs, relations and optional metrics/evidence. | `asyncSnapshot` is bounded and not branch-tagged. Admit a root only with a native ID/tool call anchored on the current Pi branch, or a confirmed descendant of an admitted parent. Cache an early live launch anchor; otherwise omit unbound runs and mark coverage uncertain. Never join by label or opaque Fleet key. |
| SubagentsAdapter (semantics) | Separate execution, work outcome, acceptance and role; distinguish reported/launch/requested model. Prefer the child's `resolvedModel` or other documented own-reply evidence for actual model. | A snapshot step's `model` can be a launch hint. Unknown is not zero or success. `execution.status: detached` is not proof of completion; render unknown/detached, not done. `structuredOutput` is typed `unknown`: only a recognized, validated domain verdict for that run establishes outcome; `acceptance.status` is a ledger status, not necessarily a parent's decision. Preserve it for `acceptance: rejected`; only `acceptance.parentDecision`, when recorded, identifies an explicit parent decision. |
| PiUiBridge | Public `ctx.ui.setFooter` and `setWidget`; TUI component input/redraw; `copyToClipboard` → terminal and OS/terminal clipboard. | `registerMarkdownTransformer` changes Markdown per surface, not transcript layout; custom/tool renderers do not replace native rows. A version/shape-guarded private transcript bridge must preserve native notices, tools and focus. Disable only this enhancement on mismatch. Fullscreen routes mouse; regular mode does not. Pi's clipboard helper can resolve after **sending** OSC 52 without confirmation by the user's terminal. |
| Diagnostics | Only while enabled: process `console.warn/error` → previous method and bounded files under Pi's `getAgentDir()`; successful **error** writes also supply a compact display record. | Process-wide, not a tool/branch error event, not child-process stderr or arbitrary exceptions. No replay into another branch; with no open activity, file only. Use the [shared configuration precedence](architecture.md#configuration); diagnostics default off. Reduced-motion source is still open. |

The native `asyncWidget` and `fleetView` switches belong to **pi-subagents**, not the bridge. `~/.pi/agent` in the example is the default: upstream resolves its config relative to the active agent directory. Turning both off is an operator choice and removes automatic fallback; the inspector is still on demand.

## Minimum internal model

| Data in current scope | Identity / lifetime | Consumers |
| --- | --- | --- |
| `scope {sessionId, leafAtRebuild, generation, coverageReasons}` | Increment generation on branch replacement, not on normal leaf advancement. Discard old pending work on tree/session change. | Both adapters reject stale replies; counters carry incompleteness. |
| Ordered message/block records: role, visible source text, block kind, toolCallId, stream/interruption state | Persisted entry ID + block index; only active streams use provisional keys. Replace partial content, don't append copies of successive full snapshots. | Conversation groups refer to these records; prompt/answer copy reads source text, not borders or viewport lines. |
| `runs` and stage map: parent, role, label, feature ID, execution, outcome/reason, acceptance, optional model/metrics and their source | Run ID; foreground `(runId,index)`; local step keys qualified by owning parent path. Alias only with evidence. Same observation twice is an update, not two steps. | Async tree, counts including offscreen stages. Rich terminal evidence survives a later sparse snapshot; snapshot disappearance alone does not mean finished. |
| `footerFacts`; saved error references (message, saved path, optional bounded stack) | Current context; error bound to open group and chronological position at capture, not to an inferred cause. No copy of entire log in RAM. | Footer; Agent activity error disclosure. Warnings have no UI consumer. |
| Transient UI: scroll offset, focused control, copy result, expansion, animation phase | Local to each mounted view, cleared on disposal. | Rendering and input only. Never serialized. |

This scales with **one observed branch**, not the number of sessions on disk: one initial pass, maps for keyed updates, rows rebuilt on data/structure changes, viewport slices on scroll. Cost is proportional to retained branch text, stages and displayed error excerpts; it is **not constant memory for unlimited history**. Reference/calculate groups instead of duplicating raw payloads; release the old scope. Measure long transcripts before introducing virtualization, an artifact index or a database.

**Grouping clarified:** the [visual contract](activity-and-editor.md) specifies contiguous activity, expandable tool groups, subagent exchanges and native notice boundaries. Interpret “one frame” as one contiguous stretch, not permission to move notices. Keep transient streaming state separate from persisted entries; the visual contract includes continued work and resume with missing headings; interruption without a final answer still needs an expected result. Editor navigation works on the native unsent draft and viewport; it needs no session records, subscriptions or timer.

## What repeats?

| Trigger | Work | Not on this path |
| --- | --- | --- |
| Start/reload/tree switch; observer becomes ready | Rebuild branch on scope change. Connect/reconnect observer: subscribe for replies before sending, `ping`, subscribe to advertised changes, then one initial `status`; timeout/unsubscribe and ignore old-generation replies. | No directory-wide history scan or idle reconnect loop. |
| Message/tool update; footer fact changes | Update affected provisional record or scalar; coalesce redraw. Commit/reconcile at boundary. Read footer-only values from provider at footer refresh. | No branch rebuild per token, no subagent RPC per redraw. |
| Async invalidation | Coalesce bursts over ~250 ms; one request in flight, at most one pending refresh at a time. Upstream may lag; this is **not** a 250 ms freshness guarantee. | No periodic `status`; events themselves are not final records. |
| Visible running row, motion enabled | **One** shared 100 ms timer (10 paints/s target, 400 ms/cycle). Advance glyph and request repaint of prepared rows. | No I/O, no recount. Stop when hidden, reduced motion, scrolled offscreen, no visible running rows, or disposed. |
| Click/keyboard/resize | Copy once per activation; scroll/disclose/reflow locally. | No data refresh for scrolling; counts stay unchanged. |
| Console call while enabled | Forward once, format and write once; rotate before exceeding 1 MiB. Prune at startup/rotation, not on a timer. | While disabled: no hooks, logging I/O or diagnostics timers. |

## Release envelope to agree before implementation

- **Hard correctness:** no lost/duplicated transcript content, no session/model mutation, no cross-branch runs or stale completions. A two-branch fixture with identical labels must not mix rows. On unsupported layout leave the native transcript untouched, not hidden under duplicate frames. Fallback is safe degradation, **not** a pass for target-version transcript replacement.
- **Semantic fixture:** F1/F2 in the activity spec yields `2 features · 6 steps · 3/6 done` even when scrolled. Completed reviewer requiring changes counts as done, not accepted. Missing evidence yields unknown fields/lower-bound counts (`+`), not invented totals. Test RPC absent, truncated and out-of-order results.
- **Interactive target:** propose Pi 1.8.0 fullscreen in Windows Terminal with a Nerd Font, at 80 and 120 columns, including resize, repeated prompts, multiline code, streaming, interruption and `/reload`. Include the operator's working non-maximized window as a regression case; record Pi mode separately from window dimensions and verify by pasting. Click copies only that frame's undecorated text; a confirmed local write may show ``; failure or unverifiable delivery must not. Offer keyboard copy/scroll in regular mode, and no claim of mouse support there. No visual contract for RPC, print or JSON.
- **Tolerable visual variation:** different wrapping, theme shades, modest animation jitter and shortening optional labels at narrow widths are fine. Broken code indentation, overwritten editor cells, stolen arrow keys, moving tree columns on each tick, misleading glyphs or missing source content are not. Use textual fallback when glyphs are unusable. No pixel-identical screenshots or frame-rate SLA.
- **Lifecycle/diagnostics:** exercise the [existing diagnostic release checks](architecture.md#required-pi-error-frame), including one saved error → one chronological card when the activity group is open, including offscreen, warning/write failure → none, no duplicates after reload, rotation and concurrent processes. After 10 scope switches, only the current subscriptions/requests and at most one animation timer remain; with an idle/hidden panel, observe zero periodic status reads and zero animation ticks over 5 s. These are proposed checks, not measured results.

## Evidence and next decision

Checked upstream `docs/extensions.md`, `docs/tui.md`, `docs/message-types.md`, `dist/core/extensions/types.d.ts`, `dist/core/footer-data-provider.d.ts`, `dist/utils/clipboard.js`; pi-subagents `docs/extension-api.md`, `docs/configuration.md`, `src/extension/rpc.js`, `src/runs/shared/async-status-projection.{js,d.ts}`, `src/shared/types.d.ts`. The referenced clear-pi README documents a guarded private transcript adapter on this Pi version, fullscreen-only clicks and replay ambiguities; this is precedent, not a test of this extension.

A local, in-memory check of the installed upstream projector with 21 synthetic active single runs returned 20 roots and `omitted.runs = 1`. A stage had `step:0` and `model`/`thinking` from launch input without an own-reply record; the root had no branch ID. No agents, terminals or user artifacts were used for this check.

**First prototype gate:** in the target TUI, render one prompt → tool → streamed answer exactly once, preserve a native notice and editor focus, copy the right source after resize/scroll, and restore the original transcript on teardown. Separately prove two sibling branches cannot see each other's runs. If either fails, narrow the stated support or change the integration before polishing the UI.
