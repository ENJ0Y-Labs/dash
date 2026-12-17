const LOAD_CHANNEL = "dash:load-personality-state";
const SAVE_CHANNEL = "dash:save-personality-state";

function createPersonalityPersistenceIpcHandlers({
  persistence,
  getMainWindow,
  isTrustedSender
} = {}) {
  if (!persistence || typeof persistence.getSnapshot !== "function" ||
      typeof persistence.save !== "function") {
    throw new TypeError("A personality persistence service is required");
  }
  if (typeof getMainWindow !== "function" || typeof isTrustedSender !== "function") {
    throw new TypeError("Main-window and trusted-sender providers are required");
  }

  function isTrusted(event) {
    try {
      return isTrustedSender(event, getMainWindow()) === true;
    } catch {
      return false;
    }
  }

  async function load(event, ...args) {
    if (args.length !== 0 || !isTrusted(event)) return null;
    const snapshot = persistence.getSnapshot();
    return Object.freeze({
      state: Object.freeze({
        energy: snapshot.state.energy,
        hunger: snapshot.state.hunger,
        happiness: snapshot.state.happiness
      }),
      windowPosition: snapshot.windowPosition === null || snapshot.windowPosition === undefined
        ? null
        : Object.freeze({ x: snapshot.windowPosition.x, y: snapshot.windowPosition.y }),
      writable: snapshot.writable === true
    });
  }

  async function save(event, snapshot, ...args) {
    if (args.length !== 0 || !isTrusted(event)) {
      return Object.freeze({ status: "rejected" });
    }
    return persistence.save(snapshot);
  }

  return Object.freeze({ load, save });
}

function registerPersonalityPersistenceIpc({
  ipcMain,
  persistence,
  getMainWindow,
  isTrustedSender
} = {}) {
  if (!ipcMain || typeof ipcMain.handle !== "function" ||
      typeof ipcMain.removeHandler !== "function") {
    throw new TypeError("Electron ipcMain invoke handlers are required");
  }

  const handlers = createPersonalityPersistenceIpcHandlers({
    persistence,
    getMainWindow,
    isTrustedSender
  });
  ipcMain.handle(LOAD_CHANNEL, handlers.load);
  ipcMain.handle(SAVE_CHANNEL, handlers.save);

  return () => {
    ipcMain.removeHandler(LOAD_CHANNEL);
    ipcMain.removeHandler(SAVE_CHANNEL);
  };
}

module.exports = {
  LOAD_CHANNEL,
  SAVE_CHANNEL,
  createPersonalityPersistenceIpcHandlers,
  registerPersonalityPersistenceIpc
};
