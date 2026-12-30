// Small DOM helpers shared by the two viewers (tabs, thumbnails, the image stage, tooltip, legend).

export function h(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

/** Tabs (role=tab) over `labels` controlling one tab panel; returns {el, panel, select(i)}; onSelect(i) runs on
 * user choice. `id` prefixes the element ids. */
export function makeTabs(labels, ariaLabel, onSelect, id) {
  const el = h("div", { class: "kit-tabs", role: "tablist", "aria-label": ariaLabel });
  const panel = h("div", { role: "tabpanel", id: `${id}-panel` });
  const buttons = labels.map((label, i) =>
    h("button", { type: "button", role: "tab", id: `${id}-tab-${i}`, "aria-controls": `${id}-panel`,
                  "aria-selected": "false", text: label, onclick: () => onSelect(i) }),
  );
  el.append(...buttons);
  el.addEventListener("keydown", (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (i < 0 || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
    const j = (i + (e.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length;
    buttons[j].focus();
    onSelect(j);
  });
  return {
    el,
    panel,
    select(i) {
      buttons.forEach((b, j) => {
        b.setAttribute("aria-selected", String(i === j));
        b.tabIndex = i === j ? 0 : -1;
      });
      panel.setAttribute("aria-labelledby", buttons[i].id);
    },
  };
}

/** Thumbnail buttons of the examples of one dataset. */
export function makeThumbs(onSelect) {
  const el = h("div", { class: "page-thumbs", role: "group", "aria-label": "Example" });
  let buttons = [];
  return {
    el,
    set(examples) {
      buttons = examples.map((ex, i) =>
        h(
          "button",
          { type: "button", "aria-pressed": "false", "aria-label": `Example ${i + 1}`, onclick: () => onSelect(i) },
          h("img", { src: ex.image, alt: "", width: Math.round((56 * ex.w) / ex.h), height: 56 }),
        ),
      );
      el.replaceChildren(...buttons);
    },
    select(i) {
      buttons.forEach((b, j) => b.setAttribute("aria-pressed", String(i === j)));
    },
  };
}

/** The image stage: a canvas at the example's pixel size, scaled to the column (and to 72vh in height). */
export function makeStage() {
  const canvas = h("canvas", { "data-ready": "0", role: "img" });
  // the tip repeats what the pointer is over; screen readers get the legend and the canvas label instead
  const tip = h("div", { class: "page-tip", "aria-hidden": "true", hidden: true });
  const el = h("div", { class: "page-stage" }, canvas, tip);
  return {
    el,
    canvas,
    tip,
    size(w, h) {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      el.style.setProperty("--page-aspect", `${w} / ${h}`);
      el.style.maxWidth = `calc(72vh * ${w / h})`;
    },
    /** canvas pixel coordinates of a pointer event */
    at(e) {
      const r = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - r.left) / r.width) * canvas.width,
        y: ((e.clientY - r.top) / r.height) * canvas.height,
        fx: (e.clientX - r.left) / r.width,
        fy: (e.clientY - r.top) / r.height,
      };
    },
    showTip(lines, fx, fy) {
      tip.replaceChildren(...lines.map((l) => h("div", {}, h("span", { class: "page-tip__k", text: l[0] }), l[1])));
      tip.hidden = false;
      // keep the whole tip inside the stage (and so inside a phone screen): clamp its centre in pixels
      const sw = el.clientWidth;
      const half = Math.min(tip.offsetWidth, sw - 8) / 2;
      tip.style.left = `${Math.min(Math.max(fx * sw, half + 4), sw - half - 4)}px`;
      tip.style.top = `${fy * 100}%`;
      tip.classList.toggle("page-tip--below", fy < 0.25);
    },
    hideTip() {
      tip.hidden = true;
    },
  };
}

/** One error line per viewer: shown on a failed load, hidden by the next successful one. */
export function makeError() {
  return h("p", { class: "page-error", hidden: true, text: "This example could not be loaded. Pick it again or try another one." });
}

/** The image credit of an example (COCO images), hidden when the example has none. */
export function makeCredit() {
  const el = h("p", { class: "page-credit", hidden: true });
  return {
    el,
    set(ex) {
      el.hidden = !ex.credit;
      if (!ex.credit) return el.replaceChildren();
      el.replaceChildren("Image: ", h("a", { href: ex.credit_url, text: ex.credit }), " (",
                         h("a", { href: ex.license_url, text: ex.license }), ")");
    },
  };
}

/** Legend items of the given class indices. */
export function setLegend(ul, classes, indices) {
  ul.replaceChildren(
    ...indices.map((v) =>
      h(
        "li",
        {},
        h("span", { class: "kit-timeline__swatch", style: `background:${classes[v].color}` }),
        classes[v].name,
      ),
    ),
  );
}
