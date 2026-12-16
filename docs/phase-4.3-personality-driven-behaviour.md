# Phase 4.3: Autonomous personality behaviour

## Status

Implementation and automated verification complete. Integration is tracked by [PR #23](https://github.com/ENJ0Y-Labs/dash/pull/23).

- Feature branch: `feature/phase-4.3-personality-driven-behaviour`
- Verified implementation commit: `d6da4b0d94c38862e59c0a92e5592ce8e12ad3f4`
- Windows workflow: [49885386526](https://github.com/ENJ0Y-Labs/dash/actions/runs/49885386526)

## Delivered behaviour

The new `personality-behaviour-controller.mjs` coordinates the existing pure behaviour policy, personality coordinator, animation controller and roaming controller.

It implements:

- Autonomous walking after 180 seconds of eligible idle time.
- Ordinary autonomous walking stop conditions, with a 60-second minimum duration.
- Critical rest at Energy 25 or below, which may interrupt ordinary walking duration.
- Automatic waking at Energy 65 or above, but only when sleep is behaviour-owned.
- Manual activity precedence for 120 seconds, refreshed by repeated deliberate activity.
- Sleep ownership values of `null`, `manual` and `behaviour`.
- One-shot animation protection, a single behaviour deadline timer, suspend/resume and idempotent teardown.
- Failure recovery and stale asynchronous roaming response rejection.

The pure policy remains the source of behavioural thresholds and decisions. The controller does not duplicate Energy, Hunger or Happiness calculations.

All behaviour deadlines use the existing main-process active monotonic timestamp. No `Date.now()` timing was introduced. The existing power-state handler restores the personality scheduler before resuming behaviour decisions, and suspended time is excluded by the active clock.

## Manual activity classification

The renderer reports deliberate actions to the behaviour controller:

- Ordinary character clicks.
- Successful petting, not unsuccessful Shift-click attempts.
- Dragging after the existing drag threshold is crossed.
- Deliberate keyboard animation commands.
- Context-menu wake and sleep commands.
- Feeding.

Passive hover is not treated as deliberate activity. Hover remains a movement/animation pause reason only.

## Animation and roaming integration

The animation controller exposes its existing one-shot state through read-only `isPlayingOneShot()`; no duplicate animation state or event system was added.

Roaming startup now uses `ipcRenderer.invoke` and a narrow `ipcMain.handle` request/response channel. The main process retains trusted top-level sender, exact origin and direction validation. The renderer marks roaming as started only after a positive acknowledgement.

A failed native start is rolled back, reported, and returned to a safe idle state. Generation checks discard stale responses. Pause reasons received while startup is pending are applied after acknowledgement, preventing hover or one-shot transitions from racing native startup.

Existing context isolation, sandboxing, disabled renderer Node integration, preload capability scope, custom `app://dash/` origin and CSP were preserved.

## Automated verification

Windows workflow [49885386526](https://github.com/ENJ0Y-Labs/dash/actions/runs/49885386526) completed successfully on the implementation commit.

| Verification | Result |
|---|---:|
| Focused personality policy/controller/runtime tests | 38 passed |
| Focused coordinator and power-state tests | 45 passed |
| Focused character interaction tests | 29 passed |
| Focused context-menu tests | 22 passed |
| Focused desktop-action security tests | 3 passed |
| Focused roaming and IPC security tests | 27 passed |
| Focused personality status/runtime tests | 9 passed |
| Full `npm test` suite | 245 passed, 0 failed |
| `npm audit` | 0 vulnerabilities |
| `git diff --check` | Passed |
| Windows Electron smoke | 66 passed, 0 failed, 0 known gaps |
| Leftover Electron processes | 0 |

The runtime integration test composes the production coordinator, animation controller, activity mapping and behaviour controller. The Windows Electron smoke test also launches the actual renderer entry point and verifies that both animation and behaviour controllers initialize, then exercises wake, walk, sleep and acknowledged native roaming.

## Security review

- No unrestricted IPC or Node.js API was exposed to the renderer.
- The roaming start request validates the trusted top-level `app://dash/index.html` sender and allowed direction in the main process.
- Only the existing narrow preload bridge exposes the start capability.
- The main process owns native window roaming.
- Failed startup attempts stop partially started native roaming.
- No dependency was added.
- No Electron security preference or CSP restriction was weakened.

## Physical Windows checks still outstanding

CI cannot verify actual desktop compositing or the user's monitor/taskbar configuration. These checks remain for the user's physical Windows PC:

- Taskbar visibility / `skipTaskbar`.
- OS transparency compositing.
- Always-on-top behaviour over other applications.
- Placement relative to the physical monitor, taskbar and DPI scaling.

The successful smoke workflow does not claim these physical checks passed.

## Scope boundary

Phase 4.3 does not add persistence, offline decay, new personality attributes, AI/ML, packaging or release functionality. Phase 5 remains a separate roadmap phase and was not implemented here.
