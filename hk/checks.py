"""Safety checks on a built site (and on the tracked sources): links, external requests, size, privacy."""
from __future__ import annotations

import re
import shutil
import subprocess
import unicodedata
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import Sequence
from urllib.parse import unquote, urlsplit

# The privacy scans read every file as text except these binaries; PDFs are read through pdftotext.
BINARY_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".avif", ".bmp", ".tif", ".tiff",
               ".woff", ".woff2", ".ttf", ".otf", ".mp4", ".webm", ".bin"}
PDFTOTEXT = "pdftotext"
# A card image whose largest per-channel standard deviation is below this is a near-uniform placeholder.
PLACEHOLDER_STDDEV = 4.0
REVIEW_WORDING = re.compile(r"under review|under submission|submitted to", re.I)
CSS_URL = re.compile(r"""url\(\s*(['"]?)(.*?)\1\s*\)|@import\s+(['"])(.*?)\3""", re.I)
_VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
_FETCH_TAGS = {"script", "img", "source", "iframe", "video", "audio", "embed", "track", "input", "object"}
_PASSIVE_RELS = {"canonical", "alternate", "author", "license", "me"}


@dataclass(frozen=True)
class Issue:
    rule: str
    where: str
    detail: str

    def __str__(self) -> str:
        return f"{self.rule}: {self.where}: {self.detail}"


class _Page(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tags: list[tuple[str, dict[str, str]]] = []
        self.styles: list[str] = []
        self.card_imgs: list[dict[str, str]] = []   # <img> attributes inside a .thumb (publication cards)
        self._open: list[tuple[str, bool]] = []      # open elements: (tag, has class "thumb")
        self._in_style = False

    def handle_starttag(self, tag, attrs):
        a = {k: (v or "") for k, v in attrs}
        self.tags.append((tag, a))
        if tag == "img" and any(thumb for _, thumb in self._open):
            self.card_imgs.append(a)
        if tag not in _VOID:
            self._open.append((tag, "thumb" in a.get("class", "").split()))
        self._in_style = tag == "style"
        if tag == "style":
            self.styles.append("")

    def handle_endtag(self, tag):
        for i in range(len(self._open) - 1, -1, -1):
            if self._open[i][0] == tag:
                del self._open[i:]
                break
        if tag == "style":
            self._in_style = False

    def handle_data(self, data):
        if self._in_style:
            self.styles[-1] += data


def _parse(text: str) -> _Page:
    p = _Page()
    p.feed(text)
    p.close()
    return p


def _srcset(value: str) -> list[str]:
    return [part.split()[0] for part in value.split(",") if part.strip()]


def _is_local(url: str) -> bool:
    return not (url.startswith("//") or urlsplit(url).scheme not in ("", "data"))


def _first_segment(url: str) -> str:
    return url.lstrip("/").split("/", 1)[0].split("?", 1)[0].split("#", 1)[0].lower()


def _resolve(out: Path, url: str) -> Path | None:
    path = unquote(urlsplit(url).path)
    rel = path.lstrip("/")
    target = out / rel if rel else out
    if path.endswith("/") or target.is_dir():
        target = target / "index.html"
    if target.is_file():
        return target
    if not path.endswith("/") and (out / rel / "index.html").is_file():
        return out / rel / "index.html"
    return None


def _page_urls(page: _Page) -> list[tuple[str, str]]:
    """(tag, url) for everything on the page that the browser fetches or navigates to."""
    urls = []
    for tag, a in page.tags:
        for key in ("href", "src"):
            if key in a and a[key]:
                urls.append((tag, a[key]))
        if a.get("srcset"):
            urls.extend((tag, u) for u in _srcset(a["srcset"]))
    return urls


def _css_urls(css: str) -> list[str]:
    return [m.group(2) or m.group(4) for m in CSS_URL.finditer(css) if (m.group(2) or m.group(4))]


def _read(f: Path) -> str:
    return f.read_text(encoding="utf-8", errors="replace")


class _ScanError(Exception):
    pass


def _fold(text: str) -> str:
    """Form used to compare: NFKC (ligatures, full-width letters), case-folded, whitespace runs as one space
    (PDF text breaks lines inside phrases)."""
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _needles(strings: Sequence[str]) -> list[str]:
    return [n for n in (_fold(s) for s in strings if s) if n]


def _pdf_text(path: Path) -> str:
    """The text of a PDF. Raises _ScanError when it cannot be extracted: the scan fails closed."""
    exe = shutil.which(PDFTOTEXT)
    if not exe:
        raise _ScanError("pdftotext (poppler-utils) is not installed")
    try:
        r = subprocess.run([exe, "-enc", "UTF-8", str(path), "-"], capture_output=True, timeout=120)
    except (OSError, subprocess.SubprocessError) as e:
        raise _ScanError(f"pdftotext could not run ({type(e).__name__})") from e
    if r.returncode != 0:
        raise _ScanError(f"pdftotext failed with exit code {r.returncode}")
    return r.stdout.decode("utf-8", errors="replace")


def _redact(rel: str, needles: Sequence[str]) -> str:
    """`rel` with each path part that holds a private string shown as <private>, so issues never echo it."""
    return "/".join("<private>" if any(n in _fold(part) for n in needles) else part for part in rel.split("/"))


def _scan_file(f: Path, rel: str, names: list[str], pii: list[str]) -> list[Issue]:
    """Privacy rules for one file: its path, then its text. PDFs are checked for names and review wording
    only (the CV PDF carries the phone number and birth date by the owner's decision); other non-binary
    files for names, PII and review wording."""
    every = names + pii
    where = _redact(rel, every)
    issues = []
    if any(n in _fold(rel) for n in every):
        issues.append(Issue("private", where, "a private string appears in the file name"))
    if not f.is_file() or f.suffix.lower() in BINARY_EXTS:
        return issues
    if f.suffix.lower() == ".pdf":
        try:
            text, needles = _fold(_pdf_text(f)), names
        except _ScanError as e:
            return issues + [Issue("private", where, f"the PDF could not be scanned: {e}")]
    else:
        text, needles = _fold(_read(f)), every
    if any(n in text for n in needles):
        issues.append(Issue("private", where, "a private string appears in the file"))
    licence = f.suffix.lower() == ".txt" and "licenses" in Path(rel).parts    # Apache 2.0 says "submitted to"
    if not licence and REVIEW_WORDING.search(text):
        issues.append(Issue("review-wording", where, "mentions review or submission status"))
    return issues


def image_stddev(path: Path) -> float:
    """Largest per-channel standard deviation of the image as shown (transparency flattened onto white)."""
    from PIL import Image, ImageStat

    from hk.images import flatten
    with Image.open(path) as im:
        return max(ImageStat.Stat(flatten(im)).stddev)


def check_thumbnails(images) -> list[Issue]:
    """The `thumbnail` rule over (where, label, path) triples: a card image that is near-uniform (largest
    channel stddev below PLACEHOLDER_STDDEV) is a placeholder, not a figure; an unreadable one fails too."""
    issues = []
    for where, label, path in images:
        try:
            sd = image_stddev(path)
        except (OSError, ValueError, SyntaxError):
            issues.append(Issue("thumbnail", where, f"{label} cannot be read as an image"))
            continue
        if sd < PLACEHOLDER_STDDEV:
            issues.append(Issue("thumbnail", where, f"{label} is near-uniform (largest channel stddev {sd:.2f}, "
                                f"below {PLACEHOLDER_STDDEV:g}): a placeholder, not a figure"))
    return issues


def card_images(out: Path) -> list[tuple[str, str, Path]]:
    """(page, url, file) for every image file a publication card of the built site shows: each srcset
    candidate and src of an <img> inside a .thumb element. Each file is listed once."""
    out, seen, found = Path(out), set(), []
    for f in sorted(out.rglob("*.html")):
        rel = f.relative_to(out).as_posix()
        for a in _parse(_read(f)).card_imgs:
            urls = (_srcset(a["srcset"]) if a.get("srcset") else []) + ([a["src"]] if a.get("src") else [])
            for url in urls:
                img = _resolve(out, url) if _is_local(url) else None
                if img and img not in seen:
                    seen.add(img)
                    found.append((rel, url, img))
    return found


def _budget_bytes(out: Path, home: str, page: _Page) -> tuple[int, list[str]]:
    total = len(home.encode("utf-8"))
    parts = [f"html {total}"]
    seen: set[Path] = set()

    def add(url: str, label: str) -> None:
        nonlocal total
        f = _resolve(out, url) if _is_local(url) else None
        if f and f not in seen:
            seen.add(f)
            size = f.stat().st_size
            total += size
            parts.append(f"{label} {size}")

    for tag, a in page.tags:
        if tag == "script" and a.get("src"):
            add(a["src"], Path(a["src"]).name)
        elif tag == "link" and a.get("rel", "").lower() == "preload" and a.get("as") == "font" and a.get("href"):
            add(a["href"], Path(a["href"]).name)
        elif tag == "img" and a.get("loading") != "lazy":
            cands = _srcset(a["srcset"]) if a.get("srcset") else [a.get("src", "")]
            sizes = [(f.stat().st_size, f) for u in cands if u and _is_local(u) and (f := _resolve(out, u))]
            if sizes:
                size, f = max(sizes)
                if f not in seen:
                    seen.add(f)
                    total += size
                    parts.append(f"{f.name} {size}")
    return total, parts


def check_site(out: Path, *, forbidden: Sequence[str], pii: Sequence[str] = (), font_missing: str = "",
               budget_bytes: int = 150_000, reserved: Sequence[str] = ()) -> list[Issue]:
    """`forbidden`: private names, blocked in every file; `pii`: blocked in every file except PDFs."""
    out = Path(out)
    issues: list[Issue] = []
    reserved_l = {r.lower() for r in reserved}
    htmls = sorted(out.rglob("*.html"))

    for f in htmls:
        rel = f.relative_to(out).as_posix()
        page = _parse(_read(f))
        for tag, url in _page_urls(page):
            if url.startswith("/") and not url.startswith("//"):
                if _first_segment(url) in reserved_l:
                    continue  # served by the project repo's own Pages site
                if _resolve(out, url) is None:
                    issues.append(Issue("link", rel, f"{url} does not resolve to a file in the build"))
        for tag, a in page.tags:
            if tag == "link" and set(a.get("rel", "").lower().split()) <= _PASSIVE_RELS:
                continue
            urls = []
            if tag == "link" and a.get("href"):
                urls.append(a["href"])
            if tag in _FETCH_TAGS:
                if a.get("src"):
                    urls.append(a["src"])
                if a.get("srcset"):
                    urls.extend(_srcset(a["srcset"]))
            for url in urls:
                if not _is_local(url):
                    issues.append(Issue("external-resource", rel, f"<{tag}> loads {url}"))
        for css in page.styles:
            for url in _css_urls(css):
                if not _is_local(url):
                    issues.append(Issue("external-resource", rel, f"CSS loads {url}"))
    for f in sorted(out.rglob("*.css")):
        for url in _css_urls(_read(f)):
            if not _is_local(url):
                issues.append(Issue("external-resource", f.relative_to(out).as_posix(), f"CSS loads {url}"))

    home = out / "index.html"
    if home.is_file():
        text = _read(home)
        total, parts = _budget_bytes(out, text, _parse(text))
        if total > budget_bytes:
            issues.append(Issue("budget", "index.html",
                                f"first load is {total} bytes, over {budget_bytes} ({', '.join(parts)})"))

    issues += check_thumbnails((rel, f"card image {url}", img) for rel, url, img in card_images(out))

    names, pii_needles = _needles(forbidden), _needles(pii)
    for f in sorted(out.rglob("*")):
        issues += _scan_file(f, f.relative_to(out).as_posix(), names, pii_needles)

    for d in sorted(p for p in out.iterdir() if p.is_dir()):
        if d.name.lower() in reserved_l:
            issues.append(Issue("project-folder", d.name, "top-level folder is reserved for a project repo"))

    if font_missing:
        issues.append(Issue("glyph", "assets/fonts/hk-sans.woff2",
                            f"characters missing from the font: {font_missing}"))
    return issues


def _git_files(repo_root: Path) -> list[str]:
    names: list[str] = []
    for args in (["ls-files"], ["ls-files", "--others", "--exclude-standard"]):
        r = subprocess.run(["git", *args, "-z"], cwd=repo_root, capture_output=True, text=True, check=True)
        names.extend(n for n in r.stdout.split("\0") if n)
    return sorted(set(names))


def check_sources(repo_root: Path, forbidden: Sequence[str], *, pii: Sequence[str] = (),
                  skip: Sequence[str] = ()) -> list[Issue]:
    """Tracked files and untracked-but-not-ignored files must not hold a private string (`forbidden`
    everywhere, `pii` everywhere except PDFs), and their PDFs no review wording either.

    `skip` lists repo-relative folders to leave out: the site folder, which check_site scans in full
    (during a public build the tracked docs/ is about to be replaced by the checked staging folder)."""
    repo_root = Path(repo_root)
    names, pii_needles = _needles(forbidden), _needles(pii)
    prefixes = tuple(s.strip("/") + "/" for s in skip if s.strip("/"))
    issues = []
    try:
        files = _git_files(repo_root)
    except (OSError, subprocess.CalledProcessError) as e:
        why = (getattr(e, "stderr", "") or "").strip() or str(e)
        return [Issue("private", "git", f"the tracked-source scan could not run: {why}")]
    for name in files:
        if prefixes and name.startswith(prefixes):
            continue
        f = repo_root / name
        found = _scan_file(f, name, names, pii_needles)
        # review wording is a rule for the site; in the sources only PDFs are held to it
        issues += [i for i in found if i.rule != "review-wording" or f.suffix.lower() == ".pdf"]
    return issues
