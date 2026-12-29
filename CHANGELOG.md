# Changelog

## [Unreleased]

## [0.7.1]

- Support pi-subagents 0.91.0 workflow/resume tools, `options.chain`, inherited parallel models and `subagent_wait` results in live activity and branch replay, while retaining older session formats. Validation/status/control calls cannot establish launch identity.
- Observe codemode delegations beneath an evidenced current-branch native parent without parsing scripts. Preserve live evidence on settlement; do not fabricate missing nested result IDs after reload.
- Reconcile materialized workflow snapshot `runId` fields with existing keyed rows and descendants, preserving separate retries and lower-bound counts. Use advertised process-terminal events only to refresh status, never to infer task success.
- Keep `subagent_steer` text exchanges in Agent activity. Add published pi-subagents 0.91.0 producer conformance checks and Pi 1.12.0 to CI; document verified contracts and remaining recovery limits.

## [0.7.0]

- Give existing code blocks and blockquotes in Agent answer separate local copy frames, including code inside lists. Copy fragment source without screen-wrap newlines; preserve real multiline code and tabs. Add `/clarity copy block N` for keyboard/regular-mode access. No model calls, prompt changes or additional model tokens are introduced.

## [0.6.3]

- Require stable Pi >=1.8.0 instead of an exact-version allowlist, restoring transcript rendering and prompt navigation on Pi 1.11.0. Keep native-layout, hook and foreign-owner guards for incompatible hosts. Test Pi 1.11.0 and the latest stable host in CI.
- Expand bundled-host checks to cover Agent activity, visible thinking, progress, tool expansion and final answers across widths, input modes and appearance settings. Replace the removed private editor geometry helper in tests with observable navigation checks.

## [0.6.2]

- Align Agent activity thinking, progress headings, wrapped text and later paragraphs in one text column, without changing Markdown indentation or native tool cards.
- Show Async activity hidden-row counts above and below the visible list separately; omit zero counts and unavailable scroll arrows.

## [0.6.1]

- Validate subagent exchange display and copy sources and Pi branch replay at runtime. Keep legacy text-only exchanges and isolate incompatible rows or branch facts instead of interrupting Pi.
- Fall back independently when transcript, editor, footer or Async activity hooks fail, including rejected redraws and unexpected asynchronous replies to synchronous hooks. Ignore stale mouse controls after a renderer is replaced. Keep views mounted after malformed tree/compaction contexts so a valid callback can recover. Warn once per compatibility reason in Pi, retaining the last usable notifier.
- Replay saved pi-subagents 0.90.0 `options.script` launches and unset placeholders without treating status lookups as launches. Reject invalid slash request IDs and explicit run IDs, and keep independently valid activity fields when completeness or execution flags are malformed. Omit only the affected input/output total when branch counts are incomplete. Keep branch evidence when the optional observer is unavailable or incompatible.
- Keep full model labels on failed registry lookups. Preserve footer rendering and avoid accumulating branch redraw or observer listeners when teardown cannot be confirmed.
- Keep workflow notification placeholders local to their owning run until a real child ID arrives, and reject conflicting notification parents. Ignore malformed verdict flags and unsupported job-change events without dropping valid activity metrics.
- Bound leaked footer and observer listeners across independent reloads when Pi cannot confirm cleanup. Keep native transcript rows visible if an exchange recognizer unexpectedly returns a Promise.

## [0.6.0]

- Fix duplicate Async activity headings and inflated feature counts when a single run's own step appears beside other lanes or uses its owner's ID. Keep real nested coordinators and retries separate.
- Recover nested verdicts, labels and short report excerpts from matching local pi-subagents lifecycle results in trusted projects (`asyncActivity.nestedResults`, enabled by default). Show confirmed timeouts separately from missing verdicts.

## [0.5.1]

- Restore prompt navigation after `/reload` by waiting for Pi's temporary reload screen to give way to the native editor; avoid the false hooks-unavailable warning without replacing the editor or losing draft, undo, history, paste or autocomplete state.

## [0.5.0]

- Explain transcript compatibility fallbacks with the running Pi version and the specific missing or mismatched layout element, without changing native-view safety guards.

- Add header copy controls to Error, Warning and Pi error cards, copying the full message (including hidden process-error stacks) with confirmed clipboard feedback.

## [0.4.0]

- Fix Async activity tree and counts for single runs with nested agents. Retain branch launch labels, workflow identities and prior rows across sparse updates. Mark incomplete counts as lower bounds.
- Show filtered work outcomes (including `passed`) from typed results, live completions and saved waits. Distinguish unavailable verdicts from execution failures and parent acceptance, and keep room for metrics on narrow screens. No extra model requests or model input.

## [0.3.1]

- Avoid a transcript crash when a subagent exchange lacks the newer display body, falling back to its original message text (including older module output retained across reloads).

## [0.3.0]

- Support Pi 1.10.0 transcript rendering and in-place editor navigation alongside Pi 1.8.0; retain version, layout and foreign-owner guards, and test both host versions in CI.

- Frame native `Error:` notices and provider failures in red `Error` cards, and `Warning:` notices in dark-yellow `Warning` cards; retain partial answers and full diagnostic text even when tool results are collapsed.

- Reveal recognized subagent text exchanges, including outgoing messages and their text results, in one expansion without a nested `[subagent]` title; keep routing details visible but copy only the original message when available.

- Shorten Async activity model labels by omitting known provider prefixes and the `requested` label without losing slashes inside model IDs; prefer the actual model when known.

- Color footer thinking levels light blue for `minimal`/`low`, orange for `high`/`xhigh`, and red for `max`.

- Show remaining account allowance instead of usage in all footer layouts; warn in orange below 40% and red at 10% or less.

- Publish the package version automatically after checks pass on `main`, with manual dispatch and existing tag support; require protected release tags, verify the remote tag against the checked commit, and skip already published versions.

## [0.2.0]

- Organize implementation by feature and update architecture and acceptance documentation.
- Improve transcript subagent exchanges, restore native prompt styling on teardown and reset copy feedback when its source changes.
- Add footer alert colors for thinking level, context usage and account utilization.
- Fix Async activity UUID-only labels after sparse completion notifications; recover branch-bound launch names, roles, feature IDs and model requests during live updates and replay.
- Preserve known coordinators and their real children in untyped observer snapshots; right-align activity counters and recover saved progress durations.

- Fetch active-provider account limits for Codex and Claude subscriptions and Kiro monthly credits using existing Pi authentication.
- Show the used allowance bar and service-reported reset countdown; distinguish unavailable data from 0% and preserve compact footer layouts.
- Bound refresh frequency and request lifetime; abort on model switches/teardown without logging credentials or raw account responses.

## [0.1.0]

- Initial component-tested release targeting Pi 1.8.0.
- Branch-local prompt, activity and answer presentation, native editor decoration and compact footer.
- Optional pi-subagents observer integration and opt-in private diagnostics.
- GitHub CI and tag-based releases.

Physical terminal, clipboard and reload acceptance remains pending; see [terminal acceptance](docs/terminal-acceptance.md).
