"use strict";

// Both layouts share port selection, cycle checks and undo.
function drawWires(panel, layer, ports) {
  const graph = layer.graph;
  const rows = graph.nodes.length + 1;
  const live = geometryPath(graph);
  const free = graph.free;
  const controls = row(panel);
  button(controls, free ? "一覧に戻す" : "自由配置", () => {
    graph.free = !free;
    commit();
  });
  if (free) button(controls, "整列", () => {
    for (const node of graph.nodes) delete node.pos;
    commit();
  });
  const hint = el(panel, "p");
  hint.setAttribute("role", "status");
  const viewport = el(panel, "div");
  viewport.style.overflowX = "auto";
  const board = el(viewport, "div");
  board.className = "wires";
  board.classList.toggle("free", !!free);
  const width = free ? 620 : 1000;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", free ? "0 0 620 468" : "0 0 1000 " + rows * 48);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  board.append(svg);
  const y = i => i * 48 + 24;
  const positions = graph.nodes.map((n, i) =>
    n.pos ?? [14 + (i % 3) * 210, 68 + Math.floor(i / 3) * 94]);
  const edges = [];
  function curve(path, from, x, end) {
    const [left, top] = from ? positions[from - 1] : [14, 8];
    const a = free ? left + 170 : 360;
    const b = free ? top + 22 : y(from);
    if (free && x < a) {
      const mid = (b + end) / 2;
      const right = Math.min(618, a + 14);
      const left = Math.max(2, x - 14);
      path.setAttribute("d", `M${a} ${b} Q${right} ${b} ${right} ${mid} L${left} ${mid} Q${left} ${end} ${x} ${end}`);
      return;
    }
    const bend = free ? Math.max(24, Math.abs(x - a) / 2) : 150;
    path.setAttribute("d", `M${a} ${b} C${a+bend} ${b} ${x-bend} ${end} ${x} ${end}`);
  }
  function redraw() {
    edges.forEach(({path, input}, i) => {
      const [left, top] = positions[i] ?? [436, 416];
      curve(path, input, free ? left : 640, free ? top + 22 : y(i));
    });
  }
  const cards = [];
  if (free) {
    for (let i = 0; i <= rows; i++) {
      const card = el(board, "div");
      cards.push(card);
      card.className = "wireCard";
      const node = graph.nodes[i - 1];
      function place(x, y) {
        card.style.left = x + "px";
        card.style.top = y + "px";
      }
      if (!node) {
        place(...(i ? [436, 416] : [14, 8]));
        continue;
      }
      place(...positions[i - 1]);
      const grip = button(card, ports[i], () => {});
      grip.className = "grip";
      grip.setAttribute("aria-label", "移動 " + ports[i]);
      let start;
      function move(x, y) {
        const pos = [Math.min(450, Math.max(0, Math.round(x))),
                     Math.min(424, Math.max(0, Math.round(y)))];
        positions[i - 1] = pos;
        place(...pos);
        redraw();
      }
      grip.onpointerdown = e => {
        if (!e.isPrimary || e.button !== 0) return;
        const [x, y] = positions[i - 1];
        start = [e.clientX - x, e.clientY - y];
        grip.setPointerCapture(e.pointerId);
      };
      grip.onpointermove = e => {
        if (start) move(e.clientX - start[0], e.clientY - start[1]);
      };
      grip.onpointerup = () => {
        if (!start) return;
        start = null;
        node.pos = positions[i - 1];
        commit(false);
      };
      grip.onpointercancel = () => { start = null; ui(); };
      grip.onkeydown = e => {
        const delta = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]}[e.key];
        if (!delta) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        move(...positions[i-1].map((v, j) => v + step * delta[j]));
        node.pos = positions[i-1];
        commit(false);
      };
    }
  }

  let selected = null;
  const sources = [];
  function choose(id) {
    selected = id;
    sources.forEach((b, i) => b.setAttribute("aria-pressed", String(i === id)));
    hint.textContent = id === null
      ? free ? "名前をドラッグ、または矢印キーで移動。●から○へ接続します。" : "左から右へドラッグ、または順に選択。紫の線が描画中の経路です。"
      : ports[id] + " → ○の接続先を選択。Esc で取り消し。";
  }
  function connect(target) {
    if (selected === null) {
      hint.textContent = "先に●の出力元を選んでください。";
      return;
    }
    const next = structuredClone(graph);
    if (target === rows) next.output = selected;
    else next.nodes[target - 1].input = selected;
    if (!validGraph(next)) {
      choose(null);
      hint.textContent = "循環するため接続できません。元の配線を維持しました。";
      return;
    }
    layer.graph = next;
    commit();
    panel.querySelector('[data-to="' + target + '"]').focus({preventScroll: true});
  }
  board.onkeydown = e => {
    if (e.key === "Escape") choose(null);
  };
  for (let i = 0; i < rows; i++) {
    let dragged = false;
    const from = button(cards[i] ?? board, free && i ? "" : ports[i], event => {
      if (!dragged || event.detail === 0) choose(selected === i ? null : i);
    });
    sources.push(from);
    from.dataset.from = i;
    from.setAttribute("aria-label", "接続元 " + ports[i]);
    from.toggleAttribute("data-live", !i || live.includes(i));
    const target = i + 1;
    const label = target === rows ? "最終出力" : ports[target];
    const to = button(cards[target] ?? board, free && target !== rows ? "" : label, () => connect(target));
    to.dataset.to = target;
    to.setAttribute("aria-label", "接続先 " + label);
    const input = target === rows ? graph.output : graph.nodes[i].input;
    const active = target === rows || live.includes(target);
    to.toggleAttribute("data-live", active);
    const path = document.createElementNS(svg.namespaceURI, "path");
    svg.append(path);
    edges.push({path, input});
    path.toggleAttribute("data-live", active);

    let preview, start;
    from.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      from.setPointerCapture(e.pointerId);
      dragged = false;
      start = [e.clientX, e.clientY];
    };
    from.onpointermove = e => {
      if (!from.hasPointerCapture(e.pointerId) || Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 5) return;
      choose(i);
      const rect = board.getBoundingClientRect();
      preview?.remove();
      preview = document.createElementNS(svg.namespaceURI, "path");
      svg.append(preview);
      curve(preview, i, (e.clientX - rect.left) * width / rect.width, e.clientY - rect.top);
      preview.setAttribute("class", "preview");
    };
    from.onlostpointercapture = () => {
      preview?.remove();
      preview = null;
    };
    from.onpointerup = e => {
      if (!preview) return;
      dragged = true;
      const dest = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-to]");
      if (dest && board.contains(dest)) connect(Number(dest.dataset.to));
      else choose(null);
    };
  }
  redraw();
  choose(null);
}
