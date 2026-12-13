# Phase 3.3: Custom context menu

## Supported actions

The custom menu contains only functionality already supported by the application:

- **Wake Dash** requests the existing persistent `idle` animation state when Dash is sleeping.
- **Let Dash Sleep** requests the existing persistent `sleep` animation state when Dash is idle.
- **Exit Dash** sends a fixed, payload-free request through the preload bridge. The Electron main process validates the trusted top-level application frame before calling `app.quit()`.

Wake and sleep actions are disabled when they are not valid for the current animation state. They are also unavailable while a one-shot animation such as yawn or stretch is playing. No About page, settings screen, or Phase 4/5 feature is implied.

## Opening and dismissal

- Right-clicking Dash opens the custom menu and prevents Chromium's default context menu.
- Enter, Space, the Context Menu key, and Shift+F10 open the menu when the character control has keyboard focus.
- Clicking outside the menu or on Dash dismisses it.
- Escape dismisses the menu and returns focus to Dash.
- Arrow Up/Down move between enabled items; Home/End move to the first/last enabled item; Enter and Space activate the focused item.
- Menu placement is clamped to the renderer viewport with an eight-pixel margin. The menu repositions if the window viewport changes.

## Interaction boundaries

The menu listens for the contextmenu event and document-level dismissal/keyboard events. It does not alter the Phase 3.1 pointer-drag state machine or the Phase 3.2 Shift + left-button petting state machine. Right-button presses do not start normal dragging; Shift petting remains renderer-only.

## Security

- The renderer calls only the fixed `window.dash.exitApp()` preload capability.
- Preload sends the fixed `dash:exit-app` channel without renderer-controlled arguments.
- Main validates the exact trusted top-level `app://dash/index.html` sender and rejects any unexpected arguments before invoking `app.quit()`.
- `contextIsolation`, sandboxing, disabled Node integration, the custom app origin, and restrictive CSP remain enabled.
- No dependency was added.

## Verification

Automated coverage is in `tests/context-menu.test.mjs`. The Windows workflow runs that focused test file, the full `npm test` suite, `npm audit`, `git diff --check`, and the Electron smoke harness. The smoke harness exercises right-click, viewport positioning, Escape, Shift+F10, arrow navigation, wake/sleep actions, outside-click dismissal, and the preload API surface.

CI cannot verify the menu's actual visual feel or pointer use on a user's physical desktop.


## Completion status

**Implemented and integrated.** PR #12 was squash-merged into `main` as commit `a8443665e51cd224c455f347d20ddf53f029fbaf`.

A follow-up test-only PR #13 added an explicit assertion that ordinary dragging still works without opening the menu. Final Windows CI run [49163367123](https://github.com/ENJ0Y-Labs/dash/actions/runs/49163367123) passed:
- Focused character interaction tests: 17 passed.
- Focused context menu tests: 18 passed.
- Focused desktop-action security tests: 3 passed.
- Full test suite: 68 passed, 0 failed.
- `npm audit`: 0 vulnerabilities.
- `git diff --check`: passed.
- Windows Electron smoke: 60 passed, 0 failed; four physical-desktop checks skipped.

No Phase 4 or Phase 5 behaviour was introduced.
