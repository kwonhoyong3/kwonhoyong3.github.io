// Home hero: foveated dot lattice with a simulated gaze. Nothing scrolls, rotates or moves the whole field.
(() => {
  'use strict';
  const TAU = Math.PI * 2;
  const hero = document.getElementById('hero');
  const canvas = document.getElementById('ego');
  const ctx = canvas.getContext('2d');
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');

  let W = 1, H = 1, DPR = 1, avoid = [], rt = 0;
  // theme tokens (CSS custom properties): colours and the opacities that give both themes the same visibility
  const T = { dot: '22,24,28', gaze: '41,98,214', lattice: 0.09, fovea: 0.3, kGaze: 1 };
  const stats = { frames: 0, ms: 0 };
  const ptr = { x: 0, y: 0, last: -1e9 };
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smooth = (e0, e1, x) => { const u = clamp((x - e0) / (e1 - e0), 0, 1); return u * u * (3 - 2 * u); };
  const mj = u => u * u * u * (10 - 15 * u + 6 * u * u);   // minimum-jerk easing

  function readTheme() {
    const cs = getComputedStyle(document.documentElement), num = (k, d) => { const v = parseFloat(cs.getPropertyValue(k)); return isFinite(v) ? v : d; };
    T.dot = cs.getPropertyValue('--fx-dot').trim() || T.dot;
    T.gaze = cs.getPropertyValue('--fx-gaze-rgb').trim() || T.gaze;
    T.lattice = num('--fx-lattice', T.lattice); T.fovea = num('--fx-fovea', T.fovea); T.kGaze = num('--fx-gaze', 1);
  }
  function measureAvoid() {
    const r = hero.getBoundingClientRect(), pad = 14;
    avoid = [...hero.querySelectorAll('[data-avoid]')].map(el => {
      const b = el.getBoundingClientRect();
      return { x0: b.left - r.left - pad, y0: b.top - r.top - pad, x1: b.right - r.left + pad, y1: b.bottom - r.top + pad };
    });
  }
  // 1 far from text and photo, 0.2 on top of them: the decoration stays out of the way of reading.
  function avoidF(u, v) {
    let f = 1;
    for (let i = 0; i < avoid.length; i++) {
      const r = avoid[i];
      const dx = Math.max(r.x0 - u, 0, u - r.x1), dy = Math.max(r.y0 - v, 0, v - r.y1);
      const g = 0.2 + 0.8 * smooth(0, 60, Math.sqrt(dx * dx + dy * dy));
      if (g < f) f = g;
    }
    return f;
  }

  // ---- lattice: levels 9 / 18 / 36 px; fine and crisp around the fovea, coarse and faint elsewhere. Nothing moves.
  const S0 = 9, NB = 16, AMAX = 0.8;
  const buckets = Array.from({ length: NB }, () => []);
  let nx = 0, ny = 0, ox = 0, oy = 0;
  // squares snapped to whole device pixels: a 1 px dot centred between two pixels would be drawn at half contrast
  function push(u, v, a, s) {
    a *= avoidF(u, v);
    if (a < 0.012) return;
    const sd = Math.max(1, Math.round(s * DPR));
    buckets[Math.min(NB - 1, (a / AMAX * NB) | 0)].push((Math.round(u * DPR) - (sd >> 1)) / DPR, (Math.round(v * DPR) - (sd >> 1)) / DPR, sd / DPR);
  }
  function layout() {
    const C4 = 4 * S0;
    ox = (W / 2) % C4 - C4; oy = (H / 2) % C4 - C4;          // the coarse lattice passes through the hero centre
    nx = Math.ceil((W - ox) / S0) + 1; ny = Math.ceil((H - oy) / S0) + 1;
  }
  const fov = { x: 0, y: 0, x1: 0, y1: 0, on: false };       // two-stage smoothing: the fovea glides after each saccade
  const userGaze = () => rt - ptr.last < 2.5;
  function stepFovea(dt) {
    const user = userGaze();
    if (!user && G.mode === 'idle') return;
    const tx = user ? ptr.x : G.u, ty = user ? ptr.y : G.v;
    if (!fov.on) { fov.x = fov.x1 = tx; fov.y = fov.y1 = ty; fov.on = true; }
    const k = 1 - Math.exp(-dt / 0.09);
    fov.x1 += (tx - fov.x1) * k; fov.y1 += (ty - fov.y1) * k;
    fov.x += (fov.x1 - fov.x) * k; fov.y += (fov.y1 - fov.y) * k;
  }
  function drawLattice() {
    for (const b of buckets) b.length = 0;
    const R1 = 250, R0 = 120;
    const La = T.lattice, Fa = T.fovea, fx = fov.on ? fov.x : -1e5, fy = fov.on ? fov.y : -1e5;
    for (let j = 0; j < ny; j += 4) {                          // coarse level everywhere
      const v = oy + j * S0;
      for (let i = 0; i < nx; i += 4) {
        const u = ox + i * S0, r = smooth(R0 * 0.35, R1, Math.hypot(u - fx, v - fy));
        push(u, v, La + (Fa * 1.05 - La) * (1 - r), 1 + 1.3 * r);
      }
    }
    if (fov.on) {                                              // finer levels only around the fovea
      const i0 = Math.max(0, Math.floor((fx - R1 - ox) / S0)), i1 = Math.min(nx - 1, Math.ceil((fx + R1 - ox) / S0));
      const j0 = Math.max(0, Math.floor((fy - R1 - oy) / S0)), j1 = Math.min(ny - 1, Math.ceil((fy + R1 - oy) / S0));
      for (let j = j0; j <= j1; j++) {
        const v = oy + j * S0, ev = j % 2 === 0, c4 = j % 4 === 0;
        for (let i = i0; i <= i1; i++) {
          if (c4 && i % 4 === 0) continue;
          const u = ox + i * S0, d = Math.hypot(u - fx, v - fy);
          if (ev && i % 2 === 0) { if (d < R1) push(u, v, Fa * 0.95 * (1 - smooth(R1 * 0.5, R1, d)), 1 + 0.5 * smooth(R0 * 0.35, R1, d)); }
          else if (d < R0) push(u, v, Fa * 0.9 * (1 - smooth(R0 * 0.4, R0, d)), 1);
        }
      }
    }
    ctx.fillStyle = 'rgb(' + T.dot + ')';
    for (let b = 0; b < NB; b++) {
      const L = buckets[b]; if (!L.length) continue;
      ctx.globalAlpha = (b + 0.5) / NB * AMAX; ctx.beginPath();
      for (let k = 0; k < L.length; k += 3) ctx.rect(L[k], L[k + 1], L[k + 2], L[k + 2]);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ---- simulated gaze: fixations on lattice points clear of the text, minimum-jerk saccades, fading scanpath
  const G = { mode: 'idle', u: 0, v: 0, tu: 0, tv: 0, su: 0, sv: 0, s0: 0, sdur: 0.1, t0: 0, until: 0, jx: 0, jy: 0, path: [] };
  const fixDur = () => 0.6 + 0.9 * Math.random() + (Math.random() < 0.18 ? 1.0 : 0);
  function pickTarget(u0, v0) {    // tier 0: clear of text and photo, short saccade; 1: clear, any length; 2: nearer text
    for (let tier = 0; tier < 3; tier++) {
      let best = null, bestS = 0;
      for (let k = 0; k < 64; k++) {
        const u = ox + Math.round(rand(0, nx - 1)) * S0, v = oy + Math.round(rand(0, ny - 1)) * S0;
        if (u < 72 || u > W - 72 || v < H * 0.15 || v > H * 0.9) continue;
        if (avoidF(u, v) < (tier < 2 ? 0.75 : 0.5)) continue;
        const d = Math.hypot(u - u0, v - v0);
        if (tier === 0 && (d < 70 || d > 320)) continue;
        const s = (0.3 + Math.random()) * (v < H * 0.25 ? 0.45 : 1);
        if (s > bestS) { bestS = s; best = [u, v]; }
      }
      if (best) return best;
    }
    return null;
  }
  function stepGaze() {
    if (G.mode === 'idle') {
      const p = pickTarget(W * 0.7, H * 0.45); if (!p) return;
      Object.assign(G, { mode: 'fix', u: p[0], v: p[1], tu: p[0], tv: p[1], t0: rt, until: rt + fixDur(), jx: 0, jy: 0 });
      return;
    }
    if (G.mode === 'fix') {
      G.jx = G.jx * 0.92 + (Math.random() - 0.5) * 0.45; G.jy = G.jy * 0.92 + (Math.random() - 0.5) * 0.45;
      G.u = G.tu + G.jx; G.v = G.tv + G.jy;
      if (rt >= G.until) {
        const p = pickTarget(G.u, G.v); if (!p) { G.until = rt + 0.25; return; }
        G.path.push({ u: G.tu, v: G.tv, dur: rt - G.t0, end: rt }); if (G.path.length > 3) G.path.shift();
        G.sdur = clamp(0.045 + Math.hypot(p[0] - G.u, p[1] - G.v) / 2600, 0.06, 0.17);
        Object.assign(G, { mode: 'sacc', su: G.u, sv: G.v, s0: rt, tu: p[0], tv: p[1] });
      }
      return;
    }
    const k = clamp((rt - G.s0) / G.sdur, 0, 1), e = mj(k);
    G.u = G.su + (G.tu - G.su) * e; G.v = G.sv + (G.tv - G.sv) * e;
    if (k >= 1) Object.assign(G, { mode: 'fix', t0: rt, until: rt + fixDur(), jx: 0, jy: 0 });
  }
  function drawGaze() {
    if (G.mode === 'idle' || userGaze()) return;              // while the visitor steers with the mouse, the cursor is the gaze
    const kI = T.kGaze;
    ctx.strokeStyle = ctx.fillStyle = 'rgb(' + T.gaze + ')'; ctx.lineCap = 'round';
    const nodes = [];
    for (const n of G.path) {
      const a = 0.45 * (1 - smooth(0, 2.6, rt - n.end));
      if (a > 0.01) nodes.push({ u: n.u, v: n.v, a: a * kI, r: 2.5 + 5.5 * Math.sqrt(Math.min(n.dur, 2.4) / 2.4) });
    }
    ctx.lineWidth = 1;
    for (let k = 0; k < nodes.length; k++) {
      const n = nodes[k], m = nodes[k + 1] || { u: G.u, v: G.v, a: 0.55 * kI };
      if (Math.hypot(m.u - n.u, m.v - n.v) < 360) {
        ctx.globalAlpha = Math.min(n.a, m.a) * 0.4;
        ctx.beginPath(); ctx.moveTo(n.u, n.v); ctx.lineTo(m.u, m.v); ctx.stroke();
      }
      ctx.globalAlpha = n.a;
      ctx.beginPath(); ctx.arc(n.u, n.v, n.r, 0, TAU); ctx.stroke();
    }
    ctx.globalAlpha = 0.62 * kI; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(G.u, G.v, 8.5, 0, TAU); ctx.stroke();
    ctx.globalAlpha = 0.85 * kI;
    ctx.beginPath(); ctx.arc(G.u, G.v, 2, 0, TAU); ctx.fill();
    if (G.mode === 'fix' && G.until > G.t0) {                  // dwell arc
      const k = clamp((rt - G.t0) / (G.until - G.t0), 0, 1);
      ctx.globalAlpha = 0.4 * kI;
      ctx.beginPath(); ctx.arc(G.u, G.v, 12.5, -Math.PI / 2, -Math.PI / 2 + TAU * k); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function measure() {
    const r = hero.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    measureAvoid(); layout();
  }
  function step(dt) { rt += dt; stepGaze(); stepFovea(dt); }
  function draw() { ctx.clearRect(0, 0, W, H); drawLattice(); drawGaze(); }

  // Lifecycle: start after load, pause when hidden, scrolled away or paused by the visitor; still frame for reduced motion.
  let started = false, running = false, last = 0, visible = !document.hidden, inView = true, userPaused = false;
  const wants = () => started && visible && inView && !userPaused && !reduceMQ.matches;
  function loop(now) {
    if (!running) return;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
    const s = performance.now(); step(dt); draw(); stats.ms += performance.now() - s; stats.frames++;
    requestAnimationFrame(loop);
  }
  function sync() {
    if (wants()) { if (!running) { running = true; last = performance.now(); requestAnimationFrame(loop); } }
    else running = false;
  }
  const still = () => { step(0); draw(); };
  function start() {
    started = true; readTheme(); measure();
    for (let k = 0; k < 30; k++) step(1 / 30);
    draw(); canvas.classList.add('on'); sync();
  }
  document.addEventListener('visibilitychange', () => { visible = !document.hidden; sync(); });
  new IntersectionObserver(es => { inView = es[0].isIntersecting; sync(); }).observe(hero);
  if (reduceMQ.addEventListener) reduceMQ.addEventListener('change', () => { showMotionBtn(); sync(); if (!running && started) still(); });
  let rq = 0;
  const ro = new ResizeObserver(() => { cancelAnimationFrame(rq); rq = requestAnimationFrame(() => { if (!started) return; measure(); if (!running) still(); }); });
  ro.observe(hero); hero.querySelectorAll('[data-avoid]').forEach(el => ro.observe(el));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (started) measureAvoid(); });
  hero.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const r = hero.getBoundingClientRect(); ptr.x = e.clientX - r.left; ptr.y = e.clientY - r.top; ptr.last = rt;
  });

  // Visitors can stop the motion (WCAG 2.2.2 Pause, Stop, Hide); the choice is remembered on this device.
  const motionBtn = document.getElementById('motionBtn');
  try { userPaused = localStorage.getItem('hk-motion') === 'off'; } catch (e) {}
  const showMotionBtn = () => {
    motionBtn.hidden = reduceMQ.matches;   // reduced motion: a still frame, so there is nothing to pause
    motionBtn.setAttribute('aria-pressed', String(userPaused));
    motionBtn.lastElementChild.textContent = userPaused ? 'Play motion' : 'Pause motion';
  };
  motionBtn.addEventListener('click', () => {
    userPaused = !userPaused; showMotionBtn();
    try { localStorage.setItem('hk-motion', userPaused ? 'off' : 'on'); } catch (e) {}
    sync();
  });
  showMotionBtn();
  const idle = fn => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 700 }) : setTimeout(fn, 1));
  if (document.readyState === 'complete') idle(start); else addEventListener('load', () => idle(start), { once: true });
  // Theme tokens are re-read on the site toggle and on OS scheme changes (site.js flips data-theme first; defer a tick).
  const retheme = () => { readTheme(); if (!running && started) still(); };
  document.addEventListener('hk-theme', retheme);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTimeout(retheme, 0));
  window.__hero = { stats, gaze: () => ({ u: G.u, v: G.v, mode: G.mode }), fovea: () => ({ x: fov.x, y: fov.y, on: fov.on }),
                    tokens: () => ({ dot: T.dot, gaze: T.gaze, lattice: T.lattice, fovea: T.fovea }) };
})();
