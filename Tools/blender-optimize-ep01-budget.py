"""
Optimize triangle budget for ep01_bomba04 assets (WITHOUT touching leonard.glb, ep00_teste, or posto_vale.glb):
  - assets/props/scatter_rock.glb  -> ~300-400 tris
  - assets/props/scatter_bush.glb  -> ~400-500 tris
  - assets/characters/lewis.glb    -> ~12k-13k tris (preserving 30 NLA tracks, VGs, UVs, PBR)
  - assets/characters/josh.glb     -> ~12k-13k tris (preserving 30 NLA tracks, VGs, UVs, PBR)
  - assets/characters/kate.glb     -> ~13k-14k tris (preserving 25 NLA tracks, VGs, UVs, PBR)

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-optimize-ep01-budget.py
"""
import os
import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def count_scene_tris():
    total = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            total += len(o.data.loop_triangles)
    return total


def decimate_object(obj, ratio, min_tris=80):
    obj.data.calc_loop_triangles()
    cur = len(obj.data.loop_triangles)
    if cur <= min_tris or ratio >= 0.99:
        return cur
    eff_ratio = max(float(min_tris) / float(cur), min(1.0, ratio))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    # Insert Decimate BEFORE Armature modifier so vertex weights/rig stay 100% consistent
    mod = obj.modifiers.new(name="BudgetDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = eff_ratio
    mod.use_collapse_triangulate = False
    while len(obj.modifiers) > 1 and obj.modifiers[0] != mod:
        bpy.ops.object.modifier_move_up(modifier=mod.name)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def optimize_prop(rel_path, target_tris):
    path = os.path.join(ROOT, rel_path)
    before_mb = os.path.getsize(path) / (1024 * 1024)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    before_tris = count_scene_tris()

    ratio = float(target_tris) / float(max(1, before_tris))
    for o in list(bpy.data.objects):
        if o.type == "MESH":
            decimate_object(o, ratio, min_tris=max(60, int(target_tris * 0.15)))

    after_tris = count_scene_tris()
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
    )
    after_mb = os.path.getsize(path) / (1024 * 1024)
    print(f"RESULT|{os.path.basename(path)}|{before_tris}|{after_tris}|{before_mb:.2f}|{after_mb:.2f}|acts=0")


def optimize_character(rel_path, target_tris, expected_acts):
    path = os.path.join(ROOT, rel_path)
    before_mb = os.path.getsize(path) / (1024 * 1024)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    before_tris = count_scene_tris()
    before_acts = len(bpy.data.actions)

    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    nla_names = [tr.name for tr in arm.animation_data.nla_tracks] if (arm and arm.animation_data) else []
    print(f"\n[{os.path.basename(path)}] before={before_tris} tris, acts={before_acts}, nla={len(nla_names)}")

    ratio = float(target_tris) / float(max(1, before_tris))
    for o in list(bpy.data.objects):
        if o.type == "MESH":
            decimate_object(o, ratio, min_tris=80)

    after_tris = count_scene_tris()
    if arm and arm.animation_data:
        arm.animation_data.action = None
        for tr in arm.animation_data.nla_tracks:
            tr.mute = False

    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=True,
        export_morph=True,
        export_animations=True,
        export_nla_strips=True,
        export_nla_strips_merged_animation_name="",
        export_image_format="WEBP",
        export_image_quality=82,
        export_cameras=False,
        export_lights=False,
    )
    after_mb = os.path.getsize(path) / (1024 * 1024)

    # Verify actions preserved in exported GLB
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    verified_acts = len(bpy.data.actions)
    assert verified_acts == expected_acts, f"{os.path.basename(path)}: expected {expected_acts} actions, got {verified_acts}!"
    print(f"RESULT|{os.path.basename(path)}|{before_tris}|{after_tris}|{before_mb:.2f}|{after_mb:.2f}|acts={verified_acts}")


def main():
    optimize_prop(os.path.join("assets", "props", "scatter_rock.glb"), 350)
    optimize_prop(os.path.join("assets", "props", "scatter_bush.glb"), 450)
    optimize_character(os.path.join("assets", "characters", "lewis.glb"), 12800, 30)
    optimize_character(os.path.join("assets", "characters", "josh.glb"), 12800, 30)
    optimize_character(os.path.join("assets", "characters", "kate.glb"), 13200, 25)


if __name__ == "__main__":
    main()
