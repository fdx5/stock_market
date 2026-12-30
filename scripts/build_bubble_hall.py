"""Export the polished glass shell and three lens resolutions for /market-bubbles.
Blender 5.2 -b --factory-startup --python-exit-code 1 -P scripts/build_bubble_hall.py
"""
from pathlib import Path
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
out = Path(__file__).resolve().parents[1]/"frontend/public/3d/bubbles/lenses-v2.glb"
out.parent.mkdir(parents=True, exist_ok=True)

# Nearly uniform triangles let contact patches roll over the poles without
# pinching. The inspection lens has four times the standard triangle count.
for name, level in [("LensMacro", 6), ("Lens", 5), ("LensTouch", 4)]:
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=level, radius=1, calc_uvs=False)
    obj = bpy.context.object
    obj.name = name
    for face in obj.data.polygons:
        face.use_smooth = True

bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_yup=True,
                          export_normals=True, export_materials="NONE",
                          export_meshopt_compression_enable=True)
print("Lenses", out, out.stat().st_size)

# Separate shell so the front and rear optical passes share the exact same
# polished profile. The vertex shader preserves the radius on non-square screens.
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=2)
obj = bpy.context.object
obj.name = "Crystal"
edge = obj.modifiers.new("Polished edge", "BEVEL")
edge.width, edge.segments, edge.profile = .04, 16, .5
bpy.ops.object.modifier_apply(modifier=edge.name)
for face in obj.data.polygons:
    face.use_smooth = True
normals = []
for v in obj.data.vertices:
    nearest = Vector(max(-.96, min(.96, a)) for a in v.co)
    normals.append((v.co - nearest).normalized())
obj.data.normals_split_custom_set_from_vertices(normals)
out = out.with_name("crystal-v1.glb")
bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_yup=True,
                          export_normals=True, export_materials="NONE",
                          export_meshopt_compression_enable=True)
print("Crystal", out, out.stat().st_size)
