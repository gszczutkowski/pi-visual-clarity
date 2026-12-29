# pi-visual-clarity

Read-only conversation presentation for **Pi >=1.8.0 (stable)**, with optional **pi-subagents 0.91.0 observer RPC v1** integration (including older 0.90.0 session replay). No runtime dependencies to install: Pi supplies its own packages.

**Status: implemented and component-tested; physical target-terminal acceptance is pending.** A native fallback does not pass acceptance.

Project docs: [architecture and footer layouts](docs/architecture.md) · [transcript and editor](docs/activity-and-editor.md) · [Async activity](docs/subagent-activity.md) · [terminal acceptance](docs/terminal-acceptance.md).

## Installation and safety

Requires Node.js 24+ and **Pi >=1.8.0 (stable)**. GitHub installations execute code with your user's permissions. Review the source before installing; an agent must obtain explicit approval for the exact non-npm source before installing or loading it.

Install a fixed release:

```bash
pi install git:github.com/gszczutkowski/pi-visual-clarity@v0.1.0
```

Or follow the development branch:

```bash
pi install git:github.com/gszczutkowski/pi-visual-clarity@main
pi update --extensions
```

Choose one source, not both. A tag stays pinned: updating does not move `v0.1.0` to a later release. To switch releases, remove the old source with `pi remove git:github.com/gszczutkowski/pi-visual-clarity@v0.1.0`, then install the new tag. Private repositories require Git authentication. Restart Pi or use `/reload` after installation or update.

For a temporary local development launch, after approval for that exact checkout:

```bash
cd /path/to/pi-visual-clarity
pi -e ./index.ts
```

This temporary launch does not install the package or edit settings. For [terminal acceptance](docs/terminal-acceptance.md), record Pi's **regular/fullscreen input mode separately from window dimensions**.

## Controls

| Action | Control |
| --- | --- |
| Disable all surfaces/capture in this runtime | `/clarity off` |
| Re-enable according to config | `/clarity on` |
| Copy latest full source, including Markdown/indentation | `/clarity copy prompt`, `/clarity copy answer` |
| Copy a code/quote block from the latest answer (1-based document order) | `/clarity copy block N` |
| Expand all native tool/message groups; reset local overrides | Pi `app.tools.expand` (default Ctrl+O) |
| Local disclosure/copy | Fullscreen left click on the visible control |
| Async local pages | `/clarity activity up`, `/clarity activity down`; header arrows/wheel in fullscreen |
| Async visibility | `/clarity activity hide`, `/clarity activity show` |
| Separate recorded facts | `/clarity activity details` |

Regular mode leaves the mouse to the terminal; use commands/native keys there. Copy reads the full source, not rendered or scrolled lines. `` requires a confirmed native clipboard write **and matching read-back**. Prompt, answer and error/warning card feedback resets on the next copy, source change or unmount. Error and Warning header controls copy the full message without the frame title; Pi error controls also include the log path and stack, even when collapsed. A host clipboard fallback (including OSC 52) is reported as unconfirmed, without a success glyph. Clipboard transports are not tested by the unit suite.

## Configuration

Precedence is **built-in defaults → extension `config.json` → explicitly supplied project keys** in `<project>/.pi/pi-visual-clarity/config.json`. Nested keys merge; `false` is not treated as missing. Configuration files are never rewritten. Changes apply on `/reload` or `/clarity on`.

```json
{
  "enabled": true,
  "transcript": true,
  "footer": true,
  "promptNavigation": true,
  "asyncActivity": { "enabled": true, "reducedMotion": false, "nestedResults": true },
  "diagnostics": { "enabled": false }
}
```

All known values must be booleans. Unknown keys/invalid values reject that layer with a warning; missing files add no overrides. An untrusted project cannot escalate disabled diagnostics to enabled; `ctx.isProjectTrusted()` is authoritative. Explicit base diagnostics opt-in is operator configuration, not project trust.

To persistently disable the extension, set `enabled: false` in its base configuration and reload. `/clarity off` restores native rendering immediately, but the next reload follows the file configuration again.

## Presentation

- `User prompt` without the native gray message background, rounded purple `Agent activity`, green `Agent answer`. Native Markdown formatting is retained; disabling the extension restores the original prompt background.
- Existing code blocks and blockquotes inside `Agent answer` get their own rounded copy frames. Code titles use the language (or `code`); quotes use `Tekst do skopiowania`, without guessing whether prose is a prompt. Quotes display their source Markdown as plain text. Copy excludes fences, quote markers and frames, preserves real line breaks and tabs, and never includes screen-wrap newlines. The outer answer copy still includes the whole original answer. Fullscreen uses the local icon; regular mode also supports `/clarity copy block N` (1-based order in the latest answer). A quote is one fragment, including any code it contains. Unsupported fragment rendering or foreign Markdown transformations retain native Markdown. This is local presentation only: no prompt changes, history entries, model requests or additional model tokens.
- An intermediate green answer moves to its chronological activity position when work continues; the final answer is not a copy of that update.
- Native tools/results, failures, Markdown, notices and meaningful internal blank lines remain. Notice boundaries split activity rather than being reordered.
- The first untitled tool group **per activity frame** uses `Agent research`; later untitled groups use `AI tools`. Saved visible headings survive replay. No `Thinking...` is generated; hidden/redacted reasoning is not reconstructed.
- Recognized assignments/results/requests/control notices and journaled replies get separate amber cards. Unknown envelopes keep their native renderer. Only a live observed idle wake establishes a completion boundary; replay does not infer a wake.
- The native editor is decorated **in place**; it is never replaced with `setEditorComponent()`, which in the supported Pi versions would lose undo/history state. Cursor/page navigation uses native visual-line motion; no draft mirror, setText, history or undo edits. Foreign editors are skipped, not reclaimed.

### Footer facts and narrowing

The footer measures both lines in terminal cells and uses the first fitting variant in the [layout table](docs/architecture.md#footer-layout). Below variant f, it clips with an ellipsis and retains the branch when it fits alongside the directory prefix.

Footer thinking levels use light blue for `minimal`/`low`, orange for `high`/`xhigh`, and red for `max` (`off`/`medium` remain uncolored); context usage is orange at 40–<80% and red at ≥80%; the remaining account-allowance bar and percentage are orange below 40% and red at ≤10%. Compact variants retain the same thresholds for visible fields. Provider labels, reset countdowns and separators remain uncolored.

Runtime sources: cwd from Pi context; Git branch from Pi footer provider; selected model ID and thinking level from Pi context; input/output from current-branch assistant `usage.input`/`usage.output` (not cache totals, subagent totals or account quota); context percentage from `getContextUsage().percent`. Unknown values are omitted, not zero. Reduced motion is an explicit config boolean; there is no speculative OS preference probe.

### Account limits: Codex, Claude and Kiro

When the footer is enabled, it fetches account limits for the **currently selected provider** using Pi's existing request-time authentication (including Pi-managed token refresh). No additional login, dependency, credential-file reads, disk cache or response/credential logging is added. Disable `footer` or use `/clarity off` to stop these requests.

| Pi provider ID | Source | Displayed limit |
| --- | --- | --- |
| `openai-codex` | `https://chatgpt.com/backend-api/wham/usage` | Weekly account window when present; otherwise the primary/secondary available window. OAuth required. |
| `anthropic` | `https://api.anthropic.com/api/oauth/usage` | `seven_day` account utilization, falling back to `five_hour`. OAuth required; API-key billing is not a subscription limit. |
| `kiro` | `https://management.<region>.kiro.dev/Get-Usage-Limits` | Monthly `CREDIT` usage divided by its limit, using precision fields when provided. Region/profile come from the selected Kiro model; a missing profile is resolved through the same regional management service. OAuth and Kiro API keys are supported. |

Example at full width:

```text
 gpt-6.1-sol •  medium • 󰕒 228.5k • 󰇚 3.2k • 󰈸 6.9% • Codex 7d0h [▰▰▰▰▰▱▱▱] 66% • 󰑐 1d18h
```

The bar and percentage show **remaining**, not used, account allowance (floored at 0% if usage exceeds the limit); `󰑐` is time until the service-reported reset. Kiro displays `monthly`, not a fabricated fixed 30-day window, and its credits are not tokens. The footer shows one account-wide window, not every short/model-specific/bonus/overage allowance. It does not infer a subscription reset from token counters.

Requests run on footer mount/model selection and then at most once per five minutes per mounted monitor (longer if HTTP 429 supplies `Retry-After`); turns reuse that interval. A one-minute timer updates the countdown; rendering itself performs no I/O. Requests time out after ten seconds, reject redirects and use fixed service domains. Model switches and teardown abort outstanding requests; old results cannot appear under a different model. Reload/branch remount creates a new monitor and can fetch immediately. Failed, stale, expired or inaccessible limits show `<provider> unavailable` rather than `0%`; unsupported providers omit this field. Unknown reset times are omitted. Narrow terminals retain the existing compact-layout rules, which can hide the bar or the whole quota field.

Endpoint/schema behavior is component-tested with synthetic responses, **not accepted against live accounts**. These account endpoints may change or reject the scopes issued by a particular login; proxy/custom-provider aliases are not automatically treated as one of these provider IDs.

## Optional pi-subagents panel

The adapter issues only `ping` and `status`, subscribes before sending/reading, coalesces advertised invalidations and cancels pending requests on scope changes. There is **no status polling/reconnect loop, agent launch, directory scan or age-based dead-process inference**.

Only native launches on the current Pi branch and their confirmed descendants are admitted. This includes `subagent`, `subagent_workflow`, `subagent_resume`, and live codemode calls with an evidenced native parent; `subagent_wait` results enrich known runs only. Older `subagent` action/workflow calls and `bg_wait` results remain readable. A single run and its own `step:0` share one row, even alongside nested runs; real workflow stages and retries stay distinct. The whole tree contributes to counts, including rows outside the viewport. Missing evidence makes totals lower bounds (`+`). See [identity, icons and recovery](docs/subagent-activity.md).

Execution, structured work outcome and acceptance are separate. A completed process without a known verdict shows `? wynik niedostępny`, not a green check. The panel uses existing typed foreground results, session-bound live completion events and saved wait results. pi-subagents 0.91.0 snapshots and notices alone do **not** recover all nested labels or verdicts, particularly after reload. Pi saves nested codemode call arguments, not their results; after reload a missing run-ID binding stays unavailable instead of being inferred from script text or notification order. See the [0.91.0 compatibility research](docs/pi-subagents-compatibility.md). [Proposed observer extension](docs/pi-subagents-observer.md) · [implementation prompt](docs/pi-subagents-implementation-prompt.md).

In **trusted projects only**, `asyncActivity.nestedResults` also lets the panel read the [local lifecycle result](docs/subagent-activity.md#nested-results) for an observed, finished child of a single background run when the observer lacks outcome support. Set it to `false` to use only observer and current-branch evidence. Missing, expired or unverified records do not establish success.

Feedback is a bounded, filtered fragment of an existing report, not a generated summary or a new chat message. The panel adds **no model calls or model tokens**: no launches, prompt changes, model-facing status calls, history writes, transcript or log reads.

To make this the only automatic panel, the operator may manually merge these **top-level** keys into `<active Pi agent directory>/extensions/subagent/config.json`, preserving other keys, then reload:

```json
{ "asyncWidget": false, "fleetView": false }
```

This extension never changes either setting or hides another extension's widget. Turning both off removes the native automatic fallback; `/subagents-fleet` remains the upstream inspector.

## Private diagnostics (off by default)

While disabled: **no console hooks, diagnostic I/O, directories, files or diagnostic timers**. When explicitly enabled, mirror only `console.warn/error`, forwarding original calls once with their original receiver/arguments. Each record includes UTC timestamp, PID, level, all formatted arguments and available Error fields (`message`, `stack`, `code`, `errno`, `syscall`, `path`). Terminal control sequences are stripped from the diagnostic copy only. Logs go to:

```text
<Pi getAgentDir()>/diagnostics/pi-visual-clarity/pi-<pid>-<process-start>.log
```

Pi resolves overrides such as `--agent-dir` / `PI_CODING_AGENT_DIR`; a destination inside the project is refused. Logs may contain private paths and message contents. They never enter session history/model input. Each file is capped at 1 MiB UTF-8, with `.1`/`.2` backups; oversized entries carry a truncation marker. Cleanup at enabled startup/rotation retains at most 12 exited-process files, never touching live PIDs or unrelated files. There is no cleanup timer.

Only a successful error write can create a red ` Pi error` card in the **currently open** activity. Warnings are file-only. No open activity or a failed write means no card. Cards are transient, chronological (including further text in the same streamed row), collapsed initially, and are not replayed after reload/branch replacement. Check backups if the log has since rotated. Capture deactivates on disable/shutdown/reload, including when a later console wrapper must be left intact. A failure is reported once through stderr, never recursively through console.

## Verification

```powershell
npm test
npm run check
```

Node 24+. Tests resolve installed host packages using `npm root -g`; set `PI_TEST_HOST` to the installed `pi-coding-agent` directory if necessary. No dependency installation, Pi session launch, credentials, agents or real clipboard access are required. Temporary test data stays in unique `tests/.tmp/` directories and is removed by its owning fixture.

To additionally verify the published pi-subagents producer contracts, install the chosen Pi version and `pi-subagents@0.91.0` together in one isolated local npm prefix (not globally). Point `PI_TEST_HOST` and `PI_TEST_SUBAGENTS` at their package directories under that prefix's `node_modules` and run `npm test`. The shared local dependency tree supplies optional peers such as `typebox` to the upstream source modules; separate global installs do not. This imports only pure launch/snapshot/wait producers, not the extension entry, and launches no agents. Without that variable, this one conformance test is explicitly skipped; the fixture and lifecycle tests still run.

`npm run check` is a syntax check, **not** a TypeScript typecheck. The test suite covers native transcript and editor components, transcript compatibility reasons, bundled Pi virtual-module imports, a real in-memory SessionManager sibling tree, replay and sparse/stale observer replies, simulated runtime replacement, bounded diagnostics and concurrent Node writers. For mouse, clipboard and actual reload behavior, see [physical terminal acceptance](docs/terminal-acceptance.md).

## Versioning and releases

Versions use SemVer. While below 1.0, minor releases may introduce breaking changes; patch releases contain compatible fixes. `CHANGELOG.md` records changes and is read by Pi after a package version increases.

GitHub Actions runs syntax checks and tests on pull requests and pushes to `main`, using Node.js 24 and a matrix of Pi 1.8.0, 1.10.0, 1.11.0, 1.12.0 and latest stable test hosts, with pi-subagents 0.91.0 producer conformance checks. No extension is installed or loaded into a Pi session by CI.

**One-time release setup:** In GitHub **Settings → Rules → Rulesets**, activate a tag ruleset for `v*` that restricts updates and deletions, with no bypass actors. Leave tag creation allowed. Only after enabling that ruleset, set the Actions repository variable `RELEASE_TAGS_PROTECTED` to `true`. Remove the variable before disabling the rule. The workflow does not inspect the ruleset; the variable confirms the repository-side protection that keeps the tag fixed between verification and publication.

To release:

1. Update `package.json` version and add an exact `## [X.Y.Z]` heading to `CHANGELOG.md` describing the release.
2. Run `npm run check` and `npm test`.
3. Merge the changes into `main` (or push `main`). After checks pass, the Release workflow creates the remote tag `vX.Y.Z` at that commit if it does not exist. If the tag exists, it must resolve to the checked commit before the workflow publishes a GitHub Release with generated notes.

The version comes from `package.json`; the workflow does not bump it automatically. Published versions are skipped. The workflow never moves tags or publishes an existing tag at a different commit. If publication fails after creating the tag, retry with the same checked commit.

To publish the current version without another commit, open **Actions → Release → Run workflow**, select `main`, and run it. This manual option is available once this workflow is on `main`. Alternatively, create an annotated tag with `git tag -a vX.Y.Z -m "Release vX.Y.Z"` and push it with `git push origin vX.Y.Z`; tag pushes also run the checked release workflow.

Do not move published tags. No build artifacts or npm publication are needed for Git installation; GitHub Releases alone do not add the extension to the pi.dev package gallery.

## Compatibility limits / outstanding decision

- Full transcript and editor geometry use guarded private seams on **Pi >=1.8.0 (stable)**. Newer stable versions are admitted by version, but must still pass native-layout, hook and ownership checks; private APIs are not guaranteed to remain backward compatible. A failed transcript render returns native lines in the same frame; an incompatible exchange keeps its native row, or displays validated text without a copy button if only the copy source is invalid. The native editor keeps its draft. The footer and widget fall back independently.
- Invalid Pi branch data or a malformed tree/compaction callback hides unverifiable branch facts until a valid branch can be read, without unmounting the other views. A bad input or output count omits only that token total. Incompatible optional pi-subagents replies, events and launch receipts are omitted without erasing safe branch evidence. If a failed listener cannot be removed, observation falls back to branch evidence rather than adding listeners on each remount. An absent observer or an RPC timeout is not a version mismatch.
- Pi exposes a single public footer slot with no getter. Initial registration can replace an earlier extension's footer; later replacements are left alone. If a branch redraw listener cannot be removed, the footer still renders on Pi redraws without adding more listeners to that provider. Set `footer: false` to leave the slot unused by this extension.
- Pi shows each compatibility reason once per extension load, without session content or exception details. Check the Pi/extension versions above and use `/clarity on` or `/reload` to retry after fixing the reported feature. Use `/clarity off` to disable these views. Fallback does not pass target-terminal acceptance. These guards do not cover errors inside Pi itself or imports that fail before the extension can run.
- A physical Pi session, Windows Terminal mouse/focus, clipboard paste, font/image/link placement, resize and actual `/reload` have **not** been accepted. Component and mocked lifecycle tests are not substitutes.
- Interrupted/failed/truncated partial answers keep their **native rendering**, preserving content/error notices. Whether to put them in a labeled green interrupted-answer frame is an operator decision still open.
- Counters describe observed execution only, not project acceptance or a complete archive. No optional metric is manufactured. The implementation retains one branch in RAM and renders its components; unlimited-history memory/latency has no constant-memory guarantee or measured benchmark.

## Code layout

Pi loads the default export of [`index.ts`](index.ts) via `package.json` → `pi.extensions`. This entry registers events and `/clarity`, mounts the enabled features and disposes them. Files under `src/` are implementation details, not a public JavaScript API.

| Feature | Where to make a change |
| --- | --- |
| Transcript | [`src/transcript/`](src/transcript/) — `ui-bridge.mjs` reads native rows and installs rendering; `subagent-exchanges.mjs` recognizes subagent messages, tools and replies; `conversation.mjs` groups local records without Pi or TUI dependencies; `clipboard.mjs` handles copy. |
| Async activity panel | [`src/async-activity/`](src/async-activity/) — `subagents-adapter.mjs` collects evidence, `run-fields.mjs` normalizes fields and snapshots, `branch-runs.mjs` merges it within a branch, and `async-view.mjs` renders the resulting rows. The panel does not depend on the transcript. |
| Footer | [`src/footer/`](src/footer/) — `quota.mjs` acquires account facts; `render-footer.mjs` chooses a layout from facts without fetching anything. |

Small standalone modules stay in `src/`: `pi-adapter.mjs` reads host data, `frames.mjs` supplies shared rendering, `editor.mjs` decorates the native editor, and `config.mjs` and `diagnostics.mjs` own configuration and opt-in logging.
