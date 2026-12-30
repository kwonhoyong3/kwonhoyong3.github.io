// The examples viewer: VSPW clips frame by frame. Left: the image model run frame by frame. Right: on warm-up frames
// the SAM2 target that supervised DiTTA's adaptation, on frozen frames DiTTA itself (SAM2 off). DiTTA is never
// fetched for a warm-up frame: those frames were used for adaptation, so they are not shown as results.
// Titles, pill and readout change in the same step as the pixels they describe; overlays are painted into one reused
// canvas, decoded files sit in bounded caches, and only the next frames are fetched ahead (once the viewer is near).
import { IGNORE, loadImage, loadLabelMap, paintOverlay, paintImageData, clearCaches, hexToRgb, labelAt, className }
  from "./labelmap.js";
import { h, makeStage, makeError, setLegend } from "./ui.js";

const SVG = "http://www.w3.org/2000/svg";
const DIM = 0.45; // darkening of pixels without a SAM2 target
const BASE_FPS = 15; // VSPW frame rate
const AHEAD = 20; // frames fetched ahead of the one on screen

export const frameUrl = (pattern, i) => pattern.replace("{i}", String(i).padStart(3, "0"));

function svg(tag, attrs = {}) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

/** ImageData of a label map's mask: `paint(px, i, v, x, y)` sets the RGBA of pixel i. */
function maskData(map, paint) {
  const img = new ImageData(map.w, map.h);
  for (let i = 0; i < map.data.length; i++) paint(img.data, i, map.data[i], i % map.w, (i / map.w) | 0);
  return img;
}

/** Black at DIM alpha where a SAM2 target has no label (255). */
const dimData = (map) => maskData(map, (px, i, v) => {
  if (v === IGNORE) px[4 * i + 3] = Math.round(DIM * 255);
});

/** Black-and-white diagonal stripes where a flicker mask is 255 (as in the hero video). */
const hatchData = (map) => maskData(map, (px, i, v, x, y) => {
  if (v !== 255) return;
  const white = Math.floor((x + y) / 3) % 2 === 0 ? 255 : 0;
  px[4 * i] = px[4 * i + 1] = px[4 * i + 2] = white;
  px[4 * i + 3] = 255;
});

function fmt(v) {
  return v == null ? "–" : v.toFixed(1);
}

export function mountViewer(el, data) {
  const colors = data.classes.map((c) => hexToRgb(c.color));
  const state = { ex: null, frame: 0, drawn: -1, drawnEx: null, playing: false, run: 0, speed: 1, token: 0, gt: false,
                  flicker: false, opacity: 0.6 };
  const scratch = document.createElement("canvas"); // overlays, dims and hatches are painted here, then composited

  // --- DOM --------------------------------------------------------------------------------------------------------
  const chips = h("div", { class: "kit-choices page-chips", role: "group", "aria-label": "Example clip" });
  const chipButtons = data.examples.map((e, i) =>
    h("button", { type: "button", class: "kit-btn", "aria-pressed": "false", text: e.name, onclick: () => select(i) }),
  );
  chips.append(...chipButtons);

  const stA = makeStage();
  const stB = makeStage();
  const stC = makeStage();
  const noteB = h("p", { class: "page-stage-note", hidden: true, text: "No SAM2 target on this frame" });
  stB.el.append(noteB);
  const pill = h("span", { class: "page-pill" });
  const labB = h("p", { class: "page-stage-label" }, h("span", { class: "page-stage-title" }), pill);
  const panelA = h("div", { class: "page-panel" }, h("p", { class: "page-stage-label", text: "Image model (frame-wise)" }), stA.el);
  const panelB = h("div", { class: "page-panel" }, labB, stB.el);
  const panelC = h("div", { class: "page-panel", hidden: true }, h("p", { class: "page-stage-label", text: "Ground truth" }), stC.el);
  const panels = h("div", { class: "page-panels" }, panelA, panelB, panelC);
  stA.canvas.setAttribute("aria-label", "Image model prediction");
  stB.canvas.setAttribute("aria-label", "DiTTA prediction or SAM2 target");
  stC.canvas.setAttribute("aria-label", "Ground truth");

  const play = h("button", { type: "button", class: "kit-btn page-play", text: "Play", onclick: () => togglePlay() });
  const speed = h("select", { class: "page-speed", "aria-label": "Playback speed",
                              onchange: (e) => { state.speed = Number(e.target.value); } },
                  h("option", { value: "1", text: "1×" }), h("option", { value: "0.5", text: "0.5×" }));
  const slider = h("input", { type: "range", min: "0", max: "0", value: "0", step: "1", class: "page-slider",
                              "aria-label": "Frame", oninput: (e) => { stop(); show(Number(e.target.value)); } });
  const readout = h("output", { class: "page-readout" });
  const controls = h("div", { class: "page-controls" }, play, speed,
                     h("label", { class: "page-frame" }, h("span", { text: "Frame" }), slider), readout);

  const W = 1000;
  const H = 56;
  const tl = svg("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", class: "page-timeline",
                          role: "img", "aria-label": "Warm-up frames, frozen frames and per-frame consistency" });
  const warmRect = svg("rect", { y: 0, height: H, class: "page-tl-warm" });
  const frozenRect = svg("rect", { y: 0, height: H, class: "page-tl-frozen" });
  const lineIss = svg("polyline", { class: "page-tl-iss", "vector-effect": "non-scaling-stroke" });
  const lineDit = svg("polyline", { class: "page-tl-ditta", "vector-effect": "non-scaling-stroke" });
  const head = svg("line", { y1: 0, y2: H, class: "page-tl-head", "vector-effect": "non-scaling-stroke" });
  tl.append(warmRect, frozenRect, lineIss, lineDit, head);
  tl.addEventListener("pointerdown", (e) => {
    if (!state.ex) return;
    const r = tl.getBoundingClientRect();
    stop();
    show(Math.min(state.ex.frames - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * state.ex.frames))));
  });
  const tlLabels = h("div", { class: "page-tl-labels" }, h("span", { text: "Warm-up · SAM2 on" }),
                     h("span", { text: "Frozen · SAM2 off" }));
  const tlLegend = h("p", { class: "page-tl-legend" },
                     h("span", { class: "page-key page-key--iss" }), "VC",
                     h("sub", { text: "2" }), " image model ",
                     h("span", { class: "page-key page-key--ditta" }), "VC", h("sub", { text: "2" }), " DiTTA");

  const flick = h("input", { type: "checkbox", onchange: (e) => { state.flicker = e.target.checked; show(state.frame); } });
  const gt = h("input", { type: "checkbox", onchange: (e) => { state.gt = e.target.checked; panelC.hidden = !state.gt;
                                                                panels.classList.toggle("page-panels--3", state.gt);
                                                                show(state.frame); } });
  const opacity = h("input", { type: "range", min: "0", max: "100", value: "60", "aria-label": "Overlay opacity",
                               oninput: (e) => { state.opacity = Number(e.target.value) / 100; show(state.frame); } });
  const options = h("div", { class: "page-options" },
                    h("label", {}, flick, " Show flicker"), h("label", {}, gt, " Show ground truth"),
                    h("label", {}, "Overlay ", opacity));
  const legend = h("ul", { class: "page-legend page-viewer-legend", "aria-label": "Classes in view" });
  const metrics = h("p", { class: "page-metrics" });
  const error = makeError();
  el.replaceChildren(chips, panels, controls, tlLabels, tl, tlLegend, options, legend, metrics, error);

  // --- drawing ----------------------------------------------------------------------------------------------------
  /** Frame, then the darkening of untargeted pixels, the class colours and the flicker hatch (label maps). */
  function draw(stage, img, layer, dim, hatch, i) {
    const ctx = stage.canvas.getContext("2d");
    const { width: w, height: hh } = stage.canvas;
    ctx.globalAlpha = 1;
    ctx.drawImage(img, 0, 0, w, hh);
    if (dim === "all") {
      ctx.fillStyle = `rgba(26, 26, 26, ${DIM})`;
      ctx.fillRect(0, 0, w, hh);
    } else if (dim) {
      paintImageData(scratch, dimData(dim));
      ctx.drawImage(scratch, 0, 0, w, hh);
    }
    if (layer) {
      paintOverlay(scratch, layer, colors);
      ctx.globalAlpha = state.opacity;
      ctx.drawImage(scratch, 0, 0, w, hh);
      ctx.globalAlpha = 1;
    }
    if (hatch) {
      paintImageData(scratch, hatchData(hatch));
      ctx.drawImage(scratch, 0, 0, w, hh);
    }
    stage.canvas.dataset.frame = String(i);
    stage.canvas.dataset.ready = "1";
  }

  function timeline(ex) {
    const n = ex.frames;
    const xw = (ex.warmup / n) * W;
    warmRect.setAttribute("x", 0);
    warmRect.setAttribute("width", xw);
    frozenRect.setAttribute("x", xw);
    frozenRect.setAttribute("width", W - xw);
    const vals = [...ex.vc2.iss, ...ex.vc2.ditta].filter((v) => v != null);
    const lo = Math.min(0.8, Math.floor(Math.min(...vals) * 20) / 20);
    const y = (v) => H - 4 - ((v - lo) / (1 - lo)) * (H - 8);
    const pts = (arr) => arr.map((v, i) => (v == null ? null : `${((i + 0.5) / n) * W},${y(v)}`)).filter(Boolean).join(" ");
    lineIss.setAttribute("points", pts(ex.vc2.iss));
    lineDit.setAttribute("points", pts(ex.vc2.ditta));
  }

  /** The labels of frame i: set in the same step as its pixels (or over blank canvases after a switch). */
  function labels(i) {
    const ex = state.ex;
    const warm = i < ex.warmup;
    readout.value = `Frame ${i + 1} / ${ex.frames} · ${warm ? "warm-up" : "frozen"}`;
    readout.textContent = readout.value;
    const x = ((i + 0.5) / ex.frames) * W;
    head.setAttribute("x1", x);
    head.setAttribute("x2", x);
    labB.firstChild.textContent = warm ? "SAM2 target (teacher, warm-up only)" : "DiTTA (ours)";
    pill.textContent = warm ? "SAM2 on" : "SAM2 off";
    pill.classList.toggle("page-pill--off", !warm);
  }

  async function show(i) {
    const ex = state.ex;
    if (!ex) return;
    const my = ++state.token;
    state.frame = i;
    slider.value = String(i);
    const warm = i < ex.warmup;
    const hasTarget = ex.sam2_frames.includes(i);
    const right = warm ? (hasTarget ? frameUrl(ex.sam2, i) : null) : frameUrl(ex.ditta, i);
    const jobs = [
      loadImage(frameUrl(ex.rgb, i)),
      loadLabelMap(frameUrl(ex.iss, i)),
      right ? loadLabelMap(right) : null,
      null,
      state.gt ? loadLabelMap(frameUrl(ex.gt, i)) : null,
      state.flicker && i >= Math.max(ex.warmup, 1) ? loadLabelMap(frameUrl(ex.flicker.iss, i)) : null,
      state.flicker && i > ex.warmup ? loadLabelMap(frameUrl(ex.flicker.ditta, i)) : null,
    ];
    let res;
    try {
      res = await Promise.all(jobs);
    } catch (err) {
      if (my === state.token) error.hidden = false;
      return;
    }
    if (my !== state.token) return; // a newer frame or example was asked for meanwhile
    error.hidden = true;
    const [img, issM, rightM, , gtM, fA, fB] = res;
    draw(stA, img, issM, null, fA, i);
    noteB.hidden = !(warm && !hasTarget);
    draw(stB, img, rightM, warm && !hasTarget ? "all" : warm ? rightM : null, fB, i);
    if (state.gt) draw(stC, img, gtM, null, null, i);
    labels(i);
    state.drawn = i;
    state.drawnEx = ex;
    legendFor(ex, i, right, my);
    prefetch(ex, i);
  }

  async function legendFor(ex, i, right, my) {
    const urls = [frameUrl(ex.gt, i), frameUrl(ex.iss, i)].concat(right ? [right] : []);
    const maps = await Promise.all(urls.map(loadLabelMap)).catch(() => null);
    if (!maps || my !== state.token) return;
    // the classes that cover at least 1% of the frame in the ground truth or a prediction, largest first (max 8)
    const count = new Float64Array(256);
    for (const m of maps) for (let k = 0; k < m.data.length; k++) count[m.data[k]] += 1 / m.data.length;
    const top = [];
    for (let v = 0; v < IGNORE; v++) if (count[v] >= 0.01 * maps.length) top.push(v);
    top.sort((a, b) => count[b] - count[a]);
    setLegend(legend, data.classes, top.slice(0, 8));
  }

  // --- tooltip ----------------------------------------------------------------------------------------------------
  async function tipLines(x, y) {
    const ex = state.drawnEx; // the tip describes the frame on the canvases, not one still loading
    const i = state.drawn;
    if (!ex || i < 0) return null;
    const warm = i < ex.warmup;
    const hasTarget = ex.sam2_frames.includes(i);
    const [iss, gtm, right] = await Promise.all([
      loadLabelMap(frameUrl(ex.iss, i)), loadLabelMap(frameUrl(ex.gt, i)),
      warm ? (hasTarget ? loadLabelMap(frameUrl(ex.sam2, i)) : null) : loadLabelMap(frameUrl(ex.ditta, i)),
    ]);
    const lines = [["Image model", className(data.classes, labelAt(iss, x, y))]];
    if (warm) {
      const v = right ? labelAt(right, x, y) : IGNORE;
      lines.push(["SAM2 target", v === IGNORE ? "no target" : className(data.classes, v)]);
    } else lines.push(["DiTTA", className(data.classes, labelAt(right, x, y))]);
    lines.push(["Ground truth", className(data.classes, labelAt(gtm, x, y))]);
    return lines;
  }
  for (const st of [stA, stB, stC]) {
    const onMove = async (e) => {
      if (!state.ex) return;
      const p = st.at(e);
      const my = state.token;
      const lines = await tipLines(p.x, p.y).catch(() => null);
      if (lines && my === state.token) st.showTip(lines, p.fx, p.fy);
    };
    // mouse: follow the pointer; touch and pen: a tap shows the tip, which stays until the next tap
    st.canvas.addEventListener("pointermove", (e) => e.pointerType === "mouse" && onMove(e));
    st.canvas.addEventListener("pointerdown", onMove);
    st.canvas.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && st.hideTip());
  }

  // --- playback ---------------------------------------------------------------------------------------------------
  // one loop at a time: every start and stop takes a new run id, and a loop with an old id ends at its next step
  function stop() {
    state.playing = false;
    state.run++;
    play.textContent = "Play";
  }

  async function run(id) {
    while (state.playing && id === state.run) {
      const next = state.frame + 1;
      if (next >= state.ex.frames) {
        stop();
        break;
      }
      const t0 = performance.now();
      await show(next);
      if (id !== state.run) break;
      const wait = 1000 / (BASE_FPS * state.speed) - (performance.now() - t0);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  }

  function togglePlay() {
    if (state.playing) return stop();
    state.playing = true;
    const id = ++state.run;
    play.textContent = "Pause";
    if (state.frame >= state.ex.frames - 1) {
      show(0).then(() => run(id));
    } else run(id);
  }

  // fetch ahead only once the viewer is near the screen, and only the next AHEAD frames of the clip on screen
  let near = typeof IntersectionObserver === "undefined";
  if (!near) {
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      near = true;
      io.disconnect();
      if (state.ex) prefetch(state.ex, Math.max(state.drawn, 0));
    }, { rootMargin: "400px 0px" });
    io.observe(el);
  }

  function prefetch(ex, from) {
    if (!near) return;
    const jobs = [];
    for (let i = from + 1; i < Math.min(ex.frames, from + 1 + AHEAD); i++) {
      jobs.push([loadImage, frameUrl(ex.rgb, i)], [loadLabelMap, frameUrl(ex.iss, i)]);
      if (i >= ex.warmup) jobs.push([loadLabelMap, frameUrl(ex.ditta, i)]);
      else if (ex.sam2_frames.includes(i)) jobs.push([loadLabelMap, frameUrl(ex.sam2, i)]);
      if (state.gt) jobs.push([loadLabelMap, frameUrl(ex.gt, i)]);
      if (state.flicker && i >= Math.max(ex.warmup, 1)) jobs.push([loadLabelMap, frameUrl(ex.flicker.iss, i)]);
      if (state.flicker && i > ex.warmup) jobs.push([loadLabelMap, frameUrl(ex.flicker.ditta, i)]);
    }
    let k = 0;
    const next = () => {
      if (state.ex !== ex || k >= jobs.length) return;
      const [fn, u] = jobs[k++];
      fn(u).catch(() => {}).finally(next);
    };
    for (let j = 0; j < 4; j++) next();
  }

  function select(i) {
    stop();
    const ex = data.examples[i];
    if (state.ex && state.ex !== ex) clearCaches(); // the old clip's files are not needed any more
    state.ex = ex;
    state.token++; // a draw of the old clip still loading is dropped
    state.drawn = -1;
    state.drawnEx = null;
    chipButtons.forEach((b, j) => b.setAttribute("aria-pressed", String(i === j)));
    for (const st of [stA, stB, stC]) {
      st.size(ex.w, ex.h);
      st.canvas.getContext("2d").clearRect(0, 0, st.canvas.width, st.canvas.height); // no old pixels under new labels
      st.canvas.dataset.ready = "0";
      delete st.canvas.dataset.frame;
      st.hideTip();
    }
    noteB.hidden = true;
    slider.max = String(ex.frames - 1);
    slider.value = "0";
    timeline(ex);
    labels(0);
    const m = ex.metrics;
    metrics.replaceChildren(
      "This clip, frozen frames: mIoU ", `${fmt(m.iss.miou)} → ${fmt(m.ditta.miou)}`, " · mVC",
      h("sub", { text: "8" }), ` ${fmt(m.iss.mvc8)} → ${fmt(m.ditta.mvc8)} (image model → DiTTA). Selected examples; `,
      h("a", { href: "#results", text: "overall numbers in Table 1" }), ".",
    );
    show(0);
  }

  select(0);
  return { destroy() { stop(); el.replaceChildren(); }, select, show };
}
