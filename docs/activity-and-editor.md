# Agent activity and prompt editor: visual contract

The current working tree of `../clear-pi` is the reference for **what the operator sees**, not for code, classes, configuration files or private Pi fields. Reimplement these two surfaces independently. **Agent activity** is the conversation transcript, not the **Async activity** dashboard. The **prompt editor** is the live, unsent draft, not the **User prompt** frame in history.

## Agent activity: what replaces what

| Pi input / situation | Required presentation |
| --- | --- |
| User message → intermediate assistant text, visible thinking and tools → final assistant text | The prompt and answer stay outside **Agent activity**. Place the intervening work in transcript order in one rounded `Agent activity` frame per contiguous stretch. If the final assistant message contains thinking and answer text, put only its visible thinking in activity and its text in the answer. Do not invent hidden reasoning, a heading from invisible text, or an empty frame. |
| Visible progress update, no associated tool yet | A plain activity row with the Nerd Font marker `` (U+F449). On wrap, align continuation lines with the text, not the marker. When tools attach during streaming, change the marker on the **first** line to `▸`; do not duplicate the update. |
| Progress update followed by one or more Pi tool cards | Use the visible update itself as the disclosure heading. Consecutive tool calls, including tool-only model rounds without a new visible update, share that heading. Collapsed: heading only. Expanded (`▾`): original Pi cards with arguments, live output and tool failures. A new visible update starts a new group. No separate cards for shell subprocesses or another agent's private work. |
| Tools without a usable text heading | First untitled group **in each activity frame**: `▸ Agent research`; subsequent untitled groups: `▸ AI tools`. On resume use the saved visible heading if available; otherwise keep the tool group and apply the same per-frame fallback. Never synthesize `Thinking...` or reconstruct the missing thought. Do not decorate an image transport line to make a heading. |
| Recognized subagent exchange | Keep a distinct inset, amber-bordered sender/role card in activity, not an ordinary tool heading or a dashboard row. Outgoing assignment/follow-up → `I have sent the message to …`; incoming result/ping → `I have received message from …`. Recognized requests, control notices, journaled replies and single-run completions use their specific short headlines. Keep pending/failed sends visible. Expand each card independently for full multiline text/details; its copy icon copies the full message without expanding and shows success only on successful copy. A journaled reply is not a second copy of the tool exchange. |
| Other native notice, new prompt, or late completion | Never reorder or swallow it to maintain a single border. Unrecognized payloads keep their native renderer; a notice can split activity without turning earlier commentary into an answer. A completion **observed** waking an idle agent after an answer goes below that answer, outside activity. Replay alone cannot prove a wake. |
| Successfully logged process `console.error` while an activity group is open | Insert one compact **red** ` Pi error` card inside the current activity frame, visible even with tool groups collapsed. Show the short message and actual log path; start collapsed and allow inline stack disclosure when available. It is not a tool failure, an async job or a subagent message. Warnings are file-only; a failed write produces no “Logged to” card. Insert at capture position, even offscreen; no open activity → file only. The [diagnostics contract](architecture.md#required-pi-error-frame) governs capture and lifecycle. |

Default look: rounded purple border (`#A78BCA`), one neutral gray for ordinary activity text (`#595959` on light, `#B0B0B0` on dark), terminal background; preserve inset border colors and reserve the two rightmost terminal columns as in the reference. Remove blank **separators**, not meaningful whitespace in code, output or stacks. The reference filters blank rendered activity rows; this project's existing whitespace rule takes precedence. Keep native links, images and click targets aligned after wrapping, compaction and resize. In fullscreen a left click toggles just that group; Pi's `app.tools.expand` (default Ctrl+O) applies to all tool/message groups in both modes and resets individual overrides. Expansion never runs a tool, sends a reply or changes history.

Illustrative compact transcript (not a screenshot; inner colors and exact widths omitted):

```text
╭─ Agent activity ────────────────────────────────────╮
│ ▸ Checking loader return types                      │
│ ╭─ Worker ────────────────────────────────────────╮ │
│ │ ▸ I have received message from Worker: Ready 󰆏  │ │
│ ╰─────────────────────────────────────────────────╯ │
│ ╭─  Pi error ────────────────────────────────────╮ │
│ │ ▸ EPERM: operation not permitted                │ │
│ │   Logged to <actual log path>                   │ │
│ ╰─────────────────────────────────────────────────╯ │
╰─────────────────────────────────────────────────────╯
```

## Prompt editor: navigation without editing the draft

- On each border with hidden **visual lines** (including soft wraps), center `󰞕  󰁝 N more` at the top or `󰞒  󰁅 N more` at the bottom. `N` is the hidden count **on that side**. No hidden lines on a side → its normal Pi border.
- Fullscreen left click: the first icon jumps to the first/last visual line; the second moves one editor page up/down. Move the cursor with the viewport, retain editor focus and redraw. Do not select, submit, rewrite or persist the draft. Right clicks and input outside visible icons retain native behavior; no mouse interception in regular mode.
- Keep Pi's styled working status in the top border. When both fit, show status and navigation together. If controls cannot fit at terminal cell width or would overlap the status, show the native border/indicator, without invisible click targets. Recompute positions after resize; the autocomplete list is not part of the border.
- Preserve Pi keyboard bindings, history, undo, paste handling and autocomplete. Navigation is on by default and can be disabled independently (`promptNavigation: false`). If another editor is already installed, leave it untouched and warn once per mounting attempt; never reclaim the slot from a later editor. If compatible navigation hooks are unavailable, retain native editing. No questionnaire or new input tool is implied.

## Acceptance examples for the new implementation

1. Stream a wrapped update, attach two tools without new visible text, then expand it. There is one first-line arrow and two native cards in order. A click affects only that group; Ctrl+O still works after resize. A following answer appears once outside the frame.
2. Interleave a known subagent message, an ordinary tool failure and a saved `EPERM`. Expect one amber exchange, the failure in the native tool card and one separate red `Pi error` with the saved path. A warning or unsaved error adds no red card. A foreign notice remains in order. Preserve a blank line *inside* a multiline example.
3. With the reference fixture (80 columns, 20 terminal rows, 30 single-line draft lines), top shows `24 more` when at the end. Jump to the first line: bottom now shows `24 more`. Jump back or move one page; only position and counts change. Repeat with a soft-wrapped line, paste, undo and autocomplete; draft contents and native editing still work.
4. Short draft: native borders. Narrow editor with a working indicator: native indicator wins. After resize, clicking a former icon position must not navigate. With another editor already installed, with navigation off, or in regular terminal mode, normal typing must work without the extension taking over mouse input.

5. Stream an intermediate update in the green answer frame, then continue working. Move the update into activity at its original position, without a duplicate. At completion only the final response remains in `Agent answer`. Resume the same branch: same prompt, activity order and final answer; `Resumed session` stays a separate native notice. Exercise saved and missing headings: preserve a saved `Checking formatter output`; with no usable heading, expect `Agent research` for the first untitled tool group in that frame and `AI tools` for each later one, not `Thinking...`.
6. Scroll to older messages while the open activity receives update A, a successfully logged error and update B. Returning to that activity shows A → error → B, not an error attached to the older message. Without an open activity, the same call is file-only.

Reference evidence: `../clear-pi/tool-groups.ts` (grouping, exchanges and wake boundaries), `frames.ts` and `config.json` (geometry and shipped colors/icons), `prompt-navigation.ts` (editor behavior), and `tests/{tool-groups,prompt-navigation}.test.ts`. The two reference suites passed **36/36** against Pi 1.8.0. They exercise reference components, not this new implementation, the added error frame, or a physical terminal.
