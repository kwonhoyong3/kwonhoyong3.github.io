"""build.py on a git-initialised copy of the repo: staging, the --preview and --out guards, --check, the hook."""
import hashlib
import os
import shutil
import subprocess
import sys

import pytest

from conftest import REPO, text_pdf

SOURCES = ("content", "media", "public", "static", "templates", "hk", "githooks", "build.py", ".gitignore")
PRIVATE = "Secret Title\npii:555-0100\n"   # test-only private names for the copy


def run(root, *args, env=None):
    return subprocess.run([sys.executable, "-B", "build.py", "--pages-root", str(root.parent / "pages"), *args],
                          cwd=root, capture_output=True, text=True, env=env)


def snapshot(folder):
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(folder.rglob("*")) if p.is_file()}


def add_news(root, text):
    news = root / "content/news.yaml"
    news.write_text(news.read_text(encoding="utf-8") + f'- {{date: "2026-11", text: "{text}"}}\n', encoding="utf-8")


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    """The repo's sources copied to tmp, git-initialised, with a test-only .private-names, built once."""
    root = tmp_path_factory.mktemp("cli") / "repo"
    root.mkdir()
    for name in SOURCES:
        src = REPO / name
        if src.is_dir():
            shutil.copytree(src, root / name, ignore=shutil.ignore_patterns("__pycache__"))
        else:
            shutil.copy2(src, root / name)
    if (REPO / ".cache/fonts").is_dir():   # reuse the decoded font: decoding the WOFF2 again takes ~15 s
        shutil.copytree(REPO / ".cache/fonts", root / ".cache/fonts")
    (root / ".private-names").write_text(PRIVATE, encoding="utf-8")
    (root.parent / "pages").mkdir()
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    subprocess.run(["git", "add", "-A"], cwd=root, check=True)
    r = run(root)
    assert r.returncode == 0, r.stdout + r.stderr
    return root


@pytest.fixture
def repo(built, tmp_path):
    """A private copy of `built` for one test."""
    root = tmp_path / "repo"
    shutil.copytree(built, root, symlinks=True)
    (tmp_path / "pages").mkdir()
    return root


def test_build_marks_docs_and_removes_staging(built):
    assert (built / "docs/.hk-build").is_file() and (built / "docs/index.html").is_file()
    assert not (built / ".build-staging").exists() and not (built / ".build-old").exists()


def test_failed_build_leaves_docs_untouched(repo):
    before = snapshot(repo / "docs")
    add_news(repo, "Secret Title is out")
    r = run(repo)
    assert r.returncode == 1 and "private: index.html" in r.stdout, r.stdout + r.stderr
    assert snapshot(repo / "docs") == before
    assert not (repo / ".build-staging").exists()


def test_live_placeholder_thumbnail_fails_the_build(repo):
    import json

    import yaml
    from PIL import Image
    paper = next(p for p in yaml.safe_load((repo / "content/publications.yaml").read_text(encoding="utf-8"))
                 if p["id"] == "pcss")
    proj = repo.parent / "pages/PCSS/PCSS"   # a page repo that went live with a solid-colour placeholder
    proj.mkdir(parents=True)
    Image.new("RGB", (640, 400), (236, 238, 240)).save(proj / "thumb.png")
    (proj / "index.html").write_text("<title>t</title>", encoding="utf-8")
    (proj / "project.json").write_text(json.dumps({"title": paper["title"], "venue": paper["venue"],
                                                   "public": True, "thumbnail": "thumb.png", "links": {}}))
    before = snapshot(repo / "docs")
    r = run(repo)
    assert r.returncode == 1, r.stdout + r.stderr
    assert "thumbnail: content/publications.yaml: pcss: card image PCSS/PCSS/thumb.png is near-uniform" in r.stdout
    assert snapshot(repo / "docs") == before


@pytest.mark.parametrize("path, data, start", [
    ("media/thumbs/pcss.png", b"not a png", "build failed: UnidentifiedImageError: "),   # unexpected: still one line
    ("content/news.yaml", b"- {date: 2026-10\n  text: [unclosed\n", "build failed: news.yaml: -: cannot read"),
], ids=["broken-image", "broken-yaml"])
def test_failure_is_one_line(repo, path, data, start):
    before = snapshot(repo / "docs")
    (repo / path).write_bytes(data)
    r = run(repo)
    assert r.returncode == 1 and r.stderr.startswith(start) and r.stderr.count("\n") == 1, r.stderr
    assert "Traceback" not in r.stderr and snapshot(repo / "docs") == before
    assert not (repo / ".build-staging").exists()


def test_refresh_private(repo):
    import json
    proj = repo.parent / "pages/Secret/Secret"
    proj.mkdir(parents=True)
    (proj / "project.json").write_text(json.dumps({"title": "Another Secret Paper", "short": "ASP",
                                                   "venue": "Under review", "public": False}))
    r = run(repo, "--refresh-private")
    assert r.returncode == 0 and "added 2 name(s)" in r.stdout, r.stdout + r.stderr
    assert (repo / ".private-names").read_text(encoding="utf-8").splitlines()[-2:] == ["Another Secret Paper", "ASP"]
    (proj / "project.json").write_text("{not json", encoding="utf-8")
    r = run(repo, "--refresh-private")
    assert r.returncode == 1 and r.stderr == "build failed: Secret/project.json: invalid JSON (line 1)\n", r.stderr


def test_check_passes_on_clean_site(repo):
    r = run(repo, "--check")
    assert r.returncode == 0, r.stdout + r.stderr


def test_check_fails_on_private_string(repo):
    page = repo / "docs/publications/index.html"
    page.write_text(page.read_text(encoding="utf-8") + "<p>secret title</p>", encoding="utf-8")
    r = run(repo, "--check")
    assert r.returncode == 1 and "private: publications/index.html" in r.stdout, r.stdout + r.stderr


@pytest.mark.parametrize("name, data, rc", [
    ("cv/x.html", b"<p>call 555-0100</p>", 1),            # PII is blocked outside PDFs
    ("assets/docs/x.pdf", text_pdf("Call 555-0100"), 0),  # ... and allowed in PDFs (the CV carries it)
    ("assets/docs/x.pdf", text_pdf("Secret Title"), 1),   # names are blocked in PDFs too
], ids=["pii-in-html", "pii-in-pdf", "name-in-pdf"])
def test_check_pii_and_pdfs(repo, name, data, rc):
    (repo / "docs" / name).write_bytes(data)
    r = run(repo, "--check")
    assert r.returncode == rc, r.stdout + r.stderr


def test_check_without_private_names_exits_2(repo):
    (repo / ".private-names").unlink()
    r = run(repo, "--check")
    assert r.returncode == 2 and ".private-names" in r.stdout


@pytest.mark.parametrize("out", ["docs", "site", "content/x"])
def test_preview_refuses_folders_in_the_repo(repo, out):
    before = snapshot(repo / "docs")
    r = run(repo, "--preview", "--out", out)
    assert r.returncode == 1 and "refusing" in r.stderr, r.stdout + r.stderr
    assert snapshot(repo / "docs") == before and not (repo / "site").exists()


def test_preview_default_folder(repo):
    r = run(repo, "--preview")
    assert r.returncode == 0, r.stdout + r.stderr
    assert (repo / ".preview/index.html").is_file() and (repo / ".preview/.hk-build").is_file()


def test_refuses_a_page_repo_as_out(repo, tmp_path):
    page = tmp_path / "Proj"   # shaped like a sibling page repo
    (page / ".git").mkdir(parents=True)
    (page / ".nojekyll").write_text("", encoding="utf-8")
    (page / "index.html").write_text("project page", encoding="utf-8")
    before = snapshot(page)
    for mode in ([], ["--preview"]):
        r = run(repo, *mode, "--out", str(page))
        assert r.returncode == 1 and "refusing" in r.stderr, r.stdout + r.stderr
    assert snapshot(page) == before and not (tmp_path / ".build-staging").exists()


def test_pre_commit_hook_blocks_a_private_string(repo):
    env = {**os.environ, "HK_PYTHON": sys.executable}
    git = ["git", "-c", "core.hooksPath=githooks", "-c", "user.name=t", "-c", "user.email=t@example.org"]
    page = repo / "docs/cv/index.html"
    page.write_text(page.read_text(encoding="utf-8") + "<p>Secret Title</p>", encoding="utf-8")
    subprocess.run(["git", "add", "-A"], cwd=repo, check=True)
    blocked = subprocess.run([*git, "commit", "-q", "-m", "x"], cwd=repo, capture_output=True, text=True, env=env)
    out = blocked.stdout + blocked.stderr   # git passes hook output on stderr
    assert blocked.returncode != 0 and "private: cv/index.html" in out, out
    assert subprocess.run(["git", "rev-parse", "-q", "--verify", "HEAD"], cwd=repo, capture_output=True).returncode != 0
    page.write_text(page.read_text(encoding="utf-8").replace("<p>Secret Title</p>", ""), encoding="utf-8")
    subprocess.run(["git", "add", "-A"], cwd=repo, check=True)
    ok = subprocess.run([*git, "commit", "-q", "-m", "x"], cwd=repo, capture_output=True, text=True, env=env)
    assert ok.returncode == 0, ok.stdout + ok.stderr
