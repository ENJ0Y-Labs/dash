const DEFAULT_FALLBACK = "./assets/dash/sleeping.png";

function isSafeAssetPath(value) {
  if (typeof value !== "string" || !value.startsWith("./assets/dash/") ||
      value.includes("\\") || value.includes("?") || value.includes("#") ||
      value.includes("%") || value.includes(":")) return false;

  const segments = value.slice(2).split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..") &&
    value.toLowerCase().endsWith(".png");
}

function createCharacterRenderer(
  imageElement,
  { fallbackPath = DEFAULT_FALLBACK, imageFactory = () => new Image() } = {}
) {
  if (!imageElement || typeof imageElement.setAttribute !== "function" ||
      typeof imageElement.removeAttribute !== "function") {
    throw new TypeError("A character image element is required");
  }
  if (!isSafeAssetPath(fallbackPath)) {
    throw new TypeError("A valid local fallback image path is required");
  }
  if (typeof imageFactory !== "function") {
    throw new TypeError("imageFactory must be a function");
  }

  let destroyed = false;
  let requestSequence = 0;
  let currentPath = null;
  const imageCache = new Map();

  function loadImage(assetPath) {
    if (destroyed || !isSafeAssetPath(assetPath)) return Promise.resolve(false);

    const cached = imageCache.get(assetPath);
    if (cached) return cached.promise;

    let preloadImage;
    try {
      preloadImage = imageFactory();
    } catch {
      return Promise.resolve(false);
    }
    if (!preloadImage || typeof preloadImage !== "object") return Promise.resolve(false);

    const entry = { status: "loading", promise: null };
    entry.promise = new Promise((resolve) => {
      preloadImage.onload = () => {
        entry.status = typeof preloadImage.naturalWidth === "number" &&
          preloadImage.naturalWidth <= 0 ? "failed" : "loaded";
        resolve(entry.status === "loaded");
      };
      preloadImage.onerror = () => {
        entry.status = "failed";
        resolve(false);
      };
      try {
        preloadImage.src = assetPath;
      } catch {
        entry.status = "failed";
        resolve(false);
      }
    });
    imageCache.set(assetPath, entry);
    return entry.promise;
  }

  function applyLoadedFrame(assetPath) {
    if (destroyed || currentPath === assetPath) return;
    currentPath = assetPath;
    imageElement.hidden = false;
    imageElement.onerror = () => {
      if (destroyed) return;
      if (currentPath !== fallbackPath) {
        showFrame(fallbackPath);
      } else {
        imageElement.removeAttribute("src");
        imageElement.hidden = true;
      }
    };
    imageElement.onload = () => {
      if (!destroyed) imageElement.hidden = false;
    };
    imageElement.setAttribute("src", assetPath);
  }

  function showFrame(framePath) {
    if (destroyed) return;
    const requestedPath = isSafeAssetPath(framePath) ? framePath : fallbackPath;
    const sequence = ++requestSequence;

    loadImage(requestedPath).then((loaded) => {
      if (destroyed || sequence !== requestSequence) return;
      if (loaded) {
        applyLoadedFrame(requestedPath);
      } else if (requestedPath !== fallbackPath) {
        showFrame(fallbackPath);
      } else {
        imageElement.removeAttribute("src");
        imageElement.hidden = true;
      }
    });
  }

  function preloadFrames(framePaths) {
    if (destroyed || !Array.isArray(framePaths)) return Promise.resolve(false);
    return Promise.all(framePaths.map((framePath) =>
      isSafeAssetPath(framePath) ? loadImage(framePath) : Promise.resolve(false)
    )).then((results) => results.every(Boolean));
  }

  return Object.freeze({
    showFrame,
    preloadFrames,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      requestSequence += 1;
      imageElement.onerror = null;
      imageElement.onload = null;
      imageCache.clear();
    }
  });
}

export { createCharacterRenderer, DEFAULT_FALLBACK, isSafeAssetPath };
