const { app, BrowserWindow, ipcMain, protocol, screen } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  clampWindowPosition,
  isTrustedDashSender,
  isValidMovementRequest
} = require("./window-dragging.cjs");
const { isValidDragDiagnostic } = require("./drag-diagnostics.cjs");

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
let diagnosticShutdownPending = false;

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

function getInitialPosition() {
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(x + width - WINDOW_WIDTH - SCREEN_MARGIN),
    y: Math.round(y + height - WINDOW_HEIGHT - SCREEN_MARGIN)
  };
}

function handleWindowMove(event, request) {
  if (!isTrustedDashSender(event, mainWindow) || !isValidMovementRequest(request)) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const bounds = mainWindow.getBounds();
  const proposedBounds = {
    ...bounds,
    x: bounds.x + request.deltaX,
    y: bounds.y + request.deltaY
  };
  const center = {
    x: proposedBounds.x + proposedBounds.width / 2,
    y: proposedBounds.y + proposedBounds.height / 2
  };
  const display = screen.getDisplayNearestPoint(center);
  const position = clampWindowPosition(proposedBounds, display.workArea);
  mainWindow.setPosition(position.x, position.y, false);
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
  const display = screen.getDisplayMatching(bounds);
  const record = {
    receivedAt: new Date().toISOString(),
    dragId: request.dragId,
    event: request.event,
    renderer: request.renderer,
    pointer: request.pointer,
    native: {
      bounds,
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

ipcMain.on("dash:move-window", handleWindowMove);
if (DRAG_DIAGNOSTICS_ENABLED) {
  ipcMain.on("dash:drag-diagnostic", handleDragDiagnostic);
}

function createWindow() {
  const { x, y } = getInitialPosition();
  mainWindow = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    x,
    y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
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
    if (!DRAG_DIAGNOSTICS_ENABLED || diagnosticShutdownPending) return;
    event.preventDefault();
    diagnosticShutdownPending = true;
    diagnosticWriteQueue.finally(() => app.quit());
  });
}
