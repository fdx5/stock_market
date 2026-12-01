"""Offline foam-structure bake for Wave Zone -> seamless looping wave-foam.mp4.

  python fft_bake.py preview   # a few PNG frames for inspection (next to this script)
  python fft_bake.py video     # the full loop as wave-foam.mp4 (grayscale, tiles in x/y, loops in time)

What the video holds (v2, 2026-12-02): not finished foam but a foam *height* field H in 0..1.
The sea shader thresholds it with the foam amount the live waves call for, so
  much foam  -> a nearly solid sheet broken by a few holes,
  some foam  -> a lace of threads around bubbles of very different sizes,
  little foam-> torn threads and specks.
Structure comes from three bubble webs of different cell sizes (mixed differently patch by
patch), round holes with a power-law size spread, and a fine fizz. The structure is carried by
a real flow (Tessendorf orbital motion + a slow convergent surface current) using two
phase-shifted advected coordinate maps, so threads stretch into streaks and gather in lines
instead of sitting still as a fixed web.

Loops: every wave frequency is snapped to 2*pi/PERIOD, the coordinate maps reset every
PERIOD/3 s, and the foam memory is short, so the recorded period joins itself after warm-up.
"""
import math
import os
import subprocess
import sys

import imageio_ffmpeg
import numpy as np
import scipy.fft as sfft
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

OUT = os.path.dirname(os.path.abspath(__file__))
PREVIEW = os.environ.get("BAKE_PREVIEW_DIR", OUT)
N = 1024           # texels per tile
L = 64.0           # metres per tile
PERIOD = 12.0      # seconds per loop
FPS = 24
FRAMES = int(PERIOD * FPS)
RESET = PERIOD / 3  # coordinate-map life (s)
G = 9.81
WIND = np.array([0.18, 1.0]); WIND /= np.linalg.norm(WIND)
WIND_SPEED = 17.0
CHOP = 1.35
rng = np.random.default_rng(11)
F32 = np.float32


def ifft2(a):
    return sfft.ifft2(a, workers=-1)


# --- spectrum (periodic in space and time) -------------------------------------------------
k1 = 2 * np.pi * np.fft.fftfreq(N, d=L / N)
KX, KY = np.meshgrid(k1, k1)
K = np.hypot(KX, KY); K[0, 0] = 1e-6
Lw = WIND_SPEED ** 2 / G
cosw = (KX * WIND[0] + KY * WIND[1]) / K
phillips = np.exp(-1 / (K * Lw) ** 2) / K ** 4 * np.abs(cosw) ** 3.0
phillips *= np.where(cosw < 0, 0.12, 1.0)
phillips *= np.exp(-(K * 0.06) ** 2)
phillips[0, 0] = 0
h0 = (rng.normal(size=(N, N)) + 1j * rng.normal(size=(N, N))) * np.sqrt(2.2e-3 * phillips / 2)
h0m = np.conj(np.roll(np.flip(h0), 1, axis=(0, 1)))
w0 = 2 * np.pi / PERIOD
omega = np.round(np.sqrt(G * K) / w0) * w0
h0 *= N * N; h0m *= N * N


def _jac(ht):
    dxx = np.real(ifft2(KX * KX / K * ht)); dyy = np.real(ifft2(KY * KY / K * ht))
    dxy = np.real(ifft2(KX * KY / K * ht))
    return (1 + CHOP * dxx) * (1 + CHOP * dyy) - (CHOP * dxy) ** 2


lo, hi = 0.0, 50.0
for _ in range(26):
    mid = (lo + hi) / 2
    if np.percentile(_jac((h0 + h0m) * mid), 7) > 0.45:
        lo = mid
    else:
        hi = mid
h0 *= hi; h0m *= hi
print("amplitude scale", hi, flush=True)


def surface(t):
    e = np.exp(1j * omega * t)
    ht = h0 * e + h0m / e
    dt_ = 1j * omega * (h0 * e - h0m / e)
    jac = _jac(ht)
    vx = np.real(ifft2(-1j * KX / K * dt_)) * CHOP
    vy = np.real(ifft2(-1j * KY / K * dt_)) * CHOP
    return jac.astype(F32), vx.astype(F32), vy.astype(F32)


# --- tileable helpers -----------------------------------------------------------------------
YY, XX = np.mgrid[0:N, 0:N].astype(F32)
QUERY = np.c_[XX.ravel() + .5, YY.ravel() + .5]


def smooth_noise(sigma, seed):
    r = np.random.default_rng(seed)
    n = gaussian_filter(r.normal(size=(N, N)), sigma, mode="wrap")
    return ((n - n.mean()) / n.std()).astype(F32)


def worley_edge(points):
    tree = cKDTree(points % N, boxsize=N)
    d, _ = tree.query(QUERY, k=2, workers=-1)
    return (d[:, 1] - d[:, 0]).reshape(N, N).astype(F32), d[:, 0].reshape(N, N).astype(F32)


def varied_points(count, seed, patch):
    """Poisson-ish points whose density swings patch by patch (dense froth beside big bubbles)."""
    r = np.random.default_rng(seed)
    pts = r.random((count * 3, 2)) * N
    keep = r.random(count * 3) < np.clip(.35 + .5 * patch[pts[:, 1].astype(int) % N, pts[:, 0].astype(int) % N], .05, 1)
    return pts[keep][:count]


def warp(field, amount, seed):
    wx = smooth_noise(N / 48, seed) * amount
    wy = smooth_noise(N / 48, seed + 1) * amount
    return map_coordinates(field, [YY + wy, XX + wx], order=1, mode="grid-wrap").astype(F32)


def bubble_structure():
    """Static tileable foam height: webs of three bubble sizes, round holes, fizz. 0..1."""
    print("building bubble structure...", flush=True)
    mixA = smooth_noise(N / 14, 21)           # where big bubbles dominate
    mixB = smooth_noise(N / 22, 22)
    layers = []
    for cells, seed, width, patch in ((90, 1, .16, mixA), (520, 2, .13, mixB), (2600, 3, .11, -mixA)):
        edge, _ = worley_edge(varied_points(cells, seed, patch))
        size = N / math.sqrt(cells)
        edge = warp(edge, size * .38, seed + 40) / size
        layers.append(np.exp(-(edge / width) ** 2))
    wA = np.clip(.55 + .35 * mixA, 0, 1); wB = np.clip(.60 + .30 * mixB, 0, 1); wC = np.clip(.55 - .35 * mixA, 0, 1)
    web = np.maximum.reduce([layers[0] * wA, layers[1] * (.82 * wB + .10), layers[2] * (.70 * wC + .12)])
    # Body: foam is thick between bubbles; the cell interiors are the darker water windows.
    body = gaussian_filter(web, 3.0, mode="wrap")
    H = .62 * web + .48 * body / max(body.max(), 1e-6)

    # Round holes with a power-law size spread (a few big, many small).
    r = np.random.default_rng(7)
    holes = np.zeros((N, N), F32)
    n_holes = 2200
    centers = r.random((n_holes, 2)) * N
    radii = np.clip(1.6 * (1 - r.random(n_holes)) ** -0.55, 1.6, 22)
    tree = cKDTree(centers, boxsize=N)
    for rad_lo, rad_hi in ((1.6, 3), (3, 7), (7, 23)):
        sel = (radii >= rad_lo) & (radii < rad_hi)
        if not sel.any():
            continue
        sub = cKDTree(centers[sel], boxsize=N)
        d, i = sub.query(QUERY, k=1, workers=-1)
        rr = radii[sel][i]
        holes = np.maximum(holes, np.clip(1.25 - d / rr, 0, 1).reshape(N, N) ** 1.5)
    H = H * (1 - .70 * holes)

    # Fizz: tiny bright bubbles and torn thread ends.
    fizz = gaussian_filter(r.random((N, N)).astype(F32), .7, mode="wrap")
    fizz = (fizz - fizz.mean()) / fizz.std()
    H = H + .07 * fizz + .10 * smooth_noise(6, 31) * web
    H = (H - np.percentile(H, .5)) / (np.percentile(H, 99.7) - np.percentile(H, .5))
    return np.clip(H, 0, 1).astype(F32)


def surface_current():
    """Slow steady current (m/s): swirling curl part plus a convergent part that gathers foam in lines."""
    psi = smooth_noise(N / 10, 51)
    phi = smooth_noise(N / 18, 52)
    s = N / L
    gy, gx = np.gradient(psi)
    py, px = np.gradient(phi)
    cx = gy * s; cy = -gx * s
    cx *= .32 / np.abs(cx).mean() ; cy *= .32 / np.abs(cy).mean()
    # Convergence: flow down the gradient of phi gathers foam along its valleys.
    px *= .16 / np.abs(px).mean(); py *= .16 / np.abs(py).mean()
    return (cx - px).astype(F32), (cy - py).astype(F32)


def advect(field, ux, uy, dt):
    s = N / L
    return map_coordinates(field, [YY - uy * dt * s, XX - ux * dt * s], order=1, mode="grid-wrap").astype(F32)


def advect_map(mx, my, ux, uy, dt):
    """Semi-Lagrangian advection of an (unwrapped) coordinate map."""
    s = N / L
    sy, sx = YY - uy * dt * s, XX - ux * dt * s
    ox, oy = mx - XX, my - YY                     # offsets stay smooth and periodic
    ox = map_coordinates(ox, [sy, sx], order=1, mode="grid-wrap")
    oy = map_coordinates(oy, [sy, sx], order=1, mode="grid-wrap")
    return (sx + ox).astype(F32), (sy + oy).astype(F32)


def run(record):
    H0 = bubble_structure()
    if record == "preview":
        Image.fromarray((H0 * 255).astype(np.uint8)).save(f"{PREVIEW}/preview_structure.png")
    cx, cy = surface_current()
    dt = 1.0 / FPS
    life = int(RESET * FPS)
    maps = [(XX.copy(), YY.copy()), (XX.copy(), YY.copy())]
    cover = np.zeros((N, N), F32)
    frames = []
    total = FRAMES * 2
    for i in range(total):
        t = (i % FRAMES) * dt
        jac, vx, vy = surface(t)
        ux = vx * .30 + cx
        uy = vy * .30 + cy
        for m in range(2):
            age = (i + m * life // 2) % life
            if age == 0:
                maps[m] = (XX.copy(), YY.copy())
            else:
                maps[m] = advect_map(*maps[m], ux, uy, dt)
        # Where the swell folds the foam is renewed; it lingers ~2 s and rides the current.
        src = np.clip((0.46 - jac) * 2.6, 0, 1)
        cover = np.maximum(advect(cover, ux, uy, dt) * 0.978, src)
        if i < FRAMES:
            continue
        # Two phase-shifted samples of the bubble structure, cross-faded (weights hit 0 at resets).
        parts = []
        weights = []
        for m in range(2):
            age = (i + m * life // 2) % life
            weights.append(1 - abs(2 * age / life - 1))
            mx, my = maps[m]
            parts.append(map_coordinates(H0, [my, mx], order=1, mode="grid-wrap"))
        wsum = weights[0] + weights[1]
        Hs = (parts[0] * weights[0] + parts[1] * weights[1]) / wsum
        # Contrast lost in the cross-fade is restored around the mean.
        Hs = np.clip(.5 + (Hs - .5) * (1 + .5 * (1 - abs(weights[0] - weights[1]) / wsum)), 0, 1)
        # Freshly folded water carries extra froth; old foam thins out.
        soft = gaussian_filter(cover, 2.0, mode="wrap")
        out = np.clip(Hs * (.80 + .30 * soft) + .10 * soft, 0, 1)
        frames.append(out.astype(F32))
        if record == "preview" and len(frames) in (1, 60, 140):
            Image.fromarray((out * 255).astype(np.uint8)).save(f"{PREVIEW}/preview_{len(frames):03d}.png")
        if record == "preview" and len(frames) >= 140:
            return frames
        if i % 48 == 0:
            print(f"frame {i}/{total} mean {out.mean():.3f}", flush=True)
    return frames


def write_video(frames, path):
    exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [exe, "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{N}x{N}", "-r", str(FPS), "-i", "-",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "slow", "-crf", "24",
           "-g", str(FPS * 2), "-movflags", "+faststart", "-an", path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for f in frames:
        p.stdin.write((f * 255).astype(np.uint8).tobytes())
    p.stdin.close(); p.wait()


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "preview"
    frames = run(mode)
    if mode == "video":
        dst = os.path.join(OUT, "..", "..", "public", "3d", "wave-zone", "wave-foam.mp4")
        write_video(frames, dst)
        print("VIDEO", os.path.getsize(dst))
    print("DONE")
