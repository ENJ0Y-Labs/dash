# Phase 3.5: Desktop roaming

## Scope

This phase adds autonomous horizontal movement on the primary display only. It does not add vertical movement, multi-monitor roaming, obstacle detection, AI behaviour, or new artwork.

## Walking assets and animation

The repository contains eight individual right-facing PNG frames:

- `src/assets/dash/walking/walk_01.png` through `walk_08.png`
- Each file is 352 × 352 pixels, 8-bit RGBA.
- Frames are played in numeric filename order at 120 ms per frame.
- The source files are used directly; no replacement artwork or external animation dependency is introduced.
- The renderer mirrors the character with a CSS custom property when travelling left.

The initial state is sleeping. Clicking Dash while asleep plays Yawn → Wake Stretch → Idle. It does not automatically start walking. Clicking while idle starts walking from the current native window position; clicking while walking returns Dash to idle. Going to sleep plays Stretch → Sleep, including the context-menu action and the Z shortcut. Manual stretch returns to idle. The R key reverses travel while Dash is walking.

## Native movement

Electron's main process owns native window movement. A dedicated controller uses elapsed time and one timeout at a time:

| Setting | Initial value |
| --- | ---: |
| Speed | 80 pixels/second |
| Window position update interval | 33 ms |
| Hidden interval after crossing an edge | 1,000 ms |

The controller reads only the primary display's work area. Its permitted horizontal window-left coordinate range is from one full window-width before the work-area left edge through the work-area right edge. The vertical coordinate is clamped to the usable work area, keeping the window clear of the taskbar.

When the whole window crosses the travel-direction edge, the controller moves it fully beyond the opposite edge and waits for the bounded hidden interval before re-entering. The renderer animation is paused while hidden.

## Interaction and lifecycle

- Sleeping Dash remains stationary until clicked or explicitly woken.
- Waking plays Yawn → Wake Stretch → Idle.
- Clicking while idle starts walking at the current native position; it does not reset horizontal position.
- Clicking while walking returns Dash to idle.
- Sleep plays Stretch → Sleep.
- Walking animation and native movement pause during animation transitions, pointer hover, and native dragging.
- Hover and drag pause reasons are independent. Releasing one does not resume movement while another remains active.
- Drag release resumes from the exact dropped native position and preserves direction.
- Reversing direction changes travel without relocating the window.
- Existing petting remains renderer-only.
- Renderer and main-process timers are cleaned up during teardown.

## IPC security

The preload exposes only fixed roaming actions: start, set direction, stop, pause, resume, and a boolean visibility-change subscription. It does not expose Electron APIs, arbitrary IPC, or renderer-controlled coordinates.

The main process validates the exact trusted top-level `app://dash/index.html` sender, exact argument counts, and direction values (`1` or `-1`). Renderer pause reasons are restricted to `animation` and `hover`; native drag pause remains main-process-owned. Window coordinates are calculated and range-checked inside the main process. Electron context isolation, disabled Node integration, sandboxing, the custom origin, and CSP are preserved.

## Verification

Automated coverage includes elapsed-time movement, both wrap directions, full-window edge crossing, bounded hidden state, pause/resume, independent pause reasons, exact drag-release position, vertical work-area clamping, direction validation, trusted IPC senders, and renderer facing. The Windows smoke harness verifies startup state, wake/sleep actions, walking activation, scoped bridge capabilities, rightward movement, hover pause/resume, pause, reversal, and stop.

The user has physically verified on the target Windows desktop:
- Window transparency.
- Taskbar exclusion.
- Always-on-top behaviour while switching applications.
- DPI scaling and positioning.
- Left-to-right roaming and screen-edge wrapping.
- Idle, walking, stretching, and sleeping animations.
- Wake and sleep sequences.

The latest recorded Windows CI run passed all 103 unit tests and all 66 executed smoke checks, with four environment-dependent checks intentionally skipped in CI. Dependency audit reported zero vulnerabilities and the whitespace check passed. The four skipped CI checks were covered by the user's physical verification above.
