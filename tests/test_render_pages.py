import shutil

import yaml

from conftest import REPO
from hk.render import build_site
from htmlq import find_all


def page(out, name):
    return (out / name / "index.html").read_text(encoding="utf-8")


PREPRINT = {"id": "zz", "title": "A Made-Up Preprint About Nothing", "authors": ["Hoyong Kwon", "Some One"],
            "status": "preprint", "links": {"arxiv": "https://arxiv.org/abs/2601.00001"}}


def test_year_groups(site):
    html = page(site, "publications")
    assert [h.text for h in find_all(html, "h2")] == ["Preprints", "2026", "2025", "2024"]
    assert find_all(html, "h1")[0].text == "Publications"


def test_preprints_first_and_minimal(tmp_content_site):
    html = page(tmp_content_site(extra_papers=[PREPRINT]), "publications")
    heads = [h.text for h in find_all(html, "h2")]
    assert heads == ["Preprints", "2026", "2025", "2024"]
    group = html.split('<section class="year">', 2)[1]
    assert "<img" not in group and 'class="venue"' not in group
    card = next(c for c in group.split('<article class="pub')[1:] if PREPRINT["title"] in c)
    assert "Preprint" in [b.text for b in find_all(card, "span", "badge")]
    assert find_all(card, "a")[0].attrs["href"] == "https://arxiv.org/abs/2601.00001"
    assert [a.text for a in find_all(card, "a", "pill")] == ["arXiv"]


def test_preprint_with_its_project_page(tmp_path):
    """A preprint whose project page is public: its card shows the page's thumbnail with the Preprint badge (no
    venue), opens the page and keeps the arXiv link."""
    import json

    from PIL import Image, ImageDraw
    root = tmp_path / "repo"
    root.mkdir()
    for name in ("content", "media", "public", "static", "templates"):
        shutil.copytree(REPO / name, root / name)
    proj = tmp_path / "pages" / "Zz" / "Zz"
    proj.mkdir(parents=True)
    img = Image.new("RGB", (640, 360), (240, 240, 236))
    ImageDraw.Draw(img).rectangle((80, 60, 560, 300), fill=(42, 120, 214))
    img.save(proj / "thumb.png")
    (proj / "project.json").write_text(json.dumps({
        "schema": 1, "title": PREPRINT["title"], "short": "Zz", "authors": [{"name": "Hoyong Kwon"}],
        "venue": "arXiv 2026", "year": 2026, "tldr": "", "thumbnail": "thumb.png",
        "links": {"arxiv": PREPRINT["links"]["arxiv"]}, "public": True}), encoding="utf-8")
    path = root / "content" / "publications.yaml"
    papers = yaml.safe_load(path.read_text(encoding="utf-8"))
    papers.append({**PREPRINT, "repo": "Zz", "external": "https://zz.example.org/"})
    path.write_text(yaml.safe_dump(papers, allow_unicode=True, sort_keys=False), encoding="utf-8")
    build_site(root, tmp_path / "o", pages_root=tmp_path / "pages")
    group = page(tmp_path / "o", "publications").split('<section class="year">', 2)[1]
    card = next(c for c in group.split('<article class="pub')[1:] if PREPRINT["title"] in c)
    assert "<img" in card and 'class="venue"' not in card
    assert [b.text for b in find_all(card, "span", "badge")] == ["Preprint"]
    assert find_all(card, "a")[0].attrs["href"] == "https://zz.example.org/"
    assert "arXiv" in [a.text for a in find_all(card, "a", "pill")]


def test_link_pills(site):
    html = page(site, "publications")
    cards = html.split('<article class="pub">')[1:]
    def pills(prefix):
        c = next(c for c in cards if find_all(c, "h3")[0].text.startswith(prefix))
        return [a.text for a in find_all(c, "a", "pill")]
    assert pills("Phase Concentration") == ["Paper", "Supp", "Code"]
    assert pills("DINOde") == ["arXiv", "Code"]


def test_equal_note(site, tmp_path_factory):
    assert "* equal contribution" in page(site, "publications")
    # no author has "*": build a copy of the content with every "*" removed
    tmp = tmp_path_factory.mktemp("plain")
    for n in ("content", "media", "public", "static", "templates"):
        shutil.copytree(REPO / n, tmp / n)
    p = tmp / "content/publications.yaml"
    data = yaml.safe_load(p.read_text(encoding="utf-8"))
    for d in data:
        d["authors"] = [a.rstrip("*") for a in d["authors"]]
    p.write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")
    build_site(tmp, tmp / "o", pages_root=tmp / "empty")
    assert "equal contribution" not in page(tmp / "o", "publications")


def test_external_targets(site):
    for name in ("publications", "cv"):
        html = page(site, name)
        for a in find_all(html, "a"):
            if a.attrs.get("href", "").startswith("http"):
                assert a.attrs.get("target") == "_blank" and a.attrs.get("rel") == "noopener", a.attrs


def test_cv_sections_and_pdf(site):
    html = page(site, "cv")
    assert [h.text for h in find_all(html, "h2")] == [
        "Research interests", "Education", "Research experience", "Publications",
        "Honors & awards", "Academic service", "Languages"]
    assert find_all(html, "a", "btn")[0].attrs["href"] == "/assets/docs/HoyongKwon_KAIST_Robotics_CV.pdf"
    assert "GPA 3.96 / 4.3" in html
    # entries with an empty detail draw no detail line: 3 education + 3 experience
    assert len(find_all(html, "span", "detail")) == 6


def test_cv_order(tmp_content_site):
    # preprints first, then year newest first; within a year, publications.yaml order
    old = {"id": "old", "title": "An Older Paper", "authors": ["Hoyong Kwon"], "status": "published",
           "venue": "CVPR 2023", "year": 2023, "thumbnail": "media/thumbs/mdm.png",
           "links": {"paper": "https://example.org/old.pdf"}}
    new = {**old, "id": "new", "title": "A Newer Paper", "venue": "CVPR 2027", "year": 2027,
           "links": {"paper": "https://example.org/new.pdf"}}
    html = page(tmp_content_site(extra_papers=[old, PREPRINT, new]), "cv")
    listed = [a.text for a in find_all(html.split('<ul class="compact">', 1)[1].split("</ul>", 1)[0], "a")]
    real = yaml.safe_load((REPO / "content/publications.yaml").read_text(encoding="utf-8"))
    real_pre = [p["title"] for p in real if p["status"] == "preprint"]
    by_year = [p["title"] for p in sorted((p for p in real if p["status"] != "preprint"),
                                          key=lambda p: -p["year"])]   # sorted() is stable
    assert listed == [*real_pre, PREPRINT["title"], "A Newer Paper", *by_year, "An Older Paper"]


def test_cv_preprint_badge(tmp_content_site):
    html = page(tmp_content_site(extra_papers=[PREPRINT]), "cv")
    items = html.split('<ul class="compact">', 1)[1].split("</ul>", 1)[0].split("<li>")[1:]
    hit = next(i for i in items if "A Made-Up Preprint" in i)
    assert [b.text for b in find_all(hit, "span", "venue")] == ["Preprint"]


def test_ditta_card_opens_its_project_page(site):
    html = page(site, "publications")
    title = "Bootstrapping Video Semantic Segmentation Model via Distillation-assisted Test-Time Adaptation"
    anchors = [a for a in find_all(html, "a") if a.text == title]
    assert anchors and all(a.attrs["href"] == "https://ditta-cvpr26.github.io/" for a in anchors)
