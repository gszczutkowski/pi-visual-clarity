# Physical terminal acceptance

**Status: full physical acceptance remains pending; minimum supported host is stable Pi 1.8.0.** Record the exact Pi version for each run. These checks require the target terminal. Automated mouse events, mocked clipboard transports, in-memory branches and simulated reloads do **not** replace them. See [automated verification](../README.md#verification) for the checks that do not require a Pi session.

## Targeted Pi 1.11.0 check

The operator confirmed the three transcript frames (including Agent activity), mouse expansion of the tool group, and restoration after `/reload` without compatibility warnings. This used an explicitly approved local checkout, a fresh synthetic session and Pi 1.11.0 in a separate fullscreen console, with other extensions disabled and no model requests or actual tool execution. Terminal output also contained all three frames without compatibility warnings. This is a targeted replay/reload check, not completion of the full acceptance procedure below: clipboard delivery, live streaming, all editor checks, regular-mode physical behavior and the optional subagent panel remain unverified.

## Authorization prerequisite

Before any launch, obtain a separate affirmative approval for the local non-npm extension **`E:/Repositories/pi-visual-clarity/index.ts`**, source checkout **`E:/Repositories/pi-visual-clarity`**. It executes code with the current user's permissions and can access private process data. Approval to implement it is not approval to load it.

## First gate: transcript and copy (run before further visual acceptance)

1. In a separate Windows Terminal tab, after the above approval, run `cd E:/Repositories/pi-visual-clarity`. Expected: the disposable test conversation uses this checkout, not a private production task.
2. In that tab, run `pi --tui-mode fullscreen -e E:/Repositories/pi-visual-clarity/index.ts`. Expected: stable Pi >=1.8.0, native editor focus and the clarity footer; no unsupported-layout/foreign-owner warning. The explicit CLI flag does not change global settings.
3. Leave the terminal **non-maximized**, approximately 80 columns wide. Expected: this is still Pi fullscreen input mode; OS window maximization is not Pi's mode.
4. Submit a harmless request asking for a visible progress comment, one native tool (e.g. `bash` with `pwd`), and a multi-paragraph final answer containing a Markdown code block with an internal blank line. Expected: one prompt, one tool, one final answer; an intermediate answer relocates once when work continues.
5. Click the prompt's `󰆏` header control. Expected: editor focus is retained; only a confirmed clipboard/read-back changes it to ``; unconfirmed/failure does not.
6. Paste into an independent plain-text editor. Expected: complete original prompt, including Markdown and indentation, without borders/title/soft wrapping. Do not send pasted private text back to the model.
7. Scroll to older transcript content. Expected: ordinary scroll and native selection remain usable.
8. Resize the same window to approximately 120 columns, then narrow it again. Expected: complete content exactly once, native links/images/click targets aligned; neither footer line wraps while a fitting variant exists.
9. Click the answer's copy control after scrolling/resizing. Expected: the clipboard contains the corresponding answer's full source, not a screen slice.
10. Paste the answer into the independent plain-text editor. Expected: it matches the full answer source, including Markdown indentation and internal blank lines.
11. Press Ctrl+O (or the operator's `app.tools.expand` binding). Expected: every tool/message group follows native global expansion, resetting local overrides; an individual fullscreen click toggles just its own group.
12. Run `/clarity off`. Expected: original native transcript/footer restored without duplicated rows, editor focus and draft retained.
13. Run `/clarity on`. Expected: one set of frames/controls, no duplicate capture or animation.
14. Run `/reload` ten times, waiting for each to finish. Expected: native reload/resume notices remain separate; prompt navigation returns when the native editor reappears, without a hooks-unavailable warning; no disappearing text, duplicate frames, editor-state loss or increasing background activity.
15. Quit normally with `/quit`. Expected: terminal input is restored and Pi exits without an orphan timer.

A fallback/unsupported-layout warning, wrong copy or lost content **fails this gate**. Do not label it passed because native rendering still works.

## Inner answer-fragment copy (physical acceptance pending)

1. In the approved fullscreen test session, display an answer with a language-tagged code block inside a numbered list, a long single-line command, multiline code with a blank line/tab, and a blockquote. Expected: separate inner code/quote frames, without requiring new model instructions or additional model requests.
2. Click each inner copy icon after narrowing the terminal. Expected: independent copy controls; the pasted command remains one logical line and multiline code retains its real line breaks, blank lines and tabs, without fences or borders.
3. Click the outer `Agent answer` icon. Expected: the whole original answer, including its Markdown, still copies.
4. In regular mode run `/clarity copy block 1`, then `/clarity copy block 2`. Expected: the first and second code/quote fragments of the latest answer, in document order; terminal mouse selection remains native.

## Independent editor and regular-mode checks

1. Start the same approved extension with `pi --tui-mode fullscreen -e E:/Repositories/pi-visual-clarity/index.ts` in an 80×20-cell terminal. Expected: navigation mounted only on Pi's native editor, never another extension's editor.
2. Paste a draft of 30 short lines without submitting. Expected: at the end, top shows `24 more` (six visible visual lines).
3. Click the top jump icon. Expected: first visual line/cursor visible, bottom shows `24 more`, text unchanged.
4. Click the bottom page icon. Expected: one editor page down, same text and focus; no selection/submission/history change.
5. Undo the original edit/paste using native keys. Expected: undo still works; navigation has not added content snapshots or emptied history.
6. Paste a long soft-wrapped line. Expected: hidden counts use visual, not logical lines.
7. Open native autocomplete. Expected: suggestions, keyboard handling and completion remain native.
8. Resize narrowly while Pi's working indicator is visible. Expected: native status wins any collision; old invisible icon positions do not navigate.
9. Quit normally. Expected: no global setting was changed.
10. Start with `pi --tui-mode regular -e E:/Repositories/pi-visual-clarity/index.ts`. Expected: regular terminal selection/scrollback owns the mouse, regardless of window size.
11. Use `/clarity copy prompt` and `/clarity copy answer` for keyboard-accessible copy. Expected: source fidelity and truthful feedback as above, without a claim of regular-mode mouse support.

## Existing branch activity / diagnostics

1. In an already approved test session with **previously evidenced** subagent work, navigate between two sibling branches. Expected: only native IDs launched on the current path (and confirmed descendants); identical labels are not a match. Do not launch agents just to populate the panel; mark unavailable evidence as `not_verified`.
2. Scroll the Async panel locally. Expected: totals unchanged; offscreen/paused/queued stages still counted; a coordinator's own execution is not a second row. Unknown work after completion reads `wynik niedostępny`; neither work success nor acceptance follows from `done`. Compare narrow and wide layouts: single-line feedback yields to available metrics without displacing tree symbols. After reload, check for lower bounds if the observer no longer has the branch's jobs.
3. Hide it with `/clarity activity hide`. Expected: no visible-running animation; observer remains event-driven, not a periodic status request. Static reduced motion uses no animation timer.
4. Check the four running glyphs during genuine ongoing work. Expected: legible equal-width cells with no shifting role icon/tree columns.
5. If diagnostics are desired, explicitly set `diagnostics.enabled: true` in the approved base config, then reload. Expected: private local capture only under Pi's resolved agent directory; do not enable it for sensitive work unintentionally.
6. If a **previously trusted, process-local** test hook or genuine extension error is available, emit a multi-argument EPERM between visible comments A and B while scrolled to older messages. Expected: A → one red collapsed `Pi error` with the actual saved path → B in the current activity, never the older viewed frame. A shell subprocess's stderr is NOT a valid console-capture test. Without such a trusted hook/event, record this physical check as `not_verified`; do not install another local probe without its own source approval.
7. Emit a warning through that same trusted process-local seam. Expected: log only, no red card.
8. Disable with `/clarity off`. Expected: capture inactive; a later foreign console wrapper is not removed; no additional diagnostic writes. No permission/ACL manipulation is needed for acceptance; write-failure/rotation/concurrent-process cases are already automated in owned fixtures.

## Copy-ready report (redact private content)

```text
Project: E:/Repositories/pi-visual-clarity
Task: physical acceptance of pi-visual-clarity (supports stable Pi >=1.8.0, optional pi-subagents 0.91.0; older session replay supported)
Pi version tested: [exact version]
Exact local source approval: [approved/not approved]
Terminal/font: [name/version + font]
Pi input mode (CLI flag): [fullscreen/regular]
OS window state and cell sizes: [non-maximized/maximized; widths × rows]
First failing section/step (or all passed): [result]
Observed vs expected: [short result]
Prompt/answer pasted source equality: [equal/difference/unverified; no private text]
Inner code/quote copy, wrapped command and real multiline/tab fidelity: [result/not_verified]
Copy feedback: [confirmed check/unconfirmed/failure]
Native focus + disable + reload: [result]
Editor draft/undo/autocomplete: [result]
Existing sibling-branch activity: [result/not_verified]
Process-local diagnostics card/log chronology: [result/not_verified]
Redacted exact warning/error, if any: [output]
```
