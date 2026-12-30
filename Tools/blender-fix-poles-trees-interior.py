import bpy
import bmesh
import math
import os
import glob
import random
from mathutils import Vector, Matrix, Euler

ROOT = os.path.abspath(os.getcwd())
SRC_TEX = os.path.join(ROOT, "assets", "polyhaven_src", "tex")
SRC_MOD = os.path.join(ROOT, "assets", "polyhaven_src", "mod")
OUT_PROPS = os.path.join(ROOT, "assets", "props")
BLEND_PATH = os.path.join(ROOT, "assets", "sets", "motel_estrada.blend")
GLB_PATH = os.path.join(ROOT, "assets", "sets", "motel_estrada.glb")


def t3(x, y, z):
    return Vector((x, -z, y))


def count_tris(objs):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for o in objs:
        if o.type == "MESH":
            eo = o.evaluated_get(depsgraph)
            em = eo.to_mesh()
            em.calc_loop_triangles()
            total += len(em.loop_triangles)
            eo.to_mesh_clear()
    return total


def compute_bounds(objs):
    mn = Vector((math.inf, math.inf, math.inf))
    mx = Vector((-math.inf, -math.inf, -math.inf))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != "MESH":
            continue
        eo = o.evaluated_get(depsgraph)
        for c in eo.bound_box:
            wc = o.matrix_world @ Vector(c)
            mn.x = min(mn.x, wc.x); mn.y = min(mn.y, wc.y); mn.z = min(mn.z, wc.z)
            mx.x = max(mx.x, wc.x); mx.y = max(mx.y, wc.y); mx.z = max(mx.z, wc.z)
    return mn, mx


def generate_pine_bough_alpha_png(out_png, seed=1, needle_rgb=(0.13, 0.23, 0.11), tip_rgb=(0.21, 0.32, 0.15), stem_rgb=(0.20, 0.14, 0.09)):
    """Generate a crisp 512x512 RGBA pine-branch spray with real needle clusters and true alpha cutout."""
    W, H = 512, 512
    buf = [0.0] * (W * H * 4)
    rng = random.Random(seed)

    def paint_pixel(x, y, r, g, b, a=1.0):
        if 0 <= x < W and 0 <= y < H:
            idx = (y * W + x) * 4
            if a >= buf[idx + 3]:
                buf[idx] = r
                buf[idx + 1] = g
                buf[idx + 2] = b
                buf[idx + 3] = a

    def draw_stroke(x0, y0, x1, y1, width, col):
        steps = max(2, int(math.hypot(x1 - x0, y1 - y0) * 1.6))
        rad = max(1, int(round(width * 0.5)))
        for s in range(steps + 1):
            u = s / float(steps)
            px = int(round(x0 + (x1 - x0) * u))
            py = int(round(y0 + (y1 - y0) * u))
            for dy in range(-rad, rad + 1):
                for dx in range(-rad, rad + 1):
                    if dx * dx + dy * dy <= rad * rad + 1:
                        paint_pixel(px + dx, py + dy, col[0], col[1], col[2], 1.0)

    def draw_needle_cluster(cx, cy, dir_ang, length, count, base_col, tip_col):
        for _ in range(count):
            ang = dir_ang + rng.uniform(-1.15, 1.15)
            ln = length * rng.uniform(0.55, 1.15)
            shade = rng.uniform(0.76, 1.18)
            mix_t = rng.uniform(0.0, 0.75)
            col = (
                min(1.0, (base_col[0] * (1 - mix_t) + tip_col[0] * mix_t) * shade),
                min(1.0, (base_col[1] * (1 - mix_t) + tip_col[1] * mix_t) * shade),
                min(1.0, (base_col[2] * (1 - mix_t) + tip_col[2] * mix_t) * shade),
            )
            x1 = cx + math.cos(ang) * ln
            y1 = cy + math.sin(ang) * ln
            draw_stroke(cx, cy, x1, y1, rng.uniform(2.0, 3.6), col)

    # Central woody twig going from bottom-center (256, 22) up to (256, 488)
    draw_stroke(256, 18, 256, 470, 9.0, stem_rgb)

    # Side branchlets fanning out like a real conifer bough
    branchlets = []
    for k in range(11):
        u = 0.12 + 0.80 * (k / 10.0)
        by = int(20 + u * 440)
        span = (1.0 - abs(u - 0.38) * 1.12) * 205.0
        span = max(48.0, span)
        for side in (-1, 1):
            ang = math.radians(90 - side * (56 - u * 22) + rng.uniform(-5, 5))
            ex = 256 + math.cos(ang) * span
            ey = by + math.sin(ang) * span * 0.72
            draw_stroke(256, by, ex, ey, max(3.0, 6.0 * (1.0 - u * 0.5)), stem_rgb)
            branchlets.append((256, by, ex, ey, u))

    # Populate dense pine needle clusters along central stem & every side branchlet
    for (x0, y0, x1, y1, u) in branchlets:
        ang = math.atan2(y1 - y0, x1 - x0)
        n_steps = 8
        for s in range(1, n_steps + 1):
            t = s / float(n_steps)
            cx = x0 + (x1 - x0) * t
            cy = y0 + (y1 - y0) * t
            draw_needle_cluster(cx, cy, ang, 34.0 * (1.0 - u * 0.25), 14, needle_rgb, tip_rgb)

    # Dense crown needles along central axis
    for k in range(26):
        u = 0.08 + 0.88 * (k / 25.0)
        cy = 20 + u * 455
        draw_needle_cluster(256 + rng.uniform(-6, 6), cy, math.pi * 0.5, 42.0 * (1.0 - u * 0.3), 18, needle_rgb, tip_rgb)

    # Save via Blender Image
    img = bpy.data.images.new(name=os.path.basename(out_png), width=W, height=H, alpha=True)
    img.pixels.foreach_set(buf)
    img.filepath_raw = out_png
    img.file_format = "PNG"
    img.save()
    return out_png


def build_real_alpha_pine(out_name, bark_tex_dir, bark_prefix, bough_png, height=9.2, crown_radius=2.35, seed=101):
    """Build a lean (~1,100 tris), lush, 100% textured PBR conifer using real Poly Haven bark + alpha-cutout branch cards."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(seed)

    # 1. Real Poly Haven Bark PBR Material (albedo + normal + roughness)
    m_bark = bpy.data.materials.new("Mat_Pine_Bark_PBR")
    m_bark.use_nodes = True
    nt = m_bark.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.90
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    def load_img(path, cs="sRGB"):
        im = bpy.data.images.load(path, check_existing=True)
        im.colorspace_settings.name = cs
        return im

    diff_p = os.path.join(bark_tex_dir, f"{bark_prefix}_diff_1k.jpg")
    nor_p = os.path.join(bark_tex_dir, f"{bark_prefix}_nor_gl_1k.jpg")
    if os.path.isfile(diff_p):
        td = nt.nodes.new("ShaderNodeTexImage")
        td.image = load_img(diff_p, "sRGB")
        nt.links.new(td.outputs["Color"], bsdf.inputs["Base Color"])
    if os.path.isfile(nor_p):
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = load_img(nor_p, "Non-Color")
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    # 2. Alpha-Cutout Pine Foliage Material (real RGBA branch card)
    m_fol = bpy.data.materials.new("Mat_Pine_Foliage_Alpha")
    m_fol.use_nodes = True
    m_fol.use_backface_culling = False
    if hasattr(m_fol, "blend_method"):
        m_fol.blend_method = "CLIP"
    nt2 = m_fol.node_tree
    nt2.nodes.clear()
    out2 = nt2.nodes.new("ShaderNodeOutputMaterial")
    bsdf2 = nt2.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf2.inputs["Roughness"].default_value = 0.86
    bsdf2.inputs["Metallic"].default_value = 0.0
    nt2.links.new(bsdf2.outputs["BSDF"], out2.inputs["Surface"])

    tf = nt2.nodes.new("ShaderNodeTexImage")
    tf.image = load_img(bough_png, "sRGB")
    nt2.links.new(tf.outputs["Color"], bsdf2.inputs["Base Color"])
    nt2.links.new(tf.outputs["Alpha"], bsdf2.inputs["Alpha"])

    # 3. Organic tapered trunk mesh with subtle natural bend + clean UVs (~220 tris)
    bm_tr = bmesh.new()
    segs = 8
    rings = 10
    r_base = height * 0.028
    r_top = height * 0.004
    ring_verts = []
    for iz in range(rings + 1):
        u = iz / float(rings)
        z = u * (height * 0.94) - 0.12
        r = r_base * ((1.0 - u) ** 0.78) + r_top * u
        bx = math.sin(u * 3.1 + seed) * 0.08 * u
        by = math.cos(u * 2.4 + seed * 1.7) * 0.08 * u
        row = []
        for s in range(segs):
            a = (s / float(segs)) * math.tau
            row.append(bm_tr.verts.new((bx + math.cos(a) * r, by + math.sin(a) * r, z)))
        ring_verts.append(row)

    uv_tr = bm_tr.loops.layers.uv.new("UVMap")
    for iz in range(rings):
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm_tr.faces.new((ring_verts[iz][s], ring_verts[iz][sn], ring_verts[iz + 1][sn], ring_verts[iz + 1][s]))
            f.smooth = True
            u0, u1 = s / float(segs), (s + 1) / float(segs)
            v0, v1 = (iz / float(rings)) * 4.0, ((iz + 1) / float(rings)) * 4.0
            for loop, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                loop[uv_tr].uv = uv

    mesh_tr = bpy.data.meshes.new("Pine_Trunk")
    bm_tr.normal_update()
    bm_tr.to_mesh(mesh_tr)
    bm_tr.free()
    obj_tr = bpy.data.objects.new("Pine_Trunk", mesh_tr)
    obj_tr.data.materials.append(m_bark)
    bpy.context.scene.collection.objects.link(obj_tr)

    # 4. Layered 3D arched pine bough cards spiraling up the trunk (11 whorls, ~105 boughs -> ~840 tris!)
    bm_fl = bmesh.new()
    uv_fl = bm_fl.loops.layers.uv.new("UVMap")

    def add_arched_card(origin, yaw, pitch, roll, length, width, droop=0.22):
        # 2x2 arched frond mesh (4 quads = 8 tris) with upward-tilted normals for soft daylight shading!
        rot = Euler((pitch, roll, yaw), "XYZ").to_matrix()
        grid = []
        for iv in range(3):
            v = iv / 2.0
            y_local = v * length
            z_arch = math.sin(v * math.pi) * (length * 0.14) - (v * v) * droop * length
            row = []
            for iu in range(3):
                u = iu / 2.0
                x_local = (u - 0.5) * width
                z_cup = -abs(u - 0.5) * width * 0.22
                p_world = origin + rot @ Vector((x_local, y_local, z_arch + z_cup))
                row.append((bm_fl.verts.new(p_world), (u, v)))
            grid.append(row)
        for iv in range(2):
            for iu in range(2):
                v00, uv00 = grid[iv][iu]
                v10, uv10 = grid[iv][iu + 1]
                v11, uv11 = grid[iv + 1][iu + 1]
                v01, uv01 = grid[iv + 1][iu]
                f = bm_fl.faces.new((v00, v10, v11, v01))
                f.smooth = True
                for lp, uv in zip(f.loops, [uv00, uv10, uv11, uv01]):
                    lp[uv_fl].uv = uv

    n_whorls = 11
    for iw in range(n_whorls):
        u = iw / float(n_whorls - 1)  # 0 at bottom of crown, 1 near apex
        z_base = height * (0.20 + 0.74 * u)
        rad = crown_radius * ((1.0 - u * 0.84) ** 0.88)
        n_boughs = max(4, int(round(11 - u * 6)))
        ang_off = iw * 0.618 * math.tau
        for ib in range(n_boughs):
            yaw = ang_off + (ib / float(n_boughs)) * math.tau + rng.uniform(-0.22, 0.22)
            pitch = math.radians(-16.0 + u * 34.0 + rng.uniform(-8, 8))
            roll = math.radians(rng.uniform(-24, 24))
            b_len = rad * rng.uniform(0.88, 1.16)
            b_wid = b_len * rng.uniform(0.76, 0.98)
            org = Vector((math.cos(yaw) * 0.06, math.sin(yaw) * 0.06, z_base + rng.uniform(-0.18, 0.18)))
            add_arched_card(org, yaw - math.pi * 0.5, pitch, roll, b_len, b_wid, droop=0.20 * (1.0 - u * 0.6))

    # Apex crown cards pointing upward
    for ia in range(4):
        yaw = (ia / 4.0) * math.tau + 0.4
        add_arched_card(Vector((0, 0, height * 0.90)), yaw, math.radians(62), 0.0, height * 0.14, height * 0.11, droop=0.05)

    mesh_fl = bpy.data.meshes.new("Pine_Foliage_Cards")
    bm_fl.normal_update()
    bm_fl.to_mesh(mesh_fl)
    bm_fl.free()
    obj_fl = bpy.data.objects.new("Pine_Foliage_Cards", mesh_fl)
    obj_fl.data.materials.append(m_fol)
    bpy.context.scene.collection.objects.link(obj_fl)

    # Downscale bark texture to 512px & pack
    for im in bpy.data.images:
        if im.type == "IMAGE" and max(im.size[0], im.size[1]) > 512:
            sc = 512.0 / float(max(im.size[0], im.size[1]))
            im.scale(max(2, int(round(im.size[0] * sc / 2) * 2)), max(2, int(round(im.size[1] * sc / 2) * 2)))
    bpy.ops.file.pack_all()

    out_path = os.path.join(OUT_PROPS, out_name)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=84,
        export_cameras=False,
        export_lights=False,
    )
    print(f"REAL ALPHA PINE OK: {out_name} | tris={count_tris([obj_tr, obj_fl])} | {round(os.path.getsize(out_path)/1024.0, 1)} KB")


def fix_motel_poles_lights_and_walls():
    print("\n=== FIXING POLES, FLUORESCENTS & INTERIOR WALLS IN motel_estrada.blend ===")
    bpy.ops.wm.open_mainfile(filepath=BLEND_PATH)
    cols = {c.name: c for c in bpy.data.collections}
    col_env = cols.get("01_Terreno_Estrada") or bpy.context.scene.collection
    col_int = cols.get("04_Interior_Recepcao") or bpy.context.scene.collection
    col_props = cols.get("05_Cobertura_Props") or bpy.context.scene.collection

    # 1. Remove broken floating bracket poles & 7-pack fluorescent grids
    for o in list(bpy.data.objects):
        if o.name.startswith("Prop_Poste_Rodovia_") or o.name.startswith("Prop_Luminaria_"):
            bpy.data.objects.remove(o, do_unlink=True)

    # 2. Import COMPLETE wooden utility pole (`preset_01_pole` + children) from modular_electricity_poles!
    pole_gltf = glob.glob(os.path.join(SRC_MOD, "modular_electricity_poles", "*.gltf"))[0]
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=pole_gltf)
    added = [o for o in bpy.data.objects if o not in before]

    # Collect preset_01_pole and all its descendants
    preset_root = next((o for o in added if o.name.startswith("preset_01_pole")), None)
    keep_set = set()
    if preset_root:
        stack = [preset_root]
        while stack:
            cur = stack.pop()
            keep_set.add(cur)
            stack.extend(cur.children)

    pole_meshes = [o for o in keep_set if o.type == "MESH"]
    for o in added:
        if o not in pole_meshes:
            bpy.data.objects.remove(o, do_unlink=True)
    for o in pole_meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw

    bpy.ops.object.select_all(action="DESELECT")
    for o in pole_meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = pole_meshes[0]
    if len(pole_meshes) > 1:
        bpy.ops.object.join()
    pole_obj = bpy.context.active_object
    pole_obj.name = "Prop_Poste_Rodovia_00"
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Normalize complete wooden pole to 8.2m height grounded at z=0, crossarm perpendicular to road!
    mn, mx = compute_bounds([pole_obj])
    dims = mx - mn
    cx, cy, cz = (mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, mn.z
    sc = 8.2 / dims.z if dims.z > 0.1 else 1.0
    for v in pole_obj.data.vertices:
        v.co = (v.co - Vector((cx, cy, cz))) * sc

    pole_obj.location = t3(-6.4, -0.05, 26.0)
    pole_obj.rotation_euler = (0.0, 0.0, 0.0)
    for c in list(pole_obj.users_collection):
        c.objects.unlink(pole_obj)
    col_env.objects.link(pole_obj)

    for iz in range(1, 10):
        tz = 26.0 - iz * 28.0
        dup = bpy.data.objects.new(f"Prop_Poste_Rodovia_{iz:02d}", pole_obj.data)
        dup.location = t3(-6.4, -0.05, tz)
        col_env.objects.link(dup)

    # 3. Import ONLY 1 single fluorescent fixture (`mounted_fluorescent_lights_a`)!
    fl_gltf = glob.glob(os.path.join(SRC_MOD, "mounted_fluorescent_lights", "*.gltf"))[0]
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=fl_gltf)
    added = [o for o in bpy.data.objects if o not in before]
    fl_keep = next((o for o in added if o.name.startswith("mounted_fluorescent_lights_a") and o.type == "MESH"), None)
    if not fl_keep:
        fl_keep = next((o for o in added if o.type == "MESH"), None)
    for o in added:
        if o != fl_keep:
            bpy.data.objects.remove(o, do_unlink=True)
    if fl_keep:
        mw = fl_keep.matrix_world.copy()
        fl_keep.parent = None
        fl_keep.matrix_world = mw
        bpy.ops.object.select_all(action="DESELECT")
        fl_keep.select_set(True)
        bpy.context.view_layer.objects.active = fl_keep
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        mn, mx = compute_bounds([fl_keep])
        dims = mx - mn
        cx, cy, cz = (mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, mx.z  # anchor top to ceiling!
        sc = 1.35 / max(dims.x, dims.y, 0.01)
        for v in fl_keep.data.vertices:
            v.co = (v.co - Vector((cx, cy, cz))) * sc
        fl_keep.name = "Prop_Luminaria_Int_1"
        fl_keep.location = t3(15.20, 3.17, -4.50)
        for c in list(fl_keep.users_collection):
            c.objects.unlink(fl_keep)
        col_int.objects.link(fl_keep)
        for nm, col_t, pos in [
            ("Prop_Luminaria_Int_2",  col_int,   (15.20, 3.17, -1.50)),
            ("Prop_Luminaria_Marq_1", col_props, (11.32, 3.22, -4.50)),
            ("Prop_Luminaria_Marq_2", col_props, (11.32, 3.22,  1.00)),
        ]:
            dup = bpy.data.objects.new(nm, fl_keep.data)
            dup.location = t3(*pos)
            col_t.objects.link(dup)

    # 4. Brighten interior reception walls & ceiling with warm aged plaster_02 (instead of dark charcoal)
    m_stucco = bpy.data.materials.get("PBR_Motel_Stucco")
    if m_stucco:
        m_int_bright = m_stucco.copy()
        m_int_bright.name = "PBR_Interior_Wall_Bright"
        if m_int_bright.node_tree:
            for n in m_int_bright.node_tree.nodes:
                if n.type == "MIX" and n.data_type == "RGBA":
                    n.inputs["B"].default_value = (0.94, 0.90, 0.82, 1.0)
        for wname in ["Recepcao_Parede_Fundo", "Recepcao_Parede_N", "Recepcao_Parede_S", "Recepcao_Teto"]:
            wo = bpy.data.objects.get(wname)
            if wo and wo.type == "MESH":
                wo.data.materials.clear()
                wo.data.materials.append(m_int_bright)

    # Shrink any newly imported prop textures to 512px, purge orphans, save & export lean WebP GLB
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    for img in bpy.data.images:
        if img.type != "IMAGE":
            continue
        w, h = img.size[0], img.size[1]
        if w == 0 or h == 0:
            continue
        nm = img.name.lower()
        is_hero = any(k in nm for k in ("asphalt", "concrete", "plaster", "dry_ground", "forest_ground", "brick", "floor_tiles", "planks"))
        limit = 1024 if is_hero else 512
        if max(w, h) > limit:
            sc = limit / float(max(w, h))
            img.scale(max(2, int(round(w * sc / 2) * 2)), max(2, int(round(h * sc / 2) * 2)))

    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)

    bpy.ops.object.select_all(action="DESELECT")
    objs = []
    for o in bpy.context.scene.objects:
        if o.name == "Preview_Cam" or o.type in ("CAMERA", "LIGHT"):
            continue
        o.select_set(True)
        objs.append(o)

    bpy.ops.export_scene.gltf(
        filepath=GLB_PATH,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_cameras=False,
        export_lights=False,
    )
    print(f"FIXED MOTEL OK: {GLB_PATH} | objs={len(objs)} | tris={count_tris(objs)} | {round(os.path.getsize(GLB_PATH)/1024.0, 1)} KB")


if __name__ == "__main__":
    tmp_dir = os.path.join(ROOT, "assets", "polyhaven_src", "generated_boughs")
    os.makedirs(tmp_dir, exist_ok=True)
    png_a = generate_pine_bough_alpha_png(os.path.join(tmp_dir, "pine_bough_a.png"), seed=11, needle_rgb=(0.11, 0.21, 0.10), tip_rgb=(0.19, 0.30, 0.14))
    png_b = generate_pine_bough_alpha_png(os.path.join(tmp_dir, "pine_bough_b.png"), seed=27, needle_rgb=(0.14, 0.22, 0.09), tip_rgb=(0.24, 0.33, 0.14))

    build_real_alpha_pine("scatter_pine_a.glb", os.path.join(SRC_MOD, "pine_tree_01", "textures"), "pine_tree_01_bark", png_a, height=9.2, crown_radius=2.35, seed=101)
    build_real_alpha_pine("scatter_pine_b.glb", os.path.join(SRC_MOD, "fir_tree_01", "textures"),  "fir_tree_01_bark",  png_b, height=8.4, crown_radius=2.65, seed=202)
    fix_motel_poles_lights_and_walls()
    print("=== ALL FIXES COMPLETE ===")
