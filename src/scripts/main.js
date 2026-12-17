import { animationDefinitions } from "./animation/animation-definitions.mjs";
import { createAnimationController } from "./animation/animation-controller.mjs";
import { createCharacterRenderer } from "./animation/character-renderer.mjs";
import { createCharacterInteractions } from "./animation/character-interactions.mjs";
import { createCharacterRoamingController } from "./roaming/roaming-controller.mjs";
import { createContextMenu } from "./interaction/context-menu.mjs";
import { createPersonalityCoordinator } from "./personality/personality-coordinator.mjs";
import { createPersonalityBehaviourController } from "./personality/personality-behaviour-controller.mjs";
import { createPersonalityView } from "./personality/personality-view.mjs";
import { getPersonalityActivityForAnimationState } from "./animation/personality-activity.mjs";
import { createPersonalityScheduler } from "./personality/personality-scheduler.mjs";
import { createPowerStateEventHandler } from "./personality/power-state-event-handler.mjs";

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
let personalityView;
let personalityScheduler;
let personalityBehaviourController;
let removePowerStateListener;
let removePersistenceListener;
let powerStateEventHandler;

function handlePowerStateChanged(powerEvent) {
  if (powerEvent?.state === "suspend") personalityBehaviourController?.suspend();
  powerStateEventHandler?.(powerEvent);
  if (powerEvent?.state === "resume") personalityBehaviourController?.resume();
}

function destroyPersonalityCoordinator() {
  personalityBehaviourController?.destroy();
  personalityBehaviourController = null;
  personalityView?.destroy();
  personalityView = null;
  personalityScheduler?.destroy();
  personalityScheduler = null;
  removePowerStateListener?.();
  removePowerStateListener = null;
  removePersistenceListener?.();
  removePersistenceListener = null;
  powerStateEventHandler = null;
  personalityCoordinator?.destroy();
  personalityCoordinator = null;
}

async function initializeDash() {
  documentRoot.dataset.dashBehaviourStatus = "loading";
  documentRoot.dataset.dashAnimationStatus = "loading";

  try {
    if (!characterImage || !contextMenuElement) {
      throw new Error("Dash character or context menu element was not found");
    }

    let persistenceSnapshot = null;
    if (typeof window.dash.loadPersonalityState === "function") {
      try {
        persistenceSnapshot = await window.dash.loadPersonalityState();
      } catch (error) {
        console.error("Dash personality state could not be loaded:", error);
      }
    }
    const persistenceWritable =
      typeof window.dash.savePersonalityState === "function" &&
      persistenceSnapshot?.writable !== false;

    personalityCoordinator = createPersonalityCoordinator({
      initialTimestamp: window.dash.getActiveTimestamp(),
      initialActivity: "sleeping",
      initialState: persistenceSnapshot?.state
    });
    let lastQueuedState = { ...personalityCoordinator.getState() };
    if (persistenceWritable) {
      removePersistenceListener = personalityCoordinator.subscribe((state) => {
        if (state.energy === lastQueuedState.energy &&
            state.hunger === lastQueuedState.hunger &&
            state.happiness === lastQueuedState.happiness) {
          return;
        }
        lastQueuedState = { ...state };
        void window.dash.savePersonalityState(lastQueuedState).then((result) => {
          if (result?.status !== "saved") {
            console.error("Dash personality state save was not confirmed:", result?.status ?? "unknown");
          }
        }).catch((error) => {
          console.error("Dash personality state save failed:", error);
        });
      });
    }
    personalityView = createPersonalityView({ coordinator: personalityCoordinator });
    personalityScheduler = createPersonalityScheduler({
      coordinator: personalityCoordinator,
      getTimestamp: () => window.dash.getActiveTimestamp(),
      onError: (error) => console.error("Dash personality scheduler stopped:", error)
    });
    powerStateEventHandler = createPowerStateEventHandler(personalityScheduler);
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
          personalityCoordinator.setActivity(activity, window.dash.getActiveTimestamp());
        }
  
        if (state !== "walk" && state !== "sleep" && state !== "idle") roaming.pause("animation");
        personalityBehaviourController?.handleAnimationStateChange(state);
      },
      onFrame: (framePath, state) => {
        renderer.showFrame(framePath);
        documentRoot.dataset.dashAnimationState = state;
      }
    });
    personalityBehaviourController = createPersonalityBehaviourController({
      coordinator: personalityCoordinator,
      animationController: controller,
      roamingController: roaming,
      getTimestamp: () => window.dash.getActiveTimestamp(),
      onError: (error) => console.error("Dash autonomous behaviour error:", error)
    });
    personalityBehaviourController.start();
    interactions = createCharacterInteractions({
      characterElement: characterImage,
      keyboardTarget: window,
      documentRef: document,
      controller,
      desktopBridge: window.dash,
      diagnosticsBridge: window.dashDiagnostics ?? null,
      roamingController: roaming,
      onSuccessfulPetting: (event) => personalityCoordinator.applyAction(event),
      onManualActivity: (reason) => {
        if (reason === "keyboard-sleep") return personalityBehaviourController.requestManualSleep();
        if ((reason === "character-click" || reason === "keyboard-yawn") && controller.getCurrentState() === "sleep") return personalityBehaviourController.requestManualWake();
        return personalityBehaviourController.manualActivity(reason);
      },
      getTimestamp: () => window.dash.getActiveTimestamp()
    });
    contextMenu = createContextMenu({
      documentRef: document,
      windowRef: window,
      triggerElement: characterImage,
      menuElement: contextMenuElement,
      controller,
      desktopBridge: window.dash,
      behaviourController: personalityBehaviourController,
      onFeed: (event) => { personalityBehaviourController.manualActivity("feeding"); return personalityCoordinator.applyAction(event); },
      getTimestamp: () => window.dash.getActiveTimestamp()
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
    documentRoot.dataset.dashBehaviourStatus = "initialized";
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
    documentRoot.dataset.dashBehaviourStatus = "failed";
    documentRoot.dataset.dashAnimationStatus = "failed";
    console.error("Dash animation initialization failed:", error);
  }
}

void initializeDash();
