"use strict";

const APPLICATION_ID = "com.enj0ylabs.dash";
const LEGACY_USER_DATA_DIRECTORY = "dash-desktop-pet";

function configureAppIdentity({ app, path, platform = process.platform } = {}) {
  if (!app || typeof app.getPath !== "function" || typeof app.setPath !== "function") {
    throw new TypeError("A compatible Electron app instance is required");
  }
  if (!path || typeof path.join !== "function") {
    throw new TypeError("The Node path module is required");
  }

  // Respect explicit --user-data-dir overrides used by isolated test profiles.
  // Otherwise preserve Electron's pre-branding package-name directory.
  const hasCustomUserDataDirectory =
    app.commandLine?.hasSwitch?.("user-data-dir") === true;
  let userDataPath;
  if (hasCustomUserDataDirectory) {
    userDataPath = app.getPath("userData");
  } else {
    userDataPath = path.join(app.getPath("appData"), LEGACY_USER_DATA_DIRECTORY);
    app.setPath("userData", userDataPath);
  }

  if (platform === "win32" && typeof app.setAppUserModelId === "function") {
    app.setAppUserModelId(APPLICATION_ID);
  }

  return Object.freeze({
    applicationId: APPLICATION_ID,
    userDataPath
  });
}

module.exports = {
  APPLICATION_ID,
  LEGACY_USER_DATA_DIRECTORY,
  configureAppIdentity
};
