"""Blender --background --factory-startup --python build-drone-facade.py -- <output stem>
Authoring scene in metres. Orthographic Cycles pass for neutral relief and
two recessed interior sets. The web shader supplies sun, glass and weather.
No surveyed facade photography, tenant names or fixed daylight sky.
"""
import bpy, math, random, sys
from pathlib import Path

out = Path(sys.argv[sys.argv.index("--")+1]).resolve()
rng = random.Random(2031)
scene = bpy.data.scenes.new("Facade kit")
bpy.context.window.scene = scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 3
scene.render.resolution_x = scene.render.resolution_y = 2048
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.filepath = str(out)+'.png'
scene.view_settings.view_transform = 'AgX'
scene.world = bpy.data.worlds.new('Overcast')
scene.world.color = (.38, .4, .43)
camera = bpy.data.cameras.new('Orthographic')
camera.type = 'ORTHO'
camera.ortho_scale = 8
scene.camera = bpy.data.objects.new('Camera',camera)
scene.collection.objects.link(scene.camera)
scene.camera.location = (0,0,12)

def material(name, colour, texture=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs['Base Color'].default_value = (*colour,1)
    shader.inputs['Roughness'].default_value = .76
    if texture:
        coord = nodes.new('ShaderNodeNewGeometry')
        previous = None
        for i, scale in enumerate(texture):
            noise = nodes.new("ShaderNodeTexNoise")
            noise.inputs['Scale'].default_value = scale
            noise.inputs['Detail'].default_value = 5
            noise.inputs['Roughness'].default_value = .67
            link(coord.outputs['Position'],noise.inputs['Vector'])
            bump = nodes.new("ShaderNodeBump")
            bump.inputs['Strength'].default_value = (.39,.58)[i]
            bump.inputs['Distance'].default_value = .115 / scale
            link(noise.outputs['Fac'],bump.inputs['Height'])
            if previous:
                link(previous,bump.inputs['Normal'])
            previous = bump.outputs['Normal']
            link(previous,shader.inputs['Normal'])
        ramp = nodes.new("ShaderNodeValToRGB")
        for end, level, intensity in zip(ramp.color_ramp.elements,(.30,.69),(.25,1.75)):
            end.position = level
            end.color = (*[x*intensity for x in colour],1)
        link(noise.outputs['Fac'],ramp.inputs[0])
        link(ramp.outputs[0],shader.inputs['Base Color'])
    return m

def box(name,m,x,y,z,w,h,d,bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=(x,y,z))
    o=bpy.context.object
    o.name=name
    for v in o.data.vertices:
        v.co.x*=w
        v.co.y*=h
        v.co.z*=d
    o.data.materials.append(m)
    if bevel:
        b=o.modifiers.new('Eased edge','BEVEL')
        b.width=bevel
        b.segments=3
        b.harden_normals=True
        o.modifiers.new('Weighted','WEIGHTED_NORMAL')
    return o

def area(x,y,z,power,size,target):
    from mathutils import Vector
    l=bpy.data.lights.new("Softbox","AREA")
    l.energy=power
    l.shape='DISK'
    l.size=size
    lamp=bpy.data.objects.new("Light",l)
    scene.collection.objects.link(lamp)
    lamp.location=(x,y,z)
    lamp.rotation_euler=(Vector(target)-lamp.location).to_track_quat('-Z','Y').to_euler()

# Four stretchers and twelve courses. Alternating wrap at the left/right
# edges and half-pitch joints to match the procedural bond in world space.
mortar=material("Repointed lime",(.212,.20,.18),(19,133))
box("Bed",mortar,0,2,-.115,8.3,4.2,.21)
clay=[material("Fired clay "+str(i),(.23+i*.042,.175+i*.035,.139+i*.031),(9,80)) for i in range(6)]
for j in range(12):
    for i in range(4+(j%2)):
        x=-4+i+.5-.5*(j%2)
        w=.951
        if x in (-4,0):
            w*=.5
            x+=w*.5 if x<0 else -w*.5
        h=.305+rng.uniform(-.003,.003)
        o=box("Stretcher",rng.choice(clay),x,(j+.5)/3,-.012+rng.uniform(-.008,.009),w,h,.108,.015)
        o.rotation_euler.z=rng.uniform(-.005,.005)
stone=[material("Flamed stone "+str(i),(.30+i*.024,.294+i*.022,.27+i*.021),(4,107)) for i in range(4)]
for j in range(4):
    for i in range(2):
        box("Slab",rng.choice(stone),1+i*2,.5+j,.006,1.974,.977,.135,.012)

oak=material("Walnut",(.223,.108,.051),(7,67))
wall=material("Plaster",(.73,.66,.55))
brass=material("Satin gold",(.52,.283,.098))
frame=material("Sash",(.044,.051,.062))
teal=material("Glaze",(.043,.135,.169))
linen=material("Upholstery",(.60,.48,.34),(9,101))
chalk=material("Chalk",(.85,.79,.65))
for side,c in enumerate((-2,2)):
    box("Back",wall,c,-2,-1.55,4,4,.12)
    box("Floor",oak,c,-3.93,-.7,4,.16,1.72)
    box("Skirting",oak,c,-3.77,-1.42,4,.17,.11,.012)
    for x in [c-1.98,c+1.98]:
        box("Side",wall,x,-2,-.77,.08,4,1.64)
    area(c,-.54,-.13,48,1.22,(c,-2.3,-1.44))
    for y in [-1.04,-1.65,-2.26,-2.87]:
        box("Shelf",oak,c+1.19,y,-1.19,1.17,.072,.57,.012)
        u=c+.71
        for i in range(rng.randrange(4,9)):
            h=rng.uniform(.24,.48)
            box("Book",rng.choice([teal,wall,brass,oak,frame]),u,y+.04+h/2,-1.14,.072,h,.32,.008)
            u+=.086
    for x in [c+.62,c+1.79]:
        box("Shelving",oak,x,-2.15,-1.19,.066,3.38,.55,.012)
    for i in range(8):
        box("Fluting",oak,c-1.89+i*.069,-1.97,-1.40,.046,3.8,.145,.008)
    if not side:
        box("Picture frame",frame,c-.42,-1.39,-1.38,1.26,1.61,.10,.012)
        box("Paper",chalk,c-.42,-1.39,-1.315,1.18,1.52,.04)
        box("Print",teal,c-.38,-1.45,-1.28,.74,.91,.02)
        box("Print",brass,c-.60,-1.23,-1.25,.41,.56,.02)
        box("Sofa",linen,c-.48,-3.37,-.52,2.53,.56,.9,.085)
        for x in (c-.99,c+.03):
            box("Backrest",linen,x,-2.84,-.71,.99,.84,.42,.10)
        for x in (c-1.56,c+.59):
            box("Arm",teal,x,-3.08,-.44,.32,.74,.91,.078)
            box("Pillow",oak,x*.77-.48,-2.86,-.29,.52,.51,.24,.082).rotation_euler.z=.24
        box("Pendant",frame,c+.36,-.48,-.49,.028,1,.028)
        box("Pendant shade",brass,c+.36,-.95,-.49,.64,.39,.44,.12)
    else:
        for x in [c-.99,c+.17]:
            box("Monitor",frame,x,-2.05,-.7,1.09,.72,.08,.042)
            box("Screen",teal,x,-2.05,-.648,1.01,.635,.04,.02)
            box("Stand",frame,x,-2.54,-.78,.088,.5,.11)
            box("Chair",frame,x,-3,-.16,.85,1,.15,.071)
        box("Desk",oak,c-.01,-2.71,-.73,3.62,.14,.79,.023)
        box("Luminaire",chalk,c,-.63,-.3,2.47,.11,.22,.025)
area(-3,6,4,350,3.1,(0,1,0))
area(5,-.5,5,190,4.8,(0,1,0))
print("Facade objects",len(scene.objects),flush=True)
bpy.ops.wm.save_as_mainfile(filepath=str(out)+'.blend',compress=True)
bpy.ops.render.render(write_still=True)
