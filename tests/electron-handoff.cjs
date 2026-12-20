// Run with Electron after starting Vite and FastAPI (see README).
const { app, BrowserWindow, dialog } = require("electron");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { backendUrl } = require("../electron/moji-window.cjs");

const { mkdtempSync, readFileSync } = require("node:fs");
app.setPath("userData", mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "fontapply-test-")));
require("../electron/main.js");
setTimeout(() => app.exit(2), 45000);

// Generate tiny, distinct test faces through the local API. No installed
// fonts or font binaries in the repository are needed.
async function prepareMix() {
  async function face(char, width) {
    const shape = { em: 1000, width, contours: [{ closed: true, points: [
      {x: 20, y: 0}, {x: 200, y: 700}, {x: 400, y: 0},
    ] }] };
    const body = new FormData();
    body.append("mapping", JSON.stringify({ [char]: shape }));
    const response = await fetch("/api/moji/font/ttf", {method: "POST", body});
    if (!response.ok) throw Error("Fixture export failed " + response.status);
    return addFont(new File([await response.blob()], char + ".ttf"));
  }
  doc.text = "あA";
  doc.useOutlines = false;
  doc.base = await face("あ", 1000);
  doc.rules = [{group:"latin", chars:"", rate:100, font:await face("A", 600)}];
  commit();
  $("persist").click();
}

async function verifyDownload(contents, fmt) {
  const filename = "MojiMix." + fmt;
  const path = require("node:path").join(app.getPath("userData"), filename);
  const done = new Promise((resolve, reject) => {
    contents.session.once("will-download", (event, item, source) => {
      if (source !== contents || item.getFilename() !== filename) {
        event.preventDefault();
        reject(Error("Unexpected download"));
        return;
      }
      item.setSavePath(path);
      item.once("done", (_, state) => resolve(state));
    });
  });
  await contents.executeJavaScript(`$('fontFormat').value='${fmt}'; $('saveFont').click()`, true);
  assert.equal(await done, "completed");
  const bytes = readFileSync(path);
  assert.equal(bytes.readUInt32BE(), fmt === "ttf" ? 0x00010000 : 0x4f54544f);
  const widths = await contents.executeJavaScript(`(async () => {
    const face = await new FontFace("Test${fmt}", "url(data:font/${fmt};base64,${bytes.toString("base64")})").load();
    document.fonts.add(face);
    const pen = document.createElement("canvas").getContext("2d");
    pen.font = "100px Test${fmt}";
    return ["あ", "A"].map(c => Math.round(pen.measureText(c).width));
  })()`);
  assert.deepEqual(widths, [100, 60]);
  console.log(filename, bytes.length, "bytes", widths);
}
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
  async function ready(contents) {
    while (!(await contents.executeJavaScript(
      "!$('reloadGlyphs').disabled && !$('resume').disabled"
    ))) await delay(50);
  }
  await ready(child);
  await child.executeJavaScript(`(${prepareMix.toString()})()`, true);
  await ready(child);
  assert.equal(await child.executeJavaScript("$('unsaved').hidden"), true);
  const saved = await child.executeJavaScript("snapshot()");
  assert.equal(JSON.parse(saved).rules.length, 1);

  let prompts = 0;
  dialog.showMessageBoxSync = (owner, options) => {
    assert.equal(owner, studio);
    assert.equal(options.defaultId, 0);
    assert.equal(options.cancelId, 0);
    return prompts++;
  };
  await child.executeJavaScript("$('addRule').click()", true);
  const veto = once(child, "will-prevent-unload");
  studio.close();
  await veto;
  assert.equal(studio.isDestroyed(), false);
  assert.equal(await child.executeJavaScript("doc.rules.length"), 2);
  const closed = once(studio, "closed");
  studio.close();
  await closed;
  assert.equal(prompts, 2);

  // Use a second read-only project URL without creating backend records.
  const other = new URL(expected);
  other.searchParams.set("project", "901");
  const separate = once(app, "browser-window-created");
  await editor.executeJavaScript(`void window.open(${JSON.stringify(other.href)}, "_blank", "noopener")`, true);
  const [, isolated] = await separate;
  await once(isolated.webContents, "did-finish-load");
  await ready(isolated.webContents);
  assert.equal(await isolated.webContents.executeJavaScript("slot"), "project-901");
  assert.equal(await isolated.webContents.executeJavaScript("doc.rules.length"), 0);
  isolated.destroy();

  const reopened = once(app, "browser-window-created");
  await editor.executeJavaScript('document.querySelector("a[href*=moji]:not([href*=outlines])").click()', true);
  const [, restored] = await reopened;
  await once(restored.webContents, "did-finish-load");
  await ready(restored.webContents);
  assert.equal(await restored.webContents.executeJavaScript("snapshot()"), saved);
  const contents = restored.webContents;
  assert.equal(await contents.executeJavaScript("localFiles.size"), 2);
  assert.equal(await contents.executeJavaScript(`
    $('buildFont').click();
    $('fontDialog').open && !$('fontSources').querySelector('input')
  `, true), true);
  for (const fmt of ["ttf", "otf"]) await verifyDownload(contents, fmt);
  await contents.executeJavaScript("$('closeFont').click()", true);
  assert.equal(await contents.executeJavaScript("snapshot()"), saved);
  const cleanClose = once(restored, "closed");
  restored.close();
  await cleanClose;
  assert.equal(prompts, 2);
  console.log("Electron handoff OK", process.versions.electron, expected);
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
