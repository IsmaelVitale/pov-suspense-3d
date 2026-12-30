import bpy
import os
import re
from mathutils import Vector

ROOT = os.path.abspath(os.getcwd())
GLB_PATH = os.path.join(ROOT, "assets", "characters", "leonard.glb")
NEW_CLIPS = [
    ("Driving",      os.path.join(ROOT, "assets", "characters", "Leonard", "Driving.fbx")),
    ("Entering Car", os.path.join(ROOT, "assets", "characters", "Leonard", "Entering Car.fbx")),
    ("Exiting Car",  os.path.join(ROOT, "assets", "characters", "Leonard", "Exiting Car.fbx")),
]


def get_action_fcurves(action):
    # Blender 5.3 layered actions support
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


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    bpy.ops.import_scene.gltf(filepath=GLB_PATH)

    arm = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
    if not arm:
        raise RuntimeError("No Armature found in leonard.glb")

    target_bones = {b.name for b in arm.data.bones}
    # Detect prefix on Leonard's armature (e.g. "mixamorig9:")
    sample_hips = next((b.name for b in arm.data.bones if b.name.lower().endswith("hips")), "mixamorig9:Hips")
    target_prefix = sample_hips[:-4] if sample_hips.lower().endswith("hips") else ""
    print(f"Target Armature: {arm.name} | bones={len(target_bones)} | prefix='{target_prefix}'")
    print(f"Existing NLA tracks: {len(arm.animation_data.nla_tracks) if arm.animation_data else 0}")

    if not arm.animation_data:
        arm.animation_data_create()

    # Remove previous versions of these 3 tracks if re-running
    new_names = {n for n, _ in NEW_CLIPS}
    for tr in list(arm.animation_data.nla_tracks):
        if tr.name in new_names:
            arm.animation_data.nla_tracks.remove(tr)

    # Clear active action before importing FBXs
    arm.animation_data.action = None

    # Measure arm bone scale vs FBX scale
    arm_scale = arm.scale.copy()
    print(f"Leonard Armature scale: {tuple(round(v, 5) for v in arm_scale)}")

    for clip_name, fbx_path in NEW_CLIPS:
        if not os.path.isfile(fbx_path):
            print(f"MISSING: {fbx_path}")
            continue
        before_objs = set(bpy.data.objects)
        before_acts = set(bpy.data.actions)

        bpy.ops.import_scene.fbx(filepath=fbx_path, ignore_leaf_bones=False)
        added_objs = [o for o in bpy.data.objects if o not in before_objs]
        added_acts = [a for a in bpy.data.actions if a not in before_acts]

        fbx_arm = next((o for o in added_objs if o.type == "ARMATURE"), None)
        act = None
        if fbx_arm and fbx_arm.animation_data and fbx_arm.animation_data.action:
            act = fbx_arm.animation_data.action
        elif added_acts:
            act = added_acts[0]

        if not act:
            print(f"WARN no action in {fbx_path}")
            for o in added_objs:
                bpy.data.objects.remove(o, do_unlink=True)
            continue

        # Measure ratio between FBX armature scale and target GLB armature scale for Hips location fcurves
        fbx_scale = fbx_arm.scale.x if fbx_arm else 0.01
        loc_scale = (fbx_scale / arm_scale.x) if abs(arm_scale.x) > 1e-6 else 1.0

        act.name = clip_name
        fcurves = get_action_fcurves(act)
        remapped = 0
        hips_loc = {}

        for fc in fcurves:
            m = re.match(r'^pose\.bones\["([^"]+)"\]\.(.+)$', fc.data_path)
            if m:
                bname, prop = m.group(1), m.group(2)
                if bname not in target_bones:
                    # Try stripping any mixamorig* prefix and applying target_prefix
                    stripped = re.sub(r'^mixamorig\d*:?', '', bname)
                    cand = target_prefix + stripped
                    if cand in target_bones:
                        fc.data_path = f'pose.bones["{cand}"].{prop}'
                        bname = cand
                        remapped += 1
                # Rescale Hips translation if FBX armature scale differs from GLB armature scale
                if bname.lower().endswith("hips") and prop == "location":
                    if abs(loc_scale - 1.0) > 1e-3:
                        for kp in fc.keyframe_points:
                            kp.co.y *= loc_scale
                            kp.handle_left.y *= loc_scale
                            kp.handle_right.y *= loc_scale
                    fc.update()
                    if fc.keyframe_points:
                        hips_loc[fc.array_index] = (
                            round(fc.keyframe_points[0].co.y, 3),
                            round(fc.keyframe_points[-1].co.y, 3),
                        )

        # Strip horizontal Hips drift on Driving only (keep vertical seated height!)
        if clip_name == "Driving":
            for fc in fcurves:
                if "hips" in fc.data_path.lower() and fc.data_path.endswith(".location") and fc.array_index in (0, 2):
                    if fc.keyframe_points:
                        base_val = fc.keyframe_points[0].co.y
                        for kp in fc.keyframe_points:
                            kp.co.y = 0.0
                            kp.handle_left.y = 0.0
                            kp.handle_right.y = 0.0
                        fc.update()

        fr_start, fr_end = act.frame_range
        dur_sec = (fr_end - fr_start) / 30.0
        print(f"CLIP '{clip_name}': frames={fr_start:.1f}..{fr_end:.1f} ({dur_sec:.2f}s) | fcurves={len(fcurves)} | remapped={remapped} | loc_scale={loc_scale:.4f} | hips_loc_start_end={hips_loc}")

        # Remove imported temporary FBX objects
        for o in added_objs:
            bpy.data.objects.remove(o, do_unlink=True)

        # Push onto Leonard's NLA track
        track = arm.animation_data.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(clip_name, int(round(fr_start)), act)
        assign_slot(strip, act)
        track.mute = False

    # Ensure active action is None so ALL NLA tracks export cleanly
    arm.animation_data.action = None
    bpy.ops.outliner.orphans_purge(do_recursive=True)

    # Export updated leonard.glb
    bpy.ops.export_scene.gltf(
        filepath=GLB_PATH,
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
        export_image_quality=85,
        export_cameras=False,
        export_lights=False,
    )
    print(f"OK EXPORTED {GLB_PATH} ({round(os.path.getsize(GLB_PATH)/1024.0, 1)} KB)")


if __name__ == "__main__":
    main()
