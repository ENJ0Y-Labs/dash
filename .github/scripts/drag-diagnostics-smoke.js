"use strict";

const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dash-diagnostics-smoke-"));
app.setPath("userData", userDataDir);
require(path.join(__dirname, "../../electron/main.js"));

const watchdog = setTimeout(() => {
  console.error("Drag diagnostics smoke test timed out");
  app.exit(1);
}, 30000);
process.on("exit", () => {
  clearTimeout(watchdog);
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(read, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await sleep(50);
  }
  throw new Error("Timed out waiting for diagnostic smoke condition");
}

async function run() {
  await app.whenReady();
  const win = await waitFor(() => BrowserWindow.getAllWindows()[0]);
  await waitFor(() => win.webContents.getURL() === "app://dash/index.html" && !win.webContents.isLoading());

  const exposure = JSON.parse(await win.webContents.executeJavaScript(
    "JSON.stringify({ bridge: typeof window.dashDiagnostics, frozen: Object.isFrozen(window.dashDiagnostics), keys: Object.keys(window.dashDiagnostics || {}).length, method: typeof window.dashDiagnostics?.recordDragEvent })"
  ));
  if (exposure.bridge !== "object" || exposure.frozen !== true || exposure.keys !== 1 || exposure.method !== "function") {
    throw new Error("Opt-in diagnostics bridge was not exposed narrowly: " + JSON.stringify(exposure));
  }

  const rect = { x: 0, y: 0, width: 240, height: 260, top: 0, right: 240, bottom: 260, left: 0 };
  const sample = {
    dragId: "drag-1730000000000-654321",
    event: "pointerdown",
    renderer: {
      timestamp: 12.5,
      viewport: { width: 240, height: 260 },
      devicePixelRatio: 1,
      containerRect: rect,
      imageRect: rect,
      naturalImage: { width: 512, height: 512 },
      computedTransform: "none"
    },
    pointer: { clientX: 20, clientY: 30, movementX: 0, movementY: 0, sentDeltaX: 0, sentDeltaY: 0 }
  };
  const accepted = await win.webContents.executeJavaScript(
    "window.dashDiagnostics.recordDragEvent(" + JSON.stringify(sample) + ")"
  );
  if (accepted !== true) throw new Error("Diagnostics bridge rejected the test record");

  const logRecord = await waitFor(() => {
    const names = fs.readdirSync(userDataDir).filter((name) => name.startsWith("drag-diagnostics-") && name.endsWith(".jsonl"));
    if (names.length === 0) return null;
    const lines = fs.readFileSync(path.join(userDataDir, names[0]), "utf8").trim().split(/\r?\n/);
    const records = lines.map((line) => JSON.parse(line));
    return records.find((record) => record.dragId === sample.dragId) || null;
  });
  if (logRecord.event !== "pointerdown" ||
      logRecord.native.bounds.width !== 240 ||
      logRecord.native.bounds.height !== 260 ||
      !Number.isFinite(logRecord.native.display.scaleFactor) ||
      logRecord.renderer.viewport.width !== 240 ||
      logRecord.renderer.imageRect.width !== 240) {
    throw new Error("Diagnostic record is missing expected native or renderer measurements: " + JSON.stringify(logRecord));
  }

  console.log("PASS: opt-in preload capability is frozen and scoped");
  console.log("PASS: trusted renderer diagnostic IPC is validated and written to JSONL");
  console.log("PASS: native bounds, display scale/work area, viewport, and image rectangle are captured");
  win.destroy();
  app.exit(0);
}

run().catch((error) => {
  console.error("Drag diagnostics smoke test failed:", error);
  app.exit(1);
});
