# Dash development roadmap

This roadmap uses seven phases. Each phase has a deliverable and verification before the next phase begins. Application SemVer is independent of these development phase numbers.

| Phase | Objective | Deliverable | Status |
|---:|---|---|---|
| 0 | Environment setup | Ready development environment | Complete |
| 1 | Desktop window | Dash appears on desktop | Complete |
| 2 | Character animation | Idle, sleep, yawn, stretch | Complete |
| 3 | Interaction | Drag, pet, click, context menu | Complete |
| 4 | Personality | Energy, hunger, happiness | Complete |
| 5 | Persistence | Remembers state after restart | Complete |
| 6 | Packaging | Installable Windows application and release process | Verified |

## Phase 5: Persistence

Phase 5 is implemented, verified and merged into `main` by PR #25 (merge commit `85c624cedb7b7243afbabd806a7c7cea0ec12f68`).

The durable state is limited to Energy, Hunger, Happiness and the last manually selected window position. The Electron main process owns the local JSON store. The renderer uses narrow preload load/save operations for personality needs. Autonomous roaming position, animation state, activity, timers, monotonic timestamps, sleep ownership, manual overrides and autonomous behaviour are reconstructed at startup. A restored position is clamped to the nearest current display work area.

Phase 5 verification completed with 286 unit tests passed, zero npm audit vulnerabilities, a passing whitespace check, and 85 Windows Electron smoke checks including fresh-process restoration. PR #25 was reviewed and merged on 2026-12-17.

## Phase 6: Windows packaging and release

The target application version is **0.1.0**. The proposed release tag is **v0.1.0**. Phase numbers are not application versions.

The packaging implementation uses Electron Builder, an x64 NSIS per-user installer, ASAR, the stable `com.enj0ylabs.dash` application ID and the existing `%APPDATA%\dash-desktop-pet` data directory. The Windows workflow builds the installer, exercises the installed packaged runtime, verifies fresh-process persistence and tests a 0.1.0-to-0.1.1 installer upgrade using the disposable Windows runner's real roaming profile. The 0.1.1 package is a test-only upgrade fixture, not a release.

See [phase-6-packaging.md](phase-6-packaging.md) for implementation details and the final verification record. Phase 6 implementation and Windows CI verification are complete. PR review and merge trigger the post-merge workflow that publishes `v0.1.0` and its installer.
