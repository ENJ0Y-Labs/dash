# Dash - Agent Instructions

## Project goal
Build a lightweight Windows desktop companion featuring Dash, a sleepy anime-style cat based on the character reference in `docs/assets/`.

## Working rules
- Read this file before making changes.
- Keep the first release small, offline-first, and understandable.
- Work in small phases; do not implement future features without approval.
- Explain the plan before editing and summarize changed files afterward.
- Run the relevant checks after every implementation phase.
- Do not add dependencies without explaining why.
- Preserve the cat's recognizable white, brown, orange, and dark markings and striped tail.
- Keep generated sprites separate from the original design reference.

## Architecture and security
- Electron main process owns native window lifecycle and desktop integration.
- Renderer owns UI, appearance, and animation.
- Use a preload bridge for narrowly scoped IPC.
- Keep `contextIsolation: true` and `nodeIntegration: false`.
- Never expose unrestricted Node.js APIs to the renderer.
- Validate IPC inputs in the main process.

## Current scope
Repository scaffold only. Do not implement pet behaviour until the user approves Phase 1.
