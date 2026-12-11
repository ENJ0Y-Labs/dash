const { contextBridge } = require("electron");

// Keep the renderer API intentionally empty until a specific, validated
// desktop capability is required.
contextBridge.exposeInMainWorld("dash", Object.freeze({}));
