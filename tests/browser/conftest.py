import contextlib
import functools
import http.server
import os
import shutil
import subprocess
import threading
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
# The build needs Pillow and fontTools, which a browser-test environment may lack: build with HK_PYTHON.
PY = os.environ.get("HK_PYTHON", "python3")


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


@contextlib.contextmanager
def _serve(folder):
    """Serve `folder` over HTTP on 127.0.0.1 (a free port); yields the base URL."""
    handler = functools.partial(_Quiet, directory=str(folder))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{srv.server_address[1]}"
    finally:
        srv.shutdown()
        srv.server_close()


@pytest.fixture(scope="session")
def served_site(tmp_path_factory):
    """Build the preview site in a subprocess and serve it over HTTP; yields the base URL."""
    tmp = tmp_path_factory.mktemp("site")
    (tmp / "empty").mkdir()
    subprocess.run([PY, "build.py", "--preview", "--out", str(tmp / "site"), "--pages-root", str(tmp / "empty")],
                   cwd=REPO, check=True, capture_output=True)
    with _serve(tmp / "site") as url:
        yield url


@pytest.fixture(scope="session")
def docs_site():
    """Serve the committed docs/ folder as it is (no build): what GitHub Pages will publish."""
    assert (REPO / "docs/index.html").is_file()
    with _serve(REPO / "docs") as url:
        yield url


@pytest.fixture(scope="session")
def browser():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


LONG_TITLE = "Zq" + "x" * 38 + " " + "Benchmarking " * 9 + "en"   # 160 chars, holding a 40-char unbroken token


@pytest.fixture(scope="session")
def long_title_site(tmp_path_factory):
    """Build a copy of the repo whose publications hold a paper with a very long title and many authors."""
    tmp = tmp_path_factory.mktemp("long")
    repo = tmp / "repo"
    repo.mkdir()
    for name in ("content", "media", "static", "templates", "public", "hk"):
        shutil.copytree(REPO / name, repo / name, ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copy(REPO / "build.py", repo / "build.py")
    if (REPO / ".cache/fonts").is_dir():   # reuse the decoded font: decoding the WOFF2 again takes ~15 s
        shutil.copytree(REPO / ".cache/fonts", repo / ".cache/fonts")
    assert len(LONG_TITLE) == 160
    authors = ["Hoyong Kwon*"] + [f"Averyveryverylongauthorname{i:02d} Surnamewithoutbreaks{i:02d}" for i in range(11)]
    paper = ("- id: longtitle\n"
             f"  title: \"{LONG_TITLE}\"\n"
             f"  authors: {authors!r}\n".replace("'", '"') +
             "  status: published\n  venue: CVPR 2026\n  year: 2026\n"
             "  thumbnail: media/thumbs/mdm.png\n"
             "  links:\n    paper: https://example.org/paper.pdf\n")
    pub = repo / "content/publications.yaml"
    pub.write_text(pub.read_text().rstrip("\n") + "\n" + paper)
    (tmp / "empty").mkdir()
    subprocess.run([PY, "build.py", "--preview", "--out", str(tmp / "site"), "--pages-root", str(tmp / "empty")],
                   cwd=repo, check=True, capture_output=True)
    with _serve(tmp / "site") as url:
        yield url
