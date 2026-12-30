// Interactive 3: CAMs of MCTformer-V2 (official weights) and DiG, as evaluated (refined CAMs averaged over a flip,
// no CRF), split by a draggable divider; also the ground truth and DiG's Diffusion-CAM (LFCA output, training only).
import { hexToRgb, loadImage, loadLabelMap } from "./labelmap.js";
import { drawOver, heatImage, labelImage, toCanvas } from "./raster.js";
import { h, makeError, makeStage, makeThumbs, setLegend } from "./ui.js";

// [key, name, short name for phones]
const METHODS = [["image", "Image", "Image"], ["gt", "Ground truth", "GT"], ["mct", "MCTformer-V2", "MCT-V2"],
                 ["dig", "DiG", "DiG"], ["diff", "Diffusion-CAM", "Diff-CAM"]];
const NAME = Object.fromEntries(METHODS.map(([k, name]) => [k, name]));

export function mountCams(root, data) {
  const exs = data.cams.examples;
  const classColors = data.classes.map((c) => hexToRgb(c.color));
  const st = { ex: 0, cls: exs[0].classes[0], left: "mct", right: "dig", div: 50, alpha: 0.5, token: 0, last: null };

  const thumbs = makeThumbs((i) => {
    st.ex = i;
    st.cls = exs[i].classes[0];
    render();
  });
  thumbs.set(exs);
  const classes = h("div", { class: "kit-choices page-classes", role: "group", "aria-label": "Class" });
  // one segmented control per side of the divider (short names on phones, see page.css)
  const segment = (side, label) => {
    const buttons = METHODS.map(([k, name, short]) =>
      h("button", { type: "button", "aria-pressed": String(st[side] === k), "data-key": k,
                    onclick: () => {
                      st[side] = k;
                      buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === k)));
                      render();
                    } },
        h("span", { class: "page-seg__long", text: name }), h("span", { class: "page-seg__short", text: short })));
    return h("div", { class: `page-seg page-seg--${side}` },
      h("span", { class: "page-seg__side", text: label }),
      h("div", { class: "page-seg__options", role: "group", "aria-label": `${label} of the divider` }, ...buttons));
  };
  const alpha = h("input", { type: "range", name: "alpha", min: 0, max: 1, step: 0.05, value: st.alpha,
                             "aria-label": "Overlay opacity",
                             oninput: (e) => { st.alpha = Number(e.target.value); if (st.last) draw(...st.last); } });
  const stage = makeStage();
  const knob = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 6l-6 6 6 6M15 6l6 6-6 6" ' +
               'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const handle = h("div", { class: "page-divider", role: "slider", tabindex: 0, "aria-label": "Divider position",
                            "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": st.div },
                   h("span", { class: "page-divider__knob", "aria-hidden": "true" }));
  handle.firstChild.innerHTML = knob;
  const tagL = h("span", { class: "page-side page-side--left" });
  const tagR = h("span", { class: "page-side page-side--right" });
  stage.el.append(handle, tagL, tagR);
  stage.el.classList.add("page-stage--compare");
  const legend = h("ul", { class: "kit-timeline__legend" });
  const error = makeError();
  root.replaceChildren(
    thumbs.el,
    h("div", { class: "page-sides" }, segment("left", "Left"), segment("right", "Right")),
    h("div", { class: "page-controls" }, classes, h("label", { class: "page-step" }, "Opacity", alpha)),
    stage.el,
    legend,
    error,
  );

  function place() {
    handle.style.left = `${st.div}%`;
    handle.setAttribute("aria-valuenow", String(Math.round(st.div)));
    tagL.textContent = NAME[st.left];
    tagR.textContent = NAME[st.right];
    const x = (st.div / 100) * stage.el.clientWidth;
    const lw = tagL.offsetWidth;
    const shownL = Math.min(Math.max(x - tagL.offsetLeft, 0), lw);
    tagL.style.clipPath = shownL >= lw ? "none" : `inset(0px ${lw - shownL}px 0px 0px)`;
    const hiddenR = Math.min(Math.max(x - tagR.offsetLeft, 0), tagR.offsetWidth);
    tagR.style.clipPath = hiddenR <= 0 ? "none" : `inset(0px 0px 0px ${hiddenR}px)`;
  }
  if ("ResizeObserver" in window) new ResizeObserver(place).observe(stage.el);

  function setClasses(ex) {
    classes.hidden = ex.classes.length < 2;
    classes.replaceChildren(...ex.classes.map((c) => h("button", {
      type: "button", class: "kit-btn", "aria-pressed": String(c === st.cls), text: data.classes[c].name,
      onclick: () => { st.cls = c; render(); } })));
  }

  async function layer(ex, m) {
    if (m === "image") return null;
    if (m === "gt") return toCanvas(labelImage(await loadLabelMap(ex.gt), classColors));
    return toCanvas(heatImage(await loadLabelMap(ex.maps[m][String(st.cls)])));
  }

  async function render() {
    const my = ++st.token;
    stage.canvas.dataset.ready = "0";
    const ex = exs[st.ex];
    thumbs.select(st.ex);
    setClasses(ex);
    place();
    try {
      const [img, la, lb] = await Promise.all([loadImage(ex.image), layer(ex, st.left), layer(ex, st.right)]);
      if (my !== st.token) return;
      stage.size(ex.w, ex.h);
      draw(img, la, lb, ex);
      const gtShown = st.left === "gt" || st.right === "gt";
      setLegend(legend, data.classes, gtShown ? [0, ...ex.classes] : []);
      stage.canvas.setAttribute("aria-label", `Example ${st.ex + 1}, class ${data.classes[st.cls].name}: ` +
                                `${NAME[st.left]} left of the divider, ${NAME[st.right]} right of it`);
      error.hidden = true;
      stage.canvas.dataset.ready = "1";
    } catch (err) {
      if (my === st.token) error.hidden = false;
    }
  }

  function draw(img, la, lb, ex) {
    st.last = [img, la, lb, ex];
    const ctx = stage.canvas.getContext("2d");
    const cut = Math.round((st.div / 100) * ex.w);
    ctx.drawImage(img, 0, 0, ex.w, ex.h);
    [[la, 0, cut], [lb, cut, ex.w - cut]].forEach(([layerCanvas, x, w]) => {
      if (!layerCanvas || w <= 0) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, 0, w, ex.h);
      ctx.clip();
      drawOver(ctx, layerCanvas, ex.w, ex.h, st.alpha, true);
      ctx.restore();
    });
  }

  function setDiv(v) {
    st.div = Math.min(100, Math.max(0, v));
    place();
    if (st.last) draw(...st.last);
  }

  handle.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 20 : 5;
    const k = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step }[e.key];
    if (k) {
      e.preventDefault();
      setDiv(st.div + k);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setDiv(e.key === "Home" ? 0 : 100);
    }
  });

  // Mouse: press anywhere and drag. Touch: drag the line or swipe sideways; vertical swipes scroll the page.
  let drag = null;
  const capture = (id) => { try { stage.el.setPointerCapture(id); } catch (err) { /* synthetic or ended pointer */ } };
  stage.el.addEventListener("pointerdown", (e) => {
    const touch = e.pointerType !== "mouse";
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, active: !touch || handle.contains(e.target) };
    if (drag.active) {
      capture(e.pointerId);
      setDiv(stage.at(e).fx * 100);
    }
  });
  stage.el.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = Math.abs(e.clientX - drag.x0);
    if (!drag.active && dx > 6 && dx > Math.abs(e.clientY - drag.y0)) {
      drag.active = true;
      capture(e.pointerId);
    }
    if (drag.active) setDiv(stage.at(e).fx * 100);
  });
  const end = () => { drag = null; };
  stage.el.addEventListener("pointerup", end);
  stage.el.addEventListener("pointercancel", end);
  render();
  return { destroy() { root.replaceChildren(); } };
}
