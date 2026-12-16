"""Bakes the Sky Rail's world: a Lofoten-like fjord coast grown around the line in route.json.
  python terrain.py [preview.png]
near: 2048 x 2048 at 2.5 m, far: 1024 x 1024 at 25 m, both centred on (0, -1280).
Output (public/3d/wave-zone/rail): height-near.bin, height-far.bin (gzip, 2-D delta, 8 cm steps),
light-near.webp, light-far.webp (R moon shadow, G sky visibility, B gullies), cover.webp
(R trees, G distance to the waterline, B lamp pools) and lamps.json."""
import json, math, pathlib, sys, time, gzip, heapq
import numpy as np
from numba import njit, prange
from scipy.ndimage import gaussian_filter, distance_transform_edt, zoom, map_coordinates
from PIL import Image

root = pathlib.Path(__file__).resolve().parents[3]
out = root / 'public/3d/wave-zone/rail'; out.mkdir(parents=True, exist_ok=True)
route = json.loads((root / 'src/neo/waveZone/skyRail/route.json').read_text())
R = np.array(route['p'], float).reshape(-1, 3) / 10
# Only the aerial railway needs clearance in the surface terrain bake.
# The submerged route has its own swept reef and cavern meshes.
R = R[R[:, 1] >= 0]
CX, CZ = 0.0, -1280.0
NEAR_N, NEAR_S = 2048, 2.5
FAR_N, FAR_S = 1024, 25.0
FALL = (-1046.0, -1004.0, 62.0)   # the great fall's pool: centre and radius
MOON = np.array([.46, .40, -.78]); MOON /= np.linalg.norm(MOON)
t0 = time.time()
def log(*a): print(f'[{time.time()-t0:6.1f}s]', *a, flush=True)

@njit(inline='always')
def h2(ix, iy, s):
    n = (ix * 374761393 + iy * 668265263 + s * 1274126177) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
    n = ((n ^ (n >> 16)) * 2246822519) & 0xffffffff
    return (n ^ (n >> 15)) & 0xffffffff
@njit(inline='always')
def gn(x, y, s):
    ix = math.floor(x); iy = math.floor(y); fx = x - ix; fy = y - iy
    u = fx*fx*fx*(fx*(fx*6-15)+10); v = fy*fy*fy*(fy*(fy*6-15)+10)
    def g(i, j, dx, dy):
        a = h2(int(i), int(j), s) * 1.4629180792671596e-09
        return math.cos(a) * dx + math.sin(a) * dy
    a = g(ix, iy, fx, fy); b = g(ix+1, iy, fx-1, fy); c = g(ix, iy+1, fx, fy-1); d = g(ix+1, iy+1, fx-1, fy-1)
    return 1.45 * (a + (b-a)*u + (c-a)*v + (a-b-c+d)*u*v)
@njit(inline='always')
def fbm(x, y, o, s):
    t = 0.; a = .5; 
    for i in range(o):
        t += a * gn(x, y, s + i); a *= .5
        x, y = 1.62*x + 1.18*y + 11.3, -1.18*x + 1.62*y + 5.7
    return t
@njit(inline='always')
def ridged(x, y, o, s):
    t = 0.; a = .52; w = 1.
    for i in range(o):
        n = 1 - abs(gn(x, y, s + i)); n = n * n * w
        t += a * n; w = min(1., max(0., n * 1.9)); a *= .48
        x, y = 1.64*x + 1.19*y + 7.1, -1.19*x + 1.64*y + 3.3
    return t
@njit(inline='always')
def ss(a, b, x):
    t = min(1., max(0., (x - a) / (b - a))); return t*t*(3-2*t)
@njit(inline='always')
def smin(a, b, k):
    h = min(1., max(0., .5 + .5*(b-a)/k)); return b + (a-b)*h - k*h*(1-h)
@njit(inline='always')
def cap(x, z, ax, az, bx, bz, r):
    dx, dz = bx-ax, bz-az; t = min(1., max(0., ((x-ax)*dx + (z-az)*dz) / (dx*dx + dz*dz + 1e-6)))
    return math.hypot(x-ax-dx*t, z-az-dz*t) - r

@njit
def water(x, z):
    """Signed distance to the coast, metres, negative on land. (Coarse shapes; the noise comes after.)"""
    # South shore: the residence stands on it, its glass a few steps from the water.
    south = -(z + 13 - .00042*(max(0., abs(x+5)-45))**1.82 * (1 if x > 0 else .25))
    west = x + 560 + .10*(z+300)
    d = smin(south, west, 60.)
    d = smin(d, cap(x, z, -760, -395, -165, -322, 34. + 62.*ss(-190., -520., x)), 46.)           # the lighthouse headland, where the lounge sees it
    d = smin(d, cap(x, z, -640, -1010, -760, -1420, 235.), 60.)        # east wall of the fjord
    d = smin(d, cap(x, z, -1320, -1750, -1500, -2600, 640.), 90.)      # north-west massif
    d = smin(d, cap(x, z, 820, -1790, 900, -1960, 420.), 70.)          # the city's island shelf
    d = smin(d, 690 - .18*(z+400) - x + 60*math.sin(z*.004), 90.)      # east coast
    for cx, cz, ex, ez, r in ((-380,-2470,-250,-2680,150.), (190,-2620,330,-2480,135.), (-90,-1560,-30,-1500,42.), (330,-1380,380,-1330,36.),
                              (40,-3300,300,-3500,240.), (-200,-900,-185,-880,14.), (150,-760,160,-750,10.)):
        d = smin(d, cap(x, z, cx, cz, ex, ez, r), 18.)
    # Beyond the bay both ranges run on to the north, leaving a strait to the horizon.
    far = -(abs(x + 350) - 2100 - .16*max(0., -z-3000) - 500*math.sin(z*.0011+.7))
    d = smin(d, far if z < -2600 else 1e4, 250.)
    # The fjord the line runs up: deep water between two walls.
    f = min(cap(x, z, -420, -590, -710, -770, 84.), cap(x, z, -710, -770, -850, -900, 64.), cap(x, z, -850, -900, -990, -1055, 54.), cap(x, z, -990, -1055, -1130, -1170, 40.), cap(x, z, FALL[0], FALL[1], FALL[0], FALL[1], FALL[2]-8))
    return -smin(-d, f, 26.)

@njit(parallel=True)
def shape(n, s, cx, cz):
    """Coast distance, the rate each place rises, and a rough first ground for the rivers to find their way over."""
    h = np.empty((n, n), np.float32); w = np.empty((n, n), np.float32); up = np.empty((n, n), np.float32)
    for j in prange(n):
        z = cz + (j + .5 - n/2) * s
        for i in range(n):
            x = cx + (i + .5 - n/2) * s
            wx = 150*fbm(x*.0019, z*.0019, 5, 11) + 34*fbm(x*.013, z*.013, 5, 15); wz = 150*fbm(x*.0019, z*.0019, 5, 21) + 34*fbm(x*.013, z*.013, 5, 25)
            calm = 1 - .75*math.exp(-((x+700)/360)**2 - ((z+780)/330)**2) - .5*math.exp(-((x-420)/260)**2 - ((z+330)/330)**2) - .75*math.exp(-((x+300)/300)**2 - ((z+335)/150)**2)
            calm = max(.12, calm); wx *= calm; wz *= calm
            home = math.exp(-((x+2)/85)**2 - ((z-10)/60)**2)
            city = ss(620, 330, math.hypot((x-830)*1.0, (z+1810)*.95) + 90*fbm(x*.004, z*.004, 4, 27))
            d = water(x + wx*(1-home), z + wz*(1-home)); inl = -d
            # Relief wanted here, metres: low by the lounge and the city, alpine in the massifs.
            m = 300 + 260*math.exp(-((x+1650)/800)**2 - ((z+2150)/950)**2) + 340*ss(1300, 2500, x) + 300*ss(-1300, -2600, x)
            m += 360*ss(450, 1900, z) + 200*ss(-3000, -5200, z) + 60*math.exp(-((x+720)/260)**2 - ((z+1250)/300)**2)
            m -= 120*math.exp(-((x+300)/260)**2 - ((z+2580)/240)**2)
            m *= .62 + .75*ridged(x*.00062 + 3.1, z*.00062 + 1.7, 4, 51) + .35*fbm(x*.0016, z*.0016, 3, 71)
            m *= 1 - .80*ss(420, 60, math.hypot(x-20, (z-60)*.8))
            m *= 1 - .97*city
            m *= ss(-4, 420, inl)*.75 + .25*ss(0, 70, inl)
            # The headland: a low wooded back, 32 m under the lighthouse and 80 where it joins the land.
            hl = ss(1.1, .55, cap(x, z, -760, -395, -165, -322, 0.) / (96. + 60*ss(-300, -700, x))) * ss(-900, -700, x)
            m = m*(1-hl) + (120 + 190*ss(-230, -620, x))*ss(0, 40, inl)*hl
            m += 420*math.exp(-(math.hypot(x+1165, z+900)/190)**2)
            m += 620*math.exp(-(math.hypot(x+1270, z+1800)/100)**4)
            up[j, i] = m
            hh = 1.2 + min(inl, 40)*.12 + (.24*m + 5)*(.5+.9*fbm(x*.006, z*.006, 6, 81))*ss(0, 120, inl) if inl > 0 else max(-70., -d*.11 - 6*ss(0, 24, d)) + 1.6*fbm(x*.03, z*.03, 4, 91)*ss(0, 20, d)
            h[j, i] = hh; w[j, i] = d
    return h, w, up

@njit(parallel=True)
def receivers(h, fixed, s, rec, dist):
    n = h.shape[0]
    for j in prange(n):
        for i in range(n):
            k = j*n+i; rec[k] = k; dist[k] = s
            if fixed[j, i] or i == 0 or j == 0 or i == n-1 or j == n-1: continue
            best = 0.
            for dj in (-1, 0, 1):
                for di in (-1, 0, 1):
                    if di == 0 and dj == 0: continue
                    l = s*(1.41421356 if di and dj else 1.); g = (h[j, i] - h[j+dj, i+di])/l
                    if g > best: best = g; rec[k] = k + dj*n + di; dist[k] = l

@njit
def drain(h, fixed, eps):
    """Fill every hollow to its spill point (priority flood), so all water finds the sea or the map's edge."""
    n = h.shape[0]; seen = np.zeros((n, n), np.bool_); heap = [(np.float64(0.), 0)]; heap.pop()
    for j in range(n):
        for i in range(n):
            if i == 0 or j == 0 or i == n-1 or j == n-1: heapq.heappush(heap, (np.float64(h[j, i]), j*n+i)); seen[j, i] = True
            elif fixed[j, i]:
                seen[j, i] = True
                if not (fixed[j-1, i] and fixed[j+1, i] and fixed[j, i-1] and fixed[j, i+1]): heapq.heappush(heap, (np.float64(h[j, i]), j*n+i))
    while heap:
        v, k = heapq.heappop(heap); j, i = k//n, k%n
        for dj in (-1, 0, 1):
            for di in (-1, 0, 1):
                a, b = j+dj, i+di
                if a < 0 or b < 0 or a >= n or b >= n or seen[a, b]: continue
                seen[a, b] = True
                if h[a, b] <= v + eps: h[a, b] = v + eps
                heapq.heappush(heap, (np.float64(h[a, b]), a*n+b))

@njit
def fluvial(h, up, fixed, lim, talus, soft, s, kdt, rise, iters):
    """Landscape evolution (Braun & Willett's implicit stream power law): the ground rises, rivers cut down in
    proportion to the land they drain, and no slope stands steeper than its rock can bear. Gives the branching
    ridges and valleys of real ranges. Returns the drainage area."""
    n = h.shape[0]; N = n*n; rec = np.empty(N, np.int32); dist = np.empty(N, np.float32)
    nd = np.empty(N+1, np.int32); don = np.empty(N, np.int32); stack = np.empty(N, np.int32); area = np.empty(N, np.float32); todo = np.empty(N, np.int32)
    H = h.reshape(-1); U = up.reshape(-1); F = fixed.reshape(-1); Lm = lim.reshape(-1); Ta = talus.reshape(-1); So = soft.reshape(-1)
    for it in range(iters):
        if it % 5 == 0 or it > iters - 3: drain(h, fixed, .01)
        receivers(h, fixed, s, rec, dist)
        nd[:] = 0
        for k in range(N): nd[rec[k]+1] += 1
        for k in range(N): nd[k+1] += nd[k]
        fill = nd[:-1].copy()
        for k in range(N): don[fill[rec[k]]] = k; fill[rec[k]] += 1
        m = 0
        for root in range(N):
            if rec[root] != root: continue
            t = 1; todo[0] = root
            while t:
                t -= 1; k = todo[t]; stack[m] = k; m += 1
                for q in range(nd[k], nd[k+1]):
                    if don[q] != k: todo[t] = don[q]; t += 1
        area[:] = s*s
        for q in range(N-1, -1, -1):
            k = stack[q]
            if rec[k] != k: area[rec[k]] += area[k]
        for q in range(N):
            k = stack[q]; r = rec[k]
            if F[k]: continue
            v = H[k] + U[k]*rise
            if r != k:
                f = kdt*So[k]*math.sqrt(area[k])/dist[k]
                v = min((v + f*H[r])/(1+f), H[r] + Ta[k]*dist[k])
            H[k] = min(v, Lm[k])
    return area.reshape(n, n).copy()

@njit(parallel=True)
def corridor(n, s, cx, cz, R, reach, room, steep):
    """The highest the ground may stand beside the line: a canyon with broken walls."""
    lim = np.full((n, n), 1e6, np.float32); k = int(reach / s)
    for band in prange(n):
        z = cz + (band + .5 - n/2) * s
        for q in range(R.shape[0]):
            dz = z - R[q, 2]
            if abs(dz) > reach: continue
            c = int((R[q, 0] - cx) / s + n/2)
            for i in range(max(0, c-k), min(n, c+k+1)):
                x = cx + (i + .5 - n/2) * s
                d = math.hypot(x - R[q, 0], dz)
                if d > reach: continue
                v = R[q, 1] - 11 + max(0., d - room[band, i]) * steep[band, i]
                if v < lim[band, i]: lim[band, i] = v
    for j in prange(n):
        z = cz + (j + .5 - n/2) * s
        for i in range(n):
            if lim[j, i] < 1e5:
                x = cx + (i + .5 - n/2) * s; lo = lim[j, i]; lim[j, i] = lo + 14*fbm(x*.021, z*.021, 5, 131)*ss(4, 60, lo)
    return lim

@njit(parallel=True)
def droplets(h, hard, flow, count, seed, life, cap_k, erode, deposit):
    n = h.shape[0]
    for b in prange(64):
        np.random.seed(seed*977 + b)
        for _ in range(count // 64):
            x = np.random.random()*(n-4)+1; y = np.random.random()*(n-4)+1
            dx = dy = 0.; vel = 1.; wat = 1.; sed = 0.
            for step in range(life):
                i = int(x); j = int(y); u = x-i; v = y-j
                a, b1, c, d = h[j, i], h[j, i+1], h[j+1, i], h[j+1, i+1]
                gx = (b1-a)*(1-v) + (d-c)*v; gy = (c-a)*(1-u) + (d-b1)*u
                old = a*(1-u)*(1-v) + b1*u*(1-v) + c*(1-u)*v + d*u*v
                if old < -2: break
                dx = dx*.28 - gx*.72; dy = dy*.28 - gy*.72; l = math.hypot(dx, dy)
                if l < 1e-6: break
                dx /= l; dy /= l; x += dx; y += dy
                if x < 1 or y < 1 or x > n-3 or y > n-3: break
                ii = int(x); jj = int(y); uu = x-ii; vv = y-jj
                new = h[jj,ii]*(1-uu)*(1-vv) + h[jj,ii+1]*uu*(1-vv) + h[jj+1,ii]*(1-uu)*vv + h[jj+1,ii+1]*uu*vv
                dh = new - old
                flow[j, i] += wat
                c_ = max(-dh, .012) * vel * wat * cap_k
                if sed > c_ or dh > 0:
                    q = min(dh, sed) if dh > 0 else (sed-c_)*deposit
                    sed -= q
                    h[j,i]+=q*(1-u)*(1-v); h[j,i+1]+=q*u*(1-v); h[j+1,i]+=q*(1-u)*v; h[j+1,i+1]+=q*u*v
                else:
                    q = min((c_-sed)*erode, -dh) * hard[j, i]
                    sed += q
                    for jj2 in range(j-1, j+3):
                        for ii2 in range(i-1, i+3):
                            ww = max(0., 1.9-math.hypot(ii2-(i+u), jj2-(j+v)))
                            h[min(n-1,max(0,jj2)), min(n-1,max(0,ii2))] -= q*ww*.19
                vel = math.sqrt(max(0., vel*vel - dh*.9)); vel = min(vel, 7.)
                wat *= .985

@njit(parallel=True)
def thermal(h, s, talus, rate, iters):
    n = h.shape[0]
    for it in range(iters):
        o = h.copy()
        for j in prange(1, n-1):
            for i in range(1, n-1):
                t = 0.
                for dj, di, l in ((0,1,1.),(0,-1,1.),(1,0,1.),(-1,0,1.),(1,1,1.414),(1,-1,1.414),(-1,1,1.414),(-1,-1,1.414)):
                    df = o[j+dj, i+di] - o[j, i]; lim = talus*s*l
                    if df > lim: t += (df-lim)
                    elif df < -lim: t += (df+lim)
                h[j, i] = o[j, i] + t*rate

@njit(parallel=True)
def crags(h, s, amp, scale, seed, cut):
    """Broken rock on the steep ground, so water finds crooked ways down it and the faces are not fluted."""
    n = h.shape[0]; o = h.copy()
    for j in prange(1, n-1):
        for i in range(1, n-1):
            sl = math.hypot(o[j, i+1]-o[j, i-1], o[j+1, i]-o[j-1, i])/(2*s)
            k = ss(.35, 1.3, sl)*ss(3, 25, o[j, i])
            if k <= 0: continue
            x, z = i*s, j*s
            a = ridged(x/scale + .4*o[j, i]/scale, z/scale, 5, seed) - .45; b = fbm(x/(scale*2.7), z/(scale*2.7) + .3*o[j, i]/scale, 4, seed+9)
            h[j, i] = o[j, i] + k*amp*(a + cut*b)
@njit(parallel=True)
def lighting(h, s, mx, my, mz, reach):
    """R: soft moon visibility by marching the height field. G: sky visibility from 12 horizons."""
    n = h.shape[0]; sh = np.empty((n, n), np.float32); ao = np.empty((n, n), np.float32)
    l = math.hypot(mx, mz); ux, uz, tan = mx/l, mz/l, my/l
    def at(x, y):
        x = min(n-1.001, max(0., x)); y = min(n-1.001, max(0., y)); i = int(x); j = int(y); u = x-i; v = y-j
        return (h[j,i]*(1-u)+h[j,i+1]*u)*(1-v)+(h[j+1,i]*(1-u)+h[j+1,i+1]*u)*v
    for j in prange(n):
        for i in range(n):
            h0 = max(0., h[j, i]) + .35*s; vis = 1.; t = 1.4
            while t*s < reach:
                x = i + ux*t; y = j + uz*t
                if x < 0 or y < 0 or x > n-1 or y > n-1: break
                gap = (h0 + tan*t*s - at(x, y)) / (t*s)
                vis = min(vis, .5 + gap*16)
                if vis <= 0: break
                t *= 1.012; t += .55
            sh[j, i] = min(1., max(0., vis))
            acc = 0.
            for a in range(12):
                ca, sa = math.cos(a*.5236+.2), math.sin(a*.5236+.2); best = 0.; t = 1.5
                for k in range(15):
                    best = max(best, (at(i+ca*t, j+sa*t) - h0)/(t*s)); t *= 1.46
                acc += 1 - best/math.sqrt(1+best*best)
            ao[j, i] = acc/12
    return sh, ao

def save_height(name, h):
    q = np.round((h + 120) / .08).astype(np.int32); q = np.clip(q, 0, 65535).astype(np.uint16)
    d = q.copy()
    d[:, 1:] -= q[:, :-1]; e = d.copy(); e[1:] -= d[:-1]
    z = e.astype(np.int16); z = ((z.astype(np.int32) << 1) ^ (z.astype(np.int32) >> 31)).astype(np.uint16)
    raw = (z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes()
    b = gzip.compress(raw, 9, mtime=0); (out / name).write_bytes(b); log(name, len(b))

def save_rgb(name, chans, size, q):
    im = Image.fromarray((np.clip(np.stack(chans, -1), 0, 1) * 255 + .5).astype(np.uint8))
    if im.size[0] != size: im = im.resize((size, size), Image.LANCZOS)
    im.save(out / name, quality=q, method=6); log(name, (out / name).stat().st_size)

rngs = np.random.default_rng(5)
def grown(n, sig):
    f = gaussian_filter(rngs.standard_normal((n, n)).astype(np.float32), sig, mode='wrap'); return f/f.std()
def axes(n, s): return CX + (np.arange(n) + .5 - n/2)*s, CZ + (np.arange(n) + .5 - n/2)*s
def rock(n, s, h):
    """Slope each place can hold, and how fast its rivers cut. Massive rock stands in walls, broken rock lies back."""
    x, z = axes(n, s); X, Z = np.meshgrid(x, z)
    t = 1.02 + .34*grown(n, 210/s) + .20*grown(n, 46/s) + .24*grown(n, 13/s + .6)
    t = np.clip(t, .58, 1.55) + 1.5*np.exp(-(np.hypot(X+1270, Z+1800)/125)**6)
    t = np.where(np.hypot(X+430, (Z+360)*1.6) < 420, np.minimum(t, .62), t)
    return t.astype(np.float32), np.exp(.35*grown(n, 120/s) + .25*grown(n, 30/s)).astype(np.float32)

# --- far: the whole country ---
hf, wf, uf = shape(FAR_N, FAR_S, CX, CZ)
rim = np.ones(hf.shape, bool); rim[2:-2, 2:-2] = False; hf[rim] = np.minimum(hf[rim], 30.)
tf, sf = rock(FAR_N, FAR_S, hf)
free = np.full(hf.shape, 1e6, np.float32)
fluvial(hf, uf, (wf > 0) | rim, free, tf, sf, FAR_S, .22, 1/26., 320); log('far rivers', hf.min(), hf.max())

# --- near: the same country cut finer ---
def upsample(a, n, s, order=3):
    c = ((np.arange(n) + .5 - n/2)*s)/FAR_S + FAR_N/2 - .5
    return map_coordinates(a, np.meshgrid(c, c, indexing='ij'), order=order, mode='nearest').astype(np.float32)
MID_N, MID_S = 1024, 5.0
@njit(parallel=True)
def walls(n, s):
    room = np.empty((n, n), np.float32); steep = np.empty((n, n), np.float32)
    for j in prange(n):
        for i in range(n):
            x, z = i*s, j*s
            room[j, i] = 17 + 44*max(0., fbm(x*.0052, z*.0052, 4, 141) + .18)
            steep[j, i] = 1.0 + 2.2*ss(-.35, .45, fbm(x*.009, z*.009, 4, 151))
    return room, steep
def finer(n, s, h, w, iters, rise, up):
    lim = corridor(n, s, CX, CZ, R, 300., *walls(n, s)); t, soft = rock(n, s, h); ring = np.ones((n, n), bool); ring[4:-4, 4:-4] = False
    lim = np.maximum(lim, -60.)
    h = np.where(w > 0, h, np.maximum(np.minimum(h, lim), .9)).astype(np.float32)
    return h, fluvial(h, up, (w > 0) | ring, lim, t, soft, s, .13, rise, iters)
h0, w0, u0 = shape(MID_N, MID_S, CX, CZ)
base = upsample(hf, MID_N, MID_S); h = np.where(w0 > 0, h0, np.maximum(base, 1.0) + 5*grown(MID_N, 5)*np.clip(-w0/60, 0, 1)).astype(np.float32)
h, _ = finer(MID_N, MID_S, h, w0, 170, 1/46., u0); log('mid rivers', h.max())
h2_, w, up2 = shape(NEAR_N, NEAR_S, CX, CZ)
c = (np.arange(NEAR_N) + .5)/2 - .5
h = map_coordinates(h, np.meshgrid(c, c, indexing='ij'), order=3, mode='nearest').astype(np.float32)
h = np.where(w > 0, h2_, np.maximum(h, 1.0) + 1.5*grown(NEAR_N, 4)*np.clip(-w/40, 0, 1)).astype(np.float32)
h, area = finer(NEAR_N, NEAR_S, h, w, 26, 1/60., up2); log('near rivers', h.max())
xs, zs = axes(NEAR_N, NEAR_S); X, Z = np.meshgrid(xs, zs)
edge = np.minimum.reduce([X - xs[0], xs[-1] - X, Z - zs[0], zs[-1] - Z])
raw = h.copy()
# Broken faces, then a little rain and scree to settle them.
crags(h, NEAR_S, 15., 58., 171, .5); crags(h, NEAR_S, 7., 21., 191, .5)
flow = np.zeros_like(h); droplets(h, np.ones_like(h), flow, 260_000, 4, 60, 1.9, .24, .24); thermal(h, NEAR_S, 2.2, .05, 4)
crags(h, NEAR_S, 3.2, 11., 231, .6); log('faces')
@njit(parallel=True)
def cirque(h, s, cx, cz):
    """A sheer bowl around the pool, and the river's bed leading to its lip."""
    n = h.shape[0]; ax, az, r = FALL; ux, uz = -.80, .60   # the way the river comes from
    for j in prange(n):
        z = cz + (j + .5 - n/2)*s
        for i in range(n):
            x = cx + (i + .5 - n/2)*s; d = math.hypot(x-ax, z-az)
            if d > 520: continue
            dd = d - r + 7*fbm(x*.03, z*.03, 4, 301)
            al = (x-ax)*ux + (z-az)*uz; ac = abs((x-ax)*uz - (z-az)*ux + 10*fbm(al*.02, 3.3, 3, 303)); face = ss(-.1, .5, al/max(d, 1.))
            # The bluff the river hangs from.
            top = (176 + 34*fbm(x*.011, z*.011, 5, 311) + .10*max(0., al-r))*ss(-.45, .12, al/max(d, 1.))*ss(430, 250, d + 60*fbm(x*.008, z*.008, 4, 313))
            top -= 60*(1 - ss(-.45, .12, al/max(d, 1.))*ss(430, 250, d))
            if dd > 0 and top > h[j, i] - 18: h[j, i] = max(h[j, i], -smin(-h[j, i], -top, 18.)) if top > 2 else h[j, i]
            wall = (1.5 + max(0., dd)*(2.2 + 5.5*face) + 5*fbm(x*.05, z*.05, 4, 305)*ss(2, 30, dd))
            if dd < 0: h[j, i] = min(h[j, i], -5.)
            elif wall < h[j, i]: h[j, i] = wall
            if al > r and dd > 18: h[j, i] = min(h[j, i], 168 + max(0., al - r - 24)*.34 + max(0., ac - 9)*.8 + 3*fbm(x*.06, z*.06, 3, 307))
    return h
@njit(parallel=True)
def headland(h, s, cx, cz):
    """The wooded ridge of the lounge window, from the same formula headland.ts draws there."""
    n = h.shape[0]
    for j in prange(n):
        z = cz + (j + .5 - n/2)*s
        for i in range(n):
            x = cx + (i + .5 - n/2)*s
            if x < -900 or x > -40 or z < -700 or z > -90: continue
            along = max(0., (x+640)/570); sp = -620 + 470*(.30 + .42*along) + 65*ss(0, 210, -640-x) + 9*math.sin((x+206)*.037)
            sh = max(0., 1 - ((z-sp)/(150 - 70*min(along, 1.)))**2)
            ridge = 118*max(0., 1-along)**.55*(.55 + .45*(.5 + .9*fbm(x*.006, z*.006, 5, 401)))
            v = ridge*sh**.8*ss(-900, -700, x) + 5*fbm(x*.05, z*.05, 5, 403)*sh - 4 - 30*(1-sh)**2 - 26*along**3
            if v > 0 or h[j, i] > 0: h[j, i] = max(h[j, i], v)
    return h
def keep(h):
    """The residence terrace and the city's streets stay level."""
    def box(x0, x1, z0, z1, soft):
        d = np.maximum(np.maximum(x0 - X, X - x1), np.maximum(z0 - Z, Z - z1)); t = np.clip(1 - d/soft, 0, 1); return t*t*(3-2*t)
    terrace = box(-52, 52, -10.5, 46, 9); sunk = box(-47, 14.5, -9.5, 8.4, 2.5)
    h = (h*(1-terrace) + 14.0*terrace)*(1-sunk) + 10.6*sunk
    c = np.clip((560 - np.hypot(X-830, (Z+1810)*.95))/90, 0, 1) * np.clip((-w)/14, 0, 1)
    return (h*(1-c) + (5 + 3.2*np.clip(-w/300, 0, 1))*c).astype(np.float32)
h = np.where(raw > 4, np.maximum(h, 1.2), h).astype(np.float32)
h = keep(h); h = np.minimum(h, corridor(NEAR_N, NEAR_S, CX, CZ, R, 300., *walls(NEAR_N, NEAR_S)))
h = cirque(h, NEAR_S, CX, CZ); h = headland(h, NEAR_S, CX, CZ); h = np.minimum(h, corridor(NEAR_N, NEAR_S, CX, CZ, R, 60., *walls(NEAR_N, NEAR_S))); crags(h, NEAR_S, 5., 19., 331, .3); b = np.clip(edge/260, 0, 1); b = b*b*(3-2*b); h = (raw*(1-b) + h*b).astype(np.float32)
clear = min(R[q, 1] - map_coordinates(h, [[(R[q,2]-CZ)/NEAR_S+NEAR_N/2-.5], [(R[q,0]-CX)/NEAR_S+NEAR_N/2-.5]], order=1)[0] for q in range(len(R)))
log('min clearance under the line', clear)
inner = zoom(gaussian_filter(h, 4), NEAR_S/FAR_S, order=1); n2 = inner.shape[0]; o = (FAR_N - n2)//2
hf[o:o+n2, o:o+n2] = inner   # the far grid carries the same mountains, so the seam between them is closed
save_height('height-near.bin', h); save_height('height-far.bin', hf)

sh, ao = lighting(h, NEAR_S, *MOON, 2600.); shf, aof = lighting(hf, FAR_S, *MOON, 6000.); log('lighting')
# Shadows thrown into the near square from outside it come from the far solution.
up = zoom(gaussian_filter(shf, 1.1)[o:o+n2, o:o+n2], NEAR_N/n2, order=1); e2 = np.clip(edge/500, 0, 1); sh = np.minimum(sh, up*(1-e2) + e2)
# Where the water runs now: the finished ground drained once more.
wet = h.copy(); sea = h <= 0; ringn = np.zeros_like(sea); drain(wet, sea, .004)
rec = np.empty(NEAR_N**2, np.int32); dst = np.empty(NEAR_N**2, np.float32); receivers(wet, sea | ringn, NEAR_S, rec, dst)
order = np.argsort(-wet.reshape(-1), kind='stable')
@njit
def gather(order, rec, s):
    a = np.full(rec.shape[0], s*s, np.float32)
    for k in order:
        if rec[k] != k: a[rec[k]] += a[k]
    return a
area = gather(order, rec, NEAR_S).reshape(NEAR_N, NEAR_N)
stream = np.clip((np.log(area + 1) - math.log(9000))/(math.log(400000) - math.log(9000)), 0, 1)*(h > .5)
stream = np.maximum(gaussian_filter(stream, .8)*1.9, gaussian_filter(stream*(stream > .25), 1.5)*2.4)
fl = np.clip(stream, 0, 1)
def trace(k, least):
    """Follow the water down while it stays steep."""
    pts = [k]
    while rec[pts[-1]] != pts[-1] and len(pts) < 160:
        pts.append(rec[pts[-1]])
        if h.reshape(-1)[pts[-1]] <= .3: break
    return pts
flat = h.reshape(-1); falls = []; line_d = np.full(h.shape, True); line_d[((R[:, 2]-CZ)/NEAR_S+NEAR_N/2).astype(int), ((R[:, 0]-CX)/NEAR_S+NEAR_N/2).astype(int)] = False
line_d = distance_transform_edt(line_d)*NEAR_S
cands = np.argwhere((area > 900) & (line_d < 420) & (line_d > 28) & (h > 25) & (np.hypot(X-830, Z+1810) > 520)); scored = []
for j, i in cands:
    pts = trace(j*NEAR_N+i, 0); drop = 0; q = 0
    while q+2 < len(pts) and (flat[pts[q]] - flat[pts[q+2]])/(NEAR_S*2.4) > .82: q += 1
    q += 2; q = min(q, len(pts)-1); drop = flat[pts[0]] - flat[pts[q]]
    if drop > 32: scored.append((drop*math.sqrt(min(area[j, i], 120000))/(90 + line_d[j, i]), pts[:q+1]))
scored.sort(key=lambda t: -t[0]); taken = []
for sc, pts in scored:
    x, z = xs[pts[0] % NEAR_N], zs[pts[0]//NEAR_N]
    if any(math.hypot(x-a_, z-b_) < 55 for a_, b_ in taken) or math.hypot(x-FALL[0], z-FALL[1]) < 130: continue
    taken.append((x, z)); w_ = 2.2 + math.sqrt(min(area.reshape(-1)[pts[0]], 160000))/45 + (flat[pts[0]]-flat[pts[-1]])/60
    falls.append({'w': round(float(w_), 1), 'p': [round(float(v), 1) for k in pts[::2] + ([pts[-1]] if len(pts) % 2 == 0 else []) for v in (xs[k % NEAR_N], flat[k], zs[k//NEAR_N])]})
    if len(falls) == 34: break
(out/'falls.json').write_text(json.dumps(falls, separators=(',', ':')))
log('falls', len(falls), [(round(f['p'][1]-f['p'][-2]), f['w'], f['p'][0], f['p'][2]) for f in falls[:12]])
save_rgb('light-near.webp', [sh, ao, fl], 2048, 86)
save_rgb('light-far.webp', [shf, aof, np.zeros_like(shf)], 1024, 84)

gy, gx = np.gradient(gaussian_filter(h, 1.2), NEAR_S); slope = np.hypot(gx, gy)
rng = np.random.default_rng(9)
patch = gaussian_filter(rng.standard_normal(h.shape), 14); patch /= patch.std(); patch2 = gaussian_filter(rng.standard_normal(h.shape), 4); patch2 /= patch2.std()
treeline = 215 + 45*patch
trees = np.clip((h-4.5)/5, 0, 1)*np.clip((treeline-h)/70, 0, 1)*np.clip((1.5-slope)/.45, 0, 1)*np.clip(.86+.5*patch+.28*patch2, 0, 1)
line = np.full(h.shape, True); ij = ((R[:, 2]-CZ)/NEAR_S+NEAR_N/2).astype(int), ((R[:, 0]-CX)/NEAR_S+NEAR_N/2).astype(int)
line[ij] = False; dl = distance_transform_edt(line)*NEAR_S
trees *= np.clip((dl-11)/7, 0, 1)
trees *= 1 - ((X > -58) & (X < 60) & (Z > -14) & (Z < 34))
trees *= np.clip((np.hypot(X-830, (Z+1810)*.95)-440)/110, 0, 1)
land = h > 0
dist = (distance_transform_edt(~land) - distance_transform_edt(land))*NEAR_S   # + at sea
# Villages: warm lights along sheltered shores, thick around the city.
lamps = []; pool = np.zeros_like(h)
cand = np.argwhere((dist < -4) & (dist > -46) & (slope < .42) & (h > 1.5) & (h < 30))
vill = [(-560,-420,130),(-600,-60,180),(700,-560,170),(760,-250,190),(-560,-800,110),(-1060,-860,120),(520,150,170),(-250,120,170),(190,260,150),(-330,-2440,110),(260,-2500,110),(1090,-1330,170),(-900,-1280,110)]
for vx, vz, vr in vill:
    c = cand[np.hypot(xs[cand[:,1]]-vx, zs[cand[:,0]]-vz) < vr]
    if len(c) == 0: log('no shore at', vx, vz); continue
    for j, i in c[rng.choice(len(c), min(len(c), 70), replace=False)]: lamps.append((xs[i], h[j,i], zs[j]))
for x, y, z in lamps:
    i, j = int((x-CX)/NEAR_S+NEAR_N/2), int((z-CZ)/NEAR_S+NEAR_N/2); pool[j, i] += 1
pool = np.clip(gaussian_filter(pool, 2.4)*20, 0, 1)
# Conifers: one per 7 m cell of forest near the line, thinner and grouped farther away, ordered by 80 m block.
cell = 7.0; gx_, gz_ = np.meshgrid(np.arange(xs[0]+8, xs[-1]-8, cell), np.arange(zs[0]+8, zs[-1]-8, cell)); px = (gx_ + rng.uniform(-3.2, 3.2, gx_.shape)).ravel(); pz = (gz_ + rng.uniform(-3.2, 3.2, gz_.shape)).ravel()
ci, cj = ((px-CX)/NEAR_S+NEAR_N/2).astype(int), ((pz-CZ)/NEAR_S+NEAR_N/2).astype(int); far_ = line_d[cj, ci]
prob = np.clip(trees[cj, ci]*1.5 - .12, 0, 1)*np.where(far_ < 380, 1., np.where(far_ < 800, .42, 0.)); ok = (rng.random(px.shape) < prob) & (h[cj, ci] > 3)
px, pz = px[ok], pz[ok]; size_ = np.clip(rng.normal(.5, .2, px.shape), 0, 1)*np.where(far_[ok] < 380, 1., 1.15)
block = ((pz-zs[0])//80).astype(int)*64 + ((px-xs[0])//80).astype(int); od = np.argsort(block, kind='stable'); px, pz, size_ = px[od], pz[od], size_[od]
q16 = lambda v, c_: np.round((v - c_ + 2560)/.08).astype(np.uint16)
b_ = gzip.compress(np.diff(np.r_[0, q16(px, CX).astype(np.int32)]).astype(np.int16).tobytes() + np.diff(np.r_[0, q16(pz, CZ).astype(np.int32)]).astype(np.int16).tobytes() + (np.clip(size_, 0, 1)*255).astype(np.uint8).tobytes(), 9, mtime=0)
(out/'trees.bin').write_bytes(b_); log('trees', len(px), len(b_))
save_rgb('cover.webp', [trees, np.clip(.5 + dist/240, 0, 1), pool], 1024, 88)
(out/'lamps.json').write_text(json.dumps([round(float(v), 1) for p in lamps for v in p], separators=(',', ':')))
np.savez_compressed(sys.argv[2] if len(sys.argv) > 2 else 'rail-terrain.npz', h=h.astype(np.float16), trees=trees.astype(np.float16))
log('lamps', len(lamps))
if len(sys.argv) > 1:
    nrm = np.stack([-gx, np.ones_like(gx), -gy], -1); nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    lit = np.clip(nrm @ MOON, 0, 1)*sh; snow = np.clip((h-150)/160, 0, 1)*np.clip((1.5-slope)/.5, 0, 1)
    col = np.array([.22,.24,.28])*(1-snow[...,None]) + np.array([.9,.95,1.])*snow[...,None]
    col = col*(1-trees[...,None]*.8) + np.array([.04,.12,.08])*trees[...,None]*.8
    col = col*(.35*ao + 1.5*lit)[...,None]
    col = np.where((h > 0)[...,None], col, np.array([.03,.12,.2])*(1+np.clip(1-dist/60,0,1)[...,None]))
    im = Image.fromarray((np.clip(col,0,1)**.45*255).astype(np.uint8)); from PIL import ImageDraw; g = ImageDraw.Draw(im)
    g.line([(float(b_), float(a_)) for a_, b_ in zip(*ij)], fill=(255,160,60), width=3)
    im.resize((1400,1400), Image.LANCZOS).save(sys.argv[1], quality=90)
