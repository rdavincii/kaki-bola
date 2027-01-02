"""
Kaki Stencil: the game's own lettering, drawn here as plain polygons.

It is a condensed block stencil with cut corners, like the numbers sprayed on a block of flats.
Every letter is made of separate pieces with no holes, so the same outlines work as a web font for
the interface and as flat shapes painted on the courts in 3D.

Run from the project folder (needs Python with fonttools and brotli, only to rebuild the font):

  python scripts/ui/font/build.py            writes the font and src/data/lettering.ts
  python scripts/ui/font/build.py --sheet F  also draws a specimen picture to F (needs Pillow)
"""
import sys
from pathlib import Path

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

ROOT = Path(__file__).resolve().parents[3]
FONT = ROOT / 'src/ui/fonts/kaki-stencil.woff2'
DATA = ROOT / 'src/data/lettering.ts'

H = 700  # cap height, in a 1000 unit em
W = 420  # an ordinary letter
S = 145  # upright strokes
T = 132  # level strokes
C = 84   # cut of an outer corner
K = 28   # cut of an inner corner
G = 30   # the bridges that hold a stencil together
SIDE = 38  # room on each side; twice this must stay clearly wider than G
M = H / 2
A, Z = W / 2 - G / 2, W / 2 + G / 2  # the two edges of a bridge down the middle
B = S + G  # where the strokes start after an upright and its bridge


def box(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def flip(piece, w=W):
    """Mirror left to right."""
    return [(w - x, y) for x, y in reversed(piece)]


def turn(piece, w=W):
    """Turn upside down."""
    return [(w - x, H - y) for x, y in piece]


# Parts that several letters share.
half = [(A, 0), (C, 0), (0, C), (0, H - C), (C, H), (A, H), (A, H - T), (S + K, H - T), (S, H - T - K),
        (S, T + K), (S + K, T), (A, T)]
bowl = [(B, 0), (W - C, 0), (W, C), (W, H - C), (W - C, H), (B, H), (B, H - T), (W - S - K, H - T),
        (W - S, H - T - K), (W - S, T + K), (W - S - K, T), (B, T)]
hook_tr = [(Z, H), (Z, H - T), (W - S - K, H - T), (W - S, H - T - K), (W - S, 505), (W, 475), (W, H - C), (W - C, H)]
hook_br = [(x, H - y) for x, y in reversed(hook_tr)]
hook_tl = flip(hook_tr)
hook_bl = flip(hook_br)
loop = [(B, H), (B, H - T), (W - S - K, H - T), (W - S, H - T - K), (W - S, 428), (W - S - K, 400), (B, 400),
        (B, 268), (W - C, 268), (W, 268 + C), (W, H - C), (W - C, H)]


def bowls(x, bar):
    """The two bowls of a B, from x; the middle bar starts at bar."""
    lo, hi = M - T / 2, M + T / 2
    return [(x, 0), (W - C, 0), (W, C), (W, M - 38), (W - 34, M), (W, M + 38), (W, H - C), (W - C, H), (x, H),
            (x, H - T), (W - S - K, H - T), (W - S, H - T - K), (W - S, hi + K), (W - S - K, hi), (bar, hi),
            (bar, lo), (W - S - K, lo), (W - S, lo - K), (W - S, T + K), (W - S - K, T), (x, T)]


spine = [(A, H), (A, H - T), (S + K, H - T), (S, H - T - K), (S, M + T / 2 + K), (S + K, M + T / 2),
         (W - C, M + T / 2), (W, M + T / 2 - C), (W, C), (W - C, 0), (Z, 0), (Z, T), (W - S - K, T),
         (W - S, T + K), (W - S, M - T / 2 - K), (W - S - K, M - T / 2), (C, M - T / 2), (0, M - T / 2 + C),
         (0, H - C), (C, H)]
six = [(Z, 0), (W - C, 0), (W, C), (W, 428 - C), (W - C, 428), (B, 428), (B, 428 - T), (W - S - K, 428 - T),
       (W - S, 428 - T - K), (W - S, T + K), (W - S - K, T), (Z, T)]
stem = box(0, 0, S, H)
cup = [(0, H), (0, C), (C, 0), (A, 0), (A, T), (S + K, T), (S, T + K), (S, H)]
dot = box(0, 0, 138, 138)
tick = [(0, H), (22, 470), (108, 470), (130, H)]

WM = 560  # M and W
WN = 484
chevron = [(B, H), (B, 425), (WM / 2, 150), (WM - B, 425), (WM - B, H), (WM / 2, 425)]


def up(pieces, dx=0, dy=0):
    return [[(x + dx, y + dy) for x, y in p] for p in pieces]


# letter: (width, pieces)
GLYPHS = {
    'A': (W, [[(0, 0), (S, 0), (S, 165), (W - S - G, 165), (W - S - G, 165 + T), (S, 165 + T), (S, H - T - K),
               (S + K, H - T), (A, H - T), (A, H), (C, H), (0, H - C)],
              [(W - S, 0), (W, 0), (W, H - C), (W - C, H), (Z, H), (Z, H - T), (W - S - K, H - T), (W - S, H - T - K)]]),
    'B': (W, [stem, bowls(B, B)]),
    'C': (W, [half, hook_tr, hook_br]),
    'D': (W, [stem, bowl]),
    'E': (375, [stem, [(B, H - T), (360, H - T), (375, H), (B, H)], box(B, M - T / 2, 335, M + T / 2),
                [(B, 0), (375, 0), (360, T), (B, T)]]),
    'F': (365, [stem, [(B, H - T), (350, H - T), (365, H), (B, H)], box(B, 265, 325, 265 + T)]),
    'G': (W, [half, hook_tr, [(Z, 0), (W - C, 0), (W, C), (W, 375), (Z, 375), (Z, 375 - T + 10), (W - S, 375 - T + 10),
                              (W - S, T + K), (W - S - K, T), (Z, T)]]),
    'H': (W, [[(0, 0), (S, 0), (S, M - T / 2), (W - S - G, M - T / 2), (W - S - G, M + T / 2), (S, M + T / 2), (S, H), (0, H)],
              box(W - S, 0, W, H)]),
    'I': (S, [stem]),
    'J': (400, [[(x - 20, y) for x, y in flip(cup)], [(x - 20, y) for x, y in
                [(20, 205), (20, C), (20 + C, 0), (A, 0), (A, T), (S + 20 + K, T), (S + 20, T + K), (S + 20, 235)]]]),
    'K': (430, [stem, [(B, 262), (212, 205), (280, 0), (432, 0), (306, 362), (426, H), (274, H), (B, 428)]]),
    'L': (355, [stem, [(B, 0), (355, 0), (340, T), (B, T)]]),
    'M': (WM, [stem, chevron, box(WM - S, 0, WM, H)]),
    'N': (WN, [stem, [(B, H), (B, 372), (WN - B, 0), (WN - B, 328)], box(WN - S, 0, WN, H)]),
    'O': (W, [half, flip(half)]),
    'P': (W, [stem, loop]),
    'Q': (W, [half, [(Z, H), (Z, H - T), (W - S - K, H - T), (W - S, H - T - K), (W - S, 255), (W, 205), (W, H - C), (W - C, H)],
              [(Z, 0), (Z, T), (W - S - K, T), (232, 250), (W - 8, 168), (W + 32, 0)]]),
    'R': (428, [stem, loop, [(B + 24, 238), (B + 96, 0), (430, 0), (352, 238)]]),
    'S': (W, [spine, hook_tr, hook_bl]),
    'T': (400, [[(0, H - T), (400, H - T), (400, H), (0, H)], box(200 - S / 2, 0, 200 + S / 2, H - T - G)]),
    'U': (W, [cup, flip(cup)]),
    'V': (446, [[(0, H), (136, 0), (208, 0), (208, 300), (152, H)], flip([(0, H), (136, 0), (208, 0), (208, 300), (152, H)], 446)]),
    'W': (WM, [stem, [(x, H - y) for x, y in reversed(chevron)], box(WM - S, 0, WM, H)]),
    'X': (446, [[(0, 0), (154, 0), (208, 165), (208, 535), (154, H), (0, H), (112, M)],
                flip([(0, 0), (154, 0), (208, 165), (208, 535), (154, H), (0, H), (112, M)], 446)]),
    'Y': (436, [[(0, H), (146, 292), (203, 292), (203, 560), (152, H)],
                flip([(0, H), (146, 292), (203, 292), (203, 560), (152, H)], 436), box(218 - S / 2, 0, 218 + S / 2, 262)]),
    'Z': (400, [[(0, H - T), (388, H - T), (400, H - T + 18), (400, H), (0, H)],
                [(14, T + G), (174, T + G), (386, H - T - G), (226, H - T - G)],
                [(0, 0), (400, 0), (400, T), (12, T), (0, T - 18)]]),
    '0': (W, [half, flip(half)]),
    '1': (262, [box(262 - S, 0, 262, H), [(0, 500), (262 - B, 500), (262 - B, H), (62, H), (0, 638)]]),
    '2': (W, [hook_tl, [(8, T + G), (206, T + G), (W, 402), (W, H - C), (W - C, H), (Z, H), (Z, H - T), (W - S - K, H - T),
                        (W - S, H - T - K), (W - S, 462)], box(0, 0, W, T)]),
    '3': (W, [bowls(Z, 150), hook_tl, hook_bl]),
    '4': (446, [[(0, 146), (212, 146), (212, 146 + T), (146, 146 + T), (212, H), (84, H), (0, 300)],
                [(242, 0), (242 + S, 0), (242 + S, 146), (446, 146), (446, 146 + T), (242 + S, 146 + T), (242 + S, H), (242, H)]]),
    '5': (W, [[(0, 446), (S, 446), (S, H - T), (385, H - T), (400, H), (0, H)],
              [(0, M + T / 2), (0, M - T / 2), (W - S - K, M - T / 2), (W - S, M - T / 2 - K), (W - S, T + K), (W - S - K, T),
               (Z, T), (Z, 0), (W - C, 0), (W, C), (W, M + T / 2 - C), (W - C, M + T / 2)], hook_bl]),
    '6': (W, [half, hook_tr, six]),
    '7': (400, [[(0, H - T), (400, H - T), (400, H), (0, H)], [(70, 0), (226, 0), (396, H - T - G), (240, H - T - G)]]),
    '8': (W, [bowls(Z, Z), flip(bowls(Z, Z))]),
    '9': (W, [turn(half), turn(hook_tr), turn(six)]),
    ' ': (150, []),
    '.': (138, [dot]),
    ',': (138, [[(0, 0), (48, 0), (8, -112), (78, -112), (138, 12), (138, 138), (0, 138)]]),
    ':': (138, up([dot], 0, 92) + up([dot], 0, 392)),
    ';': (138, up([dot], 0, 392) + [[(0, 60), (48, 60), (8, -52), (78, -52), (138, 72), (138, 198), (0, 198)]]),
    '!': (152, [[(26, 198), (126, 198), (152, H), (0, H)], [(x + 7, y) for x, y in dot]]),
    '?': (W, [hook_tl, [(138, 198), (138 + S, 198), (138 + S, 305), (350, 335), (W, 410), (W, H - C), (W - C, H), (Z, H),
                        (Z, H - T), (W - S - K, H - T), (W - S, H - T - K), (W - S, 462), (138, 410)],
              [(x + 142, y) for x, y in dot]]),
    "'": (130, [tick]),
    '"': (300, [tick] + up([tick], 170)),
    '-': (230, [box(0, M - 62, 230, M + 62)]),
    '\u2013': (330, [box(0, M - 62, 330, M + 62)]),
    '\u2014': (480, [box(0, M - 62, 480, M + 62)]),
    '+': (380, [[(0, M - 60), (128, M - 60), (128, 162), (252, 162), (252, M - 60), (380, M - 60), (380, M + 60), (252, M + 60),
                 (252, 538), (128, 538), (128, M + 60), (0, M + 60)]]),
    '/': (290, [[(0, -40), (132, -40), (290, 740), (158, 740)]]),
    '(': (215, [[(0, 110), (84, -60), (215, -60), (145, 120), (145, 580), (215, 760), (84, 760), (0, 590)]]),
    ')': (215, [flip([(0, 110), (84, -60), (215, -60), (145, 120), (145, 580), (215, 760), (84, 760), (0, 590)], 215)]),
    '%': (560, [box(0, 440, 190, H), box(370, 0, 560, 260), [(95, 0), (225, 0), (465, H), (335, H)]]),
    '\u00b7': (130, [box(0, M - 65, 130, M + 65)]),
    '\u2026': (560, up([dot]) + up([dot], 211) + up([dot], 422)),
}
SAME = {'\u2019': "'", '\u2018': "'", '\u201c': '"', '\u201d': '"', '\u2022': '\u00b7', '\u2212': '-', '\u00d7': 'X'}

KERN = [('L', "TVY'", -70), ('T', 'AJ.,', -60), ('A', 'TVY', -50), ('VY', 'A.,J', -50), ('P', 'AJ.,', -55),
        ('F', 'A.,J', -45), ('7', '4.,', -45), ('K', 'OCG', -18), ('1', '1', 10)]


def area(p):
    return sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p))) / 2


def tidy(piece):
    """Whole units, and always clockwise, which is the filled side in a TrueType font."""
    p = [(round(x), round(y)) for x, y in piece]
    return p if area(p) < 0 else p[::-1]


def name(ch):
    return 'space' if ch == ' ' else f'uni{ord(ch):04X}'


def build_font():
    order, cmap, glyf, widths = ['.notdef'], {}, {}, {'.notdef': (400, 0)}
    pen = TTGlyphPen(None)
    glyf['.notdef'] = pen.glyph()
    for ch, (w, pieces) in GLYPHS.items():
        pen = TTGlyphPen(None)
        for piece in pieces:
            p = tidy(piece)
            pen.moveTo((p[0][0] + SIDE, p[0][1]))
            for x, y in p[1:]:
                pen.lineTo((x + SIDE, y))
            pen.closePath()
        n = name(ch)
        order.append(n)
        glyf[n] = pen.glyph()
        widths[n] = (round(w) + (2 * SIDE if pieces else 0), 0)
        cmap[ord(ch)] = n
        if 'A' <= ch <= 'Z':
            cmap[ord(ch.lower())] = n
    for other, ch in SAME.items():
        cmap[ord(other)] = name(ch)
    cmap[0xA0] = 'space'
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyf)
    table = fb.font['glyf']
    fb.setupHorizontalMetrics({n: (w, table[n].xMin if table[n].numberOfContours else 0) for n, (w, _) in widths.items()})
    fb.setupHorizontalHeader(ascent=800, descent=-160)
    fb.setupNameTable({'familyName': 'Kaki Stencil', 'styleName': 'Regular', 'uniqueFontIdentifier': 'KakiStencil-1',
                       'fullName': 'Kaki Stencil', 'psName': 'KakiStencil-Regular', 'version': 'Version 1.0'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-160, usWinAscent=800, usWinDescent=160, sCapHeight=H, sxHeight=H)
    fb.setupPost()
    rules = '\n'.join(f"  pos [{' '.join(name(c) for c in a)}] [{' '.join(name(c) for c in b)}] {v};" for a, b, v in KERN)
    addOpenTypeFeaturesFromString(fb.font, f'feature kern {{\n{rules}\n}} kern;')
    # The same source gives the same file, whenever it is built.
    fb.font['head'].created = fb.font['head'].modified = 3786825600
    fb.font.recalcTimestamp = False
    fb.font.flavor = 'woff2'
    FONT.parent.mkdir(parents=True, exist_ok=True)
    fb.font.save(FONT)
    return FONT.stat().st_size


def build_data():
    rows = []
    for ch, (w, pieces) in GLYPHS.items():
        flat = ', '.join('[' + ', '.join(f'{x}, {y}' for x, y in tidy(p)[::-1]) + ']' for p in pieces)
        key = ch.replace('\\', '\\\\').replace('"', '\\"')
        rows.append(f'  "{key}": {{ w: {round(w)}, p: [{flat}] }},')
    DATA.write_text(f'''/**
 * Kaki Stencil as plain shapes, for lettering painted in the 3D world: the same letters as the
 * interface. Written by scripts/ui/font/build.py: change the letters there, not here.
 *
 * Units: {H} is the height of a letter. Every piece is a closed outline without holes, its points as
 * x, y, x, y, anticlockwise, y up, from the lower left corner of the letter. Lower case looks the same.
 */
export interface StencilGlyph {{
  /** Width, without the room around it. */
  readonly w: number;
  readonly p: readonly (readonly number[])[];
}}

/** Height of a letter, and the room between two letters. */
export const STENCIL_CAP = {H};
export const STENCIL_SPACE = {2 * SIDE};

export const STENCIL: Readonly<Record<string, StencilGlyph>> = {{
''' + '\n'.join(rows) + '\n};\n', encoding='utf-8', newline='\n')
    return sum(len(p) for _, ps in GLYPHS.values() for p in ps)


def sheet(path):
    from PIL import Image, ImageDraw
    lines = ['ABCDEFGHIJKLM', 'NOPQRSTUVWXYZ', '0123456789 !?.,:;', 'KAKI BOLA', 'GENG BESI  4 - 3', "PANNA! +300 (2/2)", 'TAMAN HARMONI %/"\'']
    k, px = 4, 0.14
    img = Image.new('L', (1300 * k // 2, 130 * len(lines) * k // 2), 205)
    d = ImageDraw.Draw(img)
    s = px * k / 2
    for i, line in enumerate(lines):
        x, base = 20 * k, (i + 1) * 130 * k // 2 - 14 * k // 2
        for ch in line:
            w, pieces = GLYPHS[ch]
            for p in pieces:
                d.polygon([(x + a * s, base - b * s) for a, b in p], fill=25)
            x += (w + 2 * SIDE) * s
    img.resize((img.width // 2, img.height // 2), Image.LANCZOS).save(path)


if __name__ == '__main__':
    print(f'{len(GLYPHS)} glyphs, font {build_font()} bytes, {build_data()} points')
    if '--sheet' in sys.argv:
        sheet(sys.argv[sys.argv.index('--sheet') + 1])
