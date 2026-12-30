"""Blender 5.2 -b --factory-startup --python-exit-code 1 -P scripts/build_exchange_fittings.py

Author one copy of each fitting in metres. Keep the scene's Y-up convention
in the profiles and let the glTF exporter convert Blender coordinates back.
"""
import json
from math import cos, sin, tau
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[1] / "frontend"
TARGET = ROOT / "public/3d/exchange-floor/joinery-v1.glb"
PLAN = json.loads((ROOT / "src/exchange/layout.json").read_text(encoding="utf8"))
bpy.ops.wm.read_factory_settings(use_empty=True)


def finish(name, color, metal, rough, glow=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF").inputs
    shader["Base Color"].default_value = (*color, 1)
    shader["Metallic"].default_value = metal
    shader["Roughness"].default_value = rough
    if glow:
        shader["Emission Color"].default_value = (*color, 1)
        shader["Emission Strength"].default_value = glow
    return mat


gold = finish("Turned champagne", (.91, .59, .25), .94, .215)
bronze = finish("Patinated bronze", (.135, .071, .045), .82, .32)
opal = finish("Opal diffuser", (1, .66, .32), 0, .35, 4.8)
graphite = finish("Graphite", (.038, .046, .056), .25, .43)
ivory = finish("Ivory legends", (.72, .78, .81), .05, .52)
parts = {}


def part(mat, vertices, faces, smooth=False):
    vs, fs, flags = parts.setdefault(mat, ([], [], []))
    offset = len(vs)
    vs.extend((x, -z, y) for x, y, z in vertices)
    for face in faces:
        fs.append(tuple(offset + i for i in face))
        flags.append(smooth)


def lathe(mat, profile, n=40, flutes=0, relief=0):
    vertices, faces = [], []
    for j, (radius, height) in enumerate(profile):
        for i in range(n):
            angle = tau * i / n
            r = radius + relief * cos(angle * flutes)
            vertices.append((r * sin(angle), height, r * cos(angle)))
            if j:
                a, b = (j - 1) * n + i, (j - 1) * n + (i + 1) % n
                faces.append((a, b, b + n, a + n))
    part(mat, vertices, faces, True)


def block(mat, x, y, z, w, h, d, angle=0, taper=0):
    vertices = []
    for dy, inset in ((0, 0), (h, taper)):
        for u, v in ((-1, 1), (1, 1), (1, -1), (-1, -1)):
            a, b = x + u * (w / 2 - inset), z + v * (d / 2 - inset)
            vertices.append((cos(angle)*a + sin(angle)*b, y + dy, cos(angle)*b - sin(angle)*a))
    part(mat, vertices, [(0,3,2,1), (4,5,6,7)] + [(i, (i+1)%4, (i+1)%4+4, i+4) for i in range(4)])


def commit(label, bevel=0):
    for mat, (vertices, faces, flags) in parts.items():
        mesh = bpy.data.meshes.new(label)
        mesh.from_pydata(vertices, [], faces)
        mesh.materials.append(mat)
        mesh.polygons.foreach_set("use_smooth", flags)
        mesh.update()
        obj = bpy.data.objects.new(label + "_" + mat.name, mesh)
        bpy.context.collection.objects.link(obj)
        if bevel:
            edge = obj.modifiers.new("Edge breaks", "BEVEL")
            edge.width, edge.segments, edge.harden_normals = bevel, 2, True
            obj.modifiers.new("Weighted highlights", "WEIGHTED_NORMAL")
    parts.clear()


# Gallery luminaires. A turned canopy, twin stepped spun shades and a
# ribbed opal cylinder suspended on a bronze stem, with a scalloped crown.
lathe(bronze, [(.025,-1.27),(.025,-.15),(.14,-.105),(.18,-.07),(.18,.02)])
lathe(gold, [(.022,-1.31),(.08,-1.29),(.08,-1.22),(.038,-1.18),(.038,-1.12)])
lathe(opal, [(.015,-2.38),(.21,-2.32),(.235,-2.27),(.235,-1.40)], 144, 36, .008)
for y, r in [(-2.32,.26),(-2.24,.28),(-1.56,.28),(-1.48,.32),(-1.41,.38)]:
    lathe(gold, [(.20,y-.03),(r-.008,y-.014),(r,y),(r-.005,y+.017),(.206,y+.02)])
lathe(bronze, [(.22,-1.45),(.35,-1.42),(.35,-1.39),(.14,-1.30),(.08,-1.26)])
for i in range(12):
    block(bronze, 0, -2.26, .249, .017, .75, .026, tau*i/12)
lathe(gold, [(.003,-2.50),(.065,-2.40),(.063,-2.35),(.025,-2.33)], 32)
commit("Pendant")

# Fluted barrel and recessed lens below each live display, clear of the
# ticker and hologram meshes. Three complete tiers share three draw calls.
for ring in PLAN["tower"]["rings"]:
    y = ring["y"] - ring["h"]/2 - .152
    r = ring["r"] - .49
    lathe(bronze, [(r-.19,y-.14),(r-.09,y-.14),(r,y-.06),(r,y+.015)], 192)
    lathe(opal, [(r-.23,y-.127),(r-.19,y-.139),(r-.18,y-.129)], 192)
    lathe(gold, [(r-.26,y-.114),(r-.25,y-.14),(r-.23,y-.14),(r-.22,y-.11)], 192)
    for i in range(144):
        block(gold, 0, y-.105, r-.008, .023, .105, .05, tau*i/144, .004)
commit("Soffit")

# Workstation insert. Tapered individual keycaps over the baked base,
# split modifiers, space bar, arrows and a separate numeric pad.
for row in range(6):
    widths = [[1]*15, [1]*13+[2], [1.5]+[1]*12+[1.5],
              [1.75]+[1]*11+[2.25], [2.25]+[1]*10+[2.75],
              [1.25]*3+[6.25]+[1.25]*4][row]
    x = -.202
    z = (row - 2.5)*.018
    for w in widths + [1]*7:
        if x > .202:
            break
        cx = x + w*.009
        block(graphite,cx,0,z,w*.018-.001,.006,.0165,taper=.0014)
        if w < 3:
            part(ivory, [(cx+dx,.0061,z+dz) for dx,dz in [(-.0035,-.0015),(-.0005,-.0015),(-.0005,-.0025),(-.0035,-.0025)]], [(0,1,2,3)])
        x += w*.018
commit("Keyboard")

# Contoured handset, metal cradle and keypad on the existing intercom.
block(bronze,-.071,0,0,.046,.009,.158)
for z in [-.058,.058]:
    block(graphite,-.071,.008,z,.047,.029,.043,taper=.003)
block(graphite,-.071,.027,0,.031,.017,.144)
for x in [-.026,0,.026]:
    for z in [.038,.052,.066]:
        block(graphite,x,.001,z,.022,.004,.011,taper=.001)
for z in [-.057,-.033,-.009,.015,.039,.063]:
    block(gold,.071,0,z,.024,.004,.012)
commit("Intercom", .002)

# Sculpted shell over the old rectangular mouse base and a recessed wheel.
for y, w, length, offset in [(.000, .036, .061, 0), (.017, .036, .061, 0),
                             (.024, .034, .056, .003), (.031, .029, .042, .013),
                             (.036, .018, .025, .019), (.037, .001, .001, .019)]:
    ring = [(w*sin(tau*i/24), y, offset + length*cos(tau*i/24)) for i in range(24)]
    if y:
        part(graphite, previous + ring, [(i,(i+1)%24,(i+1)%24+24,i+24) for i in range(24)], True)
    previous = ring
block(bronze,0,.024,-.023,.008,.009,.017,taper=.001)
commit("Mouse")

bpy.ops.export_scene.gltf(filepath=str(TARGET), export_format="GLB", export_yup=True,
                          export_apply=True, export_normals=True, export_materials="EXPORT")
print("Fittings", TARGET, TARGET.stat().st_size)
