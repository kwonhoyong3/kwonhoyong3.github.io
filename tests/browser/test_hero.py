import pytest

VIEW = {"width": 1440, "height": 900}

# CIE L* with the black-crush mapping (values <= 24 -> 0, then rescaled), composited over the body background.
MEASURE_JS = r"""
({scheme, win}) => {
  const cv = document.getElementById('ego'), ctx = cv.getContext('2d'), k = cv.width / cv.clientWidth;
  const bgc = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g).map(Number);
  const lstar = (r, g, b, crush) => {
    const f = c => { c = crush ? Math.max(0, (c - 24) / 231) * 255 : c; c /= 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const Y = 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    return Y > 216 / 24389 ? 116 * Math.cbrt(Y) - 16 : Y * 24389 / 27;
  };
  const dark = scheme === 'dark', H = window.__hero;
  const px = (x, y, w, h) => {   // composited sRGB pixels of a canvas window
    x = Math.max(0, Math.round(x * k)); y = Math.max(0, Math.round(y * k));
    w = Math.round(w * k); h = Math.round(h * k);
    const d = ctx.getImageData(x, y, w, h).data, out = [];
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      out.push({ rgb: [0, 1, 2].map(j => a * d[i + j] + (1 - a) * bgc[j]), x: x + (i / 4) % w, y: y + Math.floor(i / 4 / w) });
    }
    return out;
  };
  const med = a => a.slice().sort((p, q) => p - q)[a.length >> 1];
  const extreme = (L, frac) => { const v = L.slice().sort((p, q) => p - q), n = Math.max(6, Math.floor(v.length * frac));
    return (dark ? v.slice(-n) : v.slice(0, n)).reduce((s, x) => s + x, 0) / n; };
  const bluish = p => p.rgb[2] - p.rgb[0] > 30;
  const res = {};
  const P = px(win.x, win.y, 150, 110).filter(p => !bluish(p));
  const L = P.map(p => lstar(...p.rgb, false)), Lc = P.map(p => lstar(...p.rgb, true));
  res.lattice = Math.abs(extreme(L, 0.0015) - med(L));
  res.crushed = Math.abs(extreme(Lc, 0.0015) - med(Lc));
  const top = P.map(p => (p.rgb[0] + p.rgb[1] + p.rgb[2]) / 3).sort((a, b) => a - b).slice(-6);
  res.srgb = top.reduce((s, x) => s + x, 0) / top.length;
  const f = H.fovea(), g = H.gaze();
  const disk = (cx, cy, r) => px(cx - r, cy - r, 2 * r, 2 * r).filter(p => Math.hypot(p.x / k - cx, p.y / k - cy) < r);
  const F = disk(f.x, f.y, 70).filter(p => !bluish(p)), LF = F.map(p => lstar(...p.rgb, false));
  res.fovea = Math.abs(extreme(LF, 0.005) - med(LF));
  const R = disk(g.u, g.v, 16).filter(bluish), LR = R.map(p => lstar(...p.rgb, false));
  res.ring = LR.length > 5 ? Math.abs(extreme(LR, 0.1) - med(LF)) : 0;
  return res;
}
"""

FIND_WINDOW_JS = r"""
() => {
  const H = window.__hero, hero = document.getElementById('hero'), r0 = hero.getBoundingClientRect();
  const av = [...hero.querySelectorAll('[data-avoid]')].map(e => { const b = e.getBoundingClientRect();
    return { x0: b.left - r0.left, y0: b.top - r0.top, x1: b.right - r0.left, y1: b.bottom - r0.top }; });
  const f = H.fovea();
  for (const [x, y] of [[24, 100], [1266, 100], [24, 600], [1266, 600], [560, 120], [900, 120]]) {
    if (Math.hypot(x + 75 - f.x, y + 55 - f.y) < 330) continue;
    if (av.some(r => x < r.x1 && x + 150 > r.x0 && y < r.y1 && y + 110 > r.y0)) continue;
    return { x, y };
  }
  return null;
}
"""


# One atomic step: wait (frame by frame) for a settled fixation whose avoid factor is 1 (>= 14 + 60 px from every
# [data-avoid] rect, the brief's padding and ramp), then pick the window and measure with no frame in between.
STABLE_MEASURE_JS = ("async ({scheme}) => { const find = " + FIND_WINDOW_JS + "; const measure = " + MEASURE_JS + r"""
  const H = window.__hero, hero = document.getElementById('hero'), r0 = hero.getBoundingClientRect();
  const rects = [...hero.querySelectorAll('[data-avoid]')].map(e => e.getBoundingClientRect());
  const clear = g => rects.every(b => { const dx = Math.max(b.left - r0.left - g.u, 0, g.u - (b.right - r0.left)),
    dy = Math.max(b.top - r0.top - g.v, 0, g.v - (b.bottom - r0.top)); return Math.hypot(dx, dy) >= 74; });
  const t0 = performance.now();
  for (;;) {
    await new Promise(r => requestAnimationFrame(r));
    const g = H.gaze(), f = H.fovea();
    if (g.mode === 'fix' && Math.hypot(f.x - g.u, f.y - g.v) < 1.5 && clear(g)) {
      const win = find();
      if (win) return measure({ scheme, win });
    }
    if (performance.now() - t0 > 40000) throw new Error('no settled clear fixation');
  }
}""")


@pytest.fixture
def make_page(browser, served_site):
    ctxs = []

    def make(scheme="light", reduced="no-preference", viewport=VIEW, init=None):
        ctx = browser.new_context(viewport=viewport, device_scale_factor=1, color_scheme=scheme, reduced_motion=reduced)
        ctxs.append(ctx)
        if init:
            ctx.add_init_script(init)
        page = ctx.new_page()
        page.goto(served_site + "/", wait_until="load")
        return page
    yield make
    for c in ctxs:
        c.close()


def frames(page):
    return page.evaluate("window.__hero.stats.frames")


def test_runs_and_pause_persists(make_page):
    page = make_page()
    page.wait_for_function("window.__hero && window.__hero.stats.frames > 5")
    btn = page.locator("#motionBtn")
    btn.click()
    assert btn.get_attribute("aria-pressed") == "true"
    assert btn.locator("span").inner_text() == "Play motion"
    assert page.evaluate("localStorage.getItem('hk-motion')") == "off"
    a = frames(page)
    page.wait_for_timeout(500)
    assert frames(page) - a <= 1
    page.reload(wait_until="load")
    page.wait_for_function("window.__hero")
    page.wait_for_timeout(1500)
    assert frames(page) == 0
    page.locator("#motionBtn").click()
    page.wait_for_function("window.__hero.stats.frames > 5")
    assert page.evaluate("localStorage.getItem('hk-motion')") == "on"


def test_reduced_motion_draws_still(make_page):
    page = make_page(reduced="reduce")
    page.wait_for_function("document.getElementById('ego').classList.contains('on')")
    page.wait_for_timeout(300)
    assert frames(page) == 0
    assert page.evaluate("""() => { const c = document.getElementById('ego');
      return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0); }""")
    btn = page.locator("#motionBtn")
    assert btn.is_hidden()   # nothing moves, so there is nothing to pause
    # no fade, colour transition or hover zoom either
    assert page.evaluate("getComputedStyle(document.getElementById('ego')).transitionDuration") == "0s"
    assert page.evaluate("getComputedStyle(document.body).transitionDuration") == "0s"
    page.locator(".card").first.hover()
    page.wait_for_timeout(100)
    assert page.evaluate("getComputedStyle(document.querySelector('.card img')).transform") == "none"
    # the button follows a change of the setting while the page is open
    page.emulate_media(reduced_motion="no-preference")
    btn.wait_for(state="visible", timeout=2000)
    page.emulate_media(reduced_motion="reduce")
    btn.wait_for(state="hidden", timeout=2000)


def test_theme_follow(make_page):
    page = make_page(scheme="light")
    page.wait_for_function("window.__hero && window.__hero.stats.frames > 0")
    assert page.evaluate("window.__hero.tokens().dot") == "22,24,28"
    page.locator(".theme-btn").click()
    page.wait_for_function("window.__hero.tokens().dot === '214,223,236'", timeout=300)
    # OS scheme flip with no stored theme: use a fresh page so nothing is stored
    page2 = make_page(scheme="light")
    page2.wait_for_function("window.__hero && window.__hero.stats.frames > 0")
    page2.emulate_media(color_scheme="dark")
    page2.wait_for_function("window.__hero.tokens().dot === '214,223,236'", timeout=1000)
    page2.emulate_media(color_scheme="light")
    page2.wait_for_function("window.__hero.tokens().dot === '22,24,28'", timeout=1000)


@pytest.mark.parametrize("scheme, lattice, fovea", [("light", (5, 10), 18), ("dark", (10, 16), 24)])
def test_visibility_targets(make_page, scheme, lattice, fovea):
    page = make_page(scheme=scheme)
    page.wait_for_function("document.getElementById('ego').classList.contains('on')")
    page.wait_for_timeout(2200)   # canvas fade-in finishes; gaze has settled onto a fixation
    m = page.evaluate(STABLE_MEASURE_JS, {"scheme": scheme})
    print(scheme, m)
    assert lattice[0] <= m["lattice"] <= lattice[1], m
    if scheme == "dark":
        assert m["srgb"] >= 40, m
        assert m["crushed"] >= 5, m
    assert m["fovea"] >= fovea, m
    assert m["ring"] >= 25, m


def test_gaze_stays_off_text(make_page):
    page = make_page()
    page.wait_for_function("window.__hero && window.__hero.stats.frames > 5")
    rects = page.evaluate("""() => { const r0 = document.getElementById('hero').getBoundingClientRect();
      return [...document.querySelectorAll('#hero [data-avoid]')].map(e => { const b = e.getBoundingClientRect();
        return [b.left - r0.left, b.top - r0.top, b.right - r0.left, b.bottom - r0.top]; }); }""")
    inside = 0
    for _ in range(200):
        g = page.evaluate("window.__hero.gaze()")
        if any(r[0] <= g["u"] <= r[2] and r[1] <= g["v"] <= r[3] for r in rects):
            inside += 1
        page.wait_for_timeout(100)
    print("gaze inside text", inside, "/ 200")
    assert inside / 200 <= 0.02, inside


def test_frame_cost(make_page):
    page = make_page()
    page.wait_for_function("window.__hero && window.__hero.stats.frames > 5")
    page.wait_for_timeout(500)
    s0 = page.evaluate("({...window.__hero.stats})")
    page.wait_for_timeout(4000)
    s1 = page.evaluate("({...window.__hero.stats})")
    n = s1["frames"] - s0["frames"]
    assert n > 30
    mean = (s1["ms"] - s0["ms"]) / n
    print("mean frame ms", mean)
    assert mean <= 4
