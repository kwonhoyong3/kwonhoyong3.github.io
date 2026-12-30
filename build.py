#!/usr/bin/env python3
"""Build the static site.

  python3 build.py                    public build: render into .build-staging/, check it there, and only
                                      then replace docs/ with it (docs/ is left untouched on any issue)
  python3 build.py --preview          preview build into .preview/ (adds drafts, skips the privacy checks)
  python3 build.py --check            run the public build's checks on the existing docs/ and the sources,
                                      without building (the pre-commit hook runs this)
  python3 build.py --refresh-private  add the names of papers under review to .private-names

Exit codes: 0 clean, 1 issues or a failed build, 2 .private-names missing.
"""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent
sys.path.insert(0, str(REPO))

from hk.checks import Issue, check_site, check_sources, check_thumbnails  # noqa: E402
from hk.content import Content, ContentError, load_content  # noqa: E402
from hk.fonts import collect_text, font_gaps  # noqa: E402
from hk.pages import hosted_repos, site_html  # noqa: E402
from hk.projects import (PrivacyError, PrivateNames, forbidden_names, project_mismatches,  # noqa: E402
                         refresh_private_names, resolve_cards)
from hk.render import FONT, MARKER, OLD, STAGING, build_site, check_out, replace_tree  # noqa: E402

PREVIEW_SKIPS = {"private", "review-wording"}
DOCS, PREVIEW = REPO / "docs", REPO / ".preview"


def _inside(path: Path, folder: Path) -> bool:
    path, folder = Path(path).resolve(), Path(folder).resolve()
    return path == folder or folder in path.parents


def _shown(path: Path, pages_root: Path) -> str:
    """A card image's path as a message shows it: inside this repo, or inside the pages root."""
    for root in (REPO, pages_root):
        if _inside(path, root):
            return Path(path).resolve().relative_to(Path(root).resolve()).as_posix()
    return Path(path).name


def _site_issues(site: Path, content: Content, pages_root: Path, private: PrivateNames,
                 font_missing: str, cards) -> list[Issue]:
    """check_site on a built folder, the source image chosen for each card (the `thumbnail` rule), and
    the publications.yaml vs project.json mismatches."""
    reserved = {p.repo for p in content.papers if p.repo}
    reserved |= {p.parent.name for p in pages_root.glob("*/*/project.json")}
    reserved -= set(hosted_repos(cards))    # these pages are part of this site
    issues = check_site(site, forbidden=private.names, pii=private.pii,
                        reserved=sorted(reserved | set(private.names)), font_missing=font_missing)
    issues += check_thumbnails(("content/publications.yaml",
                                f"{c.paper.id}: card image {_shown(c.thumbnail, pages_root)}", c.thumbnail)
                               for c in cards if c.thumbnail)
    return issues + [Issue("project-mismatch", "content/publications.yaml", m)
                     for m in project_mismatches(content, pages_root)]


def _public_issues(site: Path, out: Path, content: Content, pages_root: Path, private: PrivateNames,
                   font_missing: str, cards) -> list[Issue]:
    """Every check of a public build: the built `site`, the cards, the mismatches, and the sources. The
    sources scan leaves out the output folder `out`: check_site covers `site`, which `out` holds next."""
    skip = [out.resolve().relative_to(REPO).as_posix()] if _inside(out, REPO) else []
    return (_site_issues(site, content, pages_root, private, font_missing, cards)
            + check_sources(REPO, private.names, pii=private.pii, skip=skip))


def _one_line(e: BaseException) -> str:
    return " ".join(str(e).split())


def _discard(folder: Path) -> None:
    """Delete a staging folder this build made (marked, or still empty); leave anything else alone."""
    if folder.is_dir() and ((folder / MARKER).is_file() or not any(folder.iterdir())):
        shutil.rmtree(folder)


def _public(out: Path, pages_root: Path) -> int:
    staging, old = out.parent / STAGING, out.parent / OLD
    if out.name in (STAGING, OLD):
        raise ValueError(f"refusing to build into {out}: the builder uses that folder name itself")
    for folder in (out, staging, old):   # refuse before anything is written
        check_out(REPO, folder)
    content = load_content(REPO)
    private = forbidden_names(REPO, content)
    try:
        report = build_site(REPO, staging, pages_root=pages_root)
        issues = _public_issues(staging, out, content, pages_root, private, report.font.missing, report.cards)
        if issues:
            print(f"{len(issues)} issue(s); {out} was left unchanged")
            for i in issues:
                print(i)
            return 1
        replace_tree(staging, out)
    finally:
        _discard(staging)
    print(f"built {len(report.pages)} page(s) into {out}")
    return 0


def _preview(out: Path, pages_root: Path) -> int:
    if _inside(out, REPO) and out.resolve() != PREVIEW.resolve():
        raise ValueError(f"refusing to write a preview into {out}: a preview shows drafts, so it may only go "
                         "to .preview/ or to a folder outside the repository")
    content = load_content(REPO)
    report = build_site(REPO, out, preview=True, pages_root=pages_root)
    issues = [i for i in _site_issues(out, content, pages_root, PrivateNames(), report.font.missing, report.cards)
              if i.rule not in PREVIEW_SKIPS]
    print(f"built {len(report.pages)} page(s) into {out}")
    for i in issues:
        print(i)
    return 1 if issues else 0


def _check(site: Path, pages_root: Path) -> int:
    if not site.is_dir():
        raise ValueError(f"nothing to check: {site} does not exist; run python3 build.py first")
    content = load_content(REPO)
    private = forbidden_names(REPO, content)
    font = site / FONT
    cards = resolve_cards(content, pages_root)
    font_missing = font_gaps(font, collect_text(site_html(site, hosted_repos(cards)))) if font.is_file() else ""
    issues = _public_issues(site, site, content, pages_root, private, font_missing, cards)
    for i in issues:
        print(i)
    print(f"check failed: {len(issues)} issue(s)" if issues else f"check passed: {site} and the sources")
    return 1 if issues else 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--preview", action="store_true", help="preview build (includes drafts, skips the privacy checks)")
    mode.add_argument("--check", action="store_true", help="check the existing build and the sources, without building")
    mode.add_argument("--refresh-private", action="store_true",
                      help="add titles and short names of papers under review to .private-names, then exit")
    ap.add_argument("--out", default=None, help="output folder (default: docs, or .preview with --preview)")
    ap.add_argument("--pages-root", default=None, help="folder holding the sibling page repos (default: the repo's parent)")
    a = ap.parse_args(argv)
    pages_root = Path(a.pages_root) if a.pages_root else REPO.parent
    out = Path(a.out) if a.out else (PREVIEW if a.preview else DOCS)
    if not out.is_absolute():
        out = REPO / out
    try:
        if a.refresh_private:
            added = refresh_private_names(REPO, pages_root)
            print(f"added {len(added)} name(s) to .private-names" if added else "nothing to add to .private-names")
            return 0
        if a.check:
            return _check(out, pages_root)
        if a.preview:
            return _preview(out, pages_root)
        return _public(out, pages_root)
    except PrivacyError as e:
        print(e)
        return 2
    except (ContentError, ValueError) as e:
        print(f"build failed: {_one_line(e)}", file=sys.stderr)
        return 1
    except Exception as e:  # noqa: BLE001 — a broken input file or a bug: one line, never a traceback
        print(f"build failed: {type(e).__name__}: {_one_line(e)}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
