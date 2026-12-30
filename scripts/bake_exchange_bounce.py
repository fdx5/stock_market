"""Blender -b --factory-startup -P scripts/bake_exchange_bounce.py
Four independent diffuse indirect passes. Texel centres match hallLight.ts.
Use proxy reflectances so this bake does not need the raw photo library.
"""
import gzip
import re
import sys
from pathlib import Path
from math import cos, sin, tau
import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_exchange_atrium as hall

bpy.ops.wm.read_factory_settings(use_empty=True)
for key in re.findall(r'MAT\["(\w+)"\] =', Path(hall.__file__).read_text(encoding="utf8")):
    color = (.26, .25, .23)
    if key in ("stone", "plaster", "trav", "white", "artwall", "ceramic"):
        color = (.72, .68, .60)
    elif key in ("deck", "oak", "oakv", "brass"):
        color = (.46, .29, .14)
    elif key in ("walnut", "walnutv", "darkoak", "leather"):
        color = (.17, .08, .035)
    elif key in ("black", "bezel", "steel", "carpet", "darkmarble", "bronze"):
        color = (.05, .045, .04)
    hall.MAT[key] = hall._principled(key, color, .56)

for build in (hall.build_floor, hall.build_galleries, hall.build_columns, hall.build_roof,
              hall.build_tower, hall.build_counter, hall.build_desks, hall.build_monitors,
              hall.build_landscape, hall.build_stairs, hall.build_elevators):
    build()
# The shipped hall uses an opaque backing above the emissive sky. Let
# sunlight pass through its aperture just as the real-time shadow pass does.
for obj in hall.GROUPS["shell"]:
    if obj.name.startswith("Roof slab"):
        obj.data.materials[0] = hall.MAT["skylight"]
for group in ("shell", "ground", "fixtures", "emit", "water", "holo"):
    hall.join(group)
hall.setup_cycles()
scene = bpy.context.scene
scene.cycles.use_denoising = False
scene.cycles.samples = 128
for key in ("glass", "coreglass", "hologlass", "skywindow", "skylight"):
    nt = hall.MAT[key].node_tree
    nt.links.new(nt.nodes.new("ShaderNodeBsdfTransparent").outputs[0],
                 nt.nodes.get("Material Output").inputs[0])
nt = scene.world.node_tree
bg = nt.nodes["Background"]
nt.links.remove(bg.inputs["Color"].links[0])
bg.inputs["Color"].default_value = (.74, .84, 1., 1.)

n, layers = 96, 24
k, j, i = np.indices((layers, n, n), dtype=np.float32)
verts = np.stack(((i+.5)*54/n-27, 27-(j+.5)*54/n, (k+.5)*21/layers-.5), -1).reshape(-1, 3)
a = np.arange(len(verts)).reshape(k.shape)[:, :-1, :-1].flatten()
mesh = bpy.data.meshes.new("Irradiance probes")
mesh.from_pydata(verts.tolist(), [], np.stack((a, a+n, a+n+1, a+1), -1).tolist())
mesh.update()
probes = bpy.data.objects.new("Grid", mesh)
scene.collection.objects.link(probes)
probes.visible_diffuse = probes.visible_shadow = probes.visible_glossy = False
probes.data.materials.append(hall._principled("Receiver", (1, 1, 1), 1))
colors = mesh.color_attributes.new(name="Bounce", type="FLOAT_COLOR", domain="POINT")
mesh.color_attributes.active_color = colors
bpy.ops.object.select_all(action="DESELECT")
probes.select_set(True)
bpy.context.view_layer.objects.active = probes
lights = []


def lamp(kind, pos, power):
    data = bpy.data.lights.new(kind, kind)
    obj = bpy.data.objects.new(kind, data)
    scene.collection.objects.link(obj)
    obj.location = pos
    if kind == "SUN":
        obj.rotation_euler = (-Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        data.angle = .04
    else:
        data.shadow_soft_size = .62
    data.energy = power
    lights.append(data)


result = []
for mode in ("sky", "sunset", "cove", "core"):
    for data in lights:
        data.energy = 0
    bg.inputs["Strength"].default_value = {"sky": .48, "sunset": .09}.get(mode, 0.)
    if mode == "sky":
        lamp("SUN", (26, -19, 60), 4.8)
    elif mode == "sunset":
        lamp("SUN", (-50, -20, 25), 7.2)
    elif mode == "cove":
        for h in (3.96, 8.46, 12.96):
            for t in np.arange(24)*tau/24:
                lamp("POINT", (20*cos(t), 20*sin(t), h), 148)
    else:
        for h in (2., 6., 10., 14.):
            for t in np.arange(6)*tau/6:
                lamp("POINT", (3*cos(t), 3*sin(t), h), 270)
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"INDIRECT"}, target="VERTEX_COLORS")
    buf = np.empty((len(verts), 4), dtype=np.float32)
    colors.data.foreach_get("color", buf.ravel())
    flux = np.nan_to_num(buf[:, :3].mean(axis=1)).reshape(k.shape)
    scale = np.percentile(flux, 97)
    print(mode, "indirect", scale, flux.max(), flush=True)
    assert scale > 0
    flux = np.clip(flux / scale, 0, 1.6)
    for axis in (1, 2, 0, 1, 2):
        pad = np.pad(flux, [(int(i == axis),)*2 for i in range(3)], mode="edge")
        flux = .5*flux + .25*(np.take(pad, range(flux.shape[axis]), axis)
                             + np.take(pad, range(2, flux.shape[axis]+2), axis))
    result.append(np.clip(flux*211, 0, 255).astype(np.uint8))

path = hall.ROOT / "frontend/public/3d/exchange-floor/bounce-v1.bin"
path.write_bytes(gzip.compress(np.stack(result, -1).tobytes(), mtime=0))
print(path, path.stat().st_size)
