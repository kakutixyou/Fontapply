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
function showAssignments() {
  $("outlines").checked = !!doc.useOutlines;
  $("mapping").textContent = compose(doc)
    .chars.map(
      (c) => c.char + " → " + (shapeFor(doc, c.char) ? "保存字形" : c.font),
    )
    .join("　");
}
function mode() {
  document.body.classList.toggle("mix", mixing);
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
async function reloadGlyphs() {
  $("reloadGlyphs").disabled = true;
  try {
    const res = await fetch(
      "../api/glyphs/saved/outlines?project_id=" + project,
      { cache: "no-store" },
    );
    if (!res.ok) throw Error();
    const { metrics, glyphs } = await res.json();
    const next = new Map();
    for (const [hex, g] of Object.entries(glyphs)) {
      next.set(String.fromCodePoint(parseInt(hex, 16)), {
        width: g.width,
        path: outlinePath(g),
        em: metrics.units_per_em,
        cap: metrics.cap_height,
      });
    }
    savedShapes.clear();
    next.forEach((v, k) => savedShapes.set(k, v));
    notice(
      "保存済みの字形 " +
        next.size +
        " 字を取得。混植を保ったまま画面を切り替えられます。",
    );
    draw();
  } catch {
    notice(
      "保存字形の取得に失敗しました。接続とプロジェクトを確認してください。前の取得結果または指定書体を使用します。",
    );
  } finally {
    $("reloadGlyphs").disabled = false;
  }
}
$("reloadGlyphs").onclick = reloadGlyphs;
// One transactional snapshot per origin and project. Fonts never leave this device.
async function workspace(data) {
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
      const req = data ? store.put(data, slot) : store.get(slot);
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
$("persist").onclick = async () => {
  try {
    const used = new Set([doc.base, ...doc.rules.map((r) => r.font)]);
    const files = [...used]
      .filter((n) => n.startsWith("File "))
      .map((n) => {
        const pair = [...localFiles].find(([name]) => fonts[name] === fonts[n]);
        if (!pair) throw Error();
        return pair[1];
      });
    await workspace({ doc: structuredClone(doc), files });
    notice(
      "この端末のプロジェクトに保存しました。使用中の追加書体も含みます。",
    );
  } catch {
    notice(
      "保存できませんでした。追加書体と端末の空き容量を確認してください。",
    );
  }
};
$("resume").onclick = async () => {
  try {
    const data = await workspace();
    if (!data) return notice("この端末に保存データがありません。");
    if (!validate(data.doc)) throw Error();
    for (const f of data.files) await addFont(f);
    doc = data.doc;
    index = 0;
    commit();
    notice("混植と演出を復元しました。");
  } catch {
    notice("復元できませんでした。保存データと書体を確認してください。");
  }
};
if (linked) {
  doc.useOutlines = true;
  doc.text =
    splitText(params.get("text") || "A")
      .slice(0, 1)
      .join("") + " 日本語 ABC 123";
  doc.rules = [];
  saved = snapshot();
  reloadGlyphs();
}
commit();
mode();
