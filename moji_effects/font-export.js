"use strict";
(() => {
  const dialog = $("fontDialog");
  const status = $("fontStatus");
  let active;
  $("closeFont").onclick = () => dialog.close();
  dialog.onclose = () => active?.abort();
  $("buildFont").onclick = () => {
    if (!["127.0.0.1", "localhost", "[::1]"].includes(location.hostname))
      return notice("この端末の FastAPI から開くか、合成用 JSON を使ってください。");
    if ($("resume").disabled || (linked && doc.useOutlines &&
        (!outlineData || $("reloadGlyphs").disabled)))
      return notice("作品と保存字形の読み込みを確認してください。");
    let map;
    try {
      map = fontManifest();
    } catch (error) {
      return notice(error.message);
    }
    const names = new Set(Object.values(map).filter(v => typeof v === "string"));
    if (names.size > 16) return notice("書体を16種類以内にしてください。");
    const fields = $("fontSources");
    fields.replaceChildren();
    const groups = new Map();
    for (const [char, source] of Object.entries(map)) {
      const key = typeof source === "string" ? source : null;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(char === " " ? "␣" : char);
    }
    function breakdown(key) {
      const chars = groups.get(key);
      const details = el(fields, "details");
      el(details, "summary", (key === null ? "Fontapply 保存字形" : "収録文字") + " ・ " + chars.length + " 字");
      const text = el(details, "p", chars.join(" "));
      text.style.overflowWrap = "anywhere";
      text.style.maxHeight = "8em";
      text.style.overflow = "auto";
    }
    if (groups.has(null)) breakdown(null);
    const files = [];
    for (const name of names) {
      const label = document.createElement("label");
      label.style.display = "block";
      label.textContent = name + " ";
      const file = [...localFiles].find(([key]) => fonts[key] === fonts[name])?.[1];
      if (file && /\.(ttf|otf)$/i.test(file.name)) {
        label.append("（追加済みの書体を使用）");
        files.push(() => file);
      } else {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".ttf,.otf";
        input.required = true;
        label.append(input);
        files.push(() => input.files[0]);
      }
      fields.append(label);
      breakdown(name);
    }
    status.textContent = Object.keys(map).length + " 文字";
    $("fontForm").onsubmit = async event => {
      event.preventDefault();
      if (active) return;
      const body = new FormData();
      const family = $("fontFamily").value.trim() || "Moji Mix";
      // Reject bad names before transferring potentially large font files.
      if (!/^[\p{L}\p{N} _-]{1,32}$/u.test(family) || !/[\p{L}\p{N}]/u.test(family)) {
        status.textContent = "書体名には文字か数字を含め、記号は半角空白・ハイフン・下線を使ってください。";
        $("fontFamily").focus();
        return;
      }
      body.append("family", family);
      body.append("mapping", JSON.stringify(map));
      for (const read of files) body.append("source", read(), "source.font");
      const fmt = $("fontFormat").value;
      active = new AbortController();
      $("saveFont").disabled = true;
      status.textContent = "合成中…";
      try {
        const response = await fetch("/api/moji/font/" + fmt, {
          method: "POST", body, signal: active.signal, redirect: "error",
        });
        if (!response.ok) {
          status.textContent = (await response.json()).detail || "合成できませんでした。";
          return;
        }
        const blob = await response.blob();
        if (blob.type !== "font/" + fmt) throw Error();
        download(blob, (family === "Moji Mix" ? "MojiMix" : "Moji-" + family) + "." + fmt);
        status.textContent = "ダウンロードを開始しました。";
      } catch {
        status.textContent = "FastAPI の起動と接続先を確認してください。";
      } finally {
        active = null;
        $("saveFont").disabled = false;
      }
    };
    dialog.showModal();
  };
})();
