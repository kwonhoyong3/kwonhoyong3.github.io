import pytest

from hk.content import ContentError, load_content
from hk.pages import copy_page, hosted_repos, site_html
from hk.projects import resolve_cards
from test_projects import make_project

OG = '<meta property="og:image" content="{}media/thumbnail.jpg">'


def page(pages_root, repo="Zz", head=OG.format("https://old.example.org/")):
    d = make_project(pages_root, repo)
    for rel in ("media/thumbnail.jpg", "js/a.js", "js/tests/a.test.mjs", "tools/check_page.py", "README.md",
                "licenses/README.md", "kit/kit.css", "kit/demo.html", ".git/config", ".nojekyll"):
        (d / rel).parent.mkdir(parents=True, exist_ok=True)
        (d / rel).write_text("x", encoding="utf-8")
    (d / "index.html").write_text(f"<head>\n  {head}\n  <title>t</title></head>", encoding="utf-8")
    return d


def test_copies_only_what_visitors_need(tmp_path):
    page(tmp_path / "pages")
    copy_page(tmp_path / "pages", "Zz", tmp_path / "out", "https://me.example.org/")
    out = tmp_path / "out/Zz"
    assert sorted(p.relative_to(out).as_posix() for p in out.rglob("*") if p.is_file()) == [
        "index.html", "js/a.js", "kit/kit.css", "licenses/README.md", "media/thumbnail.jpg", "thumb.png"]


@pytest.mark.parametrize("head", [OG.format("https://old.example.org/"),
                                  "<!-- once public: " + OG.format("https://USER.example.org/REPO/") + " -->"])
def test_og_image_points_at_this_site(tmp_path, head):
    page(tmp_path / "pages", head=head)
    copy_page(tmp_path / "pages", "Zz", tmp_path / "out", "https://me.example.org/")
    html = (tmp_path / "out/Zz/index.html").read_text(encoding="utf-8")
    assert html == f"<head>\n  {OG.format('https://me.example.org/Zz/')}\n  <title>t</title></head>"


def test_page_without_index_is_an_error(tmp_path):
    make_project(tmp_path / "pages", "Zz")
    with pytest.raises(ContentError, match="no index.html"):
        copy_page(tmp_path / "pages", "Zz", tmp_path / "out", "https://me.example.org")


def test_hosted_repos(tmp_content, tmp_path):
    root, patch = tmp_content
    patch(0, repo="Aa")
    patch(1, repo="Bb", external="https://zz.example.org/")
    patch(2, repo="Cc", page_off=True)
    patch(3, repo="Dd", status="preprint", venue="", thumbnail="")
    pr = tmp_path / "pages"
    for repo in ("Aa", "Bb", "Cc", "Dd"):
        make_project(pr, repo)
    assert hosted_repos(resolve_cards(load_content(root), pr)) == ["Aa", "Dd"]


def test_site_html_leaves_out_hosted_pages(tmp_path):
    for rel in ("index.html", "cv/index.html", "Zz/index.html"):
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / rel).write_text("", encoding="utf-8")
    assert [p.relative_to(tmp_path).as_posix() for p in site_html(tmp_path, ["Zz"])] == ["cv/index.html", "index.html"]
