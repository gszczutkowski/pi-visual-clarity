# Architecture

This extension changes presentation in stable Pi >=1.8.0. It does not write session history, change model input, launch subagents, or rewrite configuration. The optional subagent panel uses observer and current-branch evidence, plus [scoped local nested results](subagent-activity.md#nested-results) in trusted projects when enabled. The footer's [account-limit monitor](../README.md#account-limits-codex-claude-and-kiro) is the external network boundary.

## Data flow and ownership

[`index.ts`](../index.ts) owns setup and cleanup. It mounts enabled features in interactive Pi, rebuilds them on session-tree and compaction events, and disposes subscriptions, pending requests, timers and UI hooks on teardown. See the [code layout](../README.md#code-layout) for file locations.

| Surface | Data flow and boundary |
| --- | --- |
| [Transcript](activity-and-editor.md#agent-activity-what-replaces-what) | Pi's native transcript rows → guarded UI bridge → local records → pure grouping in `conversation.mjs` → framed native components. The bridge owns mouse routing, disclosure and clipboard feedback. It does not infer a live wake from replay or reconstruct hidden reasoning. |
| [Prompt editor](activity-and-editor.md#prompt-editor-navigation-without-editing-the-draft) | The editor decorator reads Pi's native viewport and moves the native cursor. It does not copy the draft into transcript or session state. |
| [Async activity](subagent-activity.md) | `PiAdapter` reads launch and history evidence → `SubagentsAdapter` combines it with scoped live events and observer replies → `run-fields.mjs` projects safe fields and self steps → `BranchRuns` merges branch-local evidence by identity → `AsyncView` renders the tree. Async activity is independent of the transcript and never matches runs by label. |
| Footer | `PiAdapter` supplies branch and context facts; `QuotaMonitor` supplies account facts for the selected provider. `render-footer.mjs` measures and renders those facts without I/O. |
| [Diagnostics](../README.md#private-diagnostics-off-by-default) | Opt-in console wrapper → bounded local log. Only a successfully written error can produce a transient card in the live transcript; the UI neither reads the log nor assumes the error was caused by the current tool. |

Footer and widget registration use Pi's public UI hooks. A failing custom component cleans up its own resources and clears its slot outside render. Pi's public `setFooter` is a single slot with no getter, so initial registration can replace an earlier extension's footer. After registration, component disposal signals when another owner takes over; cleanup and branch remounts leave that replacement alone. Full transcript rendering and editor navigation need private Pi seams: these require stable Pi >=1.8.0, are shape guarded and leave native or foreign-owned UI intact when unavailable. Private seams have no backward-compatibility guarantee, so newer versions must still pass these checks. The verified 1.8.0, 1.10.0 and 1.11.0 layouts keep the document (header, resources, transcript) at root child 0 and the native editor container at root child 4 in regular and fullscreen modes; fullscreen additionally uses a viewport layout root. Transient state such as expansion, copy feedback and scroll position is not persisted. See [terminal acceptance](terminal-acceptance.md) for what still needs physical verification.

## Footer layout

The first line shows the directory and, if available, the Git branch. The second line appears only when there are facts to show. Use the first variant whose lines both fit in terminal cells. Model and thinking appear in every variant when known.

| Variant | Directory | Additional second-line fields when available |
| --- | --- | --- |
| Full | Full path | Input/output tokens, context %, account label/window/bar/%, reset countdown |
| a | Full path | Input/output tokens, context %, account %, reset countdown |
| b | Full path | Input/output tokens, context %, account % |
| c | Full path | Context %, account % |
| d | Basename | Context %, account %; omit spaces after the model, thinking and context icons |
| e | Basename | Context % |
| f | Basename | None |

When account data is unavailable for a supported provider, variants Full through d show `<provider> unavailable` instead of a percentage. Below f, clip with an ellipsis rather than wrap; retain the branch when it fits alongside the directory prefix. [Runtime sources and alert thresholds](../README.md#footer-facts-and-narrowing) are documented in the README.
