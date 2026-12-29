# Proposal: bounded activity details on observer RPC v1

**Status: proposed, not shipped by pi-subagents 0.90.0 or 0.91.0.** The original 0.90.0 evidence below remains historical; the [0.91.0 compatibility review](pi-subagents-compatibility.md) confirms the unchanged outcome-capability gap and the now-supported materialized-lane `runId` field. [Standalone producer prompt](pi-subagents-implementation-prompt.md) · [panel rules](subagent-activity.md). Evidence below is from the installed Pi 1.10.0 and pi-subagents 0.90.0 packages, not a reconstruction of any private session. Paths refer to producer source (`.js` in the npm build, `.ts` in a checkout).

## What the public path actually supplies

| Source | Available evidence and boundary |
| --- | --- |
| Pi `tool_call`, `tool_execution_update`, `tool_execution_end`, branch | Final execution events lack `args`; recover the matching assistant call. `async-execution` returns a direct launch receipt with `mode`, `runId`, `asyncId`, optional `toolCallId`, empty `results`. `SingleResult.index` is stable within a foreground run; workflow results can have a native child `runId`. `execution`, `structuredOutput`, `structuredOutputFailed`, `acceptance`, usage and children are optional. |
| `src/extension/rpc` → `src/runs/background/async-status-snapshot` | Untargeted `status` may return `details: {mode:"management",results:[]}` and a session-filtered projection of `asyncJobs` plus `fleetJobs`. Executor fallback is not a typed verdict feed either. `run-status` formats previews as text; even targeted status can return `mode:"single"`, `runId`, `results:[]` without launching anything. Fleet keys are intentionally opaque. |
| `src/runs/shared/async-status-projection` | `projectRun` puts step lanes **and** nested summaries in `children`; `projectStep` may itself contain nested runs. `kindForMode` reduces single/chain/parallel to `subagent`. `stepIdentity` uses workflow key, child run ID or `step:<index>`; label is `step.label` or `agent`. `projectMaterializedStep` can substitute a lane key for a native child ID. `projectNestedRun` uses agent/roster/mode for its label. Only steps explicitly project `agent` and model/effort. No domain outcome, acceptance or token totals in v1 nodes. |
| `src/runs/shared/nested-events`, `src/shared/types`, `src/intercom/result-intercom` | `nestedSummaryFromAsyncStatus` copies `sessionName` but not `step.label` or a verdict. `NestedStepSummary`, `sanitizeStep`, `sanitizeSummary`, `mergeStepSummary`/`mergeSummary` and `compactNestedRun` must be considered together. A lost label cannot be recovered by `stepIdentity`. `compactNestedResultChildren` also bounds depth/count independently. |
| `src/runs/background/subagent-runner` → `result-watcher` | A scoped live `subagent:async-complete` can include `results[].structuredOutput`, failure flags, `execution`, ledger, usage and normalized `children`/`nestedChildren`. A child process's event bus does not reach the root; nested summaries are not nested result payloads. Awaited workflow completion can be just lifecycle metadata. No replay guarantee. `async-started.description` can be a launch label **or** agent description; task and goal are redacted. `child-status` v1 can identify workflow lanes; `jobs-changed` is only invalidation. |
| `src/runs/background/notify`, `wait-completions`, `wait-subscriptions` | `notifyRunDetails` removes previews. `subagent-notify.details.runs[]` preserves lifecycle and sometimes child IDs, not typed reports. `sessionLabel` describes a link/file, not a task. Already existing wait completions can contain typed results (inline structured value limited to 4096 UTF-8 bytes); a path is not a verdict. Without a single owner or explicit child ID the wait array is not a stable stage index. |

**Missing rows:** `async-job-tracker` retains at most 20 recent terminal Fleet jobs, clears maps on reset and `restoreActiveJobs` requests queued/running runs. The snapshot sorts active jobs first, then by descending update time; defaults are 20 roots, 8 children/node, depth 3, 160 characters/string and 32 KiB JSON. `enforceByteLimit` can discard entire trailing roots. `omitted` only describes this projection, not earlier eviction. A completed branch receipt can remain after every nested row has expired. These are possible gaps, not proof of eviction in a particular session.

The former consumer could also miss an empty live receipt's metadata (`event.args` absent), never replay a receipt at settlement, discard an early notice or flatten an untyped parent. Its merge did not routinely delete earlier rows on a sparse refresh; branch resets, missing anchors and viewport clipping are different mechanisms. A viewport hides a contiguous slice, not an interior subtree between visible siblings. Without the actual branch receipts, event sequence and projection at display time there is no unique causal diagnosis. No private histories were inspected.

## Minimal additive contract

Keep `ping` and `status` unchanged on the wire except for `ping.capabilities.asyncActivityDetails: {version:1}` and optional **observer-only** node fields. Keep `asyncStatusSnapshot` kind/version, IDs, nesting and caps. The separate capability distinguishes an allowlisted result projection from coincidentally named properties on an older snapshot. No new method or per-row read. Do not enrich the shared widget encoder or model-facing status, tool details, notifications or prompts.

Representative current `data.asyncSnapshot.runs[0]`:

```json
{"id":"a","kind":"subagent","label":"feature-coordinator","state":"complete","children":[
  {"id":"step:0","kind":"step","agent":"feature-coordinator","label":"Connect modules","state":"complete"},
  {"id":"b","kind":"subagent","label":"reviewer","state":"complete","children":[
    {"id":"step:0","kind":"step","agent":"reviewer","label":"reviewer","state":"complete","activity":{"turnCount":7}}
  ]}
]}
```

Proposed projection of the same node:

```json
{"id":"a","kind":"subagent","agent":"feature-coordinator","mode":"single","label":"Connect modules","state":"complete","outcome":{"status":"partial","summary":"Runtime check still pending"},"children":[
  {"id":"step:0","kind":"step","agent":"feature-coordinator","label":"Connect modules","state":"complete"},
  {"id":"b","kind":"subagent","agent":"reviewer","mode":"single","label":"Review inputs","state":"complete","outcome":{"status":"changes_required","summary":"Valid input is rejected"},"children":[
    {"id":"step:0","kind":"step","agent":"reviewer","label":"Review inputs","state":"complete","activity":{"turnCount":7}}
  ]}
]}
```

- `mode?: SubagentRunMode` on run nodes; `single` guarantees its sole local `step:0` represents its own execution, never a separate attempt. Keep genuine nested runs as separate nodes. Parent and step owner follow containment; `step:N` is owner-local. No duplicate `parentRunId`, `isSelfStep` or index needed. For materialized workflow lanes whose `id` is a key, an optional `childRunId` may carry the proven native attempt ID (never the key). The panel currently binds these via events/inventory; consume a future lane field only after its contract is finalized.
- Preserve explicit `label` (max 80, already a launch field) and `agent` separately. Keep the existing fallback if unknown. Use existing model/effort/activity and timestamps; do not promote a requested model to actual. Do not add a new ledger, accounting, profile or task schema.
- `outcome?: {status, summary?: string}` on the owning run or a real workflow step, never a roll-up. Exact statuses: `complete`, `passed`, `partial`, `blocked`, `not_verified`, `changes_required`, `failed`, `rejected`, `stopped`. Only project finalized, schema-validated, non-partial structured output with recognized status and nonempty string summary/reason. Omit unavailable, invalid, expired or unbound evidence. No outcome means unknown, not failure; a known status can survive summary removal. Use only a bounded safe plain-text fragment (≤160 characters, ≤512 UTF-8 bytes). Never project arbitrary JSON, prompts, previews, reasoning, credentials, contract identifiers, paths or hashes. Drop suspect text. No automatic translation.
- Producer: collect the safe subset at settlement before result delivery/cleanup. Preserve it in a bounded observer-owned record keyed by session, native run and stage/attempt, using existing retention and authorized restoration. Carry nested display facts through the producer's internal registry and sanitizers without widening exported model-facing `NestedRunSummary` payloads. Keep newer terminal facts on sparse updates, reject cross-session/stale replacements, purge with the underlying run. Restore only retained, authorized recent rows, prioritizing live jobs. Emit the already advertised `jobsChanged` after a late projection becomes available, including after process termination.
- Budget: select the normal v1 tree **first** and keep its identity/order/omission accounting fixed. Add identity refinements, labels and verified statuses before excerpts. Fit within remaining UTF-8 JSON bytes, shortening then dropping excerpts and finally skipping optional fields; fall back to the original snapshot if needed. Do not use the post-enrichment size to evict a baseline node. Keep existing `omitted` for actual structure loss. No promise of completeness beyond retention.
- Consumer: `SubagentsAdapter.connect` checks capability version; `snapshotRows` reads the optional mode, label, agent and outcome, validates fields and scopes IDs before `BranchRuns.merge`. Ignore an unadvertised result and never erase richer typed evidence on omission. Branch anchors remain mandatory even for session-owned historical jobs. No changes to Pi: `getSessionId/getSessionFile/getBranch`, lifecycle callbacks, `pi.events` and local widgets already provide the required boundaries.

## Producer integration gates

1. Test the actual runner → nested registry → tracker → RPC path with synthetic finalized results. Exercise siblings and children under the self step, repeated `step:0`, a true nested coordinator, distinct retries, a real multi-step lane and a rejected review after execution success. Verify no fabricated tester from round counters.
2. Compare old/new clients, capability absent/unknown, sparse updates, late outcome invalidation, reset/reload, expired results, foreign sessions and two branches. `features 2 · steps 8 · 8/8 done` for two coordinators plus eight completed non-coordinators when evidence is complete. Test missing and invalid reports separately.
3. Compare baseline and enriched IDs/edges at caps and near 32768 bytes including multibyte text. Verify sanitization, bounded cache and no extra model-facing text, prompt/schema changes, wakes, tool calls, polling, file reads at render time or per-node RPC. Keep existing package tests green. The consumer's synthetic tests are **not** a live upstream integration run.
