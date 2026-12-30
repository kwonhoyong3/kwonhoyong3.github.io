// Interactive ②: one VOC image under a draggable divider, a different view on each side: the image, its ground truth,
// or the CAM M or the final seed of the Baseline, FSS only and PCSS. CAM M is drawn in the page's jet at alpha 0.5 (as
// the hero video), ground truth and seeds in the PASCAL VOC palette at alpha 0.6 over the image (background shows
// the image, 255 in the void colour). The tooltip reads the maps under the pointer. While a choice's maps load, the
// previous picture stays on the canvas, dimmed (data-ready 0), and follows the divider.
import { colourBar, labelTable, loadGray, loadImage, overlay, valueAt, VOID } from "./cam.js";
import { h, makeError, makeStage, makeThumbs, setLegend } from "./ui.js";

const CAM_ALPHA = 0.5;
const LABEL_ALPHA = 0.6;
const VIEWS = [["cam", "CAM M"], ["seed", "Seed"]];
const TIP_MS = 2500; // a touch's tooltip stays this long after the finger lifts

export function mountCompare(root, data) {
  const examples = data.compare;
  const models = new Set(data.models.map((m) => m.key));
  // [key, button text, button text on phones]
  const SIDES = [["image", "Image"], ["gt", "Ground truth", "GT"], ...data.models.map((m) => [m.key, m.label])];
  const NAME = Object.fromEntries(SIDES.map(([k, text]) => [k, text]));
  const labels = labelTable(data.palette, data.void);
  const className = (v) => (v === 0 ? "background" : v <= data.classes.length ? data.classes[v - 1]
    : "boundary (not annotated)");
  const swatches = []; // legend entries by label value
  data.palette.forEach((c, v) => (swatches[v] = { name: className(v), color: `rgb(${c.join(",")})` }));
  swatches[VOID] = { name: className(VOID), color: `rgb(${data.void.join(",")})` };

  const first = examples.findIndex((e) => e.id === data.defaults.compare);
  // shown: the maps of the current choice (null while they load); drawn: the maps on the canvas (the previous
  // choice's while the current one loads)
  const st = { ex: Math.max(0, first), cls: 0, view: "cam", left: "baseline", right: "pcss", div: 50, token: 0,
               shown: null, drawn: null };

  // a segmented control: one pressed button per group
  const segment = (label, options, onPick) => {
    const buttons = options.map(([key, text, short]) => {
      const b = h("button", { type: "button", "aria-pressed": "false", "data-key": key, onclick: () => onPick(key) });
      if (!short) b.textContent = text;
      else {
        b.append(h("span", { class: "page-long", text }), h("span", { class: "page-short", text: short }));
        b.title = text;
      }
      return b;
    });
    return {
      el: h("div", { class: "page-seg__options", role: "group", "aria-label": label }, ...buttons),
      set: (key) => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === key))),
    };
  };
  const labelled = (text, control, cls = "") => h("div", { class: `page-seg ${cls}`.trim() },
    h("span", { class: "page-seg__side", text }), control);

  const thumbs = makeThumbs((i) => chooseExample(i));
  thumbs.set(examples);
  thumbs.el.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-label",
    `Example ${i + 1}: ${examples[i].classes.map((c) => data.classes[c]).join(" and ")}`));
  const view = segment("View", VIEWS, (v) => setView(v));
  const chipGroup = h("div", { class: "kit-choices", role: "group", "aria-label": "Class" });
  const chips = labelled("Class", chipGroup, "page-chips");
  const left = segment("Left side", SIDES, (k) => setSide("left", k));
  const right = segment("Right side", SIDES, (k) => setSide("right", k));

  const stage = makeStage();
  stage.el.classList.add("page-stage--compare");
  const handle = h("div", { class: "page-divider", role: "slider", tabindex: 0, "aria-label": "Divider position",
                            "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": st.div },
                   h("span", { class: "page-divider__knob", "aria-hidden": "true" }));
  handle.firstChild.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path ' +
    'd="M9 6l-6 6 6 6M15 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round"/></svg>';
  const tagL = h("span", { class: "page-side page-side--left" });
  const tagR = h("span", { class: "page-side page-side--right" });
  stage.el.append(handle, tagL, tagR);
  const cbar = colourBar(data.jet);
  const legend = h("ul", { class: "kit-timeline__legend page-legend" });
  const error = makeError();

  root.replaceChildren(
    thumbs.el,
    h("div", { class: "page-bar" }, labelled("View", view.el), chips),
    h("div", { class: "page-sides" }, labelled("Left", left.el, "page-seg--left"),
      labelled("Right", right.el, "page-seg--right")),
    stage.el,
    h("div", { class: "page-key" }, cbar, legend),
    error,
  );

  const sideName = (side) => NAME[side] + (models.has(side) ? (st.view === "cam" ? " · CAM M" : " · seed") : "");

  function setChips() {
    const ex = examples[st.ex];
    chipGroup.replaceChildren(...ex.classes.map((c, i) =>
      h("button", { class: "kit-btn", type: "button", "aria-pressed": String(i === st.cls), text: data.classes[c],
                    onclick: () => chooseClass(i) })));
  }

  /** Pressed states, chips, colour bar and legend for the current choice (shown before its maps arrive). */
  function controls() {
    const ex = examples[st.ex];
    thumbs.select(st.ex);
    view.set(st.view);
    left.set(st.left);
    right.set(st.right);
    chipGroup.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(i === st.cls)));
    const sides = [st.left, st.right];
    const cams = st.view === "cam" && sides.some((s) => models.has(s));
    const gt = sides.includes("gt");
    chips.hidden = !(st.view === "cam" && ex.classes.length > 1);
    cbar.hidden = !cams;
    legend.hidden = !(gt || (st.view === "seed" && sides.some((s) => models.has(s))));
    if (!legend.hidden) setLegend(legend, swatches, [...ex.classes.map((c) => c + 1), ...(gt ? [VOID] : [])]);
    place();
  }

  function place() {
    handle.style.left = `${st.div}%`;
    handle.setAttribute("aria-valuenow", String(Math.round(st.div)));
    tagL.textContent = sideName(st.left);
    tagR.textContent = sideName(st.right);
    const ex = examples[st.ex];
    const what = st.view === "cam" && ex.classes.length > 1 ? ` (CAM M of ${data.classes[ex.classes[st.cls]]})` : "";
    stage.canvas.setAttribute("aria-label", `Example ${st.ex + 1}: ${tagL.textContent} left of the divider, ` +
                              `${tagR.textContent} right of it${what}.`);
    clipTags();
  }

  // the corner names slide under the divider: each is cut where the other side begins
  function clipTags() {
    const x = (st.div / 100) * stage.el.clientWidth;
    const lw = tagL.offsetWidth;
    const shownL = Math.min(Math.max(x - tagL.offsetLeft, 0), lw);
    tagL.style.clipPath = shownL >= lw ? "none" : `inset(0px ${lw - shownL}px 0px 0px)`;
    const rw = tagR.offsetWidth;
    const hiddenR = Math.min(Math.max(x - tagR.offsetLeft, 0), rw);
    tagR.style.clipPath = hiddenR <= 0 ? "none" : `inset(0px 0px 0px ${hiddenR}px)`;
  }
  const resize = "ResizeObserver" in window ? new ResizeObserver(clipTags) : null;
  if (resize) resize.observe(stage.el);

  /** The map a side shows (null: the image alone). */
  function mapUrl(ex, side) {
    if (side === "image") return null;
    if (side === "gt") return ex.gt;
    return st.view === "cam" ? ex.cams[side][String(ex.classes[st.cls])] : ex.seeds[side];
  }

  // the tooltip: hidden on a new choice, when the mouse leaves, and TIP_MS after a touch ends (at once when the browser
  // takes a touch over for scrolling or zooming)
  let tipTimer = 0;
  function hideTip() {
    clearTimeout(tipTimer);
    stage.hideTip();
  }

  async function render() {
    const my = ++st.token;
    stage.canvas.dataset.ready = "0"; // dimmed by the page CSS until this choice's maps arrive
    st.shown = null; // no tooltip from the previous choice while this one loads
    hideTip();
    try {
      controls();
      const ex = examples[st.ex];
      const sides = [st.left, st.right];
      const urls = sides.map((s) => mapUrl(ex, s));
      const [img, gt, ...maps] = await Promise.all([loadImage(ex.image), loadGray(ex.gt),
                                                    ...urls.map((u) => u && loadGray(u))]);
      if (my !== st.token) return; // a newer choice won
      st.shown = st.drawn = { ex, img, gt, view: st.view, sides: sides.map((s, i) => [s, maps[i]]) };
      stage.size(ex.w, ex.h);
      draw();
      place();
      error.hidden = true;
      stage.canvas.dataset.ready = "1";
    } catch (err) {
      console.error(err);
      if (my === st.token) error.hidden = false; // the dimmed picture stays, with the error line
    }
  }

  /** The picture with the cut at the divider: the current choice's maps, or while they load the previous ones (dimmed),
   * so the cut follows the handle at all times. */
  function draw() {
    const s = st.shown || st.drawn;
    if (!s) return;
    const { ex, img } = s;
    const ctx = stage.canvas.getContext("2d");
    const cut = Math.round((st.div / 100) * ex.w);
    s.sides.forEach(([side, map], i) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(i === 0 ? 0 : cut, 0, i === 0 ? cut : ex.w - cut, ex.h);
      ctx.clip();
      if (!map) ctx.drawImage(img, 0, 0, ex.w, ex.h);
      else if (models.has(side) && s.view === "cam") overlay(ctx, img, map, data.jet, CAM_ALPHA);
      else overlay(ctx, img, map, labels, LABEL_ALPHA);
      ctx.restore();
    });
  }

  function setDiv(v) {
    st.div = Math.min(100, Math.max(0, v));
    place();
    draw();
  }

  function chooseExample(i) {
    st.ex = i;
    st.cls = 0;
    setChips();
    render();
  }

  function chooseClass(i) {
    st.cls = i;
    render();
  }

  function setView(v) {
    st.view = v;
    render();
  }

  function setSide(side, key) {
    st[side] = key;
    render();
  }

  /** The tooltip: each model side's CAM M value or seed class, then the ground-truth class. */
  function tipFor(e) {
    const s = st.shown;
    if (!s) return;
    const p = stage.at(e);
    const lines = [];
    const seen = new Set();
    for (const [side, map] of s.sides) {
      if (!models.has(side) || seen.has(side)) continue;
      seen.add(side);
      const v = valueAt(map, p.x, p.y);
      lines.push([NAME[side], s.view === "cam" ? (v / 255).toFixed(2) : className(v)]);
    }
    lines.push(["Ground truth", className(valueAt(s.gt, p.x, p.y))]);
    stage.showTip(lines, p.fx, p.fy);
  }

  handle.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 20 : 5;
    const k = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step }[e.key];
    if (k) {
      e.preventDefault();
      setDiv(st.div + k);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault(); // move the divider, not the page
      setDiv(e.key === "Home" ? 0 : 100);
    }
  });

  // Mouse: press anywhere and drag; hovering names the pixel. Touch: drag the line (44 px hit area) or swipe sideways
  // on the image; a tap moves the divider there and names the pixel; vertical swipes scroll the page and pinches zoom
  // it (touch-action: pan-y pinch-zoom), never moving the divider.
  let drag = null; // {id, x0, y0, active, moved}
  stage.el.addEventListener("pointerdown", (e) => {
    const touch = e.pointerType !== "mouse";
    clearTimeout(tipTimer);
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, active: !touch || handle.contains(e.target),
             moved: false };
    if (drag.active) {
      stage.el.setPointerCapture(e.pointerId);
      setDiv(stage.at(e).fx * 100);
    }
    if (!touch) tipFor(e);
  });
  stage.el.addEventListener("pointermove", (e) => {
    if (drag && drag.id === e.pointerId) {
      const dx = Math.abs(e.clientX - drag.x0);
      const dy = Math.abs(e.clientY - drag.y0);
      if (dx > 6 || dy > 6) drag.moved = true;
      if (!drag.active && dx > 6 && dx > dy) {
        drag.active = true;
        stage.el.setPointerCapture(e.pointerId);
      }
      if (drag.active) {
        setDiv(stage.at(e).fx * 100);
        tipFor(e);
        return;
      }
    }
    if (e.pointerType === "mouse") tipFor(e);
  });
  const end = (e) => {
    const touch = e.pointerType !== "mouse";
    if (drag && drag.id === e.pointerId && e.type === "pointerup" && touch && !drag.moved) {
      setDiv(stage.at(e).fx * 100); // a tap
      tipFor(e);
    }
    if (touch) {
      clearTimeout(tipTimer);
      if (e.type === "pointercancel") stage.hideTip(); // the browser scrolls or zooms
      else tipTimer = setTimeout(hideTip, TIP_MS); // time to read a tap's (or a drag's last) values
    }
    drag = null;
  };
  stage.el.addEventListener("pointerup", end);
  stage.el.addEventListener("pointercancel", end);
  stage.el.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && !drag && hideTip());

  setChips();
  render();
  return {
    destroy() {
      st.token++;
      clearTimeout(tipTimer);
      if (resize) resize.disconnect();
      root.replaceChildren();
    },
  };
}
