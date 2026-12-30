// Interactive 2: PAC. The 224 x 224 view x0, its noised x_t and denoised x~0 for the chosen t, and below, for the
// patch under the pointer, its row of DiG's patch affinity on x0 and on x~0 (or the refined CAMs that L_pac compares).
import { loadImage, loadLabelMap } from "./labelmap.js";
import { drawOver, heatImage, toCanvas } from "./raster.js";
import { h, makeError, makeThumbs } from "./ui.js";

const SIZE = 224;

export function mountPac(root, data) {
  const pac = data.pac;
  const exs = pac.examples;
  const T = pac.t;
  const G = pac.grid;
  const names = data.classes.map((c) => c.name);
  const st = { ex: 0, ti: T.indexOf(pac.paperT), mode: "aff", cls: exs[0].classes[0], patch: exs[0].start.slice(),
               token: 0, imgs: null, maps: null, alpha: 0.55 };

  const thumbs = makeThumbs((i) => {
    st.ex = i;
    st.cls = exs[i].classes[0];
    st.patch = exs[i].start.slice();
    render();
  });
  thumbs.set(exs.map((ex) => ({ image: ex.x0, w: SIZE, h: SIZE })));
  const tInput = h("input", { type: "range", name: "t", min: 0, max: T.length - 1, step: 1, value: st.ti,
                              "aria-label": "Diffusion step t", "aria-valuetext": `t = ${T[st.ti]}`,
                              oninput: (e) => { st.ti = Number(e.target.value); render(); } });
  const readout = h("span", { class: "page-readout", "aria-live": "polite" });
  const paperMark = h("span", { class: "page-mark", text: `t = ${pac.paperT}: used in PAC (paper)` });
  const modes = h("div", { class: "kit-choices", role: "group", "aria-label": "Map below" },
    ...[["aff", "Patch affinity"], ["ref", "Refined CAM"]].map(([m, label]) =>
      h("button", { type: "button", class: "kit-btn", "data-mode": m, "aria-pressed": String(m === st.mode), text: label,
                    onclick: () => { st.mode = m; render(); } })));
  const classes = h("div", { class: "kit-choices page-classes", role: "group", "aria-label": "Class" });
  const canvas = (role, label) => h("canvas", { width: SIZE, height: SIZE, "data-role": role, "data-ready": "0",
                                                role: "img", "aria-label": label });
  const cv = { x0: canvas("x0", "x0: point at a patch"), xt: canvas("xt", "x_t, the noised image"),
               x0hat: canvas("x0hat", "x~0, the denoised image"), "aff-x0": canvas("aff-x0", "map on x0"),
               "aff-x0hat": canvas("aff-x0hat", "map on x~0") };
  cv.x0.tabIndex = 0;
  const cell = (c, title, sub) => h("figure", { class: "page-pac__cell" }, c,
    h("figcaption", {}, h("strong", {}, ...title), sub ? h("span", { text: sub }) : null));
  const error = makeError();
  root.replaceChildren(
    thumbs.el,
    h("div", { class: "page-controls" }, h("label", { class: "page-step" }, "Noise step", tInput), readout, paperMark),
    h("div", { class: "page-pac" }, cell(cv.x0, ["x", h("sub", { text: "0" })], "point at a patch"), cell(cv.xt, ["x", h("sub", { text: "t" })], "noised"),
      cell(cv.x0hat, ["x\u0303", h("sub", { text: "0" })], "denoised")),
    h("div", { class: "page-controls" }, modes, classes),
    h("div", { class: "page-pac page-pac--two" }, cell(cv["aff-x0"], ["on x", h("sub", { text: "0" })], ""), cell(cv["aff-x0hat"], ["on x\u0303", h("sub", { text: "0" })], "")),
    error,
  );
  root.dataset.patch = st.patch.join(",");

  function setClasses(ex) {
    classes.hidden = ex.classes.length < 2;
    classes.replaceChildren(...ex.classes.map((c) => h("button", {
      type: "button", class: "kit-btn", "aria-pressed": String(c === st.cls), text: names[c],
      onclick: () => { st.cls = c; render(); } })));
  }

  async function render() {
    const my = ++st.token;
    cv["aff-x0"].dataset.ready = "0";
    const ex = exs[st.ex];
    const t = String(T[st.ti]);
    thumbs.select(st.ex);
    readout.textContent = `t = ${T[st.ti]}`;
    tInput.setAttribute("aria-valuetext", `t = ${T[st.ti]}`);
    modes.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === st.mode)));
    setClasses(ex);
    try {
      const urls = st.mode === "aff" ? [ex.affX0, ex.aff[t]] : [ex.refX0[st.cls], ex.ref[t][st.cls]];
      const [x0, xt, x0hat, m0, m1] = await Promise.all([loadImage(ex.x0), loadImage(ex.xt[t]), loadImage(ex.x0hat[t]),
                                                          ...urls.map(loadLabelMap)]);
      if (my !== st.token) return;
      st.imgs = { x0, xt, x0hat };
      st.maps = [m0, m1];
      draw();
      error.hidden = true;
      for (const c of Object.values(cv)) c.dataset.ready = "1";
    } catch (err) {
      if (my === st.token) error.hidden = false;
    }
  }

  function marker(ctx) {
    const s = SIZE / G;
    ctx.save();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff";
    ctx.strokeRect(st.patch[1] * s + 1, st.patch[0] * s + 1, s - 2, s - 2);
    ctx.strokeStyle = "#1a1a1a";
    ctx.lineWidth = 1;
    ctx.strokeRect(st.patch[1] * s - 0.5, st.patch[0] * s - 0.5, s + 1, s + 1);
    ctx.restore();
  }

  function draw() {
    if (!st.imgs) return;
    const t = T[st.ti];
    cv.x0.getContext("2d").drawImage(st.imgs.x0, 0, 0, SIZE, SIZE);
    marker(cv.x0.getContext("2d"));
    cv.xt.getContext("2d").drawImage(st.imgs.xt, 0, 0, SIZE, SIZE);
    cv.x0hat.getContext("2d").drawImage(st.imgs.x0hat, 0, 0, SIZE, SIZE);
    const p = st.patch[0] * G + st.patch[1];
    [["aff-x0", st.imgs.x0, st.maps[0]], ["aff-x0hat", st.imgs.x0hat, st.maps[1]]].forEach(([role, img, map]) => {
      const ctx = cv[role].getContext("2d");
      ctx.drawImage(img, 0, 0, SIZE, SIZE);
      const heat = st.mode === "aff" ? heatImage(map, p * map.w, G, G) : heatImage(map);
      drawOver(ctx, toCanvas(heat), SIZE, SIZE, st.alpha, true);
      if (st.mode === "aff") marker(ctx);
    });
    const what = st.mode === "aff" ? `affinity of the marked patch (DiG ViT)` : `refined CAM of ${names[st.cls]} (DiG ViT)`;
    cv["aff-x0"].setAttribute("aria-label", `${what} on x0`);
    cv["aff-x0hat"].setAttribute("aria-label", `${what} on x~0 at t = ${t}`);
    root.dataset.patch = st.patch.join(",");
  }

  function pick(e) {
    const r = cv.x0.getBoundingClientRect();
    const col = Math.min(G - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * G)));
    const row = Math.min(G - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * G)));
    if (row !== st.patch[0] || col !== st.patch[1]) {
      st.patch = [row, col];
      draw();
    }
  }
  cv.x0.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") pick(e); });
  cv.x0.addEventListener("pointerdown", pick);
  cv.x0.addEventListener("keydown", (e) => {
    const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    st.patch = [Math.min(G - 1, Math.max(0, st.patch[0] + d[0])), Math.min(G - 1, Math.max(0, st.patch[1] + d[1]))];
    draw();
  });
  render();
  return { destroy() { root.replaceChildren(); } };
}
