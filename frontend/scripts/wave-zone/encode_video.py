"""Encode the rendered reef-splash frames as the stacked-alpha videos the site plays.

python encode_video.py <frames_dir> <out_dir> [first] [last]
Reads f_####.png (RGBA, straight alpha, square), keeps the part above the
render's sea cut (the top TOP_ROWS of every 1024 rows), premultiplies the colour
over black and stacks the alpha below it as grey, then writes, for each size,
an AV1 video and an H.264 fallback:
  reef-splash-1536.av1.mp4 / reef-splash-1536.mp4  (1536 x 2688, desktop)
  reef-splash-1024.av1.mp4 / reef-splash-1024.mp4  (1024 x 1792, phones)
The simulation runs at 30 fps; the video plays it SPEED times faster.
Keep FPS, FRAMES and CROP in reefFlipbook.ts in step with this script.
CRFs were picked by SSIM against the lossless frames (see the commit message).
"""
import glob
import sys

import imageio_ffmpeg
import numpy as np
from PIL import Image

SIM_FPS = 30
SPEED = 1.8
FPS = SIM_FPS * SPEED            # 54
TOP_ROWS = 896 / 1024            # rows kept from the top (CROP = 1 - this)
COLOUR = ["-vf", "scale=out_color_matrix=bt709:out_range=tv",
          "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
          "-color_range", "tv", "-movflags", "+faststart", "-an"]
CODECS = {
    "h264": ("libx264", lambda crf: ["-crf", str(crf), "-preset", "veryslow", "-profile:v", "high", "-g", "54"]),
    "av1": ("libaom-av1", lambda crf: ["-crf", str(crf), "-b:v", "0", "-cpu-used", "3", "-row-mt", "1",
                                       "-tiles", "2x2", "-g", "54"]),
}
# (size, codec, crf)
JOBS = [(1536, "av1", 34), (1536, "h264", 21), (1024, "av1", 34), (1024, "h264", 21)]

src, out = sys.argv[1], sys.argv[2]
first = int(sys.argv[3]) if len(sys.argv) > 3 else 20
last = int(sys.argv[4]) if len(sys.argv) > 4 else 186
paths = [f"{src}/f_{i:04d}.png" for i in range(first, last + 1)]
missing = [p for p in paths if not glob.glob(p)]
assert not missing, missing[:5]

def frames(paths, size):
    rows = round(size * TOP_ROWS)
    for p in paths:
        im = Image.open(p).convert("RGBA")
        if im.size != (size, size):
            im = im.resize((size, size), Image.LANCZOS)
        a = np.asarray(im, dtype=np.float32)[:rows] / 255.0
        colour = a[..., :3] * a[..., 3:4]
        alpha = np.repeat(a[..., 3:4], 3, axis=2)
        yield np.ascontiguousarray((np.concatenate([colour, alpha], axis=0) * 255.0 + 0.5).clip(0, 255).astype(np.uint8))


def encode(paths, path, size, codec, crf):
    lib, params = CODECS[codec]
    rows = round(size * TOP_ROWS)
    writer = imageio_ffmpeg.write_frames(
        path, (size, rows * 2), fps=FPS, codec=lib, pix_fmt_in="rgb24", pix_fmt_out="yuv420p",
        macro_block_size=8, quality=None, output_params=params(crf) + COLOUR)
    writer.send(None)
    for frame in frames(paths, size):
        writer.send(frame)
    writer.close()


if __name__ == "__main__":
    for size, codec, crf in JOBS:
        name = f"reef-splash-{size}{'.av1' if codec == 'av1' else ''}.mp4"
        encode(paths, f"{out}/{name}", size, codec, crf)
        print(name, size, len(paths), "frames")
