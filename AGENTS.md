# Dash - Agent Instructions

## Project goal
Build a lightweight, offline-first Windows desktop companion featuring Dash, a sleepy anime-style cat based on the character reference in `docs/assets/`.

## Working rules
- Read this file before making changes.
- Work in small, reviewable phases; do not implement future phases without approval.
- Explain the plan before editing and summarize changed files afterward.
- Run focused tests, the full test suite, dependency audit, and whitespace checks after each implementation phase.
- Run the Windows Electron smoke workflow for Electron/main-process changes.
- Do not add dependencies without explaining why.
- Preserve the cat's recognizable white, brown, orange, and dark markings and striped tail.
- Keep generated sprites separate from the original design reference.
- Do not claim physical desktop verification from CI results.

## Architecture and security
- Electron main process owns native window lifecycle and privileged desktop integration.
- Renderer owns UI, appearance, animation, and interaction presentation.
- Use a preload bridge for narrowly scoped capabilities only.
- Keep `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- Never expose unrestricted Node.js APIs or arbitrary IPC to the renderer.
- Validate every IPC message in the main process, including the exact trusted top-level `app://dash/index.html` sender and exact payload shape.
- Keep filesystem and process-exit operations in the main process.
- Preserve the custom `app://dash/` origin, restrictive CSP, and asset path validation.

## Current project status
- Phase 3.1 window dragging and its corrective stable-DPI implementation are integrated.
- Phase 3.2 character petting is implemented and user-accepted; automated Windows CI passed. CI does not replace physical desktop verification.
- Phase 3.3 custom context menu is implemented, tested, and integrated into `main` (PR #12).
- Phase 3.5 desktop roaming is under implementation on `feature/phase-3.5-desktop-roaming`; it is not approved or integrated until review and Windows validation.
- Do not start Phase 4 personality systems, Phase 5 persistence, packaging, or release work without separate approval.

## Interaction constraints
- Ordinary left-button dragging retains the six-CSS-pixel Euclidean threshold.
- Shift + left-button petting is a separate renderer-only gesture and must never invoke native window dragging.
- Preserve normal click-to-yawn behaviour, pointer capture cleanup, and renderer teardown cleanup.
- Context-menu behaviour must not interfere with dragging or petting.
