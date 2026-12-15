function createPowerStateEventHandler(scheduler) {
  if (!scheduler || typeof scheduler.suspend !== "function" || typeof scheduler.resume !== "function") {
    throw new TypeError("A personality scheduler is required");
  }
  let lastSequence = 0;
  return (event) => {
    if (!event || typeof event !== "object" || Array.isArray(event)) return false;
    const keys = Object.keys(event).sort();
    if (keys.length !== 2 || keys[0] !== "sequence" || keys[1] !== "state") return false;
    if (!Number.isSafeInteger(event.sequence) || event.sequence <= lastSequence) return false;
    if (event.state !== "suspend" && event.state !== "resume") return false;
    lastSequence = event.sequence;
    if (event.state === "suspend") scheduler.suspend();
    else scheduler.resume();
    return true;
  };
}
export { createPowerStateEventHandler };
