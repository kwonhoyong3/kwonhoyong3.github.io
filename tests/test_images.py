import os
from pathlib import Path

from PIL import Image

from hk.images import og_image, webp_variants


def _png(path: Path, size, mode="RGB", color=(10, 20, 30)):
    Image.new(mode, size, color).save(path)
    return path


def _sideways_jpeg(path: Path, size):
    """A JPEG stored sideways: EXIF orientation 6 tells viewers to turn it 90 degrees clockwise."""
    exif = Image.Exif()
    exif[0x0112] = 6
    Image.new("RGB", size, (10, 20, 30)).save(path, "JPEG", exif=exif)
    return path


def test_exif_orientation_applied(tmp_path):
    img = webp_variants(_sideways_jpeg(tmp_path / "r.jpg", (200, 100)), tmp_path / "out", "/a", (360,))
    assert (img.width, img.height) == (100, 200)


def test_og_image_capped_and_upright(tmp_path):
    assert og_image(_png(tmp_path / "big.png", (1200, 1600)), tmp_path / "a.jpg") == (600, 800)
    assert og_image(_png(tmp_path / "small.png", (354, 472)), tmp_path / "b.jpg") == (354, 472)   # no upscaling
    assert og_image(_sideways_jpeg(tmp_path / "r.jpg", (800, 400)), tmp_path / "c.jpg") == (400, 800)
    with Image.open(tmp_path / "a.jpg") as im:
        assert im.format == "JPEG" and im.size == (600, 800)


def test_variants_and_srcset(tmp_path):
    src = _png(tmp_path / "x.png", (1000, 600))
    img = webp_variants(src, tmp_path / "out", "/assets/img", (360, 720))
    assert img.srcset == "/assets/img/x-360.webp 360w, /assets/img/x-720.webp 720w"
    assert (img.src, img.width, img.height) == ("/assets/img/x-720.webp", 720, 432)
    assert (tmp_path / "out" / "x-360.webp").exists()


def test_no_upscale(tmp_path):
    src = _png(tmp_path / "p.png", (354, 472))
    img = webp_variants(src, tmp_path / "out", "/assets/img", (270, 540))
    assert img.srcset == "/assets/img/p-270.webp 270w, /assets/img/p-354.webp 354w"
    assert (img.width, img.height) == (354, 472)
    assert not (tmp_path / "out" / "p-540.webp").exists()


def test_rgba_flattened(tmp_path):
    src = _png(tmp_path / "t.png", (400, 400), "RGBA", (0, 0, 0, 0))
    webp_variants(src, tmp_path / "out", "/a", (200,))
    px = Image.open(tmp_path / "out" / "t-200.webp").convert("RGB").getpixel((5, 5))
    assert all(c >= 253 for c in px)


def test_cache_keeps_existing(tmp_path):
    src = _png(tmp_path / "c.png", (400, 400))
    webp_variants(src, tmp_path / "out", "/a", (200,))
    out = tmp_path / "out" / "c-200.webp"
    os.utime(out, (src.stat().st_mtime + 100,) * 2)
    before = out.stat().st_mtime_ns
    webp_variants(src, tmp_path / "out", "/a", (200,))
    assert out.stat().st_mtime_ns == before
