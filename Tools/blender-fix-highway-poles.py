import bpy
import bmesh
import glob
import math
import os
from mathutils import Vector

ROOT = os.path.abspath(os.getcwd())
SRC_MOD = os.path.join(ROOT, "assets", "polyhaven_src", "mod")
BLEND_PATH = os.path.join(ROOT, "assets", "sets", "motel_estrada.blend")
GLB_PATH = os.path.join(ROOT, "assets", "sets", "motel_estrada.glb")


def t3(x, y, z):
    """Convert Three.js (x, y, z) to Blender (x, -z, y)."""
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


def decimate_object(obj, target_tris):
    """Apply Collapse Decimate preserving UVs/silhouette down to target_tris."""
    obj.data.calc_loop_triangles()
    cur_tris = len(obj.data.loop_triangles)
    if cur_tris <= target_tris or cur_tris == 0:
        return cur_tris
    ratio = max(0.03, min(1.0, float(target_tris) / float(cur_tris)))
    mod = obj.modifiers.new(name="DecimatePolePart", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def add_catenary_tube(bm, uv_layer, p0, p1, sag=0.65, segs=12, radius=0.019, sides=4):
    """Add a smooth 4-sided tubular catenary cable between p0 and p1 into bmesh."""
    pts = []
    for i in range(segs + 1):
        u = i / float(segs)
        p = p0.lerp(p1, u)
        p.z -= 4.0 * sag * u * (1.0 - u)
        pts.append(p)

    rings = []
    world_up = Vector((0.0, 0.0, 1.0))
    for i, p in enumerate(pts):
        if i == 0:
            tan = (pts[1] - pts[0]).normalized()
        elif i == segs:
            tan = (pts[segs] - pts[segs - 1]).normalized()
        else:
            tan = (pts[i + 1] - pts[i - 1]).normalized()

        side = tan.cross(world_up)
        if side.length < 1e-4:
            side = Vector((1.0, 0.0, 0.0))
        else:
            side.normalize()
        up = side.cross(tan).normalized()

        ring = []
        for s in range(sides):
            ang = (s / float(sides)) * math.tau + math.pi * 0.25
            offset = (side * math.cos(ang) + up * math.sin(ang)) * radius
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    span_len = (p1 - p0).length
    for i in range(segs):
        v0 = (i / float(segs)) * span_len * 0.5
        v1 = ((i + 1) / float(segs)) * span_len * 0.5
        for s in range(sides):
            sn = (s + 1) % sides
            f = bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
            f.smooth = True
            u0 = s / float(sides)
            u1 = (s + 1) / float(sides)
            for lp, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                lp[uv_layer].uv = uv


def build_cable_material(pieces_mat):
    """Create a dark matte PBR cable material reusing the Poly Haven pieces maps (zero extra textures)."""
    old = bpy.data.materials.get("PBR_Cabo_Energia")
    if old:
        bpy.data.materials.remove(old, do_unlink=True)

    mat = bpy.data.materials.new("PBR_Cabo_Energia")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.042, 0.045, 0.050, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.06
    bsdf.inputs["Roughness"].default_value = 0.86
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Reuse the Poly Haven metal/pieces diffuse & normal maps subtly so it is 100% PBR textured (anti-plastic)
    if pieces_mat and pieces_mat.use_nodes and pieces_mat.node_tree:
        diff_img = None
        nor_img = None
        for n in pieces_mat.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image:
                nm = n.image.name.lower()
                if "diff" in nm and not diff_img:
                    diff_img = n.image
                elif "nor" in nm and not nor_img:
                    nor_img = n.image
        if diff_img:
            td = nt.nodes.new("ShaderNodeTexImage")
            td.image = diff_img
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs["B"].default_value = (0.09, 0.095, 0.105, 1.0)
            nt.links.new(td.outputs["Color"], mix.inputs["A"])
            nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        if nor_img:
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = nor_img
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = 0.35
            nt.links.new(tn.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def fix_highway_poles():
    print("\n=== REBUILDING REALISTIC HIGHWAY UTILITY POLES + CATENARY CABLES ===")
    bpy.ops.wm.open_mainfile(filepath=BLEND_PATH)
    cols = {c.name: c for c in bpy.data.collections}
    col_env = cols.get("01_Terreno_Estrada") or bpy.context.scene.collection

    # 1. Remove old naked highway poles & any old highway cable mesh
    for o in list(bpy.data.objects):
        if o.name.startswith("Prop_Poste_Rodovia_") or o.name == "Cabos_Energia_Rodovia":
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.outliner.orphans_purge(do_recursive=True)

    # 2. Import modular_electricity_poles from Poly Haven
    pole_gltf = glob.glob(os.path.join(SRC_MOD, "modular_electricity_poles", "*.gltf"))[0]
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=pole_gltf)
    added = [o for o in bpy.data.objects if o not in before]

    # Select authentic pieces from preset_02 (zero floating parts, 100% textured PBR!)
    # (exact prefix, origin_x_offset, target_tris_or_None)
    wanted_specs = [
        ("preset_02_pole",                4.5, None),   # 360 tris (keep untouched!)
        ("preset_02_cap",                 4.5, None),   # 164 tris (keep untouched!)
        ("preset_02_connection_large_01", 4.5, 1520),   # crisp crossarm + braces + 3 pairs ceramic insulators + jumpers
        ("preset_02_connection_single_01",4.5, 180),    # pole-mounted side service insulator (for motel drop line!)
        ("preset_02_ring_large",          4.5, 64),     # base steel band
        ("preset_02_ring_large_02",       4.5, 64),     # upper steel band
    ]

    picked = {}
    for o in added:
        if o.type != "MESH":
            continue
        # Match exact name (ignoring Blender .001 suffix if any)
        base_nm = o.name.split(".")[0]
        for target_nm, x_off, tgt_tris in wanted_specs:
            if base_nm == target_nm and target_nm not in picked:
                picked[target_nm] = (o, x_off, tgt_tris)

    keep_objs = {v[0] for v in picked.values()}
    for o in added:
        if o not in keep_objs:
            bpy.data.objects.remove(o, do_unlink=True)

    print("Picked pole parts:", list(picked.keys()))
    assert "preset_02_pole" in picked and "preset_02_connection_large_01" in picked, "Missing core pole parts!"

    # Unparent, apply transforms, center on X=0, Y=0, base Z=0
    SC_POLE = 8.2 / 6.0  # 1.366667 -> 8.20m tall wooden utility pole
    CROSSARM_Z_SHIFT = -0.26  # place main crossarm bar around Z ~ 7.45m so pole cap rises cleanly to ~8.35m
    CROSSARM_X_SCALE = 1.35   # real rural 2.2m crossarm width (3 clearly separated insulators at X = -0.83, 0, +0.83)

    parts_list = []
    pieces_mat = None
    crossarm_obj = None
    single_conn_obj = None

    for key, (o, x_off, tgt_tris) in picked.items():
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

        # Center around X=0
        for v in o.data.vertices:
            v.co.x += x_off
            v.co *= SC_POLE

        if key == "preset_02_connection_large_01":
            # Scale crossarm wider in X for crisp rural highway silhouette while keeping pole collar tight
            for v in o.data.vertices:
                v.co.x *= CROSSARM_X_SCALE
                v.co.z += CROSSARM_Z_SHIFT
            crossarm_obj = o
        elif key == "preset_02_connection_single_01":
            # Mount cleanly on pole at Z ~ 6.15m & face +X (toward road/motel) for the motel drop cable!
            zs = [v.co.z for v in o.data.vertices]
            cz = (min(zs) + max(zs)) * 0.5
            for v in o.data.vertices:
                # Rotate +90 deg around Z so -Y insulator points toward +X (toward road & motel)
                nx, ny = -v.co.y, v.co.x
                v.co.x = nx
                v.co.y = ny
                v.co.z = (v.co.z - cz) + 6.15
            single_conn_obj = o

        if tgt_tris is not None:
            after_t = decimate_object(o, tgt_tris)
            print(f"  {key:32s} decimated -> {after_t} tris")
        else:
            o.data.calc_loop_triangles()
            print(f"  {key:32s} untouched -> {len(o.data.loop_triangles)} tris")

        for m in o.data.materials:
            if m and "pieces" in m.name.lower() and not pieces_mat:
                pieces_mat = m

        parts_list.append(o)

    # 3. Extract EXACT anchor coordinates from the transformed crossarm insulator tips!
    # In crossarm_obj local/world space (centered at 0,0): 3 insulator columns at X ~ -0.83, 0.0, +0.83
    vs_ca = [v.co.copy() for v in crossarm_obj.data.vertices]
    anchor_neg = []  # -Y tips (incoming cable from previous pole)
    anchor_pos = []  # +Y tips (outgoing cable to next pole)
    for label, x_lo, x_hi in [("LEFT", -1.15, -0.50), ("MID", -0.25, 0.25), ("RIGHT", 0.50, 1.15)]:
        col = [v for v in vs_ca if x_lo <= v.x <= x_hi]
        neg_pts = [v for v in col if v.y < -0.44]
        pos_pts = [v for v in col if v.y > 0.44]
        assert neg_pts and pos_pts, f"Could not detect insulator tips for {label}!"
        min_y = min(v.y for v in neg_pts)
        max_y = max(v.y for v in pos_pts)
        tip_neg_band = [v for v in neg_pts if v.y <= min_y + 0.09]
        tip_pos_band = [v for v in pos_pts if v.y >= max_y - 0.09]

        pn = Vector((
            sum(v.x for v in tip_neg_band) / len(tip_neg_band),
            min_y + 0.035,  # tucked 3.5cm into ceramic tip for zero floating gap!
            sum(v.z for v in tip_neg_band) / len(tip_neg_band),
        ))
        pp = Vector((
            sum(v.x for v in tip_pos_band) / len(tip_pos_band),
            max_y - 0.035,
            sum(v.z for v in tip_pos_band) / len(tip_pos_band),
        ))
        anchor_neg.append(pn)
        anchor_pos.append(pp)
        print(f"  Anchor {label:5s}: negY={tuple(round(c,3) for c in pn)}  posY={tuple(round(c,3) for c in pp)}")

    # Extract service drop anchor on single_conn_obj (+X tip facing road/motel)
    drop_anchor_local = Vector((0.18, 0.0, 6.15))
    if single_conn_obj:
        vs_sc = [v.co.copy() for v in single_conn_obj.data.vertices]
        max_x = max(v.x for v in vs_sc)
        tip_x = [v for v in vs_sc if v.x >= max_x - 0.06]
        if tip_x:
            drop_anchor_local = Vector((
                max_x - 0.02,
                sum(v.y for v in tip_x) / len(tip_x),
                sum(v.z for v in tip_x) / len(tip_x),
            ))
    print(f"  Service drop anchor (local): {tuple(round(c,3) for c in drop_anchor_local)}")

    # 4. Join all pole parts into 1 single lean mesh and place 10 linked duplicates!
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts_list:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts_list[0]
    bpy.ops.object.join()
    pole_master = bpy.context.active_object
    pole_master.name = "Prop_Poste_Rodovia_00"
    pole_master.data.name = "Mesh_Poste_Rodovia_Completo"
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Deduplicate materials if Blender appended .001 to existing materials
    for i, m in enumerate(pole_master.data.materials):
        if m and "." in m.name:
            base = bpy.data.materials.get(m.name.rsplit(".", 1)[0])
            if base:
                pole_master.data.materials[i] = base

    pole_master.data.calc_loop_triangles()
    pole_tris = len(pole_master.data.loop_triangles)
    print(f"Master complete utility pole: {pole_tris} tris")

    pole_positions_blender = []
    for iz in range(10):
        tz = 26.0 - iz * 28.0  # Three.js Z: +26.0 down to -226.0 every 28.0m
        loc_b = t3(-6.4, -0.05, tz)
        pole_positions_blender.append(loc_b)
        if iz == 0:
            pole_master.location = loc_b
            pole_master.rotation_euler = (0.0, 0.0, 0.0)
            for c in list(pole_master.users_collection):
                c.objects.unlink(pole_master)
            col_env.objects.link(pole_master)
        else:
            dup = bpy.data.objects.new(f"Prop_Poste_Rodovia_{iz:02d}", pole_master.data)
            dup.location = loc_b
            dup.rotation_euler = (0.0, 0.0, 0.0)
            col_env.objects.link(dup)

    # 5. Build unified catenary power lines mesh (`Cabos_Energia_Rodovia`)
    bm_cables = bmesh.new()
    uv_cables = bm_cables.loops.layers.uv.new("UVMap")

    # 3 continuous main lines across all 9 spans (pole 00 -> pole 09)
    for iz in range(len(pole_positions_blender) - 1):
        p_a = pole_positions_blender[iz]
        p_b = pole_positions_blender[iz + 1]
        for k in range(3):
            start_pt = p_a + anchor_pos[k]
            end_pt = p_b + anchor_neg[k]
            add_catenary_tube(
                bm_cables,
                uv_cables,
                start_pt,
                end_pt,
                sag=0.65,
                segs=10,
                radius=0.017,
                sides=4,
            )

    # Realistic multiplexed service drop from pole 01 (Three.js Z = -2.0 -> Blender Y = +2.0) to Motel fascia/parapet
    # Anchored squarely into the side ceramic insulator on pole 01 and into the motel parapet above canopy!
    pole_01_loc = pole_positions_blender[1]
    drop_start_1 = pole_01_loc + drop_anchor_local
    drop_end_1 = t3(13.12, 4.34, -2.0)
    add_catenary_tube(
        bm_cables,
        uv_cables,
        drop_start_1,
        drop_end_1,
        sag=0.44,
        segs=10,
        radius=0.018,
        sides=4,
    )

    mesh_cables = bpy.data.meshes.new("Cabos_Energia_Rodovia")
    bm_cables.normal_update()
    bm_cables.to_mesh(mesh_cables)
    bm_cables.free()

    obj_cables = bpy.data.objects.new("Cabos_Energia_Rodovia", mesh_cables)
    mat_cable = build_cable_material(pieces_mat)
    obj_cables.data.materials.append(mat_cable)
    col_env.objects.link(obj_cables)

    obj_cables.data.calc_loop_triangles()
    print(f"Unified catenary cables (`Cabos_Energia_Rodovia`): {len(obj_cables.data.loop_triangles)} tris")

    # 6. Clean orphans, cap prop textures to 512px (keeping GLB lean ~3.5-4.5 MB), pack, save & export GLB
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    for img in bpy.data.images:
        if img.type != "IMAGE":
            continue
        w, h = img.size[0], img.size[1]
        if w == 0 or h == 0:
            continue
        nm = img.name.lower()
        is_hero = any(k in nm for k in (
            "asphalt", "concrete", "plaster", "dry_ground", "forest_ground",
            "brick", "floor_tiles", "planks"
        ))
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

    total_tris = count_tris(objs)
    glb_kb = round(os.path.getsize(GLB_PATH) / 1024.0, 1)
    print(f"=== EXPORT OK: {GLB_PATH} | objs={len(objs)} | tris={total_tris} | {glb_kb} KB ===")


if __name__ == "__main__":
    fix_highway_poles()
