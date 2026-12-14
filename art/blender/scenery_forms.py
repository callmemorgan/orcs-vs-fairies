"""Botanical and weathered forms for the environment models only."""
import math
from mathutils import Vector
import common as C


def branch(name, points, radii, mat, sides=10):
    """A tapered, gently fluted branch swept along a centerline."""
    verts=[]
    for j, point in enumerate(points):
        p=Vector(point)
        tangent=Vector(points[min(j+1,len(points)-1)])-Vector(points[max(0,j-1)])
        tangent.normalize()
        axis=Vector((0,1,0)) if abs(tangent.y)<.9 else Vector((1,0,0))
        u=tangent.cross(axis).normalized();v=tangent.cross(u).normalized()
        for i in range(sides):
            a=i*math.tau/sides;r=radii[j]*(1+.065*math.sin(i*2.4+j*.4))
            verts.append(tuple(p+(u*math.cos(a)+v*math.sin(a))*r))
    faces=[tuple(range(sides-1,-1,-1))]
    for j in range(len(points)-1):
        for i in range(sides):
            a=j*sides+i;b=j*sides+(i+1)%sides
            faces.append((a,b,b+sides,a+sides))
    faces.append(tuple((len(points)-1)*sides+i for i in range(sides)))
    obj=C.mesh(name,verts,faces,mat)
    for poly in obj.data.polygons:poly.use_smooth=len(poly.vertices)==4
    return obj


def blade(name, points, widths, mat):
    """Folded, tapering grass or reed blade, with a raised center ridge."""
    verts=[]
    for j,p in enumerate(points):
        tangent=Vector(points[min(j+1,len(points)-1)])-Vector(points[max(0,j-1)])
        lateral=tangent.cross(Vector((0,0,1)))
        if lateral.length<.001:lateral=Vector((1,0,0))
        lateral.normalize();p=Vector(p)
        verts.extend([tuple(p-lateral*widths[j]),tuple(p+Vector((0,0,widths[j]*.23))),tuple(p+lateral*widths[j])])
    faces=[]
    for j in range(len(points)-1):
        for side in range(2):a=j*3+side;faces.append((a,a+1,a+4,a+3))
    return C.mesh(name,verts,faces,mat)


def frond(name, start, angle, length, width, mat):
    """Ridged evergreen fan with a saw-toothed edge and a drooping tip."""
    verts=[];steps=12
    for j in range(steps+1):
        t=j/steps;span=width*(math.sin(math.pi*t)**.65)*(.80 if j%2 else 1.08)
        z=.12*length*math.sin(math.pi*t)-.15*length*t*t
        for y,raise_z in ((-span,0),(0,.05*length),(span,0)):
            x=t*length
            verts.append((start[0]+math.cos(angle)*x-math.sin(angle)*y,start[1]+math.sin(angle)*x+math.cos(angle)*y,start[2]+z+raise_z))
    faces=[]
    for j in range(steps):
        a=j*3;faces.extend(((a,a+3,a+4,a+1),(a+1,a+4,a+5,a+2)))
    return C.mesh(name,verts,faces,mat)


def fissure(name, points, mat, width=.008):
    return C.curve(name,points,width,mat)


def leafy_cluster(name, center, size, mats, rng, count=28, proportions=(1,1,1), leaf_scale=1):
    """Overlapping lobed leaves build a broad, irregular layered crown."""
    verts=[];faces=[];colors=[]
    for j in range(count):
        a=j*2.399;layer=j%3;t=(j//3+.5)/math.ceil(count/3);radius=math.sqrt(t)
        ripple=1+.12*math.sin(a*3)+.06*math.cos(a*7)
        p=Vector(center)+Vector((math.cos(a)*radius*size*proportions[0]*ripple,math.sin(a)*radius*size*proportions[1]*ripple,size*(.22*(1-t)-layer*.10+rng.uniform(-.05,.05))))
        # Broad crowns grow in overlapping leaf layers, not spherical shells.
        lean=.25+radius*.65
        normal=Vector((math.cos(a)*lean,math.sin(a)*lean,1)).normalized()
        u=Vector((-math.sin(a),math.cos(a),0));v=normal.cross(u).normalized()
        angle=rng.uniform(-.7,.7);u,v=u*math.cos(angle)+v*math.sin(angle),v*math.cos(angle)-u*math.sin(angle)
        length=size*rng.uniform(.85,1.2)*leaf_scale;width=length*.38
        outline=[(-.55,0),(-.36,-.55),(-.25,-.35),(-.13,-.96),(0,-.62),(.16,-1),(.30,-.55),(.55,0),(.30,.55),(.16,1),(0,.62),(-.13,.96),(-.25,.35),(-.36,.55)]
        base=len(verts)
        verts.append(tuple(p+normal*length*.12))
        verts.extend(tuple(p+u*(x*length)+v*(y*width)) for x,y in outline)
        for i in range(len(outline)):
            faces.append((base,base+1+i,base+1+(i+1)%len(outline)));colors.append(0 if layer==2 else 2 if j%4==0 else 1)
    obj=C.mesh(name,verts,faces,mats[0])
    for mat in mats[1:]:obj.data.materials.append(mat)
    for face,color in zip(obj.data.polygons,colors):face.material_index=color
    return obj


def meadow(m, kind, rng):
    """Spread small patches of clover between quieter areas of grass or earth."""
    grass = "grass" in kind
    index = int(kind[-1])
    ground = m["grass" if grass else "earth"]
    # The texture generator otherwise starts at identical coordinates on
    # every tile, so even the alternate meshes repeat a conspicuous pattern.
    for node in ground.node_tree.nodes:
        if node.type == "TEX_NOISE":
            node.noise_dimensions = "4D"
            node.inputs["W"].default_value = 19.37 + 4.47 * index
        if node.type == "BUMP":
            node.inputs["Strength"].default_value = 0.062
    if not grass:
        return
    # Low clumps of grass break up areas of plain green without adding
    # specks of deep shadow between every pair of pixels.
    moss = C.material("ground moss", "515f38")
    for j in range((3,6,1,4)[index]):
        x, y = rng.uniform(-0.34, 0.34), rng.uniform(-0.34, 0.34)
        angle = rng.uniform(0, math.tau)
        dx, dy = 0.102 * math.cos(angle), 0.102 * math.sin(angle)
        blade(
            "moss patch",
            [(x - dx, y - dy, 0.001), (x, y, 0.006), (x + dx, y + dy, 0.001)],
            [0.003, 0.061, 0.004],
            moss,
        )
    warm = C.material("field straw", "807948")
    for i in range((0, 3, 1, 2)[index]):
        x, y = rng.uniform(-0.31, 0.31), rng.uniform(-0.32, 0.32)
        leaves = 3 if i % 2 == 0 else 5
        for j in range(leaves):
            a = j * 2.41 + i * 1.137
            x1, y1 = math.cos(a), math.sin(a)
            length = rng.uniform(0.055, 0.113)
            mat = m["moss" if j % 3 != 0 else "grassLight"] if (i + j + index) % 6 else warm
            blade(
                "clover fan",
                [
                    (x, y, 0.003),
                    (x + x1 * length * 0.57, y + y1 * length * 0.57, 0.014),
                    (x + x1 * length * 0.88, y + y1 * length * 0.88, 0.019),
                    (x + x1 * length, y + y1 * length, 0.015),
                ],
                [0.004, 0.022, 0.019, 0],
                mat,
            )
        if i % 2:
            for j in range(3):
                a = j * 2.36 + 1.4 * index
                x1, y1 = math.cos(a), math.sin(a)
                blade(
                    "sunlit bent blades",
                    [
                        (x, y, 0.003),
                        (x + x1 * 0.036, y + y1 * 0.036, 0.059),
                        (x + x1 * 0.076, y + y1 * 0.076, 0.04),
                    ],
                    [0.008, 0.011, 0],
                    m["grassLight"],
                )


def forest_floor(m, rng, radius, cones=False):
    """Fern clusters and moss fit between the roots, preserving the canopy outline."""
    cap = C.material("forest caps", "c88237" if cones else "b45227")
    fern = C.material("fern tips", "7d9745")
    for j in range(7):
        a = (j + 0.5) * math.tau / 7
        x, y = math.cos(a) * radius, math.sin(a) * radius
        size = rng.uniform(0.094, 0.159)
        C.uv("cushion of moss", (x, y, 0.036), (size * 1.27, size, 0.061), m["moss"])
        for k in range(5):
            angle = a + k * 1.257
            u, v = math.cos(angle) * size, math.sin(angle) * size
            blade(
                "curved fern",
                [
                    (x, y, 0.031),
                    (x + u * 0.55, y + v * 0.55, size * 1.22),
                    (x + u * 1.34, y + v * 1.34, size * 1.38),
                    (x + u * 1.73, y + v * 1.73, size * 0.87),
                ],
                [0.012, 0.041, 0.031, 0],
                fern if k % 3 == 0 else m["leaf"],
            )
    for i in range(3):
        a = 5.146 + (0.32 if cones else 0.0) + i * 0.179
        distance = radius + (0.11, 0.13, 0.17)[i]
        x, y = math.cos(a) * distance, math.sin(a) * distance
        high = (0.112, 0.157, 0.083)[i]
        r = high * 0.46
        C.beam("agaric stem", (x, y, 0.011), (x + 0.026, y, high), 0.023, m["wood"])
        C.uv("mushroom cap", (x + 0.026, y, high), (r, r, r*0.61), cap)


def weathered_stone(m, rng, radius):
    """Patches of lichen among fallen stones in the gaps around a landmark."""
    for j in range(11):
        a = j * 2.4
        r = radius * rng.uniform(0.83, 1.12)
        x, y = r * math.cos(a), r * math.sin(a)
        z = rng.uniform(0.019, 0.061)
        C.uv(
            "rain worn pebble",
            (x, y, z * 0.49),
            (z * 1.69, z * 1.12, z),
            m["stone" if j % 2 else "stoneLight"],
        )
        if j % 3 == 1:
            leafy_cluster(
                "lichen",
                (x + 0.039, y + 0.024, z * 1.23),
                0.137,
                [m["leafDark"], m["moss"], m["grassLight"]],
                rng,
                19,
            )


def broken_spiral(m):
    """A thin sunken stone spiral links the surviving courses of paving."""
    for j in range(34):
        a = j * math.tau / 17
        r = 0.11 + 0.043 * j
        x, y = math.cos(a) * r, math.sin(a) * r
        if j in (6, 14, 15, 24, 29, 30):
            continue
        C.box(
            "spiral segment",
            (x, y, 0.018),
            (0.116, 0.071 + r * 0.26, 0.041),
            m["stone" if j % 3 else "stoneDark"],
            0.013,
        ).rotation_euler.z = a - 0.06
    for i in range(8):
        a = i * math.tau / 8
        for s in (-1, 1):
            delta = 0.046 * s
            C.box(
                "radial hour mark",
                (1.461 * math.cos(a + delta), 1.461 * math.sin(a + delta), 0.024),
                (0.196, 0.074, 0.048),
                m["stoneLight"],
                0.013,
            ).rotation_euler.z = a
