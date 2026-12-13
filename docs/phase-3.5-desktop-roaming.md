# Phase 3.5: Desktop roaming

## Scope

This phase adds autonomous horizontal movement on the primary display only. It does not add vertical movement, multi-monitor roaming, obstacle detection, AI behaviour, or new artwork.

## Walking assets and animation

The repository contains eight individual right-facing PNG frames:

- \`src/assets/dash/walking/walk_01.png\` through \`walk_08.png\`
- Each file is 352 × 352 pixels, 8-bit RGBA.
- Frames are played in numeric filename order at 120 ms per frame.
- The source files are used directly; no replacement artwork or external animation dependency is introduced.
- The renderer mirrors the character with a CSS custom property when travelling left.

The existing \`idle\`, \`sleep\`, \`yawn\`, and \`stretch\` definitions remain available. The context-menu Wake action enters the new persistent \`walk\` state. Yawn and stretch return to walking. The \`R\` key reverses travel while Dash is walking.

## Native movement

Electron's main process owns the native window movement. A dedicated controller uses elapsed time and one timeout at a time:

| Setting | Initial value |
| --- | ---: |
| Speed | 80 pixels/second |
| Window position update interval | 33 ms |
| Hidden interval after crossing an edge | 1,000 ms |

The controller reads only the primary display's work area. Its permitted horizontal window-left coordinate range is from one full window-width before the work-area left edge through the work-area right edge. The vertical coordinate is clamped to the usable work area, keeping the window clear of the taskbar.

When the whole window crosses the travel-direction edge, the controller moves it fully beyond the opposite edge and waits for the bounded hidden interval before re-entering. The renderer animation is paused while hidden.

## Interaction and lifecycle

- Sleep stops autonomous roaming.
- Wake starts walking from the appropriate side of the primary display.
- Yawn and stretch pause movement and resume it when walking returns.
- Native dragging pauses roaming in the main process. On release, roaming resumes only if the window remains on the primary display.
- Existing petting remains renderer-only.
- The context menu, click-to-yawn, and existing keyboard actions remain in place.
- Renderer and main-process timers are cleaned up during teardown.

## IPC security

The preload exposes only fixed roaming actions: start, set direction, stop, pause, resume, and a boolean visibility-change subscription. It does not expose Electron APIs, arbitrary IPC, or renderer-controlled coordinates.

The main process validates the exact trusted top-level \`app://dash/index.html\` sender, exact argument counts, and direction values (\`1\` or \`-1\`). Window coordinates are calculated and range-checked inside the main process. Existing drag IPC validation is unchanged. Electron context isolation, disabled Node integration, sandboxing, the custom origin, and CSP are preserved.

## Verification status

Automated unit tests cover elapsed-time movement, both wrap directions, full-window edge crossing, bounded hidden state, pause/resume, vertical work-area clamping, direction validation, trusted IPC senders, and renderer facing. The Windows smoke harness additionally checks the scoped bridge, rightward movement, pause, reversal, and stop.

**Approval is pending.** The focused tests, full test suite, dependency audit, whitespace check, and Windows CI smoke run must pass on the implementation branch. CI does not replace physical Windows verification of taskbar clearance, transparency, visual re-entry, and interaction feel.
