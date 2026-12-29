# pi-subagents 0.91.0 compatibility review

Verified on **2026-12-29** against the published npm package, not an unreleased checkout. npm's `latest` tag was **0.91.0**, published 2026-12-20; its `gitHead` is `ada4dc147625ea31552940842c69357b9e1c5483`. Pi's latest stable package was **1.12.0**. This review concerns presentation compatibility, not acceptance of a real delegation or terminal session.

Sources: [npm version metadata](https://registry.npmjs.org/pi-subagents/0.91.0), [published tarball](https://registry.npmjs.org/pi-subagents/-/pi-subagents-0.91.0.tgz), [upstream source revision](https://github.com/nicobailon/pi-subagents/tree/ada4dc147625ea31552940842c69357b9e1c5483). The paths below refer to `.js` files in that npm build; the corresponding repository sources use `.ts`.

## Findings and implementation

| Verified producer contract | Consumer decision |
| --- | --- |
| `CHANGELOG.md`, `docs/tool-reference.md`, `src/extension/core-tools.js`: `subagent` now starts children only; workflows, resumes, waits and management have separate tools. | Collect `subagent`, `subagent_workflow` and `subagent_resume` in both Pi event handlers and saved branch replay. Do not anchor work from `subagent_status`, steering, stop, reply or other management calls. Keep legacy `subagent` actions/workflows readable. |
| `subagent_workflow` takes exactly one of `script`, `file`, `name`, or no source to use the reply's workflow block; `validate: true` does not launch. Its model/label defaults are under `options`. | Normalize these argument forms locally. Never evaluate source, read the named file, inspect a reply to reconstruct code, or treat validation as launch evidence. |
| `subagent_resume` takes `id`, optional `message`/`index`, and `options`; a stopped workflow can resume without a message. The returned run can have a new ID. | Normalize to the existing internal resume representation and bind only the returned validated native identity. Do not merge old and resumed attempts by their label or requested ID. |
| `subagent` takes `tasks` directly; each task can carry a label/model. With workflow scripts enabled the front lowers it to the named `parallel` workflow. With scripts disabled, sequential steps use `options.chain`. | Preserve saved task labels and result indices even if result mode is `workflow`; inherit the top-level requested model only when the child lacks its own. Normalize `options.chain`, rejecting conflicting chain inputs. |
| `src/extension/typed-tools.js`: `tool_call` sees the front's arguments before its `call()` and flattening. `tool_execution_end` has no arguments. The front's `structuredContent` is `{runIds, background, text}`, not a child's work verdict. | Cache normalized arguments by exact native tool-call ID, retaining the original tool name for live overlays and result matching. Read child outcomes only from the existing typed result fields. Do not mistake front-level launch success for work success. |
| `src/runs/background/subagent-wait.js`, `wait-completions.js`: `subagent_wait` returns `details.mode: "management"` and optional `details.completions[]`; the completion projection can omit output and indices. | Consume those completions only for already-bound runs. Retain `bg_wait` and wait-subscription replay for older sessions. Never issue waits, read output/structured-output paths, infer index from result order or fabricate a missing verdict. |
| `src/extension/rpc.js`: observer RPC and `asyncStatusSnapshot` remain v1. The ping still does **not** advertise `asyncActivityDetails`; baseline snapshots do not contain domain outcomes. | Keep baseline v1 and the existing capability-gated enrichment. The separate [observer proposal](pi-subagents-observer.md) is not implemented upstream by this release. |
| `docs/extension-api.md`, `rpc.js`: advertised invalidations include `jobsChanged`, `asyncStarted`, `childStatus`, `asyncComplete` and `processTerminal`. `jobsChanged` is v1 invalidation, not a result. | Subscribe before the first status read; retain coalescing, cancellation and no polling. A known run's v1 process-terminal event only requests a refresh: a dead runner proves neither completion state nor work success. |
| `src/runs/shared/async-status-projection.js`: `projectMaterializedStep()` keeps a workflow lane key in `step.id` and now separately emits its native child `step.runId`. Ordinary step IDs remain owner-local. | Validate the explicit native ID, alias the old scoped key to it and reparent descendants. Do not collapse a different native child into an owner's self step. Preserve both native attempts when a workflow key is reused and keep counters marked as lower bounds. Never bind an unrelated snapshot root. |
| `src/shared/types.js`, `runs/shared/nested-events.js`, `runs/background/process-terminal.js`: lifecycle artifacts remain v3; nested summaries are bounded metadata rather than complete domain-result payloads. | Keep the narrow trusted-project nested-result fallback and its ownership/path checks. No wider directory discovery or result-path following is needed. A custom/fork layout can still be unavailable. |
| 0.91.0 records per-child usage through Pi's `appendUsage` on Pi >=1.10. | No footer change: this extension deliberately displays current-branch assistant input/output, not child spend or an account allowance inferred from token usage. |

## Codemode and reload boundaries

0.91.0 can hide all but `subagent` and `subagent_wait` from direct model declarations when codemode is active. Workflow/resume calls then arrive as native nested calls with `parentToolCallId`; ignoring all nested events would lose a normal 0.91.0 execution path.

Pi 1.12.0 `docs/extensions.md` (`ctx.executeTool()`), `dist/core/nested-tool-calls.js` and `agent-session.js` establish the relevant host contract:

- Native nested events expose the immediate parent, call ID, tool name and arguments; updates/end carry the result, but nested results are **not persisted** as independent transcript messages.
- The native parent's tool result stores bounded `nestedCalls.calls[]`: names, arguments, status and duration, **not results or returned run IDs**. At most 256 calls, 8 KiB arguments per call and 32 KiB total arguments; omissions make the record incomplete.
- This adapter admits live nested calls only beneath an exact current-branch native root, tracking intermediate nested parents without parsing script text. Same-branch settlement preserves live call bindings; leaving that root's branch discards them.
- Replay uses persisted nested argument records only as launch-argument evidence. Without an independently evidenced native run-ID binding, a previously finished codemode launch can remain absent after reload. A notification alone, matching label, Fleet key, script return value or call order is not a safe replacement.

These are upstream evidence limits, not permission to scan transcripts, read arbitrary result files or change session history. Missing rows/verdicts remain unavailable and observed counts remain lower bounds when the observer reports gaps.

## Active installation is a separate migration

0.91.0 removes `subagents_enable`, `bg_wait`, `subagent_supervisor`, the bundled `pi-subagents` skill and the settings `toolActivation`, `toolDescriptionMode`, `waitTool`. A config retaining one of those settings is rejected upstream. Operator instructions that demand the old loader/skill or `bg_wait` also need a separate migration before upgrading the active setup.

This project change does **not** edit the operator's settings, AGENTS.md, installed extensions or panel visibility. An old name in persisted session history remains valid replay evidence; it does not mean the removed tool is available for new calls.

## Verification

- `tests/subagents-091.test.mjs` covers argument normalization, workflow validation exclusion, legacy-safe replay, chain/parallel labels/models, native-ID aliases, invalid IDs, retries, branch isolation, process-terminal invalidation and native text exchange fallback.
- `tests/lifecycle.test.mjs` exercises the entry's real event handlers, argument-free terminal results, `subagent_wait`, settlement, simulated reload and branch-scoped codemode events.
- An optional conformance test imports only the **pure producers** from an isolated npm installation of pi-subagents 0.91.0: `coreFronts`, `buildAsyncStatusSnapshot` and `toWaitCompletion`. It checks actual lowering and materialized-child/wait projections against the consumer. Set `PI_TEST_SUBAGENTS` to that package directory; no extension entry is loaded and no Pi session, child or model call is started.
- CI pins that producer version and runs with Pi 1.8.0, 1.10.0, 1.11.0, 1.12.0 and latest. It does not claim physical terminal or real-account acceptance.

Local results on 2026-12-29: **251/251 tests passed on each of Pi 1.8.0, 1.10.0, 1.11.0 and 1.12.0**, including published 0.91.0 producer conformance, with no skipped tests. Syntax: **19/19 files**; `git diff --check` passed. Hosts were tested sequentially: running four complete suites concurrently exceeded the existing 15-second concurrent-process diagnostics test limit. A separate pre-existing observer test's wall-clock scheduling race was replaced with Node's mock clock, retaining its debounce/trailing-read assertions. The diagnostics timeout limit was not increased and no failing test was excluded. GitHub CI, a physical terminal and actual delegations were not executed as part of this review.

Run `npm test` and `npm run check` with `PI_TEST_HOST` pointing at the desired isolated Pi package. Without `PI_TEST_SUBAGENTS`, only the optional producer conformance test is skipped. `npm run check` checks syntax, not TypeScript types.
