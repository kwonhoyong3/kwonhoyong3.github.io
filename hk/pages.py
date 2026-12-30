"""Project pages hosted on this site: copies of the sibling page folders under out/<Repo>/."""
from __future__ import annotations

import re
import shutil
from html import escape
from pathlib import Path
from typing import Iterable

from hk.content import ContentError

# Development files of a page folder that visitors never need (names, at any depth; dotfiles are always left out)
SKIP_DIRS = {"tools", "tests", "__pycache__", "node_modules"}
# ... and paths relative to the page folder
SKIP_FILES = {"README.md", "project.json", "kit/README.md", "kit/demo.html", "kit/demo-data.json"}
OG_IMAGE = re.compile(r'(?:<!--(?:(?!-->).)*?)?<meta property="og:image" content="[^"]*">(?:\s*-->)?')


def hosted_repos(cards) -> list[str]:
    """The projects whose card opens /<Repo>/ on this site."""
    return [c.paper.repo for c in cards if c.dest == "Project page" and not c.external]


def site_html(site: Path, hosted: Iterable[str]) -> list[Path]:
    """The HTML files of the site itself, without the hosted project pages (they bring their own fonts)."""
    hosted = set(hosted)
    return [f for f in sorted(Path(site).rglob("*.html")) if f.relative_to(site).parts[0] not in hosted]


def _wanted(rel: Path) -> bool:
    return (rel.as_posix() not in SKIP_FILES and not any(p.startswith(".") for p in rel.parts)
            and not SKIP_DIRS.intersection(rel.parts[:-1]))


def copy_page(pages_root: Path, repo: str, out: Path, site_url: str) -> None:
    """Copy <pages_root>/<repo>/<repo>/ to out/<repo>/ and point its og:image at this site."""
    src, dst = Path(pages_root) / repo / repo, Path(out) / repo
    if not (src / "index.html").is_file():
        raise ContentError(f"{repo}: the project page has no index.html")
    if dst.exists():
        raise ContentError(f"{repo}: the site already has a folder with this name")
    for f in sorted(src.rglob("*")):
        rel = f.relative_to(src)
        if not _wanted(rel):
            continue
        if f.is_symlink():
            raise ContentError(f"{repo}/{rel.as_posix()}: symbolic links are not copied")
        if f.is_file():
            (dst / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(f, dst / rel)
    index = dst / "index.html"
    image = f"{site_url.rstrip('/')}/{repo}/media/thumbnail.jpg"
    if (dst / "media/thumbnail.jpg").is_file():
        tag = f'<meta property="og:image" content="{escape(image)}">'
        index.write_text(OG_IMAGE.sub(lambda _: tag, index.read_text(encoding="utf-8"), count=1), encoding="utf-8")
