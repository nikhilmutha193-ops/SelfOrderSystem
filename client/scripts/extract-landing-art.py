"""Lift the drawings out of the Benne Kaffi design file into a TypeScript module of SVG strings.

usage (from client/):
  python scripts/extract-landing-art.py <Main.dc.html> src/features/landing/site/drawings.ts src/features/landing/site/keyframes.css

Main.dc.html is the design canvas file (project/Main.dc.html of the Benne Kaffi website design).
"""
import json
import re
import sys

src = open(sys.argv[1], encoding="utf8").read()

KEYFRAMES = re.findall(r"@keyframes ([a-z]+)\{", src)


def rename(text: str) -> str:
    # animation: name ... -> animation: bk-name ...
    names = "|".join(sorted(set(KEYFRAMES), key=len, reverse=True))
    text = re.sub(r"(animation:\s*)(" + names + r")\b", r"\1bk-\2", text)
    # The reels pause and play through a CSS variable set on the stage.
    text = re.sub(r"animation-play-state:\s*\{\{\s*r[a-f]\.run\s*\}\}", "animation-play-state: var(--run, running)", text)
    if "{{" in text:
        raise SystemExit("a template hole is left in: " + text[:200])
    return text


def svg_at(start: int) -> str:
    """The whole <svg> element that opens at `start`, nested ones included."""
    depth = 0
    for m in re.finditer(r"<svg\b|</svg>", src[start:]):
        depth += 1 if m.group(0) == "<svg" else -1
        if depth == 0:
            return src[start : start + m.end()]
    raise SystemExit("unbalanced svg")


def grab(marker: str, nth: int = 0) -> str:
    """The svg whose opening tag holds `marker` (the nth such svg)."""
    pos = -1
    for _ in range(nth + 1):
        pos = src.index(marker, pos + 1)
    start = src.rindex("<svg", 0, pos + 4)
    if src.find(">", start) < pos:
        raise SystemExit("marker is not in an svg opening tag: " + marker)
    return svg_at(start)


def strip_style(svg: str) -> str:
    """Drop the outer svg's style attribute: the page's CSS places it."""
    head_end = svg.index(">")
    head = re.sub(r'\sstyle="[^"]*"', "", svg[:head_end])
    return head + svg[head_end:]


def add_class(svg: str, cls: str) -> str:
    head_end = svg.index(">")
    head = svg[:head_end]
    if 'class="' in head:
        head = re.sub(r'class="([^"]*)"', lambda m: f'class="{m.group(1)} {cls}"', head, count=1)
    else:
        head = head.replace("<svg", f'<svg class="{cls}"', 1)
    return head + svg[head_end:]


art = {}
art["DEFS"] = grab('<svg width="0" height="0"')
art["LEAF_LEFT"] = grab("animation: sway 9s")
art["LEAF_RIGHT"] = grab("animation: sway 11s")
art["WORD_BENNE"] = strip_style(grab('aria-label="Benne"'))
art["WORD_KAFFI"] = strip_style(grab('aria-label="Kaffi"'))
# The two plates at the bottom of the hero and the two snacks floating over it.
hero_bits = [m.start() for m in re.finditer(r'<svg viewBox="0 0 300 300" style="display: block; width: 100%">', src)]
art["PLATE_LEFT"] = svg_at(hero_bits[0])
art["PLATE_RIGHT"] = svg_at(hero_bits[1])
art["VADA"] = grab("animation: bob 6s")
art["IDLI"] = grab("animation: bob 7.5s")
art["POUR"] = strip_style(grab('class="pour"'))
art["JAIPUR"] = grab('aria-label="An animated view of Jaipur')
art["DIYA_LEFT"] = grab('viewBox="-30 -44 60 60" width="60"', 0)
art["DIYA_RIGHT"] = grab('viewBox="-30 -44 60 60" width="60"', 1)
art["TABLE_WIDE"] = strip_style(grab('class="jd"'))
art["TABLE_NARROW"] = strip_style(grab('class="jm"'))
reels = [
    "Batter spreading on a hot tawa",
    "Coffee poured from a rising tumbler",
    "A steamer lid lifting",
    "Three vadas bobbing",
    "A wide, flat tatte idli",
    "Milo filling a Benne Kaffi takeaway cup",
]
for key, label in zip("ABCDEF", reels):
    art["REEL_" + key] = grab('aria-label="' + label)
art["KAFFI_FILTER"] = grab('aria-label="A brass coffee filter')
art["SHOP"] = strip_style(grab('aria-label="The Benne Kaffi cafe front'))
art["MAP_PIN"] = strip_style(grab('viewBox="-80 -150 160 200"'))

# Decorative pieces are hidden from screen readers; the page says the same in words.
for key in ("LEAF_LEFT", "LEAF_RIGHT", "PLATE_LEFT", "PLATE_RIGHT", "VADA", "IDLI"):
    if 'aria-hidden' not in art[key][: art[key].index(">")]:
        art[key] = art[key].replace("<svg", '<svg aria-hidden="true" focusable="false"', 1)



def fit_kolam(svg: str, old_scale: str, new_scale: str) -> str:
    """The kolam on a table: kept inside the table's surface, with lines of one even width.

    The design stretches the wide table's kolam (scale 1.8 x 0.55) so far that its top and bottom petals run past
    the yellow surface and are sliced off by its clip, and the uneven stretch makes the lines thick at the sides and
    thin at the top. Every petal must satisfy (x / 662)^2 + (y / 188)^2 < 1 on the wide table.
    """
    start = svg.index('<g clip-path="url(#cl')
    end = svg.index("</g></g>", start) + len("</g></g>")
    kolam = svg[start:end]
    if old_scale != new_scale:
        assert kolam.count(old_scale) == 1, "the kolam's scale changed in the design"
        kolam = kolam.replace(old_scale, new_scale)
    kolam = kolam.replace('stroke-width="5"', 'stroke-width="3.5"', 1)
    kolam = kolam.replace("<path ", '<path vector-effect="non-scaling-stroke" ').replace(
        "<circle ", '<circle vector-effect="non-scaling-stroke" '
    )
    return svg[:start] + kolam + svg[end:]


art["TABLE_WIDE"] = fit_kolam(art["TABLE_WIDE"], "scale(1.8 0.55)", "scale(1.62 0.5)")
art["TABLE_NARROW"] = fit_kolam(art["TABLE_NARROW"], "scale(0.92 0.86)", "scale(0.88 0.82)")
art["TABLE_WIDE"] = add_class(art["TABLE_WIDE"], "bk-table__art")
art["TABLE_NARROW"] = add_class(art["TABLE_NARROW"], "bk-table__art")

out = [
    "/* Generated from the Benne Kaffi website design (claude.ai design canvas) by scripts/extract-landing-art.py; rerun it on a new copy of the design instead of editing by hand. */",
    "/* Drawings only: every word, link and number on the page comes from the landing page settings. */",
    "/* eslint-disable */",
    "",
]
total = 0
for key, value in art.items():
    value = rename(value)
    total += len(value)
    out.append(f"export const {key} = {json.dumps(value, ensure_ascii=False)};")
    out.append("")
open(sys.argv[2], "w", encoding="utf8", newline="\n").write("\n".join(out))

# The keyframes, renamed the same way.
frames = re.findall(r"@keyframes [a-z]+\{.*", src)
css = "\n".join(re.sub(r"@keyframes ([a-z]+)\{", r"@keyframes bk-\1{", f) for f in frames)
open(sys.argv[3], "w", encoding="utf8", newline="\n").write(
    "/* The design's animations, named bk-* so they cannot clash with Tailwind's (made by scripts/extract-landing-art.py). */\n" + css + "\n"
)
print(len(art), "drawings,", total, "characters;", len(frames), "keyframes")
