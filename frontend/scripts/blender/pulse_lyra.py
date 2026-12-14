"""Build the Deep Dive performer from the MPFB2 CC0 base and game-engine rig.
Run in Blender's factory background session with MPFB_SRC pointing at mpfb2/src.
"""
import os
from pathlib import Path
from math import sin, cos, pi, exp, sqrt
import bpy
from mathutils import Vector
import bl_ext.user_default
bl_ext.user_default.__path__.append(os.environ["MPFB_SRC"])
import addon_utils
addon_utils.enable("bl_ext.user_default.mpfb", default_set=True)
from bl_ext.user_default.mpfb.services.humanservice import HumanService

model = HumanService.create_human(macro_detail_dict={
    "gender": 0., "age": .5, "muscle": .58, "weight": .47, "height": .69,
    "proportions": .92, "cupsize": .68, "firmness": .74,
    "race": {"asian": .62, "caucasian": .32, "african": .06}
})
rig = HumanService.add_builtin_rig(model, "game_engine")
for mod in model.modifiers:
    if mod.type == 'ARMATURE':
        mod.show_viewport = False
bpy.context.view_layer.update()
deps = bpy.context.evaluated_depsgraph_get()
mesh = bpy.data.meshes.new_from_object(model.evaluated_get(deps), preserve_all_data_layers=True, depsgraph=deps)
mesh.transform(model.matrix_world)

# Fit a continuous flight suit over the torso, softening anatomical details
# under the fabric. Keep the original joint centres for retargeted motion.
import bmesh
bm = bmesh.new()
bm.from_mesh(mesh)
for v in bm.verts:
    x, z, y = v.co
    if .82 < y < 1.44 and abs(x) < .2:
        v.co.x *= 1 - .065*exp(-((y-1.17)/.108)**2) + .043*exp(-((y-.94)/.115)**2)
        if z < -.1:
            v.co.y -= .022*exp(-((y-1.319)/.055)**2 - (x/.044)**2)
    if 1.58 < y < 1.66 and z < -.125:
        # A softer bow and slightly raised lip corners.
        q = exp(-((y-1.621)/.015)**2 - (x/.029)**4)
        v.co.z += q*(.0026*(x/.022)**2 - .18*(y-1.621))
        v.co.y += q*.002
    if 1.57 < y < 1.67:
        v.co.x *= 1 - .055*exp(-((y-1.608)/.04)**2)
soft = [v for v in bm.verts if (.79 < v.co.z < 1.04 and abs(v.co.x)<.078)
        or (1.23 < v.co.z < 1.39 and v.co.y < -.14) or v.co.z < .045]
for _ in range(8):
    bmesh.ops.smooth_vert(bm, verts=soft, factor=.46, use_axis_x=True, use_axis_y=True, use_axis_z=True)
bm.to_mesh(mesh)
bm.free()
body = bpy.data.objects.new("Lyra", mesh)
bpy.context.collection.objects.link(body)
rename = {"neck_01": "neck", "Root": "root"}
for g in model.vertex_groups:
    body.vertex_groups.new(name=rename.get(g.name, g.name))
for b in rig.data.bones:
    b.name = rename.get(b.name, b.name)
bpy.ops.object.select_all(action='DESELECT')
body.select_set(True)
bpy.context.view_layer.objects.active = body
sub = body.modifiers.new("Silhouette", 'SUBSURF')
sub.levels = 1
bpy.ops.object.modifier_apply(modifier=sub.name)
mesh = body.data
for layer in list(mesh.uv_layers):
    mesh.uv_layers.remove(layer)
uv = mesh.uv_layers.new(name="Finish")
lip = body.vertex_groups['lips'].index
lip_mask = [next((g.weight for g in v.groups if g.group == lip), 0.) for v in mesh.vertices]
for loop in mesh.loops:
    uv.data[loop.index].uv = (0, lip_mask[loop.vertex_index])

# Sculpt the accessories in millimetres (x, height, forward). A shared UV
# channel selects the finish and carries the strand coordinate through skinning.
points, faces, finish = [], [], []
def surface(rows, mat):
    start = len(points)
    n = len(rows[0])
    for i, row in enumerate(rows):
        for j, (x,y,z) in enumerate(row):
            points.append((x/1000, -z/1000, y/1000))
            finish.append((mat, j/n))
            if i:
                a = start + (i-1)*n + j
                b = start + (i-1)*n + (j+1)%n
                faces.append((a,b,b+n,a+n))

def oval(c, size, mat, n=24):
    rows = []
    for k in range(17):
        a = (k/16-.5)*(pi-.001)
        rows.append([(c[0]+size[0]*cos(a)*cos(j*2*pi/n), c[1]+size[1]*sin(a),
                      c[2]-size[2]*cos(a)*sin(j*2*pi/n)) for j in range(n)])
    surface(rows, mat)

def lock(keys, mat=3, flat=.62, n=12, steps=6):
    # Parallel transport keeps the oval section stable around tight turns.
    p = [Vector(k) for k in [keys[0],*keys,keys[-1]]]
    path = []
    for i in range(len(keys)-1):
        a,b,c,d = p[i:i+4]
        for j in range(steps):
            t=j/steps
            path.append(b + .5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a))))
    path.append(p[-1])
    rows = []
    axis = Vector((1,0,0))
    for j,q in enumerate(path):
        tangent = (path[min(len(path)-1,j+1)] - path[max(j-1,0)]).xyz.normalized()
        if abs(axis.dot(tangent)) > .997:
            axis = tangent.orthogonal()
        side = tangent.cross(axis).normalized()
        axis = side.cross(tangent).normalized()
        rows.append([q.xyz+max(.09,q.w)*(axis*cos(i*2*pi/n)+side*flat*sin(i*2*pi/n)) for i in range(n)])
    surface(rows, mat)

# A swept-back cap and side part. Mirror the temples, offset the forelocks.
oval((0,1714,39),(84,104,92),3,56)
oval((-11,1766,82),(42,44,57),3,48)
for s in (-1,1):
    def strand(keys, *args):
        lock([(s*x,y,z,w) for x,y,z,w in keys], *args)
    oval((s*31.8,1690,122.9),(15.4,14,16.3),1,32)
    strand([(14,1708,146,1),(27,1711,146,2.2),(42,1710,140,1.8),(56,1704,128,.15)],2,1)
    strand([(16,1689,138,.15),(25,1695,142,1),(35,1696,142,1.4),(44,1693,137,1.65),(51,1695,133,.1)],2,1)
    # Curved gold ear cuff, inset stones and pendant.
    oval((s*82,1677,58),(8,24,16),4)
    oval((s*88,1677,60),(5,14,11),5)
    strand([(82,1662,61,2),(83,1640,62,1.25),(83,1625,62,.8)],4,1,8)
    oval((s*83,1628,62),(4.6,11,4.6),5,12)
    for j in range(6):
        w = j/5
        bend = sin(w*pi)
        strand([(-s*12,1744+53*w,121-49*w,8),
                (-s*12-2,1752+61*w,151-68*w,14),
                (37-7*w,1744+57*w-7*s,135-62*w,19-4*w),
                (72-19*w,1716+71*w-7*s,99-55*w,16+2*bend),
                (79-25*w,1695+84*w,39-35*w,15),
                (64-27*w,1695+78*w,-24-13*w,14),(12,1770,-56,5)],3,.84,18)
    strand([(s*-17,1770,132,7),(8,1744-5*s,152,10),(45,1726-5*s,143,11),(68,1706,119,8),
            (72,1651,106,6),(61,1610,125,4),(69,1570+21*s,129,.1)])
    strand([(57,1748,111,9),(73,1689,95,9),(81,1635,86,6),(75,1581,111,4),(54,1550,119,.1)])
    strand([(0,1719,153,2),(31,1732,151,2.1),(67,1729,119,2.3),(84,1701,72,1.8)],4,1)
    for j in range(3):
        strand([(85,1690,66,2),(89+3*j,1714,57-7*j,4),
                (94+6*j,1739-7*j,37-8*j,3.5),(85+10*j,1774-9*j,8-7*j,.1)],4,.5)
    oval((s*86,1697,69),(5,8,5),5,16)
oval((0,1724,155),(6,10,3.5),4)
oval((0,1724,158),(3.8,7,2),5)

# Feather the part back into the crown, overlapping the hairline.
for j in range(7):
    w = j/6
    lock([(-32+6*w,1750+16*w,115,6),(-16,1761+34*w,149-28*w,12),
          (7+18*w,1743+61*w,153-52*w,13),(49+4*w,1721+64*w,136-71*w,12),
          (74,1711+47*w,91-43*w,8),(78,1697+41*w,71-49*w,1)],3,.67,16)
# Long, layered comet tail gathered in a pair of metal bands.
oval((0,1776,-45),(43,43,39),3,32)
for y in (1782,1793):
    oval((0,y,-64),(46,7,37),4,32)
for j in range(18):
    a = 2*pi*j/18
    c, s = cos(a), sin(a)
    end = 1190+104*cos(3*a)+62*c
    lock([(23*c,1777,-64+13*s,9),(37*c,1825+21*s,-105,17),
          (53*c,1786+21*s,-166+24*s,22),(50*c+12,1660,-192+40*s,21),
          (67*c+44,1515,-185+41*s,18),(68*c+13,1375+28*s,-237+48*s,14),
          (94*c-24+30*cos(3*a),end,-252+70*s,.1)],6,.78,14,8)

acc_mesh = bpy.data.meshes.new("Filigree")
acc_mesh.from_pydata(points, [], faces)
acc = bpy.data.objects.new("Filigree", acc_mesh)
bpy.context.collection.objects.link(acc)
acc.vertex_groups.new(name="head").add(range(len(points)),1,'REPLACE')
layer = acc_mesh.uv_layers.new(name="Finish")
for loop in acc_mesh.loops:
    layer.data[loop.index].uv = finish[loop.vertex_index]
acc.select_set(True)
bpy.ops.object.join()
# Bake occlusion before export, so the attribute follows any vertex splits
# or index reordering during compression.
from mathutils.bvhtree import BVHTree
mesh = body.data
mesh.update()
tree = BVHTree.FromPolygons([v.co for v in mesh.vertices],[p.vertices[:] for p in mesh.polygons])
shade = mesh.attributes.new('_shade','FLOAT','POINT')
rays = []
for j in range(40):
    a = j*2.399963
    r = sqrt((j+.5)/40)
    rays.append((sqrt(1-r*r),cos(a)*r,sin(a)*r))
values = []
for v in mesh.vertices:
    normal = v.normal.normalized()
    origin = v.co+normal*.0007
    axis = normal.orthogonal().normalized()
    ortho = normal.cross(axis)
    occlusion = 0.
    for h,s,t in rays:
        distance = tree.ray_cast(origin,normal*h+axis*s+ortho*t,.105)[3]
        if distance is not None:
            occlusion += 1-distance/.105
    values.append(round(255*(1-occlusion/len(rays)))/255)
shade.data.foreach_set("value", values)
for face in mesh.polygons:
    face.use_smooth = True
body.parent = rig
body.modifiers.new("Motion",'ARMATURE').object = rig
rig.select_set(True)
out = Path(__file__).resolve().parents[2]/'src/pulse2'
bpy.ops.export_scene.gltf(filepath=str(out/'lyra.glb'), export_format='GLB', use_selection=True,
    export_attributes=True, export_meshopt_compression_enable=True,
    export_materials='NONE', export_animations=False, export_yup=True, export_texcoords=True)
