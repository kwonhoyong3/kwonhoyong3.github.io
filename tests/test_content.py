import pytest

from conftest import REPO
from hk.content import ContentError, inline_markup, load_content, short_name


def test_loads_repo_content():
    c = load_content(REPO)
    assert c.profile.name == "Hoyong Kwon" and c.profile.name_ko == "권호용"
    assert [p.id for p in c.papers] == ["chabi", "scene-decide", "pipo", "dinode", "mdm", "ditta", "dctta", "pcss", "dig", "cti"]
    assert [p.id for p in c.papers if p.selected] == ["dinode", "mdm", "pcss"]
    assert c.news[0].date == "2026-12" and len(c.news) == 6


def test_author_flags():
    a = next(p for p in load_content(REPO).papers if p.id == "dinode").authors
    assert [(x.name, x.equal, x.me) for x in a] == [("Sung-Hoon Yoon", True, False), ("Hoyong Kwon", True, True),
                                                     ("Changgyoon Oh", True, False), ("Kuk-Jin Yoon", False, False)]


def test_inline_markup_escapes_and_links():
    assert inline_markup('<i>x</i> **b** [t](https://e.com) [h](/cv/)') == (
        '&lt;i&gt;x&lt;/i&gt; <b>b</b> <a href="https://e.com" target="_blank" rel="noopener">t</a> <a href="/cv/">h</a>')


def test_short_name():
    assert short_name("Sung-Hoon Yoon") == "S.-H. Yoon" and short_name("Hoyong Kwon") == "H. Kwon"
    assert short_name("Plato") == "Plato"   # a one-word name stays as it is


def test_one_word_author_builds(tmp_content):
    root, patch_paper = tmp_content
    patch_paper(0, authors=["Hoyong Kwon", "Plato"])
    assert [a.name for a in load_content(root).papers[0].authors] == ["Hoyong Kwon", "Plato"]


def test_preprint_may_name_its_project_page(tmp_content):
    """A preprint may name its public project page (repo + external); venue, thumbnail, tldr and selected stay
    forbidden."""
    root, patch_paper = tmp_content
    patch_paper(0, status="preprint", venue="", year=None, thumbnail="", selected=False,
                links={"arxiv": "https://arxiv.org/abs/1"}, repo="Zz", external="https://zz.example.org/")
    patch_paper(3, selected=True)
    p = load_content(root).papers[0]
    assert (p.status, p.repo, p.external) == ("preprint", "Zz", "https://zz.example.org/")


def test_preprint_may_list_title_and_authors_only(tmp_content):
    """A preprint may carry no links at all: its card shows the title, the authors and the year."""
    root, patch_paper = tmp_content
    patch_paper(0, status="preprint", venue="", year=2026, thumbnail="", selected=False, links={})
    patch_paper(3, selected=True)
    p = load_content(root).papers[0]
    assert (p.status, p.year, p.links) == ("preprint", 2026, {})


def test_proceeding_link(tmp_content):
    root, patch_paper = tmp_content
    patch_paper(0, links={"paper": "https://example.org/p.pdf", "proceeding": "https://link.springer.com/chapter/1"})
    assert load_content(root).papers[0].links == {"paper": "https://example.org/p.pdf",
                                                  "proceeding": "https://link.springer.com/chapter/1"}


def test_null_link_hides_that_button(tmp_content):
    """links.<key>: null means no button for that link, even when the live project page has one."""
    root, patch_paper = tmp_content
    patch_paper(0, links={"paper": None, "arxiv": "https://arxiv.org/abs/1"})
    p = load_content(root).papers[0]
    assert p.links == {"arxiv": "https://arxiv.org/abs/1"} and p.hidden == ("paper",)


def test_tmp_content_is_valid(tmp_content):
    root, _ = tmp_content
    assert len(load_content(root).papers) == 4


@pytest.mark.parametrize("patch, msg", [
    ({"status": "preprint", "venue": "", "links": {"arxiv": "https://example.org/abs/1"}}, r"preprint.*arxiv"),
    ({"status": "preprint", "links": {"arxiv": "https://arxiv.org/abs/1"}}, r"preprint.*venue"),
    ({"status": "preprint", "venue": "", "links": {"arxiv": "https://arxiv.org/abs/1"}, "thumbnail": "media/thumbs/t.png"},
     r"preprint.*thumbnail"),
    ({"status": "preprint", "venue": "", "links": {"arxiv": "https://arxiv.org/abs/1"}, "thumbnail": "", "selected": True},
     r"preprint.*selected"),
    ({"links": {"slides": "x"}}, r"unknown link key 'slides'"),
    ({"venue": ""}, r"published.*venue"),
    ({"year": None}, r"published.*year"),
    ({"authors": ["A", "B"]}, r"exactly one author"),
    ({"thumbnail": "media/thumbs/missing.png"}, r"thumbnail.*not found"),
    ({"year": "2026"}, r"'year' must be a whole number"),
    ({"year": True}, r"'year' must be a whole number"),
    ({"selected": "yes"}, r"'selected' must be true or false"),
    ({"links": ["https://arxiv.org/abs/1"]}, r"'links' must be a mapping"),
    ({"links": {"code": "github.com/x/y"}}, r"links\.code must be an absolute http\(s\) URL"),
    ({"links": {"paper": "/paper.pdf"}}, r"links\.paper must be an absolute http\(s\) URL"),
    ({"links": {"arxiv": ""}}, r"links\.arxiv must be an absolute http\(s\) URL"),
    ({"authors": "Hoyong Kwon"}, r"'authors' must be a list of names"),
    ({"authors": ["Hoyong Kwon", 7]}, r"author 7 is not a name"),
    ({"authors": ["Hoyong Kwon", " *"]}, r"author ' \*' is not a name"),
])
def test_paper_rules(tmp_content, patch, msg):
    root, patch_paper = tmp_content
    patch_paper(0, **patch)
    with pytest.raises(ContentError, match=msg):
        load_content(root)


def test_news_date_format(tmp_content):
    root, patch_paper = tmp_content
    patch_paper.file("news.yaml", lambda d: d[0].update(date="2026.10"))
    with pytest.raises(ContentError, match=r"news.yaml: 0: date"):
        load_content(root)


def test_news_sorted_descending(tmp_content):
    root, patch_paper = tmp_content
    patch_paper.file("news.yaml", lambda d: d.append({"date": "2027-01", "text": "newer"}))
    assert [n.date for n in load_content(root).news] == ["2027-01", "2026-10"]


def test_selected_count(tmp_content):
    root, patch_paper = tmp_content
    patch_paper(2, selected=False)
    with pytest.raises(ContentError, match=r"selected"):
        load_content(root)


def test_cv_pdf_must_exist(tmp_content):
    root, patch_paper = tmp_content
    patch_paper.file("cv.yaml", lambda d: d.update(pdf="/assets/docs/nope.pdf"))
    with pytest.raises(ContentError, match=r"cv.yaml: pdf"):
        load_content(root)


def test_project_pages_are_hosted_here():
    """Every paper with a project page of ours (repo) is served from /<Repo>/ on this site."""
    papers = [p for p in load_content(REPO).papers if p.repo]
    assert {p.repo for p in papers} == {"PIPO", "DINOde", "DiTTA", "DCTTA", "PCSS", "DiG", "CTI"}
    assert not any(p.external or p.page_off for p in papers)
