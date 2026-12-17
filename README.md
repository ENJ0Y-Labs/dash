# Dash

A sleepy anime-style desktop cat companion for Windows.

## Installation

Dash is packaged as a per-user Windows x64 NSIS installer. The first application release is version **0.1.0**. When published, download **Dash Setup 0.1.0.exe** from the [GitHub Releases page](https://github.com/ENJ0Y-Labs/dash/releases).

The installer creates Start Menu and desktop shortcuts. It does not enable automatic updates. Uninstalling Dash does not remove saved personality data.

## Project status

- Phases 1–5 are integrated, including autonomous personality behaviour and durable persistence.
- Phase 6 packages the existing Electron application without changing its renderer, preload, IPC, custom protocol or persistence architecture.

See [AGENTS.md](AGENTS.md) for development and security rules, [the development roadmap](docs/development-roadmap.md) for phase status, and [the Phase 6 packaging guide](docs/phase-6-packaging.md) for build, install, upgrade and release instructions.
