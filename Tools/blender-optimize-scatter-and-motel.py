import bpy
import bmesh
import math
import os
import glob
from mathutils import Vector

ROOT = os.path.abspath(os.getcwd())
SRC_MOD = os.path.join(ROOT, "assets", "polyhaven_src", "mod")
OUT_PROPS = os.path.join(ROOT, "assets", "props")
BLEND_PATH = os.path.join(ROOT, "assets", "sets", "motel_estrada.blend")
GLB_PATH = os.path.join(ROOT, "assets", "sets", "motel_estrada.glb")


def find_gltf(mod_id):
    d = os.path.join(SRC_MOD, mod_id)
    cands = glob.glob(os.path.join(d, "*.gltf")) + glob.glob(os.path.join(d, "*.glb"))
    return cands[0] if cands else None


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


def is_foliage_mat(mat):
    if not mat:
        return False
    nm = mat.name.lower()
    if any(k in nm for k in ("needle", "leaf", "leaves", "foliage", "branch", "twig", "frond", "fern", "shrub")):
        return True
    if mat.node_tree:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf and bsdf.inputs.get("Alpha") and bsdf.inputs["Alpha"].is_linked:
            return True
    return False


def optimize_tree_mesh(obj, target_foliage_faces=1800, target_bark_tris=1200, card_scale=1.65):
    """Split foliage vs bark, thin foliage islands/faces deterministically & inflate cards slightly so canopy stays lush at ~4k tris!"""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()

    fol_mat_indices = {i for i, m in enumerate(obj.data.materials) if is_foliage_mat(m)}
    fol_faces = [f for f in bm.faces if f.material_index in fol_mat_indices]

    if len(fol_faces) > target_foliage_faces:
        # Group connected foliage components (needles/twigs) via BFS so we keep whole branch cards intact!
        fol_set = set(fol_faces)
        visited = set()
        islands = []
        for f in fol_faces:
            if f in visited:
                continue
            comp = []
            stack = [f]
            visited.add(f)
            while stack:
                cur = stack.pop()
                comp.append(cur)
                for e in cur.edges:
                    for nf in e.link_faces:
                        if nf in fol_set and nf not in visited:
                            visited.add(nf)
                            stack.append(nf)
            islands.append(comp)

        # Deterministic sort by island center Z then X so thinning is uniform top-to-bottom
        def island_key(comp):
            c = sum((f.calc_center_median() for f in comp), Vector((0, 0, 0))) / max(1, len(comp))
            return (round(c.z, 2), round(c.x, 2), round(c.y, 2))

        islands.sort(key=island_key)
        keep_ratio = max(0.015, float(target_foliage_faces) / float(len(fol_faces)))
        stride = max(1, int(round(1.0 / keep_ratio)))

        to_delete = []
        kept_islands = []
        for idx, comp in enumerate(islands):
            if idx % stride == 0:
                kept_islands.append(comp)
            else:
                to_delete.extend(comp)

        # Inflate kept foliage cards slightly around their local center so the silhouette stays dense & lush!
        if card_scale > 1.01:
            for comp in kept_islands:
                verts = list({v for f in comp for v in f.verts})
                if not verts:
                    continue
                center = sum((v.co for v in verts), Vector((0, 0, 0))) / float(len(verts))
                for v in verts:
                    v.co = center + (v.co - center) * card_scale

        bmesh.ops.delete(bm, geom=to_delete, context="FACES")

    bm.to_mesh(obj.data)
    bm.free()

    # Now gently decimate remaining bark/trunk if still heavy
    cur_t = count_tris([obj])
    budget = target_foliage_faces * 2 + target_bark_tris
    if cur_t > budget * 1.4:
        ratio = max(0.08, min(0.85, float(budget) / float(cur_t)))
        mod = obj.modifiers.new("Decimate_Tree", "DECIMATE")
        mod.ratio = ratio
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        try:
            bpy.ops.object.modifier_apply(modifier=mod.name)
        except Exception:
            obj.modifiers.remove(mod)


def optimize_images_and_mats(max_dim=512, min_rough=0.72):
    for mat in bpy.data.materials:
        if not mat or not mat.node_tree:
            continue
        nt = mat.node_tree
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if out and out.inputs.get("Displacement"):
            for lnk in list(out.inputs["Displacement"].links):
                nt.links.remove(lnk)
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf:
            r_in = bsdf.inputs.get("Roughness")
            if r_in and not r_in.is_linked:
                r_in.default_value = max(r_in.default_value, min_rough)
            a_in = bsdf.inputs.get("Alpha")
            if a_in and a_in.is_linked:
                mat.use_backface_culling = False

    for img in bpy.data.images:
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


def bake_single_lean_tree(mod_id, out_name, target_height, target_fol_faces=1600, card_scale=1.75):
    gltf_path = find_gltf(mod_id)
    if not gltf_path:
        return
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=gltf_path)

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    # Keep ONLY 1 single tree (middle/tallest tree variant) instead of all 3 trees in the pack!
    meshes.sort(key=lambda o: len(o.data.polygons), reverse=True)
    keep = meshes[0]
    for o in list(bpy.context.scene.objects):
        if o != keep:
            bpy.data.objects.remove(o, do_unlink=True)

    mw = keep.matrix_world.copy()
    keep.parent = None
    keep.matrix_world = mw
    bpy.ops.object.select_all(action="SELECT")
    bpy.context.view_layer.objects.active = keep
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    optimize_tree_mesh(keep, target_foliage_faces=target_fol_faces, target_bark_tris=1200, card_scale=card_scale)

    mn, mx = compute_bounds([keep])
    dims = mx - mn
    cx, cy, cz = (mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, mn.z
    sc = target_height / dims.z if dims.z > 0.05 else 1.0
    for v in keep.data.vertices:
        v.co = (v.co - Vector((cx, cy, cz))) * sc

    optimize_images_and_mats(max_dim=512, min_rough=0.76)
    bpy.ops.outliner.orphans_purge(do_recursive=True)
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
        export_image_quality=80,
        export_cameras=False,
        export_lights=False,
    )
    print(f"LEAN TREE OK: {out_name} | tris={count_tris([keep])} | {round(os.path.getsize(out_path)/1024.0, 1)} KB")


def compress_existing_prop(glb_name, target_tris=1400, max_dim=512):
    p = os.path.join(OUT_PROPS, glb_name)
    if not os.path.isfile(p):
        return
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=p)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    cur_t = count_tris(meshes)
    if cur_t > target_tris:
        ratio = max(0.15, float(target_tris) / float(cur_t))
        for o in meshes:
            mod = o.modifiers.new("Dec", "DECIMATE")
            mod.ratio = ratio
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception:
                o.modifiers.remove(mod)
    optimize_images_and_mats(max_dim=max_dim, min_rough=0.76)
    bpy.ops.export_scene.gltf(
        filepath=p,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=80,
        export_cameras=False,
        export_lights=False,
    )
    print(f"LEAN PROP OK: {glb_name} | tris={count_tris(meshes)} | {round(os.path.getsize(p)/1024.0, 1)} KB")


def reexport_lean_motel():
    bpy.ops.wm.open_mainfile(filepath=BLEND_PATH)
    # Keep terrain/road/concrete/stucco at 1024px, shrink prop textures to 512px, export WebP compressed GLB!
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
            img.scale(max(2, int(round(w * sc / 2.0) * 2)), max(2, int(round(h * sc / 2.0) * 2)))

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
    print(f"LEAN MOTEL OK: {GLB_PATH} | objs={len(objs)} | tris={count_tris(objs)} | {round(os.path.getsize(GLB_PATH)/1024.0, 1)} KB")


if __name__ == "__main__":
    bake_single_lean_tree("pine_tree_01", "scatter_pine_a.glb", target_height=9.2, target_fol_faces=1500, card_scale=1.75)
    bake_single_lean_tree("fir_tree_01",  "scatter_pine_b.glb", target_height=8.6, target_fol_faces=1500, card_scale=1.75)
    compress_existing_prop("scatter_bush.glb", target_tris=1200, max_dim=512)
    compress_existing_prop("scatter_rock.glb", target_tris=280, max_dim=512)
    reexport_lean_motel()
    print("=== OPTIMIZATION COMPLETE ===")
