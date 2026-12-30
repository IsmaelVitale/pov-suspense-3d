import bpy
import bmesh
import math
import os
import glob
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.getcwd())
SRC_TEX = os.path.join(ROOT, "assets", "polyhaven_src", "tex")
SRC_MOD = os.path.join(ROOT, "assets", "polyhaven_src", "mod")
OUT_PROPS = os.path.join(ROOT, "assets", "props")
BLEND_PATH = os.path.join(ROOT, "assets", "sets", "motel_estrada.blend")
GLB_PATH = os.path.join(ROOT, "assets", "sets", "motel_estrada.glb")

os.makedirs(OUT_PROPS, exist_ok=True)


def t3(x, y, z):
    """Three.js (X, Y_up, Z) -> Blender (X, -Z, Y_up)"""
    return Vector((x, -z, y))


def find_gltf(mod_id):
    d = os.path.join(SRC_MOD, mod_id)
    if not os.path.isdir(d):
        return None
    cands = glob.glob(os.path.join(d, "*.gltf")) + glob.glob(os.path.join(d, "*.glb"))
    return cands[0] if cands else None


def find_tex_file(tex_id, prefix):
    d = os.path.join(SRC_TEX, tex_id)
    if not os.path.isdir(d):
        return None
    for ext in (".jpg", ".png", ".jpeg"):
        p = os.path.join(d, prefix + ext)
        if os.path.isfile(p):
            return p
    return None


def downscale_images(max_dim=512, only_images=None):
    imgs = only_images if only_images is not None else list(bpy.data.images)
    for img in imgs:
        if img.type != "IMAGE":
            continue
        w, h = img.size[0], img.size[1]
        if w == 0 or h == 0:
            continue
        if max(w, h) > max_dim:
            sc = max_dim / float(max(w, h))
            nw = max(2, int(round(w * sc / 2.0) * 2))
            nh = max(2, int(round(h * sc / 2.0) * 2))
            img.scale(nw, nh)


def ensure_f2f_materials_gltf_safe(materials, min_rough=0.68):
    for mat in materials:
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if out and out.inputs.get("Displacement"):
            for lnk in list(out.inputs["Displacement"].links):
                nt.links.remove(lnk)
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue
        # Preserve alpha clip for foliage cards cleanly
        a_in = bsdf.inputs.get("Alpha")
        if a_in and a_in.is_linked:
            mat.use_backface_culling = False
        r_in = bsdf.inputs.get("Roughness")
        if r_in and not r_in.is_linked:
            r_in.default_value = max(r_in.default_value, min_rough)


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


def decimate_mesh_obj(obj, target_tris):
    if obj.type != "MESH":
        return
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eo = obj.evaluated_get(depsgraph)
    em = eo.to_mesh()
    em.calc_loop_triangles()
    cur_tris = len(em.loop_triangles)
    eo.to_mesh_clear()
    if cur_tris <= target_tris or cur_tris < 100:
        return
    ratio = max(0.04, min(0.95, float(target_tris) / float(cur_tris)))
    mod = obj.modifiers.new(name="Decimate_Auto", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = False
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    try:
        bpy.ops.object.modifier_apply(modifier=mod.name)
    except Exception:
        obj.modifiers.remove(mod)


def compute_world_bounds(objs):
    min_v = Vector((math.inf, math.inf, math.inf))
    max_v = Vector((-math.inf, -math.inf, -math.inf))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != "MESH":
            continue
        eo = o.evaluated_get(depsgraph)
        for c in eo.bound_box:
            wc = o.matrix_world @ Vector(c)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)
    return min_v, max_v


def bake_scatter_prop(mod_id, out_name, target_height=None, target_width=None, max_tris=2200, max_tex=512, pick_single_mesh=False):
    gltf_path = find_gltf(mod_id)
    if not gltf_path:
        print(f"SKIP scatter {mod_id}: not found")
        return False

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=gltf_path)

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        print(f"SKIP scatter {mod_id}: no meshes")
        return False

    # Some Poly Haven packs (like boulder_01 or shrub_01) may contain multiple variants; keep clean main or whole group
    if pick_single_mesh and len(meshes) > 1:
        # Keep the mesh closest to origin or largest clean single asset
        meshes.sort(key=lambda o: len(o.data.polygons), reverse=True)
        keep = meshes[0]
        for o in list(bpy.context.scene.objects):
            if o != keep and o.type == "MESH":
                bpy.data.objects.remove(o, do_unlink=True)
        meshes = [keep]

    # Unparent with world transform preserved & apply transforms
    for o in meshes:
        mat_w = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mat_w
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    # Decimate proportionally across meshes if over budget
    cur_total = count_tris(meshes)
    if cur_total > max_tris:
        scale_ratio = float(max_tris) / float(cur_total)
        for o in meshes:
            mt = count_tris([o])
            decimate_mesh_obj(o, max(80, int(mt * scale_ratio)))

    # Normalize size & place pivot at ground center (0, 0, 0)
    min_v, max_v = compute_world_bounds(meshes)
    dims = max_v - min_v
    cx = (min_v.x + max_v.x) * 0.5
    cy = (min_v.y + max_v.y) * 0.5
    cz = min_v.z
    sc = 1.0
    if target_height and dims.z > 0.01:
        sc = target_height / dims.z
    elif target_width and max(dims.x, dims.y) > 0.01:
        sc = target_width / max(dims.x, dims.y)

    for o in meshes:
        o.location = (o.location - Vector((cx, cy, cz))) * sc
        o.scale = o.scale * sc

    bpy.ops.object.select_all(action="SELECT")
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    ensure_f2f_materials_gltf_safe(list(bpy.data.materials), min_rough=0.72)
    downscale_images(max_dim=max_tex)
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
        export_cameras=False,
        export_lights=False,
    )
    final_tris = count_tris(meshes)
    kb = round(os.path.getsize(out_path) / 1024.0, 1)
    print(f"SCATTER BAKED: {out_name} <- {mod_id} | tris={final_tris} | {kb} KB")
    return True


def make_pbr_material(name, tex_id, uv_scale=1.0, tint=(1.0, 1.0, 1.0), rough_fallback=0.88, normal_strength=1.0):
    if name in bpy.data.materials:
        mat = bpy.data.materials[name]
    else:
        mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.02
    bsdf.inputs["Roughness"].default_value = rough_fallback
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (uv_scale, uv_scale, uv_scale)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    diff_p = find_tex_file(tex_id, "Diffuse")
    nor_p = find_tex_file(tex_id, "nor_gl")
    rough_p = find_tex_file(tex_id, "Rough")

    if diff_p:
        tex_d = nt.nodes.new("ShaderNodeTexImage")
        tex_d.image = bpy.data.images.load(diff_p, check_existing=True)
        tex_d.image.colorspace_settings.name = "sRGB"
        nt.links.new(mp.outputs["Vector"], tex_d.inputs["Vector"])
        if any(abs(c - 1.0) > 0.01 for c in tint):
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs["B"].default_value = (tint[0], tint[1], tint[2], 1.0)
            nt.links.new(tex_d.outputs["Color"], mix.inputs["A"])
            nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        else:
            nt.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])

    if nor_p:
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = bpy.data.images.load(nor_p, check_existing=True)
        tex_n.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mp.outputs["Vector"], tex_n.inputs["Vector"])
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_n.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    if rough_p:
        tex_r = nt.nodes.new("ShaderNodeTexImage")
        tex_r.image = bpy.data.images.load(rough_p, check_existing=True)
        tex_r.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mp.outputs["Vector"], tex_r.inputs["Vector"])
        nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    return mat


def ensure_box_uvs(obj, scale=0.35):
    if obj.type != "MESH":
        return
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.active or bm.loops.layers.uv.new("UVMap")
    bm.normal_update()
    for f in bm.faces:
        n = f.normal
        for loop in f.loops:
            p = obj.matrix_world @ loop.vert.co
            if abs(n.z) > 0.7:
                loop[uv_layer].uv = (p.x * scale, p.y * scale)
            elif abs(n.x) > 0.7:
                loop[uv_layer].uv = (p.y * scale, p.z * scale)
            else:
                loop[uv_layer].uv = (p.x * scale, p.z * scale)
    bm.to_mesh(obj.data)
    bm.free()


def assign_mat(obj_names, mat, uv_scale=None):
    for name in obj_names:
        o = bpy.data.objects.get(name)
        if not o or o.type != "MESH":
            continue
        if uv_scale is not None:
            ensure_box_uvs(o, scale=uv_scale)
        o.data.materials.clear()
        o.data.materials.append(mat)


def import_prop_into_scene(mod_id, instance_name, col, pos_t3, rot_z_deg=0.0, target_height=None, target_width=None, max_tris=1800, pick_largest=False):
    gltf_path = find_gltf(mod_id)
    if not gltf_path:
        print(f"WARN prop missing: {mod_id}")
        return []
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=gltf_path)
    added = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in added if o.type == "MESH"]
    if not meshes:
        return []

    if pick_largest and len(meshes) > 1:
        meshes.sort(key=lambda o: len(o.data.polygons), reverse=True)
        keep = meshes[0]
        for o in added:
            if o != keep and o.type == "MESH":
                bpy.data.objects.remove(o, do_unlink=True)
        meshes = [keep]

    # Detach parents preserving world transform, remove empties
    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    for o in added:
        if o in bpy.data.objects.values() and o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    # Decimate if over budget
    cur_t = count_tris(meshes)
    if cur_t > max_tris:
        ratio = float(max_tris) / float(cur_t)
        for o in meshes:
            mt = count_tris([o])
            decimate_mesh_obj(o, max(60, int(mt * ratio)))

    min_v, max_v = compute_world_bounds(meshes)
    dims = max_v - min_v
    cx = (min_v.x + max_v.x) * 0.5
    cy = (min_v.y + max_v.y) * 0.5
    cz = min_v.z
    sc = 1.0
    if target_height and dims.z > 0.005:
        sc = target_height / dims.z
    elif target_width and max(dims.x, dims.y) > 0.005:
        sc = target_width / max(dims.x, dims.y)

    # Join meshes of this prop into 1 clean multi-material mesh object for low draw calls
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    prop_obj = bpy.context.active_object
    prop_obj.name = instance_name

    # Recenter geometry at ground center (0,0,0), scale, rotate, place at pos_t3
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    min_v, max_v = compute_world_bounds([prop_obj])
    cx = (min_v.x + max_v.x) * 0.5
    cy = (min_v.y + max_v.y) * 0.5
    cz = min_v.z
    for v in prop_obj.data.vertices:
        v.co = (v.co - Vector((cx, cy, cz))) * sc

    prop_obj.rotation_euler = (0.0, 0.0, math.radians(rot_z_deg))
    prop_obj.location = t3(*pos_t3)
    bpy.ops.object.select_all(action="DESELECT")
    prop_obj.select_set(True)
    bpy.context.view_layer.objects.active = prop_obj
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    for c in list(prop_obj.users_collection):
        c.objects.unlink(prop_obj)
    col.objects.link(prop_obj)

    ensure_f2f_materials_gltf_safe(list(prop_obj.data.materials), min_rough=0.68)
    return [prop_obj]


def duplicate_linked_prop(src_obj, new_name, col, pos_t3, rot_z_deg=0.0):
    dup = bpy.data.objects.new(new_name, src_obj.data)
    dup.location = t3(*pos_t3)
    dup.rotation_euler = (0.0, 0.0, math.radians(rot_z_deg))
    col.objects.link(dup)
    return dup


def rebuild_motel_estrada():
    print("\n=== PART B: REBUILDING motel_estrada.blend (ANTI-PLASTIC) ===")
    bpy.ops.wm.open_mainfile(filepath=BLEND_PATH)
    cols = {c.name: c for c in bpy.data.collections}
    col_env = cols.get("01_Terreno_Estrada") or bpy.context.scene.collection
    col_int = cols.get("04_Interior_Recepcao") or bpy.context.scene.collection
    col_props = cols.get("05_Cobertura_Props") or bpy.context.scene.collection

    # 1. DELETE ALL CONE TREES & SMOOTH PLACEHOLDERS
    to_remove = [
        "Pinheiros_Troncos", "Pinheiros_Copas",
        "Postes_Rodovia_Esq",
        "Poste_Neblina_Haste", "Poste_Neblina_Braco", "Poste_Neblina_Cupula",
        "Balcao_Monitor_CRT", "Recepcao_Quadro_Chaves",
        "Banco_Assento", "Banco_Encosto", "Banco_Pe_N", "Banco_Pe_S",
        "Prop_Maleta_Vermelha", "Prop_Maleta_Alca", "Prop_Maleta_Fecho_1", "Prop_Maleta_Fecho_2",
        "Prop_Maleta_Payoff_Corpo", "Prop_Maleta_Payoff_Alca", "Prop_Maleta_Payoff_Fecho1", "Prop_Maleta_Payoff_Fecho2",
    ]
    for name in to_remove:
        o = bpy.data.objects.get(name)
        if o:
            bpy.data.objects.remove(o, do_unlink=True)

    # 2. BUILD REAL 1K POLY HAVEN PBR MATERIALS (albedo + normal + roughness)
    m_asphalt = make_pbr_material("PBR_Asphalt",         "asphalt_02",            uv_scale=0.85, tint=(0.48, 0.49, 0.52), normal_strength=0.9)
    m_gravel  = make_pbr_material("PBR_Gravel_Shoulder", "dry_ground_rocks",      uv_scale=1.1,  tint=(0.78, 0.74, 0.68), normal_strength=1.1)
    m_terrain = make_pbr_material("PBR_Valley_Terrain",  "forest_ground_04",      uv_scale=3.8,  tint=(0.72, 0.75, 0.66), normal_strength=1.0)
    m_conc    = make_pbr_material("PBR_Concrete",        "gravel_concrete_04",    uv_scale=1.0,  tint=(0.82, 0.80, 0.77), normal_strength=0.9)
    m_cap     = make_pbr_material("PBR_Concrete_Cap",    "gravel_concrete_04",    uv_scale=1.6,  tint=(0.72, 0.71, 0.69), normal_strength=0.85)
    m_stucco  = make_pbr_material("PBR_Motel_Stucco",    "plastered_wall_02",     uv_scale=1.0,  tint=(0.78, 0.74, 0.67), normal_strength=0.85)
    m_int_w   = make_pbr_material("PBR_Interior_Wall",   "plastered_wall_05",     uv_scale=1.2,  tint=(0.86, 0.83, 0.76), normal_strength=0.75)
    m_int_flr = make_pbr_material("PBR_Interior_Floor",  "large_floor_tiles_02",  uv_scale=1.15, tint=(0.78, 0.76, 0.73), normal_strength=0.85)
    m_brick   = make_pbr_material("PBR_Brick",           "red_brick_03",          uv_scale=1.4,  tint=(0.76, 0.68, 0.64), normal_strength=1.1)
    m_wood_dk = make_pbr_material("PBR_Wood_Planks",     "weathered_brown_planks",uv_scale=1.2,  tint=(0.82, 0.76, 0.70), normal_strength=1.0)
    m_wood_rg = make_pbr_material("PBR_Wood_Rough",      "rough_wood",            uv_scale=1.5,  tint=(0.68, 0.56, 0.46), normal_strength=0.95)
    m_trim    = make_pbr_material("PBR_Trim_Metal",      "plastered_wall_05",     uv_scale=1.8,  tint=(0.24, 0.25, 0.26), normal_strength=0.6)
    m_door    = make_pbr_material("PBR_Door_Wood",       "rough_wood",            uv_scale=1.4,  tint=(0.56, 0.26, 0.22), normal_strength=0.85)
    m_dump    = make_pbr_material("PBR_Dumpster",        "plastered_wall_05",     uv_scale=1.8,  tint=(0.22, 0.34, 0.25), normal_strength=0.7)

    # Apply real PBR textures to EVERY structural surface!
    assign_mat(["Estrada_Asfalto", "Patio_Estacionamento"], m_asphalt, uv_scale=0.28)
    assign_mat(["Acostamento_Esq", "Acostamento_Dir_Norte", "Acostamento_Dir_Sul"], m_gravel, uv_scale=0.35)
    assign_mat(["Terreno_Vale_Horizonte"], m_terrain)
    assign_mat(["Calcada_Motel"], m_conc, uv_scale=0.35)
    assign_mat(["Mureta_Cobertura_Tampo", "Mureta_Pilar_Sul"], m_cap, uv_scale=0.6)
    assign_mat([
        "Motel_Parede_Norte", "Motel_Parede_Fundo", "Motel_Parede_Sul",
        "Fachada_Coluna_Norte", "Fachada_Verga_Jan", "Fachada_Pilar_Meio",
        "Fachada_Verga_Porta", "Fachada_Ala_Quartos", "Marquise_Forro",
    ], m_stucco, uv_scale=0.35)
    assign_mat([
        "Fachada_Peitoril_Jan", "Fachada_Base_Tijolo_N", "Fachada_Base_Tijolo_S",
        "Mureta_Cobertura_Base",
    ], m_brick, uv_scale=0.45)
    assign_mat(["Recepcao_Piso"], m_int_flr, uv_scale=0.45)
    assign_mat([
        "Recepcao_Parede_Fundo", "Recepcao_Parede_N", "Recepcao_Parede_S", "Recepcao_Teto",
    ], m_int_w, uv_scale=0.4)
    assign_mat(["Balcao_Recepcao_Base", "Recepcao_Lambris"], m_wood_dk, uv_scale=0.55)
    assign_mat(["Balcao_Recepcao_Tampo"], m_wood_rg, uv_scale=0.65)
    assign_mat(["Porta_Recepcao_Aberta", "Porta_Quarto_4", "Porta_Quarto_5"], m_door, uv_scale=0.6)
    assign_mat(["Cacamba_Corpo"], m_dump, uv_scale=0.6)
    assign_mat([
        "Motel_Teto", "Motel_Platibanda", "Marquise_Motel", "Cacamba_Tampa",
        "Janela_Moldura_Base", "Janela_Moldura_Topo",
        "Janela_Montante_1", "Janela_Montante_2", "Janela_Montante_3", "Janela_Montante_4",
        "Porta_Batente_N", "Porta_Batente_S", "Porta_Batente_T",
        "Batente_Quarto_4", "Batente_Quarto_4_B", "Batente_Quarto_5", "Batente_Quarto_5_B",
        "Moldura_Jan_Q4", "Moldura_Jan_Q4_T", "Moldura_Jan_Q5", "Moldura_Jan_Q5_T",
        "Marquise_Pilar_1", "Marquise_Pilar_2", "Marquise_Pilar_3", "Marquise_Pilar_4",
        "Placa_Motel_Suporte_1", "Placa_Motel_Suporte_2", "Placa_Motel_Caixa",
        "Totem_Poste_Esq", "Totem_Poste_Dir", "Totem_Caixa",
    ], m_trim, uv_scale=0.5)

    # 3. IMPORT REAL POLY HAVEN 3D PROPS (INTERIOR + EXTERIOR + POLES)
    # Interior counter props (replace grey cube!)
    import_prop_into_scene("CashRegister_01", "Prop_Caixa_Registradora", col_int, (16.82, 1.08, -2.05), rot_z_deg=-90.0, target_height=0.38, max_tris=1800)
    import_prop_into_scene("Television_01",   "Prop_TV_CRT_Balcao",      col_int, (16.85, 1.08, -4.65), rot_z_deg=-70.0, target_height=0.46, max_tris=1500)

    # Interior shelves + stocked products
    shelf1 = import_prop_into_scene("painted_wooden_shelves", "Prop_Prateleira_Norte", col_int, (17.55, 0.0, -6.25), rot_z_deg=-90.0, target_height=1.95, max_tris=1200)
    if shelf1:
        duplicate_linked_prop(shelf1[0], "Prop_Prateleira_Sul", col_int, (17.55, 0.0, 0.95), rot_z_deg=-90.0)
    import_prop_into_scene("russian_food_cans_01", "Prop_Latas_Prateleira",  col_int, (17.50, 0.96, -6.25), rot_z_deg=-90.0, target_height=0.22, max_tris=900)
    import_prop_into_scene("bleach_bottle",        "Prop_Garrafa_Alvejante", col_int, (17.50, 1.38, -6.10), rot_z_deg=-75.0, target_height=0.32, max_tris=600)
    import_prop_into_scene("all_purpose_cleaner",  "Prop_Limpador_Prat",     col_int, (17.50, 1.38, -6.45), rot_z_deg=-105.0,target_height=0.28, max_tris=600)

    # Interior wall props (replace flat brown board!)
    pic1 = import_prop_into_scene("hanging_picture_frame_01", "Prop_Quadro_Parede_1", col_int, (18.02, 1.65, -3.60), rot_z_deg=-90.0, target_height=0.68, max_tris=800)
    if pic1:
        duplicate_linked_prop(pic1[0], "Prop_Quadro_Parede_2", col_int, (18.02, 1.65, -2.55), rot_z_deg=-90.0)
    import_prop_into_scene("power_box_01", "Prop_Caixa_Energia", col_int, (18.02, 1.42, 1.85), rot_z_deg=-90.0, target_height=0.58, max_tris=900)
    import_prop_into_scene("korean_fire_extinguisher_01", "Prop_Extintor", col_int, (14.15, 0.0, 2.02), rot_z_deg=180.0, target_height=0.62, max_tris=900)

    # Real mounted fluorescent ceiling fixtures (paired with emissive strips)
    fl1 = import_prop_into_scene("mounted_fluorescent_lights", "Prop_Luminaria_Int_1", col_int, (15.20, 3.04, -4.50), rot_z_deg=0.0, target_width=1.45, max_tris=800)
    if fl1:
        duplicate_linked_prop(fl1[0], "Prop_Luminaria_Int_2", col_int, (15.20, 3.04, -1.50), rot_z_deg=0.0)
        duplicate_linked_prop(fl1[0], "Prop_Luminaria_Marq_1", col_props, (11.32, 3.12, -4.50), rot_z_deg=0.0)
        duplicate_linked_prop(fl1[0], "Prop_Luminaria_Marq_2", col_props, (11.32, 3.12,  1.00), rot_z_deg=0.0)

    # Exterior real porch bench, toolbox, trash can & fog-edge street lamp
    import_prop_into_scene("painted_wooden_bench", "Prop_Banco_Marquise", col_props, (12.48, 0.0, 3.50), rot_z_deg=-90.0, target_width=1.65, max_tris=1200)
    import_prop_into_scene("metal_toolbox",        "Prop_Caixa_Ferramentas", col_props, (12.48, 0.46, 3.50), rot_z_deg=-90.0, target_width=0.52, max_tris=900)
    import_prop_into_scene("metal_trash_can",      "Prop_Lixeira_Motel",  col_props, (12.45, 0.0, 2.25), rot_z_deg=0.0,   target_height=0.78, max_tris=900)
    import_prop_into_scene("street_lamp_01",       "Prop_Poste_Neblina",  col_props, (5.80, 0.0, -17.50), rot_z_deg=180.0, target_height=6.10, max_tris=1400)

    # Real wooden roadside electricity poles along -X every 28m (linked duplicates = low memory!)
    pole_src = import_prop_into_scene("modular_electricity_poles", "Prop_Poste_Rodovia_00", col_env, (-6.2, 0.0, 26.0), rot_z_deg=90.0, target_height=7.6, max_tris=1400, pick_largest=True)
    if pole_src:
        for iz in range(1, 10):
            tz = 26.0 - iz * 28.0
            duplicate_linked_prop(pole_src[0], f"Prop_Poste_Rodovia_{iz:02d}", col_env, (-6.2, 0.0, tz), rot_z_deg=90.0)

    # Clean up orphans, keep textures lean (max 1024px for terrain/road, 512px for props) & pack
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    downscale_images(max_dim=1024)
    ensure_f2f_materials_gltf_safe(list(bpy.data.materials), min_rough=0.68)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)

    # Export clean GLB (exclude Preview_Cam / lights)
    bpy.ops.object.select_all(action="DESELECT")
    export_objs = []
    for o in bpy.context.scene.objects:
        if o.name == "Preview_Cam" or o.type in ("CAMERA", "LIGHT"):
            continue
        o.select_set(True)
        export_objs.append(o)

    bpy.ops.export_scene.gltf(
        filepath=GLB_PATH,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
    )
    tris = count_tris(export_objs)
    kb = round(os.path.getsize(GLB_PATH) / 1024.0, 1)
    print(f"MOTEL EXPORTED: {GLB_PATH} | objs={len(export_objs)} | tris={tris} | {kb} KB")


if __name__ == "__main__":
    print("=== PART A: BAKING REAL SCATTER GLBS FOR INSTANCEDMESH ===")
    bake_scatter_prop("pine_tree_01", "scatter_pine_a.glb", target_height=9.2, max_tris=3200, max_tex=512)
    bake_scatter_prop("fir_tree_01",  "scatter_pine_b.glb", target_height=8.6, max_tris=3200, max_tex=512)
    bake_scatter_prop("shrub_01",     "scatter_bush.glb",   target_height=0.68, max_tris=900, max_tex=512, pick_single_mesh=True)
    bake_scatter_prop("boulder_01",   "scatter_rock.glb",   target_width=0.48,  max_tris=240, max_tex=512, pick_single_mesh=True)
    rebuild_motel_estrada()
    print("=== ALL ANTI-PLASTIC BLENDER BUILDS COMPLETE ===")
