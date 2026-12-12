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
  const controller = createAnimationController({
    definitions: animationDefinitions,
    initialState: "sleep",
    onFrame: (framePath) => renderer.showFrame(framePath)
  });

  // A small, observable startup signal lets the Windows smoke test verify
  // that the browser module graph executed without exposing a renderer API.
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
