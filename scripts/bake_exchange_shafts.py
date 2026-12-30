"""Blender -b --factory-startup -P scripts/bake_exchange_shafts.py

Measure direct visibility of the two solar keys in the atrium air. The
indirect surface response lives in bounce-v1.bin and is baked separately.
Output is interleaved RG8, ordered Y, Z, X like the other lighting volumes.
"""
import gzip
import re
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_exchange_atrium as hall

bpy.ops.wm.read_factory_settings(use_empty=True)
for name in re.findall(r'MAT\["(\w+)"\] =', Path(hall.__file__).read_text(encoding="utf8")):
    hall.MAT[name] = bpy.data.materials.new(name)
for build in (hall.build_floor, hall.build_galleries, hall.build_columns, hall.build_roof,
              hall.build_tower, hall.build_counter, hall.build_desks, hall.build_monitors,
              hall.build_landscape, hall.build_stairs):
    build()

# Open the skylight backing. The perimeter glass is transparent to the
# exterior key, but window frames, guard rails and mullions cast shadows.
transparent = {"glass", "coreglass", "hologlass", "skylight", "skywindow", "water"}
hall.GROUPS["casters"] = [
    ob for group in ("shell", "fixtures", "ground") for ob in hall.GROUPS[group]
    if ob.type == "MESH" and not ob.name.startswith("Roof slab")
    and ob.data.materials[0].name not in transparent
]
casters = hall.join("casters")
bm = bmesh.new()
bm.from_mesh(casters.data)
bm.transform(casters.matrix_world)
tree = BVHTree.FromBMesh(bm)
print("Shadow triangles", len(bm.faces), flush=True)
bm.free()
n, layers = 144, 56
axis = (np.arange(n) + .5)*54/n - 27
cells = [(i, j, x, -z) for i, x in enumerate(axis) for j, z in enumerate(axis)
         if x*x + z*z < 26.6**2]
sun = [Vector((26, -19, 60)).normalized(), Vector((-50, -20, 25)).normalized()]
visibility = np.zeros((layers, n, n, 2), dtype=np.float32)
offsets = [Vector(p)*.1875 for p in ((-.58, .46, .57), (.55, -.54, .41),
                                     (-.38, -.49, -.54), (.41, .57, -.47))]
for k in range(layers):
    y = (k+.5)*21/layers - .5
    for i, j, x, b in cells:
        origin = Vector((x, b, y))
        for c, direction in enumerate(sun):
            hits = sum(tree.ray_cast(origin + offset, direction, 85)[0] is None for offset in offsets)
            visibility[k, j, i, c] = hits * .25
    if k % 8 == 0:
        print("Layer", k, "mean", visibility[k].mean(axis=(0, 1)), flush=True)

# Prefilter the discrete probes before hardware trilinear sampling.
for axis in range(3):
    visibility = (.56*visibility + .22*np.roll(visibility, 1, axis)
                  + .22*np.roll(visibility, -1, axis))
assert np.all(visibility.mean(axis=(0, 1, 2)) > .02)
out = hall.ROOT / "frontend/public/3d/exchange-floor/shafts-v1.bin"
out.write_bytes(gzip.compress(np.rint(visibility * 255).astype(np.uint8).tobytes(), mtime=0))
print(out, out.stat().st_size)
