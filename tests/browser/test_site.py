import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import pytest
import yaml

REPO = Path(__file__).resolve().parents[2]
PAGES = ["/", "/publications/", "/cv/", "/404.html"]
# links to project sites served by other repos; skipped by the link check
REPOS = {p["repo"].lower() for p in yaml.safe_load((REPO / "content/publications.yaml").read_text()) if p.get("repo")}

# lazy images are scrolled into view so that they load before they are checked
BROKEN_JS = """async () => {
  const imgs = [...document.images];
  imgs.forEach(i => { i.loading = 'eager'; });
  await Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; setTimeout(r, 5000); })));
  return imgs.filter(i => i.complete && i.naturalWidth === 0).map(i => i.currentSrc || i.src);
}"""


def _foreign(urls, origin):
    """Request URLs that do not belong to the served origin (data: and blob: URLs are inline)."""
    return [u for u in urls if not u.startswith(("data:", "blob:")) and urllib.parse.urlsplit(u).netloc != urllib.parse.urlsplit(origin).netloc]


def _status(url):
    try:
        with urllib.request.urlopen(url) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


# served_site: a fresh preview build; docs_site: the committed docs/ as it is, i.e. what GitHub Pages serves
SITES = ["served_site", "docs_site"]


@pytest.mark.parametrize("site", SITES)
@pytest.mark.parametrize("viewport", [(1440, 900, 1), (390, 844, 2)])
@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_pages_clean(request, site, browser, viewport, scheme):
    served_site = request.getfixturevalue(site)
    w, h, dsf = viewport
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=dsf, color_scheme=scheme)
    problems = []
    for path in PAGES:
        page = ctx.new_page()
        errors, requested = [], []
        page.on("request", lambda r, q=requested: q.append(r.url))   # also sees requests that fail
        page.on("console", lambda m, e=errors: m.type == "error" and "favicon" not in m.location.get("url", "") and e.append(m.text))
        page.on("pageerror", lambda x, e=errors: e.append(str(x)))
        page.goto(served_site + path, wait_until="load")
        page.wait_for_timeout(300)
        broken = page.evaluate(BROKEN_JS)
        assert page.evaluate("document.documentElement.scrollWidth") == page.evaluate("window.innerWidth"), path
        hrefs = page.eval_on_selector_all("a[href]", "els => els.map(e => e.getAttribute('href'))")
        page.close()
        assert not errors, (path, errors)
        assert not _foreign(requested, served_site), (path, _foreign(requested, served_site))
        assert not broken, (path, broken)
        for href in sorted(set(hrefs)):
            if not href.startswith("/") or href.startswith("//"):
                continue
            clean = urllib.parse.urlsplit(href).path
            if clean.strip("/").split("/")[0].lower() in REPOS:
                continue
            if _status(served_site + clean) != 200:
                problems.append((path, href))
    ctx.close()
    assert not problems


@pytest.mark.parametrize("site", SITES)
def test_home_cold_load(request, site, browser):
    served_site = request.getfixturevalue(site)
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()
    seen, requested = [], []
    page.on("request", lambda r: requested.append(r.url))
    page.on("response", lambda r: seen.append(r))
    page.goto(served_site + "/", wait_until="load")
    page.wait_for_timeout(1000)
    lazy = set(page.eval_on_selector_all("img[loading=lazy]", "els => els.map(e => e.currentSrc || e.src)"))
    origin = served_site
    total, rows = 0, []
    for r in seen:
        if not r.url.startswith(origin) or r.url in lazy:
            continue
        n = len(r.body())
        total += n
        rows.append((n, r.url[len(origin):]))
    print("cold load:", total, "bytes,", len(rows), "requests", sorted(rows, reverse=True))
    ctx.close()
    assert not _foreign(requested, origin), _foreign(requested, origin)
    assert total <= 150_000, (total, sorted(rows, reverse=True))


def test_theme_button_state_and_color_scheme(served_site, browser):
    ctx = browser.new_context(color_scheme="dark")
    page = ctx.new_page()
    page.goto(served_site + "/publications/", wait_until="load")
    btn = page.locator(".theme-btn")
    scheme = "getComputedStyle(document.documentElement).colorScheme"
    assert (btn.get_attribute("aria-pressed"), page.evaluate(scheme)) == ("true", "dark")
    btn.click()
    assert (btn.get_attribute("aria-pressed"), page.evaluate(scheme)) == ("false", "light")
    page.reload(wait_until="load")   # the OS is still dark: the stored choice wins, and the button says so
    assert (page.locator(".theme-btn").get_attribute("aria-pressed"), page.evaluate(scheme)) == ("false", "light")
    ctx.close()


def test_name_reads_with_a_space(served_site, browser):
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()
    page.goto(served_site + "/", wait_until="load")
    page.evaluate("document.fonts.ready.then(() => 1)")
    assert page.locator(".hero h1").inner_text() == "Hoyong Kwon 권호용"
    # the gap before the Korean name is still the design's .55em of its font size
    gap, want = page.evaluate(r"""() => {
      const h = document.querySelector('.hero h1'), s = h.querySelector('.ko');
      const t = [...s.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
      const ko = document.createRange(), latin = document.createRange();
      ko.setStart(t, t.textContent.search(/\S/)); ko.setEnd(t, t.textContent.search(/\S/) + 1);
      latin.selectNodeContents(h.firstChild);
      return [ko.getBoundingClientRect().left - latin.getBoundingClientRect().right,
              0.55 * parseFloat(getComputedStyle(s).fontSize)];
    }""")
    assert abs(gap - want) < 0.6, (gap, want)
    ctx.close()


@pytest.mark.parametrize("viewport", [(1440, 900), (390, 844)])
def test_nav_same_on_every_page(served_site, browser, viewport):
    # the brand, menu links and theme button sit at the same place on every page, Home included
    ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]})
    page = ctx.new_page()
    boxes = {}
    for path in PAGES:
        page.goto(served_site + path, wait_until="load")
        page.evaluate("document.fonts.ready.then(() => 1)")
        boxes[path] = page.evaluate("""() => [...document.querySelectorAll('.nav .brand, .nav .menu a, .nav .theme-btn')]
          .map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.height)]; })""")
    ctx.close()
    assert all(b == boxes["/publications/"] for b in boxes.values()), boxes


def test_long_title_no_overflow(long_title_site, browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    page = ctx.new_page()
    page.goto(long_title_site + "/publications/", wait_until="load")
    assert "x" * 38 in page.content()   # the added paper is really on the page
    assert page.evaluate("document.documentElement.scrollWidth") == page.evaluate("window.innerWidth")
    ctx.close()


@pytest.mark.parametrize("src, dst", [("/about/", "/"), ("/resume/", "/cv/")])
def test_redirect_pages(served_site, browser, src, dst):
    ctx = browser.new_context()
    page = ctx.new_page()
    page.goto(served_site + src)
    page.wait_for_url(served_site + dst, timeout=5000)
    assert urllib.parse.urlsplit(page.url).path == dst
    ctx.close()
