"use strict";
const params = new URLSearchParams(location.search);
const linked =
  params.has("project") && /^\d{1,15}$/.test(params.get("project"));
const project = linked ? Number(params.get("project")) : null;
const slot = linked ? "project-" + project : "standalone";
const notice = (text) => ($("notice").textContent = text);
let mixing = params.get("mode") === "mix";
const neutral = layer("fill", "#242335");
function previewDocument() {
  return mixing
    ? { ...doc, bg: "#ffffff", transparent: false, layers: [neutral] }
    : doc;
}
// The editor's undo cursor changes on every commit. A disk checkpoint changes
// only after a successful IndexedDB transaction or a completed restore.
const unsaved = document.createElement("strong");
unsaved.id = "unsaved";
unsaved.textContent = "● 未保存";
unsaved.hidden = true;
$("persist").before(unsaved);
let checkpoint;
// Compare geometry only when a new collection arrives, never on each frame.
let outlineKeys = new Map();
let savedKeys = outlineKeys;
const changes = document.createElement("small");
changes.id = "outlineChanges";
$("notice").after(changes);
function compareOutlines() {
  const keys = new Set([...savedKeys.keys(), ...outlineKeys.keys()]);
  const changed = [...keys].filter(
    (k) => savedKeys.get(k) !== outlineKeys.get(k),
  );
  const sample = changed
    .slice(0, 12)
    .map((k) => (k === " " ? "空白" : k))
    .join("・");
  changes.textContent = changed.length
    ? "未保存の字形 " +
      changed.length +
      " 字（" +
      sample +
      (changed.length > 12 ? "…" : "") +
      "）"
    : "";
  changes.hidden = !changed.length;
}
compareOutlines();
let writing = false;
function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = true;
}
function refreshDirty() {
  const dirty = writing || !changes.hidden || snapshot() !== checkpoint;
  unsaved.hidden = !dirty;
  if (dirty) window.addEventListener("beforeunload", warnBeforeLeaving);
  else window.removeEventListener("beforeunload", warnBeforeLeaving);
}
function showAssignments({ chars, totals }) {
  refreshDirty();
  $("outlines").checked = !!doc.useOutlines;
  const applied = totals.map(() => 0);
  let outlines = 0,
    alternate = 0;
  $("mapping").textContent = chars
    .map((c) => {
      const label = c.char === " " ? "空白" : c.char;
      if (shapeFor(doc, c.char, c.ruleIndex)) {
        outlines++;
        return label + " → 保存字形";
      }
      if (c.font !== doc.base) alternate++;
      const rule = c.ruleIndex;
      if (rule !== undefined) applied[rule]++;
      const source = rule === undefined ? "ベース" : "ルール " + (rule + 1);
      return label + " → " + c.font + "（" + source + "）";
    })
    .join("　");
  $("rules")
    .querySelectorAll(".rule-count")
    .forEach((node, i) => {
      node.textContent =
        "選択 " + totals[i] + " 字 ・ 最終適用 " + applied[i] + " 字";
    });
  $("count").textContent =
    "全 " +
    chars.length +
    " 字　ベース " +
    (chars.length - outlines - alternate) +
    " 字 ・ 別書体 " +
    alternate +
    " 字 ・ 保存字形 " +
    outlines +
    " 字";
}
function mode() {
  document.body.classList.toggle("mix", mixing);
  $("png").textContent = mixing ? "混植見本を PNG 出力" : "作品を PNG 出力";
  $("layerPng").hidden = mixing;
  $("switchMode").textContent = mixing
    ? "この混植を Moji Studio で加工 →"
    : "← 混植に戻る";
  $("projectLabel").textContent = linked
    ? "Fontapply / " + (project || "共通")
    : "Fontapply";
  if (mixing && playing) $("play").click();
  draw();
}
$("switchMode").onclick = () => {
  mixing = !mixing;
  mode();
};
$("useSaved").hidden = $("reloadGlyphs").hidden = !linked;
$("outlines").onchange = () => {
  doc.useOutlines = $("outlines").checked;
  commit();
};
// Keep outline failures visible even when local restoration succeeds.
const glyphStatus = document.createElement("small");
glyphStatus.setAttribute("role", "status");
$("notice").after(glyphStatus);
function outlineNotice(text) {
  glyphStatus.textContent = text;
}
// Keep raw coordinates alongside browser-only Path2D objects.
let outlineData = null;
let outlineGeneration = 0;
// Outline updates have their own history so they never revert layer changes.
const previousOutlines = [];
const nextOutlines = [];
$("outlineHistory").hidden = !linked;
function syncOutlineButtons() {
  $("undoOutlines").disabled = !previousOutlines.length;
  $("redoOutlines").disabled = !nextOutlines.length;
}
function stepOutlines(from, to) {
  if (!from.length) return;
  const current = outlineData;
  installOutlines(from.at(-1), false, true);
  from.pop();
  to.push(current);
  syncOutlineButtons();
  outlineNotice(
    from === previousOutlines
      ? "字形更新を戻しました。"
      : "字形更新をやり直しました。",
  );
  draw();
}
$("undoOutlines").onclick = () => stepOutlines(previousOutlines, nextOutlines);
$("redoOutlines").onclick = () => stepOutlines(nextOutlines, previousOutlines);
function installOutlines(data, restored, replay = false) {
  const { metrics, glyphs } = data;
  if (
    !Number.isFinite(metrics.units_per_em) ||
    metrics.units_per_em <= 0 ||
    !Number.isFinite(metrics.cap_height)
  )
    throw Error();
  const next = new Map();
  const keys = new Map();
  const xy = (point) => (point ? [point.x, point.y] : null);
  for (const [hex, g] of Object.entries(glyphs)) {
    if (!Number.isFinite(g.width) || g.width <= 0) throw Error();
    const char = String.fromCodePoint(parseInt(hex, 16));
    keys.set(
      char,
      JSON.stringify([
        metrics.units_per_em,
        metrics.cap_height,
        g.width,
        g.contours.map((c) => [
          c.closed,
          c.points.map((p) => [
            xy(p.pos ?? p),
            xy(p.handleIn ?? p.handle_in),
            xy(p.handleOut ?? p.handle_out),
          ]),
        ]),
      ]),
    );
    next.set(char, {
      width: g.width,
      path: outlinePath(g),
      em: metrics.units_per_em,
      cap: metrics.cap_height,
    });
  }
  if (restored) {
    previousOutlines.length = nextOutlines.length = 0;
  } else if (
    !replay &&
    outlineData &&
    (keys.size !== outlineKeys.size ||
      [...keys].some(([char, key]) => outlineKeys.get(char) !== key))
  ) {
    previousOutlines.push(outlineData);
    if (previousOutlines.length > 10) previousOutlines.shift();
    nextOutlines.length = 0;
  }
  syncOutlineButtons();
  savedShapes.clear();
  next.forEach((v, k) => savedShapes.set(k, v));

  outlineGeneration++;
  if (restored || (!outlineData && loadedRevision === null && !writing))
    savedKeys = keys;
  outlineKeys = keys;
  compareOutlines();
  outlineData = data;
  outlineNotice(
    restored
      ? "保存時の字形を復元（" +
          next.size +
          " 字）。最新版は「字形を再取得」で反映できます。"
      : "Fontapply から " + next.size + " 字を取得しました。",
  );
}
$("partialOutlines").hidden = !linked;
$("refreshSelected").onclick = () => {
  const chars = new Set(splitText($("outlineChars").value));
  if (!chars.size) return outlineNotice("更新する文字を入力してください。");
  return reloadGlyphs(false, chars);
};

function mergeSelected(data, chars) {
  // One collection has one coordinate system. Never rescale untouched letters.
  const { metrics, glyphs } = outlineData;
  if (
    metrics.units_per_em !== data.metrics.units_per_em ||
    metrics.cap_height !== data.metrics.cap_height
  ) {
    outlineNotice("字形の基準サイズが異なるため、一部更新を中止しました。");
    return;
  }
  const merged = { ...glyphs };
  let count = 0;
  for (const [hex, glyph] of Object.entries(data.glyphs)) {
    const char = String.fromCodePoint(parseInt(hex, 16));
    if (!chars.has(char)) continue;
    merged[hex] = glyph;
    count++;
  }
  if (count) installOutlines({ metrics, glyphs: merged }, false);
  outlineNotice(
    "指定した " +
      chars.size +
      " 字のうち " +
      count +
      " 字を取得しました。残りは保持しました。" +
      (doc.useOutlines
        ? ""
        : "表示するには「保存字形を優先」をオンにしてください。"),
  );
  draw();
}
async function reloadGlyphs(preferSaved = false, chars = null) {
  $("refreshSelected").disabled = true;
  $("reloadGlyphs").disabled = true;
  const generation = outlineGeneration;
  try {
    const res = await fetch(
      "../api/glyphs/saved/outlines?project_id=" + project,
      { cache: "no-store" },
    );
    if (!res.ok) throw Error();
    const data = await res.json();
    if (generation !== outlineGeneration) return;
    if (chars) return mergeSelected(data, chars);
    installOutlines(data, false);
    if (preferSaved && !doc.useOutlines) {
      doc.useOutlines = true;
      return commit(false);
    }
    draw();
  } catch {
    if (generation !== outlineGeneration) return;
    outlineNotice(
      "保存字形の取得に失敗しました。接続とプロジェクトを確認してください。前の取得結果または指定書体を使用します。",
    );
  } finally {
    $("reloadGlyphs").disabled = false;
    $("refreshSelected").disabled = !outlineData;
  }
}
$("reloadGlyphs").onclick = () => reloadGlyphs();
// One transactional snapshot per origin and project. Fonts never leave this device.
// A new tab has not read any saved document yet. Legacy documents have revision 0.
let loadedRevision = null;
class SaveConflict extends Error {}
async function workspace(data, expected = loadedRevision) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("fontapply-moji", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("projects");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("projects", data ? "readwrite" : "readonly");
      const store = tx.objectStore("projects");
      // Check and write inside the same transaction, including across tabs.
      const req = store.get(slot);
      let conflict = false;
      req.onsuccess = () => {
        if (!data) return;
        const current = req.result ? (req.result.revision ?? 0) : null;
        if (current !== expected) {
          conflict = true;
          return;
        }
        store.put({ ...data, revision: (current ?? 0) + 1 }, slot);
      };
      tx.oncomplete = () => {
        if (conflict) return reject(new SaveConflict());
        resolve(data ? (expected ?? 0) + 1 : req.result);
      };
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
function storageBusy(busy) {
  $("persist").disabled = $("resume").disabled = busy;
}
$("persist").onclick = async () => {
  storageBusy(true);
  try {
    if (linked && doc.useOutlines && !outlineData)
      return notice(
        "保存字形が未取得です。取得後に保存するか、保存字形の優先を解除してください。",
      );
    const used = new Set([doc.base, ...doc.rules.map((r) => r.font)]);
    const files = [...used]
      .filter((n) => n.startsWith("File "))
      .map((n) => {
        const pair = [...localFiles].find(([name]) => fonts[name] === fonts[n]);
        if (!pair) throw Error();
        return pair[1];
      });
    const submitted = snapshot();
    const submittedKeys = outlineKeys;
    writing = true;
    refreshDirty();
    loadedRevision = await workspace({
      doc: structuredClone(doc),
      files,
      outlines: outlineData,
      view: {
        frame: $("time").valueAsNumber,
        layer: index,
        lockFonts: $("lockFonts").checked,
      },
    });
    checkpoint = submitted;
    savedKeys = submittedKeys;
    compareOutlines();
    notice(
      changes.hidden && snapshot() === checkpoint
        ? "この端末のプロジェクトに保存しました。使用中の追加書体も含みます。"
        : "保存開始時の内容を保存しました。その後の編集は未保存です。",
    );
  } catch (error) {
    if (error instanceof SaveConflict) {
      return notice(
        "未読の保存データがあります。上書きしませんでした。現在の編集を JSON で保存してから「端末から復元」で最新版を確認してください。",
      );
    }
    notice(
      "保存できませんでした。追加書体と端末の空き容量を確認してください。",
    );
  } finally {
    writing = false;
    refreshDirty();
    storageBusy(false);
  }
};
async function restoreWorkspace(automatic = false) {
  storageBusy(true);
  const before = snapshot();
  const beforeGeneration = outlineGeneration;
  try {
    const data = await workspace();
    if (!data) {
      if (!automatic) notice("この端末に保存データがありません。");
      return;
    }
    if (!validate(data.doc)) throw Error();
    for (const f of data.files) await addFont(f);
    const names = [data.doc.base, ...data.doc.rules.map((r) => r.font)];
    if (
      names.some(
        (n) =>
          n.startsWith("File ") &&
          !localFiles.has(n) &&
          !Object.hasOwn(fonts, n),
      )
    )
      throw Error();
    if (snapshot() !== before || beforeGeneration !== outlineGeneration)
      return notice("復元中に編集がありました。現在の編集を維持しました。");
    if (linked && data.outlines) installOutlines(data.outlines, true);
    doc = data.doc;
    loadedRevision = data.revision ?? 0;
    // Resume paused so PNG export reproduces the frame the user saved.
    if (playing) $("play").click();
    const { frame, layer, lockFonts } = data.view ?? {};
    index =
      Number.isInteger(layer) && layer >= 0 && layer < doc.layers.length
        ? layer
        : 0;
    $("time").value =
      Number.isInteger(frame) && frame >= 0 && frame <= 1000
        ? frame
        : $("time").defaultValue;
    $("lockFonts").checked = typeof lockFonts === "boolean" ? lockFonts : true;
    // The initial sample is not a user edit and must not become the first undo.
    checkpoint = snapshot();
    if (automatic) saved = checkpoint;
    commit();
    notice("混植と演出を復元しました。");
  } catch {
    notice("復元できませんでした。保存データと書体を確認してください。");
  } finally {
    storageBusy(false);
  }
}
$("resume").onclick = () => restoreWorkspace();
if (linked) {
  doc.useOutlines = true;
  doc.text =
    splitText(params.get("text") || "A")
      .slice(0, 1)
      .join("") + " 日本語 ABC 123";
  doc.rules = [];
  saved = snapshot();
}
checkpoint = snapshot();
commit();
mode();
async function openProject() {
  $("reloadGlyphs").disabled = true;
  if (mixing) await restoreWorkspace(true);
  const latest = params.get("outlines") === "latest";
  if (!outlineData || latest) await reloadGlyphs(latest);
  else {
    $("reloadGlyphs").disabled = false;
    $("refreshSelected").disabled = false;
  }
}
if (linked) openProject();

// A static cmap can only map each Unicode scalar once. Never silently
// replace conflicting positional choices with the last occurrence.
function fontManifest() {
  const map = new Map();
  const shapes = new Map(
    Object.entries(outlineData?.glyphs ?? {}).map(([hex, glyph]) => [
      String.fromCodePoint(parseInt(hex, 16)),
      { em: outlineData.metrics.units_per_em, width: glyph.width, contours: glyph.contours },
    ]),
  );
  // Keep positional and percentage assignments in the preview intact.
  const current = compose(doc).chars;
  const seen = new Set(current.map(c => c.char));
  const extra = new Set();
  for (const box of $("fontRanges").querySelectorAll("input:checked")) {
    const [first, last, ...symbols] = [...box.value];
    for (let code = first.codePointAt(0); code <= last.codePointAt(0); code++)
      extra.add(String.fromCodePoint(code));
    for (const symbol of symbols) extra.add(symbol);
  }
  for (const char of splitText($("extraGlyphs").value)) extra.add(char);
  const text = [...extra].filter(char => !seen.has(char)).join("");
  const rules = doc.rules.map(rule =>
    (rule.start ?? 1) > 1 || rule.end ? { ...rule, rate: 0 } : rule
  );
  const added = compose({ ...doc, rules, text }).chars;
  for (const { char, font, ruleIndex } of [...current, ...added]) {
    if ([...char].length !== 1)
      throw Error("複数の文字コードを含む字形には対応していません。");
    const value = shapeFor(doc, char, ruleIndex) ? shapes.get(char) : font;
    if (!value) throw Error("字形が取得できません。");
    if (map.has(char) && map.get(char) !== value)
      throw Error("「" + char + "」の書体が複数あります。同じ文字の指定を統一してください。");
    map.set(char, value);
  }
  if (!map.size) throw Error("文字を入力してください。");
  return Object.fromEntries(map);
}
$("fontManifest").onclick = () => {
  try {
    if ($("resume").disabled || (linked && doc.useOutlines &&
        (!outlineData || $("reloadGlyphs").disabled)))
      throw Error("作品と保存字形の読み込みを確認してください。");
    const data = JSON.stringify(fontManifest(), null, 2);
    download(new Blob([data], { type: "application/json" }), "moji-font.json");
    notice("合成用 JSON を出力しました。書体ファイルは含みません。README の手順で合成できます。");
  } catch (error) {
    notice(error.message);
  }
};
