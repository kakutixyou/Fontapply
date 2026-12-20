// Run with Electron after starting Vite and FastAPI (see README).
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { backendUrl } = require("../electron/moji-window.cjs");

const { mkdtempSync } = require("node:fs");
app.setPath("userData", mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "fontapply-test-")));
require("../electron/main.js");
setTimeout(() => app.exit(2), 25000);
app.whenReady().then(async () => {
  const main = BrowserWindow.getAllWindows()[0];
  const editor = main.webContents;
  await once(editor, "did-finish-load");
  await editor.executeJavaScript("location.hash = '#/font-studio'");
  const link = 'document.querySelector("a[href*=outlines]")';
  while (!(await editor.executeJavaScript("!!" + link))) await delay(100);
  const expected = await editor.executeJavaScript(link + ".href");
  assert.equal(new URL(expected).origin, new URL(backendUrl()).origin);
  const opened = once(app, "browser-window-created");
  await editor.executeJavaScript(link + ".click()", true);
  const [, studio] = await opened;
  const child = studio.webContents;
  await once(child, "did-finish-load");
  assert.equal(child.getURL(), expected);
  assert.equal(await child.executeJavaScript(
    "!!document.querySelector('#stage') && !window.opener && !window.electronAPI && typeof require === 'undefined'"
  ), true);
  await child.executeJavaScript("location.href = '/docs'");
  await editor.executeJavaScript("void window.open('https://example.invalid/')", true);
  await editor.executeJavaScript("location.href = '/other'");
  await delay(300);
  assert.equal(new URL(editor.getURL()).hash, "#/font-studio");
  assert.equal(child.getURL(), expected);
  assert.equal(BrowserWindow.getAllWindows().length, 2);
  console.log("Electron handoff OK", process.versions.electron, expected);
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
