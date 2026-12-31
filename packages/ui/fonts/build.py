"""Builds the web fonts in ../src/fonts from Fixel's variable font (https://github.com/MacPaw/Fixel).

Run by hand when the fonts change; the output is committed.

    python3 -m venv /tmp/fonts && /tmp/fonts/bin/pip install -r requirements.txt
    /tmp/fonts/bin/python build.py path/to/FixelVariable.ttf

Fixel's licence (OFL 1.1) reserves no font name, so the changed files keep it. Two changes are made:
tabular digits get the plain zero in place of the slashed one, and all share one advance width.
"""

import copy
import hashlib
import io
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables.TupleVariation import TupleVariation
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.varLib.iup import iup_delta

# fonts/variable/FixelVariable.ttf at commit 514fd02ea7d70668ed3dd09fb2674ba6f70d61ee.
SOURCE_SHA256 = "2aff3f3b59a2ece963b86d78073a39b1759aec2f69d930cd7580365185c02eb6"
OUTPUT = Path(__file__).resolve().parent.parent / "src" / "fonts"

# The variable font's width axis: 87.5 is the Text design and 100 the Display design.
FACES = {
    "text": {"wdth": 87.5, "wght": (400, 400, 600)},
    "display": {"wdth": 100, "wght": 700},
}
# Must equal the unicode-range of each face in ../src/fonts.css.
SUBSETS = {
    "latin": "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,"
    "U+2122,U+2190-2193,U+2212,U+2215,U+2248,U+2264-2265",
    "latin-ext": "U+0100-0130,U+0132-0151,U+0154-02BA,U+1E00-1EFF",
    "cyrillic": "U+0301,U+0400-052F,U+20B4,U+2116",
}
FIGURE_FOUR_AND_NINE = ("four.tf", "nine.tf")
LICENSE_URL = "https://openfontlicense.org"
NAMES = {
    0: "Copyright (c) 2023 MacPaw Way Ltd., (https://macpaw.com)",
    13: "This Font Software is licensed under the SIL Open Font License, Version 1.1.",
    14: LICENSE_URL,
}


def deltas_by_region(font, glyph):
    """Every point delta of a glyph, the four phantom points included, keyed by variation region."""
    coordinates, control = font["glyf"]._getCoordinatesAndControls(glyph, font["hmtx"].metrics)
    result = {}
    for variation in font["gvar"].variations[glyph]:
        deltas = variation.coordinates
        if None in deltas:
            deltas = iup_delta(deltas, coordinates, control.endPts)
        key = tuple(sorted(variation.axes.items()))
        previous = result.get(key, [(0, 0)] * len(deltas))
        result[key] = [(a + c, b + d) for (a, b), (c, d) in zip(previous, deltas)]
    return result


def redraw_figure(font, target, outline_of, width_of):
    """Gives `target` the outline of one glyph, centred in the advance width of another."""
    glyphs, metrics = font["glyf"], font["hmtx"]
    advance = metrics[width_of][0]
    shift = round((advance - metrics[outline_of][0]) / 2)
    outline = deltas_by_region(font, outline_of)
    width = deltas_by_region(font, width_of)
    # A simple glyph's outline points, or the offsets of a composite glyph's components.
    points = len(glyphs._getCoordinatesAndControls(outline_of, metrics.metrics)[0]) - 4

    variations = []
    for region in sorted({*outline, *width}):
        own = outline.get(region, [(0, 0)] * (points + 4))
        phantom = width.get(region, [(0, 0)] * 4)[-4:]
        # Half of the difference in how the two advances grow keeps the outline centred.
        drift = ((phantom[1][0] - phantom[0][0]) - (own[-3][0] - own[-4][0])) / 2
        shifted = [(x + drift, y) for x, y in own[:points]]
        deltas = [(round(x), round(y)) for x, y in [*shifted, *phantom]]
        variations.append(TupleVariation(dict(region), deltas))

    glyph = copy.deepcopy(glyphs[outline_of])
    if glyph.isComposite():
        for component in glyph.components:
            component.x += shift
    else:
        glyph.coordinates.translate((shift, 0))
    glyph.recalcBounds(glyphs)
    glyphs[target] = glyph
    metrics[target] = (advance, glyph.xMin)
    font["gvar"].variations[target] = variations
    advances = font["HVAR"].table.AdvWidthMap.mapping
    advances[target] = advances[width_of]


def prepare(path):
    font = TTFont(path, recalcTimestamp=False)
    # Both digits first: each takes its width from the slashed zero before that zero is redrawn.
    for figure in FIGURE_FOUR_AND_NINE:
        redraw_figure(font, figure, figure, "zero.tf")
    redraw_figure(font, "zero.tf", "zero", "zero.tf")
    names = font["name"]
    for name_id, value in NAMES.items():
        names.setName(value, name_id, 3, 1, 0x409)
    return font


def compiled(font):
    """The font as file bytes. A reread font is a safe copy, unlike a deepcopy of lazily loaded tables."""
    buffer = io.BytesIO()
    font.save(buffer)
    return buffer.getvalue()


def write(face, unicodes, destination):
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = [*options.layout_features, "tnum", "lnum", "case"]
    options.name_IDs = [*options.name_IDs, *NAMES]
    font = TTFont(io.BytesIO(face), recalcTimestamp=False)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=subset.parse_unicodes(unicodes))
    subsetter.subset(font)
    subset.save_font(font, destination, options)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: build.py path/to/FixelVariable.ttf")
    source = Path(sys.argv[1])
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256:
        sys.exit(f"{source} is not the pinned FixelVariable.ttf")
    prepared = compiled(prepare(source))
    for face_name, location in FACES.items():
        # No new timestamps: the same source gives the same bytes and so the same file hashes.
        unpinned = TTFont(io.BytesIO(prepared), recalcTimestamp=False)
        face = compiled(instantiateVariableFont(unpinned, location))
        for subset_name, unicodes in SUBSETS.items():
            destination = OUTPUT / f"fixel-{face_name}-{subset_name}.woff2"
            write(face, unicodes, destination)
            print(destination.name, destination.stat().st_size)


if __name__ == "__main__":
    main()
