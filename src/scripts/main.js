"use strict";

const { animationDefinitions } = require("./animation/animation-definitions");
const { createAnimationController } = require("./animation/animation-controller");
const { createCharacterRenderer } = require("./animation/character-renderer");

const characterImage = document.querySelector(".pet-image");

if (characterImage) {
  const renderer = createCharacterRenderer(characterImage);
  const controller = createAnimationController({
    definitions: animationDefinitions,
    initialState: "sleep",
    onFrame: (framePath) => renderer.showFrame(framePath)
  });

  window.addEventListener("pagehide", () => {
    controller.destroy();
    renderer.destroy();
  }, { once: true });
}
