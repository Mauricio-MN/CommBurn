import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from "electron";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./server.mjs";
import { syncBundledPlugins } from "./src/core/bundled-plugins.mjs";
import { projectFilePathsFromArgs } from "./src/core/desktop-project-files.mjs";
import { isTrustedPermissionRequest } from "./src/core/desktop-permissions.mjs";
import { MAX_PROJECT_BYTES } from "./src/core/project.js";

const savedProjectPaths = new Set();
let pendingOpenedProjects = [];
let unsavedTexts = null;

ipcMain.on("commburn:unsaved-changes", (event, state) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  unsavedTexts = state?.dirty
    ? { message: String(state.message), leave: String(state.leave), stay: String(state.stay) }
    : null;
});

let serverHandle;
let mainWindow;
let isClosing = false;

ipcMain.handle("commburn:save-project", async (event, request) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Origem de salvamento não confiável.");
  if (typeof request?.contents !== "string" || Buffer.byteLength(request.contents) > MAX_PROJECT_BYTES) {
    throw new RangeError(`O projeto deve ter no máximo ${MAX_PROJECT_BYTES / (1024 * 1024)} MB.`);
  }
  // Only paths returned by an earlier save dialog are reused, so the renderer cannot pick arbitrary files.
  let filePath = savedProjectPaths.has(request.filePath) ? request.filePath : null;
  if (!filePath) {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: basename(String(request.suggestedName ?? "Gravura sem título.cbj")),
      filters: [{ name: "CommBurn", extensions: ["cbj"] }]
    });
    if (result.canceled || !result.filePath) return null;
    filePath = result.filePath;
  }
  await writeFile(filePath, request.contents, "utf8");
  savedProjectPaths.add(filePath);
  return filePath;
});

ipcMain.handle("commburn:take-opened-project-files", (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Origem de abertura não confiável.");
  const files = pendingOpenedProjects;
  pendingOpenedProjects = [];
  return files;
});

async function readOpenedProject(filePath) {
  const name = basename(filePath);
  try {
    const { size } = await stat(filePath);
    if (size === 0 || size > MAX_PROJECT_BYTES) throw new RangeError(`O projeto deve ter entre 1 byte e ${MAX_PROJECT_BYTES / (1024 * 1024)} MB.`);
    const contents = await readFile(filePath, "utf8");
    // Opened files are trusted for later saves, the same as files chosen in a save dialog.
    savedProjectPaths.add(filePath);
    return { name, filePath, size, contents };
  } catch (error) {
    return { name, error: error.message };
  }
}

async function queueOpenedProjects(filePaths) {
  for (const filePath of filePaths) pendingOpenedProjects.push(await readOpenedProject(filePath));
  mainWindow?.webContents.send("commburn:opened-project-files");
}

async function installBundledPlugins(pluginDirectory) {
  if (!app.isPackaged) return;
  await syncBundledPlugins(join(process.resourcesPath, "bundled-plugins"), pluginDirectory);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 640,
    title: "CommBurn",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: fileURLToPath(new URL("./electron-preload.cjs", import.meta.url))
    }
  });
  mainWindow.setMenuBarVisibility(false);

  const trustedOrigin = new URL(serverHandle.url).origin;
  // Explicitly allows the local origin (including "local-fonts" for the installed font list).
  const { session } = mainWindow.webContents;
  session.setPermissionRequestHandler((_webContents, _permission, callback, details) => {
    callback(isTrustedPermissionRequest(details.requestingUrl, trustedOrigin));
  });
  session.setPermissionCheckHandler((_webContents, _permission, requestingOrigin) => (
    isTrustedPermissionRequest(requestingOrigin, trustedOrigin)
  ));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== trustedOrigin) event.preventDefault();
  });
  // The renderer prevents unload while projects have unsaved edits; confirm before letting the window close.
  mainWindow.webContents.on("will-prevent-unload", (event) => {
    const texts = unsavedTexts ?? { message: "", leave: "OK", stay: "Cancel" };
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: "warning",
      message: texts.message,
      buttons: [texts.leave, texts.stay],
      defaultId: 1,
      cancelId: 1
    });
    if (choice === 0) event.preventDefault();
  });
  // Blob downloads make Chromium replace the window title with the blob URL.
  mainWindow.on("page-title-updated", (event) => event.preventDefault());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  return mainWindow.loadURL(serverHandle.url);
}

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", (_event, argv) => {
    void queueOpenedProjects(projectFilePathsFromArgs(argv));
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  // macOS delivers files opened from Finder through this event instead of argv.
  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    void queueOpenedProjects(projectFilePathsFromArgs([filePath]));
  });

  app.whenReady().then(async () => {
    try {
      Menu.setApplicationMenu(null);
      const pluginDirectory = join(app.getPath("userData"), "plugins");
      await queueOpenedProjects(projectFilePathsFromArgs(process.argv));
      await mkdir(pluginDirectory, { recursive: true });
      try {
        await installBundledPlugins(pluginDirectory);
      } catch (error) {
        console.error(`Unable to install bundled plugins: ${error.message}`);
      }
      serverHandle = await startServer({ port: 0, pluginDirectory });
      await createWindow();
    } catch (error) {
      console.error(`Unable to start CommBurn: ${error.message}`);
      app.quit();
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && serverHandle) void createWindow();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("will-quit", (event) => {
    if (!serverHandle || isClosing) return;
    event.preventDefault();
    isClosing = true;
    serverHandle.close().catch((error) => {
      console.error(`Unable to close CommBurn cleanly: ${error.message}`);
    }).finally(() => app.quit());
  });
} else {
  app.quit();
}