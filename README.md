# pi-visual-clarity

Read-only conversation presentation for **Pi 1.8.0**, with optional **pi-subagents 0.90.0 observer RPC v1** integration. No runtime dependencies to install: Pi supplies its own packages.

**Status: implemented and component-tested; physical target-terminal acceptance is pending.** No local extension has been installed, enabled or loaded in Pi during development. A native fallback is safety, not a passed acceptance gate.

## Installation and safety

Requires Node.js 24+ and **Pi 1.8.0**. GitHub installations execute code with your user's permissions. Review the source before installing; an agent must obtain explicit approval for the exact non-npm source before installing or loading it.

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

This temporary launch does not install the package or edit settings. Follow [terminal acceptance](docs/terminal-acceptance.md), recording Pi's **regular/fullscreen input mode separately from window dimensions**. The first transcript/copy prototype remains gated on that physical check.

## Controls

| Action | Control |
| --- | --- |
| Disable all surfaces/capture in this runtime | `/clarity off` |
| Re-enable according to config | `/clarity on` |
| Copy latest full source, including Markdown/indentation | `/clarity copy prompt`, `/clarity copy answer` |
| Expand all native tool/message groups; reset local overrides | Pi `app.tools.expand` (default Ctrl+O) |
| Local disclosure/copy | Fullscreen left click on the visible control |
| Async local pages | `/clarity activity up`, `/clarity activity down`; header arrows/wheel in fullscreen |
| Async visibility | `/clarity activity hide`, `/clarity activity show` |
| Separate recorded facts | `/clarity activity details` |

Regular mode leaves the mouse to the terminal; use commands/native keys there. Copy reads the full source, not rendered or scrolled lines. `` requires a confirmed native clipboard write **and matching read-back**. A host clipboard fallback (including OSC 52) is reported as unconfirmed, without a success glyph. Clipboard transports are not tested by the unit suite.

## Configuration

Precedence is **built-in defaults → extension `config.json` → explicitly supplied project keys** in `<project>/.pi/pi-visual-clarity/config.json`. Nested keys merge; `false` is not treated as missing. Configuration files are never rewritten. Changes apply on `/reload` or `/clarity on`.

```json
{
  "enabled": true,
  "transcript": true,
  "footer": true,
  "promptNavigation": true,
  "asyncActivity": { "enabled": true, "reducedMotion": false },
  "diagnostics": { "enabled": false }
}
```

All known values must be booleans. Unknown keys/invalid values reject that layer with a warning; missing files add no overrides. An untrusted project cannot escalate disabled diagnostics to enabled; `ctx.isProjectTrusted()` is authoritative. Explicit base diagnostics opt-in is operator configuration, not project trust.

To persistently disable the extension, set `enabled: false` in its base configuration and reload. `/clarity off` restores native rendering immediately, but the next reload follows the file configuration again.

## Presentation

- `User prompt`, rounded purple `Agent activity`, green `Agent answer`.
- An intermediate green answer moves to its chronological activity position when work continues; the final answer is not a copy of that update.
- Native tools/results, failures, Markdown, notices and meaningful internal blank lines remain. Notice boundaries split activity rather than being reordered.
- The first untitled tool group **per activity frame** uses `Agent research`; later untitled groups use `AI tools`. Saved visible headings survive replay. No `Thinking...` is generated; hidden/redacted reasoning is not reconstructed.
- Recognized assignments/results/requests/control notices and journaled replies get separate amber cards. Unknown envelopes keep their native renderer. Only a live observed idle wake establishes a completion boundary; replay does not infer a wake.
- The native editor is decorated **in place**; it is never replaced with `setEditorComponent()`, which in Pi 1.8.0 would lose undo/history state. Cursor/page navigation uses native visual-line motion; no draft mirror, setText, history or undo edits. Foreign editors are skipped, not reclaimed.

### Footer facts and narrowing

The two lines are independently measured in terminal cells. Select the first fitting variant **full → a → b → c → d → e → f** from the specification. Below f, clip with an ellipsis, retaining the branch first when it can fit; this is the documented implementation policy for the previously open clipping case.

Runtime sources: cwd from Pi context; Git branch from Pi footer provider; selected model ID and thinking level from Pi context; input/output from current-branch assistant `usage.input`/`usage.output` (not cache totals, subagent totals or account quota); context percentage from `getContextUsage().percent`. Unknown values are omitted, not zero. Quota percentage/window/reset duration are supported as explicit test facts only: no runtime source is asserted and no account/network request is made. Reduced motion is an explicit config boolean; there is no speculative OS preference probe.

## Optional pi-subagents panel

The adapter issues only `ping` and `status`, subscribes before sending/reading, coalesces advertised invalidations and cancels pending requests on scope changes. There is **no status polling/reconnect loop, no agent launch, directory scan, artifact scraping or age-based dead-process inference**.

Root admission requires native launch IDs on the current Pi branch. Confirmed descendants can then be admitted. Labels/prompts and Fleet display keys never join runs. Sparse snapshots do not erase richer terminal evidence. Execution, structured work outcome, acceptance and requested/actual model remain separate. Only enumerated structured status + summary/reason is recognized as an outcome; prose, an exit code and an acceptance ledger do not prove one. Actual model needs `resolvedModel` or that child's own assistant reply; a launch model is labeled `requested`.

Recovery uses branch tool results, `custom_message` notifications and typed nested child summaries. Orphan notifications without a branch launch anchor are deliberately omitted, not imported from a sibling branch. Bounded/missing evidence is marked with `+` and lower-bound text. No unreferenced artifacts or other sessions are read. File-only result evidence absent from the public projection remains unknown.

To make this the only automatic panel, the operator may manually merge these **top-level** keys into `<active Pi agent directory>/extensions/subagent/config.json`, preserving other keys, then reload:

```json
{ "asyncWidget": false, "fleetView": false }
```

This extension never changes either setting or hides another extension's widget. Turning both off removes the native automatic fallback; `/subagents-fleet` remains the upstream inspector.

## Private diagnostics (off by default)

While disabled: **no console hooks, diagnostic I/O, directories, files or diagnostic timers**. When explicitly enabled, mirror only `console.warn/error`, forwarding original calls once with their original receiver/arguments. UTC timestamp, PID, all formatted arguments and Error system fields go to:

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

`npm run check` is a syntax check, **not** a TypeScript typecheck. The test suite includes native Pi components, a real in-memory SessionManager sibling tree, JSON-restored transcript components, module alias identity under installed Jiti, simulated runtime replacement, bounded diagnostics and concurrent Node writers. See [criteria/evidence](docs/acceptance.md) and [physical procedure](docs/terminal-acceptance.md).

## Versioning and releases

Versions use SemVer. While below 1.0, minor releases may introduce breaking changes; patch releases contain compatible fixes. `CHANGELOG.md` records changes and is read by Pi after a package version increases.

GitHub Actions runs syntax checks and tests on pull requests and pushes to `main`, using Node.js 24 and the Pi 1.8.0 test host. No extension is installed or loaded into a Pi session by CI.

To release:

1. Update `package.json` version and add an exact `## [X.Y.Z]` heading to `CHANGELOG.md` describing the release.
2. Run `npm run check` and `npm test`.
3. Commit the changes and push `main`; confirm CI passes.
4. Create an annotated tag with `git tag -a vX.Y.Z -m "Release vX.Y.Z"`.
5. Push it with `git push origin vX.Y.Z`.

The tag workflow repeats CI, verifies the tag matches `package.json` and has a changelog entry, then creates a GitHub Release with generated notes. Do not move published tags. No build artifacts or npm publication are needed for Git installation; GitHub Releases alone do not add the extension to the pi.dev package gallery.

## Compatibility limits / outstanding decision

- Full transcript and editor geometry use guarded private **Pi 1.8.0** seams. Other versions/layouts or foreign owners retain their native view and report the limitation; that fallback does not satisfy the target prototype.
- A physical Pi session, Windows Terminal mouse/focus, clipboard paste, font/image/link placement, resize and actual `/reload` have **not** been accepted. Component and mocked lifecycle tests are not substitutes.
- Interrupted/failed/truncated partial answers keep their **native rendering**, preserving content/error notices. Whether to put them in a labeled green interrupted-answer frame is an operator decision still open.
- Counters describe observed execution only, not project acceptance or a complete archive. No optional metric is manufactured. The implementation retains one branch in RAM and renders its components; unlimited-history memory/latency has no constant-memory guarantee or measured benchmark.

Modules: `pi-adapter` acquires public Pi data; `subagents-adapter` owns observer envelopes/identity; `presentation` is a Pi-free projection/store; `ui-bridge` owns native transcript access; `frames`, `footer`, `async-view` render; `editor` contains the guarded native editor decorator; `config` and `diagnostics` are independent; `index.ts` composes lifecycle/disposal.
