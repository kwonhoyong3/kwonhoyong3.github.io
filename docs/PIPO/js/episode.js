// Recorded episodes and the replay clock of the project page (spec §5.4).
// File format: see PIPO_build/export.py (episode JSON v1 plus an optional uint8 belief .bin).

// Display names; "pipo" is the internal key. The first one is the paper's name for the method, checked against the
// paper's Table 1 by PIPO_build/tests/test_paper.py.
export const METHOD_NAMES = { pipo: "PIPO", goat: "GOAT", gamma: "GAMMA" };
const OURS = METHOD_NAMES.pipo;
export const OURS_TEXT = {
  sees: `What ${OURS} sees`,
  beliefLegend: `${OURS}'s belief (while the partner is out of view, or ahead): darker where the partner is more likely than chance; the number is the most likely cell's probability`,
  chefs: `Red hat: the selected agent (${OURS}, GOAT or GAMMA). Blue hat: the held-out partner.`,
  beliefPanel: `${OURS}'s belief, partner out of view:`,
  prediction: `${OURS}'s prediction (next actions)`,
};

export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export class Episode {
  static fromParts(meta, bin) {
    return new Episode(meta, bin);
  }

  constructor(meta, bin) {
    this.meta = meta;
    this.layout = meta.layout;
    this.method = meta.method;
    this.steps = meta.steps;
    this.hz = meta.hz;
    this.ego = meta.ego;
    this.terrain = meta.terrain;
    this.duration = this.steps / this.hz;

    this._vis = new Uint8Array(this.steps);
    for (const [s, e, v] of meta.visible) this._vis.fill(v ? 1 : 0, s, e);
    this._lastSeen = new Int32Array(this.steps);
    let last = -1;
    for (let t = 0; t < this.steps; t++) {
      if (this._vis[t]) last = t;
      this._lastSeen[t] = last;
    }

    const gain = new Float64Array(this.steps);
    for (const [t, r] of meta.sparse) gain[t] += r;
    this._cum = new Float64Array(this.steps + 1); // reward gained before step t
    for (let t = 0; t < this.steps; t++) this._cum[t + 1] = this._cum[t] + gain[t];

    this._belief = null;
    if (meta.belief && bin) {
      const b = meta.belief;
      const D = b.offsets.length;
      const N = b.cols * b.rows;
      const u8 = new Uint8Array(bin);
      const posLen = this.steps * D * N;
      this._belief = {
        D, N, A: b.react, cols: b.cols, rows: b.rows, offsets: b.offsets,
        pos: u8.subarray(0, posLen),
        react: u8.subarray(posLen, posLen + this.steps * b.react),
      };
    }
  }

  _step(t) {
    return clamp(Math.floor(t), 0, this.steps - 1);
  }

  stateAt(t) {
    const f = this.meta.frames[this._step(t)];
    const d = this.meta.dict;
    return {
      players: f[0].map((i) => d[i]),
      objects: f[1].map((i) => d[i]),
      order_list: f[2].map((i) => d[i]),
      num_plates: f[3],
      timestep: f[4],
    };
  }

  /** [ego, partner] high-level action indices chosen at step t. */
  actionAt(t) {
    return this.meta.actions[this._step(t)];
  }

  visibleAt(t) {
    return this._vis[this._step(t)] === 1;
  }

  /** Seconds since the partner was last in view; 0 while in view; null before the first sighting. */
  hiddenFor(t) {
    const s = this._step(t);
    if (this._vis[s]) return 0;
    const last = this._lastSeen[s];
    return last < 0 ? null : (s - last) / this.hz;
  }

  get hasBelief() {
    return this._belief !== null;
  }

  get offsets() {
    return this._belief ? this._belief.offsets : [];
  }

  get beliefGrid() {
    return this._belief ? { cols: this._belief.cols, rows: this._belief.rows } : null;
  }

  /** Location Belief over coarse cells for offset index k at step t (sums to 1), or null. */
  beliefAt(t, k) {
    const b = this._belief;
    if (!b || k < 0 || k >= b.D) return null;
    const off = (this._step(t) * b.D + k) * b.N;
    const out = new Float32Array(b.N);
    for (let i = 0; i < b.N; i++) out[i] = b.pos[off + i] / 255;
    return out;
  }

  /** Behavioral Belief (reaction head) over the 28 high-level actions at step t, or null. */
  reactAt(t) {
    const b = this._belief;
    if (!b) return null;
    const off = this._step(t) * b.A;
    const out = new Float32Array(b.A);
    for (let i = 0; i < b.A; i++) out[i] = b.react[off + i] / 255;
    return out;
  }

  /** Team sparse reward gained before step t (t = steps gives the episode total). */
  rewardAt(t) {
    return this._cum[clamp(Math.floor(t), 0, this.steps)];
  }

  rewardCurve() {
    const t = [];
    const y = [];
    for (let s = 0; s <= this.steps; s++) {
      t.push(s / this.hz);
      y.push(this._cum[s]);
    }
    return { t, y };
  }

  /** Seconds at which a dish was delivered (the state after the rewarded step). */
  deliveries() {
    return this.meta.sparse.map(([s]) => (s + 1) / this.hz);
  }

  /** Kit timeline segments in seconds: classes "in" / "out". */
  visibilitySegments() {
    return this.meta.visible.map(([s, e, v]) => [s / this.hz, e / this.hz, v ? "in" : "out"]);
  }
}

export function statusText(ep, t) {
  if (ep.visibleAt(t)) return "partner in view";
  const h = ep.hiddenFor(t);
  return h === null ? "partner not seen yet" : `partner out of view · ${h.toFixed(1)} s`;
}

export async function loadEpisode(url) {
  const base = new URL(url, globalThis.location ? globalThis.location.href : undefined);
  const res = await fetch(base);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const meta = await res.json();
  let bin = null;
  if (meta.belief && meta.belief.bin) {
    const r = await fetch(new URL(meta.belief.bin, base));
    if (!r.ok) throw new Error(`${meta.belief.bin}: HTTP ${r.status}`);
    bin = await r.arrayBuffer();
  }
  return Episode.fromParts(meta, bin);
}

/** A media-like clock for kit/timeline.js: currentTime, duration, paused, playbackRate, play(), pause() and the
 *  play / pause / seeked / timeupdate / ended events. advance(dt) moves it while playing. */
export class ReplayClock extends EventTarget {
  constructor(duration) {
    super();
    this.duration = duration;
    this.paused = true;
    this.playbackRate = 1;
    this._t = 0;
    this._raf = 0;
    this._last = 0;
  }

  get currentTime() {
    return this._t;
  }

  set currentTime(v) {
    this._t = clamp(Number(v) || 0, 0, this.duration);
    this._emit("seeked");
    this._emit("timeupdate");
  }

  play() {
    if (!this.paused) return Promise.resolve();
    if (this._t >= this.duration) this._t = 0;
    this.paused = false;
    this._emit("play");
    this._schedule();
    return Promise.resolve();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this._cancel();
    this._emit("pause");
    this._emit("timeupdate");
  }

  advance(dt) {
    if (this.paused) return;
    this._t = Math.min(this.duration, this._t + dt * this.playbackRate);
    this._emit("timeupdate");
    if (this._t >= this.duration) {
      this.paused = true;
      this._cancel();
      this._emit("pause");
      this._emit("ended");
    }
  }

  _emit(type) {
    this.dispatchEvent(new Event(type));
  }

  _schedule() {
    if (typeof requestAnimationFrame !== "function") return;
    this._last = performance.now();
    const tick = (now) => {
      if (this.paused) return;
      const dt = Math.max(0, now - this._last) / 1000;
      this._last = now;
      this.advance(Math.min(dt, 0.25));
      if (!this.paused) this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  _cancel() {
    if (this._raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this._raf);
    this._raf = 0;
  }
}
