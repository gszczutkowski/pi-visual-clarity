# Acceptance and staged evidence

Target: installed Pi **1.8.0**, optional pi-subagents **0.90.0**. Initial tree: unborn `master`, only `?? docs/` (four operator specifications); do not overwrite these inputs. Scope: one read-only extension, no history/model edits, external service, agent launches or settings writes.

| Stage / criterion | Automated evidence | Target terminal gate |
| --- | --- | --- |
| 1. Contracts and host APIs | Read all four specifications, installed extensions/TUI/message docs and native implementations | N/A |
| 2. Exactly one prompt/tool/streamed answer; notices untouched; teardown restores native transcript | Native-component integration fixture, source-copy after reflow; ownership/shape guards | Fullscreen and regular, focus, scroll/resize, disable; **requires separate permission to load local source** |
| 2. Sibling branches with identical labels never share runs | Native IDs anchored on separate sibling paths, late-response generation fixture | Tree navigation with already-evidenced runs; no agents launched for observation |
| 3. Transcript chronology, headings/replay, native tools and exchanges; truthful full-source copy | Paired live/replay fixture, whitespace, disclosure, copy failures/unconfirmed transport | Mouse hit regions and system clipboard must be checked physically |
| 4. Explicit nested config/false; project logging trust; both footer lines fit first matching variant | Merge, validation, trust, width boundaries, wide text, long path/branch, no Git/metrics | Resize both ways at 80/120 columns |
| 5. Native editor navigation only | 80×20/30-line fixture, soft wraps, resize, status collision, undo/content/foreign ownership | Paste, autocomplete, focus and mouse in both Pi modes |
| 6. Branch-local Async activity | 2 features / 6 steps / 3 done, incomplete/no RPC, stale reply, event coalescing, cleanup | Font glyph widths, local scroll without editor interception |
| 7. Diagnostics opt-in | Disabled side effects, all Error fields, rotation/retention/live PID, foreign wrapper, write failure, A/error/B offscreen | Reload with another console wrapper; actual overridden agent directory |
| 8. Final-state verification and disposal | Entire suite, repeated mounts/scope switches, no idle polling/animation | Multiple `/reload`, disable/re-enable, OS clipboard paste comparison |

## Decisions and release limitations

- Interrupted answer without a final answer: **operator decision pending**. Recommendation: retain partial text in an explicitly interrupted answer; implementation must preserve native interruption content rather than silently reclassify it.
- Below footer variant f: proposed safe clipping with ellipsis, retaining branch first where possible; documented implementation policy, not a new inferred requirement.
- Copy feedback: retain success until next copy/content change/unmount; OSC 52 delivery alone is unconfirmed.
- Reduced motion: explicit `asyncActivity.reducedMotion` boolean (default false); no undocumented OS/account probes.
- Invalid config: reject invalid known values with one UI warning, keep defaults/previous valid layer; apply file changes at reload.
- Physical gates cannot be replaced by component tests or native fallback. No local extension is installed or loaded by the test suite.

## Executed final-code evidence

- `npm test`: **44/44 passed** on Node 24.21.0, installed Pi 1.8.0 components/Jiti. Includes a real in-memory SessionManager tree with two sibling launch paths and identical labels, JSON-restored native transcript components, sparse/absent/stale observer replies, foreground nested history and native-ID reconciliation.
- `npm run check`: **12 implementation files** passed syntax checking (not TypeScript typechecking).
- Lifecycle fixtures: **10 sibling switches + 10 fresh simulated runtime replacements**; only current observer subscriptions/footer subscription survive; teardown restores the native transcript. An idle/hidden observation over **5 seconds** made no additional status requests. Animation timer start/stop and unchanged prepared row identity are separately instrumented.
- Editor inspection found that public `setEditorComponent()` loses undo/history. Production now decorates the existing version/shape-guarded native editor in place; ten mount/dispose cycles preserve object identities for draft state, undo, history, paste map and autocomplete provider. Native 80×20, soft-wrap, status-collision and per-input-mode tests pass.
- Diagnostics: disabled-default side-effect guards, multi-argument EPERM, UTC/PID/level, terminal escape removal, warning-only behavior, write failure, overridden agent directory, oversized UTF-8/three-file rotation, exited-PID retention and **two real concurrent Node writers** passed. Foreign console wrapping/re-enable/disable and A → saved error → B (including same streamed native row) passed.
- The original four operator specification files retain their original sizes (9,883 / 14,242 / 15,647 / 12,399 bytes); no specification edits, commits, resets or global operator configuration changes were made.

## Acceptance still open

- **Not verified in target TUI:** physical mouse, editor focus, OS clipboard/pasted equality, actual font/image/link placement, real `/reload` and layout behavior under the operator's non-maximized Windows Terminal.
- **Authorization blocker:** separate approval to load `E:/Repositories/pi-visual-clarity/index.ts` from this exact checkout is still required. [Numbered physical procedure and redacted report template](terminal-acceptance.md).
- **Decision:** interrupted partial answers keep native content/error rendering pending the operator's decision about an explicitly labeled green frame. This is not a silently adopted final-answer policy.
- **Coverage limit:** async observations are conservative, not an archive; orphan notifications and file-only evidence unavailable via supported public projections are omitted/unknown with lower-bound counters. No filesystem artifact scanner was added.
- **No release claim:** automated evidence does not close either physical prototype gate; unsupported-layout fallback is not acceptance.
