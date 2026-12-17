"use strict";

// CI smoke-test harness. Run as Electron's main script:
//   electron .github/scripts/smoke-main.js --user-data-dir=<dir>
//
// It loads the real electron/main.js unmodified, then inspects the window it
// creates from inside the main process and writes primary-results.json.
// It is test tooling only and is not part of the shipped app.

const { app, BrowserWindow, screen, desktopCapturer } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "../..");
const outDir = process.env.DASH_SMOKE_OUT;
if (!outDir) {
  console.error("DASH_SMOKE_OUT is required");
  process.exit(2);
}
const runLabel = process.env.DASH_SMOKE_RESTART === "1" ? "restart" : "primary";
const resultsFile = path.join(outDir, runLabel + "-results.json");
const readyFile = path.join(outDir, runLabel + "-ready");

const EXPECTED = { width: 240, height: 260, margin: 24, positionTolerance: 2 };

const checks = [];
let secondInstanceCount = 0;
let windowAllClosedSeen = false;
const rendererConsoleErrors = [];

function record(id, name, status, detail = "") {
  checks.push({ id, name, status, detail: String(detail) });
  console.log(`[smoke] ${status.padEnd(5)} ${id} - ${name}${detail ? ` (${detail})` : ""}`);
  // Flush after every check so a hang later (for example a shutdown that never
  // completes) cannot lose the results gathered so far.
  try {
    writeResults();
  } catch {
    /* results are best effort until the final write */
  }
}

function check(id, name, condition, detail = "") {
  record(id, name, condition ? "PASS" : "FAIL", detail);
  return Boolean(condition);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pathToFileUrl = (p) => require("node:url").pathToFileURL(p).href;

async function waitFor(fn, timeoutMs, stepMs = 100) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(stepMs);
  }
  return null;
}

function writeResults(extra = {}) {
  let display = null;
  try {
    const primary = screen.getPrimaryDisplay();
    display = { bounds: primary.bounds, workArea: primary.workArea, scaleFactor: primary.scaleFactor };
  } catch {
    /* screen is unavailable before the app is ready */
  }
  const meta = {
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    display,
    ...extra
  };
  fs.writeFileSync(resultsFile, JSON.stringify({ meta, checks }, null, 2));
}

// Register before loading the app: the app's own 'window-all-closed' handler
// calls app.quit(), which can emit 'quit' synchronously, so ours must run first.
app.on("second-instance", () => {
  secondInstanceCount += 1;
});
app.on("window-all-closed", () => {
  windowAllClosedSeen = true;
});

// Capture renderer console errors before the real app creates its window.
app.on("web-contents-created", (_event, contents) => {
  contents.on("console-message", (details) => {
    if (details.level === "error") {
      rendererConsoleErrors.push({
        message: details.message,
        sourceId: details.sourceId,
        lineNumber: details.lineNumber
      });
    }
  });
});

// Load the real application entry point.
require(path.join(repoRoot, "electron/main.js"));
app.on("quit", (_event, exitCode) => {
  // The real app quits from its own 'window-all-closed' handler, so the event
  // has already fired by the time we get here; record it before writing results.
  check("window-all-closed", "'window-all-closed' fired after the window closed", windowAllClosedSeen);
  record("app-quit", "App 'quit' event fired with exit code 0", exitCode === 0 ? "PASS" : "FAIL", `exitCode=${exitCode}`);
  writeResults({ quitExitCode: exitCode });
});

// Safety net so a hang can never stall CI.
setTimeout(() => {
  record("watchdog", "Harness finished before its time limit", "FAIL", "timed out after 120s");
  writeResults();
  app.exit(2);
}, 120000);

async function run() {
  await app.whenReady();

  const expectPlatform = process.env.DASH_EXPECT_PLATFORM;
  if (expectPlatform) {
    check("platform", `Running on ${expectPlatform}`, process.platform === expectPlatform, `process.platform=${process.platform}`);
  } else {
    record("platform", "Platform recorded", "INFO", process.platform);
  }
  record("versions", "Runtime versions", "INFO", `electron ${process.versions.electron}, chrome ${process.versions.chrome}, node ${process.versions.node}`);

  // ---- Startup and window creation ----
  const win = await waitFor(() => BrowserWindow.getAllWindows()[0], 20000);
  if (!check("window-created", "A BrowserWindow is created at startup", win)) {
    throw new Error("No window was created");
  }
  check("window-count", "Exactly one window exists", BrowserWindow.getAllWindows().length === 1, `count=${BrowserWindow.getAllWindows().length}`);

  const loaded = await waitFor(() => !win.webContents.isLoading(), 20000);
  check("page-loaded", "Local page finished loading", loaded);

  const visible = await waitFor(() => win.isVisible(), 20000);
  check("window-visible", "Window becomes visible after first paint", visible);
  const initialWindowBounds = win.getBounds();

  // The renderer is image-only, so body.innerText is intentionally empty.
  // Verify the actual character asset instead of looking for placeholder text.
  const pageInfo = await win.webContents.executeJavaScript(
    `JSON.stringify((() => {
      const image = document.querySelector("#app .pet-image");
      return {
        title: document.title,
        imageCount: document.querySelectorAll("#app .pet-image").length,
        imageAlt: image?.alt ?? "",
        imageSrc: image?.getAttribute("src") ?? "",
        imageComplete: image?.complete ?? false,
        imageNaturalWidth: image?.naturalWidth ?? 0,
        imageNaturalHeight: image?.naturalHeight ?? 0,
        animationStatus: document.documentElement.dataset.dashAnimationStatus ?? "",
        behaviourStatus: document.documentElement.dataset.dashBehaviourStatus ?? "",
        animationState: document.documentElement.dataset.dashAnimationState ?? ""
      };
    })())`
  );
  const page = JSON.parse(pageInfo);
  const initialSleepFrame =
    page.imageSrc === "./assets/dash/sleeping.png" ||
    /^\.\/assets\/dash\/sleeping\/sleep_0[1-4]\.png$/.test(page.imageSrc);
  const characterVisible =
    page.title === "Dash" &&
    page.imageCount === 1 &&
    page.imageAlt === "Dash, a sleeping calico cat" &&
    initialSleepFrame &&
    page.imageComplete &&
    page.imageNaturalWidth > 0 &&
    page.imageNaturalHeight > 0;
  check(
    "page-content",
    "Renderer displays the Dash sleeping character image",
    characterVisible,
    JSON.stringify(page)
  );

  const animationInitialized = await waitFor(async () => {
    try {
      const raw = await win.webContents.executeJavaScript(`JSON.stringify({
        status: document.documentElement.dataset.dashAnimationStatus ?? "",
        behaviour: document.documentElement.dataset.dashBehaviourStatus ?? "",
        state: document.documentElement.dataset.dashAnimationState ?? ""
      })`);
      const value = JSON.parse(raw);
      return value.status ? value : null;
    } catch {
      return null;
    }
  }, 10000, 100);
  check(
    "renderer-animation-initialized",
    "Browser ES modules initialize the animation and autonomous behaviour controllers in sleep state",
    animationInitialized?.status === "initialized" && animationInitialized?.behaviour === "initialized" && animationInitialized?.state === "sleep",
    JSON.stringify(animationInitialized || { status: "missing", rendererConsoleErrors })
  );
  check(
    "renderer-startup-no-console-errors",
    "Renderer startup emits no JavaScript console errors",
    rendererConsoleErrors.length === 0,
    JSON.stringify(rendererConsoleErrors)
  );

  if (process.env.DASH_SMOKE_RESTART === "1") {
    const restored = JSON.parse(await win.webContents.executeJavaScript(`(async () => {
      const snapshot = await window.dash.loadPersonalityState();
      const value = (name) => document.querySelector('[data-personality-value="' + name + '"]')?.textContent ?? "";
      return {
        snapshot,
        displayed: { energy: value("energy"), hunger: value("hunger"), happiness: value("happiness") },
        animationState: document.documentElement.dataset.dashAnimationState ?? "",
        behaviourStatus: document.documentElement.dataset.dashBehaviourStatus ?? ""
      };
    })().then(JSON.stringify)`));
    restored.windowPosition = win.getPosition();
    restored.persistedWindowPosition = JSON.parse(fs.readFileSync(
      path.join(app.getPath("userData"), "personality-state.json"),
      "utf8"
    )).windowPosition;
    check(
      "persistence-restart-restores-values",
      "A fresh application process restores all three exact persisted personality values",
      restored.snapshot?.state?.energy === 63.25 &&
        restored.snapshot?.state?.hunger === 12.5 &&
        restored.snapshot?.state?.happiness === 91.75 &&
        restored.snapshot?.writable === true,
      JSON.stringify(restored)
    );
    check(
      "persistence-restart-renders-values",
      "The renderer paints the restored values from the coordinator",
      restored.displayed?.energy === "63" &&
        restored.displayed?.hunger === "13" &&
        restored.displayed?.happiness === "92",
      JSON.stringify(restored.displayed)
    );
    check(
      "persistence-restart-safe-runtime",
      "Restored needs start with reconstructed sleeping activity and no forced wake",
      restored.animationState === "sleep" && restored.behaviourStatus === "initialized",
      JSON.stringify({ animationState: restored.animationState, behaviourStatus: restored.behaviourStatus })
    );
    check(
      "persistence-restart-restores-window-position",
      "The last manually selected window position is restored and remains on-screen",
      restored.persistedWindowPosition?.x === 140 &&
        restored.persistedWindowPosition?.y === 160 &&
        restored.windowPosition?.[0] === 140 &&
        restored.windowPosition?.[1] === 160,
      JSON.stringify({
        persistedWindowPosition: restored.persistedWindowPosition,
        actualWindowPosition: restored.windowPosition
      })
    );
    const restartClosed = new Promise((resolve) => win.once("closed", () => resolve(true)));
    win.close();
    const restartClosedSeen = await Promise.race([restartClosed, sleep(10000).then(() => false)]);
    check("restart-window-closed", "Restart verification window closes cleanly", restartClosedSeen);
    return;
  }

  // ---- Custom context menu: pointer, keyboard, actions and dismissal ----
  const contextMenuSmoke = JSON.parse(await win.webContents.executeJavaScript(`(async () => {
    const image = document.querySelector(".pet-image");
    const menu = document.querySelector("#dash-context-menu");
    const wake = menu?.querySelector('[data-action="wake"]');
    const sleep = menu?.querySelector('[data-action="sleep"]');
    const exit = menu?.querySelector('[data-action="exit"]');
    if (!image || !menu || !wake || !sleep || !exit) return { missing: true };

    const rightClick = new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, button: 2, clientX: 230, clientY: 250
    });
    image.dispatchEvent(rightClick);
    const menuRect = menu.getBoundingClientRect();
    const rightClickResult = {
      prevented: rightClick.defaultPrevented,
      visible: !menu.hidden,
      expanded: image.getAttribute("aria-expanded") === "true"
    };
    const positioned = menuRect.left >= 8 && menuRect.top >= 8 &&
      menuRect.right <= window.innerWidth - 8 &&
      menuRect.bottom <= window.innerHeight - 8;

    menu.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, cancelable: true
    }));
    const escapeClosed = menu.hidden && image.getAttribute("aria-expanded") === "false";

    image.focus();
    image.dispatchEvent(new KeyboardEvent("keydown", {
      key: "F10", shiftKey: true, bubbles: true, cancelable: true
    }));
    const keyboardOpened = !menu.hidden && document.activeElement === wake;

    wake.dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowDown", bubbles: true, cancelable: true
    }));
    const navigationSkippedDisabled = document.activeElement === exit;
    exit.dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowUp", bubbles: true, cancelable: true
    }));
    const navigationReturned = document.activeElement === wake;
    wake.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true
    }));
    const waitForState = async (predicate, timeoutMs) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    };
    const wakeAction = await waitForState(
      () => document.documentElement.dataset.dashAnimationState === "idle" && menu.hidden,
      10000
    );
    image.click();
    const idleClickStartsWalking = await waitForState(
      () => document.documentElement.dataset.dashAnimationState === "walk",
      5000
    );

    image.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, button: 2, clientX: 12, clientY: 12
    }));
    sleep.click();
    const sleepAction = await waitForState(
      () => document.documentElement.dataset.dashAnimationState === "sleep" && menu.hidden,
      5000
    );

    image.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, button: 2, clientX: 12, clientY: 12
    }));
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const outsideDismissed = menu.hidden;

    return {
      missing: false, rightClickResult, positioned, escapeClosed,
      keyboardOpened, navigationSkippedDisabled, navigationReturned,
      wakeAction, idleClickStartsWalking, sleepAction, outsideDismissed
    };
  })().then(JSON.stringify)`));
  check(
    "context-menu-right-click",
    "Right-click opens the custom menu and prevents Chromium's default menu",
    !contextMenuSmoke.missing &&
      contextMenuSmoke.rightClickResult.prevented &&
      contextMenuSmoke.rightClickResult.visible &&
      contextMenuSmoke.rightClickResult.expanded,
    JSON.stringify(contextMenuSmoke.rightClickResult)
  );
  check(
    "context-menu-position",
    "Context menu remains inside the window viewport",
    contextMenuSmoke.positioned,
    JSON.stringify(contextMenuSmoke)
  );
  check(
    "context-menu-keyboard",
    "Escape, Shift+F10, and arrow navigation work with disabled items skipped",
    contextMenuSmoke.escapeClosed &&
      contextMenuSmoke.keyboardOpened &&
      contextMenuSmoke.navigationSkippedDisabled &&
      contextMenuSmoke.navigationReturned,
    JSON.stringify(contextMenuSmoke)
  );
  check(
    "context-menu-state-actions",
    "Keyboard activation wakes Dash and the menu can return it to sleep",
    contextMenuSmoke.wakeAction && contextMenuSmoke.idleClickStartsWalking && contextMenuSmoke.sleepAction,
    JSON.stringify(contextMenuSmoke)
  );
  check(
    "context-menu-outside-dismissal",
    "Clicking outside the menu dismisses it",
    contextMenuSmoke.outsideDismissed
  );

  const wheelPettingResult = await win.webContents.executeJavaScript(`(() => {
    const image = document.querySelector(".pet-image");
    const outward = new WheelEvent("wheel", { deltaY: 20, bubbles: true, cancelable: true });
    const reversal = new WheelEvent("wheel", { deltaY: -16, bubbles: true, cancelable: true });
    image.dispatchEvent(outward);
    image.dispatchEvent(reversal);
    return {
      outwardPrevented: outward.defaultPrevented,
      reversalPrevented: reversal.defaultPrevented,
      happiness: document.querySelector('[data-personality-value="happiness"]')?.textContent ?? ""
    };
  })()`);
  const autosavedPetting = await waitFor(() => {
    try {
      const document = JSON.parse(fs.readFileSync(
        path.join(app.getPath("userData"), "personality-state.json"),
        "utf8"
      ));
      return document.state?.happiness === 75 ? document : null;
    } catch {
      return null;
    }
  }, 5000, 100);
  check(
    "persistence-renderer-autosave",
    "A real successful petting update is persisted by the coordinator subscription",
    wheelPettingResult.outwardPrevented &&
      wheelPettingResult.reversalPrevented &&
      wheelPettingResult.happiness === "75" &&
      autosavedPetting?.state?.happiness === 75,
    JSON.stringify({ wheelPettingResult, autosavedPetting })
  );

  // ---- app:// protocol handler and CSP security regression checks ----
  const cspInfo = JSON.parse(await win.webContents.executeJavaScript(`JSON.stringify({
    policy: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || "",
    scripts: [...document.scripts].map((script) => ({
      src: script.src,
      type: script.type || "classic"
    }))
  })`));
  check(
    "csp-deny-by-default",
    "Renderer uses the approved deny-by-default CSP without data: sources",
    cspInfo.policy === "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'",
    cspInfo.policy
  );
  check(
    "csp-local-script",
    "Application JavaScript is loaded from the app origin",
    cspInfo.scripts.length === 1 &&
      cspInfo.scripts[0].type === "module" &&
      cspInfo.scripts[0].src.startsWith("app://dash/"),
    JSON.stringify(cspInfo.scripts)
  );
  const protocolChecks = require("./protocol-smoke");
  await protocolChecks(record, repoRoot);

  // ---- Dimensions and position ----
  const bounds = initialWindowBounds;
  check(
    "dimensions",
    `Window is ${EXPECTED.width}x${EXPECTED.height}`,
    bounds.width === EXPECTED.width && bounds.height === EXPECTED.height,
    `${bounds.width}x${bounds.height}`
  );

  const workArea = screen.getPrimaryDisplay().workArea;
  const inside =
    bounds.x >= workArea.x &&
    bounds.y >= workArea.y &&
    bounds.x + bounds.width <= workArea.x + workArea.width &&
    bounds.y + bounds.height <= workArea.y + workArea.height;
  check("inside-workarea", "Window lies inside the primary display work area", inside, `bounds=${JSON.stringify(bounds)} workArea=${JSON.stringify(workArea)}`);

  const expectedX = workArea.x + workArea.width - EXPECTED.width - EXPECTED.margin;
  const expectedY = workArea.y + workArea.height - EXPECTED.height - EXPECTED.margin;
  check(
    "position-bottom-right",
    `Window sits bottom-right with a ${EXPECTED.margin}px margin`,
    Math.abs(bounds.x - expectedX) <= EXPECTED.positionTolerance && Math.abs(bounds.y - expectedY) <= EXPECTED.positionTolerance,
    `actual=(${bounds.x},${bounds.y}) expected=(${expectedX},${expectedY})`
  );

  // ---- Narrow preload bridge and native drag lifecycle IPC ----
  const boundsBeforeDrag = win.getBounds();
  const dragStarted = await win.webContents.executeJavaScript("window.dash.beginWindowDrag()");
  const stationaryMoveOne = await win.webContents.executeJavaScript("window.dash.moveWindowDrag()");
  const stationaryMoveTwo = await win.webContents.executeJavaScript("window.dash.moveWindowDrag()");
  const dragEnded = await win.webContents.executeJavaScript("window.dash.endWindowDrag()");
  await sleep(150);
  const boundsAfterDrag = win.getBounds();
  check(
    "window-drag-lifecycle",
    "Scoped preload lifecycle methods accept start, move and end requests",
    dragStarted === true && stationaryMoveOne === true && stationaryMoveTwo === true && dragEnded === true,
    JSON.stringify({ dragStarted, stationaryMoveOne, stationaryMoveTwo, dragEnded })
  );
  check(
    "stationary-cursor-noop",
    "Repeated movement requests with a stationary cursor do not move the window",
    boundsAfterDrag.x === boundsBeforeDrag.x && boundsAfterDrag.y === boundsBeforeDrag.y,
    JSON.stringify({ before: boundsBeforeDrag, after: boundsAfterDrag })
  );
  check(
    "drag-size-stable",
    "Window dimensions remain at the configured logical size throughout drag requests",
    boundsAfterDrag.width === EXPECTED.width && boundsAfterDrag.height === EXPECTED.height,
    JSON.stringify({ before: boundsBeforeDrag, after: boundsAfterDrag })
  );

  // ---- Window flags ----
  const currentBounds = win.getBounds();
  const content = win.getContentBounds();
  check(
    "frameless",
    "Window is frameless (outer bounds equal content bounds)",
    content.width === currentBounds.width && content.height === currentBounds.height &&
      content.x === currentBounds.x && content.y === currentBounds.y,
    `outer=${JSON.stringify(currentBounds)} content=${JSON.stringify(content)}`
  );
  check("always-on-top", "alwaysOnTop is enabled", win.isAlwaysOnTop());
  check("not-resizable", "Window is not resizable", win.isResizable() === false);
  // Electron on Linux reports isMaximizable() === true even with maximizable:false,
  // so this is only enforced on Windows, the platform that matters here.
  if (process.platform === "win32") {
    check("not-maximizable", "Window is not maximizable", win.isMaximizable() === false, `isMaximizable=${win.isMaximizable()}`);
  } else {
    record("not-maximizable", "Window is not maximizable (not enforced off Windows)", "INFO", `isMaximizable=${win.isMaximizable()}`);
  }
  check("not-fullscreenable", "Window is not fullscreenable", win.isFullScreenable() === false);

  // ---- Security settings ----
  const prefs = win.webContents.getLastWebPreferences();
  check("context-isolation", "contextIsolation is true", prefs.contextIsolation === true);
  check("node-integration", "nodeIntegration is false", prefs.nodeIntegration === false);
  check("sandbox", "sandbox is true", prefs.sandbox === true);
  const exposure = JSON.parse(
    await win.webContents.executeJavaScript(`JSON.stringify({
      require: typeof require,
      process: typeof process,
      module: typeof module,
      dash: typeof window.dash,
      dashFrozen: typeof window.dash === "object" && window.dash !== null ? Object.isFrozen(window.dash) : null,
      dashKeys: typeof window.dash === "object" && window.dash !== null ? Object.keys(window.dash).length : null,
      dashBeginWindowDrag: typeof window.dash?.beginWindowDrag,
      dashMoveWindowDrag: typeof window.dash?.moveWindowDrag,
      dashEndWindowDrag: typeof window.dash?.endWindowDrag,
      dashExitApp: typeof window.dash?.exitApp,
      dashStartRoaming: typeof window.dash?.startRoaming,
      dashSetRoamingDirection: typeof window.dash?.setRoamingDirection,
      dashStopRoaming: typeof window.dash?.stopRoaming,
      dashPauseRoaming: typeof window.dash?.pauseRoaming,
      dashResumeRoaming: typeof window.dash?.resumeRoaming,
      dashOnRoamingVisibilityChanged: typeof window.dash?.onRoamingVisibilityChanged,
      dashOnPowerStateChanged: typeof window.dash?.onPowerStateChanged,
      dashGetActiveTimestamp: typeof window.dash?.getActiveTimestamp,
      dashLoadPersonalityState: typeof window.dash?.loadPersonalityState,
      dashSavePersonalityState: typeof window.dash?.savePersonalityState,
      dashActiveTimestampValid: Number.isFinite(window.dash?.getActiveTimestamp()),
      dashInvalidDirectionRejected: window.dash?.startRoaming(0) === false,
      dashDiagnostics: typeof window.dashDiagnostics,
      dashDiagnosticsFrozen: typeof window.dashDiagnostics === "object" && window.dashDiagnostics !== null ? Object.isFrozen(window.dashDiagnostics) : null,
      dashDiagnosticsKeys: typeof window.dashDiagnostics === "object" && window.dashDiagnostics !== null ? Object.keys(window.dashDiagnostics).length : null,
      dashDiagnosticsRecord: typeof window.dashDiagnostics?.recordDragEvent
    })`)
  );
  check(
    "renderer-no-node",
    "Renderer has no require, process or module",
    exposure.require === "undefined" && exposure.process === "undefined" && exposure.module === "undefined",
    JSON.stringify(exposure)
  );
  // Electron hides the preload path from getLastWebPreferences(), so prove the
  // preload ran by observing the bridge it exposes.
  check("preload-executed", "Existing preload ran (window.dash bridge exists)", exposure.dash === "object");
  check(
    "bridge-scoped-frozen",
    "window.dash is frozen and exposes fourteen scoped desktop capabilities",
    exposure.dash === "object" &&
      exposure.dashFrozen === true &&
      exposure.dashKeys === 14 &&
      exposure.dashBeginWindowDrag === "function" &&
      exposure.dashMoveWindowDrag === "function" &&
      exposure.dashEndWindowDrag === "function" &&
      exposure.dashExitApp === "function" &&
      exposure.dashStartRoaming === "function" &&
      exposure.dashSetRoamingDirection === "function" &&
      exposure.dashStopRoaming === "function" &&
      exposure.dashPauseRoaming === "function" &&
      exposure.dashResumeRoaming === "function" &&
      exposure.dashOnRoamingVisibilityChanged === "function" &&
      exposure.dashOnPowerStateChanged === "function" &&
      exposure.dashGetActiveTimestamp === "function" &&
      exposure.dashLoadPersonalityState === "function" &&
      exposure.dashSavePersonalityState === "function" &&
      exposure.dashActiveTimestampValid === true &&
      exposure.dashInvalidDirectionRejected === true,
    JSON.stringify(exposure)
  );

  check(
    "diagnostics-bridge-scoped",
    "Opt-in diagnostics bridge is frozen and exposes only recordDragEvent",
    exposure.dashDiagnostics === "object" &&
      exposure.dashDiagnosticsFrozen === true &&
      exposure.dashDiagnosticsKeys === 1 &&
      exposure.dashDiagnosticsRecord === "function",
    JSON.stringify(exposure)
  );

  // ---- Desktop roaming IPC and movement ----
  const roamingStarted = await win.webContents.executeJavaScript("window.dash.startRoaming(1)");
  await sleep(150);
  const roamingStartBounds = win.getBounds();
  await sleep(500);
  const roamingRightBounds = win.getBounds();
  check(
    "roaming-moves-right",
    "Trusted renderer starts main-process horizontal roaming",
    roamingStarted === true && roamingRightBounds.x > roamingStartBounds.x,
    JSON.stringify({ started: roamingStarted, before: roamingStartBounds, after: roamingRightBounds })
  );

  const invalidPauseReasonRejected = await win.webContents.executeJavaScript("window.dash.pauseRoaming('drag') === false");
  check("roaming-rejects-unapproved-pause-reason", "Renderer cannot request main-owned drag pause reason", invalidPauseReasonRejected);

  const hoverPauseAccepted = await win.webContents.executeJavaScript("window.dash.pauseRoaming('hover')");
  await sleep(100);
  const hoverPausedBounds = win.getBounds();
  await sleep(150);
  const hoverStillPausedBounds = win.getBounds();
  const hoverResumeAccepted = await win.webContents.executeJavaScript("window.dash.resumeRoaming('hover')");
  check(
    "roaming-hover-pause",
    "Scoped hover reason pauses and resumes native movement",
    hoverPauseAccepted === true && hoverResumeAccepted === true &&
      hoverStillPausedBounds.x === hoverPausedBounds.x,
    JSON.stringify({ hoverPauseAccepted, hoverResumeAccepted, before: hoverPausedBounds, after: hoverStillPausedBounds })
  );

  const roamingPaused = await win.webContents.executeJavaScript("window.dash.pauseRoaming()");
  await sleep(100);
  const roamingPausedBounds = win.getBounds();
  await sleep(250);
  const roamingStillPausedBounds = win.getBounds();
  check(
    "roaming-pauses",
    "Roaming pauses without repeated native window movement",
    roamingPaused === true && roamingStillPausedBounds.x === roamingPausedBounds.x,
    JSON.stringify({ paused: roamingPaused, before: roamingPausedBounds, after: roamingStillPausedBounds })
  );

  await win.webContents.executeJavaScript(
    "window.dash.setRoamingDirection(-1); window.dash.resumeRoaming(); true"
  );
  await sleep(500);
  const roamingLeftBounds = win.getBounds();
  check(
    "roaming-reverses",
    "Roaming direction can be reversed through the scoped bridge",
    roamingLeftBounds.x < roamingStillPausedBounds.x,
    JSON.stringify({ paused: roamingStillPausedBounds, reversed: roamingLeftBounds })
  );
  await win.webContents.executeJavaScript("window.dash.stopRoaming()");
  await sleep(100);
  const roamingStoppedBounds = win.getBounds();
  await sleep(200);
  check(
    "roaming-stops",
    "Roaming stop capability cancels further native movement",
    win.getBounds().x === roamingStoppedBounds.x
  );

  const diagnosticRect = { x: 0, y: 0, width: 240, height: 260, top: 0, right: 240, bottom: 260, left: 0 };
  const diagnosticSample = {
    dragId: "drag-1730000000000-654321",
    event: "pointerdown",
    renderer: {
      timestamp: 12.5,
      viewport: { width: 240, height: 260 },
      devicePixelRatio: 1,
      containerRect: diagnosticRect,
      imageRect: diagnosticRect,
      naturalImage: { width: 512, height: 512 },
      computedTransform: "none"
    },
    pointer: { clientX: 20, clientY: 30, movementX: 0, movementY: 0, sentDeltaX: 0, sentDeltaY: 0, sentMoveRequest: false }
  };
  const diagnosticAccepted = await win.webContents.executeJavaScript(
    "window.dashDiagnostics.recordDragEvent(" + JSON.stringify(diagnosticSample) + ")"
  );
  const diagnosticRecord = await waitFor(() => {
    const logFiles = fs.readdirSync(app.getPath("userData"))
      .filter((name) => name.startsWith("drag-diagnostics-") && name.endsWith(".jsonl"));
    for (const name of logFiles) {
      const fileContents = fs.readFileSync(path.join(app.getPath("userData"), name), "utf8").trim();
      if (!fileContents) continue;
      for (const line of fileContents.split(/\r?\n/)) {
        if (!line.trim()) continue;
        let value;
        try {
          value = JSON.parse(line);
        } catch {
          // The main-process append may still be in progress; retry next poll.
          continue;
        }
        if (value.dragId === diagnosticSample.dragId) return value;
      }
    }
    return null;
  }, 5000, 50);
  check(
    "diagnostics-record-written",
    "Trusted renderer diagnostic IPC writes correlated native and renderer measurements",
    diagnosticAccepted === true &&
      diagnosticRecord?.event === "pointerdown" &&
      diagnosticRecord?.native?.bounds?.width === EXPECTED.width &&
      diagnosticRecord?.native?.bounds?.height === EXPECTED.height &&
      diagnosticRecord?.native?.contentBounds?.width === EXPECTED.width &&
      diagnosticRecord?.native?.contentBounds?.height === EXPECTED.height &&
      (process.platform !== "win32" || diagnosticRecord?.native?.physicalBounds !== null) &&
      Number.isFinite(diagnosticRecord?.native?.display?.scaleFactor) &&
      diagnosticRecord?.native?.display?.workArea !== undefined &&
      diagnosticRecord?.renderer?.viewport?.width === EXPECTED.width &&
      diagnosticRecord?.renderer?.imageRect?.width === EXPECTED.width,
    JSON.stringify({ accepted: diagnosticAccepted, record: diagnosticRecord })
  );

  const popupResult = await win.webContents.executeJavaScript("window.open('about:blank') === null");
  await sleep(500);
  check(
    "popup-denied",
    "window.open is denied and creates no window",
    popupResult === true && BrowserWindow.getAllWindows().length === 1,
    `returnedNull=${popupResult} windows=${BrowserWindow.getAllWindows().length}`
  );

  const urlBefore = win.webContents.getURL();
  const targets = [
    { id: "navigation-blocked-https", url: "https://example.invalid/", label: "https:// URL", requireEvent: true },
    { id: "navigation-blocked-file", url: pathToFileUrl(path.join(repoRoot, "package.json")), label: "other file:// URL", requireEvent: false },
    { id: "navigation-blocked-app-port", url: "app://dash:8081/index.html", label: "app:// URL with a non-default port", requireEvent: true }
  ];
  for (const target of targets) {
    let events = 0;
    const onNavigate = () => {
      events += 1;
    };
    win.webContents.on("will-navigate", onNavigate);
    win.webContents.executeJavaScript(`window.location.href = ${JSON.stringify(target.url)}; 0`);
    await sleep(1000);
    win.webContents.off("will-navigate", onNavigate);
    const remainedOnAppPage =
      win.webContents.getURL() === urlBefore &&
      win.webContents.getURL().startsWith("app://dash/");
    check(
      target.id,
      `Navigation to a ${target.label} is blocked`,
      remainedOnAppPage && (events >= 1 || target.requireEvent === false),
      `willNavigateEvents=${events} urlUnchanged=${remainedOnAppPage}; file URLs may be rejected by Chromium before Electron emits will-navigate`
    );
  }

  // about: navigations. Chromium does not emit will-navigate or will-frame-navigate
  // for renderer-initiated navigation to about:blank / about:srcdoc (and rewrites
  // chrome:// and view-source: targets to about:blank#blocked), so electron/main.js
  // restores the app page after they load. These checks assert that recovery.
  // An id listed in KNOWN_GAPS reports XFAIL instead of FAIL (currently none).
  const KNOWN_GAPS = new Set([]);
  const aboutTargets = [
    { id: "navigation-blocked-about-blank", url: "about:blank", label: "about:blank" },
    { id: "navigation-blocked-about-srcdoc", url: "about:srcdoc", label: "about:srcdoc" },
    { id: "navigation-blocked-internal-scheme", url: "chrome://gpu", label: "chrome:// URL (Chromium rewrites it to about:blank#blocked)" }
  ];
  for (const target of aboutTargets) {
    win.webContents.executeJavaScript(`window.location.href = ${JSON.stringify(target.url)}; 0`).catch(() => {});
    await sleep(1500);
    const currentUrl = win.webContents.getURL();
    const stayed = currentUrl === urlBefore;
    const name = `Window stays on the app page after navigating to ${target.label}`;
    if (stayed) {
      record(target.id, name, "PASS", "app page is loaded again 1.5s after the attempt");
    } else {
      record(target.id, name, KNOWN_GAPS.has(target.id) ? "XFAIL" : "FAIL", `page navigated to ${currentUrl}`);
      try {
        await win.webContents.loadURL(urlBefore);
      } catch (error) {
        record("restore-page", "App page restored after about: probe", "FAIL", error.message);
      }
      await sleep(300);
    }
  }

  // ---- Informational: transparency evidence (NOT proof of desktop behaviour) ----
  record("background-color", "BrowserWindow.getBackgroundColor()", "INFO", win.getBackgroundColor());
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, "window-capture.png"), image.toPNG());
    const bitmap = image.toBitmap();
    record(
      "renderer-alpha",
      "Alpha of top-left pixel in renderer capture (0 = transparent page)",
      "INFO",
      `alpha=${bitmap.length >= 4 ? bitmap[3] : "n/a"} size=${image.getSize().width}x${image.getSize().height}`
    );
  } catch (error) {
    record("renderer-alpha", "Renderer capture", "INFO", `capture failed: ${error.message}`);
  }
  try {
    const display = screen.getPrimaryDisplay();
    const thumbnailSize = {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor)
    };
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize });
    if (sources.length > 0) {
      fs.writeFileSync(path.join(outDir, "desktop-capture.png"), sources[0].thumbnail.toPNG());
      record("desktop-capture", "Desktop screenshot saved (for human review only)", "INFO", "desktop-capture.png");
    } else {
      record("desktop-capture", "Desktop screenshot", "INFO", "no screen sources returned");
    }
  } catch (error) {
    record("desktop-capture", "Desktop screenshot", "INFO", `capture failed: ${error.message}`);
  }

  // ---- Not verifiable in CI ----
  record("skip-taskbar", "skipTaskbar hides the taskbar entry", "SKIP", "Electron has no getter for skipTaskbar; check on a physical PC");
  record("os-transparency", "OS composites the window as see-through", "SKIP", "needs a real desktop and a human looking at it");
  record("topmost-over-apps", "Stays above other applications' windows", "SKIP", "needs real focus changes on a physical PC");
  record("dpi-taskbar", "Placement with your taskbar, monitor and DPI scaling", "SKIP", "runner display differs from your PC");

  // Tell the driver it can launch the second instance now.
  fs.writeFileSync(readyFile, "ready");

  // ---- Single instance ----
  const gotSecond = await waitFor(() => secondInstanceCount >= 1, 60000);
  check("second-instance-event", "First instance received 'second-instance' from the second launch", gotSecond, `count=${secondInstanceCount}`);
  await sleep(500);
  check("single-window-after-second", "Still exactly one window after second launch", BrowserWindow.getAllWindows().length === 1);

  win.setPosition(140, 160, false);
  await win.webContents.executeJavaScript("window.dash.endWindowDrag()");
  const persistedManualPosition = await waitFor(() => {
    try {
      const document = JSON.parse(fs.readFileSync(
        path.join(app.getPath("userData"), "personality-state.json"),
        "utf8"
      ));
      return document.windowPosition?.x === 140 && document.windowPosition?.y === 160
        ? document.windowPosition
        : null;
    } catch {
      return null;
    }
  }, 5000, 100);
  check(
    "persistence-manual-window-position",
    "Ending a trusted manual drag persists the main-process window position",
    persistedManualPosition?.x === 140 && persistedManualPosition?.y === 160,
    JSON.stringify(persistedManualPosition)
  );

  const persistenceSeed = await win.webContents.executeJavaScript(
    "window.dash.savePersonalityState({ energy: 63.25, hunger: 12.5, happiness: 91.75 })"
  );
  check(
    "persistence-restart-seed",
    "Smoke harness stores a distinct state for the fresh-process restart check",
    persistenceSeed?.status === "saved",
    JSON.stringify(persistenceSeed)
  );

  // ---- Clean shutdown ----
  const closed = new Promise((resolve) => win.once("closed", () => resolve(true)));
  win.close();
  const closedSeen = await Promise.race([closed, sleep(10000).then(() => false)]);
  check("window-closed", "Window 'closed' event fires", closedSeen);
  // The real app then calls app.quit(); the 'quit' handler above records the exit code.
}

run().catch((error) => {
  record("harness-exception", "Harness ran without throwing", "FAIL", error && error.stack ? error.stack : error);
  writeResults();
  app.exit(3);
});
