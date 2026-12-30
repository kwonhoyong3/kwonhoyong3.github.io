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
    assert [h.text for h in find_all(html, "h2")] == ["Preprints", "2027", "2026", "2025", "2024"]
    assert find_all(html, "h1")[0].text == "Publications"


def test_preprints_first_and_minimal(tmp_content_site):
    html = page(tmp_content_site(extra_papers=[PREPRINT]), "publications")
    heads = [h.text for h in find_all(html, "h2")]
    assert heads == ["Preprints", "2027", "2026", "2025", "2024"]
    group = html.split('<section class="year">', 2)[1]
    assert "<img" not in group and 'class="venue"' not in group
    card = next(c for c in group.split('<article class="pub')[1:] if PREPRINT["title"] in c)
    assert "Preprint" in [b.text for b in find_all(card, "span", "badge")]
    assert find_all(card, "a")[0].attrs["href"] == "https://arxiv.org/abs/2601.00001"
    assert [a.text for a in find_all(card, "a", "res")] == ["arXiv"]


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
    assert "arXiv" in [a.text for a in find_all(card, "a", "res")]


def _card(html, title):
    return next(c for c in html.split('<article class="pub')[1:] if title in c)


def _cv_item(html, title):
    items = html.split('<ul class="compact">', 1)[1].split("</ul>", 1)[0].split("<li>")[1:]
    return next(i for i in items if title in i)


def test_preprint_shows_its_year(tmp_content_site):
    out = tmp_content_site(extra_papers=[{**PREPRINT, "year": 2026}])
    card = _card(page(out, "publications"), PREPRINT["title"])
    assert [b.text for b in find_all(card, "span", "badge")] == ["Preprint 2026"]
    assert [b.text for b in find_all(_cv_item(page(out, "cv"), PREPRINT["title"]), "span", "venue")] == ["Preprint 2026"]


def test_title_only_preprint(tmp_content_site):
    """A preprint without links shows its title, authors and year; nothing on it is a link and it does not light up
    on hover as if it opened something."""
    bare = {**PREPRINT, "id": "bare", "title": "A Made-Up Preprint Without Links", "year": 2026, "links": {}}
    out = tmp_content_site(extra_papers=[bare])
    card = _card(page(out, "publications"), bare["title"])
    assert "pub-static" in card.split(">", 1)[0]
    assert find_all(card, "a") == [] and find_all(card, "h3")[0].text == bare["title"]
    assert find_all(card, "span", "go") == [] and "Some One" in find_all(card, "p", "authors")[0].text
    item = _cv_item(page(out, "cv"), bare["title"])
    assert find_all(item, "a") == [] and [t.text for t in find_all(item, "span", "t")] == [bare["title"]]


def test_proceeding_pill(tmp_content_site):
    paper = {"id": "pp", "title": "A Made-Up Proceedings Paper", "authors": ["Hoyong Kwon"], "status": "published",
             "venue": "ECCV 2024", "year": 2024, "thumbnail": "media/thumbs/pcss.png",
             "links": {"paper": "https://example.org/p.pdf", "proceeding": "https://link.springer.com/chapter/1",
                       "supp": "https://example.org/s.pdf", "code": "https://github.com/x/y"}}
    card = _card(page(tmp_content_site(extra_papers=[paper]), "publications"), paper["title"])
    assert [a.text for a in find_all(card, "a", "res")] == ["Paper", "Proceeding", "Supp", "Code"]


def test_link_pills(site):
    html = page(site, "publications")
    cards = html.split('<article class="pub">')[1:]
    def pills(prefix):
        c = next(c for c in cards if find_all(c, "h3")[0].text.startswith(prefix))
        return [a.text for a in find_all(c, "a", "res")]
    assert pills("Phase Concentration") == ["Paper", "Proceeding", "Supp", "Code"]
    assert pills("Diffusion-Guided") == ["Paper", "Proceeding", "Supp", "Code"]
    assert pills("DINOde") == ["Proceeding", "arXiv", "Code"]
    assert pills("Multimodal Distribution") == ["Paper", "Supp", "arXiv", "Code", "Project page"]


def test_topics_stay_whole(site):
    html = page(site, "cv")
    assert "semi / weakly / self-supervised learning," in [s.text for s in find_all(html, "span", "keep")]


def test_real_preprints_show_their_year(site):
    group = page(site, "publications").split('<section class="year">', 2)[1]
    assert [b.text for b in find_all(group, "span", "badge")] == ["Preprint 2026"]
    chabi = _card(group, "CHABI: ")
    assert find_all(chabi, "a") == [] and "pub-static" in chabi.split(">", 1)[0]


def test_real_order(site):
    """CHABI, then Let the Scene Decide, then PIPO (on arXiv, so listed under its year), on both pages."""
    for name in ("publications", "cv"):
        html = page(site, name)
        at = [html.index(t) for t in ("CHABI: ", "Let the Scene Decide", "Partially Observable", "DINOde: ")]
        assert at == sorted(at), name


def test_pages_that_are_off_are_not_linked(site):
    off = [p["external"] for p in yaml.safe_load((REPO / "content/publications.yaml").read_text(encoding="utf-8"))
           if p.get("page_off")]
    for name in (".", "publications", "cv"):
        html = page(site, name)
        assert not [u for u in off if u in html], name


def test_cv_links_to_papers(site):
    """While the project pages are off, the CV opens the papers; MDM's page is up, so it opens that."""
    ul = page(site, "cv").split('<ul class="compact">', 1)[1].split("</ul>", 1)[0]
    hrefs = [a.attrs["href"] for a in find_all(ul, "a")]
    assert len(hrefs) == 8 and "https://andyj1.github.io/mdm/" in hrefs
    hrefs.remove("https://andyj1.github.io/mdm/")
    assert all(h.startswith("https://arxiv.org/abs/") or h.endswith(".pdf") for h in hrefs), hrefs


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
    new = {**old, "id": "new", "title": "A Newer Paper", "venue": "CVPR 2028", "year": 2028,
           "links": {"paper": "https://example.org/new.pdf"}}
    html = page(tmp_content_site(extra_papers=[old, PREPRINT, new]), "cv")
    ul = html.split('<ul class="compact">', 1)[1].split("</ul>", 1)[0]
    # an entry's title is its link, or plain text (span.t) for a paper without links
    listed = [(find_all(li, "a") or find_all(li, "span", "t"))[0].text for li in ul.split("<li>")[1:]]
    real = yaml.safe_load((REPO / "content/publications.yaml").read_text(encoding="utf-8"))
    real_pre = [p["title"] for p in real if p["status"] == "preprint" and "arxiv" not in p.get("links", {})]
    by_year = [p["title"] for p in sorted((p for p in real if p["title"] not in real_pre),
                                          key=lambda p: -p["year"])]   # sorted() is stable
    assert listed == [*real_pre, PREPRINT["title"], "A Newer Paper", *by_year, "An Older Paper"]


def test_cv_preprint_badge(tmp_content_site):
    html = page(tmp_content_site(extra_papers=[PREPRINT]), "cv")
    items = html.split('<ul class="compact">', 1)[1].split("</ul>", 1)[0].split("<li>")[1:]
    hit = next(i for i in items if "A Made-Up Preprint" in i)
    assert [b.text for b in find_all(hit, "span", "venue")] == ["Preprint"]


def test_ditta_card_opens_its_paper_while_its_page_is_off(site):
    html = page(site, "publications")
    title = "Bootstrapping Video Semantic Segmentation Model via Distillation-assisted Test-Time Adaptation"
    anchors = [a for a in find_all(html, "a") if a.text == title]
    assert anchors and all(a.attrs["href"] == "https://arxiv.org/abs/2604.10950" for a in anchors)


def test_lab_links(site):
    """The lab is linked once in the Home intro and in the CV's Ph.D. and M.S. entries."""
    home = (site / "index.html").read_text(encoding="utf-8")
    role = find_all(home, "p", "role")[0]
    assert role.text == "Ph.D. candidate, KAIST Robotics Program"
    lab = '<a href="https://vi.kaist.ac.kr" target="_blank" rel="noopener">Visual Intelligence Lab (VILab)</a>'
    assert home.count("vi.kaist.ac.kr") == 1 and home.count('rel="noopener">VILab</a>, KAIST') == 1 and page(site, "cv").count(lab) == 2


def test_advisor_links(site):
    """The advisor's name links to their Google Scholar profile wherever the lab is linked."""
    def hrefs(html):
        return [a.attrs["href"] for a in find_all(html, "a") if a.text == "Kuk-Jin Yoon"]
    url = "https://scholar.google.co.kr/citations?user=1NvBj_gAAAAJ&hl=en"
    assert hrefs((site / "index.html").read_text(encoding="utf-8")) == [url]
    assert hrefs(page(site, "cv")) == [url] * 2
