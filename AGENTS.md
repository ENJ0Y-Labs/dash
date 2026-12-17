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
- Keep package and lockfile versions synchronized.
- Keep application SemVer independent of development phase numbers.
- Never remove or migrate existing user-data files without a tested migration and explicit approval.

## Architecture and security
- Electron main process owns native window lifecycle and privileged desktop integration.
- Renderer owns UI, appearance, animation, and interaction presentation.
- Use a preload bridge for narrowly scoped capabilities only.
- Keep `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- Never expose unrestricted Node.js APIs or arbitrary IPC to the renderer.
- Validate every IPC message in the main process, including the exact trusted top-level `app://dash/index.html` sender and exact payload shape.
- Keep filesystem and process-exit operations in the main process.
- Preserve the custom `app://dash/` origin, restrictive CSP, and asset path validation.
- Preserve the legacy `%APPDATA%\dash-desktop-pet` user-data directory when changing product branding.
- Do not enable automatic updates or delete user data during uninstall.
- Keep development tools, tests, repository metadata and docs out of the packaged application.

## Current project status
- Phase 3.1 secure window dragging and stable-DPI correction are integrated.
- Phase 3.2 character petting is implemented and user-accepted; automated Windows CI passed. CI does not replace physical desktop verification.
- Phase 3.3 accessible custom context menu is implemented, tested, and integrated into `main` (PR #12).
- Phase 3.5 desktop roaming is integrated; behaviour and verification are recorded in `docs/phase-3.5-desktop-roaming.md`.
- Phase 4.1 personality engine is integrated.
- Phase 4.2.1 time-based personality calculations and Phase 4.2.2 action effects are integrated.
- Phase 4.2.3 personality coordinator, scheduler, animation activity synchronization, action integration, and power-aware active clock are complete and integrated through PR #18. See `docs/phase-4.2.3-personality-coordinator.md`.
- Phase 4.2.4 personality status presentation is complete and integrated through PR #19.
- Phase 4.2.5 personality runtime integration coverage is complete and integrated through PR #20. It adds tests and Windows CI coverage only; see `docs/phase-4.2.5-runtime-integration.md`.
- Phase 4.3 autonomous personality behaviour is integrated through PR #23 and documented in `docs/phase-4.3-personality-driven-behaviour.md`.
- Phase 5 persistence is complete and merged into `main` through PR #25 (merge commit `85c624cedb7b7243afbabd806a7c7cea0ec12f68`). It restores Energy, Hunger and Happiness plus the last manually selected window position through a main-process JSON store; autonomous roaming, transient behaviour and clock state are reconstructed. See `docs/phase-5-persistence-proposal.md` and `docs/development-roadmap.md`.
- Phase 6 packaging is implemented and Windows-CI verified. Use Electron Builder with the NSIS x64 target, ASAR and the stable user-data path. Keep physical desktop checks separate from hosted CI claims. See `docs/phase-6-packaging.md`.

## Interaction constraints
- Ordinary left-button dragging retains the six-CSS-pixel Euclidean threshold.
- Back-and-forth mouse-wheel or two-finger touchpad scrolling over Dash is a renderer-only petting gesture; it must never invoke native window dragging.
- Keep the personality status panel hidden unless Dash is hovered or keyboard-focused.
- Preserve normal click-to-yawn behaviour, pointer capture cleanup, and renderer teardown cleanup.
- Context-menu behaviour must not interfere with dragging or petting.
