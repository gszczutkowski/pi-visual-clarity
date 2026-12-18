# Changelog

## [Unreleased]

- Support Pi 1.10.0 transcript rendering and in-place editor navigation alongside Pi 1.8.0; retain version, layout and foreign-owner guards, and test both host versions in CI.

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
