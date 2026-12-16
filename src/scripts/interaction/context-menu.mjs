function createContextMenu({
  documentRef,
  windowRef,
  triggerElement,
  menuElement,
  controller,
  desktopBridge,
  onFeed = null,
  getTimestamp = null,
  behaviourController = null
}) {
  if (!documentRef || typeof documentRef.addEventListener !== "function" ||
      typeof documentRef.removeEventListener !== "function") {
    throw new TypeError("A document event target is required");
  }
  if (!windowRef || typeof windowRef.addEventListener !== "function" ||
      typeof windowRef.removeEventListener !== "function") {
    throw new TypeError("A window event target is required");
  }
  if (!triggerElement || typeof triggerElement.setAttribute !== "function" ||
      typeof triggerElement.getBoundingClientRect !== "function") {
    throw new TypeError("A focusable context-menu trigger is required");
  }
  if (!menuElement || typeof menuElement.querySelectorAll !== "function" ||
      typeof menuElement.setAttribute !== "function" ||
      typeof menuElement.getBoundingClientRect !== "function") {
    throw new TypeError("A context-menu element is required");
  }
  if (!controller || typeof controller.getCurrentState !== "function" ||
      typeof controller.requestState !== "function") {
    throw new TypeError("A compatible animation controller is required");
  }
  if (!desktopBridge || typeof desktopBridge.exitApp !== "function") {
    throw new TypeError("The desktop bridge must provide exitApp");
  }
  if (behaviourController !== null && (typeof behaviourController.requestManualSleep !== "function" || typeof behaviourController.requestManualWake !== "function" || typeof behaviourController.manualActivity !== "function")) throw new TypeError("A compatible behaviour controller is required");
  if (onFeed !== null && typeof onFeed !== "function") {
    throw new TypeError("onFeed must be a function when provided");
  }
  if (getTimestamp !== null && typeof getTimestamp !== "function") {
    throw new TypeError("getTimestamp must be a function when provided");
  }
  if ((onFeed === null) !== (getTimestamp === null)) {
    throw new TypeError("Feeding callback and timestamp provider must be supplied together");
  }

  const menuItems = Array.from(menuElement.querySelectorAll('[role="menuitem"]'));
  if (menuItems.length === 0) {
    throw new TypeError("The context menu must contain menu items");
  }

  let destroyed = false;
  let isOpen = false;
  let anchor = { x: 8, y: 8 };
  let feedEventSequence = 0;

  function updateAvailability() {
    const state = controller.getCurrentState();
    for (const item of menuItems) {
      switch (item.dataset?.action) {
        case "wake":
          item.disabled = state !== "sleep";
          break;
        case "sleep":
          item.disabled = state !== "idle" && state !== "walk";
          break;
        case "feed":
          item.disabled = (state !== "idle" && state !== "walk") || !onFeed;
          break;
        case "exit":
          item.disabled = false;
          break;
        default:
          item.disabled = true;
          break;
      }
    }
  }

  function positionMenu() {
    const rect = menuElement.getBoundingClientRect();
    const margin = 8;
    const maxLeft = Math.max(margin, windowRef.innerWidth - rect.width - margin);
    const maxTop = Math.max(margin, windowRef.innerHeight - rect.height - margin);
    const left = Math.min(maxLeft, Math.max(margin, anchor.x));
    const top = Math.min(maxTop, Math.max(margin, anchor.y));
    menuElement.style.left = Math.round(left) + "px";
    menuElement.style.top = Math.round(top) + "px";
  }

  function openAt(x, y) {
    if (destroyed) return false;
    updateAvailability();
    anchor = {
      x: Number.isFinite(x) ? x : 8,
      y: Number.isFinite(y) ? y : 8
    };
    menuElement.hidden = false;
    menuElement.setAttribute("aria-hidden", "false");
    triggerElement.setAttribute("aria-expanded", "true");
    isOpen = true;
    positionMenu();
    const firstEnabled = menuItems.find((item) => !item.disabled);
    firstEnabled?.focus();
    return true;
  }

  function close({ restoreFocus = false } = {}) {
    if (!isOpen) return;
    isOpen = false;
    menuElement.hidden = true;
    menuElement.setAttribute("aria-hidden", "true");
    triggerElement.setAttribute("aria-expanded", "false");
    if (restoreFocus) triggerElement.focus();
  }

  function openFromKeyboard() {
    const rect = triggerElement.getBoundingClientRect();
    openAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  function handleContextMenu(event) {
    const isTrigger = event.target === triggerElement ||
      Boolean(triggerElement.contains?.(event.target));
    const isMenu = Boolean(menuElement.contains?.(event.target));
    if (!isTrigger && !isMenu) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (isTrigger) openAt(event.clientX, event.clientY);
  }

  function handleOutsideClick(event) {
    if (!isOpen) return;
    if (menuElement.contains?.(event.target)) return;
    close({ restoreFocus: true });
  }

  function focusRelativeToCurrent(direction) {
    const enabledItems = menuItems.filter((item) => !item.disabled);
    if (enabledItems.length === 0) return;
    const currentIndex = enabledItems.indexOf(documentRef.activeElement);
    const nextIndex = currentIndex < 0
      ? (direction > 0 ? 0 : enabledItems.length - 1)
      : (currentIndex + direction + enabledItems.length) % enabledItems.length;
    enabledItems[nextIndex].focus();
  }

  function focusBoundary(last) {
    const enabledItems = menuItems.filter((item) => !item.disabled);
    const item = last ? enabledItems.at(-1) : enabledItems[0];
    item?.focus();
  }

  function activateCurrentItem(event) {
    const active = documentRef.activeElement;
    if (!menuItems.includes(active) || active.disabled) return;
    event.preventDefault?.();
    active.click();
  }

  function handleKeydown(event) {
    if (destroyed) return;
    if (!isOpen) {
      const opensMenu = event.key === "ContextMenu" ||
        (event.key === "F10" && event.shiftKey === true) ||
        event.key === "Enter" || event.key === " ";
      const triggerHasFocus = documentRef.activeElement === triggerElement ||
        event.target === triggerElement;
      if (opensMenu && triggerHasFocus) {
        event.preventDefault?.();
        openFromKeyboard();
      }
      return;
    }

    switch (event.key) {
      case "Escape":
        event.preventDefault?.();
        event.stopPropagation?.();
        close({ restoreFocus: true });
        break;
      case "ArrowDown":
        event.preventDefault?.();
        focusRelativeToCurrent(1);
        break;
      case "ArrowUp":
        event.preventDefault?.();
        focusRelativeToCurrent(-1);
        break;
      case "Home":
        event.preventDefault?.();
        focusBoundary(false);
        break;
      case "End":
        event.preventDefault?.();
        focusBoundary(true);
        break;
      case "Enter":
      case " ":
        activateCurrentItem(event);
        break;
      case "Tab":
        close({ restoreFocus: true });
        break;
      default:
        break;
    }
  }

  function handleResize() {
    if (isOpen) positionMenu();
  }

  function runAction(action) {
    if (destroyed) return false;
    const state = controller.getCurrentState();
    let completed = false;

    switch (action) {
      case "wake":
        if (state === "sleep") completed = behaviourController ? behaviourController.requestManualWake() : controller.playOnce("yawn");
        break;
      case "sleep":
        if (state === "idle" || state === "walk") completed = behaviourController ? behaviourController.requestManualSleep() : controller.playOnce("sleepStretch");
        break;
      case "feed":
        if ((state !== "idle" && state !== "walk") || !onFeed || !getTimestamp) break;
        try {
          completed = onFeed(Object.freeze({
            eventId: "dash-feed-" + (++feedEventSequence),
            type: "feeding",
            timestamp: getTimestamp()
          })) !== false;
        } catch {
          completed = false;
        }
        break;
      case "exit":
        desktopBridge.exitApp();
        completed = true;
        break;
      default:
        return false;
    }

    if (completed) close({ restoreFocus: action !== "exit" });
    return Boolean(completed);
  }

  const itemHandlers = new Map();
  for (const item of menuItems) {
    const handler = () => {
      if (!item.disabled) runAction(item.dataset?.action);
    };
    item.addEventListener("click", handler);
    itemHandlers.set(item, handler);
  }

  documentRef.addEventListener("contextmenu", handleContextMenu);
  documentRef.addEventListener("click", handleOutsideClick);
  documentRef.addEventListener("keydown", handleKeydown);
  windowRef.addEventListener("resize", handleResize);
  menuElement.hidden = true;
  menuElement.setAttribute("aria-hidden", "true");
  triggerElement.setAttribute("aria-expanded", "false");

  return Object.freeze({
    openAt,
    close,
    isOpen: () => isOpen,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      close();
      menuElement.hidden = true;
      menuElement.setAttribute("aria-hidden", "true");
      menuElement.style.left = "";
      menuElement.style.top = "";
      triggerElement.setAttribute("aria-expanded", "false");
      documentRef.removeEventListener("contextmenu", handleContextMenu);
      documentRef.removeEventListener("click", handleOutsideClick);
      documentRef.removeEventListener("keydown", handleKeydown);
      windowRef.removeEventListener("resize", handleResize);
      for (const [item, handler] of itemHandlers) {
        item.removeEventListener("click", handler);
      }
      itemHandlers.clear();
    }
  });
}

export { createContextMenu };
