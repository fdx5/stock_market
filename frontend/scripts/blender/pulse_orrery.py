"""Blender 5.2: blender -b --factory-startup -t 4 -P scripts/blender/pulse_orrery.py
Run from frontend. Only the selected instrument and pier are exported.
"""
import json
import struct
from math import cos, sin, pi, tau, sqrt
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

base = Path(__file__).resolve().parents[2]
out = base / "src/pulse2"
bpy.ops.object.select_all(action='DESELECT')


class Carving:
    def __init__(self):
        self.points, self.faces, self.slots = [], [], []

    def strip(self, rows, slot, closed=False):
        start = len(self.points)
        n = len(rows[0])
        for i, row in enumerate(rows):
            self.points.extend(row)
            self.slots.extend([slot] * n)
            if i or closed:
                for j in range(n):
                    a = start + ((i-1) % len(rows))*n
                    b = start + i*n
                    k = (j+1) % n
                    self.faces.append((a+j, a+k, b+k, b+j))

    def ring(self, radius, width, depth, slot, segments=160):
        rows = []
        for i in range(segments):
            a = tau*i/segments
            rows.append([((radius+w)*cos(a), -depth-z, (radius+w)*sin(a))
                         for w,z in [(width,0),(.78*width,.62*width),(-.78*width,.62*width),(-width,0),(0,-width)]])
        self.strip(rows, slot, True)

    def flute(self, path, slot, sides=6):
        """Sweep an elliptical chisel along a path in the face plane."""
        rows = []
        for i,(x,y,z,w,d) in enumerate(path):
            left, right = path[max(0,i-1)], path[min(len(path)-1,i+1)]
            tangent = Vector((right[0]-left[0],right[1]-left[1])).normalized()
            rows.append([(x + tangent.y*w*cos(tau*j/sides), -z-d*sin(tau*j/sides),
                          y - tangent.x*w*cos(tau*j/sides)) for j in range(sides)])
        self.strip(rows,slot)

    def finish(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], self.faces)
        mesh.update()
        uv = mesh.uv_layers.new()
        for i,loop in enumerate(mesh.loops):
            uv.data[i].uv = (self.slots[loop.vertex_index], 0)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.shade_smooth_by_angle(angle=1.11)


wheel = Carving()
for r,w,z,slot in [(.993,.011,0,0),(.965,.004,.009,2),(.933,.012,.008,1),
                   (.833,.013,0,0),(.815,.002,.01,2),(.767,.006,.013,1),
                   (.613,.016,.021,0),(.596,.004,.027,2),(.566,.003,.017,1)]:
    wheel.ring(r,w,z,slot)
for i in range(144):
    a = tau*i/144
    long = i%6 == 0
    wheel.flute([(r*cos(a), r*sin(a), .017, w, w*.86) for r,w in
                 [(.838,.001),(.875 if long else .854,.011 if long else .004),
                  (.937 if long else .871,.0006)]], 2 if i%3==0 else 1, 4)
for i in range(24):
    for sign in (-1,1):
        path = []
        for j in range(17):
            u = j/16
            a = tau*i/24 + sign*.132*sin(pi*u)**.78 + .09*sin(pi*u*2)
            r = .612+.219*u
            path.append((r*cos(a),r*sin(a),.019+.017*cos(u*pi*2),.004+.009*sin(pi*u),.009))
        wheel.flute(path, 1 if sign==1 else 0)
    a = tau*i/24
    wheel.flute([(r*cos(a),r*sin(a),.043,w,w) for r,w in
                [(.555,.0001),(.61,.024),(.681,.0001)]],3,5)
    if i%3==0:
        wheel.flute([(r*cos(a),r*sin(a),.01,w,w) for r,w in
                    [(.95,.001),(.995,.023),(1.16 if i%6==0 else 1.074,.0001)]],1,5)
wheel.finish("Meridian")
pier = Carving()
for k in range(-4,5):
    path=[]
    for j in range(21):
        u=j/20
        a=abs(k)/4
        x=k*(.028+.012*cos(2*pi*u))*(1-.49*u)
        y=u*(1-a*.293)
        path.append((x,y,.04*cos(k*1.6)+.082*sin(pi*u),.0002+(.018+.006*cos(4*pi*u))*(1-u**8),.05*(1-u**5)+.0001))
    pier.flute(path,0 if k%3 else 1,8)
for s in (-1,1):
    for i in range(6):
        path=[]
        for j in range(22):
            u=j/21
            x=s*(.019+.076*sin(pi*u)+(.24-.028*i)*u**3)
            y=.09+u*(.72+.033*i)
            z=.054+.041*cos(pi*2*u)+i*.005
            w=.0002+(.019-.002*i)*sin(pi*u)**.68
            path.append((x,y,z,w,w*1.6))
        pier.flute(path,[1,0,2,0,1,0][i])
    for i in range(12):
        x=s*(.082+i*.0102)
        pier.flute([(x,y,.034,w,w) for y,w in [(.44-i*.018,.0001),(.46-i*.018,.004),(.48-i*.018,.0001),(.72,.00065)]],2,4)
for i in range(9):
    y=.125+.086*i
    pier.flute([(0,y+dy,.156,w,w) for dy,w in [(-.038,.0001),(0,.013),(.038,.0001)]],3)
pier.finish("Canticle")
bpy.ops.export_scene.gltf(filepath=str(out/"orrery.glb"),export_format='GLB',use_selection=True,
                         export_materials='NONE',export_cameras=False,export_lights=False, export_yup=True)

# Local, bind-pose occlusion for the existing skinned character. Read the
# original GLB order directly, since a Blender import can weld seam vertices.
with (base/"public/3d/pulse2/energy_human.glb").open('rb') as stream:
    stream.seek(12)
    n,_=struct.unpack('<II',stream.read(8))
    doc=json.loads(stream.read(n))
    stream.read(8)
    data=stream.read()
def accessor(idx):
    a=doc["accessors"][idx]
    view=doc["bufferViews"][a["bufferView"]]
    fmt={5123:'H',5125:'I',5126:'f'}[a["componentType"]]
    count=a["count"]*(3 if a["type"]=="VEC3" else 1)
    return struct.unpack_from('<'+str(count)+fmt,data,view.get('byteOffset',0)+a.get('byteOffset',0))
def triples(seq):
    return list(zip(seq[::3],seq[1::3],seq[2::3]))
primitive=doc["meshes"][0]["primitives"][0]
verts=triples(accessor(primitive["attributes"]["POSITION"]))
normals=triples(accessor(primitive["attributes"]["NORMAL"]))
tree=BVHTree.FromPolygons(verts,triples(accessor(primitive["indices"])),all_triangles=True)
ambient=bytearray()
for p,n in zip(verts,normals):
    normal=Vector(n).normalized()
    origin=Vector(p)+normal*.001
    axis=normal.orthogonal().normalized()
    ortho=normal.cross(axis)
    occlusion=0.
    for j in range(32):
        a=j*2.399963
        r=sqrt((j+.5)/32)
        ray=normal*sqrt(1-r*r)+axis*(cos(a)*r)+ortho*(sin(a)*r)
        distance=tree.ray_cast(origin,ray,.105)[3]
        if distance is not None:
            occlusion+=1-distance/.105
    ambient.append(round(255*(1-occlusion/32)))
(out/"figure-ao.bin").write_bytes(ambient)
