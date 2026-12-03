"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { ipcMain, BrowserWindow } = require("electron");

const dataDir = LiteLoader?.plugins?.qq_select_to_here?.path?.data || path.join(__dirname, "..", "..", "data");
const configPath = path.join(dataDir, "config.json");

const DEFAULT_CONFIG = {
    enableHoverButton: true,
    enableShiftClick: true,
    showToast: true,
};

function loadConfig() {
    try {
        if (fs.existsSync(configPath)) {
            const parsed = JSON.parse(fs.readFileSync(configPath, "utf-8"));
            if (parsed && typeof parsed === "object") {
                return {
                    enableHoverButton: parsed.enableHoverButton !== false,
                    enableShiftClick: parsed.enableShiftClick !== false,
                    showToast: parsed.showToast !== false,
                };
            }
        }
    } catch { /* ignore */ }
    return { ...DEFAULT_CONFIG };
}

let currentConfig = loadConfig();

function saveConfig(patch) {
    currentConfig = {
        ...currentConfig,
        ...(patch?.enableHoverButton !== undefined ? { enableHoverButton: Boolean(patch.enableHoverButton) } : {}),
        ...(patch?.enableShiftClick !== undefined ? { enableShiftClick: Boolean(patch.enableShiftClick) } : {}),
        ...(patch?.showToast !== undefined ? { showToast: Boolean(patch.showToast) } : {}),
    };
    try {
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        const tmp = `${configPath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(currentConfig, null, 2), "utf-8");
        fs.renameSync(tmp, configPath);
    } catch { /* ignore */ }
    for (const win of BrowserWindow.getAllWindows()) {
        try {
            if (!win.isDestroyed()) {
                win.webContents.send("qq_select_to_here:configChanged", currentConfig);
            }
        } catch { /* ignore */ }
    }
    return { ...currentConfig };
}

ipcMain.handle("qq_select_to_here:getConfig", () => ({ ...currentConfig }));
ipcMain.handle("qq_select_to_here:updateConfig", (_e, patch) => saveConfig(patch || {}));

module.exports = {};
