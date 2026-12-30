"""Bake spatial weights for the exchange's indirect lighting (Python + NumPy, SciPy, Numba).
Axes in storage order are Y, Z, X. R skylight, G local warm light,
B visibility, A spill from the trading screens. All values are linear.
"""
import gzip
import json
from pathlib import Path

import numpy as np
from numba import njit, prange
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parents[1] / "frontend"
FLOOR = json.loads((ROOT / "src/exchange/layout.json").read_text(encoding="utf8"))
OUT = ROOT / "public/3d/exchange-floor/hall-light-v2.bin"
N, H = 192, 72
axis = (np.arange(N, dtype=np.float32) + .5) * (54 / N) - 27
x, z = np.meshgrid(axis, axis)
r = np.hypot(x, z)
angle = np.degrees(np.arctan2(x, z))
grid = np.zeros((H, N, N, 4), dtype=np.uint8)


def spot(dist2, scale):
    # Diffuse bounce from a small area emitter with a soft edge.
    return 1 / (1 + dist2 / (scale * scale)) ** 2


def arc(t, period=360):
    return r * np.radians((angle - t + period/2) % period - period/2)


def disk(t, radius, repeat=360):
    return (r-radius)**2 + arc(t, repeat)**2


def ramp(v):
    f = np.clip(v, 0, 1)
    return f*f*(3-2*f)


pier = disk(15, FLOOR["radii"]["column"], 30)
can = disk(3.75, 23.5, 7.5)
pendant = disk(0, 24.86, 30)
museum = []
for level in range(4):
    wash = np.zeros_like(x)
    reveals = np.zeros_like(x)
    for wall in FLOOR["artWalls"]:
        if wall["level"] == level:
            wash += spot(disk(wall["t"], 26.05), 1.6)
            for side in (-1, 1):
                reveals += spot(disk(wall["t"] + side*3.79, 25.87), .73)
    for t in ([120, 240] if not level else [0, 120, 240]):
        for side in (-1, 1):
            reveals += spot(disk(t+side*4.55, 26.21), .92)
    museum.append((wash, reveals))

screen = np.zeros_like(x)
for seat in FLOOR["seats"]:
    screen += spot(disk(seat["t"], seat["r"]+.39), .51)
banks = np.zeros_like(x)
for desk in FLOOR["desks"]:
    dt = np.maximum(0, np.abs(arc((desk["a0"]+desk["a1"])*.5)) -
                    r*np.radians((desk["a1"]-desk["a0"])*.5))
    banks += spot((r-desk["r"]-.39)**2 + dt*dt, .85)

for j in range(H):
    y = (j+.5) * 21/H - .5
    # The balcony slabs intercept the oculus. Glazing restores cool side fill
    # at the perimeter, except inside the deep alcoves and under the spandrel.
    edge = ramp((r-19.7)/3.6)
    sky = (1-.78*edge) * (.78+.22*ramp((y-1)/14)) * (.77+.23*ramp((r-2)/5))
    warm = .27*spot(pier, 1.35)
    vis = 1-.36*spot(pier, .95)
    for k, floor in enumerate([0, *FLOOR["levels"]]):
        ceiling = (FLOOR["levels"]+[19.56])[k]-.52
        if not floor-.55 < y < ceiling+.53:
            continue
        h = y-floor
        span = ceiling-floor
        opening = ramp((h+.36)/1.8)*ramp((span+.3-h)/1.4)
        wash, reveals = museum[k]
        sky += .89*opening*edge*ramp((r-21.3)/5.2)*(1-.92*np.minimum(1,wash))
        warm += reveals * (.32+.71*spot((h-1.8)**2,1.34))
        warm += wash * (.26+.36*spot((h-2.2)**2,1.68))
        warm += .48*spot(pendant, 1.52) + .34*spot(can, 1.15)
        warm += .42*spot((r-22.1)**2+(y-ceiling+.48)**2, .78)
        vis *= 1-.33*edge*spot((r-26.42)**2+min(h*h,(y-ceiling)**2),.84)
    for sofa in FLOOR["sofas"]:
        dy = y-sofa["y"]
        if abs(dy) < .55:
            dx = np.maximum(0,np.abs(arc(sofa["t"])) - 1.25)
            dz = np.maximum(0,np.abs(r-25.53) - .32)
            vis *= 1-.76*spot(dx*dx+dz*dz+dy*dy,.46)
    warm += .44*spot((r-5.26)**2 + (y-.14)**2,.52)
    warm += .38*spot((r-8.82)**2 + (y-16.8)**2,2.2)
    warm += .71*spot((r-21.75)**2+(y-18.75)**2,1.27)
    warm += .38*spot((r-5.3)**2+(y-18.98)**2,1.34)
    warm += .19*banks*spot((y-.47)**2,.54)
    vis *= 1-.43*banks*spot((y-.27)**2,.6)
    vis *= 1-.23*spot((r-2.84)**2 + (y-.14)**2,.72)
    cool = .68*screen*spot((y-1.04)**2,.79)
    cool += .46*spot((r-2.38)**2, 2.53)
    for ring in FLOOR["tower"]["rings"]:
        cool += .35*spot((r-ring["r"])**2 + (y-ring["y"])**2,1.53)
    raw = np.stack((sky, warm, vis, cool), axis=-1)
    raw[r>26.96] = 0
    grid[j] = np.rint(np.clip(raw, 0, 1)*255)

# Form a coarse proxy of the fixed opaque surfaces. Values are diffuse
# reflectance, not opacity. The glass roof and railings transmit light.

rho = np.zeros((H, N, N), dtype=np.float32)
for j in range(H):
    y = (j+.5)*21/H - .5
    plane = rho[j]
    if y < .04:
        plane[:] = np.where(banks > .08, .13, .66)
    if y < .78:
        plane[banks > .57] = .21
        plane[(r>4.76) & (r<5.25)] = .32
    if y < 16.4:
        plane[pier < .37] = .51
    for floor in FLOOR["levels"]:
        if floor-.47 < y < floor+.03:
            plane[r>21.8] = .59 if y>floor-.28 else .34
    for ring in FLOOR["tower"]["rings"]:
        if abs(y-ring["y"]) < ring["h"]/2+.08:
            plane[np.abs(r-ring["r"]) < .24] = .12
    if y>19.07:
        plane[(r>21.5) | (r<6.57)] = .32
    plane[r>26.42] = .23
    plane[r>26.9] = 0

# A Fibonacci sphere distributes directions uniformly in solid angle. The
# first opaque hit stops each ray, so balconies do not bleed light through
# the ceiling. Average over directions, then diffuse the return a second time.
def paths(count=40, steps=32):
    i = np.arange(count)
    h = (i+.5)*2/count-1
    a = i*2.3999632297
    w = np.sqrt(1-h*h)
    rays = np.stack((h*H/21, w*np.cos(a)*N/54, w*np.sin(a)*N/54), axis=-1)
    return np.rint(rays[:,None,:]*np.arange(1,steps+1)[None,:,None]*.275).astype(np.int32)


@njit(parallel=True)
def gather(energy, albedo, rays):
    result = np.zeros_like(energy)
    for y in prange(H):
        for z in range(N):
            for x in range(N):
                if (z-N/2)**2 + (x-N/2)**2 >= (N/2)**2:
                    continue
                for k in range(rays.shape[0]):
                    for j in range(rays.shape[1]):
                        yy = y+rays[k,j,0]
                        zz = z+rays[k,j,1]
                        xx = x+rays[k,j,2]
                        if yy<0 or yy>=H or zz<0 or zz>=N or xx<0 or xx>=N:
                            break
                        hit = albedo[yy,zz,xx]
                        if hit > 0:
                            for c in range(3):
                                result[y,z,x,c] += hit*energy[yy,zz,xx,c]/rays.shape[0]
                            break
    return result


direct = grid[:,:,:, [0,1,3]].astype(np.float32)
rays = paths()
first = gather(direct, rho, rays)
second = gather(first, rho, rays)
# Preserve sharp local lights, smooth only the low-frequency indirect field.
bounce = gaussian_filter(first+second, sigma=(1.1,1.2,1.2,0))
total = direct * np.array([.86,.94,.95]) + bounce*.83
total[:,r>26.96] = 0
grid[:,:,:, [0,1,3]] = np.clip(np.rint(total), 0, 255).astype(np.uint8)

OUT.write_bytes(gzip.compress(grid.tobytes(), compresslevel=7, mtime=0))
print(OUT.name, grid.shape, OUT.stat().st_size)
