"""Build a static Unicode subset from resolved Moji assignments, entirely offline."""
import argparse
import json
import re
import zlib
from io import BytesIO
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.recordingPen import DecomposingRecordingPen, RecordingPen
from fontTools.pens.reverseContourPen import ReverseContourPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

EM = 1000


def project_path(shape):
    """Match engine.js outlinePath, including the closing Bezier."""
    pen = RecordingPen()

    def xy(point):
        p = point.get("pos", point)
        return p["x"], p["y"]

    for contour in shape["contours"]:
        points = contour["points"]
        if not points or not contour["closed"]:
            raise ValueError("閉じた輪郭が必要です")
        pen.moveTo(xy(points[0]))
        for a, b in zip(points, points[1:] + points[:1]):
            out = a.get("handleOut") or a.get("handle_out")
            inc = b.get("handleIn") or b.get("handle_in")
            if out or inc:
                pen.curveTo(xy(out or a), xy(inc or b), xy(b))
            elif b is not points[0]:
                pen.lineTo(xy(b))
        pen.closePath()
    return pen


def build_font(assignments, sources, fmt, family="Moji Mix"):
    """Map each character to a source key or a project shape. Sources are bytes."""
    if fmt not in ("ttf", "otf") or not 1 <= len(assignments) <= 4096:
        raise ValueError("TTF/OTF、1〜4096文字に対応しています")
    if not isinstance(family, str) or not re.fullmatch(r"[\w ー-]{1,32}", family):
        raise ValueError("書体名は32文字以内の文字・数字・空白・ハイフン・下線で指定してください。")
    family = family.strip()
    if not any(c.isalnum() for c in family):
        raise ValueError("書体名には文字か数字を含めてください。")
    # CFF and PostScript identifiers require ASCII even for Japanese families.
    ascii_name = re.sub(r"[^A-Za-z0-9_-]", "", family) or "Moji"
    if family != "Moji Mix":
        ascii_name += f"-{zlib.crc32(family.encode()):08X}"
    ps_name = ascii_name + "-Regular"
    cff_family = family if family.isascii() else ascii_name
    ttf = fmt == "ttf"
    builder = FontBuilder(EM, isTTF=ttf)
    cache, glyphs, metrics, cmap = {}, {}, {}, {}
    top, bottom = 880, -120

    def add(name, path, width, units, quadratic):
        nonlocal top, bottom
        if not 16 <= units <= 16384:
            raise ValueError("Invalid units per em")
        scale = EM / units
        advance = round(width * scale)
        if not 0 <= advance <= 32767:
            raise ValueError("Invalid advance")
        dest = TTGlyphPen(None) if ttf else T2CharStringPen(advance, None)
        pen = Cu2QuPen(dest, 0.5) if ttf else dest
        if quadratic != ttf:
            pen = ReverseContourPen(pen)
        scaled = RecordingPen()
        path.replay(TransformPen(scaled, (scale, 0, 0, scale, 0, 0)))
        bounds = BoundsPen(None)
        scaled.replay(bounds)
        left, low, right, high = bounds.bounds or (0, 0, 0, 0)
        if max(map(abs, (left, low, right, high))) > 16000:
            raise ValueError("Invalid outline bounds")
        top, bottom = max(top, round(high)), min(bottom, round(low))
        scaled.replay(pen)
        glyphs[name] = dest.glyph() if ttf else dest.getCharString()
        metrics[name] = advance, round(left)

    add(".notdef", RecordingPen(), 500, EM, True)
    for char, key in assignments.items():
        if len(char) != 1 or 0xD800 <= ord(char) <= 0xDFFF or ord(char) < 32:
            raise ValueError(f"単一の文字を指定してください {char!r}")
        name = f"u{ord(char):05X}"
        cmap[ord(char)] = name
        if isinstance(key, dict):
            add(name, project_path(key), key["width"], key["em"], False)
            continue
        if key not in sources:
            raise ValueError(f"書体が未指定です {key}")
        if key not in cache:
            font = TTFont(BytesIO(sources[key]))
            cache[key] = font, font.getGlyphSet(), font.getBestCmap() or {}
        font, outlines, mapping = cache[key]
        if ord(char) not in mapping:
            raise ValueError(f"{key} に {char} がありません")
        glyph = outlines[mapping[ord(char)]]
        path = DecomposingRecordingPen(outlines, reverseFlipped=True)
        glyph.draw(path)
        if not path.value and not char.isspace():
            raise ValueError(f"{char} の輪郭がありません")
        add(name, path, glyph.width, font["head"].unitsPerEm, "glyf" in font)

    builder.setupGlyphOrder(list(glyphs))
    builder.setupCharacterMap(cmap)
    if ttf:
        builder.setupGlyf(glyphs)
    else:
        builder.setupCFF(ps_name, {"FullName": cff_family + " Regular",
                         "FamilyName": cff_family, "Weight": "Regular"}, glyphs, {})
    builder.setupHorizontalMetrics(metrics)
    builder.setupHorizontalHeader(ascent=top, descent=bottom)
    builder.setupNameTable({"familyName": family, "styleName": "Regular",
                            "psName": ps_name, "fullName": family + " Regular"})
    builder.setupOS2(sTypoAscender=top, sTypoDescender=bottom,
                     usWinAscent=top, usWinDescent=-bottom)
    builder.setupPost()
    result = BytesIO()
    builder.save(result)
    return result.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--family", default="Moji Mix")
    parser.add_argument("--source", action="append", default=[], metavar="KEY=FILE")
    args = parser.parse_args()
    sources = {key: Path(path).read_bytes() for key, path in
               (item.split("=", 1) for item in args.source)}
    data = build_font(json.loads(args.manifest.read_text(encoding="utf-8")),
                      sources, args.output.suffix[1:].lower(), args.family)
    with args.output.open("xb") as out:
        out.write(data)
