# Phase 6: Windows packaging and release

## Release identity

- Application version: **0.1.0**
- Proposed Git tag: **v0.1.0**
- Product name: **Dash**
- npm package name: `dash-desktop-pet` (kept stable)
- Application ID: `com.enj0ylabs.dash`
- Target: Windows x64, per-user NSIS installer
- Installer filename: `Dash Setup 0.1.0.exe`
- Packaging: Electron Builder with ASAR
- Automatic updates: disabled
- Uninstall data deletion: disabled

Development phase numbers are not application versions. Historical tags such as `phase-2-complete`, `phase-3-complete`, `phase-3.5-complete`, `phase-4-completed` and `phash-1-complete` are milestone tags, not SemVer releases. The repository had no GitHub Releases when Phase 6 began. Preserve the milestone tags; the first application release uses `v0.1.0`.

## Semantic versioning policy

Use MAJOR.MINOR.PATCH:

- PATCH: backward-compatible bug fixes and packaging corrections.
- MINOR: backward-compatible user-facing features.
- MAJOR: incompatible behaviour, data-format or public integration changes.

Keep `package.json`, `package-lock.json`, installer metadata, Git tag and GitHub Release versions synchronized. Do not increment the application version merely because a development phase starts. Tag a release only after the corresponding main-branch commit has passed the required checks and the release artifact is ready.

## Install

Run `Dash Setup 0.1.0.exe` and follow the NSIS wizard. The default is a per-user installation under `%LOCALAPPDATA%\Programs\Dash`. The installer offers a custom install directory and creates Start Menu and desktop shortcuts. Administrator elevation and per-machine installation are not required.

Windows may display an unknown-publisher or SmartScreen warning until the executable is signed with a trusted code-signing certificate. The current pipeline does not claim code signing.

## Uninstall and user data

Uninstall Dash from Windows Settings or the Start Menu uninstall entry. The installer is configured with `deleteAppDataOnUninstall: false`; uninstalling the program does not remove saved personality data.

The previous Electron package name was `dash-desktop-pet`. Before branding the executable as Dash, the main process explicitly fixes Electron's user-data path to:

```text
%APPDATA%\dash-desktop-pet
```

This preserves Phase 5's existing `personality-state.json` and `personality-state.backup.json` files. Do not rename, delete or overwrite these files as part of packaging. Backup recovery, schema validation, atomic replacement and shutdown flushing remain owned by the existing persistence service.

## Upgrade behaviour

The NSIS installer uses the stable application ID and product name so subsequent builds install over the existing per-user application. Saved data is outside the installation directory and is not removed by upgrades or uninstall.

Windows CI installs 0.1.0, writes controlled test values and a manual window position into the disposable Windows runner's real roaming profile, verifies restoration after a fresh process, then installs a test-only 0.1.1 build over 0.1.0 and verifies the same values again. The 0.1.1 fixture is not published as a release.

## Build from source

Requirements: Windows x64, Node.js 22.12 or later, npm and PowerShell 7.

```powershell
npm ci
Push-Location tools/packaging
npm ci
Pop-Location
npm test
npm audit
Push-Location tools/packaging
npm audit
Pop-Location
git diff --check
./scripts/windows/create-icon.ps1
npm run build:win
```

The packaging toolchain has its own `tools/packaging/package.json` and committed lockfile. Electron Builder 26.18.1 is installed and audited from its own project directory using `Push-Location tools/packaging`, `npm ci` and `npm audit`, then invoked from the dedicated local toolchain. The toolchain explicitly overrides vulnerable transitive versions of glob, minimatch, semver and tar to patched releases. This keeps build-time dependencies separate from the application dependency lockfile. The resulting installer is written to `dist/Dash Setup 0.1.0.exe`. Build output directories are ignored by Git.

The icon-generation script fits the approved `docs/assets/dash-character-reference.png` artwork onto a transparent square canvas. It does not redraw or retouch the character. The generated `build/icon.ico` is a build input and is not a replacement for the original reference or animation assets.

## Packaged-runtime verification

The Windows workflow runs the existing focused regression tests, full test suite, dependency audit, whitespace check and Electron development smoke test. It then builds the installer, installs it into the disposable Windows runner's real roaming profile, and connects to the installed renderer through Chromium's local DevTools Protocol.

The packaged-runtime check verifies the renderer, character asset, `app://dash/` protocol, CSP, frozen preload bridge, absence of Node.js globals, persistence writes, fresh-process restoration of Energy/Hunger/Happiness, and restoration of the manually selected window position. It verifies clean shutdown and no remaining app/renderer processes. It then installs a test-only 0.1.1 build over 0.1.0 and repeats the persistence checks.

The installer is uploaded as a Windows workflow artifact. A green CI run does not prove OS-level transparency compositing, taskbar exclusion, always-on-top behaviour across real application focus changes, or placement across the user's monitors and DPI settings.

## Release procedure

The `.github/workflows/release.yml` workflow handles the first release after the Phase 6 pull request is merged. It runs only after the Windows packaging workflow succeeds on a `main` push. It downloads the installer artifact from that exact successful run, creates the annotated `v0.1.0` tag on the verified main commit, publishes the GitHub Release with `Dash Setup 0.1.0.exe`, records the SHA-256 and file size, and deletes only the merged Phase 6 feature branch.

Before merging, confirm the PR checks are green and inspect the complete diff. The release workflow independently gates publication on the successful post-merge Windows run. If release creation fails, the workflow reports failure and leaves the feature branch in place unless the release and asset were successfully verified.

Do not publish a release from a feature branch. Do not claim a signed installer unless code signing has actually been configured and verified.

## Verification record

Verified on the Phase 6 pull-request head `68ab632088a271cd7c900156b448d45978517d22` by [Windows workflow run #330](https://github.com/ENJ0Y-Labs/dash/actions/runs/50011464594):

- `npm ci`: passed.
- Focused regression suites: passed.
- Full `npm test`: **292 passed, 0 failed**.
- Root dependency audit: **0 vulnerabilities**.
- Isolated packaging-toolchain install and audit: **0 vulnerabilities**.
- `git diff --check`: passed.
- Existing Windows Electron smoke: **85 passed, 0 failed, 0 known gaps, 4 physical-desktop skips, 5 informational**.
- Packaged-runtime verification: **55 assertions passed**. Installer install, launch, renderer and ASAR asset loading, preload bridge, restrictive CSP, persistence write, fresh-process restart, manual window-position restoration, 0.1.0-to-0.1.1 upgrade, uninstall data retention and process cleanup all passed.
- Installer: `Dash Setup 0.1.0.exe`, **126,564,196 bytes**.
- Workflow artifact: [dash-windows-package](https://github.com/ENJ0Y-Labs/dash/actions/runs/50011464594/artifacts/17095447370), **126,898,566 bytes** (ZIP containing installer and test outputs).
- Installer is unsigned; Electron Builder explicitly skipped code signing because no certificate is configured.

The workflow ran on the disposable Windows runner and used its real `%APPDATA%\dash-desktop-pet` roaming profile to verify the product's legacy path. The test did not alter a user's personal Windows profile. The post-merge release workflow creates `v0.1.0` on the verified `main` commit and publishes the installer. The exact final `main` SHA and release URL are recorded in the delivery report.

### Physical Windows checks still requiring human observation

- Actual transparency compositing against the desktop.
- Taskbar visibility / `skipTaskbar`.
- Always-on-top across focus changes to other applications.
- DPI scaling, multi-monitor placement and taskbar work-area behaviour.
- Dragging and touchpad/mouse petting on the user's actual Windows setup.

GitHub normalizes release-asset filenames containing spaces to periods. The Windows workflow artifact contains the exact file `Dash Setup 0.1.0.exe`; the GitHub Release uses the normalized asset filename with the display label `Dash Setup 0.1.0.exe`. This is a GitHub platform limitation, not a change to the installer binary.
