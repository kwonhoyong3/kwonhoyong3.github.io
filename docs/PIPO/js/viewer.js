// Episode viewer of the project page (spec §5.4): layout tabs, partner chips, the three methods, the "what the agent
// sees" and belief toggles with a look-ahead choice, play / pause / speed, the kit timeline (partner in view or out of
// view) and a strip with the method's cumulative reward on the same time axis.
import { mountTimeline } from "../kit/timeline.js";
import { loadEpisode, METHOD_NAMES, OURS_TEXT, ReplayClock, statusText } from "./episode.js";
import { loadAtlas } from "./atlas.js";
import { beliefRects, drawList, fogCells, paintBelief, paintFog, paintKitchen } from "./kitchen.js";

const TIMELINE = { labelWidth: 120, narrowLabelWidth: 64, narrowBelow: 480 };
const VIS_CLASSES = { in: { name: "partner in view", color: "#1baf7a" }, out: { name: "out of view", color: "#e3e3e3" } };
const DIM = 0.35; // outside the 7x7 window when the full kitchen is shown
const MAX_TILE = 64;

function el(tag, cls, attrs = {}, text = null) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== null) e.textContent = text;
  return e;
}

async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

const offsetLabel = (d, hz) => (d === 0 ? "now" : `+${d / hz} s`);

export async function mountViewer(root, indexUrl = "data/viewer.json") {
  let index;
  try {
    index = await fetchJSON(indexUrl);
  } catch {
    root.replaceChildren(el("p", "page-caption", {}, "The episode viewer could not be loaded."));
    return null;
  }
  const atlasesP = Promise.all([loadAtlas("media/sprites/", "objects"), loadAtlas("media/sprites/", "chefs")]).then(
    ([objects, chefs]) => ({ objects, chefs }));

  // ---- DOM
  const tabs = el("div", "kit-tabs", { role: "tablist", "aria-label": "Layout" });
  const note = el("p", "page-viewer-note");
  note.hidden = true;
  const partners = el("div", "kit-choices page-viewer-partners", { role: "group", "aria-label": "Partner" });
  const prefs = el("p", "page-viewer-prefs");
  const methods = el("div", "kit-choices page-viewer-methods", { role: "group", "aria-label": "Agent" });
  const stage = el("div", "page-viewer-stage");
  const canvas = el("canvas", null, { tabindex: "0", "aria-label": "Kitchen; arrow keys step through the episode" });
  const tip = el("div", "page-viewer-tip");
  tip.hidden = true;
  stage.append(canvas, tip);
  const statusRow = el("div", "page-viewer-statusrow");
  const status = el("span", "page-viewer-status", { "aria-live": "polite" });
  const rewardText = el("span", "page-viewer-reward-text");
  statusRow.append(status, rewardText);

  const toggles = el("div", "page-viewer-toggles");
  const fogBox = el("input", null, { type: "checkbox", "data-toggle": "fog" });
  const fogLabel = el("label");
  const fogText = el("span", null, {}, OURS_TEXT.sees);
  fogLabel.append(fogBox, fogText);
  const beliefBox = el("input", null, { type: "checkbox", "data-toggle": "belief" });
  beliefBox.checked = true;
  const beliefLabel = el("label");
  beliefLabel.append(beliefBox, el("span", null, {}, "Belief"));
  const offsetSel = el("select", null, { "data-offset": "", "aria-label": "Look ahead" });
  index.offsets.forEach((d, i) => offsetSel.append(el("option", null, { value: String(i) }, offsetLabel(d, index.hz))));
  const offsetLabelEl = el("label");
  offsetLabelEl.append(el("span", null, {}, "Look ahead"), offsetSel);
  const beliefNote = el("span", "page-viewer-belief-note", {}, "GOAT and GAMMA have no belief module");
  beliefNote.hidden = true;
  const legend = el("span", "page-viewer-legend page-viewer-belief-legend");
  legend.append(el("span", "page-viewer-swatch", { "aria-hidden": "true" }),
    el("span", null, {}, OURS_TEXT.beliefLegend));
  const chefs = el("p", "page-viewer-legend page-viewer-chefs", {},
    OURS_TEXT.chefs);
  toggles.append(fogLabel, beliefLabel, offsetLabelEl, beliefNote, legend);

  const controls = el("div", "page-viewer-controls");
  const play = el("button", "kit-btn page-play", { type: "button" }, "Play");
  const speedSel = el("select", null, { "data-speed": "", "aria-label": "Speed" });
  for (const v of [1, 2, 4]) speedSel.append(el("option", null, { value: String(v) }, `${v}×`));
  const clockText = el("span", "page-viewer-time");
  controls.append(play, speedSel, clockText);
  const tlBox = el("div", "page-viewer-timeline");
  const strip = el("canvas", "page-viewer-rewardstrip", { "aria-hidden": "true" });
  root.replaceChildren(tabs, note, partners, prefs, methods, chefs, stage, statusRow, toggles, controls, tlBox, strip);

  // ---- state
  const first = index.layouts[0];
  const st = { layout: first.key, episode: first.episodes[0].id, method: "pipo", fog: false, belief: true, offset: 0,
    ready: false };
  let ep = null;
  let clock = null;
  let tl = null;
  let atlases = null;
  let request = 0;
  let tipTimer = 0;
  let resume = false; // keep playing across a switch, even when a newer choice supersedes the first load
  const cache = new Map();
  const getEpisode = (file) => {
    if (!cache.has(file)) {
      const p = loadEpisode(file);
      p.catch(() => cache.delete(file));
      cache.set(file, p);
    }
    return cache.get(file);
  };
  const layoutOf = (key) => index.layouts.find((l) => l.key === key);
  const episodeOf = () => layoutOf(st.layout).episodes.find((e) => e.id === st.episode);
  const step = () => (ep && clock ? Math.min(ep.steps - 1, Math.floor(clock.currentTime * ep.hz + 1e-6)) : 0);

  function renderChoices() {
    tabs.replaceChildren(...index.layouts.map((l) => {
      const b = el("button", null, { type: "button", role: "tab", "aria-selected": String(l.key === st.layout) }, l.name);
      b.addEventListener("click", () => select({ layout: l.key, episode: l.episodes[0].id }, 0));
      return b;
    }));
    const lay = layoutOf(st.layout);
    note.textContent = lay.note || "";
    note.hidden = !lay.note;
    partners.replaceChildren(...lay.episodes.map((e) => {
      const b = el("button", "kit-btn", { type: "button", "aria-pressed": String(e.id === st.episode), title: e.prefs },
        e.partner);
      b.addEventListener("click", () => select({ episode: e.id }, 0));
      return b;
    }));
    const e = episodeOf();
    const totals = Object.keys(METHOD_NAMES).map((m) => `${METHOD_NAMES[m]} ${e.reward[m]}`).join(" · ");
    prefs.textContent = `${e.partner} (held-out): ${e.prefs}. Episode reward: ${totals}.`;
    methods.replaceChildren(...Object.entries(METHOD_NAMES).map(([m, name]) => {
      const b = el("button", "kit-btn", { type: "button", "aria-pressed": String(m === st.method) }, name);
      b.addEventListener("click", () => select({ method: m }, step()));
      return b;
    }));
    const hasBelief = st.method === "pipo";
    fogText.textContent = `What ${METHOD_NAMES[st.method]} sees`;
    beliefBox.disabled = !hasBelief;
    offsetSel.disabled = !hasBelief;
    beliefNote.hidden = hasBelief;
    legend.hidden = !hasBelief;
  }

  function select(change, keepStep) {
    Object.assign(st, change);
    renderChoices();
    load(keepStep);
  }

  function clearView(message) {
    ep = null;
    if (clock) clock.pause();
    clock = null;
    if (tl) tl.destroy();
    tl = null;
    tlBox.replaceChildren();
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
    strip.getContext("2d").clearRect(0, 0, strip.width, strip.height);
    tip.hidden = true;
    play.textContent = "Play";
    rewardText.textContent = "";
    clockText.textContent = "";
    status.textContent = message;
  }

  async function load(keepStep) {
    const mine = ++request;
    st.ready = false;
    if (clock && !clock.paused) resume = true;
    if (clock) clock.pause();
    status.textContent = "Loading…";
    let next;
    try {
      [next, atlases] = await Promise.all([getEpisode(episodeOf().files[st.method]), atlasesP]);
    } catch {
      if (mine === request) {
        resume = false;
        clearView("This episode could not be loaded.");
      }
      return;
    }
    if (mine !== request) return; // a newer choice won
    ep = next;
    if (tl) tl.destroy();
    tlBox.replaceChildren();
    clock = new ReplayClock(ep.duration);
    clock.playbackRate = Number(speedSel.value);
    clock.currentTime = Math.min(keepStep, ep.steps - 1) / ep.hz;
    clock.addEventListener("timeupdate", draw);
    clock.addEventListener("play", () => (play.textContent = "Pause"));
    clock.addEventListener("pause", () => (play.textContent = "Play"));
    play.textContent = "Play";
    tl = mountTimeline(tlBox, {
      duration: ep.duration,
      rows: [{ key: "vis", label: "Partner", short: "Partner", segments: ep.visibilitySegments() }],
      classes: VIS_CLASSES,
    }, clock, { ...TIMELINE, ariaLabel: "Episode time" });
    st.ready = true;
    draw();
    if (resume) {
      resume = false;
      clock.play();
    }
  }

  /** The heatmap is drawn for our method with the belief on, while the partner is out of view, and for any look-ahead (a
   *  real prediction even while the partner is in view). */
  function beliefShown(t) {
    return Boolean(ep) && st.method === "pipo" && st.belief && ep.hasBelief && (st.offset > 0 || !ep.visibleAt(t));
  }

  function tileSize(cols) {
    const w = stage.clientWidth || cols * MAX_TILE;
    return Math.max(8, Math.min(MAX_TILE, Math.floor(w / cols)));
  }

  function draw() {
    if (!ep || !atlases) return;
    const t = step();
    const s = ep.stateAt(t);
    const cols = ep.terrain[0].length;
    const rows = ep.terrain.length;
    const tile = tileSize(cols);
    const dpr = window.devicePixelRatio || 1;
    const W = cols * tile;
    const H = rows * tile;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    paintKitchen(ctx, atlases, drawList(ep.terrain, s, { egoIndex: ep.ego, hasChef: (f) => atlases.chefs.has(f) }), tile);
    const [ex, ey] = s.players[ep.ego].position;
    const r = index.radius;
    paintFog(ctx, fogCells({ x: ex, y: ey }, r, cols, rows), tile, 0, 0, st.fog ? 1 : DIM);
    if (beliefShown(t)) {
      paintBelief(ctx, beliefRects(ep.beliefAt(t, st.offset), index.coarse, cols, rows), tile);
    }
    const x0 = Math.max(0, ex - r);
    const y0 = Math.max(0, ey - r);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
    ctx.strokeRect(x0 * tile + 1, y0 * tile + 1, (Math.min(cols, ex + r + 1) - x0) * tile - 2,
      (Math.min(rows, ey + r + 1) - y0) * tile - 2);
    status.textContent = statusText(ep, t);
    rewardText.textContent = `Reward ${ep.rewardAt(t)}`;
    const sec = t / ep.hz;
    clockText.textContent = `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")} / ${Math.floor(ep.duration / 60)}:${String(Math.floor(ep.duration % 60)).padStart(2, "0")}`;
    drawStrip(t);
  }

  function drawStrip(t) {
    const width = tlBox.clientWidth || stage.clientWidth;
    const height = 40;
    const dpr = window.devicePixelRatio || 1;
    strip.width = Math.round(width * dpr);
    strip.height = Math.round(height * dpr);
    strip.style.width = `${width}px`;
    strip.style.height = `${height}px`;
    const ctx = strip.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const x0 = width < TIMELINE.narrowBelow ? TIMELINE.narrowLabelWidth : TIMELINE.labelWidth;
    const tw = Math.max(1, width - x0 - 4);
    const { y } = ep.rewardCurve();
    const total = ep.rewardAt(ep.steps);
    const max = Math.max(1, ...Object.values(episodeOf().reward));
    const css = getComputedStyle(root);
    const ink = css.getPropertyValue("--kit-text").trim() || "#1a1a1a";
    const muted = css.getPropertyValue("--kit-muted").trim() || "#6e6e6e";
    ctx.font = `${width < TIMELINE.narrowBelow ? 11 : 12}px ${css.fontFamily || "system-ui, sans-serif"}`;
    ctx.fillStyle = muted;
    ctx.textBaseline = "middle";
    ctx.fillText("Reward", 0, height / 2, x0 - 8);
    const X = (s) => x0 + (s / ep.steps) * tw;
    const Y = (v) => height - 4 - (v / max) * (height - 10);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(0));
    for (let s = 1; s < y.length; s++) {
      if (y[s] !== y[s - 1]) {
        ctx.lineTo(X(s), Y(y[s - 1]));
        ctx.lineTo(X(s), Y(y[s]));
      }
    }
    ctx.lineTo(X(ep.steps), Y(total));
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
    ctx.fillRect(X(t), 0, x0 + tw - X(t), height);
    ctx.fillStyle = ink;
    ctx.fillRect(Math.round(X(t)), 0, 1, height);
  }

  // ---- events
  fogBox.addEventListener("change", () => {
    st.fog = fogBox.checked;
    draw();
  });
  beliefBox.addEventListener("change", () => {
    st.belief = beliefBox.checked;
    draw();
  });
  offsetSel.addEventListener("change", () => {
    st.offset = Number(offsetSel.value);
    draw();
  });
  speedSel.addEventListener("change", () => {
    if (clock) clock.playbackRate = Number(speedSel.value);
  });
  play.addEventListener("click", () => {
    if (!clock) return;
    if (clock.paused) clock.play();
    else clock.pause();
  });
  canvas.addEventListener("keydown", (e) => {
    if (!clock) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      clock.pause();
      seek(step() + (e.key === "ArrowRight" ? 1 : -1));
    } else if (e.key === " ") {
      e.preventDefault();
      if (clock.paused) clock.play();
      else clock.pause();
    }
  });

  function showTip(e) {
    if (!beliefShown(step())) {
      tip.hidden = true;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const cols = ep.terrain[0].length;
    const rows = ep.terrain.length;
    const c = Math.floor(((e.clientX - rect.left) / rect.width) * cols);
    const r = Math.floor(((e.clientY - rect.top) / rect.height) * rows);
    if (c < 0 || r < 0 || c >= cols || r >= rows) {
      tip.hidden = true;
      return;
    }
    const t = step();
    const cc = Math.ceil(cols / index.coarse);
    const cell = Math.floor(r / index.coarse) * cc + Math.floor(c / index.coarse);
    const ahead = index.offsets[st.offset];
    const [px, py] = ep.stateAt(Math.min(ep.steps - 1, t + ahead)).players[1 - ep.ego].position;
    const here = Math.floor(py / index.coarse) * cc + Math.floor(px / index.coarse) === cell;
    const chance = 1 / (cc * Math.ceil(rows / index.coarse));
    const when = ahead ? ` in ${ahead / index.hz} s` : "";
    tip.textContent = `belief ${ep.beliefAt(t, st.offset)[cell].toFixed(2)} (chance ${chance.toFixed(2)}) · partner ${here ? "here" : "not here"}${when}`;
    tip.hidden = false;
    const box = stage.getBoundingClientRect();
    const left = Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth - 4);
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${e.clientY - box.top + 12}px`;
  }
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse") showTip(e);
  });
  canvas.addEventListener("pointerdown", (e) => {
    showTip(e);
    clearTimeout(tipTimer);
    if (e.pointerType !== "mouse") tipTimer = setTimeout(() => (tip.hidden = true), 3000);
  });
  canvas.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse") tip.hidden = true;
  });
  const ro = new ResizeObserver(() => draw());
  ro.observe(stage);

  function seek(s) {
    if (!clock || !ep) return;
    clock.currentTime = Math.max(0, Math.min(ep.steps - 1, s)) / ep.hz;
  }

  renderChoices();
  await load(0);
  const api = {
    state: () => ({ ...st, t: step() }),
    seek,
    destroy() {
      ro.disconnect();
      if (clock) clock.pause();
      if (tl) tl.destroy();
      root.replaceChildren();
    },
  };
  root.pipoViewer = api;
  return api;
}
