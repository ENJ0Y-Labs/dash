"use strict";

const DEFAULT_FALLBACK = "./assets/dash/sleeping.png";

function createCharacterRenderer(imageElement, { fallbackPath = DEFAULT_FALLBACK } = {}) {
  if (!imageElement || typeof imageElement.setAttribute !== "function" ||
      typeof imageElement.removeAttribute !== "function") {
    throw new TypeError("A character image element is required");
  }
  if (typeof fallbackPath !== "string" || fallbackPath.trim().length === 0) {
    throw new TypeError("A valid fallback image path is required");
  }

  let destroyed = false;

  function showFrame(framePath) {
    if (destroyed) return;

    const requestedPath = typeof framePath === "string" && framePath.trim().length > 0
      ? framePath
      : fallbackPath;

    imageElement.hidden = false;
    imageElement.onerror = () => {
      if (destroyed) return;

      if (requestedPath !== fallbackPath) {
        showFrame(fallbackPath);
        return;
      }

      imageElement.removeAttribute("src");
      imageElement.hidden = true;
    };
    imageElement.onload = () => {
      if (!destroyed) imageElement.hidden = false;
    };
    imageElement.setAttribute("src", requestedPath);
  }

  return Object.freeze({
    showFrame,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      imageElement.onerror = null;
      imageElement.onload = null;
    }
  });
}

module.exports = { createCharacterRenderer, DEFAULT_FALLBACK };
