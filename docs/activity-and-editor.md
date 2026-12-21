# Agent activity and prompt editor: visual contract

**Agent activity** is part of the conversation transcript, not the [**Async activity** dashboard](subagent-activity.md). The **prompt editor** is the live, unsent draft, not the **User prompt** frame in history.

## Agent activity: what replaces what

| Pi input / situation | Required presentation |
| --- | --- |
| User message → intermediate assistant text, visible thinking and tools → final assistant text | The prompt and answer stay outside **Agent activity**. Place the intervening work in transcript order in one rounded `Agent activity` frame per contiguous stretch. If the final assistant message contains thinking and answer text, put only its visible thinking in activity and its text in the answer. Do not invent hidden reasoning, a heading from invisible text, or an empty frame. |
| Visible progress update, no associated tool yet | A plain activity row with the Nerd Font marker `` (U+F449). On wrap, align continuation lines with the text, not the marker. When tools attach during streaming, change the marker on the **first** line to `▸`; do not duplicate the update. |
| Progress update followed by one or more Pi tool cards | Use the visible update itself as the disclosure heading. Consecutive tool calls, including tool-only model rounds without a new visible update, share that heading. Collapsed: heading only. Expanded (`▾`): original Pi cards with arguments, live output and tool failures. A new visible update starts a new group. No separate cards for shell subprocesses or another agent's private work. |
| Tools without a usable text heading | First untitled group **in each activity frame**: `▸ Agent research`; subsequent untitled groups: `▸ AI tools`. On resume use the saved visible heading if available; otherwise keep the tool group and apply the same per-frame fallback. Never synthesize `Thinking...` or reconstruct the missing thought. Do not decorate an image transport line to make a heading. |
| Recognized subagent exchange | Keep a distinct inset, amber-bordered sender/role card in activity, not an ordinary tool heading or a dashboard row. Outgoing assignment/follow-up → `I have sent the message to …`; incoming result/ping → `I have received message from …`. Recognized requests, control notices, journaled replies and single-run completions use their specific short headlines. Keep pending/failed sends visible. Expand each card independently in one click for full multiline text/details as plain text, without a nested `[subagent]` title or second disclosure. Outgoing text exchanges include the sent text and any text result; non-text tool results keep their native renderer. Journaled replies show request/run IDs and available child routing details. Copy includes just the original message when available, not result text or supervisor routing instructions, and shows success only on confirmed copy. A journaled reply is not a second copy of the tool exchange. |
| Other native notice, new prompt, or late completion | Keep transcript order. Unrecognized payloads keep their native renderer; explicit native `Error:`/`Warning:` text notices receive red `Error`/dark-yellow `Warning` frames, without repeating the prefix. Provider failures receive an `Error` frame after any native partial response, even if Pi puts the diagnostic in a separate tool result that is collapsed. A notice can split activity without turning earlier commentary into an answer. A completion **observed** waking an idle agent after an answer goes below that answer, outside activity. Replay alone cannot prove a wake. Interrupted, failed or truncated partial answers keep native rendering. |
| Successfully logged process `console.error` while an activity group is open | Insert one compact **red** ` Pi error` card at the capture position in the open activity, even when offscreen or tools are collapsed. Show the short message and actual saved path; the card starts collapsed and can reveal the stack if available. Warnings and errors with no open activity are file-only; a failed write creates no card. See [diagnostics](../README.md#private-diagnostics-off-by-default). |

Progress headings use one space after the marker (`│ ▸ Text`); their wrapped lines, later paragraphs and visible thinking start in the same text column (`│   Text`). Replace Pi's outer text padding only; preserve Markdown's own indentation and keep native tool cards unchanged.

The frame uses a rounded purple border (`#A78BCA`), neutral progress text (`#595959` on light, `#B0B0B0` on dark) and reserves the two rightmost terminal columns. Blank **separators** are removed, not meaningful whitespace in code, output or stacks. In fullscreen a left click toggles one group; Pi's `app.tools.expand` (default Ctrl+O) applies to all tool/message groups in both modes and resets individual overrides. Expansion never runs a tool, sends a reply or changes history.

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
- Pi keeps its keyboard bindings, history, undo, paste handling and autocomplete. Navigation is on by default and can be disabled independently (`promptNavigation: false`). During `/reload`, mounting waits for the temporary reload container to be replaced, then checks the restored editor on its next render; no timer or draft replacement is used. Disable/shutdown cancels a pending mount. The extension leaves foreign editors untouched and retains native editing when compatible navigation hooks are unavailable or its decoration fails.

See [terminal acceptance](terminal-acceptance.md) for mouse, focus, clipboard, resize and reload checks.
