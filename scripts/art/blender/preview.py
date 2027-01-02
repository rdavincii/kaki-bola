"""
Contact sheet of the model, drawn by Blender.

    blender --background art/character.blend --python scripts/art/blender/preview.py -- <out.png> <view> <parts ...>

view: front | side | back | 34 | face | face34. Parts: names of the objects to show, or "kit:short"
for a whole character (outfit:hair[:accessory]).
"""
import math
import sys

import bpy

argv = sys.argv[sys.argv.index('--') + 1:]
out, views, sets = argv[0], argv[1].split(','), argv[2:]
WEAR = {
    'kit': ['torso_kit', 'collar_kit', 'sleeve_short', 'arm', 'shorts', 'knee', 'sock', 'boot'],
    'casual': ['torso_casual', 'collar_casual', 'sleeve_short', 'arm', 'trousers_slim', 'boot'],
    'coach': ['torso_coach', 'collar_coach', 'sleeve_long', 'trousers_slim', 'boot'],
    'elder': ['torso_elder', 'collar_elder', 'sleeve_long', 'trousers_wide', 'sandal'],
}
BASE = ['head', 'eyes', 'lids', 'face', 'neck', 'hand']
scene = bpy.context.scene
far = any(s.endswith('!') for s in sets)
for c in bpy.data.collections:
    c.hide_render = c.hide_viewport = c.name == ('detail0' if far else 'detail1') or c.name == 'rig'
src = {o.name: o for o in bpy.data.objects}
for o in src.values():
    o.hide_render = True
col = bpy.data.collections.new('sheet')
scene.collection.children.link(col)
step = 0.62 if not views[0].startswith('face') else 0.42
k = 0
for v in views:
    yaw = {'front': 0, 'side': 90, 'back': 180, '34': 38, 'face': 0, 'face34': 38, 'faceside': 90, 'faceback': 150}[v]
    for s in sets:
        s = s.rstrip('!')
        q = s.split(':')
        names = BASE + WEAR[q[0]] + ([f'hair_{q[1]}_low'] if q[1] != 'bald' else []) if q[0] in WEAR else s.split('+')
        if q[0] in WEAR:
            acc = q[2] if len(q) > 2 else None
            if q[1] != 'bald' and acc not in ('cap', 'songkok'):
                names.append(f'hair_{q[1]}_top')
            if acc:
                names.append(acc)
        root = bpy.data.objects.new(f'r{k}', None)
        col.objects.link(root)
        root.location = (k * step, 0, 0)
        root.rotation_euler = (0, 0, math.radians(yaw))
        for n in names:
            o = src[n + ('.far' if far else '')].copy()
            o.hide_render = False
            o.parent = root
            o.matrix_parent_inverse.identity()
            col.objects.link(o)
        k += 1
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam)
close = views[0].startswith('face')
cam.data.type = 'ORTHO'
cam.data.ortho_scale = k * step
cam.location = ((k - 1) * step / 2, -5, 1.55 if close else 0.90)
cam.rotation_euler = (math.radians(90), 0, 0)
scene.camera = cam
h = 0.52 if close else 1.95
px = 330 if not close else 420
scene.render.resolution_x = int(px * k)
scene.render.resolution_y = int(px * h / step)
if scene.render.resolution_y > scene.render.resolution_x:
    cam.data.ortho_scale = h
scene.render.engine = 'BLENDER_WORKBENCH'
sh = scene.display.shading
sh.light = 'STUDIO'
sh.color_type = 'MATERIAL'
sh.show_cavity = True
sh.cavity_type = 'BOTH'
sh.show_object_outline = True
sh.show_shadows = True
sh.shadow_intensity = 0.35
scene.display.render_aa = '16'
scene.view_settings.view_transform = 'Standard'
scene.world = scene.world or bpy.data.worlds.new('w')
sh.background_type = 'VIEWPORT'
sh.background_color = (0.55, 0.75, 0.85)
scene.render.film_transparent = False
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
print('wrote', out, scene.render.resolution_x, scene.render.resolution_y)
