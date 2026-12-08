# Visual clarity: requirements and architecture

Status: discussion draft. Requirements below come from the user; module names and boundaries are proposals, not implemented interfaces. See the [version-checked architecture review](architecture-review.md) for the data-flow diagram, local storage model, integration limits and proposed acceptance envelope.

## Requirements

- Replace the entire Pi footer. Give footer construction its own component/module.
- Present the conversation in three main framed sections:
  - **User prompt**: the user's prompt.
  - **Agent activity**: contiguous visible work grouped as in clear-pi (progress headings, expandable native tools and inset subagent exchanges), plus the local Pi error card. See the [activity mapping and examples](activity-and-editor.md#agent-activity-what-replaces-what).
  - **Agent answer**: the agent's answer.
- Remove empty separator lines between messages inside the activity frame; do not indiscriminately strip meaningful whitespace within content.
- Provide a clickable Nerd Font copy icon (`󰆏`) in the prompt and answer frame headers.
- Copy the section's full source text (including Markdown and indentation), without viewport wrapping, frame borders, titles or UI decoration. Click-to-copy must still work in the operator's non-maximized terminal window; window size does not establish Pi's input mode. Acceptance: resize, click each header and compare the pasted contents with its source.
- After a successful copy, replace the copy icon with ``. Failure must not appear as success.
- Keep external contracts separate from local structured data and internal logic.
- Isolate Pi and pi-subagents integration from each other.
- Add [long-prompt navigation](activity-and-editor.md#prompt-editor-navigation-without-editing-the-draft) to the live input editor; it is not the historical User prompt frame. Preserve native editing and other editors.
- Make footer, editor navigation and conversation presentation independently changeable.
- Keep presentation changes separate from changes to session history and model input.
- Show observed subagent work in one scrollable **Async activity** frame, distinct from the conversation's **Agent activity** frame. See [Subagent activity frame](subagent-activity.md) for the required rows, symbols, counters, data sources and native-panel settings.

- Provide [opt-in local diagnostics](#opt-in-local-diagnostics) for warnings and errors printed by extensions in the Pi process.

## Footer layout

Line 1 shows the current directory and Git branch when available, e.g. ` E:\Repositories\pi-visual-clarity ( master)`. Outside a Git branch omit the parenthesis. Line 2 contains optional facts only; omit unknown values and their separators. Do not fetch account data just to fill the footer.

For the same complete set of facts, choose the first layout in this table whose **two lines** fit the available terminal cells. A short width alone must not cause wrapping or loss of the branch while a compact variant fits.

| Variant | Directory | Example second line |
| --- | --- | --- |
| Full | Full path | ` gpt-6.1-terra •  medium • 󰕒 30.8k • 󰇚 1.3k • 󰈸 3.8% • Codex 7d0h [▰▰▰▱▱▱▱▱] 35% • 󰑐 2d11h` |
| a | Full path | ` gpt-6.1-terra •  medium • 󰕒 30.8k • 󰇚 1.3k • 󰈸 3.8% • 35% • 󰑐 2d11h` |
| b | Full path | ` gpt-6.1-terra •  medium • 󰕒 30.8k • 󰇚 1.3k • 󰈸 3.8% • 35%` |
| c | Full path | ` gpt-6.1-terra •  medium • 󰈸 3.8% • 35%` |
| d | Basename | `gpt-6.1-terra • medium • 󰈸3.8% • 35%` |
| e | Basename | ` gpt-6.1-terra •  medium • 󰈸 3.8%` |
| f | Basename | ` gpt-6.1-terra •  medium` |

Acceptance: vary width in both directions with these facts, then repeat without a branch and without optional metrics. Test width boundaries as well as a directory or branch longer than a line. Below variant f, the exact clipping policy remains open.

## Configuration

Use `config.json` in the extension directory as the base, and optional `<project>/.pi/pi-visual-clarity/config.json` for project overrides. Apply built-in defaults, then the base file, then only the explicitly supplied project keys (including nested keys); a missing file contributes no overrides. Never rewrite either file or pi-subagents settings as a side effect. Acceptance: with `diagnostics.enabled: false` in the base and only `promptNavigation: false` in the project, navigation is off and diagnostics stay off. Project configuration must not enable private logging without a trusted project or operator authorization.

## Opt-in local diagnostics

The goal is to preserve evidence such as `EPERM` when pi-subagents reads its results index. Capture what was printed; do not retry the read, change permissions, or claim to have caught an exception.

- **Switch:** `diagnostics.enabled` is a boolean, default `false`. Use the extension's normal configuration loader and validation rules; do not introduce a separate config file or coerce `"false"` to true. While off, install no console hooks, create no files or directories, and start no timers.
- **Capture:** While on, mirror only `console.error` and `console.warn`. Forward each call exactly once to the method it replaced, with the original receiver and arguments, regardless of logging success. Record an ISO 8601 UTC timestamp, PID, level and the formatted text of **all** arguments. Preserve formatting placeholders and, for each `Error` argument, its message, stack and available `code`, `errno`, `syscall` and `path`, even if formatting the message alone would omit them. Strip terminal control sequences (including colors and hyperlink escapes) from the diagnostic copy, not the original console output.
- **Location:** Write only to `<active Pi agent directory>/diagnostics/pi-visual-clarity/pi-<pid>-<process-start>.log`. Resolve the directory through Pi at runtime, respecting `--agent-dir` and `PI_CODING_AGENT_DIR`; do not derive it from the checkout or assume `~/.pi/agent`. If the resolved destination is inside the project, report diagnostics unavailable rather than writing there. Files are local and may contain private paths or message contents; do not add them to session history or model input.
- **Rotation:** Cap each file at **1 MiB** of UTF-8 data. Rotate before an entry would cross the limit; truncate a single oversized entry with an explicit marker so it still fits. Keep the current file plus **two backups** (`.log.1`, `.log.2`) per process. To avoid unbounded growth across restarts, prune the oldest logs of exited processes on enabled startup and rotation, retaining at most **12 exited-process files** after cleanup. Never rotate another live process's logs or delete unrelated files. Use fixed limits, no polling, new dependencies or tuning options.
- **Lifecycle:** Enabling twice must not stack wrappers. On disable, `/reload` or shutdown, deactivate the old capture and release its resources. Restore each previous method only if the installed wrapper is still current. If a later extension wrapped it, leave that extension's method intact and make the old wrapper forward only. Re-enabling or reloading must still produce just one record per call.
- **Failure:** A formatting, directory, write or rotation failure must not interrupt Pi or feed back through the intercepted console. Report the failure once per activation through a non-intercepted channel; never emit a warning for every subsequent message or claim an unwritten entry was saved.

### Required Pi error frame

With diagnostics enabled, `ActivityFrame` must show a compact red ` Pi error` frame inside **Agent activity** for each successfully logged `console.error` call. The diagnostics module owns file writes and supplies the saved record to the view. Show a short, control-sequence-free message and the actual log location, e.g. `EPERM: operation not permitted · Logged to <file>`. Warnings remain file-only. This is process output, not proof the current tool or agent caused the error. Insert the card at the error's chronological position in the open activity group, even when it is offscreen. Scrolling to a historical frame never makes it the destination. With no open activity group, capture to file only.

Start collapsed. If a stack is available and the activity view supports disclosure, `▸` expands it inline and `▾` collapses it; otherwise omit the control. Use the same captured record, not another console hook or a log-file reader. The text label must convey the error without relying on color.

**Acceptance checks before release:** Exercise the disabled default, a multi-argument `EPERM` with stack and system fields, an overridden agent directory, oversized records and concurrent processes. In Agent activity, verify that a saved error shows one red frame with its message and log path, and a saved warning shows none. Toggle and `/reload` with another console wrapper installed, then shut down; verify original console delivery, no duplicate records and no active capture left behind. Force a write failure and check that Pi continues, only one diagnostic warning appears and the UI does not report a saved file.

## Architectural goals

- Keep upstream API compatibility work separate from visual design changes.
- Keep Pi data acquisition separate from Pi UI installation: they have different reasons to change.
- Use local structured data as the boundary between external contracts and internal grouping logic.
- Maintain footer construction independently of conversation rendering.
- Start with one extension and small modules; no separate server, database, or generic adapter framework is proposed.

## Proposed boundaries

```text
Pi API / session events ── PiAdapter ────────────┐
pi-subagents RPC/events ── SubagentsAdapter ─────┤
                                               v
                                      Local structured data
                                               |
                                      PresentationState
                                               |
                               ┌───────────────┴───────────────┐
                               v                               v
                         FooterView                    ConversationView
                                                       ├─ UserPromptFrame
                                                       ├─ ActivityFrame
                                                       └─ AgentAnswerFrame
                               |                               |
                               └───────────────┬───────────────┘
                                               v
                                          PiUiBridge
                                               |
                                          Pi terminal
```

Alongside the conversation and footer paths, `PresentationState → AsyncActivityView → PiUiBridge` presents the current branch's subagent tree. The view renders local rows, handles scrolling and owns one shared animation timer for visible `running` rows. Each tick repaints the status symbol from prepared rows; it does not refresh adapters or rebuild `PresentationState`. See [Running indicator](subagent-activity.md#running-indicator) for timing, reduced motion and timer cleanup.

These are responsibilities, not a requirement for classes, inheritance, or one file per box. A small composition entry point connects subscriptions, state updates, rendering, and cleanup.

### External integration

- **PiAdapter** reads Pi context, lifecycle events, and session history, then emits locally defined data. It owns reconstruction after session/branch changes.
- **SubagentsAdapter** discovers supported capabilities, requests status, and receives change signals. It maps supported responses into local activity records. File recovery, if needed, belongs here rather than in views.
- **PiUiBridge** installs the footer, conversation presentation and optional editor navigation into Pi and connects input, redraw, and clipboard operations. The editor uses only native viewport/cursor state and local hit targets; do not mirror the unsent draft into `PresentationState`. If private TUI access is necessary, isolate it here rather than throughout the views.

Pi types, raw RPC objects, filesystem artifact formats, and private component fields must not become the data contract consumed by internal grouping logic. Native TUI types can remain in the presentation/integration boundary; a generic terminal framework is not proposed.

### Internal data and logic

- **Local structured data** describes prompts, activity items, answers, and footer facts using only fields needed by this extension. Preserve source identifiers needed for correlation, and represent unavailable information explicitly.
- **PresentationState** assembles related records into conversation groups, merges live updates without duplication, and exposes footer data. It does not traverse TUI components or call external APIs.
- **FooterView** constructs the complete footer from local data.
- **ConversationView** composes the three frames from a conversation group. The activity frame controls inter-message spacing without modifying stored source content.
- Prompt and answer frames can share a small frame/copy-control implementation. Copy feedback is transient UI state, not session data.

## Expected change isolation

| Change | Primary affected boundary |
| --- | --- |
| Pi data API or events | PiAdapter |
| Pi UI hooks or private component layout | PiUiBridge |
| pi-subagents protocol or artifact shape | SubagentsAdapter |
| Footer contents or layout | FooterView |
| Frame layout or copy feedback | ConversationView and frame components |
| Activity grouping rules | PresentationState |

A semantic upstream change can still require changes to the local model; these boundaries reduce coupling, not eliminate maintenance.

## Open questions and verification gates

- Group a user request with its subsequent work across tool/model turns and its final answer; native notices may divide activity into contiguous frames.
- Verify the specified [activity and editor acceptance examples](activity-and-editor.md#acceptance-examples-for-the-new-implementation) against the new implementation. The Async activity dashboard does not replace historical tool results.
- The visual contract settles ordinary intermediate answers and resumed tool headings. Still specify where partial answer text goes after interruption without a final answer.
- Verify how the installed Pi version can replace the native conversation display without duplicate rows. Public tool/custom-message renderers alone do not establish that the whole transcript can be replaced.
- Verify terminal mouse hit testing and clipboard support, including remote terminals. A Nerd Font glyph alone is not a clickable control.
- Decide copy-icon reset timing later. Before implementing optional footer metrics, identify their sources and units (including the Codex percentage and trailing duration). Confirm below-f clipping, reduced-motion source, invalid-config handling, project trust and when changed settings take effect.
- Reasoning can only be displayed when provided by the model/Pi; unavailable reasoning must not be reconstructed or invented.

No implementation or runtime validation has been performed for this proposal.
