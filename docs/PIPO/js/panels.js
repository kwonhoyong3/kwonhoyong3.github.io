// Frames of the hero video and the carousel clips (spec §5.3, §5.5). They are drawn with the viewer's renderer and
// captured frame by frame by PIPO_build/capture.py, so the videos and the viewer always look the same.
import { beliefRects, drawList, fogCells, paintBelief, paintFog, paintKitchen, BELIEF_COLOR, BELIEF_MAX_ALPHA } from "./kitchen.js";
import { METHOD_NAMES, OURS_TEXT, statusText } from "./episode.js";

export const HERO_DESKTOP = { w: 1280, h: 720, phone: false };
export const HERO_PHONE = { w: 720, h: 1080, phone: true };
export const TRI_DESKTOP = { w: 1280, h: 520, phone: false };
export const TRI_PHONE = { w: 720, h: 1280, phone: true };

export const METHOD_COLORS = { pipo: "#e34948", goat: "#2a78d6", gamma: "#eda100" }; // as in the paper's Fig. 2
const STAY = 4;
const SEARCH = 27;
const RADIUS = 3;
const COARSE = 2;
const INK = "#1a1a1a";
const INK2 = "#4d4d4d";
const MUTED = "#6e6e6e";
const RULE = "#e3e3e3";
const IN_VIEW = "#1baf7a";
const FONT = "Pretendard, system-ui, sans-serif";

const DESKTOP_FONT = { title: 22, body: 18, small: 15, titleRow: 34 };
const PHONE_FONT = { title: 30, body: 24, small: 20, titleRow: 44 };

export function heroRegions(size) {
  if (!size.phone) {
    return {
      font: DESKTOP_FONT,
      header: { x: 24, y: 10, w: 1232, h: 42 },
      full: { x: 24, y: 60, w: 660, h: 500 },
      view: { x: 712, y: 60, w: 544, h: 300 },
      doing: { x: 712, y: 372, w: 544, h: 188 },
      timeline: { x: 24, y: 572, w: 1232, h: 136 },
    };
  }
  return {
    font: PHONE_FONT,
    header: { x: 24, y: 12, w: 672, h: 56 },
    full: { x: 24, y: 76, w: 672, h: 480 },
    legend: { x: 24, y: 564, w: 672, h: 40 },
    view: { x: 24, y: 612, w: 300, h: 296 },
    doing: { x: 340, y: 612, w: 356, h: 296 },
    timeline: { x: 24, y: 918, w: 672, h: 154 },
  };
}

export function triRegions(size) {
  if (!size.phone) {
    const w = 394;
    return {
      font: DESKTOP_FONT,
      header: { x: 24, y: 10, w: 1232, h: 40 },
      panels: [0, 1, 2].map((i) => ({ x: 24 + i * (w + 25), y: 58, w, h: 340 })),
      race: { x: 24, y: 410, w: 1232, h: 100 },
    };
  }
  const h = 362;
  return {
    font: { ...PHONE_FONT, titleRow: 38 },
    header: { x: 24, y: 8, w: 672, h: 50 },
    panels: [0, 1, 2].map((i) => ({ x: 24, y: 66 + i * (h + 8), w: 672, h })),
    race: { x: 24, y: 1176, w: 672, h: 96 },
  };
}

/** Vertical label positions: each at least `gap` below the previous, shifted up as a block to stay above `bot`. */
export function spreadLabels(ys, gap, top, bot) {
  const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = order.map(([y]) => y);
  for (let k = 1; k < out.length; k++) out[k] = Math.max(out[k], out[k - 1] + gap);
  if (out.length && out[out.length - 1] > bot) {
    out[out.length - 1] = bot;
    for (let k = out.length - 2; k >= 0; k--) out[k] = Math.min(out[k], out[k + 1] - gap);
  }
  for (let k = 0; k < out.length; k++) out[k] = Math.max(out[k], top);
  const res = new Array(ys.length);
  order.forEach(([, i], k) => (res[i] = out[k]));
  return res;
}

/** Largest whole tile size at which a cols x rows map fits the region. */
export function fitTile(region, cols, rows) {
  return Math.max(1, Math.min(Math.floor(region.w / cols), Math.floor(region.h / rows)));
}

/** The partner's first high-level action after t, within the horizon of the reaction head (t+1 ... t+9), that is
 *  not STAY or SEARCH; null if there is none. This is what the prediction at t is about. */
export function nextAction(ep, t, horizon = 9) {
  const t0 = Math.floor(t);
  for (let s = t0 + 1; s <= Math.min(t0 + horizon, ep.steps - 1); s++) {
    const a = ep.actionAt(s)[1];
    if (a !== STAY && a !== SEARCH) return a;
  }
  return null;
}

const clockText = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** "0:47–1:32 of 4:00": where a clip window sits in its episode. */
export function windowLabel(win, steps, hz) {
  return `${clockText(win.start / hz)}–${clockText(win.end / hz)} of ${clockText(steps / hz)}`;
}

function text(ctx, s, x, y, { size, weight = 400, color = INK, align = "left", base = "alphabetic", max } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = base;
  if (max) ctx.fillText(s, x, y, max);
  else ctx.fillText(s, x, y);
}

function frameRect(ctx, x, y, w, h, color, width) {
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.strokeRect(x + width / 2, y + width / 2, w - width, h - width);
}

function header(ctx, R, F, left, right) {
  text(ctx, left, R.x, R.y + R.h * 0.72, { size: F.title, weight: 700 });
  ctx.font = `700 ${F.body}px ${FONT}`;
  const tw = ctx.measureText(right).width + 18;
  const bx = R.x + R.w - tw;
  const bh = F.body + 12;
  const by = R.y + (R.h - bh) / 2;
  ctx.fillStyle = INK;
  ctx.fillRect(bx, by, tw, bh);
  text(ctx, right, bx + tw / 2, by + bh / 2 + 1, { size: F.body, weight: 700, color: "#ffffff", align: "center", base: "middle" });
}

function kitchen(ctx, atlases, ep, t, area, { fogAlpha, belief }) {
  const s = ep.stateAt(t);
  const cols = ep.terrain[0].length;
  const rows = ep.terrain.length;
  const tile = fitTile(area, cols, rows);
  const ox = Math.round(area.x + (area.w - cols * tile) / 2);
  const oy = Math.round(area.y);
  paintKitchen(ctx, atlases, drawList(ep.terrain, s, { egoIndex: ep.ego, hasChef: (f) => atlases.chefs.has(f) }), tile, ox, oy);
  const [ex, ey] = s.players[ep.ego].position;
  paintFog(ctx, fogCells({ x: ex, y: ey }, RADIUS, cols, rows), tile, ox, oy, fogAlpha);
  if (belief && ep.hasBelief && !ep.visibleAt(t)) {
    paintBelief(ctx, beliefRects(ep.beliefAt(t, 0), COARSE, cols, rows), tile, ox, oy);
  }
  const x0 = Math.max(0, ex - RADIUS);
  const y0 = Math.max(0, ey - RADIUS);
  const x1 = Math.min(cols, ex + RADIUS + 1);
  const y1 = Math.min(rows, ey + RADIUS + 1);
  frameRect(ctx, ox + x0 * tile, oy + y0 * tile, (x1 - x0) * tile, (y1 - y0) * tile, "rgba(255, 255, 255, 0.95)", 3);
  return { tile, ox, oy, cols, rows, state: s };
}

function egoView(ctx, atlases, ep, t, x, y, ct) {
  const s = ep.stateAt(t);
  const [ex, ey] = s.players[ep.ego].position;
  const n = 2 * RADIUS + 1;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, n * ct, n * ct);
  ctx.clip();
  ctx.fillStyle = "#000000";
  ctx.fillRect(x, y, n * ct, n * ct);
  paintKitchen(ctx, atlases, drawList(ep.terrain, s, { egoIndex: ep.ego, hasChef: (f) => atlases.chefs.has(f) }), ct,
    x - (ex - RADIUS) * ct, y - (ey - RADIUS) * ct);
  ctx.restore();
  frameRect(ctx, x, y, n * ct, n * ct, INK, 2);
}

function chefIcon(ctx, atlases, color, x, y, size) {
  const r = atlases.chefs.rect(`chef-SOUTH-${color}`);
  if (r) ctx.drawImage(atlases.chefs.image, r.x, r.y, r.w, r.h, x, y, size, size);
}

function legend(ctx, atlases, x, y, w, F) {
  const icon = F.body + 14;
  const rows = [["red", METHOD_NAMES.pipo], ["blue", "held-out partner"]];
  rows.forEach(([c, label], i) => {
    const yy = y + i * (icon + 8);
    chefIcon(ctx, atlases, c, x, yy, icon);
    text(ctx, label, x + icon + 10, yy + icon / 2 + 1, { size: F.small, color: INK2, base: "middle", max: w - icon - 10 });
  });
  const yy = y + rows.length * (icon + 8) + 6;
  const g = ctx.createLinearGradient(x, 0, x + icon, 0);
  const [r, gg, b] = BELIEF_COLOR;
  g.addColorStop(0, `rgba(${r}, ${gg}, ${b}, 0)`);
  g.addColorStop(1, `rgba(${r}, ${gg}, ${b}, ${BELIEF_MAX_ALPHA})`);
  ctx.fillStyle = g;
  ctx.fillRect(x, yy, icon, icon * 0.6);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, yy + 0.5, icon - 1, icon * 0.6 - 1);
  text(ctx, OURS_TEXT.beliefPanel, x + icon + 10, yy + icon * 0.3, { size: F.small, color: INK2, base: "middle", max: w - icon - 10 });
  text(ctx, "darker = more likely than chance", x + icon + 10, yy + icon * 0.3 + F.small + 4, { size: F.small, color: INK2, base: "middle", max: w - icon - 10 });
  text(ctx, "% = probability of the top cell", x + icon + 10, yy + icon * 0.3 + 2 * (F.small + 4), { size: F.small, color: INK2, base: "middle", max: w - icon - 10 });
}

function legendRow(ctx, atlases, R, F) {
  const icon = R.h - 4;
  const mid = R.y + R.h / 2;
  let x = R.x;
  for (const [c, label] of [["red", METHOD_NAMES.pipo], ["blue", "held-out partner"]]) {
    chefIcon(ctx, atlases, c, x, R.y + 2, icon);
    text(ctx, label, x + icon + 6, mid + 1, { size: F.small, color: INK2, base: "middle" });
    ctx.font = `400 ${F.small}px ${FONT}`;
    x += icon + 6 + ctx.measureText(label).width + 22;
  }
  const [r, gg, b] = BELIEF_COLOR;
  const g = ctx.createLinearGradient(x, 0, x + icon, 0);
  g.addColorStop(0, `rgba(${r}, ${gg}, ${b}, 0)`);
  g.addColorStop(1, `rgba(${r}, ${gg}, ${b}, ${BELIEF_MAX_ALPHA})`);
  ctx.fillStyle = g;
  ctx.fillRect(x, mid - icon * 0.3, icon, icon * 0.6);
  text(ctx, "belief (out of view) · % = top cell", x + icon + 6, mid + 1,
    { size: F.small, color: INK2, base: "middle", max: R.x + R.w - x - icon - 6 });
}

function doingPanel(ctx, ep, t, R, F, labels) {
  text(ctx, "What is my partner doing?", R.x, R.y + F.title, { size: F.title, weight: 700 });
  const probs = ep.reactAt(t);
  if (!probs) return;
  const keep = [];
  let sum = 0;
  probs.forEach((p, i) => {
    if (i !== STAY && i !== SEARCH) {
      keep.push([i, p]);
      sum += p;
    }
  });
  keep.sort((a, b) => b[1] - a[1]);
  const top = keep.slice(0, 3).map(([i, p]) => [i, sum > 0 ? p / sum : 0]);
  const actual = nextAction(ep, t);
  const labelW = Math.round(R.w * 0.42);
  const barX = R.x + labelW;
  const barW = R.w - labelW - 64;
  const rowH = F.body + 16;
  let y = R.y + F.titleRow + 8;
  text(ctx, OURS_TEXT.prediction, R.x, y + F.small * 0.4, { size: F.small, color: MUTED, base: "middle" });
  y += F.small + 10;
  for (const [i, p] of top) {
    const hit = i === actual;
    text(ctx, labels[i], R.x, y + rowH / 2, { size: F.body, weight: hit ? 700 : 400, color: INK, base: "middle", max: labelW - 10 });
    ctx.fillStyle = RULE;
    ctx.fillRect(barX, y + 6, barW, rowH - 12);
    ctx.fillStyle = hit ? METHOD_COLORS.pipo : INK2;
    ctx.fillRect(barX, y + 6, Math.max(2, barW * p), rowH - 12);
    text(ctx, `${Math.round(p * 100)}%`, barX + barW + 8, y + rowH / 2, { size: F.small, color: INK2, base: "middle" });
    y += rowH;
  }
  const did = actual === null ? "—" : labels[actual];
  text(ctx, `actually did next: ${did}`, R.x, y + rowH / 2 + 2, { size: F.body, weight: 700, color: INK, base: "middle", max: R.w });
}

/** The reward strip of a clip: running reward of `methods` (since the episode start) up to step t, the partner band,
 *  and the full-episode totals. The hero shows PIPO only (the user's choice, 2026-11-25). */
export function raceChart(ctx, eps, t, R, F, win, { band, methods = ["pipo", "goat", "gamma"] }) {
  const ep = eps.pipo;
  const labelW = R.w < 800 ? 120 : 150;
  const x0 = R.x + labelW;
  const tw = R.w - labelW - 110;
  const n = win.end - win.start;
  const X = (s) => x0 + ((s - win.start) / n) * tw;
  let top = R.y + 8;
  if (band) {
    const bandY = R.y + 4;
    const bandH = F.small + 6;
    text(ctx, "Partner", R.x, bandY + bandH / 2, { size: F.small, color: INK2, base: "middle" });
    for (let s = win.start; s < win.end; s++) {
      ctx.fillStyle = ep.visibleAt(s) ? IN_VIEW : RULE;
      ctx.fillRect(X(s), bandY, Math.ceil(tw / n) + 0.5, bandH);
    }
    text(ctx, "in view", x0 + tw + 10, bandY + bandH / 2, { size: F.small, color: IN_VIEW, base: "middle", weight: 600 });
    top = bandY + bandH + 14;
  }
  const footH = F.small + 10;
  const bot = R.y + R.h - footH - 4;
  const totals = methods.map((m) => `${METHOD_NAMES[m]} ${eps[m].rewardAt(eps[m].steps)}`).join(" · ");
  text(ctx, `Shown ${windowLabel(win, ep.steps, ep.hz)} · full episode: ${totals}`, R.x + R.w, R.y + R.h - 4,
    { size: F.small, color: MUTED, align: "right", max: R.w });
  if (methods.length > 1) {
    text(ctx, "Reward", R.x, (top + bot) / 2 - F.small * 0.6, { size: F.small, color: INK2, base: "middle" });
    text(ctx, "same partner", R.x, (top + bot) / 2 + F.small * 0.6, { size: F.small, color: MUTED, base: "middle" });
  } else text(ctx, "Reward", R.x, (top + bot) / 2, { size: F.small, color: INK2, base: "middle" });
  const max = Math.max(1, ...methods.map((m) => eps[m].rewardAt(win.end)));
  const Y = (v) => bot - (v / max) * (bot - top);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, bot + 0.5);
  ctx.lineTo(x0 + tw, bot + 0.5);
  ctx.stroke();
  const order = ["gamma", "goat", "pipo"].filter((m) => methods.includes(m));
  const heads = {};
  for (const m of order) {
    const e = eps[m];
    ctx.strokeStyle = METHOD_COLORS[m];
    ctx.lineWidth = m === "pipo" ? 4 : 3;
    ctx.beginPath();
    let prev = e.rewardAt(win.start);
    ctx.moveTo(X(win.start), Y(prev));
    for (let s = win.start + 1; s <= t; s++) {
      const v = e.rewardAt(s);
      if (v !== prev) {
        ctx.lineTo(X(s), Y(prev));
        ctx.lineTo(X(s), Y(v));
        prev = v;
      }
    }
    ctx.lineTo(X(t), Y(prev));
    ctx.stroke();
    heads[m] = prev;
  }
  const names = ["pipo", "goat", "gamma"].filter((m) => methods.includes(m));
  const ys = spreadLabels(names.map((m) => Y(heads[m])), F.small + 4, top, bot);
  names.forEach((m, i) => text(ctx, `${METHOD_NAMES[m]} ${heads[m]}`, x0 + tw + 10, ys[i],
    { size: F.small, weight: 700, color: METHOD_COLORS[m], base: "middle" }));
  ctx.fillStyle = INK;
  ctx.fillRect(Math.round(X(t)), R.y + 2, 2, bot - R.y);
}

/** One hero frame at step t (eps: {pipo, ...}; win: {start, end}); its reward strip shows PIPO only. */
export function drawHero(ctx, atlases, eps, t, size, win, { labels, layoutName }) {
  const R = heroRegions(size);
  const F = R.font;
  const ep = eps.pipo;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size.w, size.h);
  header(ctx, R.header, F, `Burrito-PO · ${layoutName} · selected example`, "2×");

  text(ctx, "What you see", R.full.x, R.full.y + F.title, { size: F.title, weight: 700 });
  text(ctx, "the whole kitchen", R.full.x + (size.phone ? 230 : 160), R.full.y + F.title, { size: F.small, color: MUTED });
  kitchen(ctx, atlases, ep, t, { x: R.full.x, y: R.full.y + F.titleRow, w: R.full.w, h: R.full.h - F.titleRow },
    { fogAlpha: 0.35, belief: true });

  text(ctx, OURS_TEXT.sees, R.view.x, R.view.y + F.title, { size: F.title, weight: 700 });
  const ct = size.phone ? 30 : 34;
  const cy = R.view.y + F.titleRow;
  egoView(ctx, atlases, ep, t, R.view.x, cy, ct);
  const cropH = (2 * RADIUS + 1) * ct;
  text(ctx, statusText(ep, t), R.view.x, cy + cropH + F.body + 6, { size: F.body, weight: 700, max: R.view.w });
  if (!size.phone) legend(ctx, atlases, R.view.x + cropH + 28, cy + 4, R.view.w - cropH - 28, F);
  else legendRow(ctx, atlases, R.legend, F);

  doingPanel(ctx, ep, t, R.doing, F, labels);
  raceChart(ctx, eps, t, R.timeline, F, win, { band: true, methods: ["pipo"] });
}

/** One carousel frame: the three methods on the same partner, each with its own 7x7 view and running reward. */
export function drawTriptych(ctx, atlases, eps, t, size, win, { layoutName }) {
  const R = triRegions(size);
  const F = R.font;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size.w, size.h);
  const title = size.phone ? `Burrito-PO · ${layoutName} · selected example`
    : `Burrito-PO · ${layoutName} · same held-out partner · selected example`;
  header(ctx, R.header, F, title, "2×");
  ["pipo", "goat", "gamma"].forEach((m, i) => {
    const P = R.panels[i];
    const ep = eps[m];
    text(ctx, METHOD_NAMES[m], P.x, P.y + F.title, { size: F.title, weight: 700, color: METHOD_COLORS[m] });
    text(ctx, `Reward ${ep.rewardAt(t)}`, P.x + P.w, P.y + F.title, { size: F.body, weight: 700, align: "right" });
    kitchen(ctx, atlases, ep, t, { x: P.x, y: P.y + F.titleRow, w: P.w, h: P.h - F.titleRow }, { fogAlpha: 0.55, belief: false });
  });
  raceChart(ctx, eps, t, R.race, F, win, { band: false });
}
