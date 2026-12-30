import shutil
import subprocess
import sys

import pytest

from conftest import REPO, text_pdf
from hk.checks import card_images, check_site, check_sources, check_thumbnails, image_stddev


def site(tmp_path, html: str, **files):
    out = tmp_path / "out"
    out.mkdir(parents=True)
    (out / "index.html").write_text(html, encoding="utf-8")
    for name, data in files.items():
        f = out / name.replace("__", "/")
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data if isinstance(data, bytes) else data.encode())
    return out


def rules(issues):
    return sorted({i.rule for i in issues})


def test_broken_link(tmp_path):
    out = site(tmp_path, '<a href="/ok/">a</a><a href="/missing/">b</a><img src="/a.png">',
               **{"a.png": b"x"})
    (out / "ok").mkdir(exist_ok=True)
    (out / "ok/index.html").write_text("x")
    found = check_site(out, forbidden=())
    assert [i.rule for i in found] == ["link"] and "/missing/" in found[0].detail


def test_external_font(tmp_path):
    out = site(tmp_path, '<link rel="preload" href="https://fonts.gstatic.com/x.woff2" as="font">'
                         '<link rel="canonical" href="https://example.org/"><a href="https://example.org">x</a>')
    found = check_site(out, forbidden=())
    assert [i.rule for i in found] == ["external-resource"]


def test_external_css_url(tmp_path):
    out = site(tmp_path, "<style>@font-face{src:url(https://x.org/f.woff2)}</style>")
    assert rules(check_site(out, forbidden=())) == ["external-resource"]


def test_budget(tmp_path):
    out = site(tmp_path, '<img src="/big.webp"><img src="/lazy.webp" loading="lazy">',
               **{"big.webp": b"x" * 200_000, "lazy.webp": b"x" * 200_000})
    found = check_site(out, forbidden=())
    assert [i.rule for i in found] == ["budget"]


def test_budget_counts_largest_srcset_candidate(tmp_path):
    out = site(tmp_path, '<img src="/s.webp" srcset="/s.webp 1x, /l.webp 2x">',
               **{"s.webp": b"x" * 10, "l.webp": b"x" * 160_000})
    assert rules(check_site(out, forbidden=())) == ["budget"]
    assert check_site(out, forbidden=(), budget_bytes=200_000) == []


def test_private_in_output(tmp_path):
    out = site(tmp_path, "<p>my secret title here</p>", **{"x.txt": "fine"})
    assert rules(check_site(out, forbidden=["Secret Title"])) == ["private"]
    out2 = site(tmp_path / "b", "<p>ok</p>", **{"secret-title.txt": "fine"})
    assert rules(check_site(out2, forbidden=["Secret Title".replace(" ", "-")])) == ["private"]


def test_private_skips_images_and_fonts(tmp_path):
    out = site(tmp_path, "<p>ok</p>", **{"a.png": b"Secret Title", "f.woff2": b"Secret Title", "p.webp": b"555-0100"})
    assert check_site(out, forbidden=["Secret Title"], pii=["555-0100"]) == []


def test_pdf_names_flagged_pii_allowed(tmp_path):
    # the CV PDF carries the phone number and birth date by design; paper names are blocked in PDFs too
    out = site(tmp_path, "<p>ok</p>", **{"assets__docs__cv.pdf": text_pdf("Call 555-0100")})
    assert check_site(out, forbidden=["Secret Title"], pii=["555-0100"]) == []
    out2 = site(tmp_path / "b", "<p>ok</p>", **{"assets__docs__cv.pdf": text_pdf("Under Review: Secret  Title")})
    found = check_site(out2, forbidden=["Secret Title"], pii=["555-0100"])
    assert sorted((i.rule, i.where) for i in found) == [("private", "assets/docs/cv.pdf"),
                                                        ("review-wording", "assets/docs/cv.pdf")]


def test_pii_flagged_outside_pdfs(tmp_path):
    out = site(tmp_path, "<p>call 555-0100</p>")
    assert rules(check_site(out, forbidden=["Secret Title"], pii=["555-0100"])) == ["private"]


def test_every_text_file_is_scanned(tmp_path):
    # no extension list: .bib, .tex, .csv, .webmanifest and files without a suffix are read too
    for i, name in enumerate(["refs.bib", "main.tex", "x.csv", "site.webmanifest", "NOTES"]):
        out = site(tmp_path / str(i), "<p>ok</p>", **{name: "@inproceedings{a, title={Secret Title}}"})
        assert [(f.rule, f.where) for f in check_site(out, forbidden=["Secret Title"])] == [("private", name)]


def test_unreadable_pdf_fails_closed(tmp_path):
    out = site(tmp_path, "<p>ok</p>", **{"cv.pdf": b"Secret Title, not a PDF"})
    found = check_site(out, forbidden=["Other"])
    assert [(i.rule, i.where) for i in found] == [("private", "cv.pdf")] and "could not be scanned" in found[0].detail


def test_missing_pdftotext_is_an_issue(tmp_path, monkeypatch):
    import hk.checks
    monkeypatch.setattr(hk.checks, "PDFTOTEXT", "no-such-pdftotext")
    out = site(tmp_path, "<p>ok</p>", **{"cv.pdf": text_pdf("fine")})
    found = check_site(out, forbidden=["Other"])
    assert [(i.rule, i.where) for i in found] == [("private", "cv.pdf")] and "pdftotext" in found[0].detail
    subprocess.run(["git", "init", "-q"], cwd=tmp_path / "out", check=True)
    subprocess.run(["git", "add", "-A"], cwd=tmp_path / "out", check=True)
    assert [(i.rule, i.where) for i in check_sources(tmp_path / "out", ["Other"])] == [("private", "cv.pdf")]


def test_private_file_name_is_not_echoed(tmp_path):
    out = site(tmp_path, "<p>ok</p>", **{"papers__secret-title__a.txt": "fine"})
    found = check_site(out, forbidden=["Secret-Title"])
    assert [(i.rule, i.where) for i in found] == [("private", "papers/<private>"), ("private", "papers/<private>/a.txt")]


def test_private_in_tracked_source(tmp_path):
    subprocess.run(["git", "init", "-q"], cwd=tmp_path, check=True)
    (tmp_path / "notes.md").write_text("about Secret Title", encoding="utf-8")
    (tmp_path / "refs.bib").write_text("@misc{x, note={555-0100}}", encoding="utf-8")
    (tmp_path / "cv.pdf").write_bytes(text_pdf("Call 555-0100"))
    (tmp_path / "draft.pdf").write_bytes(text_pdf("Secret Title"))
    subprocess.run(["git", "add", "-A"], cwd=tmp_path, check=True)
    found = check_sources(tmp_path, ["Secret Title"], pii=["555-0100"])
    assert sorted((i.rule, i.where) for i in found) == [("private", "draft.pdf"), ("private", "notes.md"),
                                                        ("private", "refs.bib")]
    assert check_sources(tmp_path, ["Other"]) == []


def test_review_wording(tmp_path):
    out = site(tmp_path, "<p>Paper Under Review at X</p>")
    assert rules(check_site(out, forbidden=())) == ["review-wording"]


def test_project_folder_and_reserved_links(tmp_path):
    out = site(tmp_path, '<a href="/Proj/">p</a>', Proj__index_html="x")
    found = check_site(out, forbidden=(), reserved=["proj"])
    assert [i.rule for i in found] == ["project-folder"]  # the link is served elsewhere; the folder is not allowed
    out2 = site(tmp_path / "b", '<a href="/Proj/">p</a>')
    assert check_site(out2, forbidden=(), reserved=["proj"]) == []
    assert rules(check_site(out2, forbidden=())) == ["link"]


def test_glyph(tmp_path):
    out = site(tmp_path, "<p>ok</p>")
    assert rules(check_site(out, forbidden=(), font_missing="한")) == ["glyph"]


def test_missing_private_file_exit_2(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    for name in ("content", "media", "public", "static", "templates", "hk", "build.py"):
        src = REPO / name
        (shutil.copytree if src.is_dir() else shutil.copyfile)(src, repo / name)
    r = subprocess.run([sys.executable, "-B", "build.py", "--out", str(tmp_path / "o"),
                        "--pages-root", str(tmp_path / "none")],
                       cwd=repo, capture_output=True, text=True)
    assert r.returncode == 2 and ".private-names" in r.stdout


def _image(path, noisy):
    from PIL import Image
    im = Image.new("RGB", (64, 40), (250, 250, 250))
    if noisy:
        im.putdata([((x * 37) % 256, (y * 53) % 256, 128) for y in range(40) for x in range(64)])
    im.save(path)
    return path


def test_thumbnail_rule(tmp_path):
    flat, figure = _image(tmp_path / "flat.png", False), _image(tmp_path / "fig.png", True)
    (tmp_path / "bad.png").write_bytes(b"not an image")
    found = check_thumbnails([("a", "flat", flat), ("b", "figure", figure), ("c", "bad", tmp_path / "bad.png")])
    assert [(i.rule, i.where) for i in found] == [("thumbnail", "a"), ("thumbnail", "c")]
    assert "near-uniform" in found[0].detail and "cannot be read" in found[1].detail
    assert image_stddev(flat) < 4 <= image_stddev(figure)


def test_thumbnail_rule_on_built_cards(tmp_path):
    html = ('<div class="thumb"><img src="/f.png" srcset="/f.png 360w, /g.png 720w"></div>'
            '<img src="/photo.png"><figure><img src="/h.png"></figure>')
    out = site(tmp_path, html)
    for name, noisy in (("f.png", True), ("g.png", False), ("photo.png", False), ("h.png", False)):
        _image(out / name, noisy)   # only the card's flat 720w variant is a placeholder
    found = check_site(out, forbidden=())
    assert [(i.rule, i.where) for i in found] == [("thumbnail", "index.html")] and "/g.png" in found[0].detail
    assert [(rel, url) for rel, url, _ in card_images(out)] == [("index.html", "/f.png"), ("index.html", "/g.png")]


@pytest.fixture(scope="module")
def real_build(tmp_path_factory):
    """The real public build (real .private-names and sibling page repos) into tmp."""
    if not (REPO / ".private-names").is_file():
        pytest.skip("no .private-names")
    out = tmp_path_factory.mktemp("real") / "o"
    r = subprocess.run([sys.executable, "-B", "build.py", "--out", str(out)], cwd=REPO, capture_output=True, text=True)
    return r, out


def test_real_build_clean(real_build):
    r, _ = real_build
    assert r.returncode == 0, r.stdout


def test_real_card_images_are_figures(real_build):
    from hk.content import load_content
    from hk.projects import resolve_cards
    r, out = real_build
    assert r.returncode == 0, r.stdout
    built = card_images(out)
    assert {rel for rel, _, _ in built} == {"index.html", "publications/index.html"} and len(built) >= 14
    sources = [c.thumbnail for c in resolve_cards(load_content(REPO), REPO.parent) if c.thumbnail]
    low = [(str(p), round(image_stddev(p), 2)) for p in [f for _, _, f in built] + sources if image_stddev(p) < 4]
    assert not low, low


def test_preview_draft_group(tmp_path):
    import json

    from hk.render import build_site
    proj = tmp_path / "pages/X/X"
    proj.mkdir(parents=True)
    (proj / "project.json").write_text(json.dumps({
        "title": "A Draft Title", "venue": "Under review", "authors": [{"name": "Hoyong Kwon"}]}))
    pub = build_site(REPO, tmp_path / "pub", pages_root=tmp_path / "pages").out
    prev = build_site(REPO, tmp_path / "prev", preview=True, pages_root=tmp_path / "pages").out
    assert "A Draft Title" not in (pub / "publications/index.html").read_text(encoding="utf-8")
    html = (prev / "publications/index.html").read_text(encoding="utf-8")
    assert html.index("<h2>") == html.index("<h2>Draft (not public)</h2>")  # first group
    assert html.index("Draft (not public)") < html.index("A Draft Title")
    assert 'class="flag"' in html


def test_source_scan_failure_is_an_issue(tmp_path):
    (tmp_path / "a.md").write_text("fine", encoding="utf-8")
    found = check_sources(tmp_path, ["Secret Title"])  # not a git repository
    assert len(found) == 1 and (found[0].rule, found[0].where) == ("private", "git")
    assert "could not run" in found[0].detail


def test_licence_texts_may_say_submitted_to(tmp_path):
    out = site(tmp_path, "x", **{"Zz/licenses/a.txt": "submitted to", "Zz/licenses/README.md": "submitted to"})
    assert [i.where for i in check_site(out, forbidden=())] == ["Zz/licenses/README.md"]
