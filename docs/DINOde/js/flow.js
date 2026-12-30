// Interactive 1: the segmentation after every ODE step of DINOde (z_t at t = k/10), the one-step MLP baseline and
// the ground truth, with this image's mIoU per step beside the paper's 8-benchmark average (Fig. 3).
import { className, hexToRgb, labelAt, loadImage, loadLabelMap, overlayCanvas, presentClasses } from "./labelmap.js";
import { h, makeCredit, makeError, makeStage, makeTabs, makeThumbs, setLegend } from "./ui.js";

const SVG = "http://www.w3.org/2000/svg";
const MODES = [
  ["dinode", "DINOde"],
  ["mlp", "One-step MLP"],
  ["gt", "Ground truth"],
];

export function mountFlow(root, data) {
  const sets = data.datasets.filter((d) => d.flow.length);
  const st = { ds: 0, ex: 0, step: 10, mode: "dinode", alpha: 0.6, token: 0, timer: null, map: null, gt: null };
  const colors = new Map(sets.map((d) => [d.key, d.classes.map((c) => hexToRgb(c.color))]));

  const tabs = makeTabs(sets.map((d) => d.name), "Dataset", (i) => chooseSet(i), "flow");
  const thumbs = makeThumbs((i) => chooseExample(i));
  const stage = makeStage();
  const play = h("button", { class: "kit-btn", type: "button", name: "play", "aria-pressed": "false", text: "Play" });
  const slider = h("input", { type: "range", name: "step", min: 0, max: 10, step: 1, value: 10,
                              "aria-label": "ODE step" });
  const out = h("output", { class: "page-readout" });
  const modeButtons = MODES.map(([key, label]) =>
    h("button", { type: "button", "aria-pressed": String(key === st.mode), text: label,
                  onclick: () => setMode(key) }),
  );
  const alpha = h("input", { type: "range", name: "alpha", min: 0, max: 100, value: 60, "aria-label": "Overlay opacity" });
  const chart = document.createElementNS(SVG, "svg");
  chart.setAttribute("viewBox", "0 0 360 252");
  chart.setAttribute("class", "page-chart");
  chart.setAttribute("role", "img");
  const legend = h("ul", { class: "kit-timeline__legend" });
  const credit = makeCredit();
  const error = makeError();

  tabs.panel.append(
    thumbs.el,
    h("div", { class: "page-flow" },
      h("div", { class: "page-flow__main" }, stage.el, credit.el,
        h("div", { class: "page-controls" },
          play,
          h("label", { class: "page-step" }, h("span", { text: "ODE step" }), slider),
          out),
        h("div", { class: "page-controls" },
          h("div", { class: "page-seg__options", role: "group", "aria-label": "Show" }, ...modeButtons),
          h("label", { class: "page-opacity" }, h("span", { text: "Overlay" }), alpha)),
        legend),
      h("figure", { class: "page-flow__chart" }, chart,
        h("figcaption", { text: "mIoU after each ODE step: this image (black solid; the mean IoU over the classes " +
                                 "present in the ground truth or the prediction, not a benchmark mIoU), the average " +
                                 "over the eight benchmarks in the paper's Fig. 3 (blue dashed) and the one-step MLP " +
                                 "on this image (black dotted)." }))),
    error,
  );
  root.replaceChildren(tabs.el, tabs.panel);

  const current = () => data.examples[sets[st.ds].flow[st.ex]];
  const urlOf = (ex) => (st.mode === "gt" ? ex.gt : st.mode === "mlp" ? ex.mlp : ex.steps[st.step]);

  async function render() {
    const my = ++st.token;
    stage.canvas.dataset.ready = "0";
    const ex = current();
    const cols = colors.get(ex.dataset);
    out.textContent = st.mode === "dinode" ? `t = ${(st.step / 10).toFixed(1)}  ·  mIoU ${ex.iou[st.step].toFixed(1)}`
      : st.mode === "mlp" ? `one-step MLP  ·  mIoU ${ex.iou_mlp.toFixed(1)}` : "ground truth";
    stage.canvas.setAttribute("aria-label", `${sets[st.ds].name}, example ${st.ex + 1}: ` + (st.mode === "dinode"
      ? `DINOde segmentation after ${st.step} of 10 ODE steps` : st.mode === "mlp" ? "one-step MLP segmentation"
        : "ground truth") + "; the classes are listed below the image.");
    drawChart(ex);
    credit.set(ex);
    try {
      const [img, layer, map, gt] = await Promise.all([loadImage(ex.image), overlayCanvas(urlOf(ex), cols),
                                                       loadLabelMap(urlOf(ex)), loadLabelMap(ex.gt)]);
      if (my !== st.token) return; // a newer choice won
      stage.size(ex.w, ex.h);
      const ctx = stage.canvas.getContext("2d");
      ctx.globalAlpha = 1;
      ctx.drawImage(img, 0, 0, ex.w, ex.h);
      ctx.globalAlpha = st.alpha;
      ctx.drawImage(layer, 0, 0);
      ctx.globalAlpha = 1;
      st.map = map;
      st.gt = gt;
      const classes = sets[st.ds].classes;
      setLegend(legend, classes, [...new Set([...presentClasses(gt), ...presentClasses(map)])].sort((a, b) => a - b));
      error.hidden = true;
      stage.canvas.dataset.ready = "1";
    } catch (err) {
      if (my === st.token) error.hidden = false;
    }
  }

  function prefetch() {
    const ex = current();
    const cols = colors.get(ex.dataset);
    for (const u of [...ex.steps, ex.mlp, ex.gt]) overlayCanvas(u, cols).catch(() => {});
  }

  function chooseSet(i, ex = 0) {
    st.ds = i;
    tabs.select(i);
    thumbs.set(sets[i].flow.map((id) => data.examples[id]));
    chooseExample(ex);
  }

  function chooseExample(i) {
    st.ex = i;
    st.map = st.gt = null; // no class names from the previous example while this one loads
    thumbs.select(i);
    stage.hideTip();
    prefetch();
    render();
  }

  function setStep(k) {
    st.step = k;
    slider.value = String(k);
    if (st.mode !== "dinode") setMode("dinode", false);
    render();
  }

  function setMode(key, draw = true) {
    st.mode = key;
    modeButtons.forEach((b, j) => b.setAttribute("aria-pressed", String(MODES[j][0] === key)));
    if (key !== "dinode") stop();
    if (draw) render();
  }

  function stop() {
    clearInterval(st.timer);
    st.timer = null;
    play.setAttribute("aria-pressed", "false");
    play.textContent = "Play";
  }

  play.addEventListener("click", () => {
    if (st.timer) return stop();
    setMode("dinode", false);
    if (st.step >= 10) setStep(0);
    play.setAttribute("aria-pressed", "true");
    play.textContent = "Pause";
    st.timer = setInterval(() => {
      if (st.step >= 10) return stop();
      setStep(st.step + 1);
    }, 450);
  });
  slider.addEventListener("input", () => {
    stop();
    setStep(Number(slider.value));
  });
  alpha.addEventListener("input", () => {
    st.alpha = Number(alpha.value) / 100;
    render();
  });

  const tipFor = (e) => {
    if (!st.map || !st.gt) return;
    const p = stage.at(e);
    const classes = sets[st.ds].classes;
    const label = st.mode === "gt" ? null : st.mode === "mlp" ? "One-step MLP" : `DINOde, step ${st.step}`;
    const lines = [];
    if (label) lines.push([label, className(classes, labelAt(st.map, p.x, p.y))]);
    lines.push(["Ground truth", className(classes, labelAt(st.gt, p.x, p.y))]);
    stage.showTip(lines, p.fx, p.fy);
  };
  stage.canvas.addEventListener("pointermove", (e) => e.pointerType === "mouse" && tipFor(e));
  stage.canvas.addEventListener("pointerdown", tipFor);
  stage.canvas.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && stage.hideTip());

  function drawChart(ex) {
    const X = (k) => 40 + k * 30;
    const Y = (v) => 168 - v * 1.45;
    const parts = [];
    for (const v of [0, 25, 50, 75, 100]) {
      parts.push(`<line x1="40" x2="340" y1="${Y(v)}" y2="${Y(v)}" class="page-chart__grid"/>`,
                 `<text x="34" y="${Y(v) + 4}" text-anchor="end" class="page-chart__tick">${v}</text>`);
    }
    for (let k = 0; k <= 10; k++) parts.push(`<text x="${X(k)}" y="183" text-anchor="middle" class="page-chart__tick">${k}</text>`);
    parts.push(`<text x="190" y="199" text-anchor="middle" class="page-chart__axis">ODE step</text>`);
    parts.push(`<line x1="40" x2="340" y1="${Y(ex.iou_mlp)}" y2="${Y(ex.iou_mlp)}" class="page-chart__mlp"/>`);
    parts.push(`<polyline points="${data.fig3.map((v, i) => `${X(i + 1)},${Y(v)}`).join(" ")}" class="page-chart__paper"/>`);
    parts.push(`<polyline points="${ex.iou.map((v, k) => `${X(k)},${Y(v)}`).join(" ")}" class="page-chart__this"/>`);
    if (st.mode === "dinode") {
      parts.push(`<line x1="${X(st.step)}" x2="${X(st.step)}" y1="${Y(100)}" y2="${Y(0)}" class="page-chart__now"/>`);
      parts.push(`<circle cx="${X(st.step)}" cy="${Y(ex.iou[st.step])}" r="4.5" class="page-chart__dot"/>`);
    } else if (st.mode === "mlp") {
      parts.push(`<circle cx="${X(10)}" cy="${Y(ex.iou_mlp)}" r="4.5" class="page-chart__dot"/>`);
    }
    // legend under the axis, clear of every curve: line samples with names
    const items = [["page-chart__this", "this image"], ["page-chart__paper", "Fig. 3 average (8 benchmarks)"],
                   ["page-chart__mlp", "one-step MLP (this image)"]];
    items.forEach(([cls, label], i) => {
      const y = 216 + i * 14;
      parts.push(`<line x1="${X(0)}" x2="${X(0) + 22}" y1="${y}" y2="${y}" class="${cls}"/>`,
                 `<text x="${X(0) + 28}" y="${y + 4}" class="page-chart__key">${label}</text>`);
    });
    parts.push(`<text x="2" y="10" class="page-chart__axis">mIoU</text>`);
    chart.innerHTML = parts.join("");
    chart.setAttribute("aria-label", `mIoU of this image after each ODE step: ${ex.iou.join(", ")}; ` +
                                     `one-step MLP ${ex.iou_mlp}`);
  }

  // open on the default example (the hero's image) when the data names one
  const start = data.defaults && data.examples[data.defaults.flow];
  const si = start ? sets.findIndex((d) => d.flow.includes(data.defaults.flow)) : 0;
  chooseSet(Math.max(si, 0), start && si >= 0 ? sets[si].flow.indexOf(data.defaults.flow) : 0);
  return { destroy: () => stop() };
}
