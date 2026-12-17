# Changelog

All notable changes to **@waknow/dsh-ui-tweaks** are documented here.

## [Unreleased]

### Changed

- Make Chinese the default documentation and move English documentation to `README.en.md`.
- Move the workspace pin button into the row's trailing action strip (rightmost, mirroring Session rows) instead of placing it beside the workspace name.

### Fixed

- Keep the workspace pin button aligned with host row-action visibility: it stays visible while a row menu is open, shows for keyboard focus, no longer lingers after a pointer click, and pinned workspaces show the filled pin only on hover.
- Use the host's workspace pin icons for the context menu and expose action-specific success/failure feedback.
- Avoid stale poll responses overwriting pin changes, enhance rows after state recovery, and convert an explicit pin on an auto-pinned workspace into a permanent manual pin.

### Added

- Add the `dsh-auto-pin-workspaces` sub-plugin: automatically pins workspaces with recent session activity, keeps a stable pinned order, and provides hover-button and menu manual pin/unpin entries.

## [0.1.0] - 2026-12-17

### Added

- Initial plugin bundle with the `dsh-web-icon-indicator` theme.
- Bundle manifest, patch, English and Chinese metadata, icon, documentation, CI verification, and tests.
