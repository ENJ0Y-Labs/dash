# Phase 3.2: Character petting gesture

## Gesture

Petting uses Shift + left mouse button. The pointer must begin on the character and
complete a deliberate back-and-forth stroke. Petting is renderer-only: it does not
call the native window-drag bridge or change the animation controller.

A successful stroke adds the `is-petted` CSS class. The short 360 ms response uses
the existing character image and CSS transforms; it does not load new artwork or
repurpose the yawn, sleep, or stretch sequences.

## Gesture thresholds

All distances are CSS pixels, independent of physical display pixel density.

| Threshold | Value | Purpose |
| --- | ---: | --- |
| Axis lock | 6 px | Ignore tiny initial pointer noise before choosing horizontal or vertical travel. |
| Outward travel | 18 px | Require a noticeable first stroke away from the starting point. |
| Reversal travel | 12 px | Require deliberate movement back toward the starting point. |
| Total path length | 36 px | Reject a short twitch that happens to cross the other thresholds. |

The ordinary Phase 3.1 drag threshold remains exactly 6 CSS pixels of Euclidean
pointer displacement. It is evaluated only for a normal left-button gesture.
A Shift + left mouse gesture enters the petting state machine and can never fall
through into native window dragging, including when Shift is released mid-stroke.

These are explicit starting thresholds, not universal constants. They can be
adjusted after physical-device testing. Automated tests cover the six-pixel drag
boundary, a qualifying petting stroke, an under-threshold stroke, Shift release,
pointer cancellation, lost pointer capture, and renderer teardown.

## State and cleanup

The pointer interaction uses explicit states: `drag-pending`, `dragging`,
`petting-pending`, `petting-stroking`, `petting-completed`, and
`petting-cancelled`.

Pointer release finishes the active gesture. Pointer cancellation and lost pointer
capture discard an unfinished gesture. Renderer teardown ends any active native
drag, releases pointer capture when possible, removes interaction listeners, and
clears temporary CSS classes.


## Acceptance status

**Complete.** The user explicitly accepted the physical Phase 3.2 verification gate on 2026-12-13. This is recorded as user acceptance; it is not a claim that automated CI measured physical 125%/150% scaling or mixed-DPI multi-monitor behaviour.

The implementation was inspected on the Phase 3.2 branch. Windows CI run [49153413413](https://github.com/ENJ0Y-Labs/dash/actions/runs/49153413413) completed successfully with 55 passed, 0 failed, and four checks skipped because they require a physical desktop. The run included focused interaction tests, the full Node test suite, `npm audit`, `git diff --check`, and Windows Electron smoke tests.
