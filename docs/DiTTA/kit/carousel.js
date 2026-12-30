// Carousel of the project-page kit. The figures inside [data-carousel] become slides: prev/next arrows beside the
// slide and a row of chips named by each figure's data-label under it (the .kit-choices buttons). On phones the arrows,
// the chips (drawn as dots) and an "n / N" counter share one row under the slide. Without JavaScript the figures
// simply stay stacked.

export const SWIPE_MIN = 48; // px of horizontal travel for a swipe
export const CONTROL_STRIP = 56; // px at the bottom of a video that belong to its native controls: no swipe from there

/** i wrapped into 0..n-1 from either side. */
export function wrapIndex(i, n) {
  return ((i % n) + n) % n;
}

/**
 * +1 (next), -1 (previous) or 0 for a touch that moved by (dx, dy) px and started `fromBottom` px above the bottom
 * edge of the slide's media (negative when it started below the media, e.g. on the caption).
 */
export function swipeStep(dx, dy, fromBottom) {
  if (!(fromBottom >= CONTROL_STRIP)) return 0;
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < 1.5 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

const CHEVRON = { prev: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7" };
const SVG_NS = "http://www.w3.org/2000/svg";

function el(tag, cls, attrs = {}) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function arrow(which, label) {
  const b = el("button", `kit-carousel__arrow kit-carousel__${which}`, { type: "button", "aria-label": label });
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  for (const [k, v] of Object.entries({ d: CHEVRON[which], fill: "none", stroke: "currentColor", "stroke-width": "2",
    "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, v);
  svg.append(path);
  b.append(svg);
  return b;
}

/**
 * Turn the child figures of `root` into slides (see the top of this file). Returns { show(i), index() }, or null when
 * root has fewer than two figures or is a carousel already.
 */
export function mountCarousel(root) {
  const slides = [...root.children].filter((c) => c.tagName === "FIGURE");
  if (slides.length < 2 || root.classList.contains("kit-carousel--ready")) return null;
  const n = slides.length;
  const names = slides.map((s, k) => s.dataset.label || `Example ${k + 1}`);

  root.classList.add("kit-carousel--ready");
  root.setAttribute("role", "region");
  root.setAttribute("aria-roledescription", "carousel");
  slides.forEach((s, k) => {
    s.classList.add("kit-carousel__slide");
    s.setAttribute("role", "group");
    s.setAttribute("aria-roledescription", "slide");
    s.setAttribute("aria-label", `${k + 1} of ${n}: ${names[k]}`);
  });
  const prev = arrow("prev", "Previous example");
  const next = arrow("next", "Next example");
  const chips = el("div", "kit-choices kit-carousel__chips", {
    role: "group", "aria-label": root.getAttribute("aria-label") || "Examples" });
  const chipButtons = names.map((name, k) => {
    const b = el("button", "kit-btn", { type: "button", "aria-pressed": "false", "aria-label": name });
    b.textContent = name;
    b.dataset.index = String(k);
    chips.append(b);
    return b;
  });
  const count = el("span", "kit-carousel__count", { "aria-hidden": "true" });
  const nav = el("div", "kit-carousel__nav");
  nav.append(chips, count);
  const live = el("div", "kit-carousel__live", { "aria-live": "polite" });
  root.append(prev, next, nav, live);

  let cur = 0;
  function show(i, announce = true) {
    cur = wrapIndex(i, n);
    slides.forEach((s, k) => {
      s.hidden = k !== cur;
      if (k !== cur) for (const v of s.querySelectorAll("video")) v.pause();
    });
    chipButtons.forEach((b, k) => b.setAttribute("aria-pressed", String(k === cur)));
    count.textContent = `${cur + 1} / ${n}`;
    if (announce) live.textContent = slides[cur].getAttribute("aria-label");
  }

  prev.addEventListener("click", () => show(cur - 1));
  next.addEventListener("click", () => show(cur + 1));
  chips.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) show(Number(b.dataset.index));
  });
  root.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const t = e.target;
    if (t !== prev && t !== next && !chips.contains(t)) return; // a focused video keeps its own arrow keys
    e.preventDefault();
    show(cur + (e.key === "ArrowRight" ? 1 : -1));
    if (chips.contains(t)) chipButtons[cur].focus();
  });

  let touch = null;
  root.addEventListener("touchstart", (e) => {
    touch = null;
    if (e.touches.length !== 1) return;
    const media = slides[cur].querySelector("video, img") || slides[cur];
    const r = media.getBoundingClientRect();
    const t = e.touches[0];
    if (t.clientX < r.left || t.clientX > r.right || t.clientY < r.top) return;
    touch = { x: t.clientX, y: t.clientY, fromBottom: r.bottom - t.clientY };
  }, { passive: true });
  root.addEventListener("touchend", (e) => {
    if (!touch) return;
    const t = e.changedTouches[0];
    const step = swipeStep(t.clientX - touch.x, t.clientY - touch.y, touch.fromBottom);
    touch = null;
    if (step) show(cur + step);
  }, { passive: true });
  root.addEventListener("touchcancel", () => (touch = null), { passive: true });

  show(0, false);
  return { show, index: () => cur };
}
