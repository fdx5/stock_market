"""The Sky Rail's line: control points -> an arc-length table the app and the terrain bake share.
Writes src/neo/waveZone/skyRail/route.json: points every STEP metres (x, y, z in decimetres),
a DURATION second surface ride plus 80 seconds below the bay, and the chapter marks."""
import json, math, pathlib, sys
import numpy as np
from scipy.ndimage import gaussian_filter1d
from depths import extend
from scipy.interpolate import CubicSpline

DURATION = 300.0
STEP = 6.0

def helix(cx, cz, r, a0, turns, y0, y1, n):
    """Clockwise seen from above (x right, z down). a0 in degrees: 180 west, 270 north, 0 east."""
    out = []
    for i in range(n):
        t = i / (n - 1)
        a = math.radians(a0 + 360 * turns * t)
        out.append((cx + r * math.cos(a), y0 + (y1 - y0) * t, cz + r * math.sin(a)))
    return out

P = [
    # Straight, level terminal departure platform at x=34, y=17.4
    (34, 17.4, 70), (34, 17.4, 0), (34, 17.4, -70),
    # Sweep past the grand mansion front over the bioluminescent bay
    (12, 17.6, -165), (-58, 17.2, -255), (-125, 16.0, -345),
    # Headland cape & lighthouse wide sweeping curve
    (-205, 19.5, -470), (-365, 25.5, -560), (-545, 31.5, -645),
    # Fjord entrance toward the Great Waterfall (-1046, -1004)
    (-735, 33.0, -775), (-895, 29.0, -915), (-1020, 34.0, -1080),
    # Sweeping West Glacier Canyon run entering summit helix smoothly heading NNE into a0=190 deg
    (-1245, 62.0, -1215), (-1545, 96.0, -1210), (-1815, 128.0, -1300),
    (-1870, 158.0, -1515), (-1660, 188.0, -1675),
]
# Summit alpine spiral climbing from 214m to 424m (r=225, a0=190 -> 558 deg = 198 deg, heading NNE)
P += helix(-1270, -1800, 225, 190, 1.02, 214, 424, 36)
# Northern cloud-sea & aurora grand high-altitude arc (up to 522m)
P += [
    (-1420, 456, -2280), (-1380, 488, -2710), (-1130, 512, -3090), (-740, 522, -3290),
    # Cosmic dimension hyper-skyway (~2,850 m between Gate In and Gate Out, hitting 500 km/h!)
    (-240, 520, -3340), (280, 515, -3310), (800, 508, -3190), (1260, 498, -2960),
    (1550, 484, -2610), (1440, 466, -2200),
]
# City spire grand spiral descent around (812, -1785), entering at a0=338 deg, exiting south-southeast at a=362 deg
P += helix(812, -1785, 240, 338, 1.07, 434, 174, 38)
# East coast high-speed canyon dive -> glowing harbour -> high-speed bay skim -> wide homecoming arc
P += [
    (1200, 142, -1455), (1540, 108, -1120), (1790, 72, -740), (1740, 44, -365),
    (1390, 26, -210), (960, 21, -345), (555, 20, -475), (270, 20, -370),
    (225, 22, -125), (305, 25, 130), (335, 26, 395), (215, 23.5, 565),
    (82, 19.6, 485), (38, 17.8, 275), (34, 17.4, 155),
]

P = np.array(P, float)
closed = np.vstack([P, P[:1]])
d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(closed, axis=0), axis=1) ** .75)]
sp = CubicSpline(d, closed, bc_type='periodic')
fine = sp(np.linspace(0, d[-1], 60001))[:-1]

def resample(points, n):
    q = np.vstack([points, points[:1]])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]
    u = np.linspace(0, s[-1], n + 1)[:-1]
    return np.stack([np.interp(u, s, q[:, k]) for k in range(3)], 1), s[-1]

fine, L = resample(fine, 30000)
# Round curvature transitions smoothly over ~48 m for zero jerk even at speed.
fine = gaussian_filter1d(fine, 46 / (L / 30000), axis=0, mode='wrap')
# Rotate the array so index 0 sits precisely at the terminal boarding point (34, 17.4, 0) heading -Z.
start_idx = int(np.argmin((fine[:, 0] - 34.0) ** 2 + (fine[:, 2] - 0.0) ** 2))
fine = np.roll(fine, -start_idx, axis=0)
n = int(round(L / STEP))
pts, L = resample(fine, n)
# Keep the station platform zone (|z| < 32 around start) dead straight at x=34, y=17.4.
for i in range(n):
    s_wrap = min(i * STEP, L - i * STEP)
    if s_wrap < 36:
        w_plat = 0.5 * (1 + math.cos(math.pi * max(0.0, s_wrap - 16.0) / 20.0)) if s_wrap > 16.0 else 1.0
        pts[i, 0] = pts[i, 0] * (1 - w_plat) + 34.0 * w_plat
        pts[i, 1] = pts[i, 1] * (1 - w_plat) + 17.4 * w_plat
print('length', round(L), 'm,', n, 'samples')

s = np.arange(n) * L / n
T = np.roll(pts, -1, 0) - np.roll(pts, 1, 0); T /= np.linalg.norm(T, axis=1)[:, None]
K = np.linalg.norm(np.roll(T, -1, 0) - np.roll(T, 1, 0), axis=1) / (2 * L / n)
print('min radius', round(1 / K.max()), 'm at', pts[K.argmax()].round(), 'max grade', round(np.abs(T[:, 1]).max(), 3), 'alt', pts[:, 1].min().round(1), pts[:, 1].max().round(1))

# Variable high-speed profile: scenic glides and a faster open crossing.
def near(x, z, s_min=0.0, s_max=1e9):
    mask = (s >= s_min) & (s <= s_max)
    idx = np.where(mask)[0]
    best = idx[np.argmin((pts[idx, 0] - x) ** 2 + (pts[idx, 2] - z) ** 2)]
    return float(s[best])

s_shore = near(12, -165, 50, 500)
s_headland = near(-125, -345, 200, 900)
s_fjord = near(-735, -775, 800, 2200)
s_falls = near(-1020, -1080, 1200, 2600)
s_canyon = near(-1815, -1300, 1900, 3600)
s_summit = near(-1490, -1840, 2400, 3700)
s_clouds = near(-1380, -2710, 4600, 8200)
s_gate = near(-740, -3290, 5400, 9200)
s_gate_out = near(1440, -2200, 8000, 12500)
s_city = near(1035, -1875, 9200, 10600)
s_harbour = near(1540, -1120, 11200, 15800)
s_bay = near(960, -345, 12600, 17600)
s_return = near(305, 130, 14000, L)

marks = [
    ('depart', 0.0), ('shore', s_shore), ('headland', s_headland), ('fjord', s_fjord),
    ('summit', s_summit), ('clouds', s_clouds), ('gate', s_gate),
    ('city', s_city), ('harbour', s_harbour), ('bay', s_bay), ('return', s_return),
]

# Dynamic target velocity profile in m/s (28 m/s = 101 km/h .. 83.4 m/s = 300 km/h)
knots_s = [
    0.0, 95.0, s_shore, s_headland,
    near(-365, -560, 400, 1600), s_fjord, s_falls,
    s_canyon, near(-1870, -1515, 2200, 4000), s_summit,
    (s_summit + s_clouds) * 0.5, s_clouds, s_gate,
    (s_gate + s_gate_out) * 0.38, (s_gate + s_gate_out) * 0.72, s_gate_out,
    s_city, (s_city + s_harbour) * 0.48, (s_city + s_harbour) * 0.80, s_harbour,
    near(1740, -365, 12200, 17200), s_bay, near(555, -475, 13200, 18200), near(270, -370, 13600, 18600),
    s_return, near(215, 565, 14500, L), L - 190.0, L,
]
knots_v = [
    28.0, 32.0, 42.0, 66.0,
    46.0, 76.0, 32.0,
    78.0, 62.0, 34.0,
    46.0, 74.0, 83.4,
    36.0, 68.0, 83.4,
    38.0, 50.0, 68.0, 81.0,
    83.4, 83.4, 83.4, 78.0,
    42.0, 32.0, 28.0, 28.0,
]
pairs = sorted(zip(knots_s, knots_v), key=lambda kv: kv[0])
dedup_s, dedup_v = [], []
for ks, kv in pairs:
    if not dedup_s or ks > dedup_s[-1] + 5.0:
        dedup_s.append(ks); dedup_v.append(kv)
v_raw = np.interp(s, dedup_s, dedup_v)
# Work in metres and seconds. Cap the tighter curves first, then run
# forward/backward passes so braking begins before entering each bend.
# These limits tune a fictional ride, not a real railway specification.
ds = L / n
distance = np.arange(n + 1) * ds
curvature = gaussian_filter1d(K, 5, mode='wrap')
corner = np.sqrt(12.0 / np.maximum(1e-6, np.r_[curvature, curvature[0]]))
target = np.r_[v_raw, v_raw[0]]
# Fast section on the long, open crossing. Use a higher acceleration
# budget here only, well away from the two tight helices.
crossing = np.interp(distance, [4930, 6540, 7740, 8840], [0, 1, 1, 0])
ceiling = np.minimum(corner, 83.31 + (138.85 - 83.31) * crossing)
target += crossing * 96
target *= np.interp(distance, [8000, 8780, 9470, 9800, 10700, 11600, 13900, 15100],
                    [1, .51, .51, 1, 1.10, 1.16, 1.14, 1])
thrust = np.interp(distance, [4600, 5600, 9100, 9710], [2.9, 6.8, 6.8, 2.9])
work = np.r_[0, np.cumsum((thrust[1:] + thrust[:-1]) * ds)]

def schedule(scale):
    square = np.minimum(scale * target, ceiling) ** 2
    square[0] = square[-1] = 0
    square = np.minimum.accumulate(square - work) + work
    square = np.minimum.accumulate((square + work)[::-1])[::-1] - work
    speed = np.sqrt(np.maximum(0, square))
    times = np.r_[0, np.cumsum(2 * ds / (speed[1:] + speed[:-1]))]
    return times, speed

# Sample velocity on a uniform clock. Smooth acceleration changes with
# an odd extension at the two stops. Integrate the same samples at runtime.
clock = np.linspace(0, DURATION, int(DURATION * 4) + 1)
lo, hi = .25, 5.
for _ in range(40):
    scale = (lo + hi) / 2
    times, speed = schedule(scale)
    if times[-1] > DURATION:
        lo = scale
    else:
        hi = scale
assert abs(times[-1] - DURATION) < .001
samples = np.interp(clock, times, speed)
samples = gaussian_filter1d(np.pad(samples, 24, mode='reflect', reflect_type='odd'), 2.6)[24:-24]
samples[0] = samples[-1] = 0
samples *= L / (.25 * samples.sum())
assert samples.min() >= 0 and samples.max() <= 500 / 3.6
print(f'mean={L/DURATION*3.6:.1f} km/h, peak={samples.max()*3.6:.2f} km/h')
for name, at in marks:
    print(f'{name:9s} s={at:7.1f} t={np.interp(at, distance, times):5.1f}s')
out = {
    'duration': DURATION,
    'gateOut': round(float(s_gate_out), 1),
    'p': (pts * 10).round().astype(int).flatten().tolist(),
    'speedMm': (samples * 1000).round().astype(int).tolist(),
    'marks': [[name, round(float(at), 1)] for name, at in marks],
}
extend(out)
root = pathlib.Path(__file__).resolve().parents[3]
(root / 'src/neo/waveZone/skyRail/route.json').write_text(json.dumps(out, separators=(',', ':')) + '\n')
if len(sys.argv) > 1:
    from PIL import Image, ImageDraw
    pts = np.asarray(out["p"], dtype=float).reshape(-1, 3) / 10
    n = len(pts)
    im = Image.new('RGB', (1000, 1200), '#0b1c30'); g = ImageDraw.Draw(im)
    f = lambda p: (500 + p[0] * .33, 900 + p[2] * .4 * .825)
    for i in range(n): g.line([f(pts[i]), f(pts[(i + 1) % n])], fill=(int(60 + pts[i, 1] * .38), 220, min(255, 255 - int(pts[i, 1] * .4))), width=3)
    for i in range(n): g.line([(i * 1000 / n, 1165 - pts[i, 1] * .3)] * 2 + [(i * 1000 / n + 1, 1165 - pts[i, 1] * .3)], fill='white')
    im.save(sys.argv[1])
