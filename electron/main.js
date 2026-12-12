const { app, BrowserWindow, screen } = require("electron");
const path = require("node:path");

// Initial window size for the desktop pet, in DIPs.
const WINDOW_WIDTH = 240;
const WINDOW_HEIGHT = 260;
// Gap between the window and the edges of the display work area.
const SCREEN_MARGIN = 24;

let mainWindow = null;

// Place the window in the bottom-right corner of the primary display's work
// area (the area not covered by the taskbar).
function getInitialPosition() {
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(x + width - WINDOW_WIDTH - SCREEN_MARGIN),
    y: Math.round(y + height - WINDOW_HEIGHT - SCREEN_MARGIN)
  };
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
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // Dash only ever shows its own local page: refuse popups and navigation.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());

  // Chromium never emits will-navigate for renderer-initiated about: navigations
  // (about:blank, about:srcdoc), so put the app page back once one has loaded.
  mainWindow.webContents.on("did-finish-load", () => {
    if (mainWindow.webContents.getURL().startsWith("about:")) {
      mainWindow.loadFile(path.join(__dirname, "../src/index.html")).catch(() => {});
    }
  });

  // Show only after the first paint to avoid a flash of an empty window.
  mainWindow.once("ready-to-show", () => mainWindow.show());

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.loadFile(path.join(__dirname, "../src/index.html"));
}

// Only one Dash at a time: a second launch focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
