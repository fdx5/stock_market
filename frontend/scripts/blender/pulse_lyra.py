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
    "gender": 0., "age": .5, "muscle": .58, "weight": .47, "height": .646,
    "proportions": .92, "cupsize": .68, "firmness": .74,
    "race": {"asian": 0., "caucasian": 1., "african": 0.}
})
# The facial targets are applied before rigging so the facial landmarks
# follow the rest mesh. All values use the adult base.
from bl_ext.user_default.mpfb.services.targetservice import TargetService
targets = {
    'nose-point-up': .24, 'nose-point-width-decr': .32, 'nose-nostrils-width-decr': .29,
    'nose-width2-decr': .20, 'nose-curve-concave': .16, 'chin-width-decr': .23,
    'mouth-angles-up': .23, 'mouth-cupidsbow-incr': .23,
    'mouth-upperlip-volume-incr': .15, 'mouth-lowerlip-volume-incr': .19,
}
for name, weight in targets.items():
    path = TargetService.target_full_path(name)
    if not path:
        raise ValueError(name)
    TargetService.load_target(model, path, weight=weight, name=name)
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
    # Shape the suit in continuous bands without moving any joint pivot.
    a = abs(x)
    side = 1 if x >= 0 else -1
    if .52 < y < 1.51 and a < .235:
        waist = exp(-((y-1.161)/.090)**2)
        hip = exp(-((y-.94)/.121)**2)
        leg = exp(-((y-.774)/.14)**2)
        bust = exp(-((y-1.339)/.082)**2)
        front = max(0., min(1., (-z-.03)/.092))
        v.co.x += x*(.151*hip - .154*waist - .067*bust*front)
        v.co.x += side*.22*leg*(a-.115)*min(1.,a/.055)
        v.co.y -= .023*bust*front*exp(-((a-.078)/.082)**2)
        v.co.y -= .024*bust*front*exp(-(a/.041)**2)
        v.co.z += .018*bust*front
        v.co.y += .022*bust*front*exp(-((a-.138)/.036)**2)
        v.co.y += .013*waist*front + .27*hip*max(0.,z) + .098*leg*(z+.05)
    if y > 1.55 and z < -.08:
        # Heart-shaped jaw and high cheekbones. Narrow the nose at the
        # bridge while bringing its profile forward above the tip.
        v.co.x *= 1 - .105*exp(-((y-1.611)/.04)**2)
        v.co.y -= .003*exp(-((y-1.662)/.023)**2 - ((a-.044)/.02)**2)
        bridge = exp(-(x/.011)**2-((y-1.68)/.026)**2)
        v.co.y -= .0038*bridge
        v.co.x -= x*.10*bridge
        v.co.z += .003*exp(-(x/.013)**2-((y-1.662)/.016)**2)
        # Lift the outer canthus and open both lids together.
        orbit = exp(-((a-.031)/.028)**4-((y-1.689)/.016)**2)
        v.co.x += side*.194*(a-.031)*orbit
        v.co.z += (.40*(y-1.689)+.125*(a-.031))*orbit
        smile = exp(-((y-1.623)/.016)**2-(a/.03)**4)
        v.co.z += (.0037*(a/.024)**2-.14*(y-1.624))*smile
        v.co.y += .002*smile
        v.co.z += .004*exp(-((y-1.58)/.025)**2)
    if 1.63 < y < 1.71 and a > .07 and -.066 < z < -.016:
        # Seat the original pinna inside the sculpted helix.
        v.co.x -= side*.7*(a-.07)
soft = [v for v in bm.verts if (.79 < v.co.z < 1.04 and abs(v.co.x)<.078)
        or (1.222 < v.co.z < 1.44 and v.co.y < -.106) or v.co.z < .045]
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

# The ear tapers from a broad base to a fine point. The two rolls inside its front
# surface catch the edge light even when viewed almost in profile.
def ear(side):
    rows = []
    for i in range(41):
        t = i/40
        width = (24+16*sin(pi*t))*(1-t)**.87+.09
        row = []
        for j in range(40):
            angle = side*2*pi*j/40
            u, v = cos(angle), sin(angle)
            rim = 8.0*exp(-((abs(u)-.83)/.136)**2)
            cup = -5.3*exp(-((u-.03)/.55)**2)
            depth = (12+rim+cup if v > 0 else 10)*v*(1-t)**.53
            row.append((side*(65+90*t),1671+65*t**1.52+u*width,52-71*t+depth))
        rows.append(row)
    surface(rows, .25)

# Circlet, swept temple locks and a pair of three-strand braids.
oval((0,1711,37),(83,107,93),3,56)
oval((0,1767,74),(49,38,56),3,40)
for s in (-1,1):
    def strand(keys, *args):
        lock([(s*x,y,z,w) for x,y,z,w in keys], *args)
    ear(s)
    oval((s*31,1689,120.2),(19.5,18.1,18.5),1,36)
    strand([(13,1709,154,.32),(24,1711,153,1.64),(40,1713,146,1.52),
            (49,1711,139,.96),(58,1706,130,.05)],2,.84)
    strand([(14,1687,137,.1),(23,1693,139,.78),(33,1696,140,1.08),
            (43,1695,138,1.3),(50,1693,134,1.12),(56,1697,130,.08)],2,1)
    for j in range(4):
        strand([(41+j*2,1694-j*.28,137-j,.65),
                (44+2*j,1696-j*.43,140-j,.47),(46+2.6*j,1698-j*.58,141-j,.04)],2,.55,7,3)
    # Pierced lobe and slim pendant with a luminous drop.
    oval((s*94,1667,40),(4,4,4),4,16)
    strand([(94,1668,40,1.25),(94,1650,42,.8),(94,1635,43,1)],4,1,8)
    strand([(94,1643,43,.3),(94,1630,43,4.4),(94,1624,43,3.1),(94,1621,43,.08)],5,1,12)
    for j in range(2):
        x = 108+j*7
        strand([(x,1682+j*7,13-j*6,.7),(x,1682+j*7,23-j*6,1.55),
                (x,1691+j*7,24-j*6,1.25),(x,1697+j*7,18-j*6,.15)],4,1,10)
    # Vary the direction of each arch over the scalp rather than stacking bands.
    for j in range(7):
        w = j/6
        strand([(-s*7,1745+59*w+8*sin(pi*w),139-93*w,9),
                (15-s*7,1762+46*w+10*sin(pi*w),147-100*w,14),
                (49-s*5,1758+40*w+6*sin(pi*w),125-95*w,15),
                (75-17*w,1728+49*w,85-96*w,14),
                (77-27*w,1712+32*w,19-62*w,13),
                (54-28*w,1696,-48,12),(43,1650,-53,4)],3,.83,16)
    # Narrow overlocks break up the silhouette across the part.
    for j in range(4):
        strand([(-s*7,1754+15*j,142-14*j,2.2),
                (21,1776+11*j,153-13*j,3.7),(52,1762+11*j,135-13*j,4),
                (76,1733+10*j,101-17*j,3),(81,1706+10*j,47-14*j,.2)],3,.67,9)
    # Pointed wisps frame the cheeks, clearing both eyes and the ear.
    strand([(-s*6,1758,140,8),(16,1751,154,9),(46,1739-5*s,143,10),
            (67,1711,119,10),(68,1662,107,8),(60,1612,119,5),(70,1575+16*s,132,.08)])
    strand([(48,1755,110,9),(74,1695,96,9),(81,1644,88,6),
            (80,1602,105,4),(65,1558,116,.05)])
    strand([(44,1744,126,4),(62,1698,122,2),(60,1658,121,1.4),(52,1620,133,.06)])
    for j in range(4):
        strand([(65,1730+j*4,111,5),(79+j,1710+j*4,93,7),
                (79+j,1681+j*6,67,7),(74,1656+j*6,38,6),(68,1658+j*6,-12,2)])
    # Gold boughs sweep from the moonstone to the temple.
    strand([(0,1717,158,1.8),(28,1731,157,1.9),(60,1740,139,1.55),
            (78,1730,104,1.6),(86,1710,67,1.2)],4,1)
    strand([(0,1717,158,.9),(24,1724,155,1),(47,1736,149,.85),(65,1748,131,.12)],4,1)
    for j in range(3):
        x, y, z = 10+12*j,1722+6*j,158-j*2
        strand([(x,y,z,.4),(x+5,y+8,z,2.7),(x+7,y+18,z-5,.1)],4,.55,10)
        oval((s*(x+2),y+1,z),(1.8,1.8,2.2),5,10)
    for j in range(3):
        braid = []
        for i in range(34):
            t = i/33
            a = 2*pi*j/3 + 8*pi*t
            braid.append((60+32*sin(pi*t)-5*t+3.7*cos(a),1744-41*t+4*sin(pi*t)+4.2*sin(a),
                          132-156*t+4*cos(a),3.65))
        strand(braid,3,.96,8,2)
oval((0,1724,158),(6.7,12,4),4)
oval((0,1724,161),(4.6,9,3.5),5)
oval((0,1708,156),(1.7,2.5,1.8),5,12)

# Loose waves flow down the back in overlapping layers. The roots follow
# the head, then blend to the chest so looking up cannot swing the tips
# through the shoulders.
for j in range(21):
    w = (j-10)/10
    phase = j*2.4
    end = 1090+145*w*w+65*sin(phase)
    lock([(47*w,1789,9,10),(77*w,1746,-44+23*w*w,17),
          (85*w,1668,-67+67*w*w+11*sin(phase),17),
          (105*w+11*sin(phase),1558,-99+27*w*w+25*cos(phase),19),
          (128*w+24,1442,-166+34*sin(phase),19),
          (146*w+8,1323,-159+38*cos(phase),15),
          (145*w-20,end+57,-184+31*sin(phase),9),
          (151*w+17*sin(phase),end,-205+35*cos(phase),.08)],6,.8,14,7)

acc_mesh = bpy.data.meshes.new("Filigree")
acc_mesh.from_pydata(points, [], faces)
acc = bpy.data.objects.new("Filigree", acc_mesh)
bpy.context.collection.objects.link(acc)
head_group = acc.vertex_groups.new(name="head")
chest_group = acc.vertex_groups.new(name="spine_03")
for index, ((x, z, y), (kind, _)) in enumerate(zip(points, finish)):
    t = min(1., max(0., (1.69-y)/.22)) if kind == 6 else 0.
    weight = t*t*(3-2*t)
    if weight < 1:
        head_group.add([index],1-weight,'REPLACE')
    if weight:
        chest_group.add([index],weight,'REPLACE')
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
