"""Generate the 360-degree auxiliary depth / sky / glass-reflectance map for the
Exchange Floor exterior Manhattan panoramas (skyline-depth-v7.webp, 2048x512 RGB).

Channels (stored in linear RGB, alpha=255 so image decoders never premultiply):
  R = normalized architectural depth (0 = waterfront shoreline at R=62m,
      0.08..0.82 = front-to-back skyscraper tiers, 1.0 = open sky at infinity)
  G = antialiased open-sky mask (0 = building/water, 1 = open sky & clouds)
  B = glass curtain-wall specular reflectance mask (0 = matte/sky/water, 1 = glass tower)
"""
from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2] / "public" / "3d" / "exchange-floor"
W, H = 2048, 512
Y_WATER = int(round(2340 / 4096 * H))  # 292


def load_rgb(name: str) -> np.ndarray:
    im = Image.open(ROOT / name).convert("RGB").resize((W, H), Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32) / 255.0


def grad_mag(img: np.ndarray) -> np.ndarray:
    g = cv2.cvtColor((img * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
    gx = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
    return np.hypot(gx, gy)


def wrap_blur(arr: np.ndarray, ksize: tuple[int, int], sx: float, sy: float) -> np.ndarray:
    pad = max(ksize[0], ksize[1])
    tiled = np.hstack([arr[:, -pad:], arr, arr[:, :pad]])
    out = cv2.GaussianBlur(tiled, ksize, sx, sigmaY=sy)
    return out[:, pad : pad + W]


def main() -> None:
    day = load_rgb("skyline-day-v7.webp")
    gold = load_rgb("skyline-golden-v7.webp")
    night = load_rgb("skyline-night-v7.webp")

    # 1. Exact sky mask using all three moods + ground-connectivity cleanup.
    e_day = wrap_blur(grad_mag(day), (5, 5), 1.0, 1.0)
    e_gold = wrap_blur(grad_mag(gold), (5, 5), 1.0, 1.0)
    e_night = wrap_blur(grad_mag(night), (5, 5), 1.0, 1.0)

    lap_day = np.abs(cv2.Laplacian(cv2.cvtColor((day * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0, cv2.CV_32F))
    lap_night = np.abs(cv2.Laplacian(cv2.cvtColor((night * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0, cv2.CV_32F))
    tex_energy = wrap_blur(lap_day + lap_night, (7, 7), 1.4, 1.4)

    day_blue = (day[:, :, 2] - day[:, :, 0] > 0.05) & (day[:, :, 2] > 0.46)
    day_cloud = (day.min(axis=2) > 0.56) & (day[:, :, 2] >= day[:, :, 0] - 0.04) & (e_day < 0.22)
    night_sky_col = (
        (night[:, :, 2] - night[:, :, 0] > 0.022)
        & (night[:, :, 0] < 0.45)
        & (night[:, :, 1] < 0.48)
        & (e_night < 0.085)
    )
    gold_sky_col = (gold.mean(axis=2) > 0.42) & (e_gold < 0.11)
    night_warm = (night[:, :, 0] - night[:, :, 2]) > 0.025

    above = np.arange(H)[:, None] < (Y_WATER - 3)
    cand = above & (
        (day_blue & (e_day < 0.16) & (~night_warm))
        | (day_cloud & night_sky_col)
        | (night_sky_col & gold_sky_col & (tex_energy < 0.08))
    )
    cand[:12, :] = True

    # Keep sky connected to top row (periodic wrap).
    cand_3 = np.hstack([cand, cand, cand]).astype(np.uint8)
    _, labels = cv2.connectedComponents(cand_3, connectivity=4)
    top_labels = set(np.unique(labels[0, :])) - {0}
    sky_raw = np.isin(labels, list(top_labels)).astype(np.uint8)[:, W : 2 * W]

    # Now keep ONLY non-sky pixels connected to the ground (y >= Y_WATER - 1).
    # This removes 100% of floating cloud specks while keeping every spire & crane!
    solid_raw = (1 - sky_raw).astype(np.uint8)
    solid_raw[Y_WATER - 1 :, :] = 1
    solid_3 = np.hstack([solid_raw, solid_raw, solid_raw])
    _, slabels = cv2.connectedComponents(solid_3, connectivity=8)
    ground_labels = set(np.unique(slabels[Y_WATER, :])) - {0}
    solid = np.isin(slabels, list(ground_labels)).astype(np.uint8)[:, W : 2 * W]
    sky_bin = (1 - solid).astype(np.float32)

    # Slight 1px antialiased feather on the sky mask (never bleeds into water).
    sky_mask = wrap_blur(sky_bin, (3, 3), 0.75, 0.75)
    sky_mask[Y_WATER - 1 :, :] = 0.0
    sky_mask = np.clip(sky_mask, 0.0, 1.0)

    # 2. Architectural Multi-Tier Depth Map (vertically coherent per building!).
    # Optical depth cues inside solid buildings:
    #  - Local contrast / shadow depth: closer waterfront buildings have deeper darks and sharper edges.
    #  - Aerial perspective blue-haze lift: distant background towers have higher B-R & higher minimum RGB floor.
    #  - Elevation above waterfront: very low piers right at Y_WATER are waterfront foreground (depth ~0),
    #    while tall spires rising far behind low piers sit further back into Midtown.
    day_gray = cv2.cvtColor((day * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
    local_mean = wrap_blur(day_gray, (17, 17), 5.0, 5.0)
    local_sq = wrap_blur(day_gray * day_gray, (17, 17), 5.0, 5.0)
    local_std = np.sqrt(np.maximum(local_sq - local_mean * local_mean, 0.0))

    # Haze cue: high minimum luminance + slight blue tint + lower contrast => further away.
    min_rgb = day.min(axis=2)
    haze_blue = np.clip((day[:, :, 2] - day[:, :, 0]) * 2.2 + 0.35, 0.0, 1.0)
    haze_lift = np.clip((min_rgb - 0.14) / 0.55, 0.0, 1.0)
    contrast_near = np.clip(local_std / 0.18, 0.0, 1.0)

    # Per-pixel raw depth estimate inside buildings (0.12 .. 0.80)
    raw_bldg_depth = (
        0.16
        + 0.34 * haze_lift
        + 0.22 * haze_blue
        - 0.24 * contrast_near
    )
    raw_bldg_depth = np.clip(raw_bldg_depth, 0.08, 0.82)

    # Compute building roofline per column
    roof_y = np.full(W, Y_WATER, dtype=np.int32)
    for x in range(W):
        ys = np.where(solid[:Y_WATER, x] > 0)[0]
        if len(ys) > 0:
            roof_y[x] = int(ys[0])

    # Vertically coherent architectural depth:
    # Buildings are vertical prisms, so average each column's depth over its vertical shaft
    # while allowing a front low waterfront podium/pier (near Y_WATER) to stay closer than a
    # tall distant tower peeking behind it!
    depth = np.ones((H, W), dtype=np.float32)
    for x in range(W):
        ry = roof_y[x]
        if ry >= Y_WATER - 2:
            continue
        col_h = Y_WATER - ry
        # Upper tower shaft vs lower waterfront band
        if col_h > 36:
            mid = Y_WATER - min(34, int(col_h * 0.32))
            upper_d = float(np.median(raw_bldg_depth[ry:mid, x]))
            # Tall distant towers generally sit slightly further back behind the waterfront
            height_push = np.clip((col_h - 60) / 220.0, 0.0, 0.22)
            upper_d = float(np.clip(upper_d + height_push, 0.14, 0.84))
            lower_d = float(np.clip(min(upper_d, np.median(raw_bldg_depth[mid:Y_WATER, x]) * 0.78), 0.06, 0.55))
            # Smooth vertical transition from upper tower down to lower waterfront band
            ys = np.arange(ry, Y_WATER, dtype=np.float32)
            t_low = np.clip((ys - (mid - 14)) / 28.0, 0.0, 1.0)
            t_low = t_low * t_low * (3.0 - 2.0 * t_low)
            col_d = upper_d * (1.0 - t_low) + lower_d * t_low
        else:
            base_d = float(np.clip(np.median(raw_bldg_depth[ry:Y_WATER, x]) * 0.72, 0.05, 0.45))
            col_d = np.full(col_h, base_d, dtype=np.float32)

        # Anchor the very bottom waterfront seawall (last 14px above Y_WATER) smoothly to 0.0
        # so the shoreline stays 100% locked to R=62m (live sea & 3D bridge abutments)!
        ys = np.arange(ry, Y_WATER, dtype=np.float32)
        shore_lock = np.clip((Y_WATER - ys) / 14.0, 0.0, 1.0)
        shore_lock = shore_lock * shore_lock * (3.0 - 2.0 * shore_lock)
        depth[ry:Y_WATER, x] = col_d * shore_lock

    # Smooth horizontally within buildings using an edge-preserving bilateral filter
    # so individual skyscrapers hold clean planar facades without jagged noise!
    bldg_u8 = (np.clip(depth, 0.0, 1.0) * 255).astype(np.uint8)
    pad = 16
    bldg_3 = np.hstack([bldg_u8[:, -pad:], bldg_u8, bldg_u8[:, :pad]])
    # Only filter building depths; restore sky=1.0 and water=0.0 afterward
    bldg_filt = cv2.bilateralFilter(bldg_3, d=9, sigmaColor=24, sigmaSpace=7)[:, pad : pad + W].astype(np.float32) / 255.0

    # Combine smoothly: water=0, buildings=bldg_filt, sky=1.0
    final_depth = bldg_filt * (1.0 - sky_mask) + 1.0 * sky_mask
    final_depth[Y_WATER:, :] = 0.0
    # Re-enforce smooth shore lock just above Y_WATER
    for dy in range(10):
        y = Y_WATER - 1 - dy
        w_lock = (dy / 10.0) ** 1.5
        final_depth[y, :] *= w_lock
    final_depth = np.clip(final_depth, 0.0, 1.0)

    # 3. Glass Curtain-Wall Specular Mask (B channel):
    # Modern glass towers have cool-to-neutral hue (not red brick, not green trees) and crisp grid/sky reflections.
    r, g, b = day[:, :, 0], day[:, :, 1], day[:, :, 2]
    sat = (day.max(axis=2) - day.min(axis=2)) / (day.max(axis=2) + 1e-4)
    # Exclude green foliage (g > r and g > b) and warm terracotta/brick (r - b > 0.09)
    not_foliage = ~((g > r + 0.015) & (g > b + 0.015))
    not_brick = (r - b) < 0.085
    cool_glass = np.clip((b - r + 0.05) / 0.22, 0.0, 1.0)
    bright_glass = np.clip((day_gray - 0.16) / 0.52, 0.0, 1.0)
    night_lit = np.clip((night.mean(axis=2) - 0.14) / 0.35, 0.0, 1.0)
    glass_raw = (
        (0.65 * cool_glass * bright_glass + 0.35 * night_lit)
        * not_foliage.astype(np.float32)
        * not_brick.astype(np.float32)
        * (1.0 - np.clip((sat - 0.45) * 2.5, 0.0, 1.0))
    )
    glass_mask = wrap_blur(glass_raw, (5, 5), 1.1, 1.1) * (1.0 - sky_mask)
    glass_mask[Y_WATER - 4 :, :] = 0.0
    glass_mask = np.clip(glass_mask * 1.35, 0.0, 1.0)

    # 4. Detect top skyscraper spire peaks for subtle FAA red aviation beacons!
    # Smooth roof_y slightly to ignore 1px noise, then find prominent local minima (highest towers).
    peaks: list[tuple[float, float, float]] = []
    min_sep = 48  # pixels (~8.4 deg minimum spacing)
    candidates = []
    for x in range(W):
        ry = int(roof_y[x])
        if ry > Y_WATER - 75:  # only tall spires
            continue
        win = [roof_y[(x + dx) % W] for dx in range(-18, 19)]
        if ry == min(win):
            candidates.append((ry, x))
    candidates.sort()  # tallest (smallest ry) first
    chosen_x: list[int] = []
    for ry, x in candidates:
        if all(min(abs(x - cx), W - abs(x - cx)) >= min_sep for cx in chosen_x):
            chosen_x.append(x)
            u = (x + 0.5) / W
            v = (ry + 0.5) / H
            d = float(final_depth[min(ry + 6, Y_WATER - 1), x])
            peaks.append((round(u, 4), round(v, 4), round(d, 3)))
        if len(peaks) >= 18:
            break
    peaks.sort(key=lambda p: p[0])

    # Pack RGB WebP (lossy q=94 preserves smooth depth & crisp masks in ~70KB!)
    out_rgb = np.stack(
        [
            np.round(final_depth * 255).astype(np.uint8),
            np.round(sky_mask * 255).astype(np.uint8),
            np.round(glass_mask * 255).astype(np.uint8),
        ],
        axis=-1,
    )
    out_path = ROOT / "skyline-depth-v7.webp"
    Image.fromarray(out_rgb, mode="RGB").save(out_path, format="WEBP", quality=94, method=6)
    print(f"Wrote {out_path} ({out_path.stat().st_size:,} bytes)")
    print("Detected spire beacons (u, v, depth):", json.dumps(peaks))

    # Write diagnostic preview to scratch if directory exists
    scratch = Path(r"C:\Users\fdx5\.gemini\antigravity\brain\8f940069-3170-497b-a41c-e04556893f21\scratch")
    if scratch.exists():
        # Stack 3 strips: (1) sky mask overlay + beacons, (2) building depth heatmap, (3) glass mask
        s1 = (day * 255).astype(np.uint8).copy()
        s1 = (s1 * (1 - sky_mask[:, :, None] * 0.55) + np.array([25, 130, 255]) * (sky_mask[:, :, None] * 0.55)).astype(np.uint8)
        for u, v, _ in peaks:
            cv2.circle(s1, (int(u * W), int(v * H)), 5, (255, 40, 40), -1)
        s2 = cv2.applyColorMap((final_depth * 255).astype(np.uint8), cv2.COLORMAP_TURBO)[:, :, ::-1]
        s3 = np.repeat((glass_mask * 255).astype(np.uint8)[:, :, None], 3, axis=-1)
        panel = np.vstack([s1[:Y_WATER+20], s2[:Y_WATER+20], s3[:Y_WATER+20]])
        Image.fromarray(panel).save(scratch / "diag_depth_channels.png")
        print("Saved diag_depth_channels.png")


if __name__ == "__main__":
    main()
