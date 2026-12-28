"""Blender --background --factory-startup --python scripts/build-drone-tunnel-kit.py
Author fixtures in metres. The origin of each group is its mounting point.
JSON is intentionally small and directly instanced by the flight viewer."""
import bpy, math, json
from pathlib import Path
from mathutils import Vector
root=Path(__file__).resolve().parents[1]/'public/geo/underground'
root.mkdir(parents=True,exist_ok=True)
scene=bpy.data.scenes.new('Tunnel fixtures')
bpy.context.window.scene=scene
palette={'steel':0x929da6,'rim':0xc6ced0,'rubber':0x1a242b,'panel':0x444f57,'red':0xbe251b,'amber':0xffb84b,'glass':0x537789,'white':0xf2f1de,'led':0xe4f7ff,'alarm':0xff2513,'green':0x21e99a}
mats={}
for k,c in palette.items():
 m=bpy.data.materials.new(k)
 m.diffuse_color=tuple(((c>>i&255)/255)**2.2 for i in [16,8,0])+(1,)
 mats[k]=m
parts={}
def piece(mat,pos,bevel=0):
 obj=bpy.context.object
 obj.name=family+'_'+mat
 obj.location=pos
 obj.data.materials.append(mats[mat])
 if bevel:
  b=obj.modifiers.new('machined edge','BEVEL')
  b.width=bevel;b.segments=2
 parts.setdefault(family,[]).append(obj)
 return obj
def box(mat,pos,dims,bevel=0):
 bpy.ops.mesh.primitive_cube_add(size=1)
 obj=bpy.context.object
 obj.dimensions=dims
 bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
 return piece(mat,pos,bevel)
def cylinder(mat,pos,r,length,axis='y',n=24):
 bpy.ops.mesh.primitive_cylinder_add(vertices=n,radius=r,depth=length,rotation=(math.pi/2,0,0) if axis=='y' else (0,math.pi/2,0) if axis=='x' else (0,0,0))
 return piece(mat,pos,.003)
family='luminaire'
box('panel',(0,0,-.048),(.35,1.78,.096),.014)
box('rim',(0,0,-.106),(.322,1.748,.044),.009)
box('led',(0,0,-.134),(.278,1.681,.022),.008)
for y in [-.76,.76]:box('rubber',(0,y,-.144),(.34,.026,.017))
family='fan'
cylinder('steel',(0,0,-.66),.48,2.48)
for d in [-1,1]:
 for y in [.83,1.1,1.225]:cylinder('panel',(0,y*d,-.66),.502,.044)
 cylinder('rubber',(0,1.256*d,-.66),.446,.025)
 cylinder('rim',(0,1.305*d,-.66),.124,.145)
 for i in range(13):
  a=i*math.tau/13
  v=box('panel',(.26*math.sin(a),1.277*d,-.66+.26*math.cos(a)),(.083,.024,.32))
  v.rotation_euler=(.08,a+.26,.28)
 for x in [-.33,.33]:box('panel',(x,.83*d,-.18),(.056,.07,.4))
family='cabinet'
box('rim',(.074,0,1.14),(.148,1.5,1.63),.02)
box('red',(.157,0,1.14),(.048,1.422,1.54),.012)
box('rubber',(.184,.01,1.14),(.012,.016,1.51))
for y in [-.35,.35]:
 box('white',(.187,y,1.54),(.014,.46,.135))
 box('rubber',(.189,y,1.09),(.02,.28,.27),.008)
 box('glass',(.204,y,1.09),(.016,.23,.22))
 for z in [.61,.67,.73,.79]:box('panel',(.185,y,z),(.013,.36,.016))
 box('steel',(.203,y*.22,1.13),(.046,.03,.18))
for y in [-.42,.42]:cylinder('alarm',(.205,y,1.794),.059,.06,'x',12)
box('green',(.12,0,2.1),(.13,.78,.19),.01)
family='spray'
cylinder('red',(0,0,-.1),.059,3,n=12)
cylinder('steel',(0,0,-.1),.068,.07,n=12)
cylinder('amber',(0,0,-.2),.029,.14,'z',10)
cylinder('rim',(0,0,-.279),.052,.019,'z',10)
bpy.context.view_layer.update()
graph=bpy.context.evaluated_depsgraph_get()
result={}
for name,objects in parts.items():
 groups={}
 for ob in objects:
  key=ob.data.materials[0].name
  g=groups.setdefault(key,{'p':[],'i':[]})
  mesh=ob.evaluated_get(graph).data
  mesh.calc_loop_triangles()
  start=len(g['p'])//3
  for v in mesh.vertices:
   x,y,z=ob.matrix_world@v.co
   g['p'].extend(round(t,5) for t in (x,z,-y))
  for face in mesh.loop_triangles:g['i'].extend(start+i for i in face.vertices)
 result[name]=groups
(root/'fixtures-v1.json').write_text(json.dumps({'palette':palette,'parts':result},separators=(',',':')))
report=root.parents[2]/'output/drone-20261228'
report.mkdir(exist_ok=True,parents=True)
bpy.ops.wm.save_as_mainfile(filepath=str(report/'tunnel-fixtures.blend'),compress=True)
print('Tunnel kit',[(k,sum(len(v['i']) for v in gs.values())//3) for k,gs in result.items()])