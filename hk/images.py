"""Images: WebP variants for responsive images, and the social preview JPEG."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps

OG_MAX_WIDTH = 600


@dataclass(frozen=True)
class Img:
    src: str
    srcset: str
    width: int
    height: int


def flatten(im: Image.Image) -> Image.Image:
    """RGB copy of `im`; transparency is composited onto white (the colour of the figure frame)."""
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.getchannel("A"))
        return bg
    return im.convert("RGB")


def _open_upright(src: Path) -> Image.Image:
    """The image at `src` turned as its EXIF orientation says, flattened to RGB."""
    with Image.open(src) as opened:
        return flatten(ImageOps.exif_transpose(opened))


def og_image(src: Path, dst: Path, max_width: int = OG_MAX_WIDTH) -> tuple[int, int]:
    """Write the og:image JPEG: upright, at most `max_width` wide (never upscaled). Returns its size."""
    im = _open_upright(Path(src))
    if im.width > max_width:
        im = im.resize((max_width, round(im.height * max_width / im.width)), Image.LANCZOS)
    im.save(dst, "JPEG", quality=85, optimize=True)
    return im.size


def webp_variants(src: Path, out_dir: Path, url_prefix: str,
                  widths: tuple[int, ...], quality: int = 82) -> Img:
    src, out_dir = Path(src), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    prefix = url_prefix.rstrip("/")
    im = _open_upright(src)
    ow, oh = im.size
    sizes = sorted({min(w, ow) for w in widths})
    parts = []
    for w in sizes:
        h = round(oh * w / ow)
        out = out_dir / f"{src.stem}-{w}.webp"
        if not (out.exists() and out.stat().st_mtime >= src.stat().st_mtime):
            im.resize((w, h), Image.LANCZOS).save(out, "WEBP", quality=quality)
        parts.append((f"{prefix}/{out.name}", w, h))
    srcset = ", ".join(f"{u} {w}w" for u, w, _ in parts)
    url, w, h = parts[-1]
    return Img(url, srcset, w, h)
