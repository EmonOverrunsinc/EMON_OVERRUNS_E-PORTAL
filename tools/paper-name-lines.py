"""Draws public/paper-name.svg: the fine lines in a few places of every printed paper. Where a letter of EMON OVERRUNS stands the
lines step up by half a space, so the words are seen only when you look closely. Run: python3 tools/paper-name-lines.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

WORDS, FONT = "EMON OVERRUNS", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
WIDTH, GAP, LINES = 150, .7, 27  # mm: the piece, from line to line; and the number of lines
CAP, SPACE, RAMP = 10.2, 1.3, .22  # mm: height of the letters, more space between them, half the length of a step
PX = 20                       # drawing dots in a mm

font = ImageFont.truetype(FONT, round(CAP / .729 * PX))
pic = Image.new("L", (WIDTH * PX, round(GAP * LINES * PX)), 0)
pen, base = ImageDraw.Draw(pic), round((GAP * LINES + CAP) / 2 * PX)
wide = sum(font.getlength(c) + SPACE * PX for c in WORDS)
x = (WIDTH * PX - wide + SPACE * PX) / 2
for c in WORDS:
    pen.text((x, base), c, font=font, fill=255, anchor="ls")
    x += font.getlength(c) + SPACE * PX


def thin(p, eps):  # leaves out the points that lie on a straight line
    if len(p) < 3:
        return p
    (x0, y0), (x1, y1) = p[0], p[-1]
    d = [abs(y - (y0 + (y1 - y0) * (x - x0) / (x1 - x0))) for x, y in p]
    i = max(range(len(p)), key=d.__getitem__)
    return thin(p[:i + 1], eps)[:-1] + thin(p[i:], eps) if d[i] > eps else [p[0], p[-1]]


path = inside = ""
for n in range(LINES):
    y = (n + .5) * GAP
    row = [pic.getpixel((i, round(y * PX))) > 127 for i in range(pic.width)]
    r, total = round(RAMP * PX), [0]
    for v in row:
        total.append(total[-1] + v)
    pts, cut = [], (n * 7 % 5) * .8  # the lines do not all end at the same place: no box is seen
    for i in range(round(cut * PX), round((WIDTH - cut) * PX) + 1, 2):
        a, b = max(0, i - r), min(pic.width, i + r)
        pts.append((i / PX, y - GAP / 2 * (total[b] - total[a]) / (b - a)))
    pts = thin(pts, .035)
    path += f"M{pts[0][0]:g} {pts[0][1]:.2f}L" + " ".join(f"{a:.1f} {b:.2f}" for a, b in pts[1:])

    # the letters again over the same line: a little darker
    for i in range(1, len(pts)):
        (x0, y0), (x1, y1) = pts[i - 1], pts[i]
        if y0 < y - GAP / 4 and y1 < y - GAP / 4:
            inside += f"M{x0:.1f} {y0:.2f}L{x1:.1f} {y1:.2f}"
out = Path(__file__).parent.parent / "public/paper-name.svg"
H = round(GAP * LINES, 1)
out.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}mm" height="{H}mm" viewBox="0 0 {WIDTH} {H}">'
               f'<g fill="none" stroke="#1d4fb0" stroke-opacity=".17"><path stroke-width=".12" d="{path}"/><path stroke-width=".2" d="{inside}"/></g></svg>\n')
print(out, out.stat().st_size, "bytes")
