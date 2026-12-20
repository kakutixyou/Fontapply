"use strict";

function backendUrl() {
  return process.env.FONT_API_BASE_URL || process.env.WEBFORGE_FONT_API_BASE_URL ||
    process.env.VITE_FONT_API_BASE_URL || "http://127.0.0.1:8000";
}

function installMojiWindow(main, BrowserWindow, dialog, base = backendUrl()) {
  const endpoint = new URL(base.replace(/\/$/, "") + "/moji/");
  if (!["http:", "https:"].includes(endpoint.protocol) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
    throw new Error("Invalid Font API endpoint");

  const deny = () => ({ action: "deny" });
  const guard = (contents, allowed) => {
    for (const name of ["will-navigate", "will-redirect"]) {
      contents.on(name, (event, url) => {
        if (url !== allowed) event.preventDefault();
      });
    }
  };
  // Fontapply uses hash routing. Never navigate its preload to another document.
  for (const name of ["will-navigate", "will-redirect"]) {
    main.webContents.on(name, event => event.preventDefault());
  }
  main.webContents.setWindowOpenHandler(({ url }) => {
    if (!URL.canParse(url)) return deny();
    const target = new URL(url);
    if (target.origin !== endpoint.origin || target.pathname !== endpoint.pathname ||
        target.username || target.password || target.hash) return deny();

    // Do not inherit the editor's privileged preload or expose window.opener.
    const studio = new BrowserWindow({
      width: 1340, height: 900, show: false,
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
    });
    studio.webContents.setWindowOpenHandler(deny);
    guard(studio.webContents, target.href);
    // Electron does not display Chromium's beforeunload confirmation.
    // Only an explicit discard may override the renderer's veto.
    studio.webContents.on("will-prevent-unload", event => {
      const choice = dialog.showMessageBoxSync(studio, {
        type: "warning",
        title: "Moji Studio",
        message: "未保存の変更があります。",
        detail: "残す場合は編集に戻り、端末への保存が完了してから閉じてください。",
        buttons: ["編集に戻る", "保存せずに閉じる"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (choice === 1) event.preventDefault();
    });
    studio.loadURL(target.href).then(() => {
      if (!studio.isDestroyed()) studio.show();
    }).catch(() => {
      if (studio.isDestroyed()) return;
      studio.destroy();
      dialog.showErrorBox("Moji Studio", "接続できません。FastAPI の起動と接続先を確認してください。");
    });
    return deny();
  });
}

module.exports = { backendUrl, installMojiWindow };
