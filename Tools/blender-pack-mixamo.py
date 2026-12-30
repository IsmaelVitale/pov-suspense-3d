import argparse
import json
import os
import sys
import bpy
from bpy_extras import anim_utils
from mathutils import Vector


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []

    parser = argparse.ArgumentParser(
        description="Pack Mixamo base FBX + Without Skin FBX clips into a normalized matte F2F .glb (Blender 5.3+)"
    )
    parser.add_argument("--base-fbx", required=True, help="Base Mixamo With Skin / T-Pose FBX")
    parser.add_argument("--clips", nargs="+", required=True, help="List of Mixamo Without Skin FBX files")
    parser.add_argument("--out", required=True, help="Output .glb path")
    parser.add_argument("--texture", default=None, help="Optional base color texture image path")
    parser.add_argument("--material-name", default="Mat_Character_F2F", help="Material name")
    parser.add_argument("--height", type=float, default=1.76, help="Target character height in meters")
    parser.add_argument("--max-tex", type=int, default=1024, help="Max texture dimension (px)")
    parser.add_argument("--roughness", type=float, default=0.9, help="F2F matte roughness")
    parser.add_argument("--fps", type=int, default=30, help="Animation FPS (default 30)")
    parser.add_argument(
        "--strip-root-motion",
        action="store_true",
        help="Auto-convert Mixamo pack clips with forward Hips travel into clean In Place loops and report measured strideMeters",
    )
    return parser.parse_args(argv)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_armature(objs):
    for o in objs:
        if o.type == "ARMATURE":
            return o
    return None


def assign_action_slot_if_needed(strip, action, armature):
    slots = getattr(action, "slots", None)
    if not slots or len(slots) == 0:
        return
    # Prefer an OBJECT slot
    chosen = None
    for s in slots:
        if getattr(s, "target_id_type", "") == "OBJECT":
            chosen = s
            break
    if chosen is None:
        chosen = slots[0]
    try:
        strip.action_slot = chosen
    except Exception:
        pass


def normalize_character_height(armature, meshes, target_height):
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    min_z = float("inf")
    max_z = float("-inf")
    for m in meshes:
        eval_obj = m.evaluated_get(depsgraph)
        for corner in eval_obj.bound_box:
            wz = (eval_obj.matrix_world @ Vector(corner)).z
            min_z = min(min_z, wz)
            max_z = max(max_z, wz)
    if not (min_z < max_z):
        return 0.0
    cur_h = max_z - min_z
    if cur_h > 0.05 and target_height > 0.1:
        factor = target_height / cur_h
        armature.scale = (
            armature.scale.x * factor,
            armature.scale.y * factor,
            armature.scale.z * factor,
        )
        bpy.context.view_layer.update()
        # Re-evaluate ground alignment
        depsgraph = bpy.context.evaluated_depsgraph_get()
        new_min_z = float("inf")
        for m in meshes:
            eval_obj = m.evaluated_get(depsgraph)
            for corner in eval_obj.bound_box:
                wz = (eval_obj.matrix_world @ Vector(corner)).z
                new_min_z = min(new_min_z, wz)
        if abs(new_min_z) > 1e-4:
            armature.location.z -= new_min_z
            bpy.context.view_layer.update()
    return round(cur_h, 4)


def deduplicate_images():
    """Merge duplicate packed/external Mixamo images sharing the same source filename."""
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

    if not remap:
        return

    for mat in bpy.data.materials:
        if not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image in remap:
                node.image = remap[node.image]

    for dup in remap:
        if dup.users == 0:
            bpy.data.images.remove(dup)


def resize_and_pack_image(img, max_tex):
    if not img or img.type != "IMAGE":
        return
    w, h = img.size[0], img.size[1]
    if max(w, h) > max_tex and w > 0 and h > 0:
        scale = max_tex / float(max(w, h))
        new_w = max(2, int(round(w * scale / 2.0) * 2))
        new_h = max(2, int(round(h * scale / 2.0) * 2))
        img.scale(new_w, new_h)
    try:
        img.pack()
    except Exception:
        pass


def setup_matte_material(meshes, texture_path, material_name, roughness, max_tex):
    # Resize any packed/loaded textures first
    if texture_path and os.path.exists(texture_path):
        img = bpy.data.images.load(os.path.abspath(texture_path), check_existing=True)
        resize_and_pack_image(img, max_tex)

        mat = bpy.data.materials.new(name=material_name)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = roughness
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        for m in meshes:
            m.data.materials.clear()
            m.data.materials.append(mat)
    else:
        deduplicate_images()
        used_images = set()

        for mat in bpy.data.materials:
            if not mat.node_tree:
                continue
            nt = mat.node_tree
            bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if not bsdf:
                continue

            # Enforce matte F2F PBR: strip Mixamo non-PBR Glossiness/Specular links
            bsdf.inputs["Metallic"].default_value = 0.0
            for link in list(bsdf.inputs["Metallic"].links):
                nt.links.remove(link)

            for link in list(bsdf.inputs["Roughness"].links):
                nt.links.remove(link)
            bsdf.inputs["Roughness"].default_value = roughness

            if "Specular IOR Level" in bsdf.inputs:
                for link in list(bsdf.inputs["Specular IOR Level"].links):
                    nt.links.remove(link)
                bsdf.inputs["Specular IOR Level"].default_value = 0.25

            # Soften normal map slightly for F2F matte look
            for node in nt.nodes:
                if node.type == "NORMAL_MAP" and "Strength" in node.inputs:
                    node.inputs["Strength"].default_value = min(
                        0.65, node.inputs["Strength"].default_value
                    )

            # Convert hair/eyelash Alpha link into glTF MASK cutout (avoids WebGPU transparency sort artifacts)
            alpha_inp = bsdf.inputs.get("Alpha")
            if alpha_inp and alpha_inp.is_linked:
                src_socket = alpha_inp.links[0].from_socket
                src_node = alpha_inp.links[0].from_node
                # Prefer reusing the Base Color image's Alpha channel when same texture
                base_inp = bsdf.inputs.get("Base Color")
                if (
                    base_inp
                    and base_inp.is_linked
                    and base_inp.links[0].from_node.type == "TEX_IMAGE"
                    and src_node.type == "TEX_IMAGE"
                    and base_inp.links[0].from_node.image == src_node.image
                ):
                    src_socket = base_inp.links[0].from_node.outputs["Alpha"]
                for link in list(alpha_inp.links):
                    nt.links.remove(link)
                math_node = nt.nodes.new("ShaderNodeMath")
                math_node.operation = "GREATER_THAN"
                math_node.inputs[1].default_value = 0.42
                nt.links.new(src_socket, math_node.inputs[0])
                nt.links.new(math_node.outputs["Value"], alpha_inp)
                mat.use_backface_culling = False

            # Remove unlinked TEX_IMAGE nodes (unused gloss/specular textures)
            for node in list(nt.nodes):
                if node.type == "TEX_IMAGE":
                    is_used = any(out.is_linked for out in node.outputs)
                    if not is_used:
                        nt.nodes.remove(node)
                    elif node.image:
                        used_images.add(node.image)

        # Remove orphaned images and resize/pack all used textures
        for img in list(bpy.data.images):
            if img.type != "IMAGE":
                continue
            if img not in used_images and img.users == 0:
                bpy.data.images.remove(img)
            elif img in used_images:
                resize_and_pack_image(img, max_tex)


def strip_linear_root_motion_if_needed(action, armature, enabled):
    """Detects horizontal Mixamo Hips travel (X/Z in Mixamo bone space) and removes linear drift cleanly."""
    slots = getattr(action, "slots", None)
    if not slots or len(slots) == 0:
        return None
    slot = next((s for s in slots if getattr(s, "target_id_type", "") == "OBJECT"), slots[0])
    bag = anim_utils.action_get_channelbag_for_slot(action, slot)
    if not bag:
        return None

    f0, f1 = action.frame_range
    span = max(1.0, f1 - f0)
    scale_x = abs(armature.scale.x) if armature else 1.0
    scale_z = abs(armature.scale.z) if armature else 1.0

    hips_curves = {}
    for fc in bag.fcurves:
        if "Hips" in fc.data_path and fc.data_path.endswith(".location") and fc.array_index in (0, 2):
            hips_curves[fc.array_index] = fc

    dx_bone = 0.0
    dz_bone = 0.0
    if 0 in hips_curves:
        dx_bone = hips_curves[0].evaluate(f1) - hips_curves[0].evaluate(f0)
    if 2 in hips_curves:
        dz_bone = hips_curves[2].evaluate(f1) - hips_curves[2].evaluate(f0)

    dx_m = dx_bone * scale_x
    dz_m = dz_bone * scale_z
    dist_m = (dx_m * dx_m + dz_m * dz_m) ** 0.5
    if dist_m <= 0.25:
        return None

    if enabled:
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
    return round(dist_m, 3)


def main():
    args = parse_args()
    clear_scene()

    scene = bpy.context.scene
    scene.render.fps = args.fps
    scene.render.fps_base = 1.0

    # 1. Import base Mixamo character
    bpy.ops.import_scene.fbx(
        filepath=os.path.abspath(args.base_fbx),
        automatic_bone_orientation=False,
        ignore_leaf_bones=False,
    )

    base_objs = list(bpy.context.scene.objects)
    base_armature = get_armature(base_objs)
    if base_armature is None:
        raise RuntimeError(f"No Armature found in base FBX: {args.base_fbx}")

    base_meshes = [o for o in base_objs if o.type == "MESH"]

    # Remove any default T-pose action from base FBX
    if base_armature.animation_data:
        old_act = base_armature.animation_data.action
        base_armature.animation_data.action = None
        if old_act and old_act.users == 0:
            bpy.data.actions.remove(old_act)

    # Clear existing NLA tracks
    if not base_armature.animation_data:
        base_armature.animation_data_create()
    for trk in list(base_armature.animation_data.nla_tracks):
        base_armature.animation_data.nla_tracks.remove(trk)

    orig_height = normalize_character_height(base_armature, base_meshes, args.height)
    setup_matte_material(
        base_meshes, args.texture, args.material_name, args.roughness, args.max_tex
    )

    # 2. Import each Without Skin FBX clip and push to an NLA track on base_armature
    packed_clips = []
    for clip_path in args.clips:
        abs_clip = os.path.abspath(clip_path)
        if not os.path.exists(abs_clip):
            raise FileNotFoundError(f"Clip FBX not found: {abs_clip}")

        clip_name = os.path.splitext(os.path.basename(abs_clip))[0]
        before_objs = set(bpy.data.objects)
        before_actions = set(bpy.data.actions)

        bpy.ops.import_scene.fbx(
            filepath=abs_clip,
            automatic_bone_orientation=False,
            ignore_leaf_bones=False,
        )

        new_objs = [o for o in bpy.data.objects if o not in before_objs]
        new_actions = [a for a in bpy.data.actions if a not in before_actions]

        clip_armature = get_armature(new_objs)
        chosen_action = None
        if clip_armature and clip_armature.animation_data and clip_armature.animation_data.action:
            chosen_action = clip_armature.animation_data.action
        elif new_actions:
            chosen_action = new_actions[0]

        if chosen_action is not None:
            chosen_action.name = clip_name
            chosen_action.use_fake_user = True
            measured_stride = strip_linear_root_motion_if_needed(
                chosen_action, base_armature, args.strip_root_motion
            )
            f_start, f_end = chosen_action.frame_range
            if f_end <= f_start:
                f_end = f_start + 1.0

            track = base_armature.animation_data.nla_tracks.new()
            track.name = clip_name
            strip = track.strips.new(clip_name, int(round(f_start)), chosen_action)
            strip.action_frame_start = f_start
            strip.action_frame_end = f_end
            assign_action_slot_if_needed(strip, chosen_action, base_armature)
            track.mute = True

            packed_clips.append(
                {
                    "name": clip_name,
                    "frames": [round(f_start, 2), round(f_end, 2)],
                    "durationSec": round((f_end - f_start) / float(args.fps), 3),
                    "measuredStrideMeters": measured_stride,
                    "rootMotionStripped": bool(measured_stride and args.strip_root_motion),
                }
            )

        # Clean up imported temporary objects/armatures
        for o in new_objs:
            data = o.data
            bpy.data.objects.remove(o, do_unlink=True)
            if data and data.users == 0:
                if isinstance(data, bpy.types.Armature):
                    bpy.data.armatures.remove(data)
                elif isinstance(data, bpy.types.Mesh):
                    bpy.data.meshes.remove(data)

    # Unmute tracks for glTF export? Wait: glTF exporter exports NLA tracks regardless of mute when export_nla_strips=True,
    # keeping active action = None so bind pose stays clean and every track exports as its own AnimationClip.
    base_armature.animation_data.action = None
    for trk in base_armature.animation_data.nla_tracks:
        trk.mute = False

    # Select base armature + meshes
    bpy.ops.object.select_all(action="DESELECT")
    base_armature.select_set(True)
    for m in base_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = base_armature

    out_abs = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    bpy.ops.export_scene.gltf(
        filepath=out_abs,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=True,
        export_morph=True,
        export_morph_normal=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_nla_strips_merged_animation_name="Animation",
        export_optimize_animation_size=True,
    )

    report = {
        "status": "ok",
        "out": out_abs,
        "fileSizeKB": round(os.path.getsize(out_abs) / 1024.0, 1),
        "origHeight": orig_height,
        "targetHeight": args.height,
        "clipsPacked": packed_clips,
    }
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
