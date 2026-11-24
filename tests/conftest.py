import sys
from pathlib import Path

import pytest
import yaml

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(Path(__file__).resolve().parent))


def text_pdf(text: str) -> bytes:
    """A minimal one-page PDF that shows `text` in Helvetica, so that pdftotext reads it back."""
    esc = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = f"BT /F1 12 Tf 72 720 Td ({esc}) Tj ET".encode("latin-1")
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
            b"/Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    pdf, offsets = bytearray(b"%PDF-1.4\n"), []
    for i, body in enumerate(objs, 1):
        offsets.append(len(pdf))
        pdf += b"%d 0 obj\n%s\nendobj\n" % (i, body)
    xref = len(pdf)
    pdf += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    pdf += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    pdf += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return bytes(pdf)


def _paper(i: int, selected: bool) -> dict:
    return {
        "id": f"p{i}", "title": f"Paper {i}", "authors": ["Hoyong Kwon", "Other Author"],
        "status": "published", "venue": "CVPR 2026", "year": 2026, "selected": selected,
        "thumbnail": "media/thumbs/t.png", "repo": "", "external": "", "tldr": "",
        "links": {"arxiv": "https://arxiv.org/abs/1"},
    }


@pytest.fixture
def tmp_content(tmp_path):
    """Write minimal valid content under tmp_path; return (root, patch_paper)."""
    root = tmp_path
    (root / "content").mkdir()
    (root / "media/thumbs").mkdir(parents=True)
    (root / "media/photo.jpg").write_bytes(b"x")
    (root / "media/thumbs/t.png").write_bytes(b"x")
    (root / "public/assets/docs").mkdir(parents=True)
    (root / "public/assets/docs/cv.pdf").write_bytes(b"x")

    def dump(name, data):
        (root / "content" / name).write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")

    dump("profile.yaml", {
        "name": "Hoyong Kwon", "name_ko": "권호용", "eyebrow": "e", "job_title": "j", "affiliation": "a",
        "role": "r", "lede": "l",
        "about": "", "status": "", "email": "a@b.c", "photo": "media/photo.jpg",
        "site_url": "https://example.org", "description": "d",
        "links": [{"label": "Email", "url": "mailto:a@b.c", "icon": "mail"}],
    })
    dump("news.yaml", [{"date": "2026-10", "text": "**x**"}])
    papers = [_paper(i, i < 3) for i in range(4)]
    dump("publications.yaml", papers)
    dump("cv.yaml", {
        "pdf": "/assets/docs/cv.pdf", "interests": ["a"],
        "education": [{"what": "w", "when": "y", "where": "z"}], "experience": [], "honors": [],
        "service": [["Reviewer", ["CVPR 2026"]]], "languages": "English",
    })

    def patch_paper(index: int, **fields):
        path = root / "content/publications.yaml"
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        data[index].update(fields)
        path.write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")

    def patch_file(name: str, fn):
        path = root / "content" / name
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        path.write_text(yaml.safe_dump(fn(data) or data, allow_unicode=True), encoding="utf-8")

    patch_paper.file = patch_file
    return root, patch_paper


@pytest.fixture(scope="session")
def site(tmp_path_factory):
    """Path of a full build of the real repo content (no sibling page repos)."""
    from hk.render import build_site
    tmp = tmp_path_factory.mktemp("built")
    out = tmp / "site"
    build_site(REPO, out, pages_root=tmp / "empty")
    return out


@pytest.fixture
def tmp_content_site(tmp_path_factory):
    """Factory: copy the repo's sources to tmp, apply YAML overrides, build, return the out path.

    Overrides: news=[{date, text}] replaces the news list, profile={...} updates profile.yaml,
    extra_papers=[{...}] appends to publications.yaml.
    """
    import shutil

    from hk.render import build_site

    def make(*, news=None, profile=None, extra_papers=None) -> Path:
        tmp = tmp_path_factory.mktemp("custom")
        root = tmp / "repo"
        root.mkdir()
        for name in ("content", "media", "public", "static", "templates"):
            shutil.copytree(REPO / name, root / name)

        def edit(name, fn):
            path = root / "content" / name
            path.write_text(yaml.safe_dump(fn(yaml.safe_load(path.read_text(encoding="utf-8"))),
                                           allow_unicode=True, sort_keys=False), encoding="utf-8")

        if news is not None:
            edit("news.yaml", lambda _: news)
        if profile:
            edit("profile.yaml", lambda d: {**d, **profile})
        if extra_papers:
            edit("publications.yaml", lambda d: d + list(extra_papers))
        out = tmp / "site"
        build_site(root, out, pages_root=tmp / "empty")
        return out

    return make
