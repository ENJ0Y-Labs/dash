const defaultFileSystem = require("node:fs/promises");
const path = require("node:path");
const {
  createPersonalityStateDocument,
  parsePersonalityStateDocument
} = require("./personality-state-schema.cjs");

const PRIMARY_FILENAME = "personality-state.json";
const BACKUP_FILENAME = "personality-state.backup.json";
const DEFAULT_TIMESTAMP = "2000-01-01T00:00:00.000Z";

function isMissing(error) {
  return error?.code === "ENOENT";
}

function copyState(state) {
  return Object.freeze({
    energy: state.energy,
    hunger: state.hunger,
    happiness: state.happiness
  });
}

function createPersonalityPersistence({
  userDataPath,
  defaultState,
  fileSystem = defaultFileSystem,
  now = () => new Date().toISOString(),
  logger = console
} = {}) {
  if (typeof userDataPath !== "string" || userDataPath.length === 0) {
    throw new TypeError("A main-process user data directory is required");
  }
  if (!fileSystem || typeof fileSystem.mkdir !== "function" ||
      typeof fileSystem.readFile !== "function" || typeof fileSystem.open !== "function" ||
      typeof fileSystem.rename !== "function" || typeof fileSystem.unlink !== "function") {
    throw new TypeError("A compatible promise-based filesystem is required");
  }
  if (typeof now !== "function") throw new TypeError("A timestamp provider is required");

  const defaultDocument = createPersonalityStateDocument({
    state: defaultState,
    revision: 0,
    savedAt: DEFAULT_TIMESTAMP
  });
  const safeDefaultState = defaultDocument.state;
  const primaryPath = path.join(userDataPath, PRIMARY_FILENAME);
  const backupPath = path.join(userDataPath, BACKUP_FILENAME);

  let initialized = false;
  let loadPromise = null;
  let loadResult = null;
  let currentDocument = null;
  let latestAcceptedDocument = null;
  let persistedRevision = 0;
  let nextRevision = 0;
  let primaryExists = false;
  let primaryIsKnownGood = false;
  let primaryNeedsQuarantine = false;
  let backupExists = false;
  let backupNeedsQuarantine = false;
  let writesEnabled = true;
  let acceptingSaves = true;
  let writeQueue = Promise.resolve();
  let temporarySequence = 0;

  function report(error, context) {
    try {
      logger?.error?.("Dash personality persistence " + context + ":", error);
    } catch {
      // Logging must never turn a storage failure into an application failure.
    }
  }

  function copyWindowPosition(position) {
    return position === null || position === undefined
      ? null
      : Object.freeze({ x: position.x, y: position.y });
  }

  function result(status, state, revision, reason = null, windowPosition = null) {
    return Object.freeze({
      status,
      state: copyState(state),
      windowPosition: copyWindowPosition(windowPosition),
      revision,
      writable: writesEnabled,
      ...(reason ? { reason } : {})
    });
  }

  async function readCandidate(filePath) {
    try {
      const serialized = await fileSystem.readFile(filePath, "utf8");
      const parsed = parsePersonalityStateDocument(serialized);
      if (parsed.status === "valid") {
        return { kind: "valid", document: parsed.document };
      }
      if (parsed.status === "unsupported-version") {
        return {
          kind: "unsupported-version",
          version: parsed.version,
          future: parsed.future
        };
      }
      return { kind: "invalid", reason: parsed.reason };
    } catch (error) {
      return isMissing(error)
        ? { kind: "missing" }
        : { kind: "error", error };
    }
  }

  function makeTemporaryPath(targetPath) {
    temporarySequence += 1;
    return targetPath + "." + process.pid + "." + temporarySequence + ".tmp";
  }

  async function removeTemporaryFile(filePath) {
    try {
      await fileSystem.unlink(filePath);
    } catch (error) {
      if (!isMissing(error)) report(error, "could not remove a temporary file");
    }
  }

  async function writeTemporaryFile(targetPath, contents) {
    const temporaryPath = makeTemporaryPath(targetPath);
    let handle;
    try {
      handle = await fileSystem.open(temporaryPath, "wx", 0o600);
      await handle.writeFile(contents);
      await handle.sync();
      await handle.close();
      handle = null;
      return temporaryPath;
    } catch (error) {
      if (handle) {
        try { await handle.close(); } catch (closeError) {
          report(closeError, "could not close an incomplete temporary file");
        }
      }
      await removeTemporaryFile(temporaryPath);
      throw error;
    }
  }

  async function quarantineExisting(targetPath) {
    temporarySequence += 1;
    const quarantinePath = targetPath + ".corrupt-" + process.pid + "-" + temporarySequence;
    await fileSystem.rename(targetPath, quarantinePath);
    return quarantinePath;
  }

  async function replacePrimary(document, preserveInvalidPrimary) {
    const serialized = JSON.stringify(document, null, 2) + "\n";
    const temporaryPath = await writeTemporaryFile(primaryPath, serialized);
    let quarantinePath = null;

    try {
      if (preserveInvalidPrimary && primaryExists && primaryNeedsQuarantine) {
        quarantinePath = await quarantineExisting(primaryPath);
      }
      await fileSystem.rename(temporaryPath, primaryPath);
      primaryExists = true;
      primaryIsKnownGood = true;
      primaryNeedsQuarantine = false;
    } catch (error) {
      if (quarantinePath) {
        try {
          await fileSystem.rename(quarantinePath, primaryPath);
        } catch (restoreError) {
          report(restoreError, "could not restore the quarantined primary file");
        }
      }
      throw error;
    } finally {
      await removeTemporaryFile(temporaryPath);
    }
  }

  async function replaceBackupWithPrimary() {
    const currentPrimary = await fileSystem.readFile(primaryPath);
    const temporaryPath = await writeTemporaryFile(backupPath, currentPrimary);
    let quarantinePath = null;

    try {
      if (backupExists && backupNeedsQuarantine) {
        quarantinePath = await quarantineExisting(backupPath);
      }
      await fileSystem.rename(temporaryPath, backupPath);
      backupExists = true;
      backupNeedsQuarantine = false;
    } catch (error) {
      if (quarantinePath) {
        try {
          await fileSystem.rename(quarantinePath, backupPath);
        } catch (restoreError) {
          report(restoreError, "could not restore the quarantined backup file");
        }
      }
      throw error;
    } finally {
      await removeTemporaryFile(temporaryPath);
    }
  }

  async function writeDocument(document) {
    const serialized = JSON.stringify(document, null, 2) + "\n";
    const temporaryPath = await writeTemporaryFile(primaryPath, serialized);

    try {
      // Copy the last known-good primary to a fully synced temporary backup
      // before replacing it. Never promote an unvalidated primary over a
      // previously validated backup.
      if (primaryIsKnownGood) await replaceBackupWithPrimary();

      let quarantinePath = null;
      try {
        if (!primaryIsKnownGood && primaryExists && primaryNeedsQuarantine) {
          quarantinePath = await quarantineExisting(primaryPath);
        }
        await fileSystem.rename(temporaryPath, primaryPath);
      } catch (error) {
        if (quarantinePath) {
          try {
            await fileSystem.rename(quarantinePath, primaryPath);
          } catch (restoreError) {
            report(restoreError, "could not restore the quarantined primary file");
          }
        }
        throw error;
      }

      primaryExists = true;
      primaryIsKnownGood = true;
      primaryNeedsQuarantine = false;
      currentDocument = document;
      persistedRevision = document.revision;
      return true;
    } finally {
      await removeTemporaryFile(temporaryPath);
    }
  }

  function enqueueWrite(document) {
    const operation = writeQueue.then(() => writeDocument(document));
    // Keep the queue usable after a failed write; the individual caller still
    // receives the rejection and can report it.
    writeQueue = operation.catch(() => {});
    return operation;
  }

  function currentState() {
    return latestAcceptedDocument?.state ?? currentDocument?.state ?? safeDefaultState;
  }

  function currentWindowPosition() {
    if (latestAcceptedDocument) return latestAcceptedDocument.windowPosition;
    return currentDocument?.windowPosition ?? null;
  }

  function load() {
    if (loadPromise) return loadPromise;
    loadPromise = loadOnce();
    return loadPromise;
  }

  async function loadOnce() {
    if (initialized) return loadResult;
    initialized = true;

    try {
      await fileSystem.mkdir(userDataPath, { recursive: true });
    } catch (error) {
      writesEnabled = false;
      report(error, "could not create the user data directory");
      loadResult = result("unavailable", safeDefaultState, 0, "directory-unavailable");
      return loadResult;
    }

    const primary = await readCandidate(primaryPath);
    primaryExists = primary.kind !== "missing";
    primaryNeedsQuarantine = primary.kind === "invalid";

    if (primary.kind === "error") {
      writesEnabled = false;
      report(primary.error, "could not read the primary file");
      loadResult = result("unavailable", safeDefaultState, 0, "primary-read-failed");
      return loadResult;
    }

    if (primary.kind === "unsupported-version" && primary.future) {
      writesEnabled = false;
      loadResult = result("unsupported-version", safeDefaultState, 0, "future-primary-version");
      return loadResult;
    }

    if (primary.kind === "valid") {
      currentDocument = primary.document;
      primaryIsKnownGood = true;
      persistedRevision = primary.document.revision;
      nextRevision = persistedRevision;

      const backup = await readCandidate(backupPath);
      backupExists = backup.kind !== "missing";
      backupNeedsQuarantine = backup.kind === "invalid";

      if (backup.kind === "error" || (backup.kind === "unsupported-version" && backup.future)) {
        writesEnabled = false;
        if (backup.kind === "error") report(backup.error, "could not read the backup file");
      }

      loadResult = result(
        writesEnabled ? "loaded" : "loaded-read-only",
        currentDocument.state,
        persistedRevision,
        writesEnabled ? null : "backup-protected",
        currentDocument.windowPosition
      );
      return loadResult;
    }

    const backup = await readCandidate(backupPath);
    backupExists = backup.kind !== "missing";
    backupNeedsQuarantine = backup.kind === "invalid";

    if (backup.kind === "error") {
      writesEnabled = false;
      report(backup.error, "could not read the backup file");
      loadResult = result("unavailable", safeDefaultState, 0, "backup-read-failed");
      return loadResult;
    }

    if (backup.kind === "unsupported-version" && backup.future) {
      writesEnabled = false;
      loadResult = result("unsupported-version", safeDefaultState, 0, "future-backup-version");
      return loadResult;
    }

    if (backup.kind === "valid") {
      currentDocument = backup.document;
      persistedRevision = backup.document.revision;
      nextRevision = persistedRevision;
      try {
        await replacePrimary(currentDocument, true);
      } catch (error) {
        report(error, "could not repair the primary file from its backup");
      }
      loadResult = result("recovered", currentDocument.state, persistedRevision, null, currentDocument.windowPosition);
      return loadResult;
    }

    const bothMissing = primary.kind === "missing" && backup.kind === "missing";
    loadResult = result(
      bothMissing ? "missing" : "defaults-after-corruption",
      safeDefaultState,
      0,
      bothMissing ? null : "no-valid-save"
    );
    return loadResult;
  }

  async function saveSnapshot(state, windowPosition) {
    if (!initialized) return Object.freeze({ status: "not-loaded" });
    if (!acceptingSaves) return Object.freeze({ status: "shutting-down" });
    if (!writesEnabled) return Object.freeze({ status: "read-only" });

    let document;
    try {
      const revision = Math.max(nextRevision, persistedRevision) + 1;
      if (!Number.isSafeInteger(revision)) throw new RangeError("Personality revision limit reached");
      document = createPersonalityStateDocument({
        state,
        revision,
        savedAt: now(),
        windowPosition
      });
      nextRevision = revision;
    } catch (error) {
      return Object.freeze({ status: "invalid", reason: error.message });
    }

    latestAcceptedDocument = document;
    try {
      await enqueueWrite(document);
      return Object.freeze({ status: "saved", revision: document.revision });
    } catch (error) {
      report(error, "could not save a personality snapshot");
      return Object.freeze({ status: "failed", revision: document.revision });
    }
  }

  function save(state) {
    return saveSnapshot(state, currentWindowPosition());
  }

  function saveWindowPosition(position) {
    return saveSnapshot(currentState(), position);
  }

  async function flush() {
    if (!initialized || !writesEnabled) {
      return Object.freeze({ status: "flushed", revision: persistedRevision });
    }

    await writeQueue;
    if (latestAcceptedDocument &&
        latestAcceptedDocument.revision > persistedRevision &&
        writesEnabled) {
      try {
        await enqueueWrite(latestAcceptedDocument);
      } catch (error) {
        report(error, "could not retry the latest snapshot during shutdown");
        return Object.freeze({ status: "failed", revision: persistedRevision });
      }
    }
    return Object.freeze({ status: "flushed", revision: persistedRevision });
  }

  async function shutdown() {
    acceptingSaves = false;
    return flush();
  }

  function getSnapshot() {
    return result(
      loadResult?.status ?? "not-loaded",
      currentState(),
      latestAcceptedDocument?.revision ?? persistedRevision,
      loadResult?.reason ?? null,
      currentWindowPosition()
    );
  }

  return Object.freeze({
    load,
    save,
    saveWindowPosition,
    flush,
    shutdown,
    getSnapshot
  });
}

module.exports = { createPersonalityPersistence };
