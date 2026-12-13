function isEditableElement(element) {
  if (!element || typeof element !== "object") return false;
  if (element.isContentEditable === true) return true;

  const tagName = typeof element.tagName === "string"
    ? element.tagName.toLowerCase()
    : "";
  if (tagName === "input" || tagName === "textarea" || tagName === "select") {
    return true;
  }

  return typeof element.closest === "function" &&
    Boolean(element.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable='false'])"
    ));
}

function createCharacterInteractions({
  characterElement,
  keyboardTarget,
  documentRef,
  controller
}) {
  if (!characterElement || typeof characterElement.addEventListener !== "function" ||
      typeof characterElement.removeEventListener !== "function") {
    throw new TypeError("A character element with event listener support is required");
  }
  if (!keyboardTarget || typeof keyboardTarget.addEventListener !== "function" ||
      typeof keyboardTarget.removeEventListener !== "function") {
    throw new TypeError("A keyboard target with event listener support is required");
  }
  if (!controller || typeof controller.getCurrentState !== "function" ||
      typeof controller.playOnce !== "function" ||
      typeof controller.requestState !== "function") {
    throw new TypeError("A compatible animation controller is required");
  }

  let destroyed = false;

  function handleCharacterClick() {
    if (destroyed || controller.getCurrentState() !== "sleep") return;
    controller.playOnce("yawn");
  }

  function handleKeydown(event) {
    if (destroyed || event.repeat || event.isComposing) return;

    const target = event.target;
    const activeElement = documentRef?.activeElement;
    if (isEditableElement(target) || isEditableElement(activeElement)) return;

    switch (typeof event.key === "string" ? event.key.toLowerCase() : "") {
      case "y":
        controller.playOnce("yawn");
        break;
      case "s":
        controller.playOnce("stretch");
        break;
      case "z":
        if (controller.getCurrentState() !== "sleep") {
          controller.requestState("sleep");
        }
        break;
      default:
        break;
    }
  }

  characterElement.addEventListener("click", handleCharacterClick);
  keyboardTarget.addEventListener("keydown", handleKeydown);

  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      characterElement.removeEventListener("click", handleCharacterClick);
      keyboardTarget.removeEventListener("keydown", handleKeydown);
    }
  });
}

export { createCharacterInteractions };
