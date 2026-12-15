const ATTRIBUTES = Object.freeze(["energy", "hunger", "happiness"]);

function isValidValue(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function createPersonalityView({ coordinator, documentRef = document } = {}) {
  if (!coordinator || typeof coordinator.getState !== "function" ||
      typeof coordinator.subscribe !== "function") {
    throw new TypeError("A personality coordinator is required");
  }
  if (!documentRef || typeof documentRef.querySelector !== "function") {
    throw new TypeError("A document reference is required");
  }

  const root = documentRef.querySelector("#personality-status");
  if (!root) throw new Error("Personality status root was not found");

  const controls = new Map();
  for (const attribute of ATTRIBUTES) {
    const value = root.querySelector(`[data-personality-value="${attribute}"]`);
    const meter = root.querySelector(`[data-personality-meter="${attribute}"]`);
    if (!value || !meter) {
      throw new Error(`Personality status elements for ${attribute} were not found`);
    }
    controls.set(attribute, { value, meter });
  }

  let destroyed = false;

  function render(state) {
    if (destroyed) return;
    for (const attribute of ATTRIBUTES) {
      const { value, meter } = controls.get(attribute);
      const current = state?.[attribute];
      if (!isValidValue(current)) {
        value.textContent = "--";
        meter.value = 0;
        meter.removeAttribute("aria-valuenow");
        meter.setAttribute("aria-valuetext", "Unavailable");
        continue;
      }

      const rounded = Math.round(current);
      value.textContent = String(rounded);
      meter.value = rounded;
      meter.setAttribute("aria-valuenow", String(rounded));
      meter.setAttribute("aria-valuetext", `${rounded} out of 100`);
    }
  }

  // Paint the current coordinator snapshot before subscribing to future changes.
  render(coordinator.getState());
  const unsubscribe = coordinator.subscribe((state) => render(state));

  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribe();
    }
  });
}

export { createPersonalityView };
