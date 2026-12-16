"""Splice the underwater double bend into the surveyed bay, retaining the original
landmarks and all speed samples outside the approaches. Called by route.py."""
import numpy as np
from scipy.interpolate import CubicSpline


def extend(line):
    points = np.array(line["p"]).reshape(-1, 3) * .1
    # Use original neighbours to match both tangents at the splice.
    lo, hi = 2420, 2510
    way = np.array([points[lo],
                    [460, 9, -478], [310, -29, -454], [125, -40, -530],
                    [-66, -53, -510], [-250, -43, -452], [-433, -30, -510],
                    # Roll over the kelp shelf, free dive and recover above the trench.
                    [-479, -36, -573], [-509, -131, -632], [-505, -172, -717],
                    [-484, -154, -790], [-469, -76, -854], [-427, -63, -942],
                    [-355, -68, -1040],
                    [-228, -54, -1002], [-109, -89, -975], [50, -97, -990], [143, -53, -1012], [293, -60, -948],
                    [351, -69, -737], [241, -85, -548], [192, -48, -370],
                    [216, 8, -244], points[hi]])
    key = np.r_[0, np.linalg.norm(np.diff(way, axis=0), axis=1).cumsum()]
    slope = lambda i: (points[i+2]-points[i-2])/np.linalg.norm(points[i+2]-points[i-2])
    curve = CubicSpline(key, way, bc_type=((1, slope(lo)), (1, slope(hi))))
    u = np.linspace(0, key[-1], 24000)
    distance = np.r_[0, np.linalg.norm(np.diff(curve(u), axis=0), axis=1).cumsum()]
    spans = round(distance[-1] / 5.95)
    branch = curve(np.interp(np.linspace(0, distance[-1], spans+1), distance, u))
    branch = np.round(branch[1:-1]*10).astype(int)
    line["p"][3*(lo+1):3*hi] = branch.flatten().tolist()

    # Match the four subchords of the cubic B-spline measured in route.ts.
    def length(p):
        a, c, d = (np.roll(p, i, axis=0) for i in (1, -1, -2))
        def sample(t):
            return ((1-t)**3*a + (4-6*t*t+3*t**3)*p + (1+3*t+3*t*t-3*t**3)*c + t**3*d)/6
        return sum(np.linalg.norm(sample(t+.25)-sample(t), axis=1).sum() for t in np.arange(4)/4)

    old = length(points)
    total = length(np.array(line["p"]).reshape(-1, 3)*.1)
    speed = np.array(line["speedMm"]) / 1000.
    speed *= old / (.25 * speed.sum())
    start, stop = 244*4, 257*4
    t = np.arange(start, stop + 80*4 + 1) / 4
    smooth = lambda x: x*x*(3-2*x)
    a, b = smooth(np.clip((253-t)/9, 0, 1)), smooth(np.clip((t-328)/9, 0, 1))
    ramp = a*speed[start] + b*speed[stop]
    # Slow around the reef and cathedral, faster in open stretches.
    weight = (1-a-b)*(1+.12*np.sin((t-265)*.32) - .13*np.exp(-((t-307)/4)**2))
    weight += .35*np.exp(-((t-279)/2.6)**2) - .16*np.exp(-((t-274)/2.5)**2)
    weight += .19*np.exp(-((t-285)/2.6)**2)
    cruise = ((total-old)*4 + speed[start:stop+1].sum()-ramp.sum())/weight.sum()
    speed = np.r_[speed[:start], ramp+cruise*weight, speed[stop+1:]]
    line["duration"] += 80
    line["speedMm"] = (speed*1000).round().astype(int).tolist()
    at = np.r_[0, np.cumsum((speed[1:]+speed[:-1])*.125)]
    line["marks"][-1][1] = round(line["marks"][-1][1]+total-old, 1)
    line["marks"][-1:-1] = [["reef", round(float(at[250*4]), 2)], ["cavern", round(float(at[290*4]), 2)]]
    assert abs(at[-1]-total) < .001 and 25 < cruise < 45
    print("Extended route", round(total, 2), "m, cruise", round(cruise, 2), "m/s")
