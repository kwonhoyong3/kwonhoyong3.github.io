"""Site font: a subset of Pretendard Variable (OFL-1.1) renamed "HK Sans" (the OFL's Reserved Font Name rule)."""
from __future__ import annotations

import hashlib
import io
import os
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import Iterable

from fontTools import subset
from fontTools.ttLib import TTFont

# ASCII plus the punctuation and symbols that site.js / hero.js or future copy may use.
SAFETY = "".join(chr(c) for c in range(0x20, 0x7F)) + "–—‘’“”…·•→←↑↓↗↘©®™°±×€"
FEATURES = ["kern", "liga", "calt", "tnum", "case", "ccmp", "locl"]
RENAMED_NAME_IDS = (1, 3, 4, 6, 16, 18, 21, 25)
CACHE_DIR = Path(__file__).resolve().parents[1] / ".cache/fonts"
_TEXT_ATTRS = ("alt", "title", "aria-label")


@dataclass(frozen=True)
class FontReport:
    glyphs: int
    bytes: int
    missing: str


class _TextCollector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self._skip += 1
        self.parts.extend(v for k, v in attrs if k in _TEXT_ATTRS and v)

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if not self._skip:
            self.parts.append(data)


def collect_text(html_paths: Iterable[Path]) -> str:
    """Text nodes plus alt/title/aria-label values of the given HTML files (script and style contents skipped)."""
    parser = _TextCollector()
    for path in html_paths:
        parser.feed(Path(path).read_text(encoding="utf-8"))
    parser.close()
    return "".join(parser.parts)


def missing_chars(cmap: dict[int, str], text: str) -> str:
    """The printable, non-space characters of `text` that `cmap` has no glyph for, sorted, each once."""
    return "".join(sorted({ch for ch in text if ord(ch) not in cmap and not ch.isspace() and ch.isprintable()}))


def font_gaps(font_file: Path, text: str) -> str:
    """missing_chars for a built font file (used to check an existing site without building it)."""
    return missing_chars(TTFont(font_file).getBestCmap(), text)


def _decoded_ttf(source: Path) -> Path:
    """Cache the WOFF2 source as TTF: fontTools rebuilds WOFF2 glyf in pure Python (~15 s), a TTF loads fast.

    The cached copy keeps the source's head.modified, so builds are byte-identical ("-v2": earlier caches
    were stamped with the time they were made)."""
    data = Path(source).read_bytes()
    cached = CACHE_DIR / f"{Path(source).stem}-{hashlib.sha256(data).hexdigest()[:16]}-v2.ttf"
    if not cached.is_file():
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        font = TTFont(io.BytesIO(data), recalcTimestamp=False)
        font.flavor = None
        tmp = cached.with_name(f".{cached.name}.{os.getpid()}.tmp")
        try:
            font.save(tmp)
            os.replace(tmp, cached)
        finally:
            tmp.unlink(missing_ok=True)
    return cached


def _rename(font: TTFont) -> None:
    """Replace the Reserved Font Name in the family and PostScript names, including the PostScript names
    of the named instances (fvar); PostScript names get no spaces. Credits (IDs 0, 7, 9) keep it."""
    ps_ids = {6, 25}
    if "fvar" in font:
        ps_ids |= {i.postscriptNameID for i in font["fvar"].instances if i.postscriptNameID not in (None, 0xFFFF)}
    for rec in font["name"].names:
        if rec.nameID in RENAMED_NAME_IDS or rec.nameID in ps_ids:
            value = rec.toUnicode()
            new = value.replace("Pretendard Variable", "HK Sans").replace("PretendardVariable", "HKSans")
            new = new.replace("Pretendard", "HK Sans")
            if rec.nameID in ps_ids:
                new = new.replace(" ", "")
            rec.string = new


def build_font(source: Path, out_file: Path, text: str) -> FontReport:
    """Subset `source` to `text` + SAFETY, rename the family, write WOFF2 to `out_file`.

    The output keeps the source's timestamp (no recalcTimestamp), so the same text gives the same bytes."""
    font = TTFont(_decoded_ttf(Path(source)), recalcTimestamp=False)
    missing = missing_chars(font.getBestCmap(), text)
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = FEATURES
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.hinting = False
    options.notdef_outline = True
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes={ord(ch) for ch in text + SAFETY})
    subsetter.subset(font)
    _rename(font)
    font.flavor = "woff2"
    out_file = Path(out_file)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    font.save(out_file)
    return FontReport(glyphs=font["maxp"].numGlyphs, bytes=out_file.stat().st_size, missing=missing)
