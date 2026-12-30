"""Generate linear material data, not a colour picture.
R = refractive density, G = gas pocket thickness, B = directional micro-polish.
python scripts/build_bubble_material.py <work directory> <basisu executable>
"""
import sys
import subprocess
from pathlib import Path
import cv2
import numpy as np

work = Path(sys.argv[1]).resolve()
root = Path(__file__).resolve().parents[1]/'frontend/public/3d/bubbles'
root.mkdir(parents=True,exist_ok=True)
size = 8192
rng = np.random.default_rng(20261230)
field = np.zeros((size,size,3),np.uint8)
# Periodic octaves keep the density continuous at every edge, including mip levels.
def clouds(scale):
    source = rng.random((scale,scale),dtype=np.float32)-.5
    step = size//scale
    return cv2.resize(np.pad(source,1,mode="wrap"),(size+2*step,size+2*step),
                      interpolation=cv2.INTER_CUBIC)[step:-step,step:-step]

base = clouds(8)
for octave,amp in [(16,.43),(32,.24),(64,.13),(128,.07),(512,.023)]:
    base += amp*clouds(octave)
x = np.arange(size,dtype=np.float32)[None,:]*np.float32(2*np.pi/size)
for j in range(0,size,128):
    y = np.arange(j,j+128,dtype=np.float32)[:,None]*np.float32(2*np.pi/size)
    q = base[j:j+128]
    phase = 6*x+5*y+3*np.sin(3*y+np.sin(x))+7*q
    streak = np.sin(phase)
    edge = np.exp(-np.square(5*(streak-.26)))
    field[j:j+128,:,2]=np.clip(118+60*q+34*streak+62*edge,0,255)
    field[j:j+128,:,0]=np.clip(120+38*q+16*np.cos(phase*10)+
        17*np.sin(1750*y+4*np.sin(2*x)+q*8),0,255)
# A distribution of bubbles, each storing optical path length through a sphere.
# The larger inclusions remain visible through the coarse mip levels.
for i in range(12900):
    radius=int(3+31*rng.random()**5+(48 if i%157==0 else 0))
    cx,cy=rng.integers(radius+1,size-radius-1,2)
    u,v=np.ogrid[-radius:radius+1,-radius:radius+1]
    mask=np.sqrt(np.maximum(0.,1.-(u*u+v*v)/(radius*radius)))
    patch=field[cy-radius:cy+radius+1,cx-radius:cx+radius+1,1]
    np.maximum(patch,(mask*255).astype(np.uint8),out=patch)
for length in [2048,8192]:
    pixels=field if length==size else cv2.resize(field,(length,length),interpolation=cv2.INTER_AREA)
    src=work/f'gel-{length}.png'
    assert cv2.imwrite(str(src),pixels,[cv2.IMWRITE_PNG_COMPRESSION,1])
    dst=root/f'gel-{length}-v1.ktx2'
    subprocess.run([sys.argv[2],'-ktx2','-q','222','-comp_level','1','-linear','-mipmap',
                    '-max_threads','8','-file',str(src),'-output_file',str(dst)],check=True)
    print(dst,dst.stat().st_size,flush=True)
