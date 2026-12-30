"""Synthesize a seamless 8K stone scan equivalent and a matching linear
slope/roughness map from periodic scalar fields. No input photographs.
Python 3, NumPy, opencv-python. Run from the repository root.
"""
from pathlib import Path

import cv2
import numpy as np

SIZE = 8192
OUT = Path(__file__).resolve().parents[1] / 'frontend/public/3d/exchange-floor/atelier'
rng = np.random.default_rng(83124)
axis = np.arange(SIZE, dtype=np.float32) / SIZE
u, v = axis[None, :], axis[:, None]


def field(nx, ny, x=u, y=v):
    cells = rng.standard_normal((ny, nx), dtype=np.float32)
    result = np.empty((SIZE, SIZE), dtype=np.float32)
    for i in range(0, SIZE, 256):
        a, b = np.broadcast_arrays(x if x.shape[0] == 1 else x[i:i+256], y[i:i+256])
        cv2.remap(cells, a*nx, b*ny, cv2.INTER_CUBIC, dst=result[i:i+256], borderMode=cv2.BORDER_WRAP)
    return result


def ridges(dist, width):
    return np.exp(-np.abs(dist) / width)


def save(name, r, g, b, quality):
    pixels = np.empty((SIZE, SIZE, 3), dtype=np.uint8)
    for i, plane in enumerate((b, g, r)):
        pixels[:, :, i] = np.clip(plane, 0, 255)
    if name.startswith("honing"):
        pixels = cv2.resize(pixels, (4096, 4096), interpolation=cv2.INTER_AREA)
    path = OUT / (name+'.webp')
    assert cv2.imwrite(str(path), pixels, [cv2.IMWRITE_WEBP_QUALITY, quality])
    print(path.name, path.stat().st_size)


# Tilted strata, displaced at scales from metres to mineral-sized fissures.
dx = np.zeros((SIZE, SIZE), np.float32)
dy = np.zeros_like(dx)
for freq, amplitude in [(4,.038),(11,.013),(29,.005),(68,.0021),(166,.00086),(433,.00033),(1024,.00013)]:
    dx += field(freq, freq) * amplitude
    dy += field(freq, freq) * amplitude

s = u + dx
t = v + dy
body = field(4, 7, s, t)
clouds = .65*body + .26*field(17, 23, s, t) + .13*field(45, 68, s, t) + .08*field(188, 230, s, t)
# Each zero contour yields a fracture. A correlated daughter contour starts
# alongside it then diverges. Soft gating keeps quiet areas between seams.
fault = field(4, 6, s, s+t) + .17*field(8, 12, s, t)
fine = field(23, 31, s, t)
density = np.clip(.44 + .45*field(7, 9, s, t), .06, 1)
width = np.clip(.013 + .009*clouds + .006*fine, .003, .034)
main = ridges(fault, width) * density
mist = ridges(fault, .117) * density
fork = ridges(fault + .125*field(8, 11, s, t) + fine*.016, .008)*density
trace = ridges(field(10, 15, s, t-s), .015)*np.clip(mist*1.6+.18*clouds,0,1)
patina = ridges(fault + .045 + .028*fine, .016) * np.clip(field(6, 8), 0, 1)
crystals = rng.standard_normal(dx.shape, dtype=np.float32)
# Thin shear fractures terminate at the edge of mineral inclusions.
shear = field(9, 16, s, t+s+s) + .03*field(65, 72, s, t)
splits = ridges(shear, .009) * np.clip(.23 + .62*field(9, 8, s, t) - mist, 0, 1)
silt = ridges(fault - .034 + .017*fine, .007) * density
quartz = 233 - 72*splits - 44*silt + 6.2*clouds + 1.5*crystals - 41*mist - 99*main - 66*fork - 62*trace
save("calcite-8k-v2", quartz+3-30*patina, quartz-57*patina, quartz-6-87*patina+9*mist, 94)
# The cut is honed flat. Keep the mineral relief shallow and use roughness
# for most of the contrast in a grazing reflection.
height = -.20*splits - .12*silt + .22*clouds - .32*main - .15*fork + .022*crystals - .13*trace
rough = 92 + 42*splits + 38*silt + 10*field(14, 94, s, t) + 16*clouds + 52*mist + 61*main + 36*trace + 6*crystals
save("honing-4k-v2", 128+154*(np.roll(height,1,1)-np.roll(height,-1,1)),
     128+154*(np.roll(height,1,0)-np.roll(height,-1,0)), rough, 90)
