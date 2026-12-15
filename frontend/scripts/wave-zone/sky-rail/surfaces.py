"""Packs four CC0 Poly Haven scans (2K jpgs fetched beforehand into argv[1]) into grey sheets: normal x, normal y,
albedo luminance, height, stacked. Grey keeps the normals free of chroma subsampling. 2048 for desktops, 1024 for phones."""
import sys, pathlib
import numpy as np
from PIL import Image
src = pathlib.Path(sys.argv[1]); out = pathlib.Path(__file__).resolve().parents[3] / 'public/3d/wave-zone/rail'
total = 0
for name, key in (('cliff', 'marble_cliff_05'), ('slabs', 'aerial_rocks_02'), ('rock', 'rock_face_03'), ('snow', 'snow_02')):
    load = lambda m, mode: np.asarray(Image.open(src / f'{key}_{m}.jpg').convert(mode)).astype(np.float32) / 255
    nor, diff, disp, arm = load('nor', 'RGB'), load('diff', 'RGB'), load('disp', 'L'), load('ao', 'RGB')
    # Rock shows up brighter and bluer than the moss around it on the aerial slabs.
    lum = diff @ np.array([.35, .30, .35]) if key != 'aerial_rocks_02' else np.clip(diff @ np.array([.1, -.35, 1.5]) + .12, 0, 1)
    lum = lum * (.45 + .55 * arm[..., 0])
    lo, hi = np.percentile(lum, [1, 99]); lum = np.clip((lum - lo) / (hi - lo), 0, 1)
    lo, hi = np.percentile(disp, [.5, 99.5]); disp = np.clip((disp - lo) / (hi - lo), 0, 1)
    sheet = Image.fromarray((np.vstack([nor[..., 0], nor[..., 1], lum, disp]) * 255 + .5).astype(np.uint8))
    for size, q in ((2048, 80), (1024, 82))[key not in ('marble_cliff_05', 'aerial_rocks_02'):]:
        f = out / f'surface-{name}-{size}.webp'
        (sheet if size == 2048 else sheet.resize((1024, 4096), Image.LANCZOS)).convert('RGB').save(f, quality=q, method=6)
        total += f.stat().st_size; print(f.name, f.stat().st_size)
print('total', total)
