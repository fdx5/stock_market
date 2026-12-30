"""Rebuild the trading hall's repeatable architectural and furniture modules.
Blender 5.2 -b --factory-startup --python-exit-code 1 -P scripts/build_exchange_interior.py
Coordinates follow layout.json (metres, Y up). Each finish is one instancing batch.
"""
from math import sin, cos, tau, pi, radians, exp, copysign, sqrt
from pathlib import Path
import json
import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1] / "frontend"
PLAN = json.loads((ROOT / "src/exchange/layout.json").read_text(encoding="utf8"))
TARGET = ROOT / "public/3d/exchange-floor/interior-v6.glb"
bpy.ops.wm.read_factory_settings(use_empty=True)
parts = {}


def finish(name, rgb, metal=0, rough=.4, glow=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    bs = mat.node_tree.nodes["Principled BSDF"].inputs
    bs["Base Color"].default_value = (*rgb, 1)
    bs["Metallic"].default_value = metal
    bs["Roughness"].default_value = rough
    if glow:
        bs["Emission Color"].default_value = (*rgb, 1)
        bs["Emission Strength"].default_value = glow
    return mat


brass = finish("Satin", (.87, .55, .24), .88, .25)
steel = finish("Nickel", (.54, .56, .58), .88, .23)
bronze = finish("Gunmetal", (.105, .074, .054), .75, .31)
rubber = finish("Polymer", (.019, .021, .025), .23, .49)
hide = finish("Saddle", (.265, .091, .032), .025, .41)
cord = finish("Binding", (.35, .238, .146), 0, .72)
piping = finish("Welt", (.087, .034, .013), .02, .55)
oak = finish("Timber", (.42, .25, .145), .06, .36)
rug = finish("Wool", (.036,.092,.113), 0,.92)
ivory = finish("Boucle", (.82, .72, .61), 0, .87)
teal = finish("Velvet", (.025, .145, .16), 0, .78)
trav = finish("Limestone", (.77, .68, .56), 0, .44)
lamp = finish("Alabaster", (1, .57, .26), .04, .34, 3.6)


def polar(r, a, y, side=0):
    return Vector((r*sin(a)+side*cos(a), y, r*cos(a)-side*sin(a)))


def surface(mat, rows, smooth=True, cap=False, blade=False):
    # Each row is a cross section. Distance UVs keep grain at physical scale.
    verts, faces, shading, uv = parts.setdefault(mat, ([], [], [], []))
    base = len(verts)
    n = len(rows[0])
    v = 0
    for j, row in enumerate(rows):
        if j:
            v += (Vector(row[0])-Vector(rows[j-1][0])).length
        u = 0
        for i, (x, y, z) in enumerate(row):
            if i:
                u += (Vector(row[i])-Vector(row[i-1])).length
            verts.append((x, -z, y))
            if blade:
                # The centre and edges of each blade share one venation map.
                uv.append((i/(n-1), 1-j/(len(rows)-1)))
            else:
                uv.append((u, v))
            if j and i:
                k = base + j*n + i
                faces.append((k-n-1, k-n, k, k-1))
                shading.append(smooth)
    if cap:
        faces.extend([tuple(range(base+n-2, base-1, -1)), tuple(range(len(verts)-n, len(verts)-1))])
        shading.extend([False, False])


def occlusion(objects):
    # Bake short-range diffuse occlusion on the upholstery and hardware.
    verts, faces = [], []
    for obj in objects:
        mesh = obj.data
        base = len(verts)
        verts.extend(v.co[:] for v in mesh.vertices)
        faces.extend(tuple(i+base for i in p.vertices) for p in mesh.polygons)
    tree = BVHTree.FromPolygons(verts, faces)
    directions = []
    for i in range(24):
        r = sqrt((i+.5)/24)
        directions.append(Vector((r*cos(2.39996*i), r*sin(2.39996*i), sqrt(1-r*r))))
    for obj in objects:
        mesh = obj.data
        colors = mesh.color_attributes.new(name="Contact", type="BYTE_COLOR", domain="POINT")
        for v in mesh.vertices:
            p = v.co+v.normal*.001
            rotation = v.normal.to_track_quat("Z","Y")
            total = 0
            for direction in directions:
                dist = tree.ray_cast(p, rotation @ direction, .28)[3]
                if dist is not None:
                    total += 1-dist/.28
            gain = max(.15, 1-total/24)**1.45
            colors.data[v.index].color = (gain,gain,gain,1)
        mesh.color_attributes.render_color_index = 0


def commit(name):
    objects = []
    for mat, (vs, fs, smooth, coords) in parts.items():
        mesh = bpy.data.meshes.new(name + "_" + mat.name)
        mesh.from_pydata(vs, [], fs)
        mesh.materials.append(mat)
        mesh.polygons.foreach_set("use_smooth", smooth)
        uv = mesh.uv_layers.new(name="Surface")
        tile = .26 if mat in (hide, ivory, teal) else 1.3
        for loop in mesh.loops:
            a, b = coords[loop.vertex_index]
            if name == "Foliage":
                uv.data[loop.index].uv = (a,b)
            else:
                uv.data[loop.index].uv = (a/tile, b/tile)
        if mat in (hide, ivory, teal):
            # Use a metre-scaled weave on each panel, including the sides.
            # Adjacent loops on each projection share exactly the same UVs.
            for face in mesh.polygons:
                axis = max(range(3),key=lambda k:abs(face.normal[k]))
                a,b = [(1,2),(0,2),(0,1)][axis]
                for index in face.loop_indices:
                    p = mesh.vertices[mesh.loops[index].vertex_index].co
                    uv.data[index].uv = (p[a]/tile,p[b]/tile)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.000015)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        if name == "Foliage":
            colors = mesh.color_attributes.new(name="Crown", type="BYTE_COLOR", domain="POINT")
            for v in mesh.vertices:
                # Darken overlapping leaf bases and the inside of the trough.
                gain = .26+.74*min(1,max(0,(v.co.z-.74)*1.48))
                colors.data[v.index].color = (gain,gain,gain,1)
            mesh.color_attributes.render_color_index = 0
        obj = bpy.data.objects.new(mesh.name, mesh)
        bpy.context.collection.objects.link(obj)
        objects.append(obj)
    if name in ("Chair", "Settee", "Lounge", "Drawer", "Headset", "Ledger", "Succulent"):
        occlusion(objects)
    # Only the dense, soft upholstery gets a second tessellation. Retain
    # the original hardware and piping at every distance. Decimation follows
    # the curved silhouette and carries the same contact colours and UVs.
    if name in ("Chair","Settee","Lounge"):
        for obj in objects:
            if obj.active_material not in (hide,ivory,teal):
                continue
            lod = obj.copy()
            lod.name = "Distant_" + obj.name
            bpy.context.collection.objects.link(lod)
            decimate = lod.modifiers.new("Far upholstery", "DECIMATE")
            decimate.ratio = .41 if name == "Chair" else .31
            decimate.use_collapse_triangulate = True
    parts.clear()


def tube(mat, points, radius, n=8, closed=False):
    pts = [Vector(p) for p in points]
    rows = []
    axis = None
    for i, p in enumerate(pts):
        before = pts[i-1] if i or closed else p
        after = pts[(i+1) % len(pts)] if i+1 < len(pts) or closed else p
        t = (after-before).normalized()
        if axis is None:
            axis = Vector((0, 1, 0)) if abs(t.y) < .92 else Vector((1, 0, 0))
        axis = (axis-t*axis.dot(t)).normalized()
        other = t.cross(axis)
        r = radius[i] if isinstance(radius, list) else radius
        rows.append([p + r*(axis*cos(j*tau/n)+other*sin(j*tau/n)) for j in range(n+1)])
    surface(mat, rows + [rows[0]] if closed else rows, cap=not closed)


def turned(mat, pos, profile, n=24, ribs=0, amp=0):
    c = Vector(pos)
    surface(mat, [[c+polar(r+amp*cos(ribs*tau*i/n), tau*i/n, y) for i in range(n+1)]
                  for r, y in profile], cap=True)


def box(mat, center, size, angle=0, chamfer=0):
    x, y, z = [v/2 for v in size]
    b = min(chamfer, x*.8, y*.8, z*.8)
    rows = []
    for h, cut in ([(-y, b), (-y+b, 0), (y-b, 0), (y, b)] if b else [(-y,0),(y,0)]):
        sx, sz = x-cut, z-cut
        rows.append([Vector(center)+polar(j*sz, angle, h, i*sx)
                     for i, j in [(-1,1),(1,1),(1,-1),(-1,-1),(-1,1)]])
    surface(mat, rows, False, True)


def power(x, e):
    return copysign(abs(x)**e, x)


def upholstery(mat, center, size, tilt=0, bend=0, seam=False, detail=24, folds=.003, roll=.37, curve=0, lean=0):
    """Tailored superellipsoid, lumbar curve, corner tension folds and raised welt."""
    w, h, d = [v/2 for v in size]
    ox, oy, oz = center

    def point(t, phi, raised=0):
        # Equally spaced section samples, including the flat parts of the panel.
        k = (abs(cos(t))**5.6+abs(sin(t))**5.6)**(-1/5.6)
        u, v = cos(t)*k, sin(t)*k
        ring = power(cos(phi), roll)
        height = power(sin(phi), roll)
        x = u * (w*ring+raised)
        z = v * (d*ring+raised)
        tension = exp(-((abs(u)-.88)/.17)**2) * sin(42*u+4*v+3*height)
        z += folds*tension*v*ring
        y = h*height + folds*.34*sin(8*v+19*u)*height*ring
        # Corner folds disappear smoothly at the poles of the cushion.
        tuck = folds*exp(-((abs(u)-.73)/.18)**2)*ring
        z -= tuck*sin(31*u+height*5)*v*abs(height)**2
        # Saddle crown flattens below the sit bones. Evaluate in local metres
        # so the dimples meet continuously at the top of the cushion.
        if seam and d > h and mat == hide:
            y -= .008 * max(height, 0)**3 * exp(-((abs(x)-.083)/.078)**2-((z-.02)/.123)**2)
        y -= folds*height*(1-u*u)*(1-v*v)*ring
        z += tilt*y + bend*(x/w)**2 + curve*(y/h)**2
        return (ox+x*cos(lean)-y*sin(lean), oy+y*cos(lean)+x*sin(lean), oz+z)

    levels = [-1.57079,-1.55,-1.39,-1.12,-.8,-.49,-.22,-.066,0,.066,.22,.49,.8,1.12,1.39,1.55,1.57079] if detail>=40 else [-1.57079,-1.51,-1.24,-.87,-.42,-.11,0,.11,.42,.87,1.24,1.51,1.57079]
    # Form the cord from a continuous folded edge. Avoid putting a second
    # mesh nearly coplanar with the cushion, especially at shallow angles.
    profile = [(p, 0) for p in levels]
    if seam:
        k = levels.index(.22 if detail>=40 else .11)
        p = levels[k]
        dt = .0028 / (h * roll * sin(p)**(roll-1) * cos(p))
        profile[k:k+1] = [(p+dt*i, lift) for i,lift in
            [(-2,0),(-1.35,-.002),(-.78,.0017),(0,.003),(.78,.0017),(1.35,-.002),(2,0)]]
    surface(mat,[[point(i*tau/detail, p, lift) for i in range(detail+1)]
                 for p, lift in profile],True,True)


def chair():
    # Twin-wheel casters, elliptical five-ray base, telescoping gas lift.
    for i in range(5):
        a = i*tau/5
        tube(steel, [polar(r,a,y) for r,y in [(.03,.122),(.09,.12),(.20,.096),(.293,.081),(.306,.065)]],
             [.031,.026,.019,.016,.015], 8)
        c = polar(.305, a, .031)
        for s in (-1,1):
            tube(rubber, [c+polar(0,a,0,s*u) for u in [.004,.009,.021,.025]], [.024,.031,.031,.025], 10)
            tube(steel, [c+polar(0,a,0,s*u) for u in [.024,.026]], .012, 8)
        box(rubber, c+Vector((0,.025,0)), (.014,.045,.043), a)
    turned(steel,(0,0,0),[(.038,.076),(.057,.095),(.058,.127),(.036,.155),(.024,.164),(.024,.333)],16)
    turned(rubber,(0,0,0),[(.042,.135),(.039,.219),(.033,.228)],16)
    box(rubber,(0,.339,0),(.29,.076,.29),chamfer=.015)
    tube(steel,[(.05,.35,.05),(.17,.324,.05),(.22,.30,.04)],.007)
    box(rubber,(.228,.30,.04),(.072,.019,.038),chamfer=.005)
    upholstery(rubber,(0,.38,-.015),(.506,.055,.483),detail=16,folds=0)
    upholstery(hide,(0,.435,-.024),(.502,.106,.485),seam=True,detail=24)
    # Individual saddle stitches along the front welt.
    for i in range(30):
        x = -.174 + .012*i
        z = -.024 - .2425 * (1-abs(x/.251)**5.6)**(1/5.6)
        tube(piping,[(x-.004,.437,z+.0007),(x,.437,z-.0016),(x+.004,.437,z+.0007)],.00095,4)
    # Curved split back shell, cushioned lumbar, rolled top and headrest.
    upholstery(piping,(0,.798,.301),(.50,.532,.056),.15,-.063,detail=20,curve=.023)
    for j in range(3):
        y = .624+j*.173
        upholstery(hide,(0,y,.238+(y-.798)*.15),(.488,.183,.122),.15,-.06,detail=20,folds=.002)
    for side in (-1,1):
        tube(steel, [(side*x,y,z) for x,y,z in [(.065,.345,.09),(.074,.38,.23),(.087,.45,.275),(.13,.59,.30),(.174,.84,.307),(.166,.976,.343),(.147,1.002,.321)]],
             [.018,.023,.021,.014,.011,.01,.009])
        tube(brass,[(side*.074,.985,.32),(side*.074,1.14,.34)],.009)
        tube(steel,[(side*x,y,z) for x,y,z in [(.17,.367,.085),(.258,.387,.08),(.27,.419,.06),(.27,.552,.01),(.26,.602,-.018)]],
             [.017,.023,.021,.016,.02])
        upholstery(hide,(side*.26,.625,-.02),(.079,.048,.266),detail=12,folds=.0007)
        for by, bz in [(.84,.307),(.59,.30)]:
            tube(steel,[(side*(.174 if by>.7 else .13),by,bz-.032),(side*(.174 if by>.7 else .13),by,bz+.01)],.019,10)
    upholstery(hide,(0,1.155,.301),(.335,.152,.108),-.17,-.028,detail=16)
    tube(brass,[(-.149,.776,.306),(0,.776,.332),(.149,.776,.306)],.006)
    for z, w in [(.312,.185),(.31,-.185)]:
        tube(hide,[(w,.595,z-.034),(w,.76,z-.014),(w,.93,z+.021)],.003,5)
    # Twin leather welts on the curved rear panel and rotary lumbar adjuster.
    for side in [-1,1]:
        tube(hide,[(side*x,y,z) for x,y,z in [(.152,.556,.266),(.191,.63,.273),
            (.204,.74,.283),(.207,.91,.309),(.178,1.003,.335),(.131,1.047,.361)]],.004,5)
        tube(steel,[(side*.265,.569,.018),(side*.287,.569,.018)],.012,10)
    tube(bronze,[(.14,.361,.005),(.231,.357,.009),(.276,.342,.057)],.008,6)
    tube(rubber,[(.271,.342,.052),(.302,.337,.107)],[.013,.022],8)
    tube(steel,[(-.199,.405,.121),(-.21,.405,.121)],.032,12)
    tube(rubber,[(-.21,.405,.121),(-.228,.405,.121)],.027,12)
    commit("Chair")


def sofa(r, span, count, name):
    # Single module in a radial coordinate frame. Curvature follows the
    # retained plinth and rear walnut veneer, with room for rolled armrests.
    length = r*radians(span)
    width = (length-.386)/count
    upholstery(ivory,(0,.232,-.115),(length,.29,.832),detail=40,folds=.001)
    for j in range(count):
        x = (j+.5-count*.5)*width
        sit = .004*sin(j*7.29)
        upholstery(ivory,(x,.478+sit,-.237),(width-.009,.212+sit,.626),seam=True,detail=64,folds=.003)
        upholstery(ivory,(x,.749,.151+sit),(width-.005,.529+sit,.237),.18+sit*4,-.018,
                   detail=64,folds=.004,roll=.48)
        if j%2 == 0:
            # Rolled, pinched borders and the pull of a recessed centre button.
            side = 1 if x>0 else -1
            textile = teal if j%4==0 else hide
            cx, cy, cz = x+.039*side, .788+sit, -.078
            lean = .18 if x>0 else -.13
            def puff(a, b, facing):
                rnd = (abs(a)**6+abs(b)**6)**(1/6)
                flat = max(0,1-rnd**3)
                depth = .017+.087*flat**.65
                tuck = .043*exp(-11*(a*a+b*b))
                crease = .013*sin(21*a+4*b)*exp(-((abs(b)-.84)/.15)**2)*abs(a)
                crease += .009*cos(18*b+2*a)*abs(b)**3*abs(a)**3
                lx, ly = a*.216, b*.206
                return (cx+lx*cos(lean)-ly*sin(lean), cy+ly*cos(lean)+lx*sin(lean),
                        cz+ly*.36+facing*(depth-tuck+crease))
            def rim(i, size=1):
                t = i*tau/56
                k = size*(abs(cos(t))**6+abs(sin(t))**6)**(-1/6)
                return k*cos(t), k*sin(t)
            rings = [.002,.09,.17,.26,.38,.51,.64,.74,.82,.89,.94,.98,1]
            layers = [[puff(*rim(i,r),face) for i in range(57)]
                      for face in (-1,1) for r in (rings if face==-1 else reversed(rings))]
            surface(textile,layers,True,True)
            tube(cord,[puff(*rim(i),0) for i in range(56)],.003,6,True)
            tube(textile,[(cx,cy,cz-.058),(cx,cy,cz-.066),(cx,cy,cz-.069)],[.014,.014,.009],16)
    for k in [-1,1]:
        x = k*(length/2-.095)
        upholstery(ivory,(x,.37,-.103),(.196,.56,.80),detail=40)
        upholstery(hide,(x,.68,-.097),(.193,.123,.806),seam=True,detail=40)
    for vs, _, _, _ in parts.values():
        for i,(x,negz,y) in enumerate(vs):
            p = polar(r-negz,x/r,y)
            vs[i] = (p.x,-p.z,p.y)
    if name == "Settee":
        # Woven runners follow the gallery arc, flush under the return sofa.
        # The centre and borders share vertices. Stacked layers would
        # flicker when the gallery is viewed at a shallow angle.
        ticks=[0,.053,.074,.105,.114,3.506,3.515,3.546,3.567,3.62]
        ticks[5:5]=[.114+3.392*j/52 for j in range(1,52)]
        cuts=[0,.053,.074,.105,.114,1.506,1.515,1.546,1.567,1.62]
        for j,(z0,z1) in enumerate(zip(cuts,cuts[1:])):
            for k,(x0,x1) in enumerate(zip(ticks,ticks[1:])):
                depth=min(j,len(cuts)-2-j,k,len(ticks)-2-k)
                mat=ivory if depth in (1,3) else rug
                surface(mat,[[polar(24.36+z,(x-1.81)/25.65,.012)
                              for x in (x0,x1)] for z in (z1,z0)],False)
        for side in [-1,1]:
            a = radians(side*4.55)
            for j in range(8):
                angle=a+side*.0034*j
                box(oak,polar(26.395,angle,1.83),(.065,3.37,.093),angle,.008)
            box(bronze,polar(26.323,a,1.895),(.16,1.52,.081),a,.017)
            p=polar(26.215,a,1.89)
            turned(lamp,p,[(.058,-.54),(.073,-.47),(.073,.47),(.058,.54)],32,8,.006)
            for sign in [-1,1]:
                y=p.y+sign*.507
                tube(brass,[polar(26.21,a,y),polar(26.4,a,y)],.038,10)
                turned(brass,(p.x,y,p.z),[(.076,-.055),(.084,-.03),(.084,.03),(.076,.055)],24)
    commit(name)


def vault():
    # One 30-degree bay. Preserve the central 48cm vertical data channel.
    col = PLAN["radii"]["column"]
    origin = (0, 0, col)
    turned(trav, origin, [(.70,.215),(.728,.255),(.71,.315),(.676,.374),
                         (.64,.416),(.625,.51),(.601,.575),(.591,.69)], 144, 36, .012)
    for y, r in [(.24,.735),(.56,.643),(.68,.611),(15.7,.68),(15.89,.79),(16.22,.904)]:
        turned(brass,(0,0,col+(.34 if y>15 else 0)),[(r-.045,y-.033),(r,y-.012),(r,y+.012),(r-.045,y+.032)],64)
    # Reeded shaft with separate shadow channels and turned necking rings.
    for j in range(36):
        a = tau*j/36
        if cos(a) < -.82:
            continue
        tube(trav, [polar(r,a,y)+Vector(origin) for r,y in [
            (.564,.6),(.565,.74),(.542,1.48),(.54,14.94),(.58,15.5),(.631,15.76)]],
            [.029,.039,.039,.039,.043,.048],8)
    for y in [1.43,4.07,6.28,8.57,10.79,13.03,15.28]:
        turned(bronze,(0,0,col+.068),[(.566,y-.034),(.59,y-.026),(.59,y+.026),(.566,y+.034)],56)
        turned(brass,(0,0,col+.068),[(.59,y-.009),(.597,y-.005),(.597,y+.005),(.59,y+.009)],56)
    turned(bronze,(0,0,col+.34),[(.575,15.65),(.635,15.75),(.755,15.96),(.92,16.26),
                           (.93,16.36),(.85,16.41)],96,24,.018)
    # Branching load paths and recessed lines of light below each arch.
    for sign in [-1,1]:
        for j in range(3):
            path = []
            for k in range(25):
                u = k/24
                a = sign*radians(14.95)*u**1.6
                h = 15.71 + (3.17-j*.16)*(1-(1-u)**2)
                path.append(polar(col-.49*u-.09-j*.16,a,h))
            tube(oak if j==1 else bronze,path,[.124-.068*k/24 for k in range(25)],10)
            tube(brass,[p+Vector((0,-.073,-.053)) for p in path],.023,7)
        # Sweeping wishbone under the long roof ribs. Tie rods at the splice plates.
        path=[]
        for k in range(37):
            u=k/36
            path.append(polar(col-.18-16.0*max(0,(k-2)/34),0,16.13+3.09*(1-(1-min(1,u*2.55))**2.25)-.18*u,
                              sign*(.245+.40*sin(pi*u)**1.4)))
        tube(bronze,path,[.145-.083*k/36 for k in range(37)],10)
        tube(brass,[p+Vector((0,-.082,0)) for p in path],.028,8)
        for k in [7,10,13,17,21,25,29,33]:
            p = path[k]
            tube(steel,[p,Vector((0,p.y+.48,p.z))],.025,6)
            tube(brass,[p-Vector((0,0,.073)),p+Vector((0,0,.073))],.14 if k<14 else .108,10)
    for j in range(15):
        a=tau*j/15
        tube(brass,[polar(r,a,y)+Vector((0,0,col+.34)) for r,y in [(.632,15.72),(.69,15.88),(.875,16.15),(.934,16.29)]],.023,7)
    commit("Vault")


def stairs():
    for f in PLAN["walk"]["flights"]:
        a,b = radians(f["aFrom"]),radians(f["aTo"])
        dr = f["r1"]-f["r0"]
        mid = (f["r0"]+f["r1"])/2
        h = f["y1"]-f["y0"]
        count = f["steps"]
        direction = 1 if b>a else -1
        for k in range(count):
            start = a+(b-a)*k/count
            top = f["y0"]+h*(k+1)/count
            # Eased leading edge, inlaid traction strips and recessed oak riser.
            box(oak,polar(mid,start+.004*direction,top-.11),(.041,.129,dr-.02),start,.006)
            box(bronze,polar(mid,start,top-.041),(.057,.028,dr),start,.005)
            box(lamp,polar(mid,start-.00145*direction,top-.047),(.011,.011,dr-.082),start)
            # Recessed fastener caps at both ends of each nosing.
            for r in [mid-dr/2+.093,mid+dr/2-.093]:
                point=polar(r,start+.045*direction/r,top)
                turned(steel,point,[(.011,.002),(.011,.005),(.008,.007)],8)
            for dx in [.034,.056]:
                box(brass,polar(mid,start+dx*direction/mid,top+.003),(.009,.004,dr-.053),start)
        for side,r in [(-1,f["r0"]-.03),(1,f["r1"]+.03)]:
            path = [polar(r,a+(b-a)*k/48,f["y0"]+h*k/48+1.04) for k in range(49)]
            tube(oak,path,.046,12)
            tube(brass,[p-Vector((0,.051,0)) for p in path],.018,7)
            for k in range(9):
                u = .026+.948*k/8
                angle = a+(b-a)*u
                y = f["y0"]+h*u
                pos = polar(r+side*.045,angle,y)
                tube(bronze,[pos+Vector((0,j,0)) for j in [-.27,.085,.95,1.012]], [.028,.022,.014,.024],8)
                for height in [-.229,-.104,.16,.87,.993]:
                    tube(brass,[polar(r+side*offset,angle,y+height) for offset in [-.016,.062,.079]],
                         [.029,.03,.022],8)
                tube(brass,[polar(r,angle-.002,y+1.04-h*.002/(b-a)),polar(r,angle+.002,y+1.04+h*.002/(b-a))],.052,10)
            for end in (0,-1):
                tip=path[end]
                forward=(tip-path[1 if end==0 else -2]).normalized()
                tube(brass,[tip+forward*t for t in [-.013,.012,.036,.046]],
                     [.047,.052,.039,.011],12)
            # The slim rubber gasket is trapped between glass and the timber rail.
            tube(rubber,[p-Vector((0,.072,0)) for p in path],.011,6)
    commit("Stair")


def rail():
    # Single 5-degree cast baluster with recessed glass clamps.
    for x in [-.06,.06]:
        tube(bronze,[Vector((x*width,y,offset)) for width,y,offset in
                     [(1,.072,0),(.88,.18,0),(.32,.49,-.028),(.32,.67,-.028),(.8,1.01,0),(1,1.06,0)]],
             [.023,.016,.012,.012,.014,.021],7)
    for y in [.115,.553,1.021]:
        box(brass,(0,y,.008),(.162 if y!=.553 else .079,.05,.079),chamfer=.009)
        tube(steel,[(0,y,-.031),(0,y,-.04)],.011,8)
    # Lower shoe anchor and the visible hex sockets in the glass clamps.
    box(bronze,(0,.082,.012),(.181,.068,.094),chamfer=.009)
    for y in [.115,1.021]:
        for x in [-.046,.046]:
            tube(steel,[(x,y,-.031),(x,y,-.046)],.014,8)
            tube(rubber,[(x,y,-.046),(x,y,-.048)],.006,6)
    # Rubber glazing shoes and the two visible borders of the clamping plate.
    for y in [.115, 1.021]:
        box(rubber, (0,y,.051), (.146,.043,.008), chamfer=.002)
        for side in [-1,1]:
            box(bronze, (side*.07,y,-.032), (.004,.033,.003))
    commit("Rail")


def bank(row):
    desk = next(d for d in PLAN["desks"] if d["row"]==row)
    r = desk["r"]
    a,b = radians(desk["a0"]),radians(desk["a1"])
    for sign, edge in [(-1,a),(1,b)]:
        box(oak,polar(r+.353,edge,.75,sign*.018),(.042,.056,.874),edge,.01)
        box(bronze,polar(r+.35,edge,.07,sign*.01),(.038,.089,.818),edge,.006)
        for j in range(14):
            c=polar(r+.35+(j-6.5)*.0485,edge,.398,sign*.012)
            tube(oak,[c+Vector((0,y,0)) for y in [-.28,-.252,.26,.313]], [.012,.022,.022,.012],7)
    # Curved, ribbed walnut modesty panel under the acoustic screen.
    n=round((b-a)*r/.084)
    for j in range(1,n):
        u=j/n
        angle=a+(b-a)*u
        box(oak,polar(r-.064,angle,.404),(.041,.604,.027),angle)
    for y in [.095,.37,.424,.695,1.058]:
        tube(brass if y!=.695 else bronze,[polar(r-(.117 if y>1 else .087),a+(b-a)*k/42,y) for k in range(43)],
             .014 if y!=.695 else .025,6)
    tube(lamp,[polar(r-.089,a+(b-a)*k/42,.671) for k in range(43)],.005,5)
    commit("Bank"+str(row))


def pedestal():
    for y, height in [(.146,.246),(.365,.177),(.525,.129)]:
        box(oak,(0,y,.26),(.391,height,.028),chamfer=.006)
        box(bronze,(0,y+height*.24,.277),(.177,.028,.011),chamfer=.004)
        tube(brass,[(-.08,y+height*.24,.282),(-.065,y+height*.24,.297),
                    (.065,y+height*.24,.297),(.08,y+height*.24,.282)],.006,6)
    tube(steel,[(.145,.526,.271),(.145,.526,.282)],.012,10)
    box(rubber,(.145,.526,.282),(.003,.013,.002))
    box(bronze,(0,.033,.171),(.397,.055,.152),chamfer=.005)
    commit("Drawer")



def cables():
    # One of twelve bays. Pairs of triangulated braces are seated in machined
    # clevises. All struts terminate inside the drum's lipped casing.
    for r, y in [(1.95,.48),(1.95,.85),(2.49,2.14),(2.49,2.95),
                 (4.37,14.62),(4.37,15.97),(4.97,18.57),(6.51,19.02)]:
        tube(steel if y<1 else brass,[polar(r,radians(i/2),y) for i in range(-30,31)],.022,8)
    for lo,hi,r0,r1 in [(1,2.13,1.8,2.24),(2.96,3.52,2.22,2.37),
                        (5.06,6.4,1.72,2.09),(9.43,10.72,2.64,3.09),
                        (13.55,14.61,3.47,4.06),(16.0,18.59,4.14,4.73)]:
        for sign in (-1,1):
            p = polar(r0,sign*.025,lo)
            q = polar(r1,sign*.191,hi)
            tube(bronze,[p,p.lerp(q,.09),p.lerp(q,.91),q],[.062,.044,.031,.053])
            for a,b in [(p,q),(q,p)]:
                tube(brass,[a.lerp(b,k) for k in [0,.018,.083,.094]],[.079,.08,.066,.047],10)
        for r,y in [(r0,lo),(r1,hi)]:
            box(steel,(0,y,r),(.23,.086,.188),chamfer=.018)
            for dx in [-.061,.061]:
                tube(brass,[(dx,y,r+.086),(dx,y,r+.114)],.024,6)
        tube(steel,[(0,lo,r0),(0,hi,r1)],.023,10)
    # Return-air grille around the light well and the crown reflector.
    for j in range(14):
        t=radians((j+.5)*30/14-15)
        box(bronze,polar(1.925,t,.67),(.035,.33,.085),t+.28)
        box(brass,polar(4.277,t,14.55),(.04,.117,.33),t)
        box(oak,polar(5.98,t,19.004),(.114,.084,.91),t)
    for ring in PLAN["tower"]["rings"]:
        y=ring["y"]+ring["h"]/2+.19
        r=ring["r"]
        tube(steel,[polar(r+.13,radians(i/2),y) for i in range(-30,31)],.032)
        for j in range(-3,4):
            t=radians(j*4.2)
            box(bronze,polar(r-.04,t,y),(.093,.081,.36),t,.014)
            p=polar(r+.14,t,y)
            tube(brass,[p,polar(r+.168,t,y)],.026,6)
    commit("Drum")


def roof_truss():
    # A 7.5 degree glazing bar with insulated caps, fin plates, fasteners,
    # paired tie rods and narrow shadow gaps beneath the skylight.
    for x in [-.048,.048]:
        tube(steel,[(x,19.793,6.64),(x,19.793,21.53)],.012,6)
    for i in range(10):
        r=7.2+i*1.55
        box(bronze,(0,19.752,r),(.203,.054,.203),chamfer=.012)
        for sign in [-1,1]:
            tube(brass,[(sign*.062,19.74,r),(sign*.062,19.707,r)],.027,6)
    for i in range(5):
        r=7.2+i*3.1
        tube(bronze,[(0,19.744,r),(0,19.451,r+1.55),(0,19.744,r+3.1)],.022,8)
        tube(steel,[(0,19.45,r+1.55),(0,19.747,r+1.55)],.019)
        tube(brass,[(-.068,19.454,r+1.55),(.068,19.454,r+1.55)],.046,8)
        # Paired splice plates around the pin and projecting hex nuts.
        for side in [-1,1]:
            box(bronze,(side*.043,19.478,r+1.55),(.009,.132,.174),chamfer=.004)
            tube(steel,[(side*.068,19.454,r+1.55),(side*.083,19.454,r+1.55)],.023,6)
    commit("Roof")


def windows():
    # Reproduce the clear spans from build_exchange_atrium.build_perimeter.
    # Only draw frames where the wall has glazing, preserving paintings.
    wall=PLAN["radii"]["wall"]
    levels=[0,*PLAN["levels"],PLAN["room"]["height"]-.05]
    for level,(lo,hi) in enumerate(zip(levels,levels[1:])):
        hi-=.45
        blocked=[(w["t"]-4.3,w["t"]+4.3) for w in PLAN["artWalls"] if w["level"]==level]
        end=6.7 if level else 9.6
        blocked.extend([(0,end),(113.3,126.7),(233.3,246.7),(360-end,360)])
        spans=[] if level else [(-9,9)]
        cursor=0
        for a,b in sorted(blocked):
            if a-cursor>=8.5:
                pad=min(3.2,(a-cursor)*.22)
                spans.append((cursor+pad,a-pad))
            cursor=max(cursor,b)
        for a,b in spans:
            a,b=radians(a),radians(b)
            n=max(2,round((b-a)*(wall-.14)/1.55))
            transom=lo+(hi-lo)*.68
            for j in range(n+1):
                t=a+(b-a)*j/n
                box(bronze,polar(wall-.221,t,(lo+hi)/2),(.09,hi-lo-.32,.087),t,.012)
                box(steel,polar(wall-.268,t,(lo+hi)/2),(.026,hi-lo-.36,.014),t)
                for y in [lo+.29,transom,hi-.245]:
                    box(brass,polar(wall-.27,t,y),(.112,.093,.024),t,.006)
                    tube(bronze,[polar(wall-.284,t,y),polar(wall-.294,t,y)],.018,6)
            for r,y,size,mat in [(wall-.246,lo+.212,.034,oak),(wall-.196,transom,.024,steel),
                                 (wall-.214,hi-.203,.049,bronze),(wall-.234,hi-.264,.013,lamp)]:
                tube(mat,[polar(r,a+(b-a)*j/(3*n),y) for j in range(3*n+1)],size,6)
    commit("Casement")


def terminal():
    # Per-display hardware in local monitor coordinates. No geometry over
    # the active pixels or the click surface.
    box(bronze,(0,-.156,-.004),(.553,.014,.021),chamfer=.004)
    box(steel,(0,-.156,.008),(.059,.003,.003))
    box(lamp,(.249,-.156,.008),(.006,.002,.003))
    box(rubber,(0,0,-.042),(.368,.186,.024),chamfer=.01)
    for i in range(-5,6):
        box(steel,(i*.027,.082,-.054),(.014,.002,.003))
    tube(steel,[(-.048,0,-.069),(.048,0,-.069)],.024,8)
    # Slotted metal return along the back of the case, with latch buttons.
    for side in (-1,1):
        box(steel,(side*.274,0,-.007),(.004,.312,.006))
        box(steel,(side*.131,.161,-.007),(.255,.003,.006))
    for x in [.167,.182,.197,.212]:
        box(rubber,(x,-.164,-.006),(.009,.004,.007))
    commit("Panel")


def accessories():
    # Swivelling monitor-foot hub and cable conduit behind the keyboard.
    turned(bronze,(0,.78,.08),[(.112,0),(.113,.008),(.084,.014),(.056,.018)],24)
    turned(steel,(0,.78,.08),[(.049,.018),(.048,.054),(.034,.064)],20)
    tube(rubber,[(0,.83,.08),(-.032,.892,.076),(-.031,.976,.087),(0,1.03,.081)],.012,6)
    for sign in (-1,1):
        tube(rubber,[(sign*x,y,z) for x,y,z in [(.046,1.04,.081),(.077,.928,.065),(.145,.805,.041),(.192,.761,.031)]],.004,6)
    commit("Hub")


def saddle_stitch():
    # One shared insert per .76 x .34 m desk pad. Linen sits just above a
    # recessed burnished crease. Round the thread path around all four corners.
    thread = finish("Flax", (.52,.344,.182), 0, .73)
    thread.use_backface_culling = False
    path = []
    for k, (x,z) in enumerate([(.355,.145),(-.355,.145),(-.355,-.145),(.355,-.145)]):
        for j in range(9):
            a = (k+j/8)*pi/2
            path.append(Vector((x+.014*cos(a),0,z+.014*sin(a))))
    path.append(path[0])
    groove = []
    for a,b in zip(path,path[1:]):
        delta = b-a
        side = Vector((delta.z,0,-delta.x)).normalized()
        groove.append([a+Vector((0,.00065,0))+side*w for w in (-.00175,.00175)])
        n = max(1,round(delta.length/.0074))
        for i in range(n):
            if delta.length < .003 and len(groove)%2 == 0:
                continue
            surface(thread,[[a+delta*((i+s)/n)+side*w+Vector((0,.00112,0))
                             for w in (-.00072,.00072)] for s in (.1,.86)])
    crease = finish("Crease", (.046,.016,.007), 0, .58)
    crease.use_backface_culling = False
    surface(crease,groove+[groove[0]])
    commit("Stitch")


def canopy(rng, greens):
    # Fans of Strelitzia. Petioles emerge from the same crown, then open
    # into individually curled blades. Keep the centre below the paintings.
    for angle in [-9.6,-8.2,-5.8,-3.9,-2.8,-.8,1.4,3.1,4.3,6.7,8.9,9.9]:
        t = radians(angle)
        crown = polar(rng.uniform(20.46,20.54),t,.735)
        size = (.78+.48*(abs(angle)/10)**2)*rng.uniform(.88,1.12)
        for i in range(7):
            theta = t+pi/2+(i%2)*pi+rng.uniform(-.96,.96)
            spread = i/6
            rise = size*(.88-.48*spread)*rng.uniform(.84,1.18)
            reach = (.05+.17*spread)*rng.uniform(.8,1.13)
            start = crown + polar(reach, theta, rise*.56)
            stem = [crown, crown+polar(.23*reach, theta, rise*.28), start]
            extent = (.23+.24*spread)*size
            width = rng.uniform(.068,.107)*size
            twist = rng.uniform(-.62,.62)
            phase = rng.random()*tau
            rows = []
            for j in range(21):
                s = j/20
                w = width*(.014+sin(pi*s**.87)**.71)
                centre = start+polar(extent*(.46*s+.54*s*s),theta,
                    rise*(1.22*s-(.55+.54*spread)*s*s),sin(pi*s)*twist*.069)
                fold = cos(s*2.8)*.32+.08
                row = []
                for k in (-1,-.65,-.29,0,.29,.65,1):
                    # Raised rib, rolled margins and asymmetric corrugation.
                    offset = .05*abs(k)+fold*k*k+.09*sin(phase+19*s+3*k)*k*k
                    offset += twist*s*k + (.052 if k == 0 else 0)
                    row.append(centre+polar(-offset*w,theta,offset*w+.012*abs(k)*sin(pi*s),k*w))
                rows.append(row)
                if j%2 == 0 and 0 < j < 20:
                    stem.append(row[3])
            surface(greens[rng.choice([0,0,1,1,2])],rows,blade=True)
            tube(greens[2],stem,[.008,.006,.004]+[.0034-.0003*j for j in range(9)],5)


def greenery():
    # Individual curved blades emerging from the existing stone trough.
    import random
    rng=random.Random(304)
    greens=[finish("Leaf"+str(i),c,0,.43) for i,c in enumerate([
        (.018,.091,.041),(.065,.195,.063),(.132,.265,.084)])]
    for i in range(136):
        t=radians(rng.uniform(-10.4,10.4))
        base=polar(rng.uniform(20.415,20.58),t,.741)
        theta=rng.random()*tau
        h=rng.uniform(.24,.69)
        reach=rng.uniform(.09,.31)
        width=rng.uniform(.034,.067)
        rows=[]
        for j in range(9):
            s=j/8
            tip=base+polar(reach*s*s,theta,h*(1.67*s-.89*s*s))
            w=width*(.024+sin(pi*s)**.78)
            rows.append([tip+polar(.22*w*abs(k),theta,.24*w*abs(k),k*w) for k in [-1,0,1]])
        mat=rng.choice(greens)
        mat.use_backface_culling=False
        surface(mat,rows,blade=True)
    canopy(rng, greens)
    commit("Foliage")


def desk_objects():
    """Three interchangeable sets of personal equipment, in desk-local metres."""
    paper = finish("Cotton", (.72,.693,.602),0,.83)
    enamel = finish("Enamel",(.074,.157,.173),.16,.23)
    ink = finish("Ink",(.035,.056,.071),.04,.75)
    # A bound order pad with engraved pencil, page block and indexed tabs.
    box(enamel,(0,.004,0),(.177,.008,.203),chamfer=.003)
    for i in range(3):
        box(paper,(0,.009+i*.002,0),(.168,.0019,.194),.012*i)
    for i in range(5):
        box(ink,(.017,.014,-.063+i*.022),(.095,.0007,.0012))
        box(ink,(-.052,.014,-.063+i*.022),(.017,.0007,.0012))
    box(ink,(.006,.014,-.079),(.123,.0008,.006))
    for i in range(9):
        tube(steel,[(-.079+.009*cos(j*tau/10),.010+.009*sin(j*tau/10),-.081+i*.02) for j in range(10)],.0012,4,True)
    for i in range(2):
        box(brass,(.085,.011,.02+i*.033),(.017,.002,.021))
    for a,b,mat,r0,r1 in [(-.07,-.056,brass,.0007,.004),(-.056,.053,ink,.004,.004),
                           (.053,.061,brass,.0044,.0044),(.061,.071,ink,.004,.003)]:
        tube(mat,[(.03+z*.47,.018,z) for z in [a,b]],[r0,r1],9)
    commit("Ledger")

    # Low-profile headset with swivel yokes, pads, ear cups and a flexible mic.
    for side in [-1,1]:
        cx=side*.064
        turned(rubber,(cx,.001,.041),[(.032,0),(.042,.005),(.045,.018),(.04,.023),(.025,.021)],20)
        turned(bronze,(cx,.022,.041),[(.038,0),(.041,.006),(.034,.019),(.029,.022)],24)
        turned(steel,(cx,.041,.041),[(.028,0),(.028,.002),(.025,.003)],24)
        turned(rubber,(cx,.044,.041),[(.024,0),(.022,.004),(.01,.005)],24)
        for sign in (-1,1):
            tube(steel,[(cx,.028,-.024),(cx+sign*.03,.027,.002),(cx+sign*.041,.024,.04)],.0032,6)
    for mat,radius,a,b in [(rubber,.006,0,pi),(bronze,.009,.39,pi-.39)]:
        tube(mat,[(.068*cos(t),.026,-.02-.077*sin(t)) for t in
                  [a+(b-a)*i/24 for i in range(25)]],radius,8)
    tube(rubber,[(-.075,.03,.043),(-.072,.041,.077),(-.042,.025,.096),(.017,.012,.101)],.003)
    tube(rubber,[(.013,.012,.101),(.039,.01,.101)],[.007,.006])
    commit("Headset")

    # Glazed ceramic planter with a turned lip, potting soil and folded leaves.
    turned(enamel,(0,0,0),[(.039,0),(.042,.002),(.056,.086),(.057,.093),(.052,.095),(.051,.087)],32)
    turned(brass,(0,0,0),[(.055,.075),(.056,.076),(.056,.08),(.055,.081)],32)
    turned(ink,(0,0,0),[(.051,.084),(.051,.087)],20)
    leaf=finish("Jade",(.046,.186,.072),0,.39)
    leaf.use_backface_culling=False
    for i in range(26):
        a=2.39996*i
        size=.079-i*.002
        rows=[]
        for j in range(9):
            t=j/8
            center=polar(size*t,a,.085+.011*sin(5*i)*t+(.091+i*.0014)*t-size*t*t*.85)
            w=.014*(sin(pi*t)+.03)
            rows.append([center+polar(.003*abs(k),a,.23*w*abs(k),k*w) for k in (-1,0,1)])
        surface(leaf,rows)
    commit("Succulent")


desk_objects()
cables()
roof_truss()
windows()
terminal()
accessories()
greenery()
saddle_stitch()
chair()
sofa(19.55,15,5,"Lounge")
sofa(25.65,6,3,"Settee")
vault()
stairs()
rail()
for row in range(3):
    bank(row)
pedestal()
bpy.ops.export_scene.gltf(filepath=str(TARGET), export_format="GLB", export_yup=True,
                          export_apply=True, export_meshopt_compression_enable=True,
                          export_normals=True, export_texcoords=True, export_materials="EXPORT")
print("Interior", TARGET, TARGET.stat().st_size)
