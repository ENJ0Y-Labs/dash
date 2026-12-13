# Temporary drag diagnostics (development only)

Diagnostics are temporary and disabled by default. They are available only in an unpackaged development run when DASH_ENABLE_DRAG_DIAGNOSTICS=1 is set before launching Electron. Packaged builds do not register the diagnostic IPC handler or expose window.dashDiagnostics.

## Capture a real drag on Windows

1. Open PowerShell in the Dash repository.
2. Check out the diagnostic branch and install the already-declared dependencies if needed:
   git checkout feature/phase-3.1-drag-diagnostics
   npm ci
3. Start Dash with diagnostics enabled:
   $env:DASH_ENABLE_DRAG_DIAGNOSTICS = "1"
   npm run dev
4. Keep the PowerShell window open. At startup, Dash prints the full path to the JSON Lines log file.
5. Drag Dash slowly on one display, then repeat with a quicker drag. If another monitor is available, repeat on it and across the display boundary. Release the pointer after each drag.
6. Close Dash normally. Open the printed .jsonl file in VS Code or Notepad and attach it to the investigation.

Each line is one measurement. Match records by dragId. The event sequence is pointerdown, drag-start, repeated before-move / after-move pairs, then pointerup (or cancellation). before-move is recorded before the existing movement IPC; after-move is recorded after that IPC was sent. The main process records native window bounds and display information when each diagnostic message arrives.

The log contains:
- Native BrowserWindow x, y, width, and height.
- Renderer viewport width and height, devicePixelRatio, #app rectangle, character image rectangle, natural image dimensions, and computed CSS transform.
- Pointer client coordinates, browser movement values, and the exact requested movement delta sent through the existing drag bridge.
- Matching display ID, scale factor, display bounds, and work area.

To stop collecting diagnostics, close Dash and run it normally without setting DASH_ENABLE_DRAG_DIAGNOSTICS. The diagnostics file is not written in that mode. This feature is not intended for packaged builds.
