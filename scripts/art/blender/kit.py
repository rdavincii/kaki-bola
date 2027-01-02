"""
Modelling tools for the Kaki Bola character, used by build_character.py inside Blender.

Shapes are written down in the game's own axes: metres, +Y up, +Z forward, the character's
left is +X. They are turned into Blender's axes (Z up, facing -Y) only when a mesh object is
made, in `Part.to_object`.

A part is sampled from a smooth surface function, so the same shape gives a detailed mesh
(level 0) and a light one (level 1), and its normals come from the surface, not the facets.
"""
import math

import bpy
import numpy as np

# Bones, in the order of src/art/skeleton.ts.
BONES = [
    'hips', 'spine', 'head', 'arm.L', 'fore.L', 'arm.R', 'fore.R',
    'thigh.L', 'shin.L', 'foot.L', 'thigh.R', 'shin.R', 'foot.R', 'eyes', 'lids',
]
B = {n: i for i, n in enumerate(BONES)}


# ------------------------------------------------------------------ maths

def smooth(x, a, b):
    """0 at a, 1 at b, eased. Works with a > b."""
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def gauss(x, c, s):
    return np.exp(-((np.asarray(x, float) - c) / s) ** 2)


def pchip(t, v):
    """Monotone cubic through (t, v): follows the keys without overshooting."""
    t = np.asarray(t, float)
    v = np.asarray(v, float)
    h = np.diff(t)
    d = np.diff(v) / h
    m = np.zeros(len(t))
    if len(t) == 2:
        m[:] = d[0]
    else:
        for i in range(1, len(t) - 1):
            if d[i - 1] * d[i] > 0:
                w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
                m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
        m[0], m[-1] = d[0], d[-1]

    def f(x):
        x = np.clip(np.asarray(x, float), t[0], t[-1])
        i = np.clip(np.searchsorted(t, x, side='right') - 1, 0, len(h) - 1)
        s = (x - t[i]) / h[i]
        a = (1 + 2 * s) * (1 - s) ** 2
        b = s * (1 - s) ** 2
        c = s * s * (3 - 2 * s)
        e = s * s * (s - 1)
        return a * v[i] + b * h[i] * m[i] + c * v[i + 1] + e * h[i] * m[i + 1]

    return f


def unit(v):
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-9)


# ------------------------------------------------------------------ surfaces

class Tube:
    """
    A surface round a vertical axis. Keys run from one end to the other:
    (y, half width, front depth, back depth, centre x, centre z, roundness).
    Roundness 2 is an ellipse, higher is boxier.
    `push(P, N, u, th)` may return extra metres along the outward direction (folds, muscle).
    """

    def __init__(self, keys, push=None):
        k = np.array([self._key(*q) for q in keys], float)
        step = np.maximum(np.linalg.norm(np.diff(k[:, [0, 1, 2]], axis=0), axis=1), 1e-4)
        self.n = len(k)
        self.t = np.concatenate([[0], np.cumsum(step)])
        self.f = [pchip(self.t, k[:, c]) for c in range(7)]
        self.push = push

    @staticmethod
    def _key(y, wx, zf, zb=None, cx=0.0, cz=0.0, p=2.0):
        return (y, wx, zf, zf if zb is None else zb, cx, cz, p)

    def base(self, level, th):
        """Point at a key level (0 .. n-1, fractions between keys) and an angle from the front."""
        u = np.interp(level, np.arange(self.n), self.t)
        y, wx, zf, zb, cx, cz, p = (f(u) for f in self.f)
        e = 2.0 / p
        s, c = np.sin(th), np.cos(th)
        sx = np.sign(s) * np.abs(s) ** e
        sz = np.sign(c) * np.abs(c) ** e
        zz = np.where(c >= 0, zf, zb)
        return np.stack([cx + wx * sx, y + 0 * th, cz + zz * sz], -1)

    def point(self, level, th):
        level, th = np.broadcast_arrays(np.asarray(level, float), np.asarray(th, float))
        P = self.base(level, th)
        if self.push is not None:
            N = self._normal(self.base, level, th)
            P = P + N * self.push(P, N, level, th)[..., None]
        return P

    def _normal(self, fn, level, th):
        e = 1e-3
        a = fn(level, th + e) - fn(level, th - e)
        up = np.clip(level + 0.02, 0, self.n - 1)
        dn = np.clip(level - 0.02, 0, self.n - 1)
        b = fn(up, th) - fn(dn, th)
        return unit(np.cross(b, a) * -1.0 * self._sign())

    def _sign(self):
        """-1 when the keys run downwards."""
        return 1.0 if self.f[0](self.t[-1]) >= self.f[0](self.t[0]) else -1.0

    def normal(self, level, th):
        level, th = np.broadcast_arrays(np.asarray(level, float), np.asarray(th, float))
        return self._normal(self.point, level, th)


class Part:
    """Vertices, normals, faces and colour slots of one piece, at one level of detail."""

    def __init__(self, name):
        self.name = name
        self.P = []
        self.N = []
        self.F = []
        self.S = []
        self.edge = []
        self.weight = None
        self.count = 0

    def add(self, P, N, faces, slots, edge=1.0):
        P = np.asarray(P, float).reshape(-1, 3)
        N = np.asarray(N, float).reshape(-1, 3)
        base = self.count
        self.P.append(P)
        self.N.append(N)
        self.edge.append(np.broadcast_to(np.asarray(edge, float), (len(P),)).copy())
        for f, s in zip(faces, slots):
            # Faces look the way their normals point, whatever order they were written in.
            i = list(f)
            g = np.zeros(3)
            for a, b in zip(i, i[1:] + i[:1]):
                g += np.cross(P[a], P[b])
            if g @ N[i].sum(0) < 0:
                i.reverse()
            self.F.append(tuple(base + q for q in i))
            self.S.append(s)
        self.count += len(P)
        return base

    def tube(self, tube, levels, angles, slot, edge=None, cap_lo=None, cap_hi=None, closed=True, flip=False):
        """
        Sample a Tube. `slot` is a name or a function (row, column) -> name. Angles in degrees
        from the front towards the character's left. Caps are a slot name or None.
        """
        levels = np.asarray(levels, float)
        ang = np.radians(np.asarray(angles, float))
        L, A = np.meshgrid(levels, ang, indexing='ij')
        P = tube.point(L, A)
        N = tube.normal(L, A)
        rows, cols = P.shape[:2]
        up = tube._sign() > 0
        faces, slots = [], []
        for i in range(rows - 1):
            for j in range(cols if closed else cols - 1):
                k = (j + 1) % cols
                q = (i * cols + j, i * cols + k, (i + 1) * cols + k, (i + 1) * cols + j)
                faces.append(q if up != flip else q[::-1])
                slots.append(slot(i, j) if callable(slot) else slot)
        e = np.ones(rows) if edge is None else np.asarray(edge, float)
        base = self.add(P, N if not flip else -N, faces, slots, np.repeat(e, cols))
        for cap, row, out in ((cap_lo, 0, -1.0), (cap_hi, rows - 1, 1.0)):
            if cap is None:
                continue
            ring = P[row]
            d = np.array([0, out * (1 if up else -1), 0], float)
            c = ring.mean(0, keepdims=True)
            pts = np.concatenate([ring, c])
            fs = []
            for j in range(cols):
                k = (j + 1) % cols
                f = (j, k, cols)
                fs.append(f if d[1] > 0 else f[::-1])
            self.add(pts, np.tile(d, (cols + 1, 1)), fs, [cap] * cols, e[row])
        return base

    def skin(self, fn):
        """Bone weights: fn(points) -> array (n, bones)."""
        self.weight = fn
        return self

    def arrays(self):
        P = np.concatenate(self.P)
        N = unit(np.concatenate(self.N))
        return P, N, np.concatenate(self.edge)

    def triangles(self):
        return sum(len(f) - 2 for f in self.F)

    def to_object(self, collection, armature, mirror):
        P, N, edge = self.arrays()
        W = self.weight(P)
        W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)
        # Weld the vertices that share a place, a slot border or a cap keep their own normals
        # through the corner normals below.
        key = {}
        remap = np.zeros(len(P), int)
        keep = []
        for i, p in enumerate(np.round(P, 6)):
            k = tuple(p)
            j = key.get(k)
            if j is None:
                j = key[k] = len(keep)
                keep.append(i)
            remap[i] = j
        slots = []
        faces, mats, corner = [], [], []
        for f, s in zip(self.F, self.S):
            g = [remap[i] for i in f]
            loop, src = [], []
            for a, b in zip(g, f):
                if a not in loop:
                    loop.append(a)
                    src.append(b)
            if len(loop) < 3:
                continue
            if s not in slots:
                slots.append(s)
            faces.append(loop)
            mats.append(slots.index(s))
            corner.extend(src)
        keep = np.array(keep)
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata([(p[0], -p[2], p[1]) for p in P[keep]], [], faces)
        for s in slots:
            mesh.materials.append(slot_material(s))
        mesh.polygons.foreach_set('material_index', mats)
        mesh.polygons.foreach_set('use_smooth', [True] * len(faces))
        mesh.update()
        if len(mesh.loops) != len(corner):
            raise RuntimeError(f'{self.name}: {len(mesh.loops)} corners, expected {len(corner)}')
        mesh.normals_split_custom_set([(N[i][0], -N[i][2], N[i][1]) for i in corner])
        line = mesh.attributes.new('outline', 'FLOAT', 'POINT')
        line.data.foreach_set('value', edge[keep].astype(np.float32))

        ob = bpy.data.objects.new(self.name, mesh)
        collection.objects.link(ob)
        for b, name in enumerate(BONES):
            ids = np.nonzero(W[keep][:, b] > 0.004)[0]
            if len(ids) == 0 and not (mirror and name.endswith('.R')):
                continue
            g = ob.vertex_groups.new(name=name)
            for i in ids:
                g.add([int(i)], float(W[keep[i], b]), 'REPLACE')
        if mirror:
            m = ob.modifiers.new('Mirror', 'MIRROR')
            m.use_axis = (True, False, False)
            m.use_mirror_merge = False
        ob.parent = armature
        a = ob.modifiers.new('Armature', 'ARMATURE')
        a.object = armature
        return ob


# ------------------------------------------------------------------ colour slots

# Preview colours in Blender. The game fills the slots from each character's own look.
SLOTS = {
    'skin': 0xdba670, 'skin_dark': 0xb97d48, 'lip': 0xa8604a, 'hair': 0x1c1c22, 'hair_light': 0x34343e,
    'scalp': 0x7a5c44, 'brow': 0x1c1c22, 'white': 0xfafafa, 'ink': 0x1b1a2e, 'iris': 0x3a2014,
    'iris_light': 0x9a5f30, 'top': 0xe23d28, 'top_dark': 0xb52f1f, 'trim': 0x26263a, 'bottom': 0x26263a,
    'bottom_dark': 0x1b1b2a, 'sock': 0xe23d28, 'boot': 0x22222c, 'sole': 0xf2ede0, 'flash': 0xe23d28,
    'strap': 0x3a2a20, 'cap': 0xe23d28, 'brim': 0xa82c1c, 'button': 0xf5f5f5, 'songkok': 0x17161f,
    'songkok_top': 0x2d2b3a, 'band': 0xf5f5f5, 'cuff': 0xb52f1f, 'stripe': 0xe23d28, 'leg_stripe': 0x26263a, 'whistle': 0xffc21a, 'cord': 0xfff4dc,
}


def srgb(hex_):
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(hex_ >> 16 & 255), lin(hex_ >> 8 & 255), lin(hex_ & 255), 1.0)


def slot_material(name):
    m = bpy.data.materials.get(name)
    if m is None:
        if name not in SLOTS:
            raise KeyError(f'unknown colour slot {name}')
        m = bpy.data.materials.new(name)
        m.diffuse_color = srgb(SLOTS[name])
        m.use_nodes = True
        bsdf = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf:
            bsdf.inputs['Base Color'].default_value = srgb(SLOTS[name])
            bsdf.inputs['Roughness'].default_value = 0.8
    return m
