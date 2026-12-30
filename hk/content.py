"""Content model: loads and validates content/*.yaml."""
from __future__ import annotations

import html
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

import yaml

LINK_ICONS = {"mail", "scholar", "github", "linkedin", "cv"}
LINK_KEYS = {"paper", "proceeding", "supp", "arxiv", "code", "video"}
STATUSES = {"published", "preprint"}
SELECTED_COUNT = 3


class ContentError(ValueError):
    """Message form: "<file>: <where>: <problem>"."""


@dataclass(frozen=True)
class Link:
    label: str
    url: str
    icon: str


@dataclass(frozen=True)
class Profile:
    name: str
    name_ko: str
    eyebrow: str
    job_title: str     # structured data (JSON-LD) only
    affiliation: str   # structured data (JSON-LD) only
    role: str
    lede: str
    about: str
    status: str
    email: str
    photo: Path
    links: tuple[Link, ...]
    site_url: str
    description: str


@dataclass(frozen=True)
class NewsItem:
    date: str  # "YYYY-MM"
    html: str


@dataclass(frozen=True)
class Author:
    name: str
    equal: bool
    me: bool


@dataclass(frozen=True)
class Paper:
    id: str
    title: str
    authors: tuple[Author, ...]
    status: str  # published | preprint
    venue: str
    year: int | None
    selected: bool
    thumbnail: Path | None
    repo: str
    external: str
    links: dict[str, str]
    tldr: str
    hidden: tuple[str, ...] = ()  # link keys set to null: no button, even if the project page has the link
    page_off: bool = False  # the project page is down: open the paper instead


@dataclass(frozen=True)
class CVEntry:
    what: str
    when: str
    where: str
    detail: str


@dataclass(frozen=True)
class CV:
    pdf: str
    interests: tuple[str, ...]
    education: tuple[CVEntry, ...]
    experience: tuple[CVEntry, ...]
    honors: tuple[CVEntry, ...]
    service: tuple[tuple[str, tuple[str, ...]], ...]
    languages: str


@dataclass(frozen=True)
class Content:
    root: Path
    profile: Profile
    news: tuple[NewsItem, ...]
    papers: tuple[Paper, ...]
    cv: CV


_BOLD = re.compile(r"\*\*(.+?)\*\*")
_LINK = re.compile(r"\[([^\]]+)\]\(([^)\s]+)\)")
_SAFE_URL = re.compile(r"(https?://|mailto:|/|#)")


def _link_html(m: re.Match) -> str:
    label, url = m.group(1), m.group(2)
    if not _SAFE_URL.match(url):
        return m.group(0)
    if url.startswith("http"):
        return f'<a href="{url}" target="_blank" rel="noopener">{label}</a>'
    return f'<a href="{url}">{label}</a>'


def inline_markup(text: str) -> str:
    """Escape HTML, then turn **b** into <b> and [t](url) into <a>."""
    return _LINK.sub(_link_html, _BOLD.sub(r"<b>\1</b>", html.escape(text)))


def short_name(name: str) -> str:
    """"Sung-Hoon Yoon" -> "S.-H. Yoon"; "Hoyong Kwon" -> "H. Kwon"; a one-word name stays as it is."""
    *given, family = name.split()
    if not given:
        return family
    initials = "-".join(part[0] + "." for part in " ".join(given).split("-") if part)
    return f"{initials} {family}"


def is_web_url(value) -> bool:
    """An absolute http(s) URL: scheme, host, no whitespace."""
    if not isinstance(value, str) or not value or any(c.isspace() for c in value):
        return False
    parts = urlsplit(value)
    return parts.scheme in ("http", "https") and bool(parts.netloc)


def _err(file: str, where: str, problem: str) -> ContentError:
    return ContentError(f"{file}: {where}: {problem}")


def _load_yaml(root: Path, name: str):
    path = root / "content" / name
    try:
        return yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as e:
        raise _err(name, "-", f"cannot read ({e})") from e


def _req(d: dict, key: str, file: str, where: str):
    if not isinstance(d, dict) or key not in d:
        raise _err(file, where, f"missing '{key}'")
    return d[key]


def _str(d: dict, key: str, file: str, where: str, required: bool = True) -> str:
    v = _req(d, key, file, where) if required else d.get(key, "")
    if v is None:
        v = ""
    if not isinstance(v, str):
        raise _err(file, where, f"'{key}' must be a string")
    return v


def _existing(root: Path, rel: str, file: str, where: str) -> Path:
    path = root / rel
    if not path.is_file():
        raise _err(file, where, f"file not found: {rel}")
    return path


def _profile(root: Path) -> Profile:
    f = "profile.yaml"
    d = _load_yaml(root, f)
    links = []
    for i, ld in enumerate(_req(d, "links", f, "-")):
        w = f"links[{i}]"
        icon = _str(ld, "icon", f, w)
        if icon not in LINK_ICONS:
            raise _err(f, w, f"unknown icon '{icon}'")
        links.append(Link(_str(ld, "label", f, w), _str(ld, "url", f, w), icon))
    return Profile(
        name=_str(d, "name", f, "-"), name_ko=_str(d, "name_ko", f, "-"),
        eyebrow=_str(d, "eyebrow", f, "-"), job_title=_str(d, "job_title", f, "-"),
        affiliation=_str(d, "affiliation", f, "-"), role=_str(d, "role", f, "-"), lede=_str(d, "lede", f, "-"),
        about=_str(d, "about", f, "-", False), status=_str(d, "status", f, "-", False),
        email=_str(d, "email", f, "-"), photo=_existing(root, _str(d, "photo", f, "-"), f, "photo"),
        links=tuple(links), site_url=_str(d, "site_url", f, "-"), description=_str(d, "description", f, "-"),
    )


def _news(root: Path) -> tuple[NewsItem, ...]:
    f = "news.yaml"
    items = []
    for i, d in enumerate(_load_yaml(root, f) or []):
        date = _str(d, "date", f, str(i))
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", date):
            raise _err(f, f"{i}: date", f"'{date}' is not YYYY-MM")
        items.append(NewsItem(date, inline_markup(_str(d, "text", f, str(i)))))
    return tuple(sorted(items, key=lambda n: n.date, reverse=True))


def _paper(root: Path, i: int, d: dict, profile: Profile) -> Paper:
    f = "publications.yaml"
    pid = _str(d, "id", f, str(i))
    w = f"{i} ({pid})"
    status = _str(d, "status", f, w)
    if status not in STATUSES:
        raise _err(f, w, f"unknown status '{status}'")
    links = d.get("links")
    links = {} if links is None else links
    if not isinstance(links, dict):
        raise _err(f, w, "'links' must be a mapping of link names to URLs")
    hidden = []
    for key, url in links.items():
        if key not in LINK_KEYS:
            raise _err(f, w, f"unknown link key '{key}'")
        if url is None:     # null: no button for this link, even when the live project page has one
            hidden.append(key)
        elif not is_web_url(url):
            raise _err(f, w, f"links.{key} must be an absolute http(s) URL")
    links = {k: v for k, v in links.items() if v is not None}

    raw_authors = _req(d, "authors", f, w)
    if not isinstance(raw_authors, list) or not raw_authors:
        raise _err(f, w, "'authors' must be a list of names")
    authors = []
    for raw in raw_authors:
        if not isinstance(raw, str) or not raw.rstrip("*").strip():
            raise _err(f, w, f"author {raw!r} is not a name")
        equal = raw.endswith("*")
        name = raw.rstrip("*").strip()
        authors.append(Author(name, equal, name == profile.name))
    if sum(a.me for a in authors) != 1:
        raise _err(f, w, f"authors must include exactly one author named '{profile.name}'")

    venue = _str(d, "venue", f, w, False)
    year = d.get("year")
    if year is not None and (isinstance(year, bool) or not isinstance(year, int)):
        raise _err(f, w, f"'year' must be a whole number such as 2026, not {year!r}")
    selected = d.get("selected")
    selected = False if selected is None else selected
    if not isinstance(selected, bool):
        raise _err(f, w, f"'selected' must be true or false, not {selected!r}")
    page_off = d.get("page_off", False)
    if not isinstance(page_off, bool):
        raise _err(f, w, f"'page_off' must be true or false, not {page_off!r}")
    thumb_rel = _str(d, "thumbnail", f, w, False)
    repo = _str(d, "repo", f, w, False)
    external = _str(d, "external", f, w, False)
    tldr = _str(d, "tldr", f, w, False)

    if status == "published":
        if not venue:
            raise _err(f, w, "published paper needs venue")
        if year is None:
            raise _err(f, w, "published paper needs year")
    else:  # preprint: report the first failure in this fixed order
        # it may have no link at all (title, authors and year only)
        if "arxiv" in links and not links["arxiv"].startswith("https://arxiv.org/"):
            raise _err(f, w, "preprint links.arxiv must start with https://arxiv.org/")
        # it may name its public project page (repo + external); the card then takes that page's thumbnail
        for label, value in (("venue", venue), ("thumbnail", thumb_rel), ("tldr", tldr), ("selected", selected)):
            if value:
                raise _err(f, w, f"preprint must not have {label}")

    thumbnail = _existing(root, thumb_rel, f, f"{w}: thumbnail") if thumb_rel else None
    return Paper(pid, _str(d, "title", f, w), tuple(authors), status, venue, year, selected,
                 thumbnail, repo, external, dict(links), tldr, tuple(hidden), page_off)


def _papers(root: Path, profile: Profile) -> tuple[Paper, ...]:
    f = "publications.yaml"
    papers = tuple(_paper(root, i, d, profile) for i, d in enumerate(_load_yaml(root, f) or []))
    ids = [p.id for p in papers]
    if len(set(ids)) != len(ids):
        raise _err(f, "-", "duplicate paper id")
    n = sum(p.selected for p in papers)
    if n != SELECTED_COUNT:
        raise _err(f, "-", f"exactly {SELECTED_COUNT} papers must be selected, found {n}")
    return papers


def _entries(d: dict, key: str, f: str) -> tuple[CVEntry, ...]:
    out = []
    for i, e in enumerate(_req(d, key, f, "-")):
        w = f"{key}[{i}]"
        out.append(CVEntry(_str(e, "what", f, w), _str(e, "when", f, w, False),
                           _str(e, "where", f, w, False), _str(e, "detail", f, w, False)))
    return tuple(out)


def _cv(root: Path) -> CV:
    f = "cv.yaml"
    d = _load_yaml(root, f)
    pdf = _str(d, "pdf", f, "-")
    if not pdf.startswith("/assets/docs/") or not (root / "public" / pdf.lstrip("/")).is_file():
        raise _err(f, "pdf", f"'{pdf}' must start with /assets/docs/ and exist under public/")
    service = tuple((str(role), tuple(str(x) for x in items)) for role, items in _req(d, "service", f, "-"))
    return CV(pdf=pdf, interests=tuple(_req(d, "interests", f, "-")),
              education=_entries(d, "education", f), experience=_entries(d, "experience", f),
              honors=_entries(d, "honors", f), service=service, languages=_str(d, "languages", f, "-"))


def load_content(root: Path) -> Content:
    root = Path(root)
    profile = _profile(root)
    return Content(root, profile, _news(root), _papers(root, profile), _cv(root))
