"""Blender 5.2 -b --factory-startup --python-exit-code 1 -P scripts/build_exchange_fittings.py

Author one copy of each fitting in metres. Keep the scene's Y-up convention
in the profiles and let the glTF exporter convert Blender coordinates back.
"""
import json
from math import cos, sin, tau
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[1] / "frontend"
TARGET = ROOT / "public/3d/exchange-floor/joinery-v2.glb"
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

# Each legend is actual vector type on top of the key. Bake the glyph
# contours once per prototype, so no font requests are needed at runtime.
from math import pi
from mathutils import Vector


def mark(text, x, y, z, size=.0053):
    font = bpy.data.curves.new('Key legend', 'FONT')
    font.body, font.size, font.resolution_u = text, size, 2
    font.align_x, font.align_y = 'CENTER', 'CENTER'
    obj = bpy.data.objects.new('Legend', font)
    bpy.context.collection.objects.link(obj)
    mesh = obj.to_mesh()
    part(ivory, [(x+p.co.x,y,z-p.co.y) for p in mesh.vertices],
         [tuple(p.vertices) for p in mesh.polygons])
    obj.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)


def wire(mat, points, r, n=7):
    points = list(map(Vector, points))
    axis = Vector((0,1,0))
    vs, fs = [], []
    for i,p in enumerate(points):
        tangent = (points[min(i+1,len(points)-1)]-points[max(i-1,0)]).normalized()
        axis = (axis - tangent*axis.dot(tangent)).normalized()
        if axis.length < .1:
            axis = tangent.orthogonal().normalized()
        cross = tangent.cross(axis)
        for j in range(n):
            vs.append(p + r*(axis*cos(j*tau/n) + cross*sin(j*tau/n)))
            if i:
                a,b = i*n+j, i*n+(j+1)%n
                fs.append((a-n,b-n,b,a))
    part(mat,vs,fs,True)


poly = finish("Rubber", (.011,.014,.017), .04,.63)
accent = finish("Ocean keys", (.018,.113,.135), .26,.37)
signal = finish("Status", (.12,.86,.71), .15,.33,1.4)


def key(row, col, label, w=1, h=1):
    x = -.203 + .018*(col+w*.5)
    z = .018*(row+h*.5-3)
    top = .007+.00032*(row-3)**2
    half, depth = .009*w-.00065, .009*h-.00065
    vs, fs = [], []
    # Chamfered corners, a stepped skirt and a soft shoulder.
    for i,(dy,cut) in enumerate(((0,0),(top-.001,.0011),(top,.00195))):
        a,b = half-cut, depth-cut
        d = .0012
        vs += [(x+dx,dy,z+dz) for dx,dz in
               [(-a+d,b),(a-d,b),(a,b-d),(a,-b+d),(a-d,-b),(-a+d,-b),(-a,-b+d),(-a,b-d)]]
        if i:
            for j in range(8):
                u,v = i*8+j,i*8+(j+1)%8
                fs.append((u-8,v-8,v,u))
    fs.append(tuple(range(16,24)))
    mat = accent if label in ('Esc','Enter','Num') else poly if w>1 or row==0 else graphite
    part(mat,vs,fs)
    if label:
        mark(label,x,top+.00015,z,.0067 if len(label)==1 else .0051)


for j,label in enumerate(['Esc']+['F'+str(n) for n in range(1,13)]):
    key(0, j+(1+(j-1)//4)*.54 if j else 0,label)
for row, (start, text, end) in enumerate([
    (None, '`1234567890-=', ('Back',2)),
    (('Tab',1.5),'QWERTYUIOP[]',('|',1.5)),
    (('Caps',1.75),"ASDFGHJKL;'",('Enter',2.25)),
    (('Shift',2.25),'ZXCVBNM,./',('Shift',2.75)),
],1):
    x = 0
    if start:
        key(row,0,*start)
        x = start[1]
    for ch in text:
        key(row,x,ch)
        x += 1
    key(row,x,*end)
x = 0
for label in ['Ctrl','Fn','Alt','','Alt','Fn','Menu','Ctrl']:
    width = 1.25 if label else 6.25
    key(5,x,label,width)
    x += width
for j,line in enumerate([['Prt','Scr','Brk'],['Ins','Home','PgU'],['Del','End','PgD'],
                         [],[None,'^'],['<','v','>']]):
    for i,s in enumerate(line):
        if s:
            key(j,15.28+i,s)
for j,line in enumerate(['N/*-', '789+', '456', '123E', '0 .']):
    for i,s in enumerate(line):
        if s!=' ':
            key(j+1,18.62+i,{'N':'Num','E':'Ent'}.get(s,s),2 if s=='0' else 1,2 if s in '+E' else 1)
for x in (.145,.16,.175):
    block(signal if x<.15 else poly,x,.001,-.047,.006,.0008,.0025)
for x in (-.055,.055):
    block(ivory,x,.0075,.046,.006,.0007,.001)
commit("Keyboard")

# Trading turret with a waisted handset and a curled return cable.
block(bronze,-.071,0,0,.046,.009,.158)
for z in [-.058,.058]:
    block(poly,-.071,.008,z,.047,.029,.043,taper=.003)
vs,fs = [],[]
for i in range(19):
    k = (i-9)/9
    w = .015+.008*abs(k)**2
    h = .037+.009*(1-k*k)
    for j in range(16):
        a = tau*j/16
        vs.append((-.071+w*cos(a),h+.010*sin(a),k*.078))
        if i:
            u,v = 16*i+j,16*i+(j+1)%16
            fs.append((u-16,v-16,v,u))
fs += [tuple(reversed(range(16))),tuple(range(288,304))]
part(graphite,vs,fs,True)
coil = [(-.071,.032,.072),(-.073,.015,.094),(-.084,-.034,.112)]
for i in range(153):
    t=i/152
    coil.append((-.088-.031*sin(t*pi)+.006*sin(19*tau*t),
                 -.042+.006*cos(19*tau*t),.114-.184*t))
wire(poly,coil+[(-.112,-.042,-.097),(-.079,-.031,-.095),(-.071,-.026,-.084)],.00145,6)
for j,line in enumerate(['123','456','789','*0#']):
    for i,ch in enumerate(line):
        x,z = (i-1)*.024,.034+.014*j
        block(graphite,x,.001,z,.021,.004,.011,taper=.001)
        mark(ch,x,.0052,z,.0065)
for i in range(6):
    z = -.057+i*.024
    block(accent if i == 0 else graphite,.071,0,z,.025,.004,.015)
    block(signal if i in [0,2] else gold,.091,0,z,.003,.003,.008)
    mark('L'+str(i+1),.071,.0042,z)
for z in (-.028,.028):
    block(poly,0,0,z,.086,.004,.004)
for i in range(8):
    block(poly,0,.0001,-.072+i*.004,.051,.002,.0019)
# Surround the existing illuminated LCD with a recessed rim.
for x in (-.042,.042):
    block(poly,x,0,0,.004,.004,.055)
for j in range(5):
    block(graphite,-.031+j*.006,.0033,.012,.003,.0005,.004+j*.002)
block(graphite,.014,.0034,-.012,.033,.00045,.003)
block(graphite,.020,.0034,-.006,.021,.00045,.002)
commit("Intercom")

# Continuous split palm shell with thumb flare, rubber wheel and side buttons.
vs,fs = [],[]
for j in range(33):
    a = j/32
    z = -.062+.124*a
    radius = max(0,1-(2*a-1)**4)**.26
    for i in range(17):
        t = pi*i/16
        x = .037*cos(t)*radius
        y = .004+(.031+.01*sin(2.9*a-.73))*sin(t)**.64*radius
        vs.append((x,y,z))
        if i and j:
            k = j*17+i
            fs.append((k-18,k-17,k,k-1))
part(graphite,vs,fs,True)
wire(poly,[vs[k*17+8] for k in range(2,17)],.0009)
wire(poly,[vs[16*17+i] for i in range(17)],.00075)
wire(poly,[(-.004,.032,-.026),(.004,.032,-.026)],.010,22)
for i in range(9):
    a = (i-4)*.29
    wire(bronze,[(x,.032+.010*cos(a),-.026+.010*sin(a)) for x in (-.0037,.0037)],.00048,5)
for z in (-.017,.002):
    block(poly,-.034,.016,z,.005,.006,.015,taper=.0006)
commit("Mouse")

bpy.ops.export_scene.gltf(filepath=str(TARGET), export_format="GLB", export_yup=True,
                          export_apply=True, export_normals=True, export_materials="EXPORT")
print("Fittings", TARGET, TARGET.stat().st_size)
