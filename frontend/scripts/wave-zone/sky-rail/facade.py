"""Bakes the residence's photographed finishes (CC0 scans from Poly Haven) into two layered sheets.

python facade.py <polyhaven dir>  ->  public/3d/wave-zone/rail/facade-{color,detail}-{2048,1024}.webp
color: RGB albedo (sRGB) with the scan's occlusion in it.   detail: RG normal (OpenGL), B roughness.
Layers, top to bottom: limestone, dark marble, walnut, bronze (roughness/normal only), board-formed concrete."""
import sys, pathlib
import numpy as np
from PIL import Image
src = pathlib.Path(sys.argv[1]); out = pathlib.Path(__file__).resolve().parents[3] / 'public/3d/wave-zone/rail'
layers = ['marble_01', 'grey_cartago_03', 'american_walnut_veneer', 'metal_plate_02', 'concrete_wall_008']
def load(name, kind, size, mode='RGB'):
    return np.asarray(Image.open(src / f'{name}_{kind}.jpg').convert(mode).resize((size, size), Image.LANCZOS), dtype=np.float32) / 255
for size in (2048, 1024):
    color, detail = [], []
    for name in layers:
        albedo = load(name, 'diff', size); rough = load(name, 'rough', size, 'L'); ao = load(name, 'ao', size, 'L'); nor = load(name, 'nor', size)
        if name == 'metal_plate_02':
            # Keep the plate's wear as brightness only: the shader tints it bronze.
            l = albedo @ np.array([.299, .587, .114], np.float32); l = .5 + (l - l.mean()) * .55; albedo = np.repeat(l[..., None], 3, 2)
            rough = .30 + (rough - rough.mean()) * .45
        color.append(albedo * (.35 + .65 * ao[..., None])); detail.append(np.dstack([nor[..., 0], nor[..., 1], np.clip(rough, 0, 1)]))
    for kind, data, q in (('color', color, 82), ('detail', detail, 78)):
        a = np.concatenate(data, 0); sheet = Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA' if a.shape[2] == 4 else 'RGB')
        path = out / f'facade-{kind}-{size}.webp'; sheet.save(path, quality=q, method=6, alpha_quality=90, exact=True); print(path.name, path.stat().st_size)
