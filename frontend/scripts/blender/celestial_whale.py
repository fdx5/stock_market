"""blender -b --factory-startup -P scripts/blender/celestial_whale.py
Generate one indexed, smoothly shaded primitive. glTF custom scalar attributes
identify inlaid surfaces and moving jaw, baleen and fins for the runtime skin shader.
"""
from pathlib import Path
from math import sin, cos, pi, exp, sqrt
import bpy
from mathutils import Vector as V

points, faces, styles, fins = [], [], [], []
jaw = []
mobile = 0
TAU = 2*pi

def patch(n, m, point, style, fin=0, closed=True):
    start = len(points)
    stride = m if closed else m+1
    for i in range(n+1):
        for j in range(stride):
            x,y,z = point(i/n, j/m)
            points.append((x,-z,y))
            styles.append(style)
            fins.append(fin)
            jaw.append(mobile(i/n,j/m) if callable(mobile) else mobile)
            if i and j<m:
                a = start+(i-1)*stride+j
                b = start+(i-1)*stride+(j+1)%stride
                faces.append((a,b,b+stride,a+stride))

def line(path, radius, style, fin=0, sides=6):
    path = list(map(V,path))
    frames = []
    up = V((0,1,0))
    for i,p in enumerate(path):
        d = (path[min(len(path)-1,i+1)]-path[max(i-1,0)]).normalized()
        u = d.cross(up).normalized()
        up = u.cross(d).normalized()
        frames.append((u,up))
    def section(t,a):
        k = round(t*(len(path)-1))
        u,v = frames[k]
        r = radius(t) if callable(radius) else radius
        return path[k]+r*(u*cos(a*TAU)+v*sin(a*TAU))
    patch(len(path)-1,sides,section,style,fin)

def jewel(p,rx,ry,rz,style,n=8):
    def sphere(t,a):
        v = (t-.5)*3.14
        return V(p)+V((rx*cos(v)*cos(a*TAU),ry*sin(v),rz*cos(v)*sin(a*TAU)))
    patch(n,2*n,sphere,style)

# x, dorsal line, belly, half beam. Cubic Hermite loft from rostrum to peduncle.
stations = [
    (-4.65,.28,.26,.04),(-4.58,.39,.05,.42),(-4.36,.48,-.23,.77),
    (-3.9,.58,-.56,1.02),(-3.28,.77,-.84,1.15),(-2.5,.98,-1.01,1.22),
    (-1.72,1.09,-1.05,1.19),(-.85,1.06,-.97,1.06),(.2,.91,-.74,.9),
    (1.2,.69,-.48,.66),(2.05,.48,-.3,.44),(2.8,.36,-.2,.25),
    (3.55,.33,-.12,.18),(4.17,.29,.015,.22),(4.47,.19,.1,.11)]
def body(x,a,offset=0):
    k = next((i for i,s in enumerate(stations[1:]) if s[0]>=x),len(stations)-2)
    p,q = stations[k:k+2]
    b,c = stations[max(0,k-1)],stations[min(len(stations)-1,k+2)]
    dx = q[0]-p[0]
    t = (x-p[0])/dx
    def at(j):
        return (p[j]+(q[j]-p[j])*t*t*(3-2*t)
                + t*(1-t)*dx*((1-t)*(q[j]-b[j])/(q[0]-b[0])-t*(c[j]-p[j])/(c[0]-p[0])))
    top,base,r = map(at,(1,2,3))
    return V((x,(top+base)*.5+((top-base)*.5+offset)*sin(a),(r+offset)*cos(a)))

# Cut the head on the curved lip line. The last ring shares positions
# with the trunk. The shader attenuates the rotation to zero at this ring.
def lip(x):
    u = min(1,max(0,(x+4.65)/2.1))
    return (.015-.24*u+.065*sin(u*4.67)) * (1-u**12)
def skull(u,v):
    x=-4.65+2.1*u
    a=lip(x)
    return body(x,pi-a+(pi+2*a)*v if mobile else a+(pi-2*a)*v)
def palate(u,v):
    x=-4.65+2.1*u
    p=body(x,lip(x))
    p.z*=2*v-1
    p.y+=(.125 if not mobile else -.12)*sin(pi*v)*sin(pi*u)
    return p
for mobile in [0,1]:
    patch(56,44,skull,0,closed=False)
    patch(56,20,palate,7,closed=False)
mobile=0
patch(105,88,lambda t,v:body(-2.55+7.02*t,TAU*v),0)
for side in [-1,1]:
    def skin(x,a,h=.008):
        p = body(x,a,h)
        p.z *= side
        return p

    def baleen(u,v):
        x=-4.28+1.73*u+(.17*v+.09*sin(pi*v))*(1-u)**3
        p=skin(x,lip(x),0)
        p.z*=.89-.075*sin(pi*v)-.23*(1-u)**4
        p.y+=(.055-.11*v)*sin(pi*u)
        return p
    mobile=lambda u,v:v
    patch(56,12,baleen,8,closed=False)
    mobile=1
    # Baleen lip, pleated throat and luminous lateral lines
    for j in range(15):
        def pleat(t):
            x = -4.57+t*(4.65-j*.08)
            return skin(x,-.2-j*.093-.41*sin(t*pi*.87)-.06*t,.001)
        line([pleat(i/56) for i in range(57)],lambda t:.004+.013*sin(pi*t),4)
    for j in range(2):
        mobile=j
        line([skin(x,lip(x)-.039*j,.012)
              for i in range(57) for x in [-4.65+2.1*i/56]],lambda t:.009+.017*sin(pi*t),[3,1][j])
    mobile=0
    for j in range(5):
        path=[]
        for i in range(81):
            t = i/80
            x = -2.5+t*(6.73-.17*j)
            a = -.216+j*.033+(.49+.135*j)*sin(pi*t)+.16*sin(7*t+j*.4)-.26*t
            path.append(skin(x,a,.016))
        line(path,lambda t:.002+(.018 if j in (0,4) else .009)*sin(pi*t),2 if j==2 else 1)
    # Arched gold diadem, tear-shaped eye and orbiting seed pearls
    for j in range(4):
        path=[]
        for i in range(53):
            t=i/52
            path.append(skin(-4.45+2.04*t+.38*j*sin(t*pi),.17+.12*j+.67*sin(t*pi)-.38*t,.017))
        line(path,lambda t:.003+.012*sin(pi*t),1 if j!=1 else 2)
    for j in range(3):
        path=[]
        for i in range(49):
            a=i*TAU/48
            path.append(skin(-2.4+(.19+.089*j)*cos(a),-.19+(.104+.046*j)*sin(a)+.046*cos(a),.018))
        line(path,.014 if j==0 else .009,1)
    eye=skin(-2.4,-.19,.024)
    jewel(eye,.155,.097,.056,3)
    jewel(eye+V((0,0,.045*side)),.084,.073,.029,5)
    jewel(eye+V((0,0,.07*side)),.024,.058,.012,3)
    for i in range(24):
        t=i/23
        jewel(skin(-4.39+5.2*t,.31+.25*sin(6*t)+.31*t,.014),.029,.029,.029,5 if i%3==0 else 1,4)

    # Long swept, scalloped pectorals and bifurcated flukes with gilt rays
    for tail in [False,True]:
        def wing(t,a):
            w=(.002+sin(pi*(.13+t*.87))**.68)
            if tail:
                x=4.19+.81*t+.57*w*cos(a)+.12*sin(13*pi*t)*t*max(0,cos(a))
                z=.045+2.37*t
                y=.14+.25*t+.53*t**3+.115*w*sin(a)-.27*side*t
            else:
                x=-1.37+2.85*t+.47*w*cos(a)+.083*sin(13*pi*t)*min(0,cos(a))
                z=.85+2.48*t-.28*sin(TAU*t)
                y=-.28-1.16*sin(t*2.13)+.18*w*sin(a)-.18*w*cos(a)
            return V((x,y,side*z))
        fin=0 if tail else 1
        patch(60,24,lambda t,v:wing(t,v*TAU),6,fin)
        for j in range(9):
            line([wing(i/46,j*pi/4) for i in range(47)],
                 lambda t:(.026 if j%4==0 else .011)*(.12+sin(t*3.08)**.6),
                 1 if j%2==0 else 2,fin,5)
        for j in range(4):
            path=[]
            for i in range(43):
                t=i/42
                path.append(wing(.84+.046*j,0)+V(((1.5+j*.34)*t,.18*sin(5*t+j)*t+.23*t,side*t*(.09+j*.13))))
            line(path,lambda t:.018*(1.01-t),2 if j%2 else 1,fin,5)
# Swept dorsal crest
patch(28,16,lambda t,a:(1.51+1.1*t+.61*(1-t)**1.8*cos(a*TAU),.47+.48*t,.154*(1-t)*sin(a*TAU)),6)
mesh=bpy.data.meshes.new("Aster")
mesh.from_pydata(points,[],faces)
for name,values in [("_inlay",styles),("_flipper",fins),("_jaw",jaw)]:
    mesh.attributes.new(name,"FLOAT","POINT").data.foreach_set("value",values)
mesh.polygons.foreach_set("use_smooth",[True]*len(faces))
mesh.update()
obj=bpy.data.objects.new("Aster",mesh)
bpy.context.collection.objects.link(obj)
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.context.view_layer.objects.active=obj
out=Path(__file__).resolve().parents[2]/"public/3d/celestial/aster.glb"
bpy.ops.export_scene.gltf(filepath=str(out),use_selection=True,export_attributes=True,export_materials="NONE",export_cameras=False)
