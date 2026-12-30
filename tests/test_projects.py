import json

import pytest

from hk.content import ContentError, load_content
from hk.projects import (PrivacyError, PrivateNames, forbidden_names, preview_drafts, project_mismatches,
                         read_private_names, read_project, refresh_private_names, resolve_cards)


def make_project(pages_root, repo, thumb=True, **fields):
    d = pages_root / repo / repo
    d.mkdir(parents=True, exist_ok=True)
    data = {"schema": 1, "title": "Paper 0", "short": repo, "authors": [{"name": "Hoyong Kwon"}],
            "venue": "CVPR 2026", "year": 2026, "tldr": "", "thumbnail": "thumb.png",
            "links": {}, "public": True}
    data.update(fields)
    (d / "project.json").write_text(json.dumps(data), encoding="utf-8")
    if thumb:
        (d / "thumb.png").write_bytes(b"x")
    return d


def prep(tmp_content, tmp_path, index=0, **fields):
    root, patch = tmp_content
    patch(index, repo="DINOde", **fields)
    return load_content(root), tmp_path / "pages"


def card(content, pages_root, i=0):
    return resolve_cards(content, pages_root)[i]


def test_live_project_links_to_repo_path(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path)
    make_project(pr, "DINOde")
    c = card(content, pr)
    assert c.href == "/DINOde/" and c.dest == "Project page →" and not c.external


def test_not_live_falls_back_to_arxiv(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path)
    make_project(pr, "DINOde", public=False)
    c = card(content, pr)
    assert c.href == content.papers[0].links["arxiv"] and c.dest == "Paper ↗" and c.external


def test_missing_repo_folder_falls_back(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path)
    pr.mkdir()
    assert read_project(pr, "DINOde") is None
    assert card(content, pr).dest == "Paper ↗"


def test_flipping_public_switches_card(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path)
    make_project(pr, "DINOde", public=False)
    assert card(content, pr).href != "/DINOde/"
    make_project(pr, "DINOde", public=True)
    assert card(content, pr).href == "/DINOde/"


def test_external_project_page(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path, external="https://andyj1.github.io/mdm/")
    c = card(content, pr)
    assert (c.href, c.dest, c.external) == ("https://andyj1.github.io/mdm/", "Project page ↗", True)


def test_page_off_opens_the_paper(tmp_content, tmp_path):
    """page_off: the card opens the paper but keeps the page's thumbnail."""
    for external in ("", "https://zz.example.org/"):
        content, pr = prep(tmp_content, tmp_path, external=external, page_off=True)
        folder = make_project(pr, "DINOde")
        c = card(content, pr)
        assert c.href == content.papers[0].links["arxiv"]
        assert c.dest == "Paper ↗" and c.external and c.thumbnail == folder / "thumb.png"
        content, pr = prep(tmp_content, tmp_path, external=external, page_off=False)
        assert card(content, pr).dest.startswith("Project page")


def test_preprint_card(tmp_content, tmp_path):
    root, patch = tmp_content
    patch(0, status="preprint", venue="", year=None, thumbnail="", selected=False, repo="")
    patch(3, selected=True)
    content = load_content(root)
    c = card(content, tmp_path / "pages")
    assert c.href == "https://arxiv.org/abs/1" and c.thumbnail is None
    assert c.dest == "arXiv ↗" and c.external


def test_preprint_with_its_project_page(tmp_content, tmp_path):
    """A preprint whose project page is public (repo + external): the card opens that page, takes its thumbnail and
    links and keeps the arXiv link; the title must still match, the venue is not compared (a preprint has none)."""
    root, patch = tmp_content
    patch(0, status="preprint", venue="", year=None, thumbnail="", selected=False, repo="Zz",
          external="https://zz.example.org/")
    patch(3, selected=True)
    content = load_content(root)
    pr = tmp_path / "pages"
    make_project(pr, "Zz", venue="arXiv 2026", links={"paper": "https://arxiv.org/pdf/1"})
    c = card(content, pr)
    assert (c.href, c.dest, c.external) == ("https://zz.example.org/", "Project page ↗", True)
    assert c.thumbnail == pr / "Zz/Zz/thumb.png"
    assert (c.links["arxiv"], c.links["paper"]) == ("https://arxiv.org/abs/1", "https://arxiv.org/pdf/1")
    assert project_mismatches(content, pr) == []
    make_project(pr, "Zz", title="Another Title", venue="arXiv 2026")
    assert project_mismatches(content, pr) == ["p0: title differs from Zz/project.json"]


def test_null_link_hides_the_project_pages_link(tmp_content, tmp_path):
    """A link set to null in publications.yaml stays off the card even when the live project page has it."""
    content, pr = prep(tmp_content, tmp_path, links={"paper": None, "arxiv": "https://arxiv.org/abs/1"})
    make_project(pr, "DINOde", links={"paper": "https://example.org/p.pdf", "code": "https://github.com/x/y"})
    assert card(content, pr).links == {"arxiv": "https://arxiv.org/abs/1", "code": "https://github.com/x/y"}


def test_preprint_without_links_opens_nothing(tmp_content, tmp_path):
    root, patch = tmp_content
    patch(0, status="preprint", venue="", year=2026, thumbnail="", selected=False, repo="", links={})
    patch(3, selected=True)
    c = card(load_content(root), tmp_path / "pages")
    assert (c.href, c.dest, c.external, c.links, c.thumbnail) == ("", "", False, {}, None)


def test_accepted_paper_with_nothing_public_opens_nothing(tmp_content, tmp_path):
    root, patch = tmp_content
    patch(0, status="published", thumbnail="", selected=False, repo="", links={})
    patch(3, selected=True)
    c = card(load_content(root), tmp_path / "pages")
    assert (c.href, c.dest, c.external, c.links, c.thumbnail) == ("", "", False, {}, None)
    patch(0, links={"arxiv": "https://arxiv.org/abs/1"})
    with pytest.raises(ContentError, match="no thumbnail"):
        resolve_cards(load_content(root), tmp_path / "pages")


def test_no_destination_is_an_error(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path, id="dinode", links={})
    with pytest.raises(ContentError, match="dinode: no destination"):
        resolve_cards(content, pr)


def test_no_thumbnail_is_an_error(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path, thumbnail="")
    with pytest.raises(ContentError, match="no thumbnail"):
        resolve_cards(content, pr)


def test_preview_drafts_reads_under_review(tmp_path):
    make_project(tmp_path, "Secret", title="Secret Title", venue="Under review", year=2026,
                 authors=[{"name": "Hoyong Kwon"}, {"name": "A B"}])
    make_project(tmp_path, "Done", venue="CVPR 2026")
    drafts = preview_drafts(tmp_path, set())
    assert [d.title for d in drafts] == ["Secret Title"]
    d = drafts[0]
    assert d.status == "draft" and [a.me for a in d.authors] == [True, False]
    assert d.thumbnail == tmp_path / "Secret/Secret/thumb.png" and not d.selected
    assert preview_drafts(tmp_path, {"Secret Title"}) == ()


def test_forbidden_names_requires_file(tmp_content, tmp_path):
    content = load_content(tmp_content[0])
    with pytest.raises(PrivacyError, match=r"phone.*'pii:'"):
        forbidden_names(tmp_path / "repo", content)


def test_forbidden_names_drop_listed_titles(tmp_content, tmp_path):
    root, patch = tmp_content
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / ".private-names").write_text("# c\n\nXYZ\n  Keep Me \npii: 555-0100\n", encoding="utf-8")
    assert forbidden_names(repo, load_content(root)) == PrivateNames(("XYZ", "Keep Me"), ("555-0100",))
    patch(0, title="xyz: A Paper 555-0100")
    assert forbidden_names(repo, load_content(root)) == PrivateNames(("Keep Me",), ("555-0100",))  # PII is kept


def test_private_names_pii_prefix(tmp_path):
    (tmp_path / ".private-names").write_text("Secret Title\npii:555-0100\n# pii:comment\npii:\nXYZ\n", encoding="utf-8")
    found = read_private_names(tmp_path)
    assert (found.names, found.pii, found.all) == (("Secret Title", "XYZ"), ("555-0100",),
                                                   ("Secret Title", "XYZ", "555-0100"))


def test_refresh_private_names_appends_missing(tmp_path):
    pr, repo = tmp_path / "pages", tmp_path / "repo"
    repo.mkdir()
    make_project(pr, "Secret", title="Secret Title", short="XYZ", venue="Under review")
    (repo / ".private-names").write_text("# c\nsecret title\npii:555-0100\n", encoding="utf-8")
    assert refresh_private_names(repo, pr) == ["XYZ"]
    assert refresh_private_names(repo, pr) == []
    assert (repo / ".private-names").read_text().splitlines() == ["# c", "secret title", "pii:555-0100", "XYZ"]


def test_live_project_links_and_thumbnail_win(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path)
    make_project(pr, "DINOde", links={"code": "https://github.com/x/y", "arxiv": ""})
    c = card(content, pr)
    assert c.links["code"] == "https://github.com/x/y"
    assert c.links["arxiv"] == "https://arxiv.org/abs/1"
    assert c.thumbnail == pr / "DINOde/DINOde/thumb.png"
    assert c.thumbnail != content.papers[0].thumbnail


def test_non_live_project_overlay_is_ignored(tmp_content, tmp_path):
    # until its page is public, publications.yaml is the card's source: no project thumbnail or links
    content, pr = prep(tmp_content, tmp_path)
    make_project(pr, "DINOde", public=False, links={"code": "https://github.com/x/y", "arxiv": "https://arxiv.org/abs/9"})
    c = card(content, pr)
    assert c.thumbnail == content.papers[0].thumbnail
    assert c.links == content.papers[0].links == {"arxiv": "https://arxiv.org/abs/1"}
    assert c.href == "https://arxiv.org/abs/1"


def test_live_overlay_takes_only_known_keys_and_web_urls(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path)
    make_project(pr, "DINOde", links={"code": "https://github.com/x/y", "arxiv": "http://arxiv.org/abs/2",
                                      "models": "https://huggingface.co/x", "video": "javascript:alert(1)",
                                      "paper": "/paper.pdf", "supp": "https://example.org/s.pdf"})
    assert card(content, pr).links == {"arxiv": "http://arxiv.org/abs/2", "code": "https://github.com/x/y"}


def test_project_mismatch_reported(tmp_content, tmp_path):
    content, pr = prep(tmp_content, tmp_path)
    make_project(pr, "DINOde", title="Other Title")
    assert project_mismatches(content, pr) == ["p0: title differs from DINOde/project.json"]
    make_project(pr, "DINOde", venue="ICCV 2025", public=False)   # checked whether the page is live or not
    assert project_mismatches(content, pr) == ["p0: venue differs from DINOde/project.json"]


def test_invalid_project_json_is_an_error(tmp_path):
    d = make_project(tmp_path, "Broken")
    (d / "project.json").write_text('{\n"a": 1,\n oops}', encoding="utf-8")
    with pytest.raises(ContentError, match=r"Broken/project.json: invalid JSON \(line 3\)"):
        read_project(tmp_path, "Broken")


def test_non_object_project_json_is_an_error(tmp_path):
    d = make_project(tmp_path, "Broken")
    (d / "project.json").write_text("[1, 2]", encoding="utf-8")
    with pytest.raises(ContentError, match="Broken/project.json: top level must be an object"):
        read_project(tmp_path, "Broken")


def test_invalid_under_review_project_is_not_skipped(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    d = make_project(tmp_path / "pages", "Secret", venue="Under review")
    (d / "project.json").write_text("{not json", encoding="utf-8")
    with pytest.raises(ContentError, match="Secret/project.json"):
        refresh_private_names(repo, tmp_path / "pages")
    with pytest.raises(ContentError, match="Secret/project.json"):
        preview_drafts(tmp_path / "pages", set())
