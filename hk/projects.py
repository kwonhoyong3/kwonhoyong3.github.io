"""Project pages (sibling page repos), card destinations, and the private-names list."""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from hk.content import Author, Content, ContentError, Paper, is_web_url

ME = "Hoyong Kwon"
UNDER_REVIEW = "Under review"
PRIVATE_NAMES = ".private-names"
PII_PREFIX = "pii:"
# project.json links a live project page adds to (or overrides on) its card
OVERLAY_LINKS = ("paper", "arxiv", "code", "video")


class PrivacyError(RuntimeError):
    pass


@dataclass(frozen=True)
class ProjectInfo:
    repo: str
    live: bool
    venue: str
    title: str
    short: str
    thumbnail: Path | None
    links: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Card:
    paper: Paper
    href: str
    external: bool
    dest: str
    thumbnail: Path | None
    links: dict[str, str]


def _load(path: Path) -> tuple[dict, Path] | None:
    """None when the file does not exist; ContentError when it exists but is unusable."""
    where = f"{path.parent.name}/project.json"
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError as e:
        raise ContentError(f"{where}: cannot read ({e})") from e
    except ValueError as e:
        line = getattr(e, "lineno", "?")
        raise ContentError(f"{where}: invalid JSON (line {line})") from e
    if not isinstance(data, dict):
        raise ContentError(f"{where}: top level must be an object")
    return data, path.parent


def _info(repo: str, data: dict, folder: Path) -> ProjectInfo:
    where = f"{repo}/project.json"
    thumb_rel, raw_links = data.get("thumbnail"), data.get("links") or {}
    if thumb_rel is not None and not isinstance(thumb_rel, str):
        raise ContentError(f"{where}: 'thumbnail' must be a path")
    if not isinstance(raw_links, dict):
        raise ContentError(f"{where}: 'links' must be an object")
    thumb = folder / thumb_rel if thumb_rel else None
    links = {k: raw_links[k] for k in OVERLAY_LINKS if is_web_url(raw_links.get(k))}
    return ProjectInfo(repo, data.get("public") is True, data.get("venue") or "",
                       data.get("title") or "", data.get("short") or "",
                       thumb if thumb and thumb.is_file() else None, links)


def read_project(pages_root: Path, repo: str) -> ProjectInfo | None:
    loaded = _load(Path(pages_root) / repo / repo / "project.json")
    return _info(repo, *loaded) if loaded else None


def _destination(paper: Paper, project: ProjectInfo | None, links: dict[str, str]) -> tuple[str, bool, str]:
    if paper.external and not paper.page_off:
        return paper.external, True, "Project page"
    if paper.repo and project and project.live and not paper.page_off:
        return f"/{paper.repo}/", False, "Project page"    # copied into this site (hk/pages.py)
    if paper.status == "preprint":
        if links.get("arxiv"):
            return links["arxiv"], True, "arXiv"
        return "", False, ""    # title, authors and year only: the card opens nothing
    url = links.get("arxiv") or links.get("paper")
    if not url and not links and not paper.selected:
        return "", False, ""    # accepted, nothing public yet: the card opens nothing
    if not url:
        raise ContentError(f"publications.yaml: {paper.id}: no destination "
                           "(no live project page, arxiv or paper link)")
    return url, True, "Paper"


def resolve_cards(content: Content, pages_root: Path) -> tuple[Card, ...]:
    """Cards in publications.yaml order. A project page's project.json overlays its card (thumbnail,
    paper/arxiv/code/video links, the "Project page" destination) only once the page is live
    (public: true); until then publications.yaml alone is the card's source."""
    cards = []
    for p in content.papers:
        project = read_project(pages_root, p.repo) if p.repo else None
        live = project if project and project.live else None
        links = {**p.links, **(live.links if live else {})}
        for key in p.hidden:    # set to null in publications.yaml: no button, whatever the project page says
            links.pop(key, None)
        href, external, dest = _destination(p, live, links)
        if p.status == "preprint":     # a picture only from its public project page
            thumb = live.thumbnail if live else None
        else:
            thumb = (live.thumbnail if live else None) or p.thumbnail
            if thumb is None and (p.selected or links):   # only a paper with nothing public yet may lack one
                raise ContentError(f"publications.yaml: {p.id}: no thumbnail")
        cards.append(Card(p, href, external, dest, thumb, links))
    return tuple(cards)


def preview_drafts(pages_root: Path, exclude_titles: set[str]) -> tuple[Paper, ...]:
    drafts = []
    for path in sorted(Path(pages_root).glob("*/*/project.json")):
        loaded = _load(path)
        if not loaded:
            continue
        data, folder = loaded
        info = _info(path.parent.name, data, folder)
        if info.venue != UNDER_REVIEW or info.title in exclude_titles:
            continue
        authors = tuple(Author(a["name"], False, a["name"] == ME) for a in data.get("authors") or []
                        if isinstance(a, dict) and a.get("name"))
        drafts.append(Paper(info.repo, info.title, authors, "draft", "", data.get("year"), False,
                            info.thumbnail, "", "", {}, ""))
    return tuple(drafts)


@dataclass(frozen=True)
class PrivateNames:
    """The entries of .private-names. `names` (titles and short names of papers under review) are blocked
    in every file, PDFs included. `pii` (lines starting "pii:", the prefix stripped: phone-number and
    birth-date spellings) are blocked in every file except PDFs, since the CV PDF carries them."""
    names: tuple[str, ...] = ()
    pii: tuple[str, ...] = ()

    @property
    def all(self) -> tuple[str, ...]:
        return self.names + self.pii


def read_private_names(repo_root: Path) -> PrivateNames:
    path = Path(repo_root) / PRIVATE_NAMES
    if not path.is_file():
        raise PrivacyError(
            f"{PRIVATE_NAMES} is missing. Create it, and never commit it: one entry per line, '#' starts a "
            "comment. List the titles and short names of papers under review (python3 build.py "
            "--refresh-private adds them from the sibling page repos), then add by hand each spelling of "
            "the phone number and birth date printed on page 1 of the CV PDF, one per line, each line "
            f"starting with '{PII_PREFIX}'. Those entries are allowed inside PDFs; all others are blocked "
            "everywhere.")
    names, pii = [], []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith(PII_PREFIX):
            if line[len(PII_PREFIX):].strip():
                pii.append(line[len(PII_PREFIX):].strip())
        else:
            names.append(line)
    return PrivateNames(tuple(names), tuple(pii))


def forbidden_names(repo_root: Path, content: Content) -> PrivateNames:
    """The .private-names entries to block. A name that is part of a listed paper's title has become
    public and is dropped; PII entries are always kept."""
    found = read_private_names(repo_root)
    titles = [p.title.lower() for p in content.papers]
    return PrivateNames(tuple(n for n in found.names if not any(n.lower() in t for t in titles)), found.pii)


def refresh_private_names(repo_root: Path, pages_root: Path) -> list[str]:
    """Append (without a prefix) the titles and short names of under-review papers not listed yet."""
    path = Path(repo_root) / PRIVATE_NAMES
    have = {n.lower() for n in read_private_names(repo_root).all} if path.is_file() else set()
    added = []
    for p in sorted(Path(pages_root).glob("*/*/project.json")):
        loaded = _load(p)
        if not loaded:
            continue
        info = _info(p.parent.name, *loaded)
        if info.venue != UNDER_REVIEW:
            continue
        for name in (info.title, info.short):
            if name and name.lower() not in have:
                have.add(name.lower())
                added.append(name)
    if added:
        text = path.read_text(encoding="utf-8") if path.is_file() else ""
        if text and not text.endswith("\n"):
            text += "\n"
        path.write_text(text + "\n".join(added) + "\n", encoding="utf-8")
    return added


def project_mismatches(content: Content, pages_root: Path) -> list[str]:
    out = []
    for p in content.papers:
        project = read_project(pages_root, p.repo) if p.repo else None
        if not project:
            continue
        checks = [("title", p.title, project.title)]
        if p.status != "preprint":      # a preprint has no venue here; its page may name one ("arXiv 2026")
            checks.append(("venue", p.venue, project.venue))
        for what, mine, theirs in checks:
            if mine != theirs:
                out.append(f"{p.id}: {what} differs from {p.repo}/project.json")
    return out
