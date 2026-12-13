import { animationDefinitions } from "./animation/animation-definitions.mjs";
import { createAnimationController } from "./animation/animation-controller.mjs";
import { createCharacterRenderer } from "./animation/character-renderer.mjs";

const characterImage = document.querySelector(".pet-image");
const documentRoot = document.documentElement;
let renderer;

try {
  if (!characterImage) {
    throw new Error("Dash character image element was not found");
  }

  renderer = createCharacterRenderer(characterImage);
  const allFrames = Object.values(animationDefinitions).flatMap(({ frames }) => frames);
  // Warm every approved local frame before it is needed. The current image
  // remains visible while a requested frame is decoded, avoiding blank swaps.
  void renderer.preloadFrames(allFrames);

  const controller = createAnimationController({
    definitions: animationDefinitions,
    initialState: "sleep",
    onFrame: (framePath) => renderer.showFrame(framePath)
  });

  // Observable startup state for the Windows smoke test; no renderer API is
  // exposed to the page or to untrusted content.
  documentRoot.dataset.dashAnimationStatus = "initialized";
  documentRoot.dataset.dashAnimationState = controller.getCurrentState();

  window.addEventListener("pagehide", () => {
    controller.destroy();
    renderer.destroy();
  }, { once: true });
} catch (error) {
  renderer?.destroy();
  documentRoot.dataset.dashAnimationStatus = "failed";
  console.error("Dash animation initialization failed:", error);
}
