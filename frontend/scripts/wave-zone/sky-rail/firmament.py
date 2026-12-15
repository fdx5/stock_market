"""Bake periodic WebGL textures for Sky Rail. Run with numpy and opencv-python."""
from pathlib import Path
import cv2
import numpy as np

OUTPUT = Path(__file__).resolve().parents[3] / "public/3d/wave-zone/rail"
TAU = 2 * np.pi


def field(x, y, seed, nx, ny, octaves=7, decay=.55):
    rng = np.random.default_rng(seed)
    result = np.zeros_like(x)
    for i in range(octaves):
        grid = rng.standard_normal((ny, nx), dtype=np.float32)
        result += decay**i * cv2.remap(grid, x * nx, y * ny, cv2.INTER_CUBIC,
                                      borderMode=cv2.BORDER_WRAP)
        nx *= 2
        ny *= 2
    return result


def shoal(x, y):
    """Filaments of luminous dust in a tidal stream, interrupted by extinction lanes."""
    u = x + .025 * field(x, y, 43, 8, 5)
    v = y + .09 * np.sin(TAU * (x * 3 + .2)) + .055 * field(x, y, 11, 9, 6)
    dust = field(u, v, 1, 12, 8, 8, .67)
    lace = field(x + .01 * dust, v, 37, 42, 15, 6, .68)
    spine = v - .52 + .028 * dust
    filament = np.exp(-abs(spine) * 14)
    foam = np.exp(-abs(spine - .024 * lace) * 38)
    extinction = 1 - .96 * np.exp(-abs(spine + .05 + .012 * lace) * 52)
    glow = (.15 + .85 * np.exp(-abs(spine) * 4)) * np.exp(.32 * lace + .26 * dust)
    heat = .5 + .5 * np.sin(x * TAU * 5 + dust * .45 + 3 * v)
    gold = (filament + .68 * foam) * extinction * glow
    blue = glow * (.12 + .7 * filament) * extinction
    return [gold * (.88 + .75 * heat) + .12 * blue,
            gold * (.46 + .44 * heat) + blue * .42,
            gold * (.38 + .22 * heat) + blue * (1.7 - heat)]


def nacre(x, y):
    """Zonal winds wrap turbulence around three elliptical storm eyes."""
    u = x + .008 * field(x, y, 80, 15, 8)
    v = y + .012 * field(x, y, 55, 18, 9)
    for cx, cy, radius in [(.57, .43, .102), (.36, .68, .064), (.75, .26, .048)]:
        dx, dy = (u - cx + .5) % 1 - .5, v - cy
        r = np.hypot(dx, dy) / radius
        a = 6 * np.exp(-r * r)
        u, v = u + dx * (np.cos(a) - 1) - dy * np.sin(a), v + dx * np.sin(a) + dy * (np.cos(a) - 1)
    v += .005 * field(u, v, 74, 28, 19)
    silk = field(u, v, 60, 9, 110, 5, .64)
    flow = .5 + .21 * field(u, v, 17, 4, 23, 6) + .07 * silk
    light = np.clip(flow, .05, 1)
    return [.08 + .95 * light, .055 + .63 * light**1.6, .20 + .36 * light + .05 * silk]


for name, fn in [("shoal", shoal), ("nacre", nacre)]:
    for width in (2048, 1024):
        height = width // 2
        y, x = np.indices((height, width), dtype=np.float32)
        rgb = np.stack(fn((x + .5) / width, (y + .5) / height), axis=-1)
        # Square-root encoding with headroom for the bright dust ridges.
        packed = np.uint8(255 * np.sqrt(np.clip(rgb / (4 if name == "shoal" else 1), 0, 1)))
        path = OUTPUT / f"{name}-{width}.webp"
        assert cv2.imwrite(str(path), packed[:, :, ::-1], [cv2.IMWRITE_WEBP_QUALITY, 93])
        print(path.name, path.stat().st_size)
