const { isTrustedDashSender } = require("./window-dragging.cjs");

function isTrustedNoPayloadAction(event, mainWindow, args) {
  return Array.isArray(args) &&
    args.length === 0 &&
    isTrustedDashSender(event, mainWindow);
}

module.exports = { isTrustedNoPayloadAction };
