# Temporary drag diagnostics (development only)

Diagnostics are temporary and disabled by default. They are available only in an unpackaged development run when DASH_ENABLE_DRAG_DIAGNOSTICS=1 is set before launching Electron. Packaged builds do not register the diagnostic IPC handler or expose window.dashDiagnostics.

## Capture a real drag on Windows

1. Open PowerShell in the Dash repository.
2. Check out the corrective branch and install the already-declared dependencies:
   git checkout fix/phase-3.1-stable-dpi-drag
   npm ci
3. Start Dash with diagnostics enabled:
   $env:DASH_ENABLE_DRAG_DIAGNOSTICS = "1"
   npm run dev
4. Keep the PowerShell window open. At startup, Dash prints the full path to the JSON Lines log file.
5. Test slow and quick drags on the same display. Repeat at 100%, 125%, and 150% Windows scaling if available. If another monitor is available, repeat across the display boundary.
6. Close Dash normally. Open the printed .jsonl file and attach it to the investigation.

Each line is one measurement. Match records by dragId. The event sequence is pointerdown, drag-start, repeated before-move / after-move pairs, then pointerup (or cancellation). Renderer samples retain client coordinates and browser movement values, but no relative delta is sent to the main process. The main process records the absolute cursor screen point and native window measurements when each diagnostic message arrives.

The log contains:
- Native BrowserWindow bounds, content bounds, and (on Windows) the physical-pixel rectangle converted from DIP.
- The configured logical size and current absolute cursor position in DIP.
- Renderer viewport width and height, devicePixelRatio, #app and character image rectangles, natural image dimensions, and computed CSS transform.
- Pointer client coordinates, browser movement values, and whether a lifecycle move request was sent.
- Matching display ID, scale factor, display bounds, and work area.

The 240x260 constructor dimensions are the authoritative logical client/window dimensions. The earlier 240x263 reading occurred before the thick Windows resize frame was explicitly disabled; compare the new outer bounds, content bounds and physical rectangle to verify the three-pixel discrepancy is gone.

To stop collecting diagnostics, close Dash and run it normally without setting DASH_ENABLE_DRAG_DIAGNOSTICS. The diagnostics file is not written in that mode. Keep this instrumentation until physical regression verification is complete; its removal must be a separate approved change.
