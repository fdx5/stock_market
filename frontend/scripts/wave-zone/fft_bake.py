"""Offline Tessendorf FFT ocean -> seamless looping lace-foam texture for Wave Zone.

  python fft_bake.py preview   # a few PNG frames for inspection
  python fft_bake.py video     # the full loop as wave-foam.mp4 (grayscale, tiles in x/y, loops in time)

Why offline: foam that lingers, drifts and tears into lace needs memory of previous frames;
the browser only samples the finished loop.

- Space: the FFT grid is periodic, so the texture tiles with no seam.
- Time: every wave frequency is snapped to a multiple of 2*pi/PERIOD, so the surface repeats
  exactly; the foam state is run for one warm-up period first, and its memory (decay) is short
  enough that the recorded period joins itself.
"""
import math
import os
import subprocess
import sys

import imageio_ffmpeg
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, gaussian_filter

OUT = os.path.dirname(os.path.abspath(__file__))
N = 768            # texels per tile
L = 64.0           # metres per tile
PERIOD = 12.0      # seconds per loop
FPS = 24
FRAMES = int(PERIOD * FPS)
G = 9.81
WIND = np.array([0.18, 1.0]); WIND /= np.linalg.norm(WIND)
WIND_SPEED = 17.0
CHOP = 1.35
rng = np.random.default_rng(11)

# --- spectrum ------------------------------------------------------------------------------
k1 = 2 * np.pi * np.fft.fftfreq(N, d=L / N)
KX, KY = np.meshgrid(k1, k1)
K = np.hypot(KX, KY); K[0, 0] = 1e-6
Lw = WIND_SPEED ** 2 / G
cosw = (KX * WIND[0] + KY * WIND[1]) / K
phillips = np.exp(-1 / (K * Lw) ** 2) / K ** 4 * np.abs(cosw) ** 3.0
phillips *= np.where(cosw < 0, 0.12, 1.0)          # mostly waves running shoreward
phillips *= np.exp(-(K * 0.06) ** 2)                # trim sub-texel ripples
phillips[0, 0] = 0
A = 2.2e-3
h0 = (rng.normal(size=(N, N)) + 1j * rng.normal(size=(N, N))) * np.sqrt(A * phillips / 2)
h0m = np.conj(np.roll(np.flip(h0), 1, axis=(0, 1)))  # h0(-k)
w0 = 2 * np.pi / PERIOD
omega = np.round(np.sqrt(G * K) / w0) * w0          # time-periodic dispersion


def _jac_at(scale, t=0.0):
    ht = (h0 * np.exp(1j * omega * t) + h0m * np.exp(-1j * omega * t)) * scale
    dxx = np.real(np.fft.ifft2(KX * KX / K * ht)); dyy = np.real(np.fft.ifft2(KY * KY / K * ht))
    dxy = np.real(np.fft.ifft2(KX * KY / K * ht))
    return (1 + CHOP * dxx) * (1 + CHOP * dyy) - (CHOP * dxy) ** 2


# Calibrate the amplitude so about 7% of the surface folds (breaks) at any moment.
h0 *= N * N; h0m *= N * N   # numpy's ifft2 divides by N*N; Tessendorf sums without it
lo, hi = 0.0, 50.0
for _ in range(30):
    mid = (lo + hi) / 2
    if np.percentile(_jac_at(mid), 7) > 0.45:
        lo = mid
    else:
        hi = mid
h0 *= hi; h0m *= hi
print("amplitude scale", hi, flush=True)


def surface(t):
    ht = h0 * np.exp(1j * omega * t) + h0m * np.exp(-1j * omega * t)
    ikx, iky = 1j * KX, 1j * KY
    h = np.real(np.fft.ifft2(ht))
    dx = np.real(np.fft.ifft2(-1j * KX / K * ht))
    dy = np.real(np.fft.ifft2(-1j * KY / K * ht))
    dxx = np.real(np.fft.ifft2(KX * KX / K * ht))
    dyy = np.real(np.fft.ifft2(KY * KY / K * ht))
    dxy = np.real(np.fft.ifft2(KX * KY / K * ht))
    jac = (1 + CHOP * dxx) * (1 + CHOP * dyy) - (CHOP * dxy) ** 2
    vx = np.real(np.fft.ifft2(-1j * KX / K * 1j * omega * (h0 * np.exp(1j * omega * t) - h0m * np.exp(-1j * omega * t))))
    vy = np.real(np.fft.ifft2(-1j * KY / K * 1j * omega * (h0 * np.exp(1j * omega * t) - h0m * np.exp(-1j * omega * t))))
    sx = np.real(np.fft.ifft2(ikx * ht)); sy = np.real(np.fft.ifft2(iky * ht))
    return h, jac, CHOP * vx, CHOP * vy, sx, sy


# --- tileable cell web for the lace ---------------------------------------------------------
def cell_web(cells, seed, n=N):
    from scipy.spatial import cKDTree
    r = np.random.default_rng(seed)
    pts = r.random((cells, 2)) * n
    tree = cKDTree(pts, boxsize=n)          # periodic: the web tiles with the ocean
    yy, xx = np.mgrid[0:n, 0:n]
    d, _ = tree.query(np.c_[xx.ravel() + .5, yy.ravel() + .5] % n, k=2)
    edge = (d[:, 1] - d[:, 0]).reshape(n, n)  # 0 on cell borders
    return np.exp(-(edge / (n / cells ** .5 * 0.11)) ** 2).astype(np.float32)


def advect(field, vx, vy, dt):
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    s = N / L
    return map_coordinates(field, [yy - vy * dt * s, xx - vx * dt * s], order=1, mode="wrap")


def surface_disp(t):
    ht = h0 * np.exp(1j * omega * t) + h0m * np.exp(-1j * omega * t)
    dx = np.real(np.fft.ifft2(-1j * KX / K * ht)) * CHOP
    dy = np.real(np.fft.ifft2(-1j * KY / K * ht)) * CHOP
    return dx, dy


def cell_edges(cells, seed):
    """Periodic distance to the nearest cell border, normalised to the cell size (0 on borders)."""
    from scipy.spatial import cKDTree
    r = np.random.default_rng(seed)
    pts = r.random((cells, 2)) * N
    tree = cKDTree(pts, boxsize=N)
    yy, xx = np.mgrid[0:N, 0:N]
    d, _ = tree.query(np.c_[xx.ravel() + .5, yy.ravel() + .5] % N, k=2)
    edge = (d[:, 1] - d[:, 0]).reshape(N, N) / (N / cells ** .5)
    return edge.astype(np.float32)


def run(record):
    print("building cell fields...", flush=True)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)

    def curl(field, amount, seed):
        # Bend the straight cell borders into organic, marbled curves (periodic warp).
        r = np.random.default_rng(seed)
        wx = gaussian_filter(r.normal(size=(N, N)), N / 40, mode="wrap")
        wy = gaussian_filter(r.normal(size=(N, N)), N / 40, mode="wrap")
        wx *= amount / wx.std(); wy *= amount / wy.std()
        return map_coordinates(field, [yy + wy, xx + wx], order=1, mode="grid-wrap").astype(np.float32)

    coarse = curl(cell_edges(70, 1), N / 70 ** .5 * .30, 5)     # big foam cells
    fine = curl(cell_edges(420, 2), N / 420 ** .5 * .45, 6)     # bubble web inside them
    s = N / L
    cover = np.zeros((N, N), np.float32)
    dt = 1.0 / FPS
    frames = []
    total = FRAMES * 2
    for i in range(total):
        t = (i % FRAMES) * dt
        h, jac, vx, vy, sx, sy = surface(t)
        dx, dy = surface_disp(t)
        # Foam coverage: born where crests fold, lingers ~1.5 s, rides the wave sway.
        src = np.clip((0.42 - jac) * 3.0, 0, 1)
        cover = np.maximum(advect(cover, vx * .25, vy * .25, dt) * 0.975, src)
        if i < FRAMES:
            continue
        soft = gaussian_filter(cover, 2.2, mode="wrap")
        # The cell webs are carried by the real surface displacement, so they bend with the swell.
        wy, wx = yy + dy * s, xx + dx * s
        ce = map_coordinates(coarse, [wy, wx], order=1, mode="grid-wrap")
        fe = map_coordinates(fine, [wy * 1.0 + 3.1, wx * 1.0 - 2.7], order=1, mode="grid-wrap")
        # Little foam: thin threads on the cell borders. More foam: threads thicken and cells fill.
        w = np.clip(soft * 1.6, 0, 1)
        coarse_line = np.clip(1 - ce / (0.03 + 0.42 * w ** 1.5), 0, 1)
        fine_line = np.clip(1 - fe / (0.02 + 0.30 * w ** 1.2), 0, 1)
        lace = np.maximum(coarse_line, fine_line * 0.85) * np.clip(soft * 3.0 - 0.05, 0, 1)
        solid = np.clip((soft - 0.62) * 3.0, 0, 1)
        out = np.clip(np.maximum(lace, solid), 0, 1)
        frames.append(out)
        if record == "preview" and len(frames) in (1, 60, 140):
            Image.fromarray((out * 255).astype(np.uint8)).save(f"{OUT}/preview_{len(frames):03d}.png")
        if record == "preview" and len(frames) >= 140:
            return frames
        if i % 48 == 0:
            print(f"frame {i}/{total} cover {soft.mean():.3f} out {out.mean():.3f}", flush=True)
    return frames


def write_video(frames, path):
    exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [exe, "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{N}x{N}", "-r", str(FPS), "-i", "-",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "slow", "-crf", "21",
           "-tune", "grain", "-movflags", "+faststart", "-an", path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for f in frames:
        p.stdin.write((f * 255).astype(np.uint8).tobytes())
    p.stdin.close(); p.wait()


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "preview"
    frames = run(mode)
    if mode == "video":
        write_video(frames, f"{OUT}/wave-foam.mp4")
        print("VIDEO", os.path.getsize(f"{OUT}/wave-foam.mp4"))
    print("DONE")
