"use strict";
const $ = (id) => document.getElementById(id),
  ctx = $("stage").getContext("2d");
let doc = preset("星のゲーム"),
  index = 2,
  playing = false,
  last = 0,
  historyBack = [],
  future = [];
const snapshot = () => JSON.stringify(doc);
let saved = snapshot();
function commit(refresh = true) {
  const next = snapshot();
  if (next !== saved) {
    historyBack.push(saved);
    if (historyBack.length > 60) historyBack.shift();
    future = [];
    saved = next;
  }
  if (refresh) ui();
  else draw();
  $("undo").disabled = !historyBack.length;
  $("redo").disabled = !future.length;
}
function restore(from, to) {
  if (!from.length) return;
  to.push(saved);
  saved = from.pop();
  doc = JSON.parse(saved);
  commit();
}
$("undo").onclick = () => restore(historyBack, future);
$("redo").onclick = () => restore(future, historyBack);
function draw() {
  const current = doc.layers[index];
  if ($("part"))
    $("part").textContent =
      splitText(doc.text)
        .slice(current.start - 1, current.end || undefined)
        .join("") || "範囲に文字がありません";
  if ($("stack").children.length)
    $("stack").children[doc.layers.length - 1 - index].textContent =
      (current.visible ? "● " : "○ ") +
      current.name +
      "　" +
      current.start +
      "–" +
      (current.end || "末");
  showAssignments(compose(doc));
  render(ctx, previewDocument(), +$("time").value / 1000);
}
function el(parent, tag, text = "") {
  let node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}
function button(parent, text, action) {
  const b = el(parent, "button", text);
  b.onclick = action;
  return b;
}
function row(parent, title = "") {
  const r = el(parent, "div", title);
  r.className = "row";
  return r;
}
function options(node, map, value) {
  node.replaceChildren();
  for (const [key, title] of Object.entries(map))
    node.add(new Option(title, key));
  node.value = value;
}
function select(parent, map, obj, key, title) {
  const node = el(parent, "select");
  node.setAttribute("aria-label", title);
  options(node, map, obj[key]);
  node.onchange = () => {
    obj[key] = typeof obj[key] === "number" ? Number(node.value) : node.value;
    commit();
  };
}
function field(parent, title, obj, key, type, min, max, fallback) {
  const r = row(parent, title),
    node = el(r, "input");
  node.type = type;
  node.setAttribute("aria-label", title);
  if (min !== undefined) {
    node.min = min;
    node.max = max;
  }
  if (type === "text") node.maxLength = 80;
  if (type === "checkbox") node.checked = obj[key];
  else node.value = obj[key] ?? fallback;
  const out = type === "range" ? el(r, "output", obj[key]) : null;
  node.oninput = () => {
    if (!node.validity.valid || (type === "number" && !node.value)) return;
    obj[key] =
      type === "checkbox"
        ? node.checked
        : min === undefined
          ? node.value
          : +node.value;
    if (out) out.textContent = obj[key];
    draw();
    gradientBar();
  };
  node.onchange = () => commit(false);
  node.onblur = () => {
    if (type === "number") node.value = obj[key] ?? fallback;
  };
}
function gradientBar() {
  const l = doc.layers[index];
  if ($("bar"))
    $("bar").style.background =
      l.mode === "solid"
        ? l.stops[0].color
        : "linear-gradient(to right," +
          l.stops
            .slice()
            .sort((a, b) => a.at - b.at)
            .map((s) => s.color + " " + s.at + "%")
            .join(",") +
          ")";
}
function guide(l) {
  const notes = {
    入力: "入力文字列を一字ずつ分けて、位置と通し番号を付けます。濁点などの結合文字はまとめます。",
    選択: "層の開始・終了で加工する文字を選びます。例えば 2〜4 にすると、長い文字列の中の3字だけを処理します。",
    [types[l.type]]: {
      star: "文字幅の範囲に点を散らして星を配置します。密度で数、シードで位置が変わります。",
      letters:
        "散らした点に指定文字を順番に配置します。再生すると浮き上がります。",
      dot: "文字の前後に四角い格子を作り、密度でマスを間引きます。",
      edge: "輪郭の中心に沿って線を引きます。塗りの下に置くと外側だけ見えます。",
      shadow: "文字の複製をぼかし、X・Y でずらします。塗りの下に置きます。",
      fill: "文字の内側を色で満たします。縁や影の前に置いてください。",
      reveal:
        "位置番号を時間差に変換し、一文字ずつ上に移動させます。元の塗りを隠して再生してみましょう。",
    }[l.type],
    着色: "形を作った後に色を割り当てます。線形では角度を、放射では中心から外への色の変化を指定します。",
    合成: "背面から順に層を重ねます。上の層ほど手前に見えます。透明度と順序を変えて比べてください。",
  };
  $("nodes").replaceChildren();
  for (const key in notes) {
    const b = button($("nodes"), key, () => {
      for (const x of $("nodes").children) x.className = "";
      b.className = "active";
      $("help").textContent = notes[key];
    });
    if (key === types[l.type]) b.click();
  }
}
function settings(l) {
  const p = $("settings");
  p.replaceChildren();
  field(p, "表示", l, "visible", "checkbox");
  field(p, "層名", l, "name", "text");
  el(p, "h2", "文字の範囲");
  field(p, "開始", l, "start", "number", 1, 80);
  field(p, "終了（0 は末尾）", l, "end", "number", 0, 80);
  const part = splitText(doc.text)
    .slice(l.start - 1, l.end || undefined)
    .join("");
  el(p, "small", part || "範囲に文字がありません").id = "part";
  for (const key of ["x", "y"])
    field(p, key.toUpperCase(), l, key, "range", -400, 400);
  field(p, "不透明度", l, "opacity", "range", 0, 100);
  if (!["fill", "reveal"].includes(l.type))
    field(
      p,
      l.type === "shadow" ? "ぼかし" : "サイズ",
      l,
      "size",
      "range",
      1,
      100,
    );
  if (["letters", "star", "dot"].includes(l.type)) {
    field(p, "密度", l, "density", "range", 0, 100);
    field(p, "シード", l, "seed", "number", 0, 9999);
    if (l.type === "letters") field(p, "粒の文字", l, "symbol", "text");
  }
  el(p, "h2", "着色");
  select(
    p,
    {
      solid: "単色",
      linear: "線形グラデーション",
      radial: "放射グラデーション",
    },
    l,
    "mode",
    "着色",
  );
  if (l.mode === "linear") field(p, "角度", l, "angle", "range", 0, 360);
  el(p, "div").id = "bar";
  gradientBar();
  l.stops.forEach((s, i) => {
    if (i && l.mode === "solid") return;
    const r = row(p);
    field(r, "色" + (i + 1), s, "color", "color");
    if (l.mode !== "solid") {
      field(r, "位置 %", s, "at", "number", 0, 100);
      if (l.stops.length > 2)
        button(r, "×", () => {
          l.stops.splice(i, 1);
          commit();
        });
    }
  });
  if (l.mode !== "solid" && l.stops.length < 12)
    button(p, "＋ 分岐点", () => {
      l.stops.push({ color: "#ffffff", at: 50 });
      commit();
    });
  guide(l);
  editGraph(l);
}
const rangeBoxes = [...$("fontRanges").querySelectorAll('input[type="checkbox"]')];
for (const box of rangeBoxes) box.onchange = () => {
  doc.exportRanges = rangeBoxes.filter(b => b.checked).map(b => b.value);
  commit(false);
};
$("fontFamily").oninput = e => {
  doc.fontFamily = e.target.value;
  commit(false);
};
$("extraGlyphs").oninput = e => {
  doc.extraGlyphs = e.target.value;
  commit(false);
};
$("videoSeconds").oninput = e => {
  if (!e.target.validity.valid) return;
  doc.videoSeconds = e.target.valueAsNumber;
  commit(false);
};
$("videoSeconds").onblur = e => {
  if (!e.target.validity.valid) e.target.value = doc.videoSeconds ?? 4;
};

function ui() {
  for (const box of rangeBoxes) box.checked = !!doc.exportRanges?.includes(box.value);
  $("fontFamily").value = doc.fontFamily ?? "";
  $("extraGlyphs").value = doc.extraGlyphs ?? "";
  $("videoSeconds").value = doc.videoSeconds ?? 4;
  index = Math.min(index, doc.layers.length - 1);
  $("copy").value = doc.text;
  $("bg").value = doc.bg;
  $("clearBg").checked = doc.transparent;
  const names = [doc.base, ...doc.rules.map((r) => r.font)],
    missing = names.filter((n) => !Object.hasOwn(fonts, n));
  $("missing").textContent = missing.length
    ? "再追加が必要な書体 " + missing.join(", ")
    : "端末の書体を使用。Noto Sans JP がない場合は CJK JP または代替書体で表示します。";
  const choices = Object.fromEntries(
    [...Object.keys(fonts), ...names].map((n) => [n, n]),
  );
  options($("base"), choices, doc.base);
  $("rules").replaceChildren();
  doc.rules.forEach((r, i) => {
    const box = el($("rules"), "div");
    el(box, "hr");
    const priority = row(box, "ルール " + (i + 1));
    for (const step of [-1, 1]) {
      const target = i + step;
      const moveRule = button(priority, step < 0 ? "↑" : "↓", () => {
        [doc.rules[i], doc.rules[target]] = [doc.rules[target], doc.rules[i]];
        commit();
      });
      moveRule.disabled = target < 0 || target >= doc.rules.length;
      moveRule.setAttribute(
        "aria-label",
        "ルール" + (i + 1) + (step < 0 ? "を上へ" : "を下へ"),
      );
    }
    el(box, "small").className = "rule-count";
    select(box, groups, r, "group", "対象");
    if (r.group === "custom") field(box, "対象文字", r, "chars", "text");
    select(box, choices, r, "font", "書体");
    if (linked)
      field(box, "保存字形よりこの書体を優先", r, "preferFont", "checkbox");
    field(box, "開始位置", r, "start", "number", 1, 80, 1);
    field(box, "終了位置（0 は末尾）", r, "end", "number", 0, 80, 0);
    field(box, "%", r, "rate", "range", 0, 100);
    button(box, "解除", () => {
      doc.rules.splice(i, 1);
      commit();
    });
  });
  $("stack").replaceChildren();
  doc.layers.forEach((l, i) => {
    const b = button(
      $("stack"),
      (l.visible ? "● " : "○ ") +
        l.name +
        "　" +
        l.start +
        "–" +
        (l.end || "末"),
      () => {
        index = i;
        ui();
      },
    );
    if (index === i) b.className = "active";
    $("stack").prepend(b);
  });
  $("remove").disabled = doc.layers.length === 1;
  $("up").disabled = index === doc.layers.length - 1;
  $("down").disabled = !index;
  $("clone").disabled = $("add").disabled = doc.layers.length >= 32;
  $("rangeRule").disabled = $("addRule").disabled = doc.rules.length >= 16;
  $("description").textContent =
    "元レシピ ・ " + doc.key + "　" + recipes[doc.key][7];
  settings(doc.layers[index]);
  draw();
}
function add(l) {
  index = doc.layers.push(l) - 1;
  commit();
}
function move(dir) {
  const a = doc.layers;
  [a[index], a[index + dir]] = [a[index + dir], a[index]];
  index += dir;
  commit();
}
$("up").onclick = () => move(1);
$("down").onclick = () => move(-1);
$("remove").onclick = () => {
  doc.layers.splice(index, 1);
  commit();
};
$("clone").onclick = () => add(structuredClone(doc.layers[index]));
options($("kind"), types, "star");
$("add").onclick = () => add(layer($("kind").value));
$("rangeRule").onclick = () => {
  const input = $("copy");
  const range = ruleRange(
    input.value,
    input.selectionStart,
    input.selectionEnd,
  );
  if (!range) {
    $("status").textContent = "テキスト欄で文字を選択してください。";
    input.focus();
    return;
  }
  doc.rules.push({
    ...range,
    group: "all",
    chars: "",
    font: doc.base === "明朝" ? "ゴシック" : "明朝",
    rate: 100,
  });
  commit();
  $("status").textContent =
    range.start + "〜" + range.end + "文字目にルールを追加しました。";
  $("rules").lastElementChild.querySelector('[aria-label="書体"]').focus();
};
$("addRule").onclick = () => {
  doc.rules.push({ group: "all", chars: "", font: "明朝", rate: 50 });
  commit();
};
$("noto").onclick = () => {
  doc.base = "Noto Sans JP";
  doc.useOutlines = false;
  doc.rules = [];
  commit();
};
$("base").onchange = (e) => {
  doc.base = e.target.value;
  commit();
};
$("copy").oninput = (e) => {
  doc.text = e.target.value;
  draw();
};
$("copy").onchange = () => commit();
$("bg").oninput = (e) => {
  doc.bg = e.target.value;
  draw();
};
$("bg").onchange = () => commit(false);
$("clearBg").onchange = (e) => {
  doc.transparent = e.target.checked;
  commit();
};
for (const key in recipes)
  button($("recipes"), key, () => {
    const next = preset(key, doc.text);
    if ($("lockFonts").checked) {
      next.base = doc.base;
      next.rules = structuredClone(doc.rules);
    }
    const { exportRanges, extraGlyphs, videoSeconds, fontFamily } = doc;
    doc = { ...next, useOutlines: !!doc.useOutlines, exportRanges, extraGlyphs, videoSeconds, fontFamily };
    index = 2;
    commit();
  });
// Keep fractional progress instead of rounding every update to the slider step.
let previewFrame = 0;
function animate(now) {
  if (!playing) return;
  if (now - last >= 32) {
    previewFrame = (previewFrame + (now - last) / (doc.videoSeconds ?? 4)) % 1000;
    $("time").value = previewFrame;
    last = now;
    render(ctx, previewDocument(), +$("time").value / 1000);
  }
  requestAnimationFrame(animate);
}
$("play").onclick = () => {
  playing = !playing;
  $("play").textContent = playing ? "Ⅱ 停止" : "▶ 再生";
  if (playing) {
    previewFrame = +$("time").value;
    last = performance.now();
    requestAnimationFrame(animate);
  }
};
$("time").oninput = () => {
  previewFrame = +$("time").value;
  last = performance.now();
  draw();
};
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function exportPng(canvas, name) {
  canvas.toBlob((blob) => {
    if (blob) download(blob, name);
    else $("status").textContent = "PNG を作成できませんでした。";
  }, "image/png");
}
$("png").onclick = () =>
  exportPng($("stage"), mixing ? "moji-mix.png" : "moji.png");
$("layerPng").onclick = () => {
  const selected = doc.layers[index];
  const run = splitText(doc.text).slice(
    selected.start - 1,
    selected.end || undefined,
  );
  if (!run.length || !selected.opacity) {
    $("status").textContent = "選択層の文字範囲と不透明度を確認してください。";
    return;
  }
  // Render off-screen at the same size and position for compositing in other apps.
  const canvas = document.createElement("canvas");
  canvas.width = $("stage").width;
  canvas.height = $("stage").height;
  render(
    canvas.getContext("2d"),
    {
      ...doc,
      transparent: true,
      layers: [{ ...selected, visible: true }],
    },
    $("time").valueAsNumber / 1000,
  );
  exportPng(canvas, "moji-layer-" + (index + 1) + "-" + selected.type + ".png");
};
$("save").onclick = () =>
  download(new Blob([snapshot()], { type: "application/json" }), "moji.json");
$("font").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const name = await addFont(f);
    doc.base = name;
    commit();
    $("status").textContent = "書体を追加しました";
  } catch {
    $("status").textContent = "フォントを読み込めません";
  } finally {
    e.target.value = "";
  }
};
const localFiles = new Map();
async function addFont(f) {
  const bytes = await f.arrayBuffer();
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 8),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
  const name = "File " + f.name.slice(0, 74) + " · " + digest,
    id = "local" + crypto.randomUUID().replaceAll("-", "");
  if (localFiles.has(name)) return name;
  const face = await new FontFace(id, bytes).load();
  document.fonts.add(face);
  fonts[name] = id;
  // Older JSON documents referred to fonts by filename alone.
  const legacy = "File " + f.name.slice(0, 90);
  if (!Object.hasOwn(fonts, legacy))
    Object.defineProperty(fonts, legacy, { value: id, enumerable: false });

  localFiles.set(name, f);
  return name;
}
function validate(d) {
  const str = (s) => typeof s === "string" && s.length <= 100;
  const num = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const color = (v) => str(v) && /^#[0-9a-f]{6}$/i.test(v);
  const list = (arr, min, max, test) =>
    Array.isArray(arr) && num(arr.length, min, max) && arr.every(test);
  const known = (obj, key) => str(key) && Object.hasOwn(obj, key);
  return (
    d?.version === 1 &&
    (d.videoSeconds === undefined || num(d.videoSeconds, 1, 30)) &&
    (d.fontFamily === undefined || (str(d.fontFamily) && d.fontFamily.length <= 32 &&
      !/[\r\n]/.test(d.fontFamily))) &&
    (d.extraGlyphs === undefined || (typeof d.extraGlyphs === "string" &&
      d.extraGlyphs.length <= 512 && !/[\r\n]/.test(d.extraGlyphs))) &&
    (d.exportRanges === undefined || list(d.exportRanges, 0, rangeBoxes.length,
      value => rangeBoxes.some(box => box.value === value))) &&
    (d.useOutlines === undefined || typeof d.useOutlines === "boolean") &&
    str(d.text) &&
    d.text.length <= 80 &&
    known(recipes, d.key) &&
    color(d.bg) &&
    typeof d.transparent === "boolean" &&
    str(d.base) &&
    list(
      d.rules,
      0,
      16,
      (r) =>
        known(groups, r.group) &&
        str(r.font) &&
        str(r.chars) &&
        (r.preferFont === undefined || typeof r.preferFont === "boolean") &&
        (r.start === undefined || num(r.start, 1, 80)) &&
        (r.end === undefined || num(r.end, 0, 80)) &&
        num(r.rate, 0, 100),
    ) &&
    list(
      d.layers,
      1,
      32,
      (l) =>
        known(types, l.type) &&
        validGraph(l.graph) &&
        (!(["star", "letters", "dot"].includes(l.type)) ||
          !l.graph?.nodes.some(n => glyphMotion.includes(n.op))) &&
        str(l.name) &&
        str(l.symbol) &&
        typeof l.visible === "boolean" &&
        num(l.start, 1, 80) &&
        num(l.end, 0, 80) &&
        num(l.x, -400, 400) &&
        num(l.y, -400, 400) &&
        num(l.opacity, 0, 100) &&
        num(l.size, 1, 100) &&
        num(l.density, 0, 100) &&
        num(l.seed, 0, 9999) &&
        num(l.angle, 0, 360) &&
        ["linear", "radial", "solid"].includes(l.mode) &&
        list(l.stops, 2, 12, (s) => num(s.at, 0, 100) && color(s.color)),
    )
  );
}
$("open").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 250000) throw Error();
    const data = JSON.parse(await file.text());
    if (!validate(data)) throw Error();
    doc = data;
    index = 0;
    commit();
    $("status").textContent = "読み込みました";
  } catch {
    $("status").textContent = "非対応または壊れたプロジェクトです";
  } finally {
    e.target.value = "";
  }
};

function editGraph(layer) {
  const panel = $("graphEditor");
  panel.replaceChildren();
  const graph = layer.graph ?? { nodes: [], output: 0 };
  const nodes = graph.nodes;
  const ports = { 0: "元の層" };
  nodes.forEach((n, i) => ports[i + 1] = (i + 1) + " " + geometryOps[n.op][0]);
  el(panel, "h2", "接続を編集 ・ " + layer.name);
  el(panel, "small", "入力元を選んでつなぎます。出力につながった部品だけが描画されます。");
  const addRow = row(panel);
  const kind = el(addRow, "select");
  kind.id = "geometryKind";
  kind.setAttribute("aria-label", "ノードの種類");
  const particlesOnly = ["star", "letters", "dot"].includes(layer.type);
  const choices = Object.fromEntries(Object.entries(geometryOps)
    .filter(([key]) => !particlesOnly || !glyphMotion.includes(key))
    .map(([key, value]) => [key, value[0]]));
  options(kind, choices, Object.hasOwn(choices, panel.dataset.kind) ? panel.dataset.kind : "x");
  kind.onchange = () => panel.dataset.kind = kind.value;
  button(addRow, "＋ ノード追加", () => {
    const op = kind.value;
    layer.graph = graph;
    graph.output = nodes.push({ op, input: graph.output, value: geometryOps[op][3] });
    commit();
  }).disabled = nodes.length >= 12;
  if (nodes.length) graphCopyControls(panel, layer);
  if (nodes.length) drawWires(panel, layer, ports);
  nodes.forEach((n, i) => {
    const id = i + 1;
    const block = el(panel, "article");
    const line = row(block, ports[id] + " ← ");
    const allowed = { ...ports };
    for (let p = 1; p <= nodes.length; p++) {
      if (geometryPath({ nodes, output: p }).includes(id)) delete allowed[p];
    }
    select(line, allowed, n, "input", "入力元 " + id);
    button(line, "削除", () => {
      const remap = p => {
        const source = p === id ? n.input : p;
        return source > id ? source - 1 : source;
      };
      nodes.splice(i, 1);
      for (const other of nodes) other.input = remap(other.input);
      graph.output = remap(graph.output);
      if (!nodes.length) delete layer.graph;
      commit();
    });
    const [, min, max, , hint] = geometryOps[n.op];
    field(block, "値 " + id, n, "value", "number", min, max);
    el(block, "small", hint);
  });
  if (nodes.length) {
    select(row(panel, "出力 ← "), ports, graph, "output", "ノード出力");
    const route = geometryPath(graph).reverse().map(id => ports[id]);
    el(panel, "p", ["元の層", ...route, "出力"].join(" → "));
  }
}

// Copy the whole graph, including disconnected branches and layout. Each
// destination owns its copy so later edits never affect another layer.
function graphCopyControls(panel, source) {
  if (doc.layers.length < 2) return;
  const group = el(panel, "details");
  group.id = "graphCopy";
  el(group, "summary", "他の層にもノードをコピー");
  el(group, "small", "色・文字範囲・層の位置は維持します。コピー後は層ごとに編集できます。");
  const glyphOnly = source.graph.nodes.some(n => glyphMotion.includes(n.op));
  const targets = [];
  const actions = row(group);
  const list = el(group, "div");
  const apply = button(group, "選択した層にコピー", () => {
    const chosen = targets.filter(t => t.box.checked && !t.box.disabled);
    if (!chosen.length) return;
    const existing = chosen.filter(t => t.layer.graph?.nodes.length);
    if (existing.length && !confirm(
      "次の層の既存ノードを置き換えますか？\n" +
      existing.map(t => t.label).join("\n")
    )) return;
    for (const t of chosen) t.layer.graph = structuredClone(source.graph);
    commit();
    notice(chosen.length + " 層にノードをコピーしました。元に戻す操作で一括解除できます。");
  });
  function update() {
    const count = targets.filter(t => t.box.checked && !t.box.disabled).length;
    apply.disabled = !count;
    apply.textContent = count ? count + " 層にコピー" : "コピー先を選択してください";
  }
  doc.layers.forEach((layer, i) => {
    if (layer === source) return;
    const textLayer = ["fill", "edge", "shadow", "reveal"].includes(layer.type);
    const line = el(list, "label");
    line.className = "row";
    const box = el(line, "input");
    box.type = "checkbox";
    box.value = i;
    box.disabled = glyphOnly && !textLayer;
    box.onchange = update;
    const label = (i + 1) + " ・ " + layer.name + "（" + types[layer.type] + "）";
    line.append(label);
    if (box.disabled) el(line, "small", "文字単位の動きは対象外");
    else if (layer.graph?.nodes.length) el(line, "small", "既存ノードあり");
    targets.push({layer, box, label, textLayer});
  });
  button(actions, "文字の層を選択", () => {
    for (const t of targets) t.box.checked = t.textLayer;
    update();
  });
  button(actions, "選択を解除", () => {
    for (const t of targets) t.box.checked = false;
    update();
  });
  apply.id = "applyGraphCopy";
  update();
}
