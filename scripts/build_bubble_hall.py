"""Build the orbital hall and engraved instrument bezel for /market-bubbles.
Blender 5.2 -b --factory-startup --python-exit-code 1 -P scripts/build_bubble_hall.py
Meshes use local XY as the dial plane and +Z towards the camera, in Three units.
"""
from math import sin, cos, radians
from pathlib import Path
from random import Random
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
out = Path(__file__).resolve().parents[1]/"frontend/public/3d/bubbles/orrery-v1.glb"
out.parent.mkdir(parents=True,exist_ok=True)
rng = Random(9971)
vertices, polygons, colors = [], [], []

# Linear metal albedo. Blue, gold and white inlaid strips use a separate
# attribute channel encoded as a high red/green/blue primary in the shader.
night = (.038,.076,.136)
carbon = (.014,.025,.065)
titanium = (.235,.335,.47)
platinum = (.52,.61,.74)
gold = (.59,.31,.098)
cyan = (0,1,1)
amber = (1,.7,0)
ice = (.8,1,1)


def arc(a,b,ri,ro,z,thickness,finish,bevel=0,segments=0):
    n = segments or max(1,round((b-a)*.92))
    h = min(bevel, (ro-ri)*.35, thickness*.38)
    profile = [(ri,z-thickness),(ro,z-thickness)]
    if h:
        profile += [(ro,z-h),(ro-h,z),(ri+h,z),(ri,z-h)]
    else:
        profile += [(ro,z),(ri,z)]
    sides = len(profile)
    for j in range(n+1):
        ang = radians(a+(b-a)*j/n)
        start = len(vertices)
        for r,depth in profile:
            vertices.append((r*cos(ang),-depth,r*sin(ang)))
            colors.append((*finish,1))
        if j:
            for u in range(sides):
                v=(u+1)%sides
                polygons.append((start+u-sides,start+u,start+v,start+v-sides))
        if not j or j==n:
            end = tuple(range(start,start+sides))
            polygons.append(end if j==0 else end[::-1])


def commit(name):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],polygons)
    mesh.update()
    paint=mesh.color_attributes.new(name="Alloy",type="BYTE_COLOR",domain="POINT")
    for dst,value in zip(paint.data,colors):
        dst.color=value
    mesh.color_attributes.render_color_index=0
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    vertices.clear()
    polygons.clear()
    colors.clear()


# Each mesh is a 60 degree module. Six GPU instances complete the circle.
# Stepped inner galleries, illuminated balustrades and a segmented outer hull.
for r,z,w,m in [(.952,-.058,.011,titanium),(.969,-.05,.004,cyan),
                (.98,-.08,.17,carbon),(1.097,.02,.025,titanium),
                (1.116,.027,.005,ice),(1.147,-.03,.22,night),
                (1.30,.07,.009,amber),(1.321,.06,.025,titanium)]:
    arc(0,60,r,r+w,z,.045,m,.004)
for j in range(8):
    a=j*7.5
    arc(a+.065,a+7.435,.987,1.087,-.009,.073,night if j%3 else titanium,.006)
    arc(a+.17,a+7.33,.994,1.073,.003,.013,carbon,.003)
    arc(a+.3,a+7.2,.997,1.002,.008,.01,cyan if j%6 else amber)
    arc(a+.27,a+7.23,1.064,1.071,.009,.01,gold,.002)
    arc(a+.16,a+7.34,1.14,1.289,.026,.11,titanium if j%3==0 else night,.008)
    arc(a+.58,a+6.92,1.15,1.264,.04,.02,carbon,.006)
    for k in range(8):
        b=a+.46+.84*k
        arc(b,b+.63,1.013,1.048,.012,.01,titanium if k%4 else night,.002)
        if rng.random()>.24:
            arc(b,b+.51,1.019,1.024,.013,.002,ice if j%4 else amber)
        # Recessed louvres and the navigation lights on each buttress.
        arc(b+.28,b+.64,1.159,1.25,.055,.017,night,.003)
    if j%4==0:
        arc(a-1.19,a+1.19,.91,1.33,.115,.11,titanium,.018)
        arc(a-.85,a+.85,.914,1.335,.126,.021,carbon,.006)
        arc(a-.29,a+.29,.943,1.29,.13,.01,cyan if j%8 else amber)
        arc(a-1.3,a+1.3,.92,.947,.153,.034,gold,.005)
commit("Gallery")

# Inner ring further inside the hall, with an independent rate of rotation.
for i in range(4):
    a=i*15
    arc(a+.2,a+14.8,.875,.899,-.14,.023,night,.005)
    arc(a+.4,a+14.6,.877,.88,-.134,.01,gold)
    for k in range(10):
        b=a+k*1.5+.16
        arc(b,b+.24,.852 if k%5==0 else .866,.873,-.132,.006,
            ice if k%5==0 else titanium)
commit("Reticle")

# Fine double rails, engraved divisions, bridge links and inset gemstones.
for r,w,mat in [(1.207,.014,platinum),(1.393,.024,gold),(1.472,.009,platinum)]:
    arc(0,60,r,r+w,0,.024,mat,.004,48)
for j in range(2):
    a=j*30
    arc(a+.48,a+29.52,1.42,1.458,.004,.016,night,.004)
    for k in range(12):
        b=a+.88+2.5*k
        arc(b,b+.42,1.429,1.475 if k%3==0 else 1.45,.012,.009,
            ice if k%3==0 else platinum)
    arc(a-1.15,a+1.15,1.188,1.499,.025,.052,gold,.009)
    arc(a-.66,a+.66,1.222,1.468,.031,.008,carbon)
    arc(a-.49,a+.49,1.26,1.344,.035,.006,cyan if j%2 else ice)
commit("Bezel")

# Uniform triangle density around the poles avoids the pinching of latitude
# strips when the user pulls a lens. Skin deformation runs on these normals.
for name,level in [("Lens",5),("LensTouch",4)]:
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=level,radius=1,calc_uvs=False)
    obj=bpy.context.object
    obj.name=name
    for face in obj.data.polygons:
        face.use_smooth=True

bpy.ops.export_scene.gltf(filepath=str(out),export_format="GLB",export_yup=True,
    export_normals=True,export_materials="NONE",export_vertex_color="ACTIVE",
    export_meshopt_compression_enable=True)
print("Orrery",out,out.stat().st_size)
