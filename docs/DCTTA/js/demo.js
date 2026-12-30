// "Click by click": SAM and DC-TTA under the paper's click protocol on selected CAMO images, replayed from the paper
// code's recorded results (no model runs in the browser). Choosing an example plays it from its first click: each click
// lands as a dot with a ripple, then the mask fades to the next one. With reduced motion it opens on its last click.
// Test hooks (URL): ?demo=test exposes window.__dctta; &step=<ms> sets the time per click.
import { decodeGrayPng } from "./png.js";

const UNIT = ["#2a78d6", "#6250d6", "#e87ba4", "#eb6834", "#eda100"];
const POS = "#1baf7a";
const NEG = "#e34948";
const MAX_CLICKS = 20;
const STEP_MS = 800;

const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const UNIT_RGB = UNIT.map(hexRgb);

async function fetchOk(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r;
}
const fetchBytes = async (url) => new Uint8Array(await (await fetchOk(url)).arrayBuffer());
const fetchJSON = async (url) => (await fetchOk(url)).json();

async function decodeImage(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

// the photo's pixels, for drawing only (canvas readback noise there is invisible)
function pixels(img) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height).data;
}

// The 8-bit values of a recorded mask PNG (DC-TTA's unit labels), decoded from its bytes (exact); through a canvas only
// where the browser has no DecompressionStream or the file is not 8-bit grayscale.
async function grayPixels(url) {
  if (typeof DecompressionStream === "function") {
    try {
      return (await decodeGrayPng(await fetchBytes(url))).data;
    } catch (e) { /* fall back to the canvas */ }
  }
  const px = pixels(await decodeImage(url));
  const out = new Uint8Array(px.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = px[4 * i];
  return out;
}

function edgesOf(mask, w, h) {
  const e = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) e[i] = 1;
    }
  }
  return e;
}

// A still layer: the photo with a mask and its outline (labels: 0 outside; 1..K unit colours; 255 white, SAM's mask or
// DC-TTA pixels no unit covers), or the photo alone (labels null). The clicks are drawn on top, frame by frame.
function layer(base, labels, w, h) {
  const out = new ImageData(new Uint8ClampedArray(base), w, h);
  const d = out.data;
  if (labels) {
    const inside = new Uint8Array(labels.length);
    for (let i = 0; i < labels.length; i++) {
      const v = labels[i];
      if (!v) continue;
      inside[i] = 1;
      const [r, gg, b] = v === 255 ? [255, 255, 255] : UNIT_RGB[(v - 1) % UNIT_RGB.length];
      const a = v === 255 ? 0.45 : 0.5;
      d[4 * i] = d[4 * i] * (1 - a) + r * a;
      d[4 * i + 1] = d[4 * i + 1] * (1 - a) + gg * a;
      d[4 * i + 2] = d[4 * i + 2] * (1 - a) + b * a;
    }
    const e = edgesOf(inside, w, h);
    for (let i = 0; i < e.length; i++) if (e[i]) { d[4 * i] = 255; d[4 * i + 1] = 255; d[4 * i + 2] = 255; }
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d").putImageData(out, 0, 0);
  return c;
}

const smooth = (t) => t * t * (3 - 2 * t); // 0 -> 1, exactly 1 at t = 1
const pop = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2; // ease-out with a small overshoot, 1 at t = 1

// one click: a white-rimmed dot (green positive, red negative); while it lands (t < 1) it grows from nothing with a
// ripple ring spreading out from it
function drawClick(g, [y, x, positive], r, t = 1) {
  const cx = x + 0.5, cy = y + 0.5, s = Math.max(0, pop(t));
  if (t < 1) {
    g.beginPath();
    g.arc(cx, cy, r * (1 + 2.5 * t), 0, 2 * Math.PI);
    g.strokeStyle = positive ? POS : NEG;
    g.globalAlpha = 1 - t;
    g.lineWidth = Math.max(2, r / 3);
    g.stroke();
    g.globalAlpha = 1;
  }
  g.beginPath();
  g.arc(cx, cy, (r + 2) * s, 0, 2 * Math.PI);
  g.fillStyle = "#fff";
  g.fill();
  g.beginPath();
  g.arc(cx, cy, r * s, 0, 2 * Math.PI);
  g.fillStyle = positive ? POS : NEG;
  g.fill();
}

function hash(a) {
  let h = 2166136261;
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619) >>> 0;
  return h;
}

// The chart's viewBox follows its drawn width, so the labels keep their size from a phone to a desktop; a resize (a phone
// turned sideways) redraws the last series.
const chartSeries = new WeakMap();

function chart(svg, sam, dctta) {
  if (!chartSeries.has(svg) && typeof ResizeObserver !== "undefined") {
    let width = 0;
    new ResizeObserver(() => {
      const w = Math.round(svg.getBoundingClientRect().width);
      if (w && w !== width) {
        width = w;
        drawChart(svg, ...chartSeries.get(svg));
      }
    }).observe(svg);
  }
  chartSeries.set(svg, [sam, dctta]);
  drawChart(svg, sam, dctta);
}

function drawChart(svg, sam, dctta) {
  const W = Math.max(240, Math.round(svg.getBoundingClientRect().width) || 400);
  svg.setAttribute("viewBox", `0 0 ${W} 132`);
  const x0 = 34, x1 = W - 6;
  const X = (k) => x0 + (k - 1) * ((x1 - x0) / (MAX_CLICKS - 1));
  const Y = (v) => 108 - Math.max(0, Math.min(1, v)) * 96;
  const text = (x, y, s, fill, anchor = "start") =>
    `<text x="${x}" y="${y}" font-size="12" fill="${fill}" text-anchor="${anchor}">${s}</text>`;
  const line = (vals, colour) => vals.length
    ? `<polyline fill="none" stroke="${colour}" stroke-width="2" points="${vals.map((v, i) => `${X(i + 1)},${Y(v)}`).join(" ")}"/>`
      + vals.map((v, i) => `<circle cx="${X(i + 1)}" cy="${Y(v)}" r="2.5" fill="${colour}"/>`).join("")
    : "";
  svg.innerHTML = `<line x1="${x0}" x2="${x1}" y1="${Y(0.9)}" y2="${Y(0.9)}" stroke="#6e6e6e" stroke-dasharray="4 4"/>`
    + text(0, Y(0.9) + 4, "90%", "#6e6e6e") + text(0, Y(0) + 4, "0", "#6e6e6e")
    + text(x0, 126, "1", "#6e6e6e", "middle") + text(x1, 126, `${MAX_CLICKS} clicks`, "#6e6e6e", "end")
    + line(sam, "#4d4d4d") + line(dctta, UNIT[0])
    + text(x1, Y(0.22), "SAM", "#4d4d4d", "end") + text(x1, Y(0.08), "DC-TTA", UNIT[0], "end");
}

const nocOf = (ious) => {
  const k = ious.findIndex((v) => v >= 0.9);
  return k < 0 ? `not within ${ious.length}` : String(k + 1);
};

export async function mountDemo(root, { index = "data/demo.json" } = {}) {
  if (!root) return null;
  const params = new URLSearchParams(location.search);
  const hook = params.get("demo");
  const stepMs = hook === "test" && params.get("step") ? Number(params.get("step")) : STEP_MS;
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (sel) => root.querySelector(sel);
  const canvases = { sam: $('[data-panel="sam"] canvas'), dctta: $('[data-panel="dctta"] canvas') };
  const status = (s) => { $("[data-status]").textContent = s; };
  const S = {
    data: null, gen: 0, ready: false, image: null, replay: null, masks: null, k: 0, n: 0, r: 4,
    panels: null, raf: null, t0: 0, textsShown: true,
  };

  const iouText = (panel, v) => {
    $(`[data-panel="${panel}"] [data-iou]`).textContent = v === null || v === undefined ? "IoU –" : `IoU ${(v * 100).toFixed(1)}%`;
  };
  const pressChip = (im) => {
    for (const b of root.querySelectorAll("[data-images] button")) b.setAttribute("aria-pressed", String(b.dataset.slug === im.slug));
  };
  const stop = () => {
    if (S.raf !== null) cancelAnimationFrame(S.raf);
    S.raf = null;
  };

  // Every click of the protocol takes one step (stepMs): the new dot lands with a ripple (the first DROP of the step),
  // then the mask fades from the model's previous click to this one while its IoU counts up (FADE), then a short hold.
  // Each model shows its own clicks; one that reached 90% IoU stays on its last click.
  const DROP = 0.3, FADE = 0.4;
  const MODELS = ["sam", "dctta"];
  const own = (m, k) => Math.min(k, S.replay[m].iou.length);
  const layerAt = (m, km) => layer(S.image.base, km ? S.masks[m][km - 1] : null, S.image.w, S.image.h);

  // The counter on each image: the model's own clicks so far; once it stops (the protocol stops at 90% IoU, or after
  // 20 clicks) "Done in N clicks" or "Not done in N clicks", so the two models' counts can be compared at a glance.
  function setCount(m, km, stopped) {
    const el = $(`[data-panel="${m}"] [data-count]`);
    const ious = S.replay[m].iou, n = ious.length;
    const [text, state] = !stopped ? [`Click ${km}`, "running"]
      : ious[n - 1] >= 0.9 ? [`✓ Done in ${n} clicks`, "done"] : [`Not done in ${n} clicks`, "missed"];
    if (el.textContent !== text) el.textContent = text;
    if (el.dataset.state !== state) el.dataset.state = state;
    el.hidden = km === 0;
  }

  function drawPanel(m, p) {
    const P = S.panels[m];
    const g = canvases[m].getContext("2d");
    const pd = P.changed ? Math.min(1, p / DROP) : 1;
    const pf = P.changed ? Math.min(1, Math.max(0, (p - DROP) / FADE)) : 1;
    g.globalAlpha = 1;
    g.drawImage(pf < 1 ? P.from : P.to, 0, 0);
    if (pf > 0 && pf < 1) {
      g.globalAlpha = smooth(pf);
      g.drawImage(P.to, 0, 0);
      g.globalAlpha = 1;
    }
    const clicks = S.replay[m].clicks.slice(0, P.km);
    clicks.forEach((c, i) => drawClick(g, c, S.r, i === clicks.length - 1 ? pd : 1));
    if (pf >= 1) iouText(m, P.iouTo);
    else if (pf > 0) iouText(m, (P.iouFrom ?? 0) + (P.iouTo - (P.iouFrom ?? 0)) * smooth(pf));
    else iouText(m, P.iouFrom);
  }

  // the chart and DC-TTA's units at step k (shown when the masks start to change)
  function showTexts(k) {
    const r = S.replay, kd = own("dctta", k);
    chart($("[data-chart]"), r.sam.iou.slice(0, own("sam", k)), r.dctta.iou.slice(0, kd));
    const ul = $("[data-units]");
    ul.innerHTML = "";
    for (let i = 0; i < r.dctta.n_units[kd - 1]; i++) {
      const li = document.createElement("li");
      li.innerHTML = `<i style="background:${UNIT[i % UNIT.length]}"></i>Unit ${i + 1}`;
      ul.appendChild(li);
    }
  }

  function beginStep(k) {
    S.k = k;
    for (const m of MODELS) {
      const P = S.panels[m], km = own(m, k), before = own(m, k - 1);
      P.changed = km !== before;
      if (P.changed) {
        P.from = P.to;
        P.to = layerAt(m, km);
        P.iouFrom = before ? S.replay[m].iou[before - 1] : null;
        P.iouTo = S.replay[m].iou[km - 1];
        setCount(m, km, false);
      }
      P.km = km;
    }
    S.textsShown = false;
    status(`Paper protocol · click ${k} of ${S.n}`);
    $("[data-noc]").hidden = true;
    S.t0 = performance.now();
    S.raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    const p = Math.min(1, Math.max(0, (now - S.t0) / stepMs));
    if (!S.textsShown && p >= DROP) {
      showTexts(S.k);
      S.textsShown = true;
    }
    for (const m of MODELS) {
      drawPanel(m, p);
      // a model's last click: "Done" once its mask has faded in and its IoU shows the final value
      const P = S.panels[m];
      if (P.changed && P.km === S.replay[m].iou.length && p >= DROP + FADE) setCount(m, P.km, true);
    }
    if (p < 1) {
      S.raf = requestAnimationFrame(frame);
      return;
    }
    S.raf = null;
    if (S.k < S.n) beginStep(S.k + 1);
    else finish();
  }

  function finish() {
    const r = S.replay;
    status(`Paper protocol · ${S.n} clicks`);
    const noc = $("[data-noc]");
    // each model's count stays on one line (numbers and fixed words only, so innerHTML is safe)
    noc.innerHTML = `Clicks to 90% IoU — <span>DC-TTA (ours): ${nocOf(r.dctta.iou)}</span> · <span>SAM: ${nocOf(r.sam.iou)}</span>`;
    noc.hidden = false;
  }

  // reduced motion: the last click at once, the same frame the animation ends on
  function still(k) {
    S.k = k;
    for (const m of MODELS) {
      const P = S.panels[m];
      P.km = own(m, k);
      P.changed = false;
      P.to = layerAt(m, P.km);
      P.iouTo = S.replay[m].iou[P.km - 1];
      drawPanel(m, 1);
      setCount(m, P.km, P.km === S.replay[m].iou.length);
    }
    showTexts(k);
    finish();
  }

  async function play(im) {
    stop();
    const gen = ++S.gen;
    pressChip(im);
    S.ready = false;
    status("Loading the example…");
    let img, r, sam, dctta;
    try {
      [img, r] = await Promise.all([decodeImage(im.image), fetchJSON(im.replay)]);
      [sam, dctta] = await Promise.all([Promise.all(r.sam.masks.map(grayPixels)), Promise.all(r.dctta.masks.map(grayPixels))]);
    } catch (e) {
      if (gen === S.gen) status(`The example could not load: ${e.message}`);
      return;
    }
    if (gen !== S.gen) return;
    for (const c of Object.values(canvases)) { c.width = im.w; c.height = im.h; }
    S.image = { ...im, base: pixels(img) };
    S.replay = r;
    S.masks = { sam, dctta };
    S.n = Math.max(r.sam.iou.length, r.dctta.iou.length);
    S.r = Math.max(4, Math.round(Math.max(im.w, im.h) / 90));
    const photo = layer(S.image.base, null, im.w, im.h);
    S.panels = { sam: { to: photo, km: 0, iouTo: null }, dctta: { to: photo, km: 0, iouTo: null } };
    for (const m of MODELS) setCount(m, 0, false);
    S.ready = true;
    if (reduced) still(S.n);
    else beginStep(1);
  }

  async function start() {
    S.data = await fetchJSON(index);
    const chips = $("[data-images]");
    S.data.images.forEach((im, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "kit-btn";
      b.textContent = im.label;
      b.dataset.slug = im.slug;
      b.setAttribute("aria-pressed", String(i === 0));
      b.addEventListener("click", () => play(im));
      chips.appendChild(b);
    });
    await play(S.data.images[0]);
  }

  if (hook === "test") {
    window.__dctta = {
      state: () => ({
        ready: S.ready, playing: S.raf !== null, image: S.image && S.image.slug, k: S.k, n: S.n,
      }),
      pixelsHash: () => (S.masks ? [...S.masks.sam, ...S.masks.dctta].map(hash).join(",") : ""),
    };
  }

  const begin = () => start().catch((e) => { status(`The examples could not load: ${e.message}`); });
  if (hook || !("IntersectionObserver" in window)) {
    begin();
  } else {
    // start when the panels are in view, so the first example plays where it can be seen
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        begin();
      }
    }, { threshold: 0.2 });
    io.observe(root);
  }
  return S;
}
