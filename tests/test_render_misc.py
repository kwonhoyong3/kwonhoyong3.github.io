import re

from PIL import Image

from conftest import REPO
from hk.projects import read_private_names
from htmlq import find_all

SITE = "https://kwonhoyong3.github.io"
_names = ["DINOde", "DiTTA", "DCTTA", "PCSS", "DiG", "CTI"]
if (REPO / ".private-names").is_file():
    _names += list(read_private_names(REPO).names)
FORBIDDEN = re.compile("^(" + "|".join(re.escape(n) for n in _names) + ")$", re.I)


def test_redirects(site):
    for rel, target in (("about/index.html", "/"), ("about.html", "/"), ("resume/index.html", "/cv/")):
        html = (site / rel).read_text(encoding="utf-8")
        refresh = [m for m in find_all(html, "meta") if m.attrs.get("http-equiv") == "refresh"]
        assert refresh and refresh[0].attrs["content"] == f"0; url={target}", rel
        assert find_all(html, "link", rel="canonical")[0].attrs["href"] == SITE + target
        assert any(m.attrs.get("name") == "robots" and m.attrs.get("content") == "noindex"
                   for m in find_all(html, "meta"))
        assert any(a.attrs.get("href") == target for a in find_all(html, "a")), rel


def test_cv_pdfs_kept(site):
    pdfs = sorted((REPO / "public/assets/docs").glob("*.pdf"))
    assert len(pdfs) == 6
    for p in pdfs:
        assert (site / "assets/docs" / p.name).read_bytes() == p.read_bytes()


def test_sitemap_and_robots(site):
    xml = (site / "sitemap.xml").read_text(encoding="utf-8")
    assert re.findall(r"<loc>([^<]+)</loc>", xml) == [SITE + "/", SITE + "/publications/", SITE + "/cv/"]
    assert "lastmod" not in xml   # a build date would make every rebuild differ
    assert (site / "robots.txt").read_text(encoding="utf-8") == (
        f"User-agent: *\nAllow: /\nSitemap: {SITE}/sitemap.xml\n")


def test_no_project_named_folders(site):
    bad = [p.name for p in site.iterdir() if p.is_dir() and FORBIDDEN.match(p.name)]
    assert bad == []


def test_og_image(site):
    # the photo is 354 px wide: below the 600 px cap, so it keeps its size (never upscaled)
    im = Image.open(site / "assets/img/og.jpg")
    assert im.format == "JPEG" and im.size == Image.open(REPO / "media/photo.jpg").size == (354, 472)


def _robots(html):
    return [m.attrs.get("content") for m in find_all(html, "meta") if m.attrs.get("name") == "robots"]


def test_404(site):
    html = (site / "404.html").read_text(encoding="utf-8")
    assert "Page not found" in html
    assert not any("aria-current" in a.attrs for a in find_all(html, "a"))
    hrefs = {a.attrs.get("href") for a in find_all(html, "a")}
    assert {"/", "/publications/", "/cv/"} <= hrefs
    assert find_all(html, "nav", "menu")
    assert _robots(html) == ["noindex"] and not find_all(html, "link", rel="canonical")
    home = (site / "index.html").read_text(encoding="utf-8")
    assert _robots(home) == [] and find_all(home, "link", rel="canonical")[0].attrs["href"] == SITE + "/"
