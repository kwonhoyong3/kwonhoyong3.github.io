import json

import pytest
import yaml

from hk.render import build_site
from htmlq import find_all
from conftest import REPO


def home(site):
    return (site / "index.html").read_text(encoding="utf-8")


def profile():
    return yaml.safe_load((REPO / "content/profile.yaml").read_text(encoding="utf-8"))


def test_home_profile_and_links(site):
    html, p = home(site), profile()
    assert find_all(html, "h1")[0].text == "Hoyong Kwon 권호용"   # extracted text keeps a space
    ko = find_all(html, "span", "ko")[0]
    assert ko.text.strip() == "권호용" and ko.attrs["lang"] == "ko"
    btn = find_all(html, "button", "theme-btn")[0]
    assert btn.attrs["aria-pressed"] == "false" and btn.attrs["aria-label"] == "Dark mode"
    block = html.split('<ul class="links"', 1)[1].split("</ul>", 1)[0]
    hrefs = [a.attrs["href"] for a in find_all(block, "a")]
    assert hrefs == [l["url"] for l in p["links"]]


def test_selected_cards(site):
    html = home(site)
    cards = find_all(html, "article", "card")
    assert len(cards) == 3
    titles = [h.text for h in find_all(html, "h3")]
    assert [t.split(":")[0] for t in titles] == ["DINOde", "Multimodal Distribution Matching for Vision-Language Dataset Distillation", "Phase Concentration and Shortcut Suppression for Weakly Supervised Semantic Segmentation"]
    anchors = [a for a in find_all(html, "a") if a.text in titles]
    assert [a.attrs["href"] for a in anchors] == [
        "https://arxiv.org/abs/2607.21371", "https://andyj1.github.io/mdm/",
        "https://www.ecva.net/papers/eccv_2024/papers_ECCV/papers/04729.pdf"]
    assert all(a.attrs["target"] == "_blank" and a.attrs["rel"] == "noopener" for a in anchors)
    thumbs = [i for i in find_all(html, "img") if i.attrs.get("alt") == ""]
    assert len(thumbs) == 3 and all(i.attrs["loading"] == "lazy" for i in thumbs)
    assert [v.text for v in find_all(html, "span", "venue")] == ["ECCV 2026", "CVPR 2026", "ECCV 2024"]
    assert "<b>H. Kwon*</b>" in html and "S.-H. Yoon*" in html
    assert find_all(html, "a", "more")[0].attrs["href"] == "/publications/"


def test_news_more(tmp_content_site):
    out = tmp_content_site(news=[{"date": f"2026-0{i}", "text": f"item {i}"} for i in range(1, 8)])
    html = (out / "index.html").read_text(encoding="utf-8")
    head, rest = html.split("<details", 1)
    more = rest.split("</details>", 1)[0]
    assert len(find_all(head, "time")) == 5
    assert len(find_all(more, "time")) == 2
    assert find_all(more, "summary")[0].text == "More news"


def test_theme_script_before_style(site):
    html = home(site)
    assert html.index("hk-theme") < html.index("<style>")
    assert html.index("<style>") < html.index("/assets/js/site.js")


def test_avoid_marks(site):
    html = home(site)
    for tag, cls in (("p", "eyebrow"), ("h1", None), ("p", "role"), ("p", "lede"), ("ul", "links"), ("figure", "photo")):
        assert all("data-avoid" in n.attrs for n in find_all(html, tag, cls)) and find_all(html, tag, cls), (tag, cls)
    btn = find_all(html, "button", id="motionBtn")[0]
    assert "data-avoid" in btn.attrs and btn.attrs["aria-pressed"] == "false"
    assert find_all(html, "canvas", id="ego")[0].attrs["aria-hidden"] == "true"


def test_optional_about_status(tmp_content_site):
    plain = (tmp_content_site() / "index.html").read_text(encoding="utf-8")
    assert not find_all(plain, "p", "status") and not find_all(plain, "p", "about")
    out = tmp_content_site(profile={"about": "I like **vision**.", "status": "Open to internships"})
    html = (out / "index.html").read_text(encoding="utf-8")
    assert find_all(html, "p", "status")[0].text == "Open to internships"
    assert "<b>vision</b>" in html and "About" in [h.text for h in find_all(html, "h2", "label")]


def test_build_outputs_and_photo(site):
    assert (site / ".nojekyll").is_file() and (site / ".hk-build").is_file()
    assert (site / "assets/js/site.js").is_file() and (site / "assets/js/hero.js").is_file()
    img = find_all(home(site), "img", fetchpriority="high")[0]
    assert "270w" in img.attrs["srcset"] and img.attrs["sizes"] == "(max-width:760px) 128px, 270px"
    assert (site / img.attrs["src"].lstrip("/")).is_file()


def test_no_external_origins_and_json_ld(site):
    html = home(site)
    fetched = [n for n in find_all(html, "script") + find_all(html, "link") + find_all(html, "img")
               if n.attrs.get("rel") != "canonical"]
    for n in fetched:
        for k in ("src", "href", "srcset"):
            assert not n.attrs.get(k, "").startswith(("http:", "https:", "//")), n.attrs
    assert '"@type": "Person"' in html and '"alternateName": "권호용"' in html
    data, p = json.loads(find_all(html, "script", type="application/ld+json")[0].text), profile()
    assert (data["jobTitle"], data["affiliation"]["name"]) == (p["job_title"], p["affiliation"])


def test_json_ld_follows_profile(tmp_content_site):
    out = tmp_content_site(profile={"job_title": "Research Scientist", "affiliation": "Example Lab",
                                    "eyebrow": "Something Else · Elsewhere"})
    html = (out / "index.html").read_text(encoding="utf-8")
    data = json.loads(find_all(html, "script", type="application/ld+json")[0].text)
    assert (data["jobTitle"], data["affiliation"]["name"]) == ("Research Scientist", "Example Lab")


def test_out_guard(tmp_path):
    with pytest.raises(ValueError):
        build_site(REPO, REPO)
    with pytest.raises(ValueError):
        build_site(REPO, REPO / "content")
    with pytest.raises(ValueError):
        build_site(REPO, REPO.parent)


def _files(folder):
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in sorted(folder.rglob("*")) if p.is_file()}


def test_out_guard_refuses_page_repo(tmp_path):
    page = tmp_path / "Proj"   # shaped like a sibling page repo: .git/ and .nojekyll at its root
    (page / ".git").mkdir(parents=True)
    (page / ".git/HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
    (page / ".nojekyll").write_text("", encoding="utf-8")
    (page / "index.html").write_text("project page", encoding="utf-8")
    before = _files(page)
    for out in (page, page / "site"):   # the repo itself, and a folder inside its work tree
        with pytest.raises(ValueError, match="git"):
            build_site(REPO, out, pages_root=tmp_path / "empty")
    assert _files(page) == before and not (page / "site").exists()


def test_out_guard_needs_marker(tmp_path):
    out = tmp_path / "site"
    out.mkdir()
    (out / ".nojekyll").write_text("", encoding="utf-8")   # .nojekyll alone does not mark a previous build
    (out / "precious.txt").write_text("keep", encoding="utf-8")
    with pytest.raises(ValueError, match=r"no \.hk-build marker"):
        build_site(REPO, out, pages_root=tmp_path / "empty")
    assert (out / "precious.txt").read_text(encoding="utf-8") == "keep"
    (out / ".hk-build").write_text("", encoding="utf-8")
    build_site(REPO, out, pages_root=tmp_path / "empty")
    assert not (out / "precious.txt").exists() and (out / "index.html").is_file()
