const { isTrustedDashSender } = require("./window-dragging.cjs");

function isValidRoamingDirection(direction) {
  return direction === 1 || direction === -1;
}

function isTrustedRoamingDirectionRequest(event, mainWindow, args) {
  return Array.isArray(args) &&
    args.length === 1 &&
    isValidRoamingDirection(args[0]) &&
    isTrustedDashSender(event, mainWindow);
}

function isTrustedRoamingReasonRequest(event, mainWindow, args) {
  return Array.isArray(args) &&
    args.length === 1 &&
    (args[0] === "animation" || args[0] === "hover") &&
    isTrustedDashSender(event, mainWindow);
}

function isTrustedRoamingNoPayloadAction(event, mainWindow, args) {
  return Array.isArray(args) &&
    args.length === 0 &&
    isTrustedDashSender(event, mainWindow);
}

module.exports = {
  isTrustedRoamingDirectionRequest,
  isTrustedRoamingReasonRequest,
  isTrustedRoamingNoPayloadAction,
  isValidRoamingDirection
};
