const { app, BrowserWindow, ipcMain, protocol, screen, powerMonitor } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { configureAppIdentity } = require("./app-identity.cjs");

configureAppIdentity({ app, path });
const {
  clampWindowPosition,
  createWindowDragController,
  isTrustedDashSender
} = require("./window-dragging.cjs");
const { isValidDragDiagnostic } = require("./drag-diagnostics.cjs");
const { isTrustedNoPayloadAction } = require("./desktop-actions.cjs");
const { createPersonalityPersistence } = require("./personality-persistence.cjs");
const { registerPersonalityPersistenceIpc } = require("./personality-persistence-ipc.cjs");
const { createWindowRoamingController } = require("./window-roaming.cjs");
const { createPowerStatePublisher, createActiveTimestampRequestHandler } = require("./power-state-events.cjs");
const {
  isTrustedRoamingDirectionRequest,
  isTrustedRoamingReasonRequest,
  isTrustedRoamingNoPayloadAction
} = require("./roaming-actions.cjs");

protocol.registerSchemesAsPrivileged([{
  scheme: "app",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false }
}]);

const WINDOW_WIDTH = 240;
const WINDOW_HEIGHT = 260;
const SCREEN_MARGIN = 24;
const CONTENT_ROOT = path.resolve(__dirname, "../src");
const DRAG_DIAGNOSTICS_ENABLED =
  !app.isPackaged && process.env.DASH_ENABLE_DRAG_DIAGNOSTICS === "1";
const MIME_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"]
]);

let mainWindow = null;
let contentRootRealPath = null;
let diagnosticLogPath = null;
let diagnosticWriteQueue = Promise.resolve();
let windowDragController = null;
let windowRoamingController = null;
let powerStatePublisher = null;
let personalityPersistence = null;
let removePersonalityPersistenceHandlers = null;
let shutdownTask = null;
let shutdownComplete = false;


function response(status, message, headers = {}) {
  return new Response(message, {
    status,
    headers: { "Cache-Control": "no-store", ...headers }
  });
}

async function handleAppRequest(request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return response(405, "Method Not Allowed", { Allow: "GET, HEAD" });
  }

  let url;
  let decodedPath;
  try {
    url = new URL(request.url);
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    return response(400, "Bad Request");
  }

  if (
    url.protocol !== "app:" ||
    url.hostname !== "dash" ||
    url.host !== "dash" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    return response(404, "Not Found");
  }

  if (
    !decodedPath.startsWith("/") ||
    decodedPath.includes("\\") ||
    decodedPath.includes("\0")
  ) {
    return response(400, "Bad Request");
  }

  const segments = decodedPath.slice(1).split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return response(403, "Forbidden");
  }

  const requestedPath = path.resolve(CONTENT_ROOT, "." + decodedPath);
  const lexicalRelative = path.relative(CONTENT_ROOT, requestedPath);
  if (
    lexicalRelative === ".." ||
    lexicalRelative.startsWith(".." + path.sep) ||
    path.isAbsolute(lexicalRelative)
  ) {
    return response(403, "Forbidden");
  }

  try {
    const realPath = await fs.realpath(requestedPath);
    const realRelative = path.relative(contentRootRealPath, realPath);
    if (
      realRelative === ".." ||
      realRelative.startsWith(".." + path.sep) ||
      path.isAbsolute(realRelative)
    ) {
      return response(403, "Forbidden");
    }

    const stats = await fs.stat(realPath);
    if (!stats.isFile()) return response(404, "Not Found");

    const body = request.method === "HEAD" ? null : await fs.readFile(realPath);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": MIME_TYPES.get(path.extname(realPath).toLowerCase()) || "application/octet-stream",
        "Content-Length": String(stats.size),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      return response(404, "Not Found");
    }
    return response(400, "Bad Request");
  }
}

async function registerAppProtocol() {
  contentRootRealPath = await fs.realpath(CONTENT_ROOT);
  protocol.handle("app", handleAppRequest);
}

function getInitialPosition(savedPosition = null) {
  if (savedPosition &&
      Number.isSafeInteger(savedPosition.x) &&
      Number.isSafeInteger(savedPosition.y)) {
    const center = {
      x: savedPosition.x + WINDOW_WIDTH / 2,
      y: savedPosition.y + WINDOW_HEIGHT / 2
    };
    const display = screen.getDisplayNearestPoint(center) ?? screen.getPrimaryDisplay();
    return clampWindowPosition({
      x: savedPosition.x,
      y: savedPosition.y,
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT
    }, display.workArea);
  }

  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(x + width - WINDOW_WIDTH - SCREEN_MARGIN),
    y: Math.round(y + height - WINDOW_HEIGHT - SCREEN_MARGIN)
  };
}

function hasNoDragPayload(args) {
  return args.length === 0;
}

function isCurrentTrustedSender(event, args) {
  return hasNoDragPayload(args) && isTrustedDashSender(event, mainWindow);
}

function handleWindowDragStart(event, ...args) {
  if (!isCurrentTrustedSender(event, args) || !windowDragController ||
      !mainWindow || mainWindow.isDestroyed()) return;
  windowRoamingController?.pause("drag");
  windowDragController.end();
  windowDragController.begin();
}

function handleWindowDragMove(event, ...args) {
  if (!isCurrentTrustedSender(event, args) || !windowDragController ||
      !mainWindow || mainWindow.isDestroyed()) return;
  windowDragController.move();
}

function handleWindowDragEnd(event, ...args) {
  if (!isCurrentTrustedSender(event, args) || !mainWindow ||
      mainWindow.isDestroyed() || !windowDragController) return;
  windowDragController.end();
  const [x, y] = mainWindow.getPosition();
  void personalityPersistence?.saveWindowPosition({ x, y }).then((result) => {
    if (result?.status !== "saved") {
      console.error("Dash window position save was not confirmed:", result?.status ?? "unknown");
    }
  }).catch((error) => {
    console.error("Dash window position save failed:", error);
  });
  windowRoamingController?.resume("drag");
}

function handleExitApp(event, ...args) {
  if (!isTrustedNoPayloadAction(event, mainWindow, args)) return;
  app.quit();
}

async function handleStartRoaming(event, direction, ...args) {
  if (!isTrustedRoamingDirectionRequest(event, mainWindow, [direction, ...args]) ||
      !windowRoamingController || !mainWindow || mainWindow.isDestroyed()) {
    return Object.freeze({ started: false });
  }
  try {
    const started = windowRoamingController.start(direction);
    return Object.freeze({ started: started === true });
  } catch (error) {
    try { windowRoamingController?.stop(); } catch { /* Best-effort rollback of partial native startup. */ }
    console.error("Dash native roaming startup failed:", error);
    return Object.freeze({ started: false });
  }
}

function handleSetRoamingDirection(event, direction, ...args) {
  if (!isTrustedRoamingDirectionRequest(event, mainWindow, [direction, ...args])) return;
  windowRoamingController?.setDirection(direction);
}

function handleStopRoaming(event, ...args) {
  if (!isTrustedRoamingNoPayloadAction(event, mainWindow, args)) return;
  windowRoamingController?.stop();
}

function handlePauseRoaming(event, reason, ...args) {
  if (!isTrustedRoamingReasonRequest(event, mainWindow, [reason, ...args])) return;
  windowRoamingController?.pause(reason);
}

function handleResumeRoaming(event, reason, ...args) {
  if (!isTrustedRoamingReasonRequest(event, mainWindow, [reason, ...args])) return;
  windowRoamingController?.resume(reason);
}

function isTrustedPowerTimestampRequest(event) {
  const contents = mainWindow?.webContents;
  if (!contents || mainWindow.isDestroyed() || contents.isDestroyed() || event?.sender !== contents) return false;
  const mainFrame = contents.mainFrame;
  if (!mainFrame) return false;
  const frame = event.senderFrame;
  const isMainFrame = frame
    ? frame.processId === mainFrame.processId &&
      frame.routingId === mainFrame.routingId &&
      frame.url === "app://dash/index.html"
    : event.frameId === mainFrame.routingId;
  return isMainFrame && contents.getURL() === "app://dash/index.html";
}

function handleDragDiagnostic(event, request) {
  if (
    !DRAG_DIAGNOSTICS_ENABLED ||
    !isTrustedDashSender(event, mainWindow) ||
    !isValidDragDiagnostic(request) ||
    !mainWindow ||
    mainWindow.isDestroyed() ||
    !diagnosticLogPath
  ) {
    return;
  }

  const bounds = mainWindow.getBounds();
  const contentBounds = mainWindow.getContentBounds();
  const display = screen.getDisplayMatching(bounds);
  let physicalBounds = null;
  if (process.platform === "win32" && typeof screen.dipToScreenRect === "function") {
    physicalBounds = screen.dipToScreenRect(mainWindow, bounds);
  }
  const record = {
    receivedAt: new Date().toISOString(),
    dragId: request.dragId,
    event: request.event,
    renderer: request.renderer,
    pointer: request.pointer,
    native: {
      bounds,
      contentBounds,
      physicalBounds,
      cursorScreenPoint: screen.getCursorScreenPoint(),
      configuredSize: { width: WINDOW_WIDTH, height: WINDOW_HEIGHT },
      display: {
        id: display.id,
        scaleFactor: display.scaleFactor,
        bounds: display.bounds,
        workArea: display.workArea
      }
    }
  };

  diagnosticWriteQueue = diagnosticWriteQueue
    .then(() => fs.appendFile(diagnosticLogPath, JSON.stringify(record) + "\n", "utf8"))
    .catch((error) => {
      console.error("Dash drag diagnostics could not write a record:", error);
    });
}

ipcMain.on("dash:begin-window-drag", handleWindowDragStart);
ipcMain.on("dash:move-window-drag", handleWindowDragMove);
ipcMain.on("dash:end-window-drag", handleWindowDragEnd);
ipcMain.on("dash:exit-app", handleExitApp);
ipcMain.handle("dash:start-roaming", handleStartRoaming);
ipcMain.on("dash:set-roaming-direction", handleSetRoamingDirection);
ipcMain.on("dash:stop-roaming", handleStopRoaming);
ipcMain.on("dash:pause-roaming", handlePauseRoaming);
ipcMain.on("dash:resume-roaming", handleResumeRoaming);
ipcMain.on("dash:get-active-timestamp", createActiveTimestampRequestHandler({
  getTimestamp: () => powerStatePublisher?.getActiveTimestamp() ?? null,
  isTrustedSender: isTrustedPowerTimestampRequest
}));
if (DRAG_DIAGNOSTICS_ENABLED) {
  ipcMain.on("dash:drag-diagnostic", handleDragDiagnostic);
}

function createWindow() {
  const savedPosition = personalityPersistence?.getSnapshot().windowPosition ?? null;
  const { x, y } = getInitialPosition(savedPosition);
  mainWindow = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    x,
    y,
    show: false,
    frame: false,
    // A frameless Windows window otherwise retains the native thick resize
    // frame by default. Dash's image fills the client area, so edge drags can
    // be interpreted by Windows as native window resizing.
    thickFrame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    minWidth: WINDOW_WIDTH,
    maxWidth: WINDOW_WIDTH,
    minHeight: WINDOW_HEIGHT,
    maxHeight: WINDOW_HEIGHT,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      additionalArguments: DRAG_DIAGNOSTICS_ENABLED ? ["--dash-diagnostics"] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  windowRoamingController = createWindowRoamingController({
    getWindowBounds: () => mainWindow.getBounds(),
    getPrimaryDisplayWorkArea: () => screen.getPrimaryDisplay().workArea,
    setWindowPosition: (nextX, nextY) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setPosition(nextX, nextY, false);
      }
    },
    onVisibilityChange: (hidden) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("dash:roaming-visibility", hidden);
      }
    },
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT
  });

  windowDragController = createWindowDragController({
    getCursorScreenPoint: () => screen.getCursorScreenPoint(),
    getWindowPosition: () => mainWindow.getPosition(),
    setWindowPosition: (nextX, nextY) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setPosition(nextX, nextY, false);
      }
    },
    getDisplayNearestPoint: (point) => screen.getDisplayNearestPoint(point),
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT
  });

  mainWindow.on("will-resize", (event, nextBounds) => {
    if (nextBounds.width !== WINDOW_WIDTH || nextBounds.height !== WINDOW_HEIGHT) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on("did-start-navigation", (_event, _url, _isInPlace, isMainFrame) => {
    if (!isMainFrame) return;
    windowDragController?.end();
    windowRoamingController?.stop();
  });
  mainWindow.webContents.on("render-process-gone", () => {
    windowDragController?.end();
    windowRoamingController?.stop();
  });
  mainWindow.webContents.on("destroyed", () => {
    windowDragController?.end();
    windowRoamingController?.stop();
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
    if (navigationUrl !== "app://dash/index.html") event.preventDefault();
  });

  // Chromium does not emit will-navigate for every about: navigation. Restore
  // the trusted application document after successful or failed about: loads.
  const restoreAppPage = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.webContents.getURL().startsWith("about:")) {
      mainWindow.webContents.loadURL("app://dash/index.html").catch(() => {});
    }
  };
  mainWindow.webContents.on("did-finish-load", restoreAppPage);
  mainWindow.webContents.on("did-fail-load", (_event, _code, _description, validatedURL) => {
    if (validatedURL.startsWith("about:")) restoreAppPage();
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => {
    windowDragController?.end();
    windowDragController = null;
    windowRoamingController?.destroy();
    windowRoamingController = null;
    mainWindow = null;
  });
  mainWindow.loadURL("app://dash/index.html");
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    await registerAppProtocol();

    const { createInitialPersonalityState } = await import("../src/scripts/personality/personality-engine.mjs");
    personalityPersistence = createPersonalityPersistence({
      userDataPath: app.getPath("userData"),
      defaultState: createInitialPersonalityState()
    });
    const persistenceLoad = await personalityPersistence.load();
    if (!["loaded", "missing", "recovered"].includes(persistenceLoad.status)) {
      console.warn("Dash personality persistence startup:", persistenceLoad.status, persistenceLoad.reason ?? "");
    }
    removePersonalityPersistenceHandlers = registerPersonalityPersistenceIpc({
      ipcMain,
      persistence: personalityPersistence,
      getMainWindow: () => mainWindow,
      isTrustedSender: isTrustedDashSender
    });

    powerStatePublisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => mainWindow?.webContents ?? null });
    if (DRAG_DIAGNOSTICS_ENABLED) {
      await fs.mkdir(app.getPath("userData"), { recursive: true });
      diagnosticLogPath = path.join(
        app.getPath("userData"),
        "drag-diagnostics-" + new Date().toISOString().replace(/[:.]/g, "-") + ".jsonl"
      );
      console.info("Dash drag diagnostics enabled. Output:", diagnosticLogPath);
    }
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", (event) => {
    if (shutdownComplete) return;

    const needsPersistenceFlush = personalityPersistence !== null;
    if (!needsPersistenceFlush && !DRAG_DIAGNOSTICS_ENABLED) {
      powerStatePublisher?.destroy();
      powerStatePublisher = null;
      return;
    }

    event.preventDefault();
    if (shutdownTask) return;

    powerStatePublisher?.destroy();
    powerStatePublisher = null;

    shutdownTask = (async () => {
      if (personalityPersistence) {
        const result = await personalityPersistence.shutdown();
        if (result.status === "failed") {
          console.error("Dash personality persistence shutdown flush failed.");
        }
      }
      if (DRAG_DIAGNOSTICS_ENABLED) await diagnosticWriteQueue;
    })().catch((error) => {
      console.error("Dash shutdown flush failed:", error);
    }).finally(() => {
      removePersonalityPersistenceHandlers?.();
      removePersonalityPersistenceHandlers = null;
      shutdownComplete = true;
      app.quit();
    });
  });
}
