"""Wave Zone reef splash: a FLIP-simulated sea surge slamming into the spire reef.

Run:
  blender --background --factory-startup --python reef_splash.py -- bake   <cache_dir> <res> <frames>
  blender --background --factory-startup --python reef_splash.py -- render <cache_dir> <res> <frames> <out_dir> <size> [samples] [first] [last]

Everything is built in the reef's local frame, in metres (web world units):
Blender X = along the rock, Y = landward (toward the lounge), Z = up.
The wave travels +Y and hits the seaward face.  The camera sits where the
lounge is, so the rendered flipbook lines up with the web view; the rock is
a holdout, so water behind it is cut out and the web rock shows through.
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
MODE = argv[0] if argv else "bake"
CACHE = argv[1] if len(argv) > 1 else "//cache"
RES = int(argv[2]) if len(argv) > 2 else 96
FRAMES = int(argv[3]) if len(argv) > 3 else 120
OUT = argv[4] if len(argv) > 4 else "//render"
SIZE = int(argv[5]) if len(argv) > 5 else 512
SAMPLES = int(argv[6]) if len(argv) > 6 else 64
FIRST = int(argv[7]) if len(argv) > 7 else 1
LAST = int(argv[8]) if len(argv) > 8 else FRAMES
STEP = int(argv[9]) if len(argv) > 9 else 1
FPS = 30
S = 3.0  # coast units -> metres (seaScale)

# ---------------------------------------------------------------- web geometry
def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)

def shore_z(x):
    west = smoothstep(11.4, 17.6, -x)
    return -10.5 - 0.023 * x + 0.68 * math.sin(x * 0.172 + 0.72) + 0.31 * math.sin(x * 0.40 - 1.3) - 2.8 * west

WATER_Y = -0.96
REEF = (-14.0, WATER_Y, shore_z(-14.0) - 8.0)   # coast frame
REEF_YAW = 0.32

def coast_to_world(p):
    return Vector((p[0] * S, p[1] * S - 12.0, p[2] * S + 21.0))

def world_to_local(w):
    """Web world -> reef local (x along, z landward, y up), metres."""
    o = coast_to_world(REEF)
    d = w - o
    c, s = math.cos(REEF_YAW), math.sin(REEF_YAW)
    # Object rotation.y = yaw: world = R(yaw) * local, so local = R(-yaw) * world.
    lx = d.x * c - d.z * s
    lz = d.x * s + d.z * c
    return Vector((lx, d.y, lz))

def web_to_blender(v):
    return Vector((v.x, v.z, v.y))

BLADE = [(1,.13),(.65,.71),(-.13,.92),(-.79,.57),(-1,-.14),(-.51,-.84),(.27,-.97),(.76,-.55)]
COURSES = [(0,1.22),(.17,1.13),(.44,.90),(.53,.92),(.82,.63),(.96,.49),(1,.28)]
PIECES = [
    (-1.45,-.54,.34,1.08,4.52,1.05,-.72,.19),
    (1.30,-.49,-.04,.83,3.34,.96,.57,-.32),
    (-2.63,-.44,.60,.87,1.53,.83,-.35,.37),
    (2.62,-.35,.37,.76,1.43,.68,.23,-.17),
    (-.42,-.58,-.05,1.34,1.14,1.24,-.08,.34),
    (-1.02,-.44,-1.16,1.05,.96,.66,-.18,-.33),
    (3.54,-.34,-.16,.50,.81,.53,.18,-.26),
]

def build_reef():
    bm = bmesh.new()
    for i, (px, py, pz, w, h, d, lean, yaw) in enumerate(PIECES):
        seed = i * 2.73
        n = len(BLADE)
        rings = []
        for level, radius in COURSES:
            ring = []
            for k, (x, z) in enumerate(BLADE):
                chip = 1 + .08 * math.sin(k * 3.7 + seed) + .033 * math.sin(k * 4.9 + level * 6.2 + seed)
                vx = x * w * radius * chip + lean * level
                vy = level * h * (1 + .13 * x - .07 * z + .045 * math.sin(k * 3.1 + seed))
                vz = z * d * radius * chip
                # rotateY(yaw) then translate (coast units, local to the reef)
                c, s = math.cos(yaw), math.sin(yaw)
                rx, rz = vx * c + vz * s, -vx * s + vz * c
                local = Vector((rx + px, vy + py, rz + pz)) * S
                ring.append(bm.verts.new(web_to_blender(local)))
            rings.append(ring)
        for j in range(len(rings) - 1):
            for k in range(n):
                a, b = rings[j][k], rings[j][(k + 1) % n]
                c2, d2 = rings[j + 1][k], rings[j + 1][(k + 1) % n]
                bm.faces.new((a, b, d2, c2))
        top = rings[-1]
        tip = bm.verts.new(web_to_blender(Vector((lean, h * 1.035, 0)) * S + Vector((px, py, pz)) * S))
        for k in range(n):
            bm.faces.new((top[k], top[(k + 1) % n], tip))
        bottom = rings[0]
        bm.faces.new(list(reversed(bottom)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("reef")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("reef", me)
    bpy.context.scene.collection.objects.link(ob)
    return ob

# ---------------------------------------------------------------- scene
BLEND = CACHE + "/scene.blend"
SEA = 0.0
BED = -4.0
if MODE == "render":
    bpy.ops.wm.open_mainfile(filepath=BLEND)
scene = bpy.context.scene

if MODE in ("bake", "setup"):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    scene.render.fps = FPS
    scene.frame_start = 1
    scene.frame_end = FRAMES

    reef = build_reef()

    def box(name, lo, hi):
        bpy.ops.mesh.primitive_cube_add(size=2)
        ob = bpy.context.active_object
        ob.name = name
        ob.location = (Vector(lo) + Vector(hi)) / 2
        ob.scale = (Vector(hi) - Vector(lo)) / 2
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        return ob

    # Domain: rock near the landward third; seabed 4 m below the sea surface.
    SEA = 0.0
    BED = -4.0
    domain = box("domain", (-30, -34, BED), (30, 22, 50))
    # Still sea filling the domain up to the surface.
    sea = box("sea", (-30, -34, BED), (30, 22, SEA))
    # The surge: a thick, tall body of water arriving at speed from the open sea.
    surge = box("surge", (-15, -30, BED), (15, -19, SEA + 3.0))

    def fluid(ob, kind):
        mod = ob.modifiers.new("Fluid", "FLUID")
        mod.fluid_type = kind
        return mod.domain_settings if kind == "DOMAIN" else (mod.flow_settings if kind == "FLOW" else mod.effector_settings)

    d = fluid(domain, "DOMAIN")
    d.domain_type = "LIQUID"
    d.resolution_max = RES
    d.cache_directory = CACHE
    d.cache_type = "ALL"
    d.cache_frame_start = 1
    d.cache_frame_end = FRAMES
    d.use_mesh = True
    d.mesh_scale = 2 if RES <= 128 else 1
    d.mesh_particle_radius = 1.6
    d.use_spray_particles = True
    d.use_foam_particles = True
    d.use_bubble_particles = False
    d.sndparticle_potential_max_wavecrest = 50
    d.sndparticle_potential_min_wavecrest = 2
    d.sndparticle_potential_max_trappedair = 60
    d.sndparticle_potential_min_trappedair = 4
    d.sndparticle_potential_max_energy = 8
    d.sndparticle_potential_min_energy = 1.5
    d.sndparticle_sampling_wavecrest = int(os.environ.get('REEF_CREST', '70'))
    d.sndparticle_sampling_trappedair = int(os.environ.get('REEF_AIR', '14'))
    d.sndparticle_life_min = 1.2
    d.sndparticle_life_max = 3.2
    d.particle_radius = 1.4
    d.use_speed_vectors = True
    d.use_flip_particles = False
    d.timesteps_max = 8
    d.cfl_condition = 3.0
    d.use_collision_border_bottom = True
    for side in ("front", "back", "left", "right", "top"):
        setattr(d, f"use_collision_border_{side}", True)
    d.use_adaptive_domain = False

    for ob, vel in ((sea, (0, 0, 0)), (surge, (0, 10.0, 0))):
        f = fluid(ob, "FLOW")
        f.flow_type = "LIQUID"
        f.flow_behavior = "GEOMETRY"
        f.use_initial_velocity = True
        f.velocity_coord = vel
        ob.display_type = "WIRE"
        ob.hide_render = True

    # The reef's seaward base: a broad, steep basalt face that turns the
    # surge upward. Collision only; the web reef supplies the visible rock.
    bpy.ops.mesh.primitive_cube_add(size=2)
    face = bpy.context.active_object
    face.name = "face"
    face.scale = (11.0, 2.2, (SEA + 2.4 - BED) / 2)
    face.location = (0, -4.6, (SEA + 2.4 + BED) / 2)
    face.rotation_euler = (math.radians(-8), 0, 0)   # leans slightly back, like the rock
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    face.hide_render = True
    ef = fluid(face, "EFFECTOR")
    ef.effector_type = "COLLISION"
    # The slam: where the surge hits the face, water is driven up the rock.
    # Centre jets hardest; the flanks are weaker and lean outward, so the
    # body is thick and heavy low down and thins as it climbs.
    IMPACT = 32   # frame the surge front reaches the face
    # Landward throw: the curtain must fall over the reef toward the lounge.
    LAND = float(os.environ.get('REEF_LAND', '2.2'))
    jets = [
        # x centre, half-width, upward speed, landward, outward lean, start offset, frames
        (0.0, 2.6, 27.0, 3.0, 0.0, 0, 7),
        (-3.6, 2.0, 23.0, 2.8, -1.2, 1, 6),
        (3.7, 2.1, 24.5, 2.8, 1.4, 0, 6),
        (-7.4, 2.2, 18.0, 2.4, -3.0, 1, 5),
        (7.2, 2.2, 19.5, 2.4, 3.0, 2, 5),
        (-11.2, 1.8, 12.0, 2.0, -4.0, 2, 4),
        (11.2, 1.8, 13.0, 2.0, 4.0, 1, 4),
    ]
    bpy.context.preferences.edit.keyframe_new_interpolation_type = "CONSTANT"
    for k, (cx, hw, up, land, lean, t0, span) in enumerate(jets):
        jet = box(f"jet{k}", (cx - hw, -8.6 - .3 * (k % 3), SEA + 2.0 + .4 * (k % 2)), (cx + hw, -7.2, SEA + 3.6 + .5 * (k % 3)))
        jet.hide_render = True
        jet.display_type = "WIRE"
        jf = fluid(jet, "FLOW")
        jf.flow_type = "LIQUID"
        jf.flow_behavior = "INFLOW"
        jf.use_initial_velocity = True
        jf.velocity_coord = (lean, land * LAND, up)
        jf.use_inflow = True
        jf.volume_density = 1.0
        jf.surface_distance = 0.6
        jf.velocity_factor = 0.0
        # Active only during the slam.
        for frame, on in ((1, False), (IMPACT + t0, True), (IMPACT + t0 + span, False)):
            jf.use_inflow = on
            jf.keyframe_insert("use_inflow", frame=frame)
    e = fluid(reef, "EFFECTOR")
    e.effector_type = "COLLISION"
    e.surface_distance = 0.15

else:
    domain = bpy.data.objects["domain"]
    reef = bpy.data.objects["reef"]
    d = domain.modifiers["Fluid"].domain_settings

if MODE in ("bake", "setup"):
    # setup: rebuild the scene over an existing cache (a bake cut short) without baking.
    if MODE == "bake":
        with bpy.context.temp_override(scene=scene, active_object=domain, object=domain):
            bpy.ops.fluid.bake_all()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    print("BAKED", CACHE)
    sys.exit(0)

# ---------------------------------------------------------------- render
# (Never touch cache settings here: changing them frees the baked cache.)
domain.hide_render = False

# Lounge viewpoint (sofa height, room centre), converted into the reef frame.
cam_local = web_to_blender(world_to_local(Vector((0.0, 1.9, 2.0))))
target = Vector((0, 0, 17.0))
cam_data = bpy.data.cameras.new("cam")
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
cam.location = cam_local
cam.rotation_euler = (target - cam_local).to_track_quat("-Z", "Y").to_euler()
dist = (target - cam_local).length
# Frame a 64 m tall window around the reef.
cam_data.lens_unit = "FOV"
cam_data.angle = 2 * math.atan(30.0 / dist)
cam_data.clip_end = 2000
print("CAMERA", tuple(round(v, 2) for v in cam_local), "dist", round(dist, 1))
scene.camera = cam

scene.render.engine = "CYCLES"
scene.cycles.device = "GPU"
prefs = bpy.context.preferences.addons["cycles"].preferences
for backend in (os.environ.get("REEF_BACKEND", "OPTIX"), "CUDA"):
    try:
        prefs.compute_device_type = backend
        prefs.get_devices()
        for dev in prefs.devices:
            dev.use = True
        break
    except Exception:
        pass
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 12
scene.cycles.transmission_bounces = 12
scene.cycles.transparent_max_bounces = 16
scene.render.film_transparent = True
scene.render.resolution_x = SIZE
scene.render.resolution_y = SIZE
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.color_depth = "8"
scene.view_settings.view_transform = "Standard"
scene.render.filepath = OUT + "/f_"

# Night: a cold moon behind the burst (seaward), cyan bay glow from below.
world = bpy.data.worlds.new("night")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.004, 0.02, 0.035, 1)
bg.inputs[1].default_value = 1.0
moon = bpy.data.objects.new("moon", bpy.data.lights.new("moon", "SUN"))
moon.data.energy = 7.0
moon.data.color = (0.75, 0.88, 1.0)
moon.data.angle = math.radians(1.2)
moon.rotation_euler = (Vector((0.25, 0.55, -0.45))).to_track_quat("-Z", "Y").to_euler()  # light travels toward camera
scene.collection.objects.link(moon)
glow = bpy.data.objects.new("glow", bpy.data.lights.new("glow", "AREA"))
glow.data.energy = 90000
glow.data.size = 60
glow.data.color = (0.15, 0.75, 1.0)
glow.location = (0, 0, -1.0)
glow.rotation_euler = (0, 0, 0)
glow.rotation_euler = Vector((0, 0, 1)).to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(glow)
fill = bpy.data.objects.new("fill", bpy.data.lights.new("fill", "AREA"))
fill.data.energy = 140000
fill.data.size = 40
fill.data.color = (0.55, 0.85, 1.0)
fill.location = cam_local + Vector((0, 0, 25))
fill.rotation_euler = (target - fill.location).to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(fill)

# Water: clear sea-green glass with cyan volume absorption.
water = bpy.data.materials.new("water")
water.use_nodes = True
nt = water.node_tree
nt.nodes.clear()
out = nt.nodes.new("ShaderNodeOutputMaterial")
bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
bsdf.inputs["Base Color"].default_value = (0.70, 0.95, 1.0, 1)
bsdf.inputs["Roughness"].default_value = 0.22
bsdf.inputs["IOR"].default_value = 1.333
bsdf.inputs["Transmission Weight"].default_value = 1.0
# Entrained air scatters light: thick water reads dense and white, thin
# sheets stay translucent cyan. Absorption keeps the deep sea-green body.
vol = nt.nodes.new("ShaderNodeVolumeAbsorption")
vol.inputs["Color"].default_value = (0.30, 0.80, 0.95, 1)
vol.inputs["Density"].default_value = 0.10
scat = nt.nodes.new("ShaderNodeVolumeScatter")
scat.inputs["Color"].default_value = (0.82, 0.95, 1.0, 1)
scat.inputs["Density"].default_value = float(os.environ.get("REEF_SCAT", "2.4"))
scat.inputs["Anisotropy"].default_value = 0.35
addv = nt.nodes.new("ShaderNodeAddShader")
nt.links.new(vol.outputs[0], addv.inputs[0])
nt.links.new(scat.outputs[0], addv.inputs[1])
USE_SCATTER = os.environ.get("REEF_SCATTER", "0") == "1"   # costly, and barely visible
# Wind-torn surface: fine ripples break up the glassy, ice-like refraction.
noise = nt.nodes.new("ShaderNodeTexNoise")
noise.inputs["Scale"].default_value = 9.0
noise.inputs["Detail"].default_value = 6.0
bump = nt.nodes.new("ShaderNodeBump")
bump.inputs["Strength"].default_value = float(os.environ.get("REEF_BUMP", "0.35"))
bump.inputs["Distance"].default_value = 0.05
nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
# Aerated whitewater: fast, torn water is full of air and reads white and
# milky; slow water stays clear cyan. The bake stores each vertex's velocity.
white = nt.nodes.new("ShaderNodeBsdfPrincipled")
white.inputs["Base Color"].default_value = (0.86, 0.97, 1.0, 1)
white.inputs["Roughness"].default_value = 0.45
white.inputs["Subsurface Weight"].default_value = 1.0
white.inputs["Subsurface Radius"].default_value = (0.6, 1.0, 1.2)
white.inputs["Subsurface Scale"].default_value = 0.4
white.inputs["Transmission Weight"].default_value = 0.5
white.inputs["IOR"].default_value = 1.333
nt.links.new(bump.outputs["Normal"], white.inputs["Normal"])
# Thick water faces the camera; thin sheets and edges are seen at a grazing
# angle. The core reads white, the edges clear; low water (the heavy body)
# is whiter than the thinning top of the column.
lw = nt.nodes.new("ShaderNodeLayerWeight")
lw.inputs["Blend"].default_value = 0.35
core = nt.nodes.new("ShaderNodeMapRange")
core.inputs["From Min"].default_value = 0.15
core.inputs["From Max"].default_value = 0.75
core.inputs["To Min"].default_value = 1.0
core.inputs["To Max"].default_value = 0.0
nt.links.new(lw.outputs["Facing"], core.inputs["Value"])
geo = nt.nodes.new("ShaderNodeNewGeometry")
sep = nt.nodes.new("ShaderNodeSeparateXYZ")
nt.links.new(geo.outputs["Position"], sep.inputs[0])
low = nt.nodes.new("ShaderNodeMapRange")
low.inputs["From Min"].default_value = 2.0
low.inputs["From Max"].default_value = 24.0
low.inputs["To Min"].default_value = 1.0
low.inputs["To Max"].default_value = 0.45
nt.links.new(sep.outputs["Z"], low.inputs["Value"])
ramp = nt.nodes.new("ShaderNodeMath")
ramp.operation = "MULTIPLY"
nt.links.new(core.outputs["Result"], ramp.inputs[0])
nt.links.new(low.outputs["Result"], ramp.inputs[1])
rampk = nt.nodes.new("ShaderNodeMath")
rampk.operation = "MULTIPLY"
rampk.inputs[1].default_value = float(os.environ.get("REEF_AIR_MAX", "0.45"))
nt.links.new(ramp.outputs[0], rampk.inputs[0])
# Streaks: air pulls into ribbons along the flow, not an even fog.
streak = nt.nodes.new("ShaderNodeTexNoise")
streak.inputs["Scale"].default_value = 3.0
streak.inputs["Detail"].default_value = 8.0
streak.inputs["Distortion"].default_value = 1.5
sc = nt.nodes.new("ShaderNodeMapRange")
sc.inputs["From Min"].default_value = 0.35
sc.inputs["From Max"].default_value = 0.65
sc.inputs["To Min"].default_value = 0.55
sc.inputs["To Max"].default_value = 1.0
nt.links.new(streak.outputs["Fac"], sc.inputs["Value"])
air = nt.nodes.new("ShaderNodeMath")
air.operation = "MULTIPLY"
nt.links.new(rampk.outputs[0], air.inputs[0])
nt.links.new(sc.outputs["Result"], air.inputs[1])
mixs = nt.nodes.new("ShaderNodeMixShader")
nt.links.new(air.outputs[0], mixs.inputs["Fac"])
nt.links.new(bsdf.outputs[0], mixs.inputs[1])
nt.links.new(white.outputs[0], mixs.inputs[2])
nt.links.new(mixs.outputs[0], out.inputs["Surface"])
nt.links.new(addv.outputs[0] if USE_SCATTER else vol.outputs[0], out.inputs["Volume"])

# Whitewater: bright aerated droplets, slightly translucent.
def white_mat(name, color, alpha, emit):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = color
    p.inputs["Roughness"].default_value = 0.35
    p.inputs["Subsurface Weight"].default_value = 0.6
    p.inputs["Subsurface Radius"].default_value = (0.4, 0.8, 1.0)
    p.inputs["Alpha"].default_value = alpha
    p.inputs["Emission Color"].default_value = (0.2, 0.75, 1.0, 1)
    p.inputs["Emission Strength"].default_value = emit
    return m

spray_mat = white_mat("spray", (0.9, 0.97, 1.0, 1), 0.6, 0.05)
foam_mat = white_mat("foam", (0.92, 0.98, 1.0, 1), 0.95, 0.08)
bubble_mat = white_mat("bubble", (0.6, 0.9, 1.0, 1), 0.5, 0.15)

domain.data.materials.clear()
domain.data.materials.append(water)

# The liquid surface comes out of the grid in voxel steps (0.3 m cells): a
# volume-preserving Laplacian smooth after the fluid modifier rounds them off
# without thinning the sheets. REEF_SMOOTH=0 turns it off.
import os
SMOOTH = int(os.environ.get("REEF_SMOOTH", "4"))
if SMOOTH > 0:
    sm = domain.modifiers.new("Smooth", "LAPLACIANSMOOTH")
    sm.iterations = SMOOTH
    sm.lambda_factor = float(os.environ.get("REEF_SMOOTH_LAMBDA", "1.2"))
    sm.lambda_border = 0.0
    sm.use_volume_preserve = True
    sm.use_normalized = True

# Secondary particles render as small instanced spheres.
def instancer(name, radius, mat):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=radius)
    ob = bpy.context.active_object
    ob.name = name
    ob.data.materials.append(mat)
    ob.location = (0, 0, -500)
    ob.hide_render = False
    return ob

# Fine droplets: a mist of 1-2 px points on the final card, not beads.
drop = instancer("drop", float(os.environ.get("REEF_DROP", "0.032")), spray_mat)
fleck = instancer("fleck", float(os.environ.get("REEF_FLECK", "0.05")), foam_mat)
bead = instancer("bead", 0.05, bubble_mat)
for ps in domain.particle_systems:
    st = ps.settings
    st.render_type = "OBJECT"
    st.particle_size = 1.0
    st.size_random = 0.6
    if "Spray" in st.name or "spray" in st.name.lower():
        st.instance_object = drop
    elif "foam" in st.name.lower():
        st.instance_object = fleck
    else:
        st.instance_object = bead
        ps.settings.render_type = "NONE"   # bubbles stay under the surface
    print("PARTICLES", st.name)

# Rock: not drawn (the web reef is the visible rock, and the card turns to
# face the viewer, so a baked-in rock cut-out would sit in the wrong place);
# it still shadows the water.
reef.hide_render = False
if os.environ.get("REEF_HOLDOUT", "1") == "1":
    # Holdout: water behind the rock (and the film clinging to its back,
    # which otherwise reads as a ghost spire) is cut out; water in front of
    # it stays. The web rock shows through the hole, from the lounge view.
    reef.is_holdout = True
else:
    reef.visible_camera = False
    reef.visible_transmission = False
BLUR = os.environ.get("REEF_BLUR", "0")
if BLUR == "1":
    scene.render.use_motion_blur = True
    scene.render.motion_blur_shutter = 0.35
elif BLUR == "vector":
    # Post blur from the render's speed vectors (the fluid bake stores them):
    # the spray streaks like it does on film, at a fraction of the cost of
    # true motion blur.
    vl = scene.view_layers[0]
    vl.use_pass_vector = True
    vl.use_pass_z = True
    scene.render.use_compositing = True
    ctree = bpy.data.node_groups.new("reef_comp", "CompositorNodeTree")
    ctree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = ctree
    rl = ctree.nodes.new("CompositorNodeRLayers")
    rl.scene = scene
    vb = ctree.nodes.new("CompositorNodeVecBlur")
    vb.inputs["Samples"].default_value = 32
    vb.inputs["Shutter"].default_value = float(os.environ.get("REEF_VBLUR", "0.35"))
    gout = ctree.nodes.new("NodeGroupOutput")
    ctree.links.new(rl.outputs["Image"], vb.inputs["Image"])
    ctree.links.new(rl.outputs["Depth"], vb.inputs["Depth"])
    ctree.links.new(rl.outputs["Vector"], vb.inputs["Speed"])
    ctree.links.new(vb.outputs["Image"], gout.inputs[0])
# Still sea at the surface: holdout plane so only what rises above it is drawn.
bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, SEA + float(os.environ.get("REEF_CUT", "2.2"))))
seaplane = bpy.context.active_object
seaplane.is_holdout = True
# Late in the fall the thrown water floods back over the sea as a wide sheet;
# the holdout rises with it so only the falling water and the reef wash stay.
z0 = seaplane.location.z
for frame, z in ((1, z0), (125, z0), (170, z0 + 2.6)):
    seaplane.location.z = z
    seaplane.keyframe_insert("location", index=2, frame=frame)

scene.frame_start = FIRST
scene.frame_end = LAST
scene.frame_step = STEP
bpy.ops.render.render(animation=True)
print("RENDERED", OUT)
