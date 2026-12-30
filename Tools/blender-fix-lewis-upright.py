"""
FIX CRITICAL BLOQUEADOR: Restore Mixamo upright quaternion (0.7071, 0.7071, 0, 0) on
assets/characters/lewis.glb Armature, cleanly re-bake Hero_CarExit_CloseDoor &
Hero_OpenStoreDoor using POSE-BONE-ONLY transforms (NEVER modifying Armature
rotation_mode / rotation_quaternion / rotation_euler / scale!), export, and
run mandatory post-reimport uprightness asserts across all 5 key clips.

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-fix-lewis-upright.py
"""
import os
import math
import bpy
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LEWIS_GLB = os.path.join(ROOT, "assets", "characters", "lewis.glb")
PREFIX = "mixamorig4:"
FPS = 30
UPRIGHT_Q = mathutils.Quaternion((math.sqrt(0.5), math.sqrt(0.5), 0.0, 0.0))


def smoothstep(e0, e1, x):
    if e1 == e0:
        return 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def assign_slot(strip, action):
    slots = getattr(action, "slots", None)
    if not slots:
        return
    chosen = next((s for s in slots if getattr(s, "target_id_type", "") == "OBJECT"), slots[0])
    try:
        strip.action_slot = chosen
    except Exception:
        pass


def aim_bone_local_dir(arm, bone_name, target_dir_world, blend=1.0):
    pb = arm.pose.bones.get(bone_name)
    if not pb or blend <= 1e-4:
        return
    bpy.context.view_layer.update()
    mw = arm.matrix_world
    cur_vec = mw.to_3x3() @ (pb.tail - pb.head)
    if cur_vec.length < 1e-6:
        return
    q_delta = cur_vec.normalized().rotation_difference(target_dir_world.normalized())
    if blend < 0.999:
        q_delta = mathutils.Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(q_delta, blend)
    bmw = mw @ pb.matrix
    rot_w = q_delta.to_matrix() @ bmw.to_3x3()
    pb.matrix = mw.inverted() @ (mathutils.Matrix.Translation(bmw.translation) @ rot_w.to_4x4())
    bpy.context.view_layer.update()


def bake_hero_from_base(arm, clip_name, num_frames, base_fn):
    ad = arm.animation_data
    old_act = bpy.data.actions.get(clip_name)
    if old_act:
        bpy.data.actions.remove(old_act)
    for tr in list(ad.nla_tracks):
        if tr.name == clip_name:
            ad.nla_tracks.remove(tr)

    prev_mutes = [tr.mute for tr in ad.nla_tracks]
    for tr in ad.nla_tracks:
        tr.mute = True
    ad.use_nla = False

    sample_frames = list(range(0, num_frames, 3))
    if sample_frames[-1] != num_frames - 1:
        sample_frames.append(num_frames - 1)

    poses = base_fn(arm, ad, sample_frames)

    new_act = bpy.data.actions.new(name=clip_name)
    new_act.use_fake_user = True
    ad.action = new_act
    for f, data in poses.items():
        for pb in arm.pose.bones:
            pb.rotation_quaternion = data["quats"][pb.name].copy()
            if pb.name == f"{PREFIX}Hips":
                pb.location = data["hips_loc"].copy()
            else:
                pb.location = data["locs"][pb.name].copy()
        bpy.context.view_layer.update()
        data["override"](arm)
        bpy.context.view_layer.update()
        for pb in arm.pose.bones:
            pb.keyframe_insert(data_path="rotation_quaternion", frame=f)
            if pb.name == f"{PREFIX}Hips":
                pb.keyframe_insert(data_path="location", frame=f)

    ad.action = None
    for tr, m in zip(ad.nla_tracks, prev_mutes):
        tr.mute = m
    ad.use_nla = True
    tr = ad.nla_tracks.new()
    tr.name = clip_name
    strip = tr.strips.new(clip_name, 0, new_act)
    assign_slot(strip, new_act)
    tr.mute = False


def sample_action_poses(arm, ad, act_name, frame_map):
    act = bpy.data.actions.get(act_name)
    if not act:
        raise RuntimeError(f"Missing base action: {act_name}")
    f0, f1 = act.frame_range
    span = max(1.0, f1 - f0)
    ad.action = act
    out = {}
    for f, t_sec in frame_map.items():
        src_f = f0 + t_sec
        if src_f > f1:
            src_f = f0 + ((src_f - f0) % span)
        bpy.context.scene.frame_set(int(src_f), subframe=src_f - int(src_f))
        bpy.context.view_layer.update()
        out[f] = {
            "quats": {pb.name: pb.rotation_quaternion.copy() for pb in arm.pose.bones},
            "locs": {pb.name: pb.location.copy() for pb in arm.pose.bones},
        }
    return out


def build_car_exit_poses(arm, ad, sample_frames):
    ex_act = bpy.data.actions.get("Exiting Car")
    ex_span = max(1.0, ex_act.frame_range[1] - ex_act.frame_range[0])
    ex_map = {f: min(ex_span, (f / float(FPS) / 2.65) * ex_span) for f in sample_frames}
    id_map = {f: f for f in sample_frames}
    ex_p = sample_action_poses(arm, ad, "Exiting Car", ex_map)
    id_p = sample_action_poses(arm, ad, "idle", id_map)

    poses = {}
    for f in sample_frames:
        t = f / float(FPS)
        w_idle = smoothstep(2.40, 2.85, t)
        w_open = smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.45, 0.72, t))
        w_close = smoothstep(2.55, 2.80, t) * (1.0 - smoothstep(3.35, 3.70, t))
        quats = {n: ex_p[f]["quats"][n].slerp(id_p[f]["quats"][n], w_idle) for n in ex_p[f]["quats"]}
        locs = {n: ex_p[f]["locs"][n].lerp(id_p[f]["locs"][n], w_idle) for n in ex_p[f]["locs"]}
        # In-place XZ (0,0) on Hips while preserving upright Mixamo Y height!
        # Remember in Mixamo bone space (pre +90X arm rot): Y is VERTICAL up, X/Z are horizontal!
        hi_ex = ex_p[f]["locs"][f"{PREFIX}Hips"]
        hi_id = id_p[f]["locs"][f"{PREFIX}Hips"]
        hips_loc = mathutils.Vector((0.0, hi_ex.y * (1.0 - w_idle) + hi_id.y * w_idle, 0.0))

        def make_override(wo, wc):
            def _ov(a):
                w_reach = max(wo, wc)
                if w_reach > 0.02:
                    # Character faces glTF +Z (Blender -Y); left side = Blender +X
                    aim_bone_local_dir(a, f"{PREFIX}LeftArm", mathutils.Vector((0.45, -0.78, -0.42)), blend=w_reach * 0.85)
                    aim_bone_local_dir(a, f"{PREFIX}LeftForeArm", mathutils.Vector((0.20, -0.96, 0.08)), blend=w_reach * 0.92)
            return _ov

        poses[f] = {"quats": quats, "locs": locs, "hips_loc": hips_loc, "override": make_override(w_open, w_close)}
    return poses


def build_store_door_poses(arm, ad, sample_frames):
    w_map = {f: f * 1.1 for f in sample_frames}
    wp = sample_action_poses(arm, ad, "walk_slow", w_map)
    poses = {}
    for f in sample_frames:
        t = f / float(FPS)
        w_push = smoothstep(0.15, 0.55, t) * (1.0 - smoothstep(1.30, 1.75, t))
        hi = wp[f]["locs"][f"{PREFIX}Hips"]
        hips_loc = mathutils.Vector((0.0, hi.y, 0.0))

        def make_override(w):
            def _ov(a):
                if w > 0.02:
                    # Right arm pushes forward (Blender -Y, slightly right -X, handle height)
                    aim_bone_local_dir(a, f"{PREFIX}RightArm", mathutils.Vector((-0.18, -0.86, -0.46)), blend=w * 0.88)
                    aim_bone_local_dir(a, f"{PREFIX}RightForeArm", mathutils.Vector((0.08, -0.97, 0.12)), blend=w * 0.95)
            return _ov

        poses[f] = {"quats": wp[f]["quats"], "locs": wp[f]["locs"], "hips_loc": hips_loc, "override": make_override(w_push)}
    return poses


def verify_upright(glb_path):
    print("\n=== MANDATORY POST-EXPORT REIMPORT VERIFICATION ===")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    ad = arm.animation_data
    print("  Armature rotation_mode:", arm.rotation_mode)
    print("  Armature rotation_quaternion:", tuple(round(v, 5) for v in arm.rotation_quaternion))
    print("  Armature scale:", tuple(round(v, 5) for v in arm.scale))
    dot = abs(arm.rotation_quaternion.dot(UPRIGHT_Q))
    assert dot > 0.9999, f"Armature quaternion NOT upright! dot={dot}"

    for tr in ad.nla_tracks:
        tr.mute = True
    ad.use_nla = False

    checks = [
        ("idle", 1, True),
        ("walk_slow", 1, True),
        ("Driving", 1, False),
        ("Hero_CarExit_CloseDoor", 123, True),
        ("Hero_OpenStoreDoor", 33, True),
    ]
    for clip_name, frame, is_standing in checks:
        act = bpy.data.actions.get(clip_name)
        assert act is not None, f"Missing clip {clip_name}"
        ad.action = act
        bpy.context.scene.frame_set(frame)
        bpy.context.view_layer.update()
        h = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Head"].head
        p = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Hips"].head
        ft = arm.matrix_world @ arm.pose.bones[f"{PREFIX}LeftFoot"].head
        ok_head = (h.z > p.z + 0.35)
        min_hip_over_foot = 0.30 if is_standing else 0.12
        ok_hip = (p.z > ft.z + min_hip_over_foot)
        print(f"  [{clip_name:24s} f={frame:3d}] head.z={h.z:.3f} hips.z={p.z:.3f} foot.z={ft.z:.3f} | PASS={ok_head and ok_hip}")
        assert ok_head and ok_hip, f"Clip {clip_name} NOT upright! head={h.z:.3f}, hips={p.z:.3f}, foot={ft.z:.3f}"

    tris = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            tris += len(o.data.loop_triangles)
    print(f"  VERIFIED: nla_tracks={len(ad.nla_tracks)} | actions={len(bpy.data.actions)} | tris={tris} | ALL UPRIGHT ASSERTS PASSED!")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    bpy.ops.import_scene.gltf(filepath=LEWIS_GLB)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")

    # 1) Restore exact upright Mixamo quaternion (matches josh.glb untouched armature!)
    arm.rotation_mode = "QUATERNION"
    arm.rotation_quaternion = UPRIGHT_Q.copy()
    arm.rotation_euler = (0.0, 0.0, 0.0)
    bpy.context.view_layer.update()
    print("Restored Lewis Armature upright quaternion:", tuple(round(v, 5) for v in arm.rotation_quaternion))

    # 2) Cleanly re-bake both Hero_* clips using POSE-BONE-ONLY transforms (Armature untouched!)
    bake_hero_from_base(arm, "Hero_CarExit_CloseDoor", 124, build_car_exit_poses)
    bake_hero_from_base(arm, "Hero_OpenStoreDoor", 67, build_store_door_poses)

    # Confirm Armature quaternion is STILL untouched before export
    assert abs(arm.rotation_quaternion.dot(UPRIGHT_Q)) > 0.9999
    arm.animation_data.action = None
    arm.animation_data.use_nla = True

    bpy.ops.export_scene.gltf(
        filepath=LEWIS_GLB,
        export_format="GLB",
        export_yup=True,
        export_animations=True,
        export_nla_strips=True,
        export_nla_strips_merged_animation_name="",
        export_image_format="WEBP",
        export_image_quality=82,
    )
    mb = os.path.getsize(LEWIS_GLB) / (1024 * 1024)
    print(f"EXPORTED {LEWIS_GLB} ({mb:.2f} MB)")

    # 3) Mandatory post-export clean reimport verification!
    verify_upright(LEWIS_GLB)


if __name__ == "__main__":
    main()
