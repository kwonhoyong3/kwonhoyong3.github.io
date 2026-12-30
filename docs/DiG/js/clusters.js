// Interactive 1: K-means clusters of DDPM features over the photo (as Fig. 1(a) of the paper). The grid is drawn
// blocky (its real resolution); pointing at a cell (hover or tap) highlights its cluster.
import { hexToRgb, loadImage, loadLabelMap } from "./labelmap.js";
import { drawOver, labelImage, toCanvas } from "./raster.js";
import { h, makeError, makeStage, makeThumbs } from "./ui.js";

export function mountClusters(root, data) {
  const cl = data.clusters;
  const exs = cl.examples;
  const colors = cl.colors.map(hexToRgb);
  const st = { ex: 0, k: cl.defaultK, alpha: 0.55, hl: -1, token: 0, img: null, map: null };

  const thumbs = makeThumbs((i) => {
    st.ex = i;
    st.hl = -1;
    render();
  });
  thumbs.set(exs);
  const stage = makeStage();
  stage.canvas.dataset.highlight = "-1";
  const kInput = h("input", { type: "range", name: "k", min: cl.k[0], max: cl.k[cl.k.length - 1], step: 1,
                              value: st.k, "aria-label": "Number of clusters K",
                              oninput: (e) => { st.k = Number(e.target.value); st.hl = -1; render(); } });
  const readout = h("span", { class: "page-readout", "aria-live": "polite" });
  const alpha = h("input", { type: "range", name: "alpha", min: 0, max: 1, step: 0.05, value: st.alpha,
                             "aria-label": "Overlay opacity", oninput: (e) => { st.alpha = Number(e.target.value); draw(); } });
  const error = makeError();
  root.replaceChildren(
    thumbs.el,
    h("div", { class: "page-controls" }, h("label", { class: "page-step" }, "Clusters (K)", kInput), readout,
      h("label", { class: "page-step" }, "Opacity", alpha)),
    stage.el,
    error,
  );

  async function render() {
    const my = ++st.token;
    stage.canvas.dataset.ready = "0";
    const ex = exs[st.ex];
    thumbs.select(st.ex);
    readout.textContent = `K = ${st.k}`;
    try {
      const [img, map] = await Promise.all([loadImage(ex.image), loadLabelMap(ex.maps[String(st.k)])]);
      if (my !== st.token) return;
      st.img = img;
      st.map = map;
      stage.size(ex.w, ex.h);
      draw();
      stage.canvas.setAttribute("aria-label", `Example ${st.ex + 1}: the photo with ${st.k} clusters of DDPM ` +
                                "features drawn over it");
      error.hidden = true;
      stage.canvas.dataset.ready = "1";
    } catch (err) {
      if (my === st.token) error.hidden = false;
    }
  }

  function draw() {
    if (!st.img) return;
    const ex = exs[st.ex];
    const ctx = stage.canvas.getContext("2d");
    ctx.drawImage(st.img, 0, 0, ex.w, ex.h);
    drawOver(ctx, toCanvas(labelImage(st.map, colors, st.hl)), ex.w, ex.h, st.alpha, false);
    stage.canvas.dataset.highlight = String(st.hl);
  }

  function pick(e) {
    if (!st.map) return;
    const p = stage.at(e);
    const gx = Math.min(st.map.w - 1, Math.max(0, Math.floor(p.fx * st.map.w)));
    const gy = Math.min(st.map.h - 1, Math.max(0, Math.floor(p.fy * st.map.h)));
    const v = st.map.data[gy * st.map.w + gx];
    if (v !== st.hl) {
      st.hl = v;
      draw();
    }
  }
  stage.canvas.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") pick(e); });
  stage.canvas.addEventListener("pointerdown", pick);
  stage.canvas.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse" && st.hl !== -1) {
      st.hl = -1;
      draw();
    }
  });
  render();
  return { destroy() { root.replaceChildren(); } };
}
