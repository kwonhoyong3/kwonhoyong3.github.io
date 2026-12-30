// Timeline viewer of the project-page kit: rows of labelled segments, an optional curve and markers, synced to a
// <video> (or any object with currentTime / duration / paused / play() / pause()). See kit/README.md for the data format.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Index of the last element of the sorted array `a` that is <= t (assumes a[0] <= t).
function lastAtOrBefore(a, t, key = (x) => x) {
  let lo = 0;
  let hi = a.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (key(a[mid]) <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The segment [start, end, cls] covering t; t outside the segments is clamped to the first / last one. */
export function segmentAt(segments, t) {
  if (!segments || segments.length === 0) return null;
  if (t < segments[0][0]) return segments[0];
  return segments[lastAtOrBefore(segments, t, (s) => s[0])];
}

/** Time (s) -> x (px) on a track of `width` px; clamped to [0, width]. */
export function timeToX(t, duration, width) {
  return duration > 0 ? clamp(t / duration, 0, 1) * width : 0;
}

/** x (px) -> time (s); clamped to [0, duration]. */
export function xToTime(x, duration, width) {
  return width > 0 ? clamp(x / width, 0, 1) * duration : 0;
}

/** The latest curve value at or before t, or null (before the first sample or where the value is null). */
export function curveAt(curve, t) {
  if (!curve || !curve.t || curve.t.length === 0 || t < curve.t[0]) return null;
  const y = curve.y[lastAtOrBefore(curve.t, t)];
  return y === null || y === undefined ? null : y;
}

/** The curve band's label at its left: the curve's `short` name, or nothing. */
export function curveTag(curve) {
  return (curve && curve.short) || "";
}

/** The next (dir > 0) or previous (dir < 0) marker time strictly away from t, or null. */
export function neighborMarker(markers, t, dir) {
  const ts = (markers && markers.t) || [];
  const eps = 1e-3;
  if (dir > 0) {
    for (const m of ts) if (m > t + eps) return m;
    return null;
  }
  for (let i = ts.length - 1; i >= 0; i--) if (ts[i] < t - eps) return ts[i];
  return null;
}

/** 75 -> "1:15.0". */
export function formatTime(t) {
  const r = Math.round(Math.max(0, t) * 10) / 10;
  const m = Math.floor(r / 60);
  const s = r - 60 * m;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

/** Classes that appear in any row, each once, in first-appearance order (rows in order, segments in order). */
export function legendClasses(data) {
  const seen = new Set();
  const out = [];
  for (const row of data.rows || []) {
    for (const seg of row.segments || []) {
      if (!seen.has(seg[2])) {
        seen.add(seg[2]);
        out.push(seg[2]);
      }
    }
  }
  return out;
}

function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/** Text colour for a label drawn inside a fill: near-black on light fills (yellow, grays), white otherwise. */
export function inkOn(hex) {
  return luminance(hex) > 0.4 ? "#0b0b0b" : "#ffffff";
}

// ---------------------------------------------------------------------------------------------------------- DOM view

const DEFAULTS = {
  rowHeight: 18, // px per segment row
  rowGap: 6,
  curveHeight: 44, // px of the 0..1 curve band (omitted when data.curve is absent)
  axisHeight: 20,
  labelWidth: 120,
  narrowLabelWidth: 64,
  narrowBelow: 480, // container width (px) under which the narrow label column is used
  futureAlpha: 0.65, // surface wash over the part after the playhead (0 = no dimming)
  labelRows: null, // row keys whose segments get an inside label when it fits (default: the first row)
  seekStep: 2, // s per arrow key
};

function token(el, name, fallback) {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return v || fallback;
}

function niceTick(duration, width) {
  const target = duration / Math.max(1, width / 90);
  for (const s of [1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s >= target) return s;
  return 600;
}

// A small downward triangle (a marker) centred at (x, y), `s` px wide.
function drawMarker(ctx, x, y, s, ink) {
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(x - s / 2, y - s / 3);
  ctx.lineTo(x + s / 2, y - s / 3);
  ctx.lineTo(x, y + s / 2);
  ctx.closePath();
  ctx.fill();
}

/**
 * Mount a timeline under `container`, synced to `media` (currentTime, duration, paused, play(), pause(), events
 * timeupdate / play / pause / seeked). Returns {redraw(), destroy()}.
 */
export function mountTimeline(container, data, media, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const labelRows = new Set(o.labelRows || (data.rows && data.rows.length ? [data.rows[0].key] : []));
  const duration = data.duration;

  const root = document.createElement("div");
  root.className = "kit-timeline";
  const plot = document.createElement("div");
  plot.className = "kit-timeline__plot";
  plot.tabIndex = 0;
  plot.setAttribute("role", "slider");
  plot.setAttribute("aria-label", opts.ariaLabel || "Timeline");
  plot.setAttribute("aria-valuemin", "0");
  plot.setAttribute("aria-valuemax", String(duration));
  const canvas = document.createElement("canvas");
  const tip = document.createElement("div");
  tip.className = "kit-timeline__tip";
  tip.hidden = true;
  plot.append(canvas, tip);
  const legend = document.createElement("ul");
  legend.className = "kit-timeline__legend";
  for (const cls of legendClasses(data)) {
    const c = data.classes[String(cls)] || { name: String(cls), color: "#898781" };
    const li = document.createElement("li");
    const sw = document.createElement("span");
    sw.className = "kit-timeline__swatch";
    sw.style.background = c.color;
    const name = document.createElement("span");
    name.textContent = c.name;
    li.append(sw, name);
    legend.append(li);
  }
  root.append(plot, legend);
  container.append(root);

  const ctx = canvas.getContext("2d");
  let width = 0;
  let hoverX = null;
  let dragging = false;
  let raf = 0;

  const nRows = (data.rows || []).length;
  const curveH = data.curve ? o.curveHeight : 0;
  const height = nRows * (o.rowHeight + o.rowGap) + (curveH ? curveH + o.rowGap : 0) + o.axisHeight;
  const lw = () => (width < o.narrowBelow ? o.narrowLabelWidth : o.labelWidth);
  const trackW = () => Math.max(1, width - lw() - 4);
  const now = () => Math.min(duration, Math.max(0, Number(media.currentTime) || 0));
  const cls = (k) => data.classes[String(k)] || { name: String(k), color: "#898781" };

  function rowsAt(t) {
    return (data.rows || []).map((r) => {
      const s = segmentAt(r.segments, t);
      return { label: r.label, cls: s ? cls(s[2]) : null };
    });
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const surface = token(root, "--kit-surface", "#ffffff");
    const ink = token(root, "--kit-text", "#0b0b0b");
    const ink2 = token(root, "--kit-text-2", "#52514e");
    const muted = token(root, "--kit-muted", "#898781");
    const hair = token(root, "--kit-rule", "#e1e0d9");
    const font = getComputedStyle(root).fontFamily || "system-ui, sans-serif";
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const x0 = lw();
    const tw = trackW();
    const X = (t) => x0 + timeToX(t, duration, tw);
    const narrow = width < o.narrowBelow;
    ctx.textBaseline = "middle";

    // segment rows; a 2 px surface gap separates touching segments
    (data.rows || []).forEach((r, i) => {
      const y = i * (o.rowHeight + o.rowGap);
      ctx.fillStyle = ink2;
      ctx.font = `${narrow ? 11 : 12}px ${font}`;
      ctx.textAlign = "left";
      ctx.fillText(narrow && r.short ? r.short : r.label, 0, y + o.rowHeight / 2, x0 - 8);
      for (const [s, e, k] of r.segments) {
        const a = X(s);
        const b = X(e);
        const w = Math.max(1, b - a - 2);
        const c = cls(k);
        ctx.fillStyle = c.color;
        ctx.fillRect(a, y, w, o.rowHeight);
        if (labelRows.has(r.key)) {
          ctx.font = `11px ${font}`;
          const tw2 = ctx.measureText(c.name).width;
          if (tw2 + 10 <= w) {
            ctx.fillStyle = inkOn(c.color);
            ctx.fillText(c.name, a + 5, y + o.rowHeight / 2);
          }
        }
      }
    });

    // curve band (0..1) with its markers
    const cy = nRows * (o.rowHeight + o.rowGap);
    if (curveH) {
      const top = cy + 4;
      const bot = cy + curveH;
      ctx.strokeStyle = hair;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, bot + 0.5);
      ctx.lineTo(x0 + tw, bot + 0.5);
      ctx.stroke();
      const tag = curveTag(data.curve);
      if (tag) {
        ctx.fillStyle = ink2;
        ctx.font = `${narrow ? 11 : 12}px ${font}`;
        ctx.textAlign = "left";
        ctx.fillText(tag, 0, (top + bot) / 2, x0 - 8);
      }
      ctx.fillStyle = muted;
      ctx.textAlign = "right";
      ctx.fillText("1", x0 - 4, top);
      ctx.fillText("0", x0 - 4, bot);
      const { t: ts, y: ys } = data.curve;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      let pen = false;
      for (let k = 0; k < ts.length; k++) {
        if (ys[k] === null || ys[k] === undefined) {
          pen = false;
          continue;
        }
        const px = X(ts[k]);
        const py = bot - ys[k] * (bot - top);
        if (pen) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        pen = true;
      }
      ctx.stroke();
      if (data.markers) for (const m of data.markers.t) drawMarker(ctx, X(m), top + 2, 9, ink2);
    }

    // time axis
    const ay = cy + (curveH ? curveH + o.rowGap : 0);
    const step = niceTick(duration, tw);
    ctx.fillStyle = muted;
    ctx.font = `11px ${font}`;
    ctx.textAlign = "center";
    for (let t = 0; t <= duration + 1e-9; t += step) ctx.fillText(formatTime(t).replace(/\.0$/, ""), X(t), ay + o.axisHeight / 2);

    // the part after the playhead is washed with the surface colour; then the playhead
    const t = now();
    const px = X(t);
    if (o.futureAlpha > 0) {
      ctx.globalAlpha = o.futureAlpha;
      ctx.fillStyle = surface;
      ctx.fillRect(px, 0, x0 + tw - px + 2, ay);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = ink;
    ctx.fillRect(px - 1, 0, 2, ay);
    if (hoverX !== null) {
      ctx.fillStyle = muted;
      ctx.fillRect(Math.round(hoverX), 0, 1, ay);
    }
    plot.setAttribute("aria-valuenow", t.toFixed(1));
    plot.setAttribute("aria-valuetext", `${formatTime(t)}: ${rowsAt(t).map((r) => `${r.label} ${r.cls ? r.cls.name : "none"}`).join("; ")}`);
  }

  function showTip(x) {
    const t = xToTime(x - lw(), duration, trackW());
    tip.replaceChildren();
    const head = document.createElement("strong");
    head.textContent = formatTime(t);
    tip.append(head);
    for (const r of rowsAt(t)) {
      const line = document.createElement("div");
      const key = document.createElement("span");
      key.className = "kit-timeline__key";
      key.style.background = r.cls ? r.cls.color : "transparent";
      const val = document.createElement("span");
      val.className = "kit-timeline__val";
      val.textContent = r.cls ? r.cls.name : "none";
      const lab = document.createElement("span");
      lab.className = "kit-timeline__lab";
      lab.textContent = r.label;
      line.append(key, val, lab);
      tip.append(line);
    }
    if (data.curve) {
      const v = curveAt(data.curve, t);
      const line = document.createElement("div");
      const val = document.createElement("span");
      val.className = "kit-timeline__val";
      val.textContent = v === null ? "–" : v.toFixed(2);
      const lab = document.createElement("span");
      lab.className = "kit-timeline__lab";
      lab.textContent = data.curve.label || "curve";
      line.append(val, lab);
      tip.append(line);
    }
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(0, x - tw / 2), Math.max(0, width - tw))}px`;
  }

  function seekToX(x) {
    const t = xToTime(x - lw(), duration, trackW());
    media.currentTime = t;
    draw();
  }

  const localX = (ev) => ev.clientX - canvas.getBoundingClientRect().left;
  const onDown = (ev) => {
    if (localX(ev) < lw()) return;
    dragging = true;
    plot.setPointerCapture(ev.pointerId);
    seekToX(localX(ev));
  };
  const onMove = (ev) => {
    const x = localX(ev);
    if (dragging) seekToX(x);
    if (x >= lw()) {
      hoverX = x;
      showTip(x);
    } else {
      hoverX = null;
      tip.hidden = true;
    }
    draw();
  };
  const onUp = () => {
    dragging = false;
  };
  const onLeave = () => {
    hoverX = null;
    tip.hidden = true;
    draw();
  };
  const onKey = (ev) => {
    let t = null;
    if (ev.key === "ArrowLeft") t = now() - o.seekStep;
    else if (ev.key === "ArrowRight") t = now() + o.seekStep;
    else if (ev.key === "Home") t = 0;
    else if (ev.key === "End") t = duration;
    else if (ev.key === "PageDown") t = neighborMarker(data.markers, now(), +1);
    else if (ev.key === "PageUp") t = neighborMarker(data.markers, now(), -1);
    else if (ev.key === " ") {
      ev.preventDefault();
      if (media.paused) media.play();
      else media.pause();
      return;
    } else return;
    ev.preventDefault();
    if (t !== null) {
      media.currentTime = Math.min(duration, Math.max(0, t));
      draw();
    }
  };
  const tick = () => {
    draw();
    raf = media.paused ? 0 : requestAnimationFrame(tick);
  };
  const onPlay = () => {
    if (!raf) raf = requestAnimationFrame(tick);
  };
  const onTime = () => {
    if (!raf) draw();
  };

  plot.addEventListener("pointerdown", onDown);
  plot.addEventListener("pointermove", onMove);
  plot.addEventListener("pointerup", onUp);
  plot.addEventListener("pointercancel", onUp);
  plot.addEventListener("pointerleave", onLeave);
  plot.addEventListener("keydown", onKey);
  media.addEventListener("play", onPlay);
  media.addEventListener("timeupdate", onTime);
  media.addEventListener("seeked", onTime);
  media.addEventListener("pause", onTime);
  const ro = new ResizeObserver(() => {
    width = Math.floor(root.clientWidth);
    draw();
  });
  ro.observe(root);
  width = Math.floor(root.clientWidth);
  draw();
  if (!media.paused) onPlay();

  return {
    redraw: draw,
    destroy() {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
      media.removeEventListener("play", onPlay);
      media.removeEventListener("timeupdate", onTime);
      media.removeEventListener("seeked", onTime);
      media.removeEventListener("pause", onTime);
      root.remove();
    },
  };
}
