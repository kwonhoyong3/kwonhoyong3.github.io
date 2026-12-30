// Interactive 2: two methods on one image, split by a draggable divider (paper outputs of FreeDA, Talk2DINO* with
// DINOv3, and DINOde; ground truth).
import { className, hexToRgb, labelAt, loadImage, loadLabelMap, overlayCanvas, presentClasses } from "./labelmap.js";
import { h, makeCredit, makeError, makeStage, makeTabs, makeThumbs, setLegend } from "./ui.js";

// [key, button label, full name]
const METHODS = [
  ["gt", "GT", "Ground truth"],
  ["freeda", "FreeDA", "FreeDA"],
  ["talk2dino", "Talk2DINO*", "Talk2DINO*"],
  ["dinode", "DINOde", "DINOde"],
];
const NAME = Object.fromEntries(METHODS.map(([k, , full]) => [k, full]));

export function mountCompare(root, data) {
  const sets = data.datasets.filter((d) => d.compare.length);
  const st = { ds: 0, ex: 0, left: "dinode", right: "gt", div: 50, alpha: 0.6, token: 0, maps: null };
  const colors = new Map(sets.map((d) => [d.key, d.classes.map((c) => hexToRgb(c.color))]));

  const tabs = makeTabs(sets.map((d) => d.name), "Dataset", (i) => chooseSet(i), "compare");
  const thumbs = makeThumbs((i) => chooseExample(i));
  const stage = makeStage();
  // one segmented control per side of the divider
  const segment = (side, label) => {
    const buttons = METHODS.map(([k, text]) =>
      h("button", { type: "button", "aria-pressed": String(st[side] === k), "data-key": k, text,
                    onclick: () => {
                      st[side] = k;
                      buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === k)));
                      render();
                    } }));
    return h("div", { class: `page-seg page-seg--${side}` },
      h("span", { class: "page-seg__side", text: label }),
      h("div", { class: "page-seg__options", role: "group", "aria-label": `${label} method` }, ...buttons));
  };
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
  const credit = makeCredit();
  const error = makeError();

  tabs.panel.append(
    thumbs.el,
    h("div", { class: "page-sides" }, segment("left", "Left"), segment("right", "Right")),
    stage.el,
    credit.el,
    legend,
    error,
  );
  root.replaceChildren(tabs.el, tabs.panel);

  const current = () => data.examples[sets[st.ds].compare[st.ex]];
  const urlOf = (ex, m) => (m === "gt" ? ex.gt : ex.methods[m]);

  function place() {
    handle.style.left = `${st.div}%`;
    handle.setAttribute("aria-valuenow", String(Math.round(st.div)));
    stage.canvas.setAttribute("aria-label", `${sets[st.ds].name}, example ${st.ex + 1}: ${NAME[st.left]} on the ` +
                              `left of the divider, ${NAME[st.right]} on the right; the classes are listed below.`);
    tagL.textContent = NAME[st.left];
    tagR.textContent = NAME[st.right];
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
  if ("ResizeObserver" in window) new ResizeObserver(clipTags).observe(stage.el);

  async function render() {
    const my = ++st.token;
    stage.canvas.dataset.ready = "0";
    st.maps = null;
    place();
    const ex = current();
    const cols = colors.get(ex.dataset);
    credit.set(ex);
    try {
      const [img, la, lb, ma, mb, gt] = await Promise.all([
        loadImage(ex.image), overlayCanvas(urlOf(ex, st.left), cols), overlayCanvas(urlOf(ex, st.right), cols),
        loadLabelMap(urlOf(ex, st.left)), loadLabelMap(urlOf(ex, st.right)), loadLabelMap(ex.gt)]);
      if (my !== st.token) return;
      st.maps = { left: ma, right: mb, gt };
      stage.size(ex.w, ex.h);
      draw(img, la, lb, ex);
      const present = new Set([...presentClasses(ma), ...presentClasses(mb), ...presentClasses(gt)]);
      setLegend(legend, sets[st.ds].classes, [...present].sort((a, b) => a - b));
      error.hidden = true;
      stage.canvas.dataset.ready = "1";
    } catch (err) {
      if (my === st.token) error.hidden = false;
    }
  }

  let last = null;
  function draw(img, la, lb, ex) {
    last = [img, la, lb, ex];
    const ctx = stage.canvas.getContext("2d");
    const cut = Math.round((st.div / 100) * ex.w);
    ctx.globalAlpha = 1;
    ctx.drawImage(img, 0, 0, ex.w, ex.h);
    ctx.globalAlpha = st.alpha;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cut, ex.h);
    ctx.clip();
    ctx.drawImage(la, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(cut, 0, ex.w - cut, ex.h);
    ctx.clip();
    ctx.drawImage(lb, 0, 0);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function setDiv(v) {
    st.div = Math.min(100, Math.max(0, v));
    place();
    if (last) draw(...last);
  }

  function chooseSet(i) {
    st.ds = i;
    tabs.select(i);
    thumbs.set(sets[i].compare.map((id) => data.examples[id]));
    chooseExample(0);
  }

  function chooseExample(i) {
    st.ex = i;
    st.maps = null; // no class names from the previous example while this one loads
    thumbs.select(i);
    stage.hideTip();
    render();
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

  // Mouse: press anywhere and drag. Touch: drag the line (44 px hit area) or swipe sideways on the image; a tap
  // only names the classes; vertical swipes scroll the page (touch-action: pan-y) and never move the divider.
  let drag = null; // {id, x0, y0, active}
  const tipFor = (e) => {
    if (!st.maps) return;
    const p = stage.at(e);
    const classes = sets[st.ds].classes;
    const lines = [];
    const side = [[st.left, st.maps.left], [st.right, st.maps.right]];
    for (const [m, map] of st.left === st.right ? side.slice(0, 1) : side) {
      if (m !== "gt") lines.push([NAME[m], className(classes, labelAt(map, p.x, p.y))]);
    }
    lines.push(["Ground truth", className(classes, labelAt(st.maps.gt, p.x, p.y))]);
    stage.showTip(lines, p.fx, p.fy);
  };
  stage.el.addEventListener("pointerdown", (e) => {
    const touch = e.pointerType !== "mouse";
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, active: !touch || handle.contains(e.target) };
    if (drag.active) {
      stage.el.setPointerCapture(e.pointerId);
      setDiv(stage.at(e).fx * 100);
    }
    if (!touch) tipFor(e);
  });
  stage.el.addEventListener("pointermove", (e) => {
    if (drag && drag.id === e.pointerId) {
      const dx = Math.abs(e.clientX - drag.x0);
      if (!drag.active && dx > 6 && dx > Math.abs(e.clientY - drag.y0)) {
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
    if (drag && drag.id === e.pointerId && !drag.active && e.type === "pointerup") tipFor(e); // a tap
    drag = null;
  };
  stage.el.addEventListener("pointerup", end);
  stage.el.addEventListener("pointercancel", end);
  stage.el.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && !drag && stage.hideTip());

  chooseSet(0);
  return { destroy() {} };
}
