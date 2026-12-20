"use strict";

// Two fixed banks keep every port reachable without panning or zooming.
function drawWires(panel, layer, ports) {
  const graph = layer.graph;
  const rows = graph.nodes.length + 1;
  const live = geometryPath(graph);
  const hint = el(panel, "p");
  hint.setAttribute("role", "status");
  const board = el(panel, "div");
  board.className = "wires";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 1000 " + rows * 48);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  board.append(svg);
  const y = i => i * 48 + 24;
  function wire(from, x, end) {
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", "M360 " + y(from) + " C510 " + y(from) + " 490 " + end + " " + x + " " + end);
    svg.append(path);
    return path;
  }

  let selected = null;
  const sources = [];
  function choose(id) {
    selected = id;
    sources.forEach((b, i) => b.setAttribute("aria-pressed", String(i === id)));
    hint.textContent = id === null
      ? "左から右へドラッグ、または順に選択。紫の線が描画中の経路です。"
      : ports[id] + " → 右側の接続先を選択。Esc で取り消し。";
  }
  function connect(target) {
    if (selected === null) {
      hint.textContent = "先に左側の出力元を選んでください。";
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
    const from = button(board, ports[i], event => {
      if (!dragged || event.detail === 0) choose(selected === i ? null : i);
    });
    sources.push(from);
    from.dataset.from = i;
    from.setAttribute("aria-label", "接続元 " + ports[i]);
    from.toggleAttribute("data-live", !i || live.includes(i));
    const target = i + 1;
    const label = target === rows ? "最終出力" : ports[target];
    const to = button(board, label, () => connect(target));
    to.dataset.to = target;
    to.setAttribute("aria-label", "接続先 " + label);
    const input = target === rows ? graph.output : graph.nodes[i].input;
    const active = target === rows || live.includes(target);
    to.toggleAttribute("data-live", active);
    wire(input, 640, y(i)).toggleAttribute("data-live", active);

    let preview, start;
    from.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      from.setPointerCapture(e.pointerId);
      dragged = false;
      start = e.clientX;
    };
    from.onpointermove = e => {
      if (!from.hasPointerCapture(e.pointerId) || Math.abs(e.clientX - start) < 5) return;
      choose(i);
      const rect = board.getBoundingClientRect();
      preview?.remove();
      preview = wire(i, (e.clientX - rect.left) * 1000 / rect.width, e.clientY - rect.top);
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
  choose(null);
}
