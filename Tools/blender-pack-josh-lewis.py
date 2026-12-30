"""
Pack Mixamo base FBX + 12 Locomotion clips + 15 Gestures + 3 Vehicle clips (30 total)
for BOTH:
  - assets/characters/josh.glb  (Ch23_nonPBR.fbx, height=1.78m)
  - assets/characters/lewis.glb (Ch12_nonPBR.fbx, height=1.77m)

Follows the proven pattern of tools/blender-pack-mixamo.py + tools/blender-append-leonard-car-clips.py.

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-pack-josh-lewis.py
"""
import os
import re
import json
import bpy
from bpy_extras import anim_utils
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
FPS = 30

LOCOMOTION_FILES = [
    ("idle", "idle.fbx"),
    ("jump", "jump.fbx"),
    ("strafe_left", "left strafe walking.fbx"),
    ("strafe_left_fast", "left strafe.fbx"),
    ("turn_left_90", "left turn 90.fbx"),
    ("turn_left", "left turn.fbx"),
    ("strafe_right", "right strafe walking.fbx"),
    ("strafe_right_fast", "right strafe.fbx"),
    ("turn_right_90", "right turn 90.fbx"),
    ("turn_right", "right turn.fbx"),
    ("run", "running.fbx"),
    ("walk_slow", "walking.fbx"),
]

GESTURE_FILES = [
    ("acknowledging", "acknowledging.fbx"),
    ("angry_gesture", "angry gesture.fbx"),
    ("annoyed_shake", "annoyed head shake.fbx"),
    ("being_cocky", "being cocky.fbx"),
    ("dismissing", "dismissing gesture.fbx"),
    ("happy_gesture", "happy hand gesture.fbx"),
    ("hard_nod", "hard head nod.fbx"),
    ("nod_yes", "head nod yes.fbx"),
    ("lengthy_nod", "lengthy head nod.fbx"),
    ("look_away", "look away gesture.fbx"),
    ("relieved_sigh", "relieved sigh.fbx"),
    ("sarcastic_nod", "sarcastic head nod.fbx"),
    ("shake_no", "shaking head no.fbx"),
    ("thoughtful_shake", "thoughtful head shake.fbx"),
    ("weight_shift", "weight shift.fbx"),
]

CAR_FILES = [
    ("Driving", "Driving.fbx"),
    ("Entering Car", "Entering Car.fbx"),
    ("Exiting Car", "Exiting Car.fbx"),
]


def get_action_fcurves(action):
    fcurves = []
    if hasattr(action, "layers"):
        for layer in action.layers:
            for strip in layer.strips:
                if hasattr(strip, "channelbags"):
                    for bag in strip.channelbags:
                        fcurves.extend(list(bag.fcurves))
    if not fcurves and hasattr(action, "fcurves"):
        fcurves = list(action.fcurves)
    return fcurves


def assign_slot(strip, action):
    slots = getattr(action, "slots", None)
    if not slots:
        return
    chosen = next((s for s in slots if getattr(s, "target_id_type", "") == "OBJECT"), slots[0])
    try:
        strip.action_slot = chosen
    except Exception:
        pass


def normalize_height(armature, meshes, target_height):
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    min_z, max_z = float("inf"), float("-inf")
    for m in meshes:
        ev = m.evaluated_get(dg)
        for c in ev.bound_box:
            wz = (ev.matrix_world @ Vector(c)).z
            min_z = min(min_z, wz)
            max_z = max(max_z, wz)
    cur_h = max_z - min_z
    if cur_h > 0.05 and target_height > 0.1:
        factor = target_height / cur_h
        armature.scale = tuple(s * factor for s in armature.scale)
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        new_min_z = float("inf")
        for m in meshes:
            ev = m.evaluated_get(dg)
            for c in ev.bound_box:
                wz = (ev.matrix_world @ Vector(c)).z
                new_min_z = min(new_min_z, wz)
        if abs(new_min_z) > 1e-4:
            armature.location.z -= new_min_z
            bpy.context.view_layer.update()
    return cur_h


def deduplicate_and_matte_materials(roughness=0.90, max_tex=1024):
    canonical = {}
    remap = {}
    for img in list(bpy.data.images):
        if img.type != "IMAGE":
            continue
        key = os.path.basename(img.filepath or img.name).lower()
        if not key:
            continue
        if key not in canonical:
            canonical[key] = img
        elif canonical[key] != img:
            remap[img] = canonical[key]
    if remap:
        for mat in bpy.data.materials:
            if not mat.node_tree:
                continue
            for n in mat.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image in remap:
                    n.image = remap[n.image]
        for dup in remap:
            if dup.users == 0:
                bpy.data.images.remove(dup)

    used_images = set()
    for mat in bpy.data.materials:
        if not mat.node_tree:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue
        bsdf.inputs["Metallic"].default_value = 0.0
        for lk in list(bsdf.inputs["Metallic"].links):
            nt.links.remove(lk)
        for lk in list(bsdf.inputs["Roughness"].links):
            nt.links.remove(lk)
        bsdf.inputs["Roughness"].default_value = roughness
        if "Specular IOR Level" in bsdf.inputs:
            for lk in list(bsdf.inputs["Specular IOR Level"].links):
                nt.links.remove(lk)
            bsdf.inputs["Specular IOR Level"].default_value = 0.25
        for node in nt.nodes:
            if node.type == "NORMAL_MAP" and "Strength" in node.inputs:
                node.inputs["Strength"].default_value = min(0.65, node.inputs["Strength"].default_value)
        alpha_inp = bsdf.inputs.get("Alpha")
        if alpha_inp and alpha_inp.is_linked:
            src_socket = alpha_inp.links[0].from_socket
            src_node = alpha_inp.links[0].from_node
            base_inp = bsdf.inputs.get("Base Color")
            if (
                base_inp
                and base_inp.is_linked
                and base_inp.links[0].from_node.type == "TEX_IMAGE"
                and src_node.type == "TEX_IMAGE"
                and base_inp.links[0].from_node.image == src_node.image
            ):
                src_socket = base_inp.links[0].from_node.outputs["Alpha"]
            for lk in list(alpha_inp.links):
                nt.links.remove(lk)
            mn = nt.nodes.new("ShaderNodeMath")
            mn.operation = "GREATER_THAN"
            mn.inputs[1].default_value = 0.42
            nt.links.new(src_socket, mn.inputs[0])
            nt.links.new(mn.outputs["Value"], alpha_inp)
            mat.use_backface_culling = False
        for node in list(nt.nodes):
            if node.type == "TEX_IMAGE":
                if not any(out.is_linked for out in node.outputs):
                    nt.nodes.remove(node)
                elif node.image:
                    used_images.add(node.image)

    for img in list(bpy.data.images):
        if img.type != "IMAGE":
            continue
        if img not in used_images and img.users == 0:
            bpy.data.images.remove(img)
        elif img in used_images:
            w, h = img.size[0], img.size[1]
            # Use 512px for normal/rough/secondary, 1024px for diffuse hero
            limit = max_tex if any(k in img.name.lower() for k in ("diffuse", "albedo", "color", "basecolor")) else min(512, max_tex)
            if max(w, h) > limit and w > 0 and h > 0:
                sc = limit / float(max(w, h))
                nw = max(2, int(round(w * sc / 2.0) * 2))
                nh = max(2, int(round(h * sc / 2.0) * 2))
                img.scale(nw, nh)
            try:
                img.pack()
            except Exception:
                pass


def pack_character(name, base_fbx, loco_dir, gest_dir, car_dir, out_glb, target_height):
    print(f"\n==================== PACKING {name.upper()} ====================")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    bpy.context.scene.render.fps_base = 1.0

    bpy.ops.import_scene.fbx(filepath=base_fbx, ignore_leaf_bones=False)
    arm = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not arm:
        raise RuntimeError(f"No Armature in {base_fbx}")

    # Clear any stray base action
    if arm.animation_data:
        arm.animation_data.action = None
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)

    raw_h = normalize_height(arm, meshes, target_height)
    deduplicate_and_matte_materials(roughness=0.90, max_tex=1024)

    target_bones = {b.name for b in arm.data.bones}
    sample_hips = next((b.name for b in arm.data.bones if b.name.lower().endswith("hips")), "mixamorig:Hips")
    target_prefix = sample_hips[:-4] if sample_hips.lower().endswith("hips") else ""
    arm_scale = arm.scale.copy()
    print(f"Base: {os.path.basename(base_fbx)} | raw_h={raw_h:.3f}m -> {target_height:.3f}m | bones={len(target_bones)} | prefix='{target_prefix}'")

    if not arm.animation_data:
        arm.animation_data_create()

    clip_list = []
    for clip_name, fname in LOCOMOTION_FILES:
        clip_list.append((clip_name, os.path.join(loco_dir, fname), True))
    for clip_name, fname in GESTURE_FILES:
        clip_list.append((clip_name, os.path.join(gest_dir, fname), True))
    for clip_name, fname in CAR_FILES:
        # Preserve root motion on Entering Car / Exiting Car; strip horizontal drift on Driving only
        clip_list.append((clip_name, os.path.join(car_dir, fname), (clip_name == "Driving")))

    clip_report = []
    strides = {}

    for clip_name, fbx_path, strip_rm in clip_list:
        if not os.path.isfile(fbx_path):
            raise FileNotFoundError(f"Missing clip FBX: {fbx_path}")

        before_objs = set(bpy.data.objects)
        before_acts = set(bpy.data.actions)
        bpy.ops.import_scene.fbx(filepath=fbx_path, ignore_leaf_bones=False)
        added_objs = [o for o in bpy.data.objects if o not in before_objs]
        added_acts = [a for a in bpy.data.actions if a not in before_acts]

        fbx_arm = next((o for o in added_objs if o.type == "ARMATURE"), None)
        act = fbx_arm.animation_data.action if (fbx_arm and fbx_arm.animation_data and fbx_arm.animation_data.action) else (added_acts[0] if added_acts else None)
        if not act:
            raise RuntimeError(f"No action found in {fbx_path}")

        fbx_scale = fbx_arm.scale.x if fbx_arm else 0.01
        loc_scale = (fbx_scale / arm_scale.x) if abs(arm_scale.x) > 1e-6 else 1.0
        act.name = clip_name
        fcurves = get_action_fcurves(act)

        hips_curves = {}
        for fc in fcurves:
            m = re.match(r'^pose\.bones\["([^"]+)"\]\.(.+)$', fc.data_path)
            if m:
                bname, prop = m.group(1), m.group(2)
                if bname not in target_bones:
                    stripped = re.sub(r'^mixamorig\d*:?', '', bname)
                    cand = target_prefix + stripped
                    if cand in target_bones:
                        fc.data_path = f'pose.bones["{cand}"].{prop}'
                        bname = cand
                if bname.lower().endswith("hips") and prop == "location":
                    if abs(loc_scale - 1.0) > 1e-3:
                        for kp in fc.keyframe_points:
                            kp.co.y *= loc_scale
                            kp.handle_left.y *= loc_scale
                            kp.handle_right.y *= loc_scale
                        fc.update()
                    if fc.array_index in (0, 2):
                        hips_curves[fc.array_index] = fc

        f0, f1 = act.frame_range
        span = max(1.0, f1 - f0)
        dur = round(span / float(FPS), 3)

        # Measure horizontal Hips travel in world meters
        dx_bone = (hips_curves[0].evaluate(f1) - hips_curves[0].evaluate(f0)) if 0 in hips_curves else 0.0
        dz_bone = (hips_curves[2].evaluate(f1) - hips_curves[2].evaluate(f0)) if 2 in hips_curves else 0.0
        dist_m = ((dx_bone * abs(arm_scale.x)) ** 2 + (dz_bone * abs(arm_scale.z)) ** 2) ** 0.5
        if clip_name in ("walk_slow", "run", "strafe_left", "strafe_right", "strafe_left_fast", "strafe_right_fast"):
            strides[clip_name] = round(dist_m, 3)

        if strip_rm:
            if clip_name == "Driving":
                for idx in (0, 2):
                    if idx in hips_curves:
                        fc = hips_curves[idx]
                        for kp in fc.keyframe_points:
                            kp.co.y = 0.0
                            kp.handle_left.y = 0.0
                            kp.handle_right.y = 0.0
                        fc.update()
            elif dist_m > 0.15:
                for idx, delta in ((0, dx_bone), (2, dz_bone)):
                    if idx in hips_curves and abs(delta) > 1e-4:
                        fc = hips_curves[idx]
                        for kp in fc.keyframe_points:
                            frac = (kp.co.x - f0) / span
                            shift = delta * frac
                            kp.co.y -= shift
                            kp.handle_left.y -= shift
                            kp.handle_right.y -= shift
                        fc.update()

        for o in added_objs:
            bpy.data.objects.remove(o, do_unlink=True)

        tr = arm.animation_data.nla_tracks.new()
        tr.name = clip_name
        strip = tr.strips.new(clip_name, int(round(f0)), act)
        assign_slot(strip, act)
        tr.mute = False
        clip_report.append((clip_name, dur, round(dist_m, 3)))

    arm.animation_data.action = None
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    total_tris = sum(len(o.data.polygons) for o in meshes)

    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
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
    size_mb = os.path.getsize(out_glb) / (1024 * 1024)
    print(f"EXPORTED {out_glb} | {size_mb:.2f} MB | {total_tris} polys | prefix='{target_prefix}' | clips={len(clip_report)}")
    print("STRIDES:", json.dumps(strides))
    print("CLIPS:", json.dumps([{"name": c, "dur": d, "rawTravelM": m} for c, d, m in clip_report]))


def main():
    pack_character(
        "josh",
        os.path.join(ROOT, "assets", "characters", "Josh", "Ch23_nonPBR.fbx"),
        os.path.join(ROOT, "assets", "characters", "Josh", "Locomotion Pack"),
        os.path.join(ROOT, "assets", "characters", "Josh", "Gestures Pack Basic"),
        os.path.join(ROOT, "assets", "characters", "Josh"),
        os.path.join(ROOT, "assets", "characters", "josh.glb"),
        1.78,
    )
    pack_character(
        "lewis",
        os.path.join(ROOT, "assets", "characters", "Lewis", "Locomotion Pack", "Ch12_nonPBR.fbx"),
        os.path.join(ROOT, "assets", "characters", "Lewis", "Locomotion Pack"),
        os.path.join(ROOT, "assets", "characters", "Lewis", "Gestures Pack Basic"),
        os.path.join(ROOT, "assets", "characters", "Lewis"),
        os.path.join(ROOT, "assets", "characters", "lewis.glb"),
        1.77,
    )


if __name__ == "__main__":
    main()
