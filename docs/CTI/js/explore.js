// "Explore the CAMs": pick an example and a class token; the baseline's and CTI's CAMs side by side, the background
// token (CTI only) and the seeds (pseudo labels by the evaluation rule). Data: data/examples.json.

import { h, makeThumbs, makeError, setLegend } from "./ui.js";
import { loadImage, loadLabelMap, hexToRgb, className, labelAt, presentClasses } from "./labelmap.js";
import { blendCam, blendLabels, wash, outline, drawOutline } from "./cammap.js";

const MODELS = ["base", "cti"];
const SURFACE = [255, 255, 255];
const WASH = 0.55; // the baseline's background panel: the image at 45 % over the surface, as in the hero video
const HINT = "Point at or tap an image to read the values under it.";

async function imageData(url) {
  const img = await loadImage(url);
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

export function mountExplore(root, data) {
  const colors = data.classes.map((c) => hexToRgb(c.color));
  let seq = 0; // the last choice wins: an older load that finishes later is dropped
  let state = null;
  let items = [];
  let view = null;
  let alpha = 0.5;
  let gtOn = false;
  let last = null; // the last pointer position {m, fx, fy}: the readout is recomputed there when the view changes

  const thumbs = makeThumbs((i) => select(i));
  const views = h("div", { class: "kit-choices page-views", role: "group", "aria-label": "Class token" });
  const opacity = h("input", { type: "range", min: "0", max: "100", value: "50", "aria-label": "CAM opacity" });
  const gtBtn = h("button", { type: "button", class: "kit-btn page-gt", "aria-pressed": "false", text: "GT outline" });
  const controls = h("div", { class: "page-controls" }, h("label", { class: "page-opacity" }, "Opacity", opacity), gtBtn);
  const canvases = {};
  const nobg = {};
  const panels = {};
  for (const m of MODELS) {
    canvases[m] = h("canvas", { "data-model": m, "data-ready": "0", role: "img", "aria-label": `${data.models[m].label}` });
    nobg[m] = h("div", { class: "page-nobg", hidden: true }, h("span", { text: "no background token" }));
    panels[m] = h("figure", { class: "page-panel", "data-model": m },
                  h("figcaption", { text: data.models[m].label }), h("div", { class: "page-canvas" }, canvases[m], nobg[m]));
  }
  const legend = h("ul", { class: "kit-timeline__legend page-legend", hidden: true, "aria-label": "Seed classes" });
  const readout = h("p", { class: "page-readout", "aria-live": "polite", text: HINT });
  const error = makeError();
  root.replaceChildren(thumbs.el, views, controls, h("div", { class: "page-panels" }, panels.base, panels.cti), legend,
                       readout, error);
  thumbs.set(data.examples);

  function setViews(ex) {
    items = [
      ...ex.classes.map((k) => ({ kind: "class", k, label: data.classes[k].name })),
      { kind: "class", k: 0, label: "background" },
      { kind: "seed", label: "seed" },
    ];
    views.replaceChildren(...items.map((it) =>
      h("button", { type: "button", class: "kit-btn", "aria-pressed": "false", text: it.label,
                    onclick: () => { view = it; mark(); draw(); showReadout(); } })));
    view = items[0];
    mark();
  }

  function mark() {
    [...views.children].forEach((b, j) => b.setAttribute("aria-pressed", String(items[j] === view)));
  }

  function draw() {
    if (!state) return;
    const { ex, img, gt } = state;
    for (const m of MODELS) {
      const cv = canvases[m];
      if (cv.width !== ex.w || cv.height !== ex.h) {
        cv.width = ex.w;
        cv.height = ex.h;
      }
      let out;
      nobg[m].hidden = true;
      if (view.kind === "seed") out = blendLabels(img, state.seed[m].data, colors, alpha);
      else if (state.cam[m][view.k]) out = blendCam(img, state.cam[m][view.k].data, data.jet, alpha);
      else {
        out = wash(img, SURFACE, WASH);
        nobg[m].hidden = false;
      }
      if (gtOn) {
        const cls = view.kind === "class" && view.k > 0 ? view.k : null;
        out = drawOutline(out, outline(gt.data, ex.w, ex.h, cls), SURFACE);
      }
      cv.getContext("2d").putImageData(out, 0, 0);
      cv.setAttribute("aria-label", `${data.models[m].label}: ${view.kind === "seed" ? "seed" : `CAM of ${view.label}`}`);
      cv.dataset.ready = "1";
    }
    legend.hidden = view.kind !== "seed";
    if (view.kind === "seed") {
      const present = new Set([...presentClasses(state.seed.base), ...presentClasses(state.seed.cti)]);
      setLegend(legend, data.classes, [...present].sort((a, b) => a - b));
    }
  }

  function point(e, m) {
    if (!state) return;
    const r = canvases[m].getBoundingClientRect();
    last = { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height };
    showReadout();
  }

  /** The values under the last pointer position for the current view, named after the view. */
  function showReadout() {
    if (!state || !last) {
      readout.textContent = HINT;
      return;
    }
    const x = last.fx * state.ex.w;
    const y = last.fy * state.ex.h;
    const gt = className(data.classes, labelAt(state.gt, x, y));
    if (view.kind === "seed") {
      const name = (mm) => className(data.classes, labelAt(state.seed[mm], x, y));
      readout.textContent = `seed: Baseline ${name("base")} · CTI ${name("cti")} · Ground truth: ${gt}`;
      return;
    }
    const v = (mm) => (state.cam[mm][view.k] ? (labelAt(state.cam[mm][view.k], x, y) / 255).toFixed(2) : null);
    const b = v("base");
    readout.textContent = `${view.label}: ${b === null ? "Baseline has no background token" : `Baseline ${b}`} · CTI ${v("cti")} · Ground truth: ${gt}`;
  }

  for (const m of MODELS) {
    canvases[m].addEventListener("pointermove", (e) => point(e, m));
    canvases[m].addEventListener("pointerdown", (e) => point(e, m));
  }
  opacity.addEventListener("input", () => {
    alpha = Number(opacity.value) / 100;
    draw();
  });
  gtBtn.addEventListener("click", () => {
    gtOn = !gtOn;
    gtBtn.setAttribute("aria-pressed", String(gtOn));
    draw();
  });

  async function select(i) {
    const token = ++seq;
    thumbs.select(i);
    for (const m of MODELS) canvases[m].dataset.ready = "0";
    const ex = data.examples[i];
    const camUrls = MODELS.flatMap((m) => Object.entries(ex.cam[m]).map(([k, url]) => [m, Number(k), url]));
    try {
      const [img, gt, seedBase, seedCti, ...cams] = await Promise.all([
        imageData(ex.image), loadLabelMap(ex.gt), loadLabelMap(ex.seed.base), loadLabelMap(ex.seed.cti),
        ...camUrls.map(([, , url]) => loadLabelMap(url)),
      ]);
      if (token !== seq) return;
      const cam = { base: {}, cti: {} };
      camUrls.forEach(([m, k], j) => { cam[m][k] = cams[j]; });
      state = { ex, img, gt, seed: { base: seedBase, cti: seedCti }, cam };
      error.hidden = true;
      last = null;
      readout.textContent = HINT;
      setViews(ex);
      draw();
    } catch (err) {
      if (token === seq) error.hidden = false;
    }
  }

  select(0);
  return {
    destroy() {
      seq++;
      root.replaceChildren();
    },
  };
}
