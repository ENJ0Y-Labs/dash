# Phase 5: Persistence proposal

## Status

**Implemented, verified and merged into `main` through PR #25 on 2026-12-17.** Merge commit: `85c624cedb7b7243afbabd806a7c7cea0ec12f68`. The design below records the delivered scope and architecture.

Phase Four has been integrated through [PR #23](https://github.com/ENJ0Y-Labs/dash/pull/23). This proposal follows the project roadmap's Phase 5 objective: Dash should remember its personality state after an application restart.

The implementation is deliberately limited to the existing personality values plus one existing user-controlled desktop preference:

- Energy
- Hunger
- Happiness
- Last manually selected window position

It does not add cloud sync, accounts, a database, settings storage, or packaging.

## 1. Goals and non-goals

### Goals

1. Restore the last successfully saved Energy, Hunger and Happiness values after Dash restarts.
2. Restore the last manually selected window position, clamped to a current display work area.
3. Keep all filesystem access in the Electron main process.
4. Expose only narrow, validated load/save operations through preload.
5. Preserve valid data across interrupted writes and recover from a damaged primary file.
6. Version the format and provide a controlled migration path.
7. Preserve the existing active-time model and Phase 4 behaviour.
8. Test storage logic independently of Electron, then verify an actual Windows restart.

### Non-goals

- No offline decay while Dash is closed.
- No persistence of autonomous roaming position, animation frame, current activity, temporary manual overrides, behaviour timers, or sleep ownership.
- No cloud or multi-device synchronization.
- No user accounts or personal profile data.
- No database or third-party persistence dependency.
- No installer, packaging, auto-update, or release work. Those remain Phase 6.

## 1A. Current architecture findings

The implementation review at the Phase 5 planning baseline found:

- The personality engine and coordinator currently live in the renderer. The coordinator creates the three default needs internally; it does not yet accept a restored initial state.
- The Electron main process already uses Node filesystem APIs for serving validated application assets. When opt-in drag diagnostics are enabled in an unpackaged development run, it also creates a JSONL diagnostic log under `app.getPath("userData")`. That diagnostic log is not personality persistence and must remain separate from the proposed state file.
- The existing preload bridge exposes narrowly scoped drag, roaming, power-state and timestamp capabilities. It exposes no filesystem API and must not gain one.
- The main process owns the active-time publisher and currently handles power-state cleanup and optional diagnostic-log queue flushing in its existing `before-quit` lifecycle. Persistence must be integrated into that lifecycle rather than registering a competing shutdown flow.
- The current BrowserWindow security baseline remains `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`, with the trusted `app://dash/index.html` renderer origin. Phase 5 must preserve those settings and the existing sender-validation rules.

These findings confirmed that Phase 5 needed a new, narrowly scoped persistence service, not an extension of an existing general-purpose storage layer.

## 1B. Implemented architecture (current branch)

The implementation now follows that boundary:

- `electron/personality-state-schema.cjs` defines the strict version-1 document contract.
- `electron/personality-persistence.cjs` owns local file loading, backup recovery, atomic replacement, serialized saves and shutdown flushing. It stores the three needs plus the last manually selected window position. The production directory is supplied only by the main process through `app.getPath("userData")`.
- `electron/personality-persistence-ipc.cjs` registers two fixed request/response channels and validates the trusted top-level renderer through the existing sender-validation function.
- `electron/preload.js` exposes only `loadPersonalityState()` and `savePersonalityState(snapshot)`; it does not expose filesystem access or paths.
- `electron/main.js` loads the service before creating the window, restores a saved position through the existing display-clamping helper, saves the main-process window coordinates when a trusted manual drag ends, and joins its flush to the existing idempotent `before-quit` lifecycle.
- `src/scripts/personality/personality-coordinator.mjs` accepts an optional validated initial state. The renderer loads before constructing the coordinator and saves only when one of the three need values changes.
- The existing scheduler and behaviour controller remain in place. Restart activity is reconstructed as sleeping with a fresh active monotonic timestamp. No closed-app time is applied.

Window position is the only additional user-facing state that warrants persistence: the user manually chooses it by dragging Dash. Always-on-top, taskbar visibility and window dimensions are fixed application configuration rather than user preferences. The durable application state in this phase is Energy, Hunger, Happiness, and the last manually selected window position. Position is captured only when a trusted manual drag ends; autonomous roaming coordinates are deliberately not saved. Startup clamps a saved position to the nearest current display work area. Unknown legacy schema data is not guessed or silently migrated; it is preserved for diagnosis. There is no previously deployed persistence schema to migrate. Future schema changes must add explicit, tested migration functions before older versions are accepted.

## 2. Proposed architecture

The Electron main process owns the persistence service and the file path.

Proposed module:

`electron/personality-persistence.cjs`

The service receives its file paths and filesystem implementation through constructor options so tests can use a controlled filesystem. In production, the path is rooted under `app.getPath("userData")`, for example:

`<userData>/personality-state.json`

A backup is stored beside it:

`<userData>/personality-state.backup.json`

The renderer must never receive a filesystem path or direct filesystem capability.

### Main-process responsibilities

- Load and validate the primary state file at startup.
- Use the saved manual window position when creating the BrowserWindow, clamped to the nearest current display work area.
- Attempt backup recovery when the primary file is missing or invalid.
- Keep the last valid state in main-process memory.
- Validate every state snapshot received from the renderer.
- Serialize personality and manual-position updates through one queue.
- Capture window coordinates from BrowserWindow in the main process only when a trusted manual drag ends; never accept coordinates from the renderer.
- Perform atomic file replacement and maintain a backup.
- Flush queued writes during orderly application shutdown.
- Log storage failures without crashing the application.

### Preload responsibilities

Add only two narrow capabilities to the existing `window.dash` bridge:

- `loadPersonalityState()`
- `savePersonalityState(snapshot)`

Both should use request/response IPC. The main process must validate the trusted top-level `app://dash/index.html` sender for each request. The save handler accepts a state snapshot only; it must never accept a caller-provided path, filename, or arbitrary filesystem operation.

The existing context isolation, sandbox, disabled renderer Node integration, custom application origin and restrictive CSP remain unchanged.

### Renderer responsibilities

The renderer requests the saved needs before constructing the personality coordinator. The main process independently restores the saved window position before showing the BrowserWindow. The coordinator then starts with the validated saved values and the current active monotonic timestamp.

The coordinator currently creates its state internally from fixed defaults. Phase 5 should add an optional `initialState` parameter and validate it with the existing `isValidPersonalityState` function. Invalid initial state must be rejected; it must not be silently clamped.

The renderer subscribes to coordinator changes and sends only the three personality values to the main process for saving. It does not decide where or how the file is written.

## 3. Persistence format

Use a small, versioned JSON document:

```json
{
  "schemaVersion": 1,
  "revision": 12,
  "savedAt": "2026-12-16T19:30:00.000Z",
  "state": {
    "energy": 80,
    "hunger": 20,
    "happiness": 70
  },
  "windowPosition": {
    "x": 140,
    "y": 160
  }
}
```

Field meanings:

| Field | Purpose |
|---|---|
| `schemaVersion` | Identifies the persisted format. |
| `revision` | Main-process monotonically increasing save revision. |
| `savedAt` | UTC diagnostic metadata for support and recovery. |
| `state` | The exact validated personality state. |
| `windowPosition` | Optional `null` or a main-process-validated `{ x, y }` pair for the last manual drag. Coordinates are safe integers bounded to a defensive desktop range. |

`savedAt` is metadata only. It must never be used to calculate personality decay or behaviour deadlines.

Validation rules:

- The root must be a plain record with the documented keys; `windowPosition` is optional for compatibility with early version-1 files.
- `schemaVersion` must be a supported positive integer.
- `revision` must be a non-negative safe integer.
- `savedAt` must be a valid UTC timestamp string.
- `state` must contain exactly Energy, Hunger and Happiness.
- Each need must be a finite number in the inclusive range 0 to 100.
- Unknown keys, accessors, malformed JSON, non-finite values and unsupported types are rejected.
- A future schema version must be preserved and must not be overwritten by an older application version.

The format intentionally excludes activity and sleep ownership. After restart, the coordinator starts in its existing initial sleeping activity with a new active monotonic timestamp. Autonomous roaming position is not saved; only the position chosen by a completed manual drag is retained. The saved needs are restored exactly, and time while the application was closed is not applied.

## 4. Save lifecycle

### Startup

1. Electron becomes ready and resolves the user-data directory.
2. The main process loads the primary file.
3. If the primary file is valid, it becomes the current state.
4. If the primary file is missing or invalid, the main process tries the backup.
5. If both are missing, the application uses the existing default state.
6. If the file uses a future schema version, preserve it and report that the current version cannot safely read or overwrite it.
7. The renderer requests the validated initial state through preload.
8. The renderer constructs the coordinator with that state and the current active timestamp.
9. The personality scheduler and behaviour controller start only after initialization succeeds.

The load path must distinguish a missing file from a corrupt file and an unsupported future version. Those cases must not all collapse into a generic parse failure.

### Normal saves

Subscribe to coordinator state changes. Save only when the three need values actually change; do not save on every animation frame or behaviour timer callback. The main process separately saves the final BrowserWindow coordinates when a trusted manual drag ends. Autonomous roaming never updates the saved position.

A short debounce may coalesce closely spaced changes, but the main process must serialize writes and expose a `flush()` operation. The save queue must not allow a slower earlier write to replace a newer revision.

If a save fails:

- Keep the last known-good file and in-memory state.
- Report the error.
- Do not enter an unbounded retry loop.
- Retry on a later state change or the orderly shutdown flush.

### Shutdown

The current main process already coordinates power-state cleanup and optional diagnostic-log flushing in `before-quit`. Persistence must join that lifecycle rather than introducing a competing shutdown handler.

Use one idempotent shutdown coordinator:

1. Stop accepting new renderer save requests.
2. Wait for the persistence write queue to settle.
3. Flush the latest accepted state.
4. Complete the existing diagnostic-log flush when enabled.
5. Continue application shutdown exactly once.

The main process should prevent the initial quit event while the flush is pending, then call `app.quit()` after completion. Repeated `before-quit` events must not start duplicate flushes.

Periodic saves and the serialized main-process queue protect against ordinary crashes between shutdown events. No application can guarantee a final save after power loss or forced process termination; the backup and atomic replacement reduce the risk of losing the last known-good state.

## 5. Atomic writes and backup recovery

All write operations remain in the main process.

Proposed write sequence:

1. Validate the complete snapshot before touching disk.
2. Assign the next main-process revision.
3. Serialize to a uniquely named temporary file in the same directory.
4. Open the temporary file exclusively, write the complete JSON, sync and close it.
5. Preserve the last known-good primary as the backup using a Windows-tested replacement sequence.
6. Rename the temporary file into the primary path.
7. Update the in-memory revision only after the replacement succeeds.
8. Clean up stale temporary files safely.

The replacement helper must be tested on Windows because file replacement and rename behaviour differs from POSIX systems. If primary replacement fails after moving the old file, restore the backup where possible. Never delete the only known-good copy to make a write succeed.

### Recovery order

1. Valid primary: load it.
2. Missing or invalid primary with valid backup: restore from backup and repair the primary.
3. Both missing: use defaults.
4. Both invalid: use defaults, preserve the damaged files for diagnosis, and report recovery.
5. Future schema version: preserve the unsupported file and disable writes that would overwrite it.

A malformed or partially written temporary file is never considered a valid save.

## 6. Versioning and migrations

Version 1 contains only the three existing personality needs.

Keep migration functions pure and ordered:

- `migrateV1ToV2(record)`
- `migrateV2ToV3(record)`

Only add a migration when a real schema change is required. Each migration must validate its input version, produce the exact next-version shape, and validate its output before the next step.

Rules:

- Never mutate the source file while attempting a migration.
- Write the migrated state to a new temporary file.
- Replace the primary only after the migrated result passes validation.
- Keep the previous valid file as backup until the new version is confirmed.
- Never downgrade a future schema version.
- Add one test fixture for every supported historical schema.

## 7. Test plan

### Pure format and validation tests

- Valid version 1 document.
- Exact numeric preservation, including fractional values.
- Missing, extra and wrongly typed fields.
- Need values below 0, above 100, NaN and Infinity.
- Invalid revision and timestamp metadata.
- Malformed JSON.
- Unsupported future schema.
- Each migration input and output.

### Persistence service tests

Use an injected fake filesystem and deterministic failure points.

- First run with no files returns defaults.
- Valid primary loads.
- Missing primary recovers from backup.
- Corrupt primary recovers from backup.
- Both corrupt files fall back to defaults without deleting evidence.
- Atomic write leaves the old valid state intact on failure.
- Failed rename restores or retains a known-good file.
- Temporary files are not loaded as state.
- Concurrent saves are serialized.
- Older revisions cannot overwrite newer accepted state.
- A failed write does not poison the queue permanently.
- Flush waits for all accepted writes.
- Future-version data is never overwritten.
- A manual-position update preserves the latest needs; a need update preserves the last manual position.

### IPC and security tests

- Only the trusted top-level application sender may load or save.
- Subframes and untrusted origins are rejected.
- Save payloads must match the exact schema.
- No path or filename is accepted from the renderer.
- Existing context isolation, sandbox and preload capability tests remain green.

### Runtime and Windows smoke tests

- Renderer waits for load before creating the coordinator.
- Restored values appear in the personality status view.
- The main process restores the saved manual window position and clamps it after display topology changes.
- A coordinator state change reaches the main process and is saved.
- Restarting Dash restores the saved values.
- Closed-app time does not change the restored needs.
- Corrupt-primary/valid-backup recovery works.
- A save failure is reported without crashing the app.
- Orderly shutdown flushes pending state.
- Existing behaviour, roaming, power-state and Electron security tests remain green.

## 8. Implementation stages

| Stage | Deliverable | Required test before proceeding |
|---|---|---|
| 1. Schema contract | Version 1 record validator and fixtures | Pure schema and boundary tests |
| 2. Storage service | Main-process load/save, atomic replace and backup | Fake-filesystem recovery and failure tests |
| 3. IPC bridge | Narrow preload load/save requests and trusted sender validation | IPC security tests |
| 4. Coordinator initialization | Validated optional initial state | Coordinator initialization tests |
| 5. Renderer bootstrap | Async load before scheduler/behaviour startup | Runtime initialization tests |
| 6. Autosave and shutdown | Serialized saves, flush and unified shutdown handling | Queue, shutdown and failure tests |
| 7. Recovery and migration | Version migrations and future-version protection | Migration and corruption matrix |
| 8. Final verification | Windows restart smoke and regression suite | Full CI and actual restart verification |

Do not combine the storage service, IPC, renderer bootstrap and shutdown changes into one unreviewable implementation step.

## 9. Acceptance criteria

Phase 5 is complete only when:

- A normal close/restart restores the last successfully saved Energy, Hunger and Happiness values.
- A completed manual drag survives restart; autonomous roaming movement does not overwrite that preference.
- Restored coordinates are clamped to a current display work area.
- Values remain within the existing 0–100 validation contract.
- Closed-app time does not cause offline decay.
- Main process exclusively owns filesystem access.
- Renderer cannot select paths or invoke arbitrary file operations.
- A failed or interrupted write does not destroy the last known-good state.
- Corrupt-primary and backup recovery are covered by tests.
- Future schema versions are not overwritten.
- Shutdown flushes accepted saves without duplicate quit handling.
- Full regression, dependency audit, whitespace checks and Windows restart smoke pass.

## 10. Approval and remaining verification

The user approved Phase 5 implementation on 2026-12-17. Implementation is isolated on `feature/phase-5-persistence`; `main` has not been modified directly. Full `npm test` (286 tests), `npm audit` (zero vulnerabilities), `git diff --check`, and the Windows Electron smoke workflow (85 passed) have succeeded on PR #25. The PR review found no blocking issues. PR #25 was merged into `main` on 2026-12-17. Phase 5 is complete; Phase 6 packaging remains the next roadmap phase.
