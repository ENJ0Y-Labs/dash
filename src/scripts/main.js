import { animationDefinitions } from "./animation/animation-definitions.mjs";
import { createAnimationController } from "./animation/animation-controller.mjs";
import { createCharacterRenderer } from "./animation/character-renderer.mjs";
import { createCharacterInteractions } from "./animation/character-interactions.mjs";
import { createCharacterRoamingController } from "./roaming/roaming-controller.mjs";
import { createContextMenu } from "./interaction/context-menu.mjs";
import { createPersonalityCoordinator } from "./personality/personality-coordinator.mjs";
import { getPersonalityActivityForAnimationState } from "./animation/personality-activity.mjs";
import { createPersonalityScheduler } from "./personality/personality-scheduler.mjs";

const characterImage = document.querySelector(".pet-image");
const contextMenuElement = document.querySelector("#dash-context-menu");
const documentRoot = document.documentElement;
let renderer;
let controller;
let interactions;
let contextMenu;
let roaming;
let removeRoamingVisibilityListener;
let personalityCoordinator;
let personalityScheduler;
let removePowerStateListener;

function handlePowerStateChanged(powerState) {
  if (!personalityScheduler) return;
  if (powerState === "suspend") personalityScheduler.suspend();
  else if (powerState === "resume") personalityScheduler.resume();
}

function destroyPersonalityCoordinator() {
  personalityScheduler?.destroy();
  personalityScheduler = null;
  removePowerStateListener?.();
  removePowerStateListener = null;
  personalityCoordinator?.destroy();
  personalityCoordinator = null;
}

try {
  if (!characterImage || !contextMenuElement) {
    throw new Error("Dash character or context menu element was not found");
  }

  personalityCoordinator = createPersonalityCoordinator({ initialTimestamp: performance.now(), initialActivity: "sleeping" });
  personalityScheduler = createPersonalityScheduler({
    coordinator: personalityCoordinator,
    getTimestamp: () => performance.now(),
    onError: (error) => console.error("Dash personality scheduler stopped:", error)
  });
  renderer = createCharacterRenderer(characterImage);
  roaming = createCharacterRoamingController({
    characterElement: characterImage,
    desktopBridge: window.dash
  });
  const allFrames = Object.values(animationDefinitions).flatMap(({ frames }) => frames);
  // Warm every approved local frame before it is needed. The current image
  // remains visible while a requested frame is decoded, avoiding blank swaps.
  void renderer.preloadFrames(allFrames);

  controller = createAnimationController({
    definitions: animationDefinitions,
    initialState: "sleep",
    onStateChange: (state) => {
      const activity = getPersonalityActivityForAnimationState(state);
      if (activity !== null && activity !== personalityCoordinator.getActivity()) {
        personalityCoordinator.setActivity(activity, performance.now());
      }

      if (state === "walk") {
        if (roaming.isStarted()) roaming.resume();
        else roaming.start();
      } else if (state === "sleep" || state === "idle") {
        roaming.stop();
        if (controller?.resume) controller.resume();
      } else {
        roaming.pause();
      }
    },
    onFrame: (framePath, state) => {
      renderer.showFrame(framePath);
      documentRoot.dataset.dashAnimationState = state;
    }
  });
  interactions = createCharacterInteractions({
    characterElement: characterImage,
    keyboardTarget: window,
    documentRef: document,
    controller,
    desktopBridge: window.dash,
    diagnosticsBridge: window.dashDiagnostics ?? null,
    roamingController: roaming,
    onSuccessfulPetting: (event) => personalityCoordinator.applyAction(event),
    getTimestamp: () => performance.now()
  });
  contextMenu = createContextMenu({
    documentRef: document,
    windowRef: window,
    triggerElement: characterImage,
    menuElement: contextMenuElement,
    controller,
    desktopBridge: window.dash,
    onFeed: (event) => personalityCoordinator.applyAction(event),
    getTimestamp: () => performance.now()
  });

  if (typeof window.dash.onPowerStateChanged !== "function") throw new Error("The desktop bridge must provide onPowerStateChanged");
  removePowerStateListener = window.dash.onPowerStateChanged(handlePowerStateChanged);
  personalityScheduler.start();

  removeRoamingVisibilityListener = window.dash.onRoamingVisibilityChanged((hidden) => {
    if (hidden) controller.pause();
    else controller.resume();
  });

  // Observable startup state for the Windows smoke test; no renderer API is
  // exposed to the page or to untrusted content.
  documentRoot.dataset.dashAnimationStatus = "initialized";

  window.addEventListener("pagehide", () => {
    removeRoamingVisibilityListener?.();
    destroyPersonalityCoordinator();
    roaming.stop();
    contextMenu.destroy();
    interactions.destroy();
    controller.destroy();
    renderer.destroy();
  }, { once: true });
} catch (error) {
  removeRoamingVisibilityListener?.();
  destroyPersonalityCoordinator();
  roaming?.stop();
  contextMenu?.destroy();
  interactions?.destroy();
  controller?.destroy();
  renderer?.destroy();
  documentRoot.dataset.dashAnimationStatus = "failed";
  console.error("Dash animation initialization failed:", error);
}
