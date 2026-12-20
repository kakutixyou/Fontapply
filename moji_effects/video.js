"use strict";

// Record the same renderer as the PNG exporter on a separate canvas.
// The editor is modal during export, so live font assignments stay stable.
(() => {
  const start = $("exportWebm");
  const status = $("videoStatus");
  const seconds = $("videoSeconds");
  const modal = $("videoDialog");
  const progress = $("videoProgress");
  const mime =
    window.MediaRecorder &&
    HTMLCanvasElement.prototype.captureStream &&
    ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm"].find(
      (type) => MediaRecorder.isTypeSupported(type),
    );
  if (!mime) {
    start.disabled = true;
    status.textContent =
      "このブラウザーでは WebM を保存できません。最新版の Chrome か Edge をお試しください。";
    return;
  }

  start.onclick = () => {
    if (start.disabled || !seconds.reportValidity()) return;
    if ((linked && $("reloadGlyphs").disabled) || $("resume").disabled) {
      status.textContent = "書体と作品の読み込みが終わってからお試しください。";
      return;
    }
    if (playing) $("play").click();
    const duration = seconds.valueAsNumber * 1000;
    const scene = { ...structuredClone(doc), transparent: false };
    const canvas = document.createElement("canvas");
    canvas.width = $("stage").width;
    canvas.height = $("stage").height;
    const context = canvas.getContext("2d", { alpha: false });
    let stream,
      recorder,
      timer,
      deadline,
      finished = false,
      complete = false;
    const parts = [];
    function finish(message) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      document.removeEventListener("visibilitychange", visibility);
      if (recorder?.state === "recording") recorder.stop();
      stream?.getTracks().forEach((track) => track.stop());
      modal.close();
      start.disabled = false;
      status.textContent = message;
    }
    function visibility() {
      if (document.hidden) finish("タブが非表示になったため中止しました。");
    }
    const cancel = () => finish("書き出しを中止しました。");
    const fail = () =>
      finish("動画を作成できませんでした。秒数を短くして再試行してください。");
    $("cancelVideo").onclick = cancel;
    modal.oncancel = cancel;
    start.disabled = true;
    progress.value = 0;
    modal.showModal();
    document.addEventListener("visibilitychange", visibility);
    try {
      // Preserve layer order. Cache only the contiguous static background.
      const firstMotion = scene.layers.findIndex(
        (l) => l.visible && (geometryPath(l.graph).some(id => ["wave", "spin"].includes(l.graph.nodes[id - 1].op)) || !["edge", "fill", "shadow"].includes(l.type)),
      );
      const cut = firstMotion < 0 ? scene.layers.length : firstMotion;
      const background = canvas.cloneNode();
      const foreground = canvas.cloneNode();
      const overlay = foreground.getContext("2d");
      render(
        background.getContext("2d"),
        { ...scene, layers: scene.layers.slice(0, cut) },
        0,
      );
      const motion = {
        ...scene,
        layers: scene.layers.slice(cut),
        transparent: true,
      };
      context.drawImage(background, 0, 0);
      stream = canvas.captureStream(30);
      recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 6000000,
      });
      recorder.ondataavailable = (e) => {
        if (!finished && e.data.size) parts.push(e.data);
      };
      recorder.onerror = fail;
      recorder.onstop = () => {
        if (finished) return;
        if (!complete || !parts.length) return fail();
        download(new Blob(parts, { type: "video/webm" }), "moji.webm");
        finish("WebM を出力しました（" + duration / 1000 + " 秒設定）。");
      };
      recorder.start();
      const begin = performance.now();
      deadline = setTimeout(fail, duration + 10000);
      function frame() {
        if (finished) return;
        try {
          const elapsed = performance.now() - begin;
          if (elapsed >= duration) {
            complete = true;
            recorder.stop();
            return;
          }
          render(overlay, motion, elapsed / duration);
          context.drawImage(background, 0, 0);
          context.drawImage(foreground, 0, 0);
          progress.value = (100 * elapsed) / duration;
          const next = ((Math.floor((elapsed * 30) / 1000) + 1) * 1000) / 30;
          timer = setTimeout(
            frame,
            Math.max(1, begin + next - performance.now()),
          );
        } catch {
          fail();
        }
      }
      frame();
    } catch {
      fail();
    }
  };
})();
