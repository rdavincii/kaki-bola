"""
Turns art/character.blend into src/art/modelData.ts, the model the game loads.

    blender --background art/character.blend --python scripts/art/blender/export_character.py

Edit the model in Blender, save, run this, done. What it relies on:
- collections `detail0` (near) and `detail1` (far, object names end in `.far`),
- a material's name is the colour slot, filled from each character's look by the game,
- vertex groups are the bones of the armature; a Mirror modifier means "also on the right",
- the point attribute `outline` scales the dark line (0 = none).
Shade in corners is worked out here and stored per vertex.
"""
import base64
import json
import os
import struct

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
POS = 16000.0
BONES = [b.name for b in bpy.data.objects['skeleton'].data.bones]
ORDER = ['hips', 'spine', 'head', 'arm.L', 'fore.L', 'arm.R', 'fore.R', 'thigh.L', 'shin.L', 'foot.L', 'thigh.R', 'shin.R', 'foot.R', 'eyes', 'lids']
assert sorted(BONES) == sorted(ORDER), BONES
SLOTS = []

# Which pieces darken which: an arm swings, so it leaves no shade on the shirt and the other way round.
BODY = ['head', 'neck']
WORN = {
    'kit': ['torso_kit', 'collar_kit', 'shorts', 'knee', 'sock', 'boot'],
    'casual': ['torso_casual', 'collar_casual', 'trousers_slim', 'boot'],
    'coach': ['torso_coach', 'collar_coach', 'trousers_slim', 'boot'],
    'elder': ['torso_elder', 'collar_elder', 'trousers_wide', 'sandal'],
}
ARMS = {'arm': ['sleeve_short'], 'hand': [], 'sleeve_short': ['arm'], 'sleeve_long': ['hand']}


def around(name):
    if name in ARMS:
        return [name] + ARMS[name]
    if name.startswith('hair_'):
        style = name.split('_')[1]
        return BODY + [f'hair_{style}_low', f'hair_{style}_top']
    if name in ('cap', 'songkok', 'headband', 'glasses'):
        return BODY + [name]
    for set_ in WORN.values():
        if name in set_:
            return BODY + set_
    return BODY + ['hair_short_low', 'hair_short_top'] + WORN['kit']


def soup(names, far):
    V, F = [], []
    for n in names:
        ob = bpy.data.objects[n + ('.far' if far else '')]
        me = ob.data
        v = [x.co.copy() for x in me.vertices]
        sides = [1, -1] if any(m.type == 'MIRROR' for m in ob.modifiers) else [1]
        for s in sides:
            b = len(V)
            V += [Vector((p.x * s, p.y, p.z)) for p in v]
            F += [[b + i for i in p.vertices] for p in me.polygons]
    return BVHTree.FromPolygons(V, F)


rng = np.random.default_rng(3)
RAYS = []
for i in range(72):
    u, a = (i + 0.5) / 72, i * 2.399963
    r = np.sqrt(u)
    RAYS.append((r * np.cos(a), r * np.sin(a), np.sqrt(1 - u)))
REACH = 0.16


def shade(tree, p, n):
    """How open the sky is above a point: 1 in the open, lower in a fold or under a chin."""
    n = n.normalized()
    t = n.orthogonal().normalized()
    b = n.cross(t)
    o = p + n * 0.004
    s = 0.0
    for x, y, z in RAYS:
        hit = tree.ray_cast(o, t * x + b * y + n * z, REACH)
        if hit[0] is not None:
            s += 1 - hit[3] / REACH
    return 1 - s / len(RAYS)


def q8(v):
    return max(-127, min(127, int(round(v * 127))))


def export(ob, far, out):
    me = ob.data
    me.calc_loop_triangles()
    name = ob.name.removesuffix('.far')
    groups = {g.index: g.name for g in ob.vertex_groups}
    line = me.attributes['outline'].data
    normals = [c.vector.copy() for c in me.corner_normals]
    mats = []
    for m in me.materials:
        if m.name not in SLOTS:
            SLOTS.append(m.name)
        mats.append(SLOTS.index(m.name))
    # The outline is pushed out along one direction per point, or it would tear at the seams.
    hull = [Vector() for _ in me.vertices]
    for c, l in enumerate(me.loops):
        hull[l.vertex_index] += normals[c]
    flat = ob.name.startswith(('eyes', 'lids', 'face', 'glasses'))
    tree = None if flat else soup(around(name), far)
    dark = {}
    keys, rows, idx = {}, [], []
    for t in me.loop_triangles:
        slot = mats[t.material_index]
        for c in t.loops:
            v = me.loops[c].vertex_index
            n = normals[c]
            k = (v, q8(n.x), q8(n.y), q8(n.z), slot)
            i = keys.get(k)
            if i is None:
                i = keys[k] = len(rows)
                p = me.vertices[v].co
                h = hull[v].normalized() if hull[v].length > 1e-6 else n
                w = sorted(((g.weight, ORDER.index(groups[g.group])) for g in me.vertices[v].groups), reverse=True)[:4]
                tot = sum(x for x, _ in w)
                wq = [int(round(x / tot * 255)) for x, _ in w]
                wq[0] += 255 - sum(wq)
                bq = [b for _, b in w]
                wq += [0] * (4 - len(wq))
                bq += [0] * (4 - len(bq))
                a = 1.0 if tree is None else shade(tree, p, h if h.dot(n) > 0.3 else n)
                dark[i] = a
                rows.append((p, n, h, slot, a, line[v].value, bq, wq))
            idx.append(i)
    # Blender (x, y, z) is the game's (x, z, -y).
    data = bytearray()
    for p, *_ in rows:
        data += struct.pack('<3h', *(int(round(x * POS)) for x in (p.x, p.z, -p.y)))
    for _, n, *_ in rows:
        data += struct.pack('<3b', q8(n.x), q8(n.z), q8(-n.y))
    for _, _, h, *_ in rows:
        data += struct.pack('<3b', q8(h.x), q8(h.z), q8(-h.y))
    for r in rows:
        data += struct.pack('<B', r[3])
    for r in rows:
        data += struct.pack('<B', int(round(255 * r[4])))
    for r in rows:
        data += struct.pack('<B', max(0, min(255, int(round(200 * r[5])))))
    for r in rows:
        data += struct.pack('<4B', *r[6])
    for r in rows:
        data += struct.pack('<4B', *r[7])
    if len(data) % 2:
        data += b'\0'
    data += struct.pack(f'<{len(idx)}H', *idx)
    at = len(out)
    out += data
    if len(out) % 2:
        out += b'\0'
    return [at, len(rows), len(idx)], any(m.type == 'MIRROR' for m in ob.modifiers)


def main():
    out = bytearray()
    parts = {}
    for far in (False, True):
        for ob in sorted(bpy.data.collections['detail1' if far else 'detail0'].objects, key=lambda o: o.name):
            name = ob.name.removesuffix('.far')
            span, mirrored = export(ob, far, out)
            p = parts.setdefault(name, {'mirror': mirrored, 'detail': []})
            p['detail'].append(span)
    head = json.dumps({'scale': POS, 'slots': SLOTS, 'parts': parts}, separators=(',', ':'))
    text = (
        '/* Written by scripts/art/blender/export_character.py from art/character.blend. Do not edit by hand. */\n'
        '/* eslint-disable */\n'
        'export interface ModelHead {\n'
        '  scale: number;\n'
        '  slots: string[];\n'
        '  /** Per level of detail: byte offset, vertices, indices. */\n'
        '  parts: Record<string, { mirror: boolean; detail: number[][] }>;\n'
        '}\n'
        f'export const MODEL: ModelHead = {head};\n'
        f"export const MODEL_DATA =\n  '{base64.b64encode(bytes(out)).decode()}';\n"
    )
    path = os.path.join(ROOT, 'src', 'art', 'modelData.ts')
    with open(path, 'w', encoding='utf8', newline='\n') as f:
        f.write(text)
    print('wrote', path, len(text) // 1024, 'KB,', len(parts), 'parts,', sum(d[1] for p in parts.values() for d in p['detail']), 'vertices')


main()
