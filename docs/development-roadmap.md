# Dash development roadmap

This roadmap uses seven phases. Each phase has a deliverable and verification before the next phase begins.

| Phase | Objective | Deliverable | Status |
|---:|---|---|---|
| 0 | Environment setup | Ready development environment | Complete |
| 1 | Desktop window | Dash appears on desktop | Complete |
| 2 | Character animation | Idle, sleep, yawn, stretch | Complete |
| 3 | Interaction | Drag, pet, click, context menu | Complete |
| 4 | Personality | Energy, hunger, happiness | Complete |
| 5 | Persistence | Remembers state after restart | Complete |
| 6 | Packaging | Windows executable | Not started |

## Phase 5: Persistence

Phase 5 is implemented and verified on the dedicated branch `feature/phase-5-persistence` and delivered by PR #25.

The durable state is limited to:

- Energy
- Hunger
- Happiness
- Last manually selected window position (not autonomous roaming position)

The Electron main process owns the local JSON store. The renderer uses narrow preload load/save operations for personality needs. The main process persists the last manually selected window position when a trusted drag ends. Autonomous roaming position, animation state, activity, timers, monotonic timestamps, sleep ownership, manual overrides and autonomous behaviour are reconstructed at startup. A restored position is clamped to the nearest current display work area.

Phase 5 verification is complete: 286 unit tests passed, `npm audit` found zero vulnerabilities, `git diff --check` passed, and the Windows Electron smoke reported 85 passes including a fresh-process restart. PR #25 has been reviewed and is ready to merge into `main`.

Phase 6 packaging work must not begin before Phase 5 is complete and merged.
