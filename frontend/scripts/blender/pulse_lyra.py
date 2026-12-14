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
        v.co.x *= 1 - .142*exp(-((y-1.609)/.042)**2)
        v.co.y -= .003*exp(-((y-1.662)/.023)**2 - ((a-.044)/.02)**2)
        bridge = exp(-(x/.011)**2-((y-1.68)/.026)**2)
        v.co.y -= .0034*bridge
        v.co.x -= x*.135*bridge
        v.co.z += .003*exp(-(x/.013)**2-((y-1.662)/.016)**2)
        # Lift the outer canthus and open both lids together.
        orbit = exp(-((a-.031)/.028)**4-((y-1.689)/.016)**2)
        v.co.x += side*.188*(a-.031)*orbit
        v.co.z += (.58*(y-1.689)+.064*(a-.031))*orbit
        smile = exp(-((y-1.623)/.016)**2-(a/.03)**4)
        v.co.z += (.0026*(a/.024)**2-.055*(y-1.624))*smile
        v.co.y += .0012*smile
        v.co.x *= 1+.058*smile
        # Soften the transition from the tip to the alae.
        v.co.x *= 1-.088*exp(-((y-1.654)/.012)**2-(a/.022)**4)
        v.co.y += .0018*exp(-((y-1.658)/.012)**2-(a/.017)**2)
        v.co.z += .004*exp(-((y-1.58)/.025)**2)
    # Leave clearance for the inner hair shell across the crown.
    if y > 1.727:
        inset = min(1., (y-1.727)/.04)
        v.co.x *= 1-.17*inset
        v.co.y -= (z+.054)*.145*inset
        v.co.z -= .011*inset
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

def spline(keys, steps):
    p = [Vector(k) for k in [keys[0],*keys,keys[-1]]]
    path = []
    for i in range(len(keys)-1):
        a,b,c,d = p[i:i+4]
        for j in range(steps):
            t=j/steps
            path.append(b + .5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a))))
    path.append(p[-1])
    return path

def lock(keys, mat=3, flat=.62, n=12, steps=6):
    # Parallel transport keeps the oval section stable around tight turns.
    path = spline(keys, steps)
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
        width = (24+12*sin(pi*t))*(1-t)**.79+.09
        row = []
        for j in range(40):
            angle = side*2*pi*j/40
            u, v = cos(angle), sin(angle)
            rim = 13*exp(-((abs(u)-.84)/.145)**2)
            cup = -8.5*exp(-((u-.03)/.48)**2)
            depth = (12+rim+cup if v > 0 else 10)*v*(1-t)**.53
            row.append((side*(65+79*t),1671+60*t**1.37+u*width,52-71*t+depth))
        rows.append(row)
    surface(rows, .25)

# Circlet, swept temple locks and a pair of three-strand braids.
oval((0,1711,37),(79,104,87),3,56)
oval((0,1763,74),(57,44,60),3,40)
for s in (-1,1):
    def strand(keys, *args):
        lock([(s*x,y,z,w) for x,y,z,w in keys], *args)
    ear(s)
    oval((s*31,1689,120.3),(19.7,18.7,18.7),1,44)
    strand([(14,1687,137,.08),(22,1694,139,.55),(32,1697,140,.94),
            (42,1696,138,1.23),(49,1693,134,1.04),(54,1695,130,.05)],2,1)
    for j in range(14):
        t = j/13
        x, y, z = 24+26*t, 1696.5-4.2*(t-.29)**2, 140-5*t*t
        rise = 2.2+2.5*sin(pi*t)+.6*sin(j*9)
        strand([(x,y-1,z-1,.34),(x+t*2,y+rise*.33,z+2,.26),
                (x+t*6,y+rise,z+3,.035)],2,.63,6,3)
    # A cartilage fold and a gold cuff along the upper ear.
    strand([(78,1663,53,.1),(85,1673,49,3),(104,1684,34,2.1),
            (119,1697,20,.18)],.25,.94)
    # Pierced lobe and slim pendant with a luminous drop.
    oval((s*94,1667,45),(4,4,4),4,16)
    strand([(94,1668,45,1.25),(94,1650,42,.8),(94,1635,43,1)],4,1,8)
    strand([(94,1643,43,.3),(94,1630,43,4.4),(94,1624,43,3.1),(94,1621,43,.08)],5,1,12)
    for j in range(2):
        x = 108+j*7
        strand([(x,1682+j*7,13-j*6,.7),(x,1682+j*7,23-j*6,1.55),
                (x,1691+j*7,24-j*6,1.25),(x,1697+j*7,18-j*6,.15)],4,1,10)
    # Comb a continuous surface from the side part to the nape. The UV
    # coordinate follows the locks to keep highlights attached during motion.
    def comb(w):
        lift = sin(pi*w)
        return [(-s*(18-6*w),1744+69*w+13*lift,149-118*w+8*lift),
                (14-15*s,1756+61*w+12*lift,159-126*w+13*lift),
                (50-7*s,1746+63*w+16*lift,148-129*w+10*lift),
                (78-9*w,1717+65*w+10*lift,110-131*w),
                (85-25*w,1694+62*w,58-108*w),
                (80-27*w,1680+41*w,6-70*w),
                (53-14*w,1667+18*w,-53-17*w)]
    width = 65
    paths = [spline(comb(i/(width-1)),7) for i in range(width)]
    for i,row in enumerate(zip(*paths)):
        for j,q in enumerate(row):
            w = j/(width-1)
            ripple = .93*sin(27*w+i*.043)+.53*sin(52*w-i*.081)+.19*sin(97*w+i*.122)
            h = ripple*min(1.,i/5)
            x,y,z = q
            points.append((s*(x+h*.63)/1000, -(z+h)/1000, (y+h)/1000))
            finish.append((3.25,w))
            if i and j:
                a = len(points)-width-2
                faces.append((a,a+width,a+width+1,a+1)[::s])
    # A sweep with fine tapered edges covers the join with the hairline.
    for j in range(3):
        d = j-1
        strand([(-18*s,1749+4*j,149+j,2),(12-16*s,1757+6*d,161-3*d,6),
                (47,1748+5*d,153-3*d,7),(73,1722+5*d,120-3*d,6),
                (83,1700+6*d,73,3),(79,1696+6*d,20,.05)],3,.68,12,7)
    # A loose wave crosses the brow and curls away from the cheek.
    fall = 1 if s > 0 else 0
    for j in range(5):
        d = j-2
        w = (1.2,6.5,9,6,2)[j]
        strand([(-18*s,1745+3*j,150+2*j,2),
                (17-18*s,1748+6*d,162-2*d,w),
                (49,1733+5*d-8*fall,149+4*fall-d,w),
                (66+d*3,1700+4*d,123-d*5,w*.85),
                (64+d*3,1667+4*d,117-d*6,w*.68),
                (58+d*2,1632+4*d,124-d*3,w*.51),
                (67+d*2,1604+3*d,123-d*2,w*.27),
                (68+d*4,1580+7*d+14*sin(j*4+s),113-d*5,.05)],3,.57,10)
    strand([(51,1748,129,3),(78,1690,94,8),(78,1644,88,6),
            (87,1592,99,4),(73,1556,118,.04)])
    strand([(41,1741,143,1),(57,1698,136,1.3),(54,1663,134,.74),(49,1635,144,.04)])
    strand([(-18*s,1747,154,.8),(9-17*s,1736,168,1.24),
            (45,1729-7*fall,158,1.3),(59,1712,146,.78),(62,1679,133,.08)])
    for j in range(4):
        strand([(65,1730+j*4,111,5),(79+j,1710+j*4,93,7),
                (79+j,1681+j*6,67,7),(74,1664+j*6,40,6),(68,1658+j*6,-12,2)])
    # Set a pair of engraved golden leaves just above the braid.
    for j in range(2):
        strand([(62,1737,145,1),(79,1744+6*j,128,3.6-j),
                (89,1748+12*j,102,2.7-j),(92,1753+16*j,84,.06)],4,.4,10)
    strand([(64,1733,149,.3),(75,1725,132,.64),(86,1717,104,.49),(90,1720,85,.2)],4,1,8)
    oval((s*75,1725,132),(2.7,3.5,2.8),5,12)
    # A delicate leaf circlet with a suspended central pendant.
    strand([(0,1718,163,1.1),(28,1728,168,1.15),(60,1740,158,1.05),
            (81,1730,117,1.2),(87,1710,69,.9)],4,1)
    strand([(0,1718,163,.62),(24,1723,163,.65),(47,1733,163,.79),(65,1748,145,.12)],4,1)
    for j in range(3):
        x, y, z = 10+12*j,1721+5*j,166+j
        strand([(x,y,z,.4),(x+5,y+6,z,1.75),(x+10,y+13,z-1,.1)],4,.55,10)
        oval((s*(x+2),y+1,z),(1.8,1.8,2.2),5,10)
    for j in range(3):
        braid = []
        for i in range(34):
            t = i/33
            a = 2*pi*j/3 + 8*pi*t
            braid.append((60+32*sin(pi*t)-5*t+3.7*cos(a),1744-41*t+4*sin(pi*t)+4.2*sin(a),
                          132-156*t+4*cos(a),3.65))
        strand(braid,3,.96,8,2)
oval((0,1723,165),(5.4,10,3),4)
oval((0,1723,167),(4,8,3),5)
oval((0,1710,161),(1.55,2.7,1.5),5,12)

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
