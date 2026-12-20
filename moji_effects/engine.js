"use strict";
const types = {
  fill: "塗り",
  edge: "縁取り",
  shadow: "影",
  star: "星",
  letters: "文字の粒",
  dot: "ドット",
  reveal: "文字の出現",
};
const groups = {
  all: "全字",
  latin: "英字",
  number: "数字",
  kana: "ひらがな",
  kata: "カタカナ",
  han: "漢字",
  custom: "指定した文字",
};
const patterns = {
  all: /\S/u,
  latin: /\p{Script=Latin}/u,
  number: /\p{Nd}/u,
  kana: /\p{Script=Hiragana}/u,
  kata: /\p{Script=Katakana}/u,
  han: /\p{Script=Han}/u,
};
const fonts = {
  "Noto Sans JP": '"Noto Sans JP","Noto Sans CJK JP",sans-serif',
  明朝: '"Noto Serif JP","Noto Serif CJK JP","Yu Mincho",serif',
  ゴシック: "sans-serif",
  Serif: "serif",
  Mono: "monospace",
  Arial: "Arial,sans-serif",
};
const segmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });
function splitText(text) {
  return Array.from(segmenter.segment(text), (s) => s.segment);
}
function random(i) {
  const v = Math.sin(i * 317.147 + 5) * 42317;
  return v - Math.floor(v);
}
// DOM input selections use UTF-16 offsets. Rules use 1-based grapheme positions.
function ruleRange(text, start, end) {
  if (start >= end) return null;
  let first,
    last,
    position = 0;
  for (const { segment, index } of segmenter.segment(text)) {
    position++;
    if (index >= end) break;
    if (index + segment.length > start) {
      first ??= position;
      last = position;
    }
  }
  return first ? { start: first, end: last } : null;
}
function compose(doc) {
  const chars = splitText(doc.text).map((char, i) => ({
    char,
    i,
    font: doc.base,
  }));
  const totals = doc.rules.map((r, ruleIndex) => {
    const custom = r.group === "custom" ? new Set(splitText(r.chars)) : null;
    const targets = chars.filter(({ char, i }) => {
      if (i + 1 < (r.start ?? 1) || (r.end && i + 1 > r.end)) return false;
      return custom ? custom.has(char) : patterns[r.group].test(char);
    });
    const n = Math.round((targets.length * r.rate) / 100);
    targets
      .sort((a, b) => random(a.i) - random(b.i))
      .slice(0, n)
      .forEach((c) => {
        c.font = r.font;
        c.ruleIndex = ruleIndex;
      });
    return n + "/" + targets.length;
  });
  return { chars, totals };
}
function layer(type, color = "#ffffff", end = color) {
  return {
    type,
    name: types[type],
    visible: true,
    start: 1,
    end: 0,
    x: 0,
    y: type === "shadow" ? 18 : 0,
    opacity: 100,
    size: type === "edge" ? 22 : type === "dot" ? 24 : 14,
    density: 50,
    seed: 3,
    symbol: "ABC",
    mode: color === end ? "solid" : "linear",
    angle: 90,
    stops: [
      { at: 0, color },
      { at: 100, color: end },
    ],
  };
}
const recipes = {
  料理: [
    "明朝",
    "Serif",
    "#43251a",
    "#fff9bf",
    "#ffad57",
    "#a5381c",
    "letters",
    "＋✳",
    "温かい明朝と欧文セリフ。英字と数字を切り替えます。",
  ],
  クリスマス: [
    "明朝",
    "Serif",
    "#073d38",
    "#fffde0",
    "#ffcb60",
    "#a02235",
    "star",
    "★",
    "明朝と欧文セリフに金色の星を散らします。",
  ],
  ハロウィン: [
    "ゴシック",
    "Serif",
    "#251337",
    "#ffde61",
    "#ff7429",
    "#7235b4",
    "letters",
    "!?",
    "太いゴシックと欧文セリフを紫の縁でまとめます。",
  ],
  デジタル: [
    "Noto Sans JP",
    "Mono",
    "#101937",
    "#e1ffff",
    "#35e9ff",
    "#3949bd",
    "dot",
    "01",
    "日本語ゴシックと等幅英数字に四角い粒を重ねます。",
  ],
  星のゲーム: [
    "Noto Sans JP",
    "Arial",
    "#25194e",
    "#fffcc0",
    "#ffab37",
    "#7944de",
    "star",
    "★",
    "ゴシックと Arial の英数字。再生で星がきらめきます。",
  ],
};
function preset(key, text = "星あつめ +100") {
  const [base, font, bg, a, b, edge, effect, symbol] = recipes[key];
  const fx = layer(effect, b);
  fx.symbol = symbol;
  fx.opacity = effect === "dot" ? 38 : 85;
  return {
    version: 1,
    key,
    text,
    base,
    bg,
    transparent: false,
    rules: ["latin", "number"].map((group) => ({
      group,
      font,
      rate: 100,
      chars: "",
    })),
    layers: [
      layer("shadow", "#0b0929"),
      layer("edge", edge),
      layer("fill", a, b),
      fx,
    ],
  };
}
function paint(ctx, l, left, right) {
  const stops = l.stops.slice().sort((a, b) => a.at - b.at);
  if (l.mode === "solid") return l.stops[0].color;
  const x = (left + right) / 2,
    w = Math.max(1, (right - left) / 2),
    r = (l.angle * Math.PI) / 180;
  const d = Math.abs(Math.cos(r)) * w + Math.abs(Math.sin(r)) * 110;
  const dx = Math.cos(r) * d,
    dy = Math.sin(r) * d;
  const g =
    l.mode === "radial"
      ? ctx.createRadialGradient(x, 450, 0, x, 450, Math.max(w, 130))
      : ctx.createLinearGradient(x - dx, 450 - dy, x + dx, 450 + dy);
  stops.forEach((s) => g.addColorStop(s.at / 100, s.color));
  return g;
}
function particles(ctx, l, left, right, t) {
  const symbols = splitText(l.symbol || "★");
  const step = l.size + 4;
  if (l.type === "dot") {
    for (let x = left; x < right; x += step)
      for (let y = 300; y < 600; y += step) {
        const k = x * 15 + y + l.seed;
        if (random(k) * 100 < l.density) {
          const w =
            l.size * (0.7 + 0.29 * Math.sin(6.283 * t + random(k + 1) * 6));
          ctx.fillRect(x, y, w, w);
        }
      }
    return;
  }
  ctx.font = "bold " + l.size * 2 + "px sans-serif";
  ctx.textAlign = "center";
  for (let i = 0; i < l.density; i++) {
    const k = i * 13 + l.seed;
    const x = left + random(k) * (right - left),
      y = 450 + (random(k + 1) - 0.5) * 690;
    const phase = (t + random(k + 2)) % 1;
    ctx.save();
    ctx.translate(x, y - 40 * phase);
    ctx.scale(Math.sin(phase * Math.PI), Math.sin(phase * Math.PI));
    if (l.type === "letters") ctx.fillText(symbols[i % symbols.length], 0, 0);
    else {
      ctx.beginPath();
      for (let j = 0; j < 10; j++) {
        const a = (j * Math.PI) / 5 - Math.PI / 2 + phase * 1.256,
          r = l.size * (j % 2 ? 0.43 : 1.2);
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}
function render(ctx, doc, t) {
  ctx.clearRect(0, 0, 1600, 900);
  if (!doc.transparent) {
    ctx.fillStyle = doc.bg;
    ctx.fillRect(0, 0, 1600, 900);
  }
  const { chars } = compose(doc);
  const font = (c, size) =>
    "900 " +
    size +
    "px " +
    (Object.hasOwn(fonts, c.font) ? fonts[c.font] : fonts["Noto Sans JP"]);
  let width = 0;
  for (const c of chars) {
    ctx.font = font(c, 240);
    c.shape = shapeFor(doc, c.char, c.ruleIndex);
    c.width = c.shape
      ? (240 * c.shape.width) / c.shape.em
      : ctx.measureText(c.char).width;
    width += c.width;
  }
  const scale = Math.min(1, 1360 / Math.max(1, width));
  let x = 800 - (width * scale) / 2;
  for (const c of chars) {
    c.x = x;
    x += c.width * scale;
    c.right = x;
  }
  for (const l of doc.layers) {
    const run = chars.slice(l.start - 1, l.end || undefined);
    if (!l.visible || !run.length) continue;
    ctx.save();
    const perGlyph = usesGlyphMotion(l);
    if (!perGlyph) {
      applyGeometry(ctx, l.graph, t);
      ctx.translate(l.x, l.y);
    }
    ctx.globalAlpha = l.opacity / 100;
    ctx.lineJoin = "round";
    ctx.textBaseline = "middle";
    const left = run[0].x,
      right = run.at(-1).right;
    ctx.fillStyle = ctx.strokeStyle = paint(ctx, l, left, right);
    if (["star", "letters", "dot"].includes(l.type))
      particles(ctx, l, left, right, t);
    else {
      ctx.lineWidth = l.size * scale;
      if (l.type === "shadow") ctx.filter = "blur(" + l.size + "px)";
      run.forEach((c, i) => {
        if (perGlyph) {
          ctx.save();
          applyGeometry(ctx, l.graph, t, c);
          ctx.translate(l.x, l.y);
        }
        ctx.font = font(c, 240 * scale);
        if (l.type === "edge") drawChar(ctx, c, 450, scale, true);
        else {
          const p =
            l.type === "reveal"
              ? Math.min(1, Math.max(0, t * (run.length + 1) - i))
              : 1;
          ctx.globalAlpha = (p * l.opacity) / 100;
          drawChar(ctx, c, 450 + 80 * (1 - p), scale, false);
        }
        if (perGlyph) ctx.restore();
      });
    }
    ctx.restore();
  }
}

// Only project overrides replace system font glyphs. Coordinates are absolute,
// y-up and in design units. Both editor and generator point formats are stored.
const savedShapes = new Map();
function shapeFor(doc, char, ruleIndex) {
  // Only the winning rule may bypass a project outline at this position.
  if (ruleIndex !== undefined && doc.rules[ruleIndex].preferFont)
    return undefined;
  return doc.useOutlines ? savedShapes.get(char) : undefined;
}
function outlinePath(g) {
  const path = new Path2D();
  for (const contour of g.contours) {
    const pts = contour.points;
    if (!pts.length) continue;
    const first = pts[0].pos ?? pts[0];
    path.moveTo(first.x, first.y);
    for (let i = 1; i < pts.length + Number(contour.closed); i++) {
      const a = pts[i - 1],
        b = pts[i % pts.length],
        q = b.pos ?? b;
      const out = a.handleOut ?? a.handle_out,
        inc = b.handleIn ?? b.handle_in;
      if (out || inc) {
        const u = out ?? a.pos ?? a,
          v = inc ?? q;
        path.bezierCurveTo(u.x, u.y, v.x, v.y, q.x, q.y);
      } else path.lineTo(q.x, q.y);
    }
    if (contour.closed) path.closePath();
  }
  return path;
}
function drawChar(ctx, c, y, scale, edge) {
  if (!c.shape) {
    if (edge) ctx.strokeText(c.char, c.x, y);
    else ctx.fillText(c.char, c.x, y);
    return;
  }
  const path = new Path2D(),
    k = (240 * scale) / c.shape.em;
  path.addPath(
    c.shape.path,
    new DOMMatrix([k, 0, 0, -k, c.x, y + (c.shape.cap * k) / 2]),
  );
  if (edge) ctx.stroke(path);
  else ctx.fill(path);
}

// A layer's input is port zero. Positive ports refer to node positions (1-based).
const glyphMotion = ["ripple", "rock", "pulse"];
function usesGlyphMotion(layer) {
  return geometryPath(layer.graph).some(id => glyphMotion.includes(layer.graph.nodes[id - 1].op));
}
function animatedLayer(layer) {
  return !["edge", "fill", "shadow"].includes(layer.type) ||
    usesGlyphMotion(layer) ||
    geometryPath(layer.graph).some(id => ["wave", "spin"].includes(layer.graph.nodes[id - 1].op));
}
const geometryOps = {
  ripple: ["文字の波", -300, 300, 72, "波の高さ（px）。隣の文字が1周の8分の1ずつ遅れて上下します。"],
  rock: ["文字の首振り", -180, 180, 20, "各文字の中心を軸に左右に傾けます。値は最大角度です。"],
  pulse: ["文字の鼓動", 0, 90, 25, "各文字を順に拡大縮小します。25なら75％〜125％の間で動きます。"],
  x: ["横移動", -800, 800, 100, "横方向の距離（px）。負の値で左へ移動します。"],
  y: ["縦移動", -450, 450, -80, "縦方向の距離（px）。負の値で上へ移動します。"],
  rotate: ["回転", -360, 360, 15, "画面中央を軸に回転します（度）。移動との順番で軌道が変わります。"],
  scale: ["拡大縮小", 10, 200, 120, "中央を基準に大きさを変えます。100％で等倍です。"],
  wave: ["上下に揺らす", -400, 400, 60, "再生中に指定した振幅（px）で一往復します。"],
  spin: ["回転アニメ", -1080, 1080, 360, "再生が一周する間に回す角度です。"],
};

function validGraph(g) {
  if (g === undefined) return true;
  if (!Array.isArray(g?.nodes) || g.nodes.length > 12) return false;
  const port = n => Number.isInteger(n) && n >= 0 && n <= g.nodes.length;
  if (!port(g.output) || (g.free !== undefined && typeof g.free !== "boolean")) return false;
  for (const node of g.nodes) {
    if (!node || typeof node.op !== "string" || !Object.hasOwn(geometryOps, node.op)) return false;
    if (node.pos !== undefined && (!Array.isArray(node.pos) || node.pos.length !== 2 ||
        !node.pos.every((v, i) => Number.isInteger(v) && v >= 0 && v <= (i ? 424 : 450)))) return false;
    const [, min, max] = geometryOps[node.op];
    if (!port(node.input) || !Number.isInteger(node.value) ||
        node.value < min || node.value > max) return false;
  }
  // Check disconnected branches too, before they can be selected.
  for (let i = 1; i <= g.nodes.length; i++) {
    let steps = 0;
    for (let p = i; p; p = g.nodes[p - 1].input)
      if (++steps > g.nodes.length) return false;
  }
  return true;
}

function geometryPath(graph) {
  const path = [];
  for (let p = graph?.output; p; p = graph.nodes[p - 1].input) path.push(p);
  return path;
}

function applyGeometry(ctx, graph, t, glyph) {
  if (!graph?.output) return;
  // Absolute positions keep separately ranged fill, edge and shadow in sync.
  const phase = glyph ? Math.sin(2 * Math.PI * (t - glyph.i / 8)) : 0;
  const center = glyph ? (glyph.x + glyph.right) / 2 - 800 : 0;
  ctx.translate(800, 450);
  // Canvas post-multiplies, so visit the output first.
  for (const id of geometryPath(graph)) {
    const { op, value } = graph.nodes[id - 1];
    switch (op) {
      case "ripple": ctx.translate(0, value * phase); break;
      case "rock":
      case "pulse": {
        ctx.translate(center, 0);
        if (op === "rock") ctx.rotate(value * phase * Math.PI / 180);
        else {
          const factor = 1 + value * phase / 100;
          ctx.scale(factor, factor);
        }
        ctx.translate(-center, 0);
        break;
      }
      case "x": ctx.translate(value, 0); break;
      case "y": ctx.translate(0, value); break;
      case "rotate": ctx.rotate(value * Math.PI / 180); break;
      case "spin": ctx.rotate(value * t * Math.PI / 180); break;
      case "wave": ctx.translate(0, value * Math.sin(2 * Math.PI * t)); break;
      case "scale": ctx.scale(value / 100, value / 100); break;
    }
  }
  ctx.translate(-800, -450);
}
