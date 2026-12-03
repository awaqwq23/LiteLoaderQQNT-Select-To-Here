"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("qq_select_to_here", {
    getConfig: () => ipcRenderer.invoke("qq_select_to_here:getConfig"),
    updateConfig: (patch) => ipcRenderer.invoke("qq_select_to_here:updateConfig", patch),
    onConfigChanged: (cb) => {
        const handler = (_e, cfg) => cb(cfg);
        ipcRenderer.on("qq_select_to_here:configChanged", handler);
        return () => ipcRenderer.removeListener("qq_select_to_here:configChanged", handler);
    },
});
