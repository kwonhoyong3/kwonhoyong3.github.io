"""Static-site build: Jinja templates + content -> out/ (html, css inlined, js, webp images)."""
from __future__ import annotations

import datetime
import json
import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path

import jinja2
from markupsafe import Markup, escape

from hk.content import Content, Paper, inline_markup, load_content, short_name
from hk.fonts import build_font, collect_text
from hk.images import Img, og_image, webp_variants
from hk.pages import copy_page, hosted_repos
from hk.projects import Card, preview_drafts, resolve_cards

PHOTO_WIDTHS = (270, 540)
THUMB_WIDTHS = (360, 720)
NAV = (("/", "Home", "home"), ("/publications/", "Publications", "publications"), ("/cv/", "CV", "cv"))
SOURCE_DIRS = ("content", "media", "public", "static", "templates", "hk", "tests", "githooks", ".git",
               ".superpowers")
FONT = "assets/fonts/hk-sans.woff2"
# Every output folder gets this marker; a non-empty folder without it is never wiped.
MARKER = ".hk-build"
MARKER_TEXT = "Written by build.py, which deletes this folder and writes it again on every build.\n"
# The public build renders into STAGING next to its output folder, and moves the old output to OLD
# while it swaps the new one in.
STAGING, OLD = ".build-staging", ".build-old"


@dataclass
class BuildReport:
    out: Path
    pages: list[str] = field(default_factory=list)
    issues: list = field(default_factory=list)
    font: object | None = None
    cards: tuple = ()


def _work_tree(path: Path) -> Path | None:
    """Top folder of the git work tree that holds `path` (judged from its nearest existing ancestor)."""
    p = Path(path)
    while not p.exists() and p.parent != p:
        p = p.parent
    return next((d for d in (p, *p.parents) if (d / ".git").exists()), None)


def check_out(repo_root: Path, out: Path) -> None:
    """Refuse an output folder that would erase the repository or its sources, a git repository or
    a folder inside one (a sibling page repo, say), or a non-empty folder that is not a previous build."""
    repo, out = Path(repo_root).resolve(), Path(out).resolve()
    if out == repo or out in repo.parents:
        raise ValueError(f"refusing to build into {out}: it contains the repository")
    for name in SOURCE_DIRS:
        src = repo / name
        if out == src or src in out.parents:
            raise ValueError(f"refusing to build into {out}: inside {name}/")
    if (out / ".git").exists():
        raise ValueError(f"refusing to build into {out}: it holds a .git, so it is a git repository")
    tree = _work_tree(out)
    if tree is not None and tree != _work_tree(repo):
        raise ValueError(f"refusing to build into {out}: it lies inside another git work tree")
    if out.exists() and not out.is_dir():
        raise ValueError(f"refusing to build into {out}: it is not a folder")
    if out.is_dir() and any(out.iterdir()) and not (out / MARKER).is_file():
        raise ValueError(f"refusing to wipe {out}: it has no {MARKER} marker, so it is not a previous build; "
                         "choose an empty or new folder")


def replace_tree(new: Path, out: Path) -> None:
    """Put the checked build `new` in place of `out`: rename the old `out` aside (to OLD), rename `new` in,
    then delete the old one. `new` must sit next to `out`, so that each step is a single rename."""
    new, out = Path(new), Path(out)
    old = out.parent / OLD
    if old.exists():
        shutil.rmtree(old)
    if out.exists():
        os.rename(out, old)
    try:
        os.rename(new, out)
    except OSError:
        if old.exists() and not out.exists():
            os.rename(old, out)   # put the previous build back
        raise
    if old.exists():
        shutil.rmtree(old)


def one_line(items, sep: str) -> Markup:
    """Join items into running text; a line may break between items, never inside one."""
    items = [str(i) for i in items]
    ends = [sep] * (len(items) - 1) + [""]
    return Markup(" ").join(Markup('<span class="keep">{}</span>').format(i + e) for i, e in zip(items, ends))


def topics(items) -> Markup:
    """Topics after the first lose their capital, unless they start with an acronym."""
    items = [str(i) for i in items]
    return one_line(items[:1] + [i if i[1:2].isupper() else i[:1].lower() + i[1:] for i in items[1:]], ",")


def make_env(repo_root: Path) -> jinja2.Environment:
    env = jinja2.Environment(
        loader=jinja2.FileSystemLoader(Path(repo_root) / "templates"),
        autoescape=jinja2.select_autoescape(["html"]), keep_trailing_newline=True,
        trim_blocks=True, lstrip_blocks=True,
    )
    env.filters["topics"] = topics
    env.filters["one_line"] = one_line
    env.filters["inline"] = lambda text: Markup(inline_markup(text))    # **bold** and [text](url)
    return env


def render(env: jinja2.Environment, template: str, out_file: Path, **ctx) -> None:
    out_file = Path(out_file)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(env.get_template(template).render(**ctx), encoding="utf-8")


def authors_html(paper: Paper, short: bool = True) -> Markup:
    """'S.-H. Yoon*, <b>H. Kwon*</b>': short names (full with short=False), * for equal contribution,
    the site owner in bold."""
    parts = []
    for a in paper.authors:
        text = escape((short_name(a.name) if short else a.name) + ("*" if a.equal else ""))
        parts.append(Markup("<b>{}</b>").format(text) if a.me else text)
    return Markup(", ").join(parts)


def _person_json(content: Content) -> str:
    p = content.profile
    data = {
        "@context": "https://schema.org", "@type": "Person", "name": p.name, "alternateName": p.name_ko,
        "jobTitle": p.job_title, "affiliation": {"@type": "Organization", "name": p.affiliation},
        "email": p.email, "url": p.site_url,
        "sameAs": [l.url for l in p.links if l.url.startswith("http")],
    }
    return json.dumps(data, ensure_ascii=False).replace("</", "<\\/")


def _copy_tree(src: Path, dst: Path) -> None:
    if src.is_dir():
        shutil.copytree(src, dst, dirs_exist_ok=True)


def build_site(repo_root: Path, out: Path, *, preview: bool = False,
               pages_root: Path | None = None) -> BuildReport:
    repo_root, out = Path(repo_root), Path(out)
    check_out(repo_root, out)
    pages_root = Path(pages_root) if pages_root is not None else repo_root.parent
    content = load_content(repo_root)
    cards = resolve_cards(content, pages_root)

    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / ".nojekyll").write_text("", encoding="utf-8")
    (out / MARKER).write_text(MARKER_TEXT, encoding="utf-8")
    _copy_tree(repo_root / "public", out)
    js = out / "assets/js"
    js.mkdir(parents=True)
    for name in ("site.js", "hero.js"):
        shutil.copyfile(repo_root / "static" / name, js / name)

    img_dir = out / "assets/img"
    photo = webp_variants(content.profile.photo, img_dir, "/assets/img", PHOTO_WIDTHS)
    thumbs: dict[str, Img] = {}

    def thumb(card: Card) -> Img:
        # one folder per paper: thumbnails from different project pages may share a file name
        pid = card.paper.id
        if pid not in thumbs:
            thumbs[pid] = webp_variants(card.thumbnail, img_dir / pid, f"/assets/img/{pid}", THUMB_WIDTHS)
        return thumbs[pid]

    profile = content.profile
    base = dict(
        profile=profile, site_url=profile.site_url.rstrip("/"), nav=NAV,
        css=(repo_root / "static/site.css").read_text(encoding="utf-8"), year=datetime.date.today().year,
    )
    env = make_env(repo_root)
    report = BuildReport(out=out, cards=cards)

    selected = [(c, thumb(c), authors_html(c.paper)) for c in cards if c.paper.selected]
    render(env, "home.html", out / "index.html", **base,
           title=f"{profile.name} · {profile.eyebrow}", description=profile.description,
           path="/", page="home", body_class="home", photo=photo, selected=selected,
           interests=content.cv.interests,
           about=Markup(inline_markup(profile.about)) if profile.about else "", news=content.news,
           person_json=_person_json(content))
    report.pages.append("/")

    # Publications: preprints first, then years newest first. A preprint already out on arXiv, with a year, is
    # dated: it goes with its year.
    def undated(c: Card) -> bool:
        return c.paper.status == "preprint" and not (c.paper.year and c.links.get("arxiv"))

    def pub_item(c: Card):
        return c, (thumb(c) if c.thumbnail else None), authors_html(c.paper, short=False)

    groups = []
    preprints = [pub_item(c) for c in cards if undated(c)]
    if preprints:
        groups.append(("Preprints", preprints))
    dated = [c for c in cards if not undated(c)]
    for y in sorted({c.paper.year for c in dated}, reverse=True):
        groups.append((str(y), [pub_item(c) for c in dated if c.paper.year == y]))
    drafts = [(d, authors_html(d, short=False))
              for d in preview_drafts(pages_root, {p.title for p in content.papers})] if preview else []
    scholar = next((l for l in profile.links if l.icon == "scholar"), None)
    equal = any(a.equal for c in cards for a in c.paper.authors)
    render(env, "publications.html", out / "publications/index.html", **base,
           title=f"Publications · {profile.name}", description=f"Publications of {profile.name}.",
           path="/publications/", page="publications", body_class="", groups=groups, drafts=drafts,
           scholar=scholar, equal=equal)
    report.pages.append("/publications/")

    # the same order as Publications; sorted() keeps the order within a year
    cv_pubs = sorted(cards, key=lambda c: (0, 0) if undated(c) else (1, -c.paper.year))
    render(env, "cv.html", out / "cv/index.html", **base,
           title=f"CV · {profile.name}", description=f"Curriculum vitae of {profile.name}.",
           path="/cv/", page="cv", body_class="", cv=content.cv,
           cv_pubs=[(c, authors_html(c.paper)) for c in cv_pubs])
    report.pages.append("/cv/")

    og_image(profile.photo, img_dir / "og.jpg")   # social preview image (og:image)

    render(env, "404.html", out / "404.html", **base,
           title=f"Page not found · {profile.name}", description="Page not found.",
           path="/404.html", page="", body_class="", noindex=True)

    for rel, target in (("about/index.html", "/"), ("about.html", "/"), ("resume/index.html", "/cv/")):
        render(env, "redirect.html", out / rel, site_url=base["site_url"], target=target)

    hosted = hosted_repos(cards)
    # no <lastmod>: it is optional, and a build date would make every rebuild differ
    urls = "".join(f"  <url><loc>{base['site_url']}{p}</loc></url>\n" for p in report.pages + [f"/{r}/" for r in hosted])
    (out / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n', encoding="utf-8")
    (out / "robots.txt").write_text(
        f"User-agent: *\nAllow: /\nSitemap: {base['site_url']}/sitemap.xml\n", encoding="utf-8")
    fonts = out / "assets/fonts"
    report.font = build_font(repo_root / "static/fonts/PretendardVariable.woff2", out / FONT,
                             collect_text(sorted(out.rglob("*.html"))))
    shutil.copyfile(repo_root / "static/fonts/OFL-Pretendard.txt", fonts / "OFL.txt")
    for repo in hosted:     # last: the pages bring their own fonts, so their text stays out of the site's font
        copy_page(pages_root, repo, out, base["site_url"])
    return report
