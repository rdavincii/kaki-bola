"""
Builds the Kaki Bola character in Blender: every body part, outfit, hair style and accessory,
rigged to the game's skeleton, in two levels of detail.

    blender --background --factory-startup --python scripts/art/blender/build_character.py

Writes art/character.blend. Then export_character.py turns that file into the data the game
loads, so the model can also be edited by hand in Blender and exported again.

All numbers are metres at the "normal" build. src/art/model.ts bends the same mesh into the
slim and the stocky build.
"""
import math
import os
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, HERE)
from kit import B, BONES, Part, Tube, gauss, pchip, smooth, unit  # noqa: E402

# ---------------------------------------------------------------- skeleton (src/art/skeleton.ts)

Y_ANKLE, Y_KNEE, Y_HIP, Y_HIPS = 0.08, 0.465, 0.865, 0.885
Y_SPINE, Y_SHOULDER, Y_ELBOW, Y_NECK = 0.95, 1.290, 1.042, 1.385
SX, HX = 0.19, 0.095

# Head: laid out from the chin (0) to the crown (0.308), then scaled and lifted into place.
CHIN, HS = 1.402, 1.1
Y_EYES = CHIN + 0.124 * HS
Z_EYES = 0.10 * HS

JOINTS = {
    'hips': (0, Y_HIPS, 0), 'spine': (0, Y_SPINE, 0), 'head': (0, Y_NECK, 0),
    'arm.L': (SX, Y_SHOULDER, 0), 'fore.L': (SX, Y_ELBOW, 0),
    'thigh.L': (HX, Y_HIP, 0), 'shin.L': (HX, Y_KNEE, 0), 'foot.L': (HX, Y_ANKLE, 0),
    'eyes': (0, Y_EYES, Z_EYES), 'lids': (0, Y_EYES, Z_EYES),
}
TAILS = {
    'hips': (0, Y_SPINE, 0), 'spine': (0, Y_NECK, 0), 'head': (0, CHIN + 0.308 * HS, 0),
    'arm.L': (SX, Y_ELBOW, 0), 'fore.L': (SX, 0.81, 0),
    'thigh.L': (HX, Y_KNEE, 0), 'shin.L': (HX, Y_ANKLE, 0), 'foot.L': (HX, 0.03, 0.12),
    'eyes': (0, Y_EYES, Z_EYES + 0.05), 'lids': (0, Y_EYES + 0.03, Z_EYES + 0.03),
}
PARENT = {
    'spine': 'hips', 'head': 'spine', 'arm.L': 'spine', 'fore.L': 'arm.L', 'thigh.L': 'hips',
    'shin.L': 'thigh.L', 'foot.L': 'shin.L', 'eyes': 'head', 'lids': 'head',
}

# ---------------------------------------------------------------- weights


def rigid(name):
    def f(P):
        W = np.zeros((len(P), len(BONES)))
        W[:, B[name]] = 1
        return W
    return f


def chain(stops):
    """Blend down a limb: [(bone, None), (bone, y, half width) ...] from the top down."""
    def f(P):
        W = np.zeros((len(P), len(BONES)))
        W[:, B[stops[0][0]]] = 1
        for name, y, half in stops[1:]:
            t = smooth(P[:, 1], y + half, y - half)
            W *= (1 - t)[:, None]
            W[:, B[name]] += t
        return W
    return f


ARM = chain([('arm.L',), ('fore.L', Y_ELBOW, 0.045)])
LEG = chain([('thigh.L',), ('shin.L', Y_KNEE, 0.055), ('foot.L', Y_ANKLE + 0.01, 0.035)])


def leg_wear(P):
    """Shorts and trousers: the waist follows the hips, the rest the leg."""
    W = LEG(P)
    t = smooth(P[:, 1], Y_HIP - 0.075, Y_HIP + 0.035)
    W *= (1 - t)[:, None]
    W[:, B['hips']] += t
    return W


def torso_wear(P):
    """Shirts: the chest is stiff, the waist bends, and the hem is pushed along by the thighs."""
    W = np.zeros((len(P), len(BONES)))
    t = smooth(P[:, 1], Y_SPINE + 0.07, Y_SPINE - 0.07)
    W[:, B['spine']] = 1 - t
    W[:, B['hips']] = t
    low = smooth(P[:, 1], 0.90, 0.79) * (0.30 + 0.34 * smooth(np.abs(P[:, 0]), 0.02, 0.10))
    left = smooth(P[:, 0], -0.05, 0.05)
    W *= (1 - low)[:, None]
    W[:, B['thigh.L']] += low * left
    W[:, B['thigh.R']] += low * (1 - left)
    return W


def tunic_wear(P):
    W = torso_wear(P)
    low = smooth(P[:, 1], 0.84, 0.56) * 0.8
    left = smooth(P[:, 0], -0.07, 0.07)
    W *= (1 - low)[:, None]
    W[:, B['thigh.L']] += low * left
    W[:, B['thigh.R']] += low * (1 - left)
    return W


NECK = chain([('head',), ('spine', 1.392, 0.03)])

# ---------------------------------------------------------------- the head surface

HEAD_KEYS = [
    # y,    half width, front, back, x, z, roundness
    (0.000, 0.018, 0.018, 0.022, 0, 0.070, 2.0),
    (0.005, 0.034, 0.030, 0.042, 0, 0.066, 2.1),
    (0.017, 0.054, 0.048, 0.066, 0, 0.054, 2.2),
    (0.035, 0.074, 0.076, 0.084, 0, 0.029, 2.25),
    (0.060, 0.092, 0.101, 0.098, 0, 0.006, 2.3),
    (0.092, 0.106, 0.112, 0.110, 0, -0.005, 2.35),
    (0.124, 0.115, 0.114, 0.124, 0, -0.010, 2.35),
    (0.156, 0.120, 0.117, 0.132, 0, -0.012, 2.3),
    (0.190, 0.122, 0.118, 0.134, 0, -0.014, 2.25),
    (0.222, 0.118, 0.111, 0.130, 0, -0.016, 2.2),
    (0.254, 0.103, 0.094, 0.116, 0, -0.018, 2.15),
    (0.280, 0.078, 0.069, 0.090, 0, -0.019, 2.1),
    (0.298, 0.046, 0.040, 0.054, 0, -0.020, 2.0),
    (0.3075, 0.003, 0.003, 0.003, 0, -0.020, 2.0),
]


def _head_push(P, N, level, th):
    x, y, z = P[..., 0], P[..., 1] / HS - CHIN / HS, P[..., 2]
    front = smooth(z, 0.03, 0.09)
    x = x / HS
    # Nose: a small ridge that ends in a tip, steep underneath.
    dy = y - 0.079
    nose = 0.0175 * gauss(x, 0, 0.0125) * np.where(dy > 0, gauss(dy, 0, 0.026), gauss(dy, 0, 0.0095))
    # Eye sockets lie back a little, cheeks and chin come forward a little.
    socket = -0.0042 * gauss(np.abs(x), 0.05, 0.027) * gauss(y, 0.131, 0.026)
    cheek = 0.0035 * gauss(np.abs(x), 0.064, 0.026) * gauss(y, 0.080, 0.022)
    chin = 0.005 * gauss(x, 0, 0.022) * gauss(y, 0.014, 0.014)
    lips = 0.0028 * gauss(x, 0, 0.018) * (gauss(y, 0.054, 0.006) + 0.9 * gauss(y, 0.040, 0.007))
    return (nose + socket + cheek + chin + lips) * front * HS


HEAD = Tube([(CHIN + y * HS, w * HS, f * HS, b * HS, x, z * HS, p) for y, w, f, b, x, z, p in HEAD_KEYS], _head_push)
_ht = np.linspace(HEAD.t[0], HEAD.t[-1], 900)
_hy = HEAD.f[0](_ht)
HC = np.array([0, CHIN + 0.165 * HS, -0.012 * HS])


def head_ring(y):
    u = np.interp(y, _hy, _ht)
    return [HEAD.f[c](u) for c in range(1, 7)]


def head_inside(P):
    y = P[..., 1]
    wx, zf, zb, cx, cz, p = head_ring(y)
    dx = np.abs(P[..., 0] - cx) / np.maximum(wx, 1e-5)
    dz = P[..., 2] - cz
    dz = np.abs(dz) / np.maximum(np.where(dz >= 0, zf, zb), 1e-5)
    return (dx ** p + dz ** p < 1) & (y > _hy[0]) & (y < _hy[-1])


def direction(az, lat):
    az, lat = np.radians(az), np.radians(lat)
    return np.stack([np.sin(az) * np.cos(lat), np.sin(lat) + 0 * az, np.cos(az) * np.cos(lat)], -1)


def scalp(az, lat, off=0.0):
    """Point `off` metres above the skin in a direction from the middle of the head (degrees)."""
    az, lat, off = np.broadcast_arrays(np.asarray(az, float), np.asarray(lat, float), np.asarray(off, float))
    d = direction(az, lat)
    lo, hi = np.zeros(az.shape), np.full(az.shape, 0.4)
    for _ in range(36):
        mid = (lo + hi) / 2
        ins = head_inside(HC + d * mid[..., None])
        lo, hi = np.where(ins, mid, lo), np.where(ins, hi, mid)
    return HC + d * (lo + off * HS)[..., None]


def face(x, y, lift=0.0):
    """Point on the front of the face. x and y are laid out like HEAD_KEYS."""
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))

    def at(x, y):
        Y = CHIN + y * HS
        wx, zf, _, cx, cz, p = head_ring(Y)
        k = np.clip(1 - (np.abs(x * HS) / wx) ** p, 0, 1) ** (1 / p)
        P = np.stack([x * HS, Y, cz + zf * k], -1)
        e = 0.35
        n = unit(np.stack([np.sign(x) * (np.abs(x * HS) / wx) ** (p - 1) / wx, 0 * x, k ** (p - 1) / zf], -1))
        return P + n * _head_push(P, n, None, None)[..., None], n

    P, n = at(x, y)
    return P + n * lift, n


# ---------------------------------------------------------------- small shapes

def ellipsoid(part, c, r, slot, rows=6, cols=8, rot=None, edge=1.0, normal=None):
    R = np.eye(3) if rot is None else rot
    c, r = np.asarray(c, float), np.asarray(r, float)
    lat = np.linspace(-90, 90, rows + 1)
    P, N, F = [], [], []
    for la in lat:
        for j in range(cols):
            d = direction(360 * (j + (0.5 if round(la) % 2 else 0)) / cols, la)
            P.append(c + R @ (d * r))
            N.append(R @ unit(d / r))
    for i in range(rows):
        for j in range(cols):
            k = (j + 1) % cols
            F.append((i * cols + j, i * cols + k, (i + 1) * cols + k, (i + 1) * cols + j))
    P, N = np.array(P), np.array(N)
    if normal is not None:
        N = normal(P, N)
    part.add(P, N, F, [slot] * len(F), edge)


def euler(x=0.0, y=0.0, z=0.0):
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return Ry @ Rx @ Rz


def box(part, c, size, slot, rot=None, edge=1.0):
    R = np.eye(3) if rot is None else rot
    h = np.asarray(size, float) / 2
    for a in range(3):
        for s in (-1, 1):
            n = np.zeros(3)
            n[a] = s
            u, v = np.eye(3)[(a + 1) % 3], np.eye(3)[(a + 2) % 3]
            q = [np.asarray(c) + R @ ((n + u * i + v * j) * h) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            part.add(q, np.tile(R @ n, (4, 1)), [(0, 1, 2, 3)], [slot], edge)


def decal(part, pts, slot, lift, center=None):
    """A flat shape laid on the face: points (x, y) round its edge."""
    pts = np.asarray(pts, float)
    c = pts.mean(0) if center is None else np.asarray(center, float)
    xy = np.concatenate([pts, c[None]])
    P, n = face(xy[:, 0], xy[:, 1], lift)
    k = len(pts)
    part.add(P, n, [(i, (i + 1) % k, k) for i in range(k)], [slot] * k, 0.0)


def stroke(part, pts, slot, lift, surface=face):
    """A brush stroke on the face: points (x, y, width)."""
    pts = np.asarray(pts, float)
    d = np.gradient(pts[:, :2], axis=0)
    d = d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
    s = np.stack([-d[:, 1], d[:, 0]], 1) * pts[:, 2:3] / 2
    a, b = pts[:, :2] + s, pts[:, :2] - s
    xy = np.concatenate([a, b])
    P, n = surface(xy[:, 0], xy[:, 1], lift)
    k = len(pts)
    part.add(P, n, [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)], [slot] * (k - 1), 0.0)


def curve(keys, n):
    """n points along a smooth line through the keys."""
    K = np.asarray(keys, float)
    t = np.concatenate([[0], np.cumsum(np.maximum(np.linalg.norm(np.diff(K, axis=0), axis=1), 1e-5))])
    u = np.linspace(0, t[-1], n)
    return np.stack([pchip(t, K[:, c])(u) for c in range(K.shape[1])], 1)


LENS = [(-1, -0.1), (-0.5, 0.85), (0.5, 0.85), (1, -0.1)]
LENS_LIGHT = [(-1, 0), (0.0, 1.0), (1, 0)]
TAPER = pchip([0, 0.18, 0.5, 0.8, 1.0], [0.55, 0.95, 1.0, 0.62, 0.04])
STRAND = pchip([0, 0.12, 0.6, 0.86, 1.0], [0.7, 0.95, 1.0, 0.74, 0.05])


def lock(part, path, width, thick, slot, lod, rings=5, taper=TAPER, up=None, round_=0.74, edge=1.0):
    """
    One lock of hair: a flat, pointed tube along `path` (points in space). Its broad side faces
    away from the middle of the head.
    """
    rings = rings if lod == 0 else max(3, rings // 2 + 1)
    sec = np.array(LENS if lod == 0 else LENS_LIGHT, float)
    C = curve(path, rings)
    T = unit(np.gradient(C, axis=0))
    t = np.linspace(0, 1, rings)
    k = taper(t)
    O = C - HC if up is None else np.tile(np.asarray(up, float), (rings, 1))
    low = C[:, 1] < HC[1]
    O[low, 1] *= 0.25
    O = unit(O)
    Nn = unit(O - (O * T).sum(1, keepdims=True) * T)
    Bn = np.cross(T, Nn)
    m = len(sec)
    P = np.zeros((rings, m, 3))
    N = np.zeros((rings, m, 3))
    for j, (a, b) in enumerate(sec):
        w, h = width / 2 * k, thick / 2 * (0.35 + 0.65 * k) * np.minimum(1, k * 3)
        P[:, j] = C + Bn * (a * w)[:, None] + Nn * (b * h)[:, None]
        n = Bn * (a * 0.9) + Nn * (b + 0.15)
        N[:, j] = unit(unit(n) * (1 - round_) + O * round_)
    F = []
    tip = (rings - 1) * m
    for i in range(rings - 1):
        for j in range(m):
            q = (j + 1) % m
            F.append((i * m + j, i * m + q, (i + 1) * m + q, (i + 1) * m + j) if i < rings - 2 else (i * m + j, i * m + q, tip))
    # The lock ends in one point.
    P = np.concatenate([P[:-1].reshape(-1, 3), C[-1:]])
    N = np.concatenate([N[:-1].reshape(-1, 3), O[-1:]])
    part.add(P, N, F, [slot] * len(F), np.repeat(np.clip(0.35 + t, 0, 1) * edge, m)[:tip + 1])


def scalp_lock(part, keys, width, thick, slot, lod, **kw):
    """A lock whose path is written as (azimuth, latitude, height above the skin)."""
    K = np.asarray(keys, float)
    fine = curve(K * [1, 1, 900], 24) / [1, 1, 900]
    lock(part, scalp(fine[:, 0], fine[:, 1], fine[:, 2]), width * HS, thick * HS, slot, lod, **kw)


# ---------------------------------------------------------------- head, ears, face

FRONT = [0, 4, 9, 16, 25, 37, 51, 67, 84, 102, 122, 143, 163]
HEAD_ANG = FRONT + [180] + [360 - a for a in reversed(FRONT[1:])]
HEAD_ANG_LIGHT = [0, 12, 34, 62, 92, 128, 180, 232, 268, 298, 326, 348]


def make_head(lod):
    p = Part('head')
    if lod == 0:
        levels = [0, 1, 2, 2.6, 3.2, 3.7, 4.15, 4.45, 4.6, 4.8, 5.1, 5.5, 6, 6.6, 7.2, 8, 9, 10, 11, 12, 13]
        p.tube(HEAD, levels, HEAD_ANG, 'skin', cap_lo='skin')
    else:
        p.tube(HEAD, [0, 2, 3.2, 4.3, 4.65, 5.3, 6.4, 8, 9.5, 11, 13], HEAD_ANG_LIGHT, 'skin', cap_lo='skin')
    for s in (-1, 1):
        c = np.array([s * 0.121, 0.112, -0.016]) * HS + [0, CHIN, 0]
        rot = euler(0.18, s * -0.42, s * -0.12)
        ellipsoid(p, c, np.array([0.011, 0.033, 0.021]) * HS, 'skin', 6 if lod == 0 else 3, 8 if lod == 0 else 5, rot)
        if lod == 0:
            ellipsoid(p, c + rot @ np.array([s * 0.006, 0.002, 0.004]) * HS, np.array([0.0068, 0.020, 0.0125]) * HS, 'skin_dark', 4, 6, rot, 0.0)
    return p.skin(rigid('head'))


EYE_X, EYE_Y = 0.0485, 0.124


def eye_outline(n):
    """Edge of the white of the left eye, from the inner corner over the top."""
    top = curve([(-0.0250, -0.006), (-0.0205, 0.0125), (-0.0040, 0.0215), (0.0150, 0.0180), (0.0262, 0.0040)], n)
    low = curve([(0.0262, 0.0040), (0.0205, -0.0125), (0.0050, -0.0205), (-0.0130, -0.0175), (-0.0250, -0.006)], n)
    return top, low


def oval(c, rx, ry, n, squash_top=None):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    p = np.stack([c[0] + rx * np.sin(a), c[1] + ry * np.cos(a)], 1)
    if squash_top is not None:
        p[:, 1] = np.minimum(p[:, 1], squash_top)
    return p


def make_eyes(lod):
    """Whites, iris, pupil and glints: everything a blink folds away."""
    p = Part('eyes')
    for s in (-1, 1):
        def place(q):
            q = np.asarray(q, float).copy()
            q[:, 0] = s * (EYE_X + q[:, 0])
            q[:, 1] += EYE_Y
            return q
        top, low = eye_outline(6 if lod == 0 else 4)
        decal(p, place(np.concatenate([top, low[1:-1]])), 'white', 0.0016, (s * EYE_X, EYE_Y))
        ic = (-0.0015, 0.0005)
        n = 12 if lod == 0 else 8
        ring = oval(ic, 0.0158, 0.0208, n, 0.0185)
        decal(p, place(ring), 'iris', 0.0026)
        if lod == 0:
            low_half = oval((ic[0], ic[1] - 0.0075), 0.0112, 0.0108, 10)
            decal(p, place(low_half), 'iris_light', 0.0033)
        decal(p, place(oval((ic[0], ic[1] + 0.0015), 0.0078, 0.0112, 8 if lod == 0 else 6)), 'ink', 0.0040)
        # One light, so the glint sits on the same side of both eyes.
        g = np.array([[EYE_X * s + s * ic[0] + 0.0060, EYE_Y + 0.0090]])
        decal(p, oval((0, 0), 0.0052, 0.0062, 8 if lod == 0 else 5) + g, 'white', 0.0048)
        if lod == 0:
            decal(p, oval((0, 0), 0.0026, 0.0030, 6) + g - [[0.0125, 0.0195]], 'white', 0.0048)
    return p.skin(rigid('eyes'))


def make_lids(lod):
    """Lashes: they come down with a blink."""
    p = Part('lids')
    for s in (-1, 1):
        k = np.array([(-0.0268, -0.0075, 0.0016), (-0.0225, 0.0115, 0.0046), (-0.0050, 0.0232, 0.0068),
                      (0.0150, 0.0202, 0.0076), (0.0265, 0.0062, 0.0066), (0.0325, 0.0075, 0.0012)])
        k = curve(k, 9 if lod == 0 else 6)
        k[:, 0] = s * (EYE_X + k[:, 0])
        k[:, 1] += EYE_Y
        stroke(p, k, 'ink', 0.0056)
    return p.skin(rigid('lids'))


def make_face(lod):
    """Brows, mouth and the small lines that do not blink."""
    p = Part('face')
    for s in (-1, 1):
        k = curve([(0.0175, 0.1665, 0.0050), (0.0340, 0.1740, 0.0088), (0.0540, 0.1765, 0.0076), (0.0745, 0.1665, 0.0016)], 6 if lod == 0 else 4)
        k[:, 0] *= s
        stroke(p, k, 'brow', 0.0030)
        if lod == 0:
            k = curve([(-0.0180, 0.0240, 0.0008), (0.0030, 0.0305, 0.0017), (0.0235, 0.0215, 0.0008)], 5)
            k[:, 0] = s * (EYE_X + k[:, 0])
            k[:, 1] += EYE_Y
            stroke(p, k, 'skin_dark', 0.0024)
            k = curve([(0.0040, -0.0222, 0.0008), (0.0150, -0.0190, 0.0018), (0.0245, -0.0085, 0.0008)], 4)
            k[:, 0] = s * (EYE_X + k[:, 0])
            k[:, 1] += EYE_Y
            stroke(p, k, 'lip', 0.0036)
    stroke(p, curve([(-0.0260, 0.0500, 0.0012), (-0.0150, 0.0462, 0.0030), (0.0, 0.0450, 0.0036), (0.0150, 0.0464, 0.0030), (0.0285, 0.0512, 0.0012)], 9 if lod == 0 else 5), 'lip', 0.0016)
    if lod == 0:
        stroke(p, curve([(-0.0080, 0.0315, 0.0008), (0.0, 0.0300, 0.0020), (0.0080, 0.0315, 0.0008)], 4), 'skin_dark', 0.0012)
        stroke(p, curve([(-0.0075, 0.0695, 0.0010), (0.0, 0.0680, 0.0026), (0.0075, 0.0695, 0.0010)], 4), 'lip', 0.0016)
    return p.skin(rigid('head'))


def make_neck(lod):
    p = Part('neck')
    t = Tube([
        Tube._key(1.335, 0.074, 0.050, 0.064, 0, -0.010), Tube._key(1.362, 0.060, 0.050, 0.060, 0, -0.008),
        Tube._key(1.388, 0.052, 0.050, 0.056, 0, -0.006), Tube._key(1.415, 0.0505, 0.050, 0.054, 0, -0.004),
        Tube._key(1.462, 0.053, 0.050, 0.056, 0, -0.002),
    ])
    p.tube(t, [0, 1, 2, 3, 4] if lod == 0 else [0, 2, 4], np.arange(0, 360, 30 if lod == 0 else 60), 'skin', [0, 1, 1, 1, 0] if lod == 0 else [0, 1, 0])
    return p.skin(NECK)


# ---------------------------------------------------------------- arms and hands

ARM_KEYS = [
    Tube._key(0.806, 0.0225, 0.0285, 0.0285, SX, 0.002), Tube._key(0.855, 0.0265, 0.0330, 0.0315, SX, 0.002),
    Tube._key(0.920, 0.0345, 0.0395, 0.0375, SX, 0.001), Tube._key(0.975, 0.0405, 0.0425, 0.0400, SX, 0.001),
    Tube._key(1.020, 0.0395, 0.0390, 0.0395, SX, -0.001), Tube._key(1.055, 0.0380, 0.0370, 0.0410, SX, -0.002),
    Tube._key(1.095, 0.0390, 0.0405, 0.0400, SX, 0.0), Tube._key(1.155, 0.0430, 0.0480, 0.0455, SX, 0.001),
    Tube._key(1.205, 0.0450, 0.0490, 0.0480, SX, 0.0), Tube._key(1.235, 0.0430, 0.0470, 0.0460, SX, 0.0),
]


def make_arm(lod):
    p = Part('arm')
    t = Tube(ARM_KEYS)
    if lod == 0:
        # It ends a little way up the sleeve.
        p.tube(t, [0, 1, 2, 3, 4, 4.5, 5, 5.5, 6, 6.8], np.arange(0, 360, 36), 'skin')
    else:
        p.tube(t, [0, 2.5, 4.4, 5.6, 7, 9], np.arange(0, 360, 60), 'skin')
    return p.skin(ARM)


_hand = None


def hand_mesh():
    """A relaxed hand: metaballs melted together, then turned into a mesh."""
    global _hand
    if _hand is not None:
        return _hand
    mb = bpy.data.metaballs.new('hand')
    mb.resolution = 0.0030
    mb.threshold = 0.6
    ob = bpy.data.objects.new('hand-balls', mb)
    bpy.context.scene.collection.objects.link(ob)

    def ball(p, r):
        e = mb.elements.new(type='BALL')
        e.co = p
        e.radius = r * 1.75
        e.stiffness = 2.0

    def bone(a, b, r0, r1):
        a, b = np.array(a, float), np.array(b, float)
        n = max(2, int(np.linalg.norm(b - a) / 0.0055))
        for i in range(n + 1):
            t = i / n
            ball(a + (b - a) * t, r0 + (r1 - r0) * t)

    # Around the wrist at (0, 0, 0): down is -Y, the palm looks to -X, the thumb is on +Z.
    for z in (-0.021, -0.007, 0.007, 0.021):
        bone((0.001, 0.008, z * 0.62), (0.003, -0.062, z), 0.0125, 0.0125)
    for z, l, c in ((0.027, 0.066, 0.016), (0.0092, 0.075, 0.018), (-0.0088, 0.071, 0.020), (-0.0262, 0.057, 0.022)):
        k1, k2 = (0.003, -0.066, z), (-0.002, -0.066 - l * 0.45, z * 1.02)
        bone(k1, k2, 0.0102, 0.0096)
        bone(k2, (-0.002 - c, -0.066 - l * 0.93, z * 0.95), 0.0096, 0.0082)
    bone((-0.004, -0.014, 0.020), (-0.011, -0.046, 0.043), 0.0135, 0.0112)
    bone((-0.011, -0.046, 0.043), (-0.017, -0.078, 0.046), 0.0108, 0.0090)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
    bpy.data.objects.remove(ob)
    _hand = me
    return me


def make_hand(lod):
    src = hand_mesh()
    ob = bpy.data.objects.new('hand-tmp', src.copy())
    bpy.context.scene.collection.objects.link(ob)
    m = ob.modifiers.new('d', 'DECIMATE')
    m.ratio = (230 if lod == 0 else 40) / max(1, len(src.polygons) * 2)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
    me.calc_loop_triangles()
    V = np.array([v.co[:] for v in me.vertices])
    F = [tuple(t.vertices) for t in me.loop_triangles]
    # Normals come from the dense hand, so the light one shades like it.
    from mathutils.kdtree import KDTree
    kd = KDTree(len(src.vertices))
    for i, v in enumerate(src.vertices):
        kd.insert(v.co, i)
    kd.balance()
    N = np.array([np.mean([src.vertices[i].normal[:] for _, i, _ in kd.find_n(v, 8)], axis=0) for v in V])
    bpy.data.objects.remove(ob)
    p = Part('hand')
    p.add(V * 1.06 + [SX, 0.815, 0.003], unit(N), F, ['skin'] * len(F))
    return p.skin(rigid('fore.L'))


# ---------------------------------------------------------------- tops

def _shirt_folds(P, N, level, th):
    """Cloth that hangs from the shoulders and gathers at the waist."""
    x, y, z = P[..., 0], P[..., 1], P[..., 2]
    gather = gauss(y, 0.875, 0.055)
    f = 0.0042 * gather * np.sin(y * 96 + 5 * np.sin(th) + 2.1 * np.cos(2 * th))
    side = smooth(np.abs(np.sin(th)), 0.35, 0.95)
    f = f + 0.0032 * side * gauss(y, 1.06, 0.11) * np.sin(y * 62 + 7 * np.cos(th))
    # Chest and shoulder blades under the shirt.
    f = f + 0.0055 * gauss(np.abs(x), 0.078, 0.05) * gauss(y, 1.215, 0.05) * (z > 0)
    f = f + 0.0050 * gauss(np.abs(x), 0.085, 0.05) * gauss(y, 1.235, 0.06) * (z < 0)
    f = f - 0.0040 * gauss(x, 0, 0.022) * gauss(y, 1.16, 0.12) * (z < 0)
    return f


def torso_tube(hem='kit'):
    K = Tube._key
    top = [
        K(0.955, 0.151, 0.107, 0.101, 0, 0.0, 2.3), K(1.030, 0.155, 0.110, 0.104, 0, 0.0, 2.35),
        K(1.110, 0.170, 0.118, 0.113, 0, 0.0, 2.4), K(1.190, 0.185, 0.119, 0.118, 0, -0.001, 2.45),
        K(1.250, 0.193, 0.110, 0.116, 0, -0.003, 2.45), K(1.292, 0.192, 0.096, 0.106, 0, -0.005, 2.4),
        K(1.321, 0.173, 0.081, 0.093, 0, -0.007, 2.25), K(1.348, 0.125, 0.068, 0.080, 0, -0.008, 2.1),
        K(1.378, 0.074, 0.058, 0.066, 0, -0.008, 2.05),
    ]
    low = {
        'kit': [K(0.780, 0.192, 0.138, 0.141, 0, 0, 2.35), K(0.796, 0.191, 0.137, 0.140, 0, 0, 2.35), K(0.868, 0.173, 0.125, 0.125, 0, 0, 2.35)],
        'casual': [K(0.762, 0.192, 0.137, 0.140, 0, 0, 2.35), K(0.780, 0.192, 0.137, 0.140, 0, 0, 2.35), K(0.862, 0.175, 0.126, 0.126, 0, 0, 2.35)],
        'coach': [K(0.782, 0.177, 0.126, 0.129, 0, 0, 2.35), K(0.824, 0.177, 0.126, 0.128, 0, 0, 2.35), K(0.868, 0.180, 0.129, 0.128, 0, 0, 2.35)],
        'elder': [
            K(0.500, 0.226, 0.168, 0.168, 0, 0, 2.2), K(0.522, 0.225, 0.167, 0.167, 0, 0, 2.2), K(0.620, 0.215, 0.156, 0.157, 0, 0, 2.2),
            K(0.740, 0.198, 0.140, 0.142, 0, 0, 2.25), K(0.850, 0.180, 0.126, 0.124, 0, 0, 2.3),
        ],
    }[hem]
    return Tube(low + top, _shirt_folds), len(low)


TORSO_ANG = np.arange(0, 360, 15)
TORSO_ANG_LIGHT = np.arange(0, 360, 36)


def make_torso(kind, lod):
    p = Part('torso_' + kind)
    t, n = torso_tube(kind)
    last = t.n - 1
    ang = TORSO_ANG if lod == 0 else TORSO_ANG_LIGHT
    if lod == 0:
        levels = list(range(n)) + [n - 0.5, n, n + 1, n + 2, n + 3, n + 4, n + 5, n + 6, n + 7, n + 8]
        levels = sorted(set(levels))
    else:
        levels = [0] + ([2.5] if n > 3 else []) + [n - 0.5, n + 1.5, n + 3.5, n + 5, n + 6, n + 8]
    lev = np.array(levels)

    def slot(i, j):
        a = ang[j] + (ang[1] - ang[0]) / 2
        side = abs(((a + 180) % 360) - 180)
        y = lev[i]
        if kind == 'kit':
            # A panel of the second colour down each side, and a hem line.
            if lod == 0 and y < 0.99:
                return 'trim'
            if 74 <= side <= 106 and y < n + 3.5:
                return 'trim'
            return 'top'
        if kind == 'casual':
            return 'top'
        if kind == 'coach':
            return 'trim' if y < 0.99 and lod == 0 else 'top'
        return 'top_dark' if y < 0.99 and lod == 0 else 'top'

    p.tube(t, lev, ang, slot, np.where(lev >= last - 0.01, 0.0, 1.0))
    # The inside of the hem: what shows when the shirt swings.
    low = t.f
    y0 = float(low[0](0))
    rim = Tube([Tube._key(y0, float(low[1](0)), float(low[2](0)), float(low[3](0)), 0, 0, 2.3),
                Tube._key(y0 + 0.045, float(low[1](0)) - 0.012, float(low[2](0)) - 0.012, float(low[3](0)) - 0.012, 0, 0, 2.3)], _shirt_folds)
    if lod == 0:
        p.tube(rim, [0, 1], ang, 'top_dark', [0, 0], flip=True)

    def chest(x, y, lift):
        """Front of the shirt at (x, y), for things sewn on to it."""
        x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
        uu = np.linspace(0, last, 600)
        yy = t.f[0](np.interp(uu, np.arange(t.n), t.t))
        lv = np.interp(y, yy, uu)
        th = np.zeros(x.shape)
        lo, hi = np.full(x.shape, -1.4), np.full(x.shape, 1.4)
        for _ in range(30):
            th = (lo + hi) / 2
            over = t.point(lv, th)[..., 0] > x
            lo, hi = np.where(over, lo, th), np.where(over, th, hi)
        return t.point(lv, th) + t.normal(lv, th) * lift, t.normal(lv, th)

    if kind == 'kit':
        if lod == 0:
            # Crest over the heart and two stripes across the chest.
            c = np.array([0.074, 1.208])
            shield = np.array([(-0.017, 0.018), (0.017, 0.018), (0.017, -0.004), (0.0, -0.021), (-0.017, -0.004)])[::-1] + c
            P, N = chest(np.append(shield[:, 0], c[0]), np.append(shield[:, 1], c[1]), 0.0025)
            p.add(P, N, [(i, (i + 1) % 5, 5) for i in range(5)], ['trim'] * 5, 0.0)
        xs = np.linspace(-0.155, 0.155, 11 if lod == 0 else 5)
        for y, w in ((1.137, 0.030), (1.100, 0.012)) if lod == 0 else ((1.130, 0.036),):
            P0, N0 = chest(xs, np.full(len(xs), y + w / 2), 0.0022 if lod == 0 else 0.006)
            P1, N1 = chest(xs, np.full(len(xs), y - w / 2), 0.0022 if lod == 0 else 0.006)
            k = len(xs)
            p.add(np.concatenate([P0, P1]), np.concatenate([N0, N1]), [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)], ['trim'] * (k - 1), 0.0)
    elif kind in ('casual', 'elder'):
        if lod == 0:
            ys = np.array([1.345, 1.30, 1.25, 1.20])
            for s in (-1, 1):
                pass
            a, na = chest(np.full(4, -0.013), ys, 0.0025)
            b, nb = chest(np.full(4, 0.013), ys, 0.0025)
            p.add(np.concatenate([a, b]), np.concatenate([na, nb]), [(i, i + 1, 4 + i + 1, 4 + i) for i in range(3)], ['top_dark'] * 3, 0.0)
            for y in (1.315, 1.275, 1.235):
                q = oval((0, y), 0.0038, 0.0038, 6)
                P, N = chest(np.append(q[:, 0], 0), np.append(q[:, 1], y), 0.0045)
                p.add(P, N, [(i, (i + 1) % 6, 6) for i in range(6)], ['button'] * 6, 0.0)
    elif kind == 'coach':
        ys = np.linspace(1.352, 0.79, 16 if lod == 0 else 5)
        k = len(ys)
        a, na = chest(np.full(k, -0.0055), ys, 0.0038 if lod == 0 else 0.007)
        b, nb = chest(np.full(k, 0.0055), ys, 0.0038 if lod == 0 else 0.007)
        p.add(np.concatenate([a, b]), np.concatenate([na, nb]), [(i, i + 1, k + i + 1, k + i) for i in range(k - 1)], ['trim'] * (k - 1), 0.0)
        # Whistle on a cord.
        for s in (-1, 1):
            k = curve([(s * 0.060, 1.352), (s * 0.045, 1.28), (s * 0.018, 1.19), (s * 0.004, 1.14)], 6 if lod == 0 else 3)
            a, na = chest(k[:, 0] - 0.003, k[:, 1], 0.004)
            b, nb = chest(k[:, 0] + 0.003, k[:, 1], 0.004)
            m = len(k)
            p.add(np.concatenate([a, b]), np.concatenate([na, nb]), [(i, i + 1, m + i + 1, m + i) for i in range(m - 1)], ['cord'] * (m - 1), 0.0)
        c, _ = chest(0.0, 1.125, 0.014)
        box(p, c, (0.034, 0.024, 0.018), 'whistle', euler(0, 0, 0.3))
    return p.skin(tunic_wear if kind == 'elder' else torso_wear)


def make_collar(kind, lod):
    """A collar that starts on the surface of the shirt and stands up round the neck."""
    p = Part('collar_' + kind)
    t, _ = torso_tube(kind)
    last = t.n - 1
    deg = np.arange(0, 360, 20 if lod == 0 else 45, float)
    opened = kind == 'casual'
    if opened:
        deg = np.concatenate([[13], np.arange(30, 331, 25), [347]]) if lod == 0 else np.array([16.0, 75, 135, 180, 225, 285, 344])
    th = np.radians(deg)

    def on(drop, lift):
        lv = np.full(len(th), last - drop)
        return t.point(lv, th) + t.normal(lv, th) * lift

    def ring(y, wx, zf, zb):
        return np.stack([wx * np.sin(th), np.full(len(th), y), -0.008 + np.where(np.cos(th) > 0, zf, zb) * np.cos(th)], 1)

    def band(rows, slots, edges, inside=False):
        P = np.stack(rows)
        k = len(th)
        N = np.zeros_like(P)
        out = np.stack([np.sin(th), 0 * th, np.cos(th)], 1)
        for a in range(len(rows)):
            d = P[min(a + 1, len(rows) - 1)] - P[max(a - 1, 0)]
            side = np.stack([np.cos(th), 0 * th, -np.sin(th)], 1)
            n = np.cross(d, side)
            n *= np.sign((n * (out + [0, 0.4, 0])).sum(1, keepdims=True))
            N[a] = unit(n) * (-1 if inside else 1)
        m = k - 1 if opened else k
        F = [(a * k + b, a * k + (b + 1) % k, (a + 1) * k + (b + 1) % k, (a + 1) * k + b) for a in range(len(rows) - 1) for b in range(m)]
        p.add(P.reshape(-1, 3), N.reshape(-1, 3), F, [slots[a] for a in range(len(rows) - 1) for _ in range(m)], np.repeat(edges, k))

    if kind == 'kit':
        band([on(0.58, 0.0015), on(0.48, 0.0045), on(0.05, 0.0045), ring(1.388, 0.062, 0.058, 0.061)], ['trim'] * 3, [0, 0.5, 1, 0])
    elif kind == 'casual':
        front = 0.5 + 0.5 * np.cos(th)
        fall = on(0.0, 0.0)
        for a, d in enumerate(1.15 + 0.75 * front ** 6):
            lv = np.array([last - d])
            fall[a] = (t.point(lv, th[a:a + 1]) + t.normal(lv, th[a:a + 1]) * 0.007)[0]
        top = ring(1.402, 0.064, 0.060, 0.064)
        mid = (fall + top) / 2 + np.stack([np.sin(th), 0 * th, np.cos(th)], 1) * 0.004
        band([fall, mid, top], ['top_dark'] * 2, [1, 1, 1])
        band([ring(1.366, 0.060, 0.055, 0.060), ring(1.4015, 0.0635, 0.0595, 0.0635)], ['top_dark'], [0, 0], True)
    elif kind == 'coach':
        band([on(0.9, 0.0015), on(0.7, 0.004), ring(1.384, 0.070, 0.066, 0.070), ring(1.420, 0.066, 0.065, 0.066), ring(1.423, 0.059, 0.058, 0.060)], ['top', 'top', 'trim', 'trim'], [0, 0.5, 1, 1, 0])
    else:
        band([on(0.6, 0.0015), on(0.5, 0.004), on(0.05, 0.0045), ring(1.390, 0.061, 0.057, 0.061)], ['top_dark'] * 3, [0, 0.5, 1, 0])
    return p.skin(rigid('spine'))


def _sleeve_folds(P, N, level, th):
    y = P[..., 1]
    return 0.0030 * gauss(y, 1.215, 0.05) * np.sin(y * 105 + 4 * np.cos(th)) + 0.0022 * gauss(y, 1.16, 0.04) * np.sin(3 * th + 1)


def _long_sleeve_folds(P, N, level, th):
    y = P[..., 1]
    f = 0.0048 * gauss(y, Y_ELBOW, 0.055) * np.sin(y * 118 + 4.5 * np.sin(th))
    f = f + 0.0042 * gauss(y, 0.865, 0.045) * np.sin(y * 130 + 3.5 * np.cos(th))
    return f + 0.0030 * gauss(y, 1.215, 0.05) * np.sin(y * 105 + 4 * np.cos(th))


CAP = [
    # y, half width, front, back, shift towards the neck
    (1.232, 0.0620, 0.0655, 0.0655, 0.001), (1.266, 0.0600, 0.0630, 0.0635, 0.005), (1.293, 0.0530, 0.0550, 0.0560, 0.012),
    (1.313, 0.0410, 0.0420, 0.0430, 0.021), (1.326, 0.0250, 0.0260, 0.0270, 0.030), (1.331, 0.0030, 0.0030, 0.0030, 0.036),
]


def make_sleeve(kind, lod):
    p = Part('sleeve_' + kind)
    K = Tube._key
    cap = [K(y, a, b, c, SX - d, -0.003) for y, a, b, c, d in CAP]
    ang = np.arange(0, 360, 30 if lod == 0 else 60)
    if kind == 'short':
        t = Tube([K(1.090, 0.0715, 0.0750, 0.0750, SX + 0.006), K(1.112, 0.0705, 0.0740, 0.0740, SX + 0.006), K(1.175, 0.0655, 0.0690, 0.0690, SX + 0.003)] + cap, _sleeve_folds)
        if lod == 0:
            p.tube(t, [0, 1, 2, 3, 4, 5, 6, 7, 8], ang, lambda i, j: 'trim' if i == 0 else 'top')
            r = Tube([K(1.090, 0.0715, 0.0750, 0.0750, SX + 0.006), K(1.130, 0.058, 0.060, 0.060, SX + 0.003)], _sleeve_folds)
            p.tube(r, [0, 1], ang, 'top_dark', [0, 0], flip=True)
        else:
            p.tube(t, [0, 1, 3, 5, 6.4, 8], ang, lambda i, j: 'trim' if i == 0 else 'top')
        return p.skin(rigid('arm.L'))
    t = Tube([
        K(0.806, 0.0330, 0.0390, 0.0380, SX), K(0.830, 0.0340, 0.0400, 0.0390, SX), K(0.845, 0.0420, 0.0460, 0.0450, SX),
        K(0.910, 0.0470, 0.0510, 0.0490, SX), K(0.990, 0.0520, 0.0550, 0.0530, SX), K(1.055, 0.0530, 0.0540, 0.0560, SX),
        K(1.110, 0.0560, 0.0590, 0.0580, SX), K(1.172, 0.0610, 0.0640, 0.0640, SX),
    ] + cap, _long_sleeve_folds)

    def slot(i, j):
        if i == 0:
            return 'cuff'
        a = ang[j] + (ang[1] - ang[0]) / 2
        return 'stripe' if (75 <= a <= 105 if lod == 0 else a == 90) else 'top'

    lev = [0, 1, 2, 3, 4, 4.5, 5, 5.5, 6, 7, 8, 9, 10, 11, 12, 13] if lod == 0 else [0, 1, 3.5, 5, 6.5, 8, 10, 11.4, 13]
    p.tube(t, lev, ang, slot, cap_lo='top_dark')
    return p.skin(ARM)


# ---------------------------------------------------------------- bottoms

def _short_folds(P, N, level, th):
    y = P[..., 1]
    f = 0.0062 * smooth(y, 0.76, 0.54) * np.sin(4 * th + 0.8)
    return f + 0.0045 * gauss(y, 0.715, 0.05) * np.sin(y * 80 + 4 * np.cos(th))


def make_shorts(lod):
    p = Part('shorts')
    K = Tube._key
    t = Tube([
        K(0.515, 0.1010, 0.1060, 0.1060, 0.1120, 0.004, 2.1), K(0.535, 0.1005, 0.1055, 0.1055, 0.1115, 0.004, 2.1),
        K(0.610, 0.0960, 0.1010, 0.1030, 0.1030, 0.002, 2.1), K(0.685, 0.0940, 0.0990, 0.1060, 0.0945, 0.0, 2.1),
        K(0.760, 0.0900, 0.0970, 0.1030, 0.0840, 0.0, 2.05), K(0.835, 0.0790, 0.0840, 0.0850, 0.0720, 0.0, 2.05),
        K(0.890, 0.0660, 0.0700, 0.0690, 0.0620, 0.0, 2.05),
    ], _short_folds)
    ang = np.arange(0, 360, 22.5 if lod == 0 else 51.43)[:16 if lod == 0 else 7]

    def slot(i, j):
        if lod == 0 and i == 0:
            return 'trim'
        a = ang[j] + (ang[1] - ang[0]) / 2
        return 'trim' if (67 <= a <= 113 if lod == 0 else 70 <= a <= 110) else 'bottom'

    p.tube(t, [0, 1, 2, 3, 4, 5, 6] if lod == 0 else [0, 2.5, 4, 5, 6], ang, slot, [1] * 6 + [0] if lod == 0 else [1, 1, 1, 0, 0])
    if lod == 0:
        r = Tube([K(0.515, 0.1010, 0.1060, 0.1060, 0.1120, 0.004, 2.1), K(0.580, 0.0800, 0.0850, 0.0860, 0.1030, 0.002, 2.1)], _short_folds)
        p.tube(r, [0, 1], ang, 'bottom_dark', [0, 0], flip=True)
    return p.skin(leg_wear)


def _trouser_folds(P, N, level, th):
    y = P[..., 1]
    f = 0.0062 * gauss(y, 0.135, 0.055) * np.sin(y * 105 + 3.2 * np.cos(th) + 1.2 * np.sin(2 * th))
    f = f + 0.0050 * gauss(y, 0.455, 0.06) * np.sin(y * 92 + 4.2 * np.cos(th))
    f = f + 0.0036 * gauss(y, 0.74, 0.06) * np.sin(y * 76 + 4 * np.cos(th))
    return f + 0.0028 * gauss(np.cos(th), 1, 0.12) * smooth(y, 0.25, 0.4)


def make_trousers(kind, lod):
    p = Part('trousers_' + kind)
    K = Tube._key
    w = 1.0 if kind == 'slim' else 1.17
    hem = 0.062 if kind == 'slim' else 0.066
    t = Tube([
        K(hem, 0.0560 * w, 0.0650 * w, 0.0640 * w, 0.0960, 0.004), K(hem + 0.018, 0.0565 * w, 0.0650 * w, 0.0640 * w, 0.0960, 0.004),
        K(0.150, 0.0580 * w, 0.0630 * w, 0.0650 * w, 0.0960, 0.000), K(0.290, 0.0640 * w, 0.0660 * w, 0.0740 * w, 0.0965, -0.002),
        K(0.400, 0.0640 * w, 0.0670 * w, 0.0680 * w, 0.0970, 0.0), K(0.465, 0.0660 * w, 0.0710 * w, 0.0670 * w, 0.0970, 0.0),
        K(0.540, 0.0710 * w, 0.0750 * w, 0.0740 * w, 0.0970, 0.0), K(0.680, 0.0810, 0.0890, 0.0920, 0.0920, 0.0),
        K(0.760, 0.0880, 0.0970, 0.1050, 0.0840, 0.0, 2.05), K(0.835, 0.0840, 0.0920, 0.0930, 0.0740, 0.0, 2.05), K(0.920, 0.0740, 0.0840, 0.0800, 0.0660, 0.0, 2.05),
    ], _trouser_folds)
    ang = np.arange(0, 360, 25.72)[:14] if lod == 0 else np.arange(0, 360, 60)

    def slot(i, j):
        if lod == 0 and i == 0:
            return 'bottom_dark'
        a = ang[j] + (ang[1] - ang[0]) / 2
        return 'leg_stripe' if kind == 'slim' and abs(a - 90) < (13 if lod == 0 else 31) else 'bottom'

    lev = [0, 1, 1.5, 2, 2.5, 3, 4, 4.5, 5, 5.5, 6, 7, 8, 9, 10] if lod == 0 else [0, 2, 3.5, 4.6, 5.4, 7, 8.5, 10]
    p.tube(t, lev, ang, slot, [1] * (len(lev) - 1) + [0], cap_lo='bottom_dark')
    return p.skin(leg_wear)


def make_knee(lod):
    p = Part('knee')
    K = Tube._key
    t = Tube([
        K(0.315, 0.0490, 0.0480, 0.0600, HX + 0.002, -0.004), K(0.372, 0.0470, 0.0465, 0.0560, HX + 0.001, -0.004), K(0.420, 0.0470, 0.0520, 0.0490, HX, -0.001),
        K(0.465, 0.0495, 0.0590, 0.0470, HX, 0.0, 2.15), K(0.505, 0.0530, 0.0570, 0.0530, HX, 0.0), K(0.560, 0.0625, 0.0660, 0.0640, HX + 0.002, 0.0), K(0.640, 0.0700, 0.0740, 0.0750, HX + 0.002, 0.0),
    ])
    if lod == 0:
        # From inside the sock to a little way up the shorts.
        p.tube(t, [1, 1.6, 2.4, 3, 3.5, 4, 5, 5.5], np.arange(0, 360, 36), 'skin', [0] + [1] * 7)
    else:
        p.tube(t, [0, 1.6, 2.8, 4, 6], np.arange(0, 360, 60), 'skin', [0, 1, 1, 1, 1])
    return p.skin(LEG)


def make_sock(lod):
    p = Part('sock')
    K = Tube._key
    t = Tube([
        K(0.075, 0.0345, 0.0400, 0.0430, HX, 0.0), K(0.120, 0.0340, 0.0370, 0.0420, HX, 0.0), K(0.170, 0.0395, 0.0395, 0.0510, HX, -0.003),
        K(0.235, 0.0530, 0.0480, 0.0690, HX + 0.003, -0.005), K(0.295, 0.0565, 0.0515, 0.0740, HX + 0.004, -0.006), K(0.338, 0.0530, 0.0515, 0.0665, HX + 0.002, -0.004),
        K(0.342, 0.0560, 0.0550, 0.0695, HX + 0.002, -0.004), K(0.374, 0.0540, 0.0540, 0.0655, HX + 0.001, -0.004), K(0.379, 0.0480, 0.0475, 0.0570, HX + 0.001, -0.004),
    ])
    if lod == 0:
        p.tube(t, [0, 1, 2, 3, 4, 5, 6, 7, 8], np.arange(0, 360, 36), lambda i, j: 'trim' if 5 <= i <= 6 else 'sock', [0] + [1] * 7 + [0])
    else:
        p.tube(t, [0, 1, 3, 4.5, 6, 8], np.arange(0, 360, 60), lambda i, j: 'trim' if i == 4 else 'sock', [0, 1, 1, 1, 1, 0])
    return p.skin(LEG)


# ---------------------------------------------------------------- feet

def _last(P, N, level, th):
    """The waist of a shoe: narrower in front of the heel, more so on the inside."""
    z = P[..., 2]
    inside = np.where(P[..., 0] < HX, 1.5, 0.7)
    return -0.0042 * gauss(z, 0.018, 0.035) * inside * smooth(P[..., 1], 0.10, 0.06)


def make_boot(lod):
    p = Part('boot')
    K = Tube._key
    t = Tube([
        K(0.000, 0.0440, 0.1290, 0.1270, HX, 0.053, 2.6), K(0.008, 0.0515, 0.1390, 0.1370, HX, 0.053, 2.6), K(0.030, 0.0530, 0.1415, 0.1390, HX, 0.053, 2.6),
        K(0.0325, 0.0485, 0.1360, 0.1340, HX, 0.053, 2.6), K(0.050, 0.0500, 0.1310, 0.1340, HX, 0.051, 2.5), K(0.070, 0.0480, 0.1100, 0.1320, HX, 0.046, 2.4),
        K(0.090, 0.0445, 0.0770, 0.1210, HX, 0.036, 2.25), K(0.110, 0.0425, 0.0570, 0.0930, HX, 0.016, 2.15), K(0.128, 0.0455, 0.0570, 0.0750, HX, 0.003, 2.05), K(0.137, 0.0425, 0.0530, 0.0700, HX, 0.003, 2.0),
    ], _last)
    if lod == 0:
        ang = np.array([0, 14, 30, 48, 68, 90, 112, 134, 157, 180, 203, 226, 248, 270, 292, 312, 330, 346])
        lev = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    else:
        ang = np.array([0, 32, 90, 148, 180, 212, 270, 328])
        lev = [0, 1.5, 2.9, 4.5, 6.2, 9]

    def slot(i, j):
        a = ang[j] + ((ang[(j + 1) % len(ang)] - ang[j]) % 360) / 2
        side = abs(((a + 180) % 360) - 180)
        if lod == 0:
            if i <= 1:
                return 'sole'
            if i == 2:
                return 'boot'
            if i == 8 or (i in (5, 6) and side > 156):
                return 'flash'
            return 'boot'
        return 'sole' if i == 0 else 'flash' if i == 4 else 'boot'

    p.tube(t, lev, ang, slot, cap_lo='sole', cap_hi='boot')
    if lod == 0:
        def on(lv, deg, lift):
            lv, th = np.asarray(lv, float), np.radians(np.asarray(deg, float))
            return t.point(lv, th) + t.normal(lv, th) * lift, t.normal(lv, th)
        # Laces over the instep.
        for lv in (5.05, 5.75, 6.45):
            w = np.array([-34, -14, 14, 34]) * (1 + 0.35 * (lv - 5))
            P0, N0 = on(np.full(4, lv - 0.17), w, 0.0022)
            P1, N1 = on(np.full(4, lv + 0.17), w, 0.0022)
            p.add(np.concatenate([P0, P1]), np.concatenate([N0, N1]), [(k, k + 1, 4 + k + 1, 4 + k) for k in range(3)], ['sole'] * 3, 0.0)
        # A slanted flash on both sides.
        for s in (-1, 1):
            for a0, a1, w in ((58, 92, 9), (80, 108, 7)):
                lv = np.linspace(3.1, 6.3, 4)
                a = np.linspace(a0, a1, 4)
                P0, N0 = on(lv, s * (a - w / 2), 0.0016)
                P1, N1 = on(lv, s * (a + w / 2), 0.0016)
                p.add(np.concatenate([P0, P1]), np.concatenate([N0, N1]), [(k, k + 1, 4 + k + 1, 4 + k) for k in range(3)], ['flash'] * 3, 0.0)
    return p.skin(chain([('shin.L',), ('foot.L', 0.118, 0.016)]))


def make_sandal(lod):
    p = Part('sandal')
    K = Tube._key
    ang = np.array([0, 20, 42, 66, 90, 120, 150, 180, 210, 240, 270, 294, 318, 340]) if lod == 0 else np.array([0, 40, 90, 150, 210, 270, 320])
    s = Tube([K(0.0, 0.0440, 0.1330, 0.1310, HX, 0.050, 2.5), K(0.020, 0.0450, 0.1345, 0.1325, HX, 0.050, 2.5), K(0.0205, 0.0400, 0.1290, 0.1270, HX, 0.050, 2.5)], _last)
    p.tube(s, [0, 1, 2] if lod == 0 else [0, 1], ang, 'strap', cap_lo='strap', cap_hi='strap')
    f = Tube([
        K(0.019, 0.0360, 0.1230, 0.1170, HX, 0.048, 2.4), K(0.036, 0.0365, 0.1180, 0.1180, HX, 0.046, 2.35), K(0.054, 0.0345, 0.0900, 0.1140, HX, 0.042, 2.25),
        K(0.074, 0.0320, 0.0600, 0.1020, HX, 0.032, 2.15), K(0.098, 0.0310, 0.0400, 0.0680, HX, 0.010, 2.05), K(0.150, 0.0330, 0.0370, 0.0440, HX, 0.0),
    ], _last)
    p.tube(f, [0, 1, 2, 3, 4, 5] if lod == 0 else [0, 1.5, 3, 5], ang, 'skin')

    def instep(x, z):
        """Height of the foot at (x, z)."""
        u = np.linspace(0, f.n - 1, 260)
        y, wx, zf, zb, cx, cz, q = (g(np.interp(u, np.arange(f.n), f.t)) for g in f.f)
        d = z - cz
        ins = (np.abs(x - cx) / wx) ** q + (np.abs(d) / np.where(d >= 0, zf, zb)) ** q < 1
        return y[ins].max() if ins.any() else 0.019

    for z0, z1 in ((0.066, 0.106), (0.022, 0.044)) if lod == 0 else ((0.064, 0.106),):
        xs = np.array([-0.043, -0.0385, -0.030, -0.015, 0.0, 0.015, 0.030, 0.0385, 0.043])
        rows = []
        for z in (z1, z0):
            up = np.array([0.018] + [max(instep(HX + x * 0.86, z), 0.030) + 0.0045 for x in xs[1:-1]] + [0.018])
            rows.append(np.stack([HX + xs, up, np.full(9, z)], 1))
        n = unit(np.stack([xs * 26, np.full(9, 0.85), np.full(9, 0.25)], 1))
        p.add(np.concatenate(rows), np.concatenate([n, n]), [(i, i + 1, 9 + i + 1, 9 + i) for i in range(8)], ['strap'] * 8, 0.0)
    return p.skin(chain([('shin.L',), ('foot.L', 0.118, 0.022)]))


# ---------------------------------------------------------------- hair

HAIRLINE = pchip([0, 22, 45, 62, 76, 86, 94, 108, 122, 150, 180], [37, 36, 30, 18, -8, -14, 10, 8, -24, -38, -42])


def hair_cap(part, lod, off, slot, line=HAIRLINE, lift_top=0.0, edge=1.0):
    """The hair close to the skull: a shell from the hairline to the crown."""
    cols = 24 if lod == 0 else 12
    rows = 7 if lod == 0 else 4
    az = np.arange(cols) * 360 / cols
    base = line(np.abs((az + 180) % 360 - 180))
    P = np.zeros((rows + 1, cols, 3))
    for i in range(rows + 1):
        u = i / rows
        lat = base + (89.0 - base) * u
        o = off * smooth(u, -0.12, 0.16) + lift_top * smooth(u, 0.2, 1.0)
        P[i] = scalp(az, lat, o)
    N = unit(P - HC)
    F = [(i * cols + j, i * cols + (j + 1) % cols, (i + 1) * cols + (j + 1) % cols, (i + 1) * cols + j) for i in range(rows) for j in range(cols)]
    e = np.ones((rows + 1, cols)) * edge
    e[0] = 0.4 * edge
    part.add(P.reshape(-1, 3), N.reshape(-1, 3), F, [slot] * len(F), e.reshape(-1))


def _mix(i):
    return 'hair_light' if i % 3 == 1 else 'hair'


def hair_short(low, top, lod):
    hair_cap(low, lod, 0.011, 'hair', HAIRLINE, 0.010)
    # Fringe swept to one side.
    for i, a in enumerate((-46, -29, -12, 5, 22, 39, 54)):
        tip = 15 + 5 * ((i * 7) % 3) / 2
        scalp_lock(top, [(a * 0.55 + 6, 76, 0.006), (a * 0.9 + 4, 52, 0.026), (a - 7, 31, 0.025), (a - 15, tip, 0.012)], 0.046, 0.024, _mix(i), lod)
    # Crown, laid out from the whorl at the back.
    for i, a in enumerate((-58, -20, 18, 56, 98, 140, 180, 220, 262)):
        fwd = 1 if abs((a + 180) % 360 - 180) < 70 else 0
        scalp_lock(top, [(a, 88, 0.022), (a, 76, 0.031), (a, 61, 0.032), (a * 0.96 - 4 * fwd, 43, 0.022)], 0.062, 0.026, _mix(i + 1), lod)
    for s in (-1, 1):
        for i, (a, l0, l1) in enumerate(((64, 60, 0), (82, 58, -18), (108, 56, 2), (130, 58, -14))):
            scalp_lock(top, [(s * a, l0, 0.004), (s * (a + 1), (l0 + l1) * 0.55, 0.020), (s * (a + 3), l1 + 12, 0.016), (s * (a + 5), l1, 0.008)], 0.046, 0.022, _mix(i + (s > 0)), lod)
    for i, a in enumerate((152, 174, 196, 218)):
        scalp_lock(top, [(a, 62, 0.004), (a, 26, 0.022), (a + 2, 0, 0.018), (a + 3, -20, 0.010)], 0.050, 0.024, _mix(i), lod)
    for s in (-1, 1):
        scalp_lock(low, [(s * 78, 12, 0.008), (s * 79, 2, 0.014), (s * 80, -8, 0.012), (s * 81, -18, 0.006)], 0.030, 0.014, 'hair', lod, rings=4)
    for i, a in enumerate((128, 148, 168, 192, 212, 232)):
        scalp_lock(low, [(a, 8, 0.004), (a, -14, 0.016), (a + 1, -34, 0.013), (a + 2, -47, 0.005)], 0.040, 0.018, _mix(i + 1), lod)


def hair_fade(low, top, lod):
    line = HAIRLINE
    hair_cap(low, lod, 0.0065 if lod == 0 else 0.010, 'scalp', line, 0.0, 0.3)
    # A full top brushed up and back, squared at the sides.
    flat = pchip([0, 30, 60, 90, 130, 180], [38, 38, 42, 46, 44, 38])
    hair_cap(top, lod, 0.017, 'hair', flat, 0.014)
    for i, a in enumerate((-44, -27, -9, 9, 27, 44)):
        scalp_lock(top, [(a, 35, 0.004), (a * 0.98, 42, 0.030), (a * 0.9, 56, 0.046), (a * 0.6, 74, 0.040)], 0.044, 0.030, _mix(i), lod)
    for i, a in enumerate((-90, -58, 58, 90)):
        scalp_lock(top, [(a, 48, 0.006), (a * 0.96, 58, 0.032), (a * 0.88, 72, 0.038), (a * 0.5, 84, 0.030)], 0.052, 0.028, _mix(i + 1), lod)
    for i, a in enumerate((125, 155, 180, 205, 235)):
        scalp_lock(top, [(a * 0.5, 84, 0.022), (a, 74, 0.032), (a, 56, 0.026), (a, 42, 0.008)], 0.056, 0.026, _mix(i), lod)


def hair_spiky(low, top, lod):
    hair_cap(low, lod, 0.011, 'hair', HAIRLINE, 0.008)
    # Fringe: five pointed locks over the forehead.
    for i, (a, tip, tw) in enumerate(((-50, 10, -10), (-27, 17, -12), (-5, 9, 7), (19, 18, 10), (43, 10, 10))):
        scalp_lock(top, [(a * 0.6, 72, 0.008), (a * 0.9, 50, 0.032), (a + tw * 0.4, 30, 0.032), (a + tw, tip, 0.016)], 0.054, 0.028, _mix(i), lod)
    # Crown: big spikes that lean back.
    spikes = [(0, 66, 0.078, -6), (-34, 62, 0.072, -10), (34, 62, 0.072, 10), (-74, 56, 0.064, -12), (74, 56, 0.064, 12), (180, 86, 0.088, 0),
              (-118, 62, 0.072, -8), (118, 62, 0.072, 8), (-155, 54, 0.076, -6), (155, 54, 0.076, 6)]
    for i, (a, l, h, tw) in enumerate(spikes):
        back = 14
        scalp_lock(top, [(a, l - 16, 0.004), (a, l - 8, 0.024), (a + tw * 0.5, l, h * 0.62), (a + tw, l + back * 0.5, h)], 0.066, 0.046, _mix(i + 1), lod, rings=5)
    for s in (-1, 1):
        for i, (a, l0, l1, o) in enumerate(((66, 44, 0, 0.014), (86, 42, -10, 0.012), (106, 40, 6, 0.032), (128, 36, -6, 0.036))):
            scalp_lock(top, [(s * a, l0, 0.006), (s * (a + 2), (l0 + l1) / 2 + 4, 0.024), (s * (a + 6), l1 + 8, 0.024), (s * (a + 11), l1, o)], 0.050, 0.026, _mix(i + (s > 0)), lod)
    for i, (a, l1, o) in enumerate(((150, -14, 0.036), (172, -6, 0.044), (194, -16, 0.038), (214, -8, 0.040))):
        scalp_lock(top, [(a, 36, 0.006), (a, 14, 0.026), (a, 0, 0.030), (a, l1, o)], 0.056, 0.030, _mix(i), lod)
    for i, a in enumerate((130, 152, 174, 196, 216, 234)):
        scalp_lock(low, [(a, 2, 0.004), (a, -18, 0.017), (a, -34, 0.016), (a + 2, -48, 0.014)], 0.042, 0.020, _mix(i + 1), lod)


def hair_curly(low, top, lod):
    hair_cap(low, lod, 0.016, 'hair', HAIRLINE, 0.012)
    rng = np.random.default_rng(7)

    def round_up(P, N):
        return unit(N * 0.55 + unit(P - HC) * 0.45)

    def curl(part, a, l, o, r, i):
        c = scalp(a, l, o)
        rot = euler(*(rng.uniform(-0.6, 0.6, 3)))
        ellipsoid(part, c, np.array([r, r * 0.86, r]) * HS, _mix(i), 4 if lod == 0 else 3, 6 if lod == 0 else 4, rot, 1.0, round_up)

    rows = [(82, 3, 0.032, 0.046), (58, 8, 0.028, 0.043), (35, 11, 0.021, 0.041), (13, 13, 0.016, 0.039), (-9, 13, 0.012, 0.037), (-30, 13, 0.007, 0.032)]
    k = 0
    for r, (lat, n, off, rad) in enumerate(rows):
        for j in range(n):
            a = 360 * (j + 0.5 * (r % 2)) / n + rng.uniform(-6, 6)
            d = abs((a + 180) % 360 - 180)
            if lat < 30 and d < (66 if lat > 0 else 112):
                continue
            if lat < 8 and 78 < d < 104:
                continue
            k += 1
            if lod == 1 and k % 2 and lat < 70:
                curl(top, a, lat, off, rad * 1.25, k)
            elif lod == 0:
                curl(low if lat < -5 else top, a, lat + rng.uniform(-4, 4), off, rad * rng.uniform(0.92, 1.12), k)
    for i, a in enumerate((-44, -20, 4, 28, 50)):
        curl(top, a, 34 + 4 * (i % 2), 0.014, 0.028, i)


def hair_long(low, top, lod):
    hair_cap(low, lod, 0.014, 'hair', pchip([0, 22, 45, 62, 76, 86, 94, 108, 122, 150, 180], [38, 37, 31, 20, 4, -6, -6, -14, -26, -38, -42]), 0.014)
    # Parted fringe.
    for i, (a0, a1, tip) in enumerate(((-4, -16, 14), (-8, -34, 8), (-12, -54, -4), (6, 14, 18), (10, 33, 9), (14, 54, -4))):
        scalp_lock(top, [(a0, 74, 0.008), ((a0 + a1) / 2, 52, 0.028), (a1 * 0.95, 30, 0.027), (a1 * 1.08, tip, 0.014)], 0.048, 0.022, _mix(i), lod)
    for i, a in enumerate((-70, -24, 24, 70)):
        scalp_lock(top, [(a * 0.2, 86, 0.012), (a, 72, 0.026), (a * 1.05, 54, 0.027), (a * 1.1, 36, 0.016)], 0.064, 0.024, _mix(i + 1), lod)

    def fall(part, a, z_out, y_end, sway, w, i, l0=60):
        """A long lock: down the head, then free over the shoulder or the back."""
        pts = [scalp(a, l0, 0.006), scalp(a, l0 * 0.45, 0.024), scalp(a, 2, 0.028)]
        side = np.array([math.sin(math.radians(a)), 0, math.cos(math.radians(a))])
        p = pts[-1]
        mid = np.array([p[0] * 1.0, CHIN + 0.03 * HS, p[2] * 1.0]) + side * 0.004
        end = np.array([p[0] * (0.92 + sway), y_end, p[2] * 0.9 - z_out])
        low_ = np.array([(mid[0] + end[0]) / 2, (mid[1] + end[1]) / 2, (mid[2] + end[2]) / 2 - z_out * 0.1]) + side * 0.008
        lock(part, pts + [mid, low_, end], w * HS, 0.028 * HS, _mix(i), lod, rings=8, taper=STRAND)

    for s in (-1, 1):
        # In front of the ears, then behind them.
        fall(low, s * 74, -0.016, CHIN - 0.020, -0.03, 0.046, 1, 52)
        fall(low, s * 103, 0.008, 1.305, 0.00, 0.064, 0)
        fall(low, s * 122, 0.014, 1.262, -0.02, 0.068, 1)
        fall(low, s * 142, 0.020, 1.232, -0.06, 0.070, 2)
        fall(low, s * 162, 0.024, 1.214, -0.04, 0.066, 3)
    fall(low, 180, 0.026, 1.205, 0.0, 0.066, 1)


HAIR = {'short': hair_short, 'fade': hair_fade, 'spiky': hair_spiky, 'curly': hair_curly, 'long': hair_long}


def hair_weight(P):
    """Long hair leans on the back a little, so it does not swing through it."""
    W = np.zeros((len(P), len(BONES)))
    t = smooth(P[:, 1], 1.40, 1.22) * 0.55
    W[:, B['head']] = 1 - t
    W[:, B['spine']] = t
    return W


def make_hair(style, lod):
    low, top = Part(f'hair_{style}_low'), Part(f'hair_{style}_top')
    HAIR[style](low, top, lod)
    return low.skin(hair_weight), top.skin(hair_weight)


# ---------------------------------------------------------------- accessories

def make_cap(lod):
    p = Part('cap')
    cols = 20 if lod == 0 else 10
    rows = 6 if lod == 0 else 3
    az = np.arange(cols) * 360 / cols
    d = np.abs((az + 180) % 360 - 180)
    base = 21 - 16 * (d / 180)
    P = np.zeros((rows + 1, cols, 3))
    for i in range(rows + 1):
        u = i / rows
        P[i] = scalp(az, base + (89.5 - base) * u, 0.022 + 0.012 * math.sin(u * math.pi * 0.5) * (1 - 0.3 * u))
    N = unit(P - HC)
    F = [(i * cols + j, i * cols + (j + 1) % cols, (i + 1) * cols + (j + 1) % cols, (i + 1) * cols + j) for i in range(rows) for j in range(cols)]
    S = ['brim' if i == 0 and lod == 0 else 'cap' for i in range(rows) for _ in range(cols)]
    p.add(P.reshape(-1, 3), N.reshape(-1, 3), F, S)
    # Brim: a curved plate with a top and an underside.
    n = 11 if lod == 0 else 6
    a = np.linspace(-58, 58, n)
    inner = scalp(a, 21 - 16 * np.abs(a) / 180 + 3.5, 0.019)
    k = np.cos(np.radians(a * 90 / 62))
    bow = (np.abs(a) / 58) ** 2
    outer = inner + np.stack([np.sin(np.radians(a)) * 0.022, -0.006 - 0.018 * bow, 0.014 + 0.086 * k], 1)
    for y, up in ((0.0, 1), (-0.007, -1)):
        q = np.concatenate([inner + [0, y, 0], outer + [0, y, 0]])
        p.add(q, np.tile([0, up * 0.96, 0.28], (2 * n, 1)), [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], ['brim'] * (n - 1))
    rim = np.concatenate([outer, outer + [0, -0.007, 0]])
    p.add(rim, np.tile([0, 0, 1], (2 * n, 1)), [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], ['brim'] * (n - 1))
    if lod == 0:
        ellipsoid(p, scalp(0, 90, 0.030), (0.011, 0.006, 0.011), 'button', 3, 6)
    return p.skin(rigid('head'))


def make_songkok(lod):
    p = Part('songkok')
    y0, y1 = CHIN + 0.196 * HS, CHIN + 0.336 * HS
    K = Tube._key
    a, f, b = 0.138 * HS, 0.137 * HS, 0.153 * HS
    t = Tube([K(y0, a, f, b, 0, -0.014, 2.15), K(y0 + 0.004, a + 0.002, f + 0.002, b + 0.002, 0, -0.014, 2.15), K(y1 - 0.006, a * 0.97, f * 0.97, b * 0.97, 0, -0.018, 2.15), K(y1, a * 0.94, f * 0.94, b * 0.94, 0, -0.018, 2.15)])
    ang = np.arange(0, 360, 20 if lod == 0 else 45)
    p.tube(t, [0, 1, 2, 3] if lod == 0 else [0, 3], ang, 'songkok', cap_hi='songkok_top')
    return p.skin(rigid('head'))


def make_headband(lod):
    p = Part('headband')
    az = np.arange(0, 360, 20 if lod == 0 else 45)
    d = np.abs((az + 180) % 360 - 180)
    lat = 24 - 20 * (d / 180)
    out = 0.0300 + 0.0100 * smooth(d, 35, 85)
    rows = [(lat - 6.5, 0.018), (lat - 6, out), (lat + 6, out + 0.0015), (lat + 6.5, 0.018)] if lod == 0 else [(lat - 6.5, out), (lat + 6.5, out + 0.0015)]
    P = np.stack([scalp(az, la, o) for la, o in rows])
    c = len(az)
    N = np.repeat(unit((P.mean(0) - HC) * [1, 0.3, 1])[None], len(rows), 0)
    F = [(i * c + j, i * c + (j + 1) % c, (i + 1) * c + (j + 1) % c, (i + 1) * c + j) for i in range(len(rows) - 1) for j in range(c)]
    p.add(P.reshape(-1, 3), N.reshape(-1, 3), F, ['band'] * len(F))
    knot = scalp(180, 4, 0.044)
    ellipsoid(p, knot, (0.016, 0.014, 0.012), 'band', 4 if lod == 0 else 2, 6 if lod == 0 else 4)
    for s in (-1, 1):
        lock(p, [knot, knot + [s * 0.022, -0.030, -0.030], knot + [s * 0.040, -0.085, -0.036], knot + [s * 0.046, -0.135, -0.022]], 0.030, 0.008, 'band', lod, rings=5, taper=pchip([0, 0.3, 1], [0.5, 0.9, 1.0]), round_=0.3)
    return p.skin(rigid('head'))


def make_glasses(lod):
    p = Part('glasses')
    n = 14 if lod == 0 else 8

    def front(x, y, lift):
        """A plane in front of the face that bends back towards the temples."""
        x = np.asarray(x, float)
        P, N = face(np.zeros_like(x), np.full_like(x, EYE_Y), 0.0)
        z = P[..., 2] + 0.006 - 2.4 * np.abs(x * HS) ** 2.1 + lift
        return np.stack([x * HS, CHIN + np.asarray(y, float) * HS, z], -1), np.stack([x * 3.0, 0 * x, 0 * x + 1], -1)

    for s in (-1, 1):
        a = np.linspace(0, 2 * np.pi, n, endpoint=False)
        sq = lambda v: np.sign(v) * np.abs(v) ** 0.72
        for k0, k1, lift in ((1.0, 1.15, 0.0),):
            x0, y0 = s * (EYE_X + 0.001) + 0.0320 * k0 * sq(np.sin(a)), EYE_Y + 0.0275 * k0 * sq(np.cos(a))
            x1, y1 = s * (EYE_X + 0.001) + 0.0320 * k1 * sq(np.sin(a)), EYE_Y + 0.0275 * k1 * sq(np.cos(a))
            P0, N0 = front(x0, y0, 0.0)
            P1, N1 = front(x1, y1, 0.0)
            p.add(np.concatenate([P0, P1]), unit(np.concatenate([N0, N1])), [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], ['ink'] * n, 0.0)
        # Temple arm.
        hinge, _ = front(np.array([s * 0.084]), np.array([EYE_Y + 0.010]), 0.0)
        ear = np.array([s * 0.1255 * HS, CHIN + 0.131 * HS, -0.020])
        q = np.stack([hinge[0], np.array([s * 0.1235 * HS, hinge[0][1], 0.045]), ear])
        u = np.concatenate([q + [0, 0.0035, 0], q - [0, 0.0035, 0]])
        p.add(u, np.tile([s, 0, 0.1], (6, 1)), [(0, 1, 4, 3), (1, 2, 5, 4)], ['ink'] * 2, 0.0)
    x = np.linspace(-0.0150, 0.0150, 4)
    P0, N0 = front(x, np.full(4, EYE_Y + 0.0105), 0.0)
    P1, N1 = front(x, np.full(4, EYE_Y + 0.0045), 0.0)
    p.add(np.concatenate([P0, P1]), unit(np.concatenate([N0, N1])), [(i, i + 1, 4 + i + 1, 4 + i) for i in range(3)], ['ink'] * 3, 0.0)
    return p.skin(rigid('head'))


# ---------------------------------------------------------------- scene

# name -> (builder, mirrored to the right side)
PARTS = [
    (make_head, False), (make_eyes, False), (make_lids, False), (make_face, False), (make_neck, False),
    (make_arm, True), (make_hand, True),
    (lambda l: make_torso('kit', l), False), (lambda l: make_torso('casual', l), False), (lambda l: make_torso('coach', l), False), (lambda l: make_torso('elder', l), False),
    (lambda l: make_collar('kit', l), False), (lambda l: make_collar('casual', l), False), (lambda l: make_collar('coach', l), False), (lambda l: make_collar('elder', l), False),
    (lambda l: make_sleeve('short', l), True), (lambda l: make_sleeve('long', l), True),
    (make_shorts, True), (lambda l: make_trousers('slim', l), True), (lambda l: make_trousers('wide', l), True),
    (make_knee, True), (make_sock, True), (make_boot, True), (make_sandal, True),
    (make_cap, False), (make_songkok, False), (make_headband, False), (make_glasses, False),
]


def make_armature(collection):
    arm = bpy.data.armatures.new('skeleton')
    ob = bpy.data.objects.new('skeleton', arm)
    collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    to = lambda p: (p[0], -p[2], p[1])
    made = {}
    for name in BONES:
        left = name.replace('.R', '.L')
        m = -1 if name.endswith('.R') else 1
        h, t = JOINTS[left], TAILS[left]
        b = arm.edit_bones.new(name)
        b.head = to((h[0] * m, h[1], h[2]))
        b.tail = to((t[0] * m, t[1], t[2]))
        par = PARENT.get(left)
        if par:
            b.parent = made[par.replace('.L', '.R') if name.endswith('.R') and par.endswith('.L') else par]
        made[name] = b
    bpy.ops.object.mode_set(mode='OBJECT')
    ob.show_in_front = True
    arm.display_type = 'STICK'
    return ob


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    rig = bpy.data.collections.new('rig')
    scene.collection.children.link(rig)
    armature = make_armature(rig)
    report = []
    for lod in (0, 1):
        col = bpy.data.collections.new(f'detail{lod}')
        scene.collection.children.link(col)
        made = [(fn(lod), mirror) for fn, mirror in PARTS]
        for style in HAIR:
            made += [(p, False) for p in make_hair(style, lod)]
        for part, mirror in made:
            name = part.name
            part.name = name if lod == 0 else name + '.far'
            part.to_object(col, armature, mirror)
            report.append((lod, name, part.triangles() * (2 if mirror else 1)))
        col.hide_viewport = lod == 1
        col.hide_render = lod == 1
    for lod in (0, 1):
        t = {n: k for l, n, k in report if l == lod}
        kit = ['head', 'eyes', 'lids', 'face', 'neck', 'arm', 'hand', 'torso_kit', 'collar_kit', 'sleeve_short', 'shorts', 'knee', 'sock', 'boot']
        print(f'detail {lod}:', ' '.join(f'{n}={k}' for n, k in t.items()))
        print(f'  body in kit {sum(t[n] for n in kit)}, with short hair {sum(t[n] for n in kit) + t["hair_short_low"] + t["hair_short_top"]}')
    out = os.path.join(ROOT, 'art')
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, 'character.blend')
    # Blender's window layout remembers a folder of whoever runs this. The repository is public.
    for screen in bpy.data.screens:
        for area in screen.areas:
            for space in area.spaces:
                if space.type == 'FILE_BROWSER' and space.params:
                    # The long one first: a short one leaves the end of the old path in the file.
                    space.params.directory = b'/' * 1000
                    space.params.directory = b'//'
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    print('saved', path)


if __name__ == '__main__':
    main()
