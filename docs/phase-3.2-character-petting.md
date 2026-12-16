# Phase 3.2: Character petting gesture

## Gesture

Petting uses a deliberate back-and-forth scroll gesture while the pointer is over
Dash. It supports a physical mouse wheel and two-finger touchpad scrolling. The
gesture is renderer-only: it does not call the native window-drag bridge or
change the animation controller.

A successful gesture adds the `is-petted` CSS class and emits exactly one
successful-petting action. The short 360 ms response uses the existing character
image and CSS transforms; it does not load new artwork or repurpose the yawn,
sleep, or stretch sequences.

Control-wheel gestures are ignored so browser zoom is never interpreted as petting.
Scroll input is consumed only while the pointer is over Dash.

## Gesture thresholds

Wheel deltas are normalized from pixel, line, or page units before applying the
thresholds. Horizontal or vertical scrolling may be used; the dominant axis for
the gesture is selected.

| Threshold | Value | Purpose |
| --- | ---: | --- |
| Outward travel | 18 normalized units | Require a noticeable first scroll direction. |
| Reversal travel | 12 normalized units | Require deliberate scrolling back in the opposite direction. |
| Total path length | 36 normalized units | Reject a short twitch that happens to cross the other thresholds. |

Ordinary left-button dragging retains exactly the existing 6 CSS-pixel Euclidean
pointer threshold. It remains independent from wheel-based petting and continues
to use the native window-drag bridge only after that threshold is crossed.

## State and cleanup

Wheel petting tracks one axis, the initial direction, outward travel, reversal
travel and total path length. A successful gesture resets its accumulator so a
later deliberate gesture can trigger another petting response.

The existing pointer interaction retains its `drag-pending` and `dragging`
states. Pointer cancellation, lost pointer capture and renderer teardown preserve
their existing cleanup behaviour. Renderer teardown also removes the wheel
listener and clears any temporary petting response.

## Acceptance status

The original Shift + left-button petting gesture has been replaced by mouse-wheel
and two-finger touchpad scrolling as a usability correction. Automated tests cover
vertical mouse-wheel petting, horizontal touchpad-style petting, incomplete
gestures, control-wheel rejection, exactly-once action emission, and teardown.
Physical mouse and touchpad behaviour still requires verification on the user's
Windows desktop.