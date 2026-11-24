import io
from pathlib import Path

from fontTools.ttLib import TTFont

from hk.fonts import build_font, collect_text

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / "static/fonts/PretendardVariable.woff2"
CREDIT_IDS = (0, 7, 9)   # copyright, trademark and designer keep the original credit


def test_renamed_and_axis(site):
    font = TTFont(site / "assets/fonts/hk-sans.woff2")
    assert font["name"].getDebugName(1) == "HK Sans"
    for rec in font["name"].names:
        if rec.nameID not in CREDIT_IDS:
            assert "Pretendard" not in rec.toUnicode(), (rec.nameID, rec.toUnicode())
    instances = [font["name"].getDebugName(i.postscriptNameID) for i in font["fvar"].instances]
    assert "HKSans-Thin" in instances and "HKSans-Black" in instances
    assert all(" " not in n for n in instances)
    axes = {a.axisTag: (a.minValue, a.maxValue) for a in font["fvar"].axes}
    assert axes["wght"] == (45, 930)


def test_covers_all_site_text(site):
    text = collect_text(sorted(site.rglob("*.html")))
    cmap = TTFont(site / "assets/fonts/hk-sans.woff2").getBestCmap()
    lacking = {ch for ch in text if not ch.isspace() and ord(ch) not in cmap}
    assert not lacking, lacking


def test_size(site):
    assert (site / "assets/fonts/hk-sans.woff2").stat().st_size <= 40_000


def test_ofl_shipped(site):
    assert (site / "assets/fonts/OFL.txt").read_bytes() == (REPO / "static/fonts/OFL-Pretendard.txt").read_bytes()
    assert not (site / "assets/fonts/PretendardVariable.woff2").exists()


def test_build_font_is_byte_stable(tmp_path, monkeypatch):
    # a recalculated timestamp would read 12345 here, and could differ between two runs
    import fontTools.ttLib.tables._h_e_a_d as head
    monkeypatch.setattr(head, "timestampNow", lambda: 12345)
    a, b = tmp_path / "a.woff2", tmp_path / "b.woff2"
    build_font(SRC, a, "Hoyong Kwon 권호용")
    build_font(SRC, b, "Hoyong Kwon 권호용")
    assert a.read_bytes() == b.read_bytes()
    assert TTFont(a)["head"].modified == TTFont(SRC)["head"].modified


def test_missing_reported(tmp_path):
    report = build_font(SRC, tmp_path / "out.woff2", "a\U0001d538")
    assert report.missing == "\U0001d538"


def test_collect_text(tmp_path):
    page = tmp_path / "p.html"
    page.write_text('<p title="툴팁">A &amp; 가</p><script>var x="스크립트";</script>'
                    '<style>.a{content:"스타일"}</style><img alt="대체"><a aria-label="라벨">b</a>', encoding="utf-8")
    text = collect_text([page])
    for ch in "툴팁A& 가대체라벨b":
        assert ch in text
    assert "스" not in text and "크" not in text
