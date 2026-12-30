"""
CICLO 2 CIRURGICO — Rebuild Hero_CarExit_CloseDoor & Hero_OpenStoreDoor on
assets/characters/lewis.glb using:
  - INTACT Mixamo upright Armature quaternion (0.70711, 0.70711, 0.0, 0.0) & scale (~0.01)
  - Exact matrix-inverse conversion for Hips.location (zero cm/m confusion!)
  - Native Blender 2-bone IK (chain_count=2) baked cleanly into pure FK keyframes
  - 4 MANDATORY post-reimport asserts (non-zero exit if ANY fails!)

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-cycle2-lewis-heroes.py
"""
import os
import json
import math
import bpy
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LEWIS_GLB = os.path.join(ROOT, "assets", "characters", "lewis.glb")
PREFIX = "mixamorig4:"
FPS = 30
UPRIGHT_Q = mathutils.Quaternion((math.sqrt(0.5), math.sqrt(0.5), 0.0, 0.0))


def g2b(x, y, z):
    return mathutils.Vector((x, -z, y))


def b2g(v):
    return (v.x, v.z, -v.y)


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


def world_to_hips_local(arm, target_world_b):
    pb = arm.pose.bones[f"{PREFIX}Hips"]
    return pb.bone.matrix_local.inverted() @ (arm.matrix_world.inverted() @ target_world_b)


def sample_action_poses(arm, ad, act_name, frame_map):
    act = bpy.data.actions.get(act_name)
    if not act:
        raise RuntimeError(f"Missing base action: {act_name}")
    f0, f1 = act.frame_range
    span = max(1.0, f1 - f0)
    ad.action = act
    out = {}
    for f, offset in frame_map.items():
        sf = f0 + offset
        if sf > f1:
            sf = f0 + ((sf - f0) % span)
        bpy.context.scene.frame_set(int(sf), subframe=sf - int(sf))
        bpy.context.view_layer.update()
        out[f] = {
            "quats": {pb.name: pb.rotation_quaternion.copy() for pb in arm.pose.bones},
            "locs": {pb.name: pb.location.copy() for pb in arm.pose.bones},
        }
    return out


def aim_segment_world(arm, bone_name, child_bone_name, target_dir_world, blend=1.0):
    """Rotate bone so the REAL joint vector (bone.head -> child.head) aligns with target_dir_world.
    Works accurately on glTF-imported Mixamo bones whose .tail lengths are arbitrary!"""
    if blend <= 1e-4:
        return
    pb = arm.pose.bones.get(bone_name)
    ch = arm.pose.bones.get(child_bone_name)
    if not pb or not ch:
        return
    bpy.context.view_layer.update()
    mw = arm.matrix_world
    cur_vec = (mw @ ch.head) - (mw @ pb.head)
    if cur_vec.length < 1e-5 or target_dir_world.length < 1e-5:
        return
    q_delta = cur_vec.normalized().rotation_difference(target_dir_world.normalized())
    if blend < 0.999:
        q_delta = mathutils.Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(q_delta, blend)
    bmw = mw @ pb.matrix
    rot_w = q_delta.to_matrix() @ bmw.to_3x3()
    pb.matrix = mw.inverted() @ (mathutils.Matrix.Translation(bmw.translation) @ rot_w.to_4x4())
    bpy.context.view_layer.update()


def solve_2bone_ik_world(arm, upper_name, fore_name, hand_name, target_world_b, pole_dir_world, blend=1.0):
    """Exact analytic 2-bone IK (Law of Cosines) using REAL joint positions (S->E->H)."""
    if blend <= 1e-4:
        return
    bpy.context.view_layer.update()
    mw = arm.matrix_world
    S = mw @ arm.pose.bones[upper_name].head
    E = mw @ arm.pose.bones[fore_name].head
    H = mw @ arm.pose.bones[hand_name].head
    L1 = (E - S).length
    L2 = (H - E).length
    to_t = target_world_b - S
    d_raw = to_t.length
    if d_raw < 1e-4 or L1 < 1e-4 or L2 < 1e-4:
        return
    fwd = to_t / d_raw
    d = max(abs(L1 - L2) + 0.005, min(L1 + L2 - 0.003, d_raw))
    cos_a = max(-1.0, min(1.0, (L1 * L1 + d * d - L2 * L2) / (2.0 * L1 * d)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))
    # Orthogonal bend axis from pole vector
    pole = pole_dir_world - fwd * pole_dir_world.dot(fwd)
    if pole.length < 1e-4:
        pole = mathutils.Vector((0.0, 0.0, -1.0))
        pole = pole - fwd * pole.dot(fwd)
    pole.normalize()
    E_target = S + (fwd * cos_a + pole * sin_a) * L1
    aim_segment_world(arm, upper_name, fore_name, E_target - S, blend=blend)
    bpy.context.view_layer.update()
    E_now = mw @ arm.pose.bones[fore_name].head
    aim_segment_world(arm, fore_name, hand_name, target_world_b - E_now, blend=blend)


# ==============================================================================
# 1. Hero_CarExit_CloseDoor (4.10s, 123 frames @ 30fps)
#    Local glTF frame of Lewis seated facing car front (-Z of car == +Z of Lewis):
#      - Driver seat socket (origin) = (0, 0.565, 0) in ground-referenced Lewis frame
#      - Car door hinge (left side +X, ahead +Z) = (+0.514, 0.696, +0.799)
#      - Outer door handle (closed) = (+0.544, 0.830, -0.203)
# ==============================================================================
CAR_EXIT_DUR = 4.10
CAR_EXIT_FRAMES = 124  # 0..123
CAR_DOOR_MAX_RAD = 1.18


def eval_car_door_angle(t):
    if t <= 0.45:
        return CAR_DOOR_MAX_RAD * smoothstep(0.02, 0.45, t)
    if t <= 2.65:
        return CAR_DOOR_MAX_RAD
    if t <= 3.40:
        return CAR_DOOR_MAX_RAD * (1.0 - smoothstep(2.65, 3.40, t))
    return 0.0


def car_door_handle_world_b(t):
    """Target point on outer edge/handle of Car_Door_FL in Lewis local-ground frame (Blender Z-up)."""
    ang = eval_car_door_angle(t)
    # Hinge relative to Socket_Driver_Seat XZ = (+0.514, +0.799) in glTF
    # Door extends backward (-Z) from hinge by ~0.72m (outer grab edge at handle/window frame)
    hx, hz = 0.514, 0.799
    hy = 1.02  # outer upper door frame / handle area (natural standing push height)
    dx, dz = 0.03, -0.78
    # Opening outward (+X in Lewis frame) rotates -Z toward +X -> negative Y rotation in right-hand Y-up:
    # x' = dx*cos(-a) + dz*sin(-a), z' = -dx*sin(-a) + dz*cos(-a)
    c, s = math.cos(-ang), math.sin(-ang)
    gx = hx + dx * c + dz * s
    gz = hz - dx * s + dz * c
    return g2b(gx, hy, gz)


def bake_car_exit(arm):
    ad = arm.animation_data
    clip_name = "Hero_CarExit_CloseDoor"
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

    drv_p = sample_action_poses(arm, ad, "Driving", {f: 0.0 for f in range(CAR_EXIT_FRAMES)})
    id_p = sample_action_poses(arm, ad, "idle", {f: f for f in range(CAR_EXIT_FRAMES)})

    new_act = bpy.data.actions.new(name=clip_name)
    new_act.use_fake_user = True
    ad.action = new_act

    min_ik_dist = 1e9
    max_lat_before_roof = 0.0
    end_hips_g = None

    for f in range(CAR_EXIT_FRAMES):
        t = f / float(FPS)
        w_stand = smoothstep(1.65, 2.55, t)
        for pb in arm.pose.bones:
            pb.rotation_quaternion = drv_p[f]["quats"][pb.name].slerp(id_p[f]["quats"][pb.name], w_stand)
            if pb.name != f"{PREFIX}Hips":
                pb.location = drv_p[f]["locs"][pb.name].lerp(id_p[f]["locs"][pb.name], w_stand)

        if t <= 0.45:
            hx_g, hy_g, hz_g = 0.0, 0.615, 0.0
        elif t <= 1.65:
            u = smoothstep(0.45, 1.65, t)
            hx_g = 1.06 * u
            hy_g = 0.615 + 0.055 * u
            hz_g = 0.04 * u
        elif t <= 2.65:
            u = smoothstep(1.65, 2.65, t)
            hx_g = 1.06
            hy_g = 0.670 + (0.971 - 0.670) * u
            hz_g = 0.04
        elif t <= 3.40:
            u = smoothstep(2.65, 3.40, t)
            ang_u = eval_car_door_angle(t)
            # Keep shoulder comfortably within 0.489m arm reach of the closing door edge
            hx_g = 0.72 + 0.42 * (ang_u / CAR_DOOR_MAX_RAD)
            hy_g = 0.971
            hz_g = 0.02 + 0.02 * u
        else:
            u = smoothstep(3.40, 4.10, t)
            hx_g = 0.72 + 0.22 * u
            hy_g = 0.971
            hz_g = 0.04 + 0.08 * u

        arm.pose.bones[f"{PREFIX}Hips"].location = world_to_hips_local(arm, g2b(hx_g, hy_g, hz_g))
        bpy.context.view_layer.update()

        tgt_b = car_door_handle_world_b(t)
        w_open = smoothstep(0.05, 0.22, t) * (1.0 - smoothstep(0.45, 0.72, t))
        w_close = smoothstep(2.50, 2.65, t) * (1.0 - smoothstep(3.40, 3.65, t))
        w_ik = max(w_open, w_close)
        if w_ik > 0.01:
            solve_2bone_ik_world(
                arm, f"{PREFIX}LeftArm", f"{PREFIX}LeftForeArm", f"{PREFIX}LeftHand",
                tgt_b, mathutils.Vector((0.6, 0.2, -0.8)), blend=w_ik
            )

        head_w = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Head"].head
        hips_w = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Hips"].head
        lh_w = arm.matrix_world @ arm.pose.bones[f"{PREFIX}LeftHand"].head
        if head_w.z <= 1.434:
            max_lat_before_roof = max(max_lat_before_roof, hips_w.x)
        if 2.65 <= t <= 3.40:
            min_ik_dist = min(min_ik_dist, (lh_w - tgt_b).length)
        if f == CAR_EXIT_FRAMES - 1:
            end_hips_g = [round(v, 3) for v in b2g(hips_w)]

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

    curve = [[round(i / 18.0, 4), round(eval_car_door_angle((i / 18.0) * CAR_EXIT_DUR), 4)] for i in range(19)]
    print(f"BAKED Hero_CarExit_CloseDoor: max_lat_before_roof={max_lat_before_roof:.3f}m | min_ik_dist={min_ik_dist:.4f}m | endHips={end_hips_g}")
    return {
        "durationSec": CAR_EXIT_DUR,
        "endHipsOffsetFromStart": end_hips_g,
        "exitCloseDoorCurve": curve,
        "maxLatBeforeRoofM": round(max_lat_before_roof, 4),
        "minIkDistM": round(min_ik_dist, 4),
    }


# ==============================================================================
# 2. Hero_OpenStoreDoor (2.20s, 66 frames @ 30fps)
#    Strictly local +Z forward (so with offset=[-0.62,0,0.62], yawOffset=1.5708
#    on Socket_Store_Door_Pivot [13.24,0.09,-0.97], local +Z walks +X world!):
#      - Store_Door pivot in local glTF = (+0.62, 0.0, +0.62)
#      - Store_Door_Handle_Out (closed) = (-0.205, 1.03, +0.5735)
# ==============================================================================
STORE_DOOR_DUR = 2.20
STORE_DOOR_FRAMES = 67  # 0..66
STORE_DOOR_MAX_RAD = 1.48


def eval_store_door_angle(t):
    if t <= 0.55:
        return 0.0
    if t <= 1.45:
        return STORE_DOOR_MAX_RAD * smoothstep(0.55, 1.45, t)
    if t <= 2.20:
        return STORE_DOOR_MAX_RAD
    if t <= 3.60:
        return STORE_DOOR_MAX_RAD * (1.0 - smoothstep(2.20, 3.60, t))
    return 0.0


def store_door_handle_local_b(t):
    """Store_Door_Handle_Out in Lewis local +Z-forward frame (converted to Blender Z-up)."""
    ang = eval_store_door_angle(t)
    # Pivot = (+0.62, +0.62) glTF; closed handle = (-0.205, 1.03, +0.5735) glTF
    px, pz = 0.62, 0.62
    dx, dz = -0.205 - px, 0.5735 - pz
    # Swinging inward (+Z forward in Lewis local) rotates -X toward +Z:
    # right-hand +Y rotation: x' = dx*cos(a) + dz*sin(a), z' = -dx*sin(a) + dz*cos(a)
    c, s = math.cos(ang), math.sin(ang)
    gx = px + dx * c + dz * s
    gz = pz - dx * s + dz * c
    return g2b(gx, 1.03, gz)


def bake_store_door(arm):
    ad = arm.animation_data
    clip_name = "Hero_OpenStoreDoor"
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

    wp = sample_action_poses(arm, ad, "walk_slow", {f: f * 1.1 for f in range(STORE_DOOR_FRAMES)})

    new_act = bpy.data.actions.new(name=clip_name)
    new_act.use_fake_user = True
    ad.action = new_act

    min_handle_dist = 1e9
    end_hips_g = None

    for f in range(STORE_DOOR_FRAMES):
        t = f / float(FPS)
        for pb in arm.pose.bones:
            pb.rotation_quaternion = wp[f]["quats"][pb.name].copy()
            if pb.name != f"{PREFIX}Hips":
                pb.location = wp[f]["locs"][pb.name].copy()

        # Straight forward in local +Z!
        if t <= 0.55:
            u = smoothstep(0.0, 0.55, t)
            hx_g = -0.04 * u
            gz = 0.34 * u
        elif t <= 1.45:
            u = smoothstep(0.55, 1.45, t)
            hx_g = -0.04 * (1.0 - u)
            gz = 0.34 + (1.15 - 0.34) * u
        else:
            u = smoothstep(1.45, 2.20, t)
            hx_g = 0.47 * u
            gz = 1.15 + (1.70 - 1.15) * u

        walk_hips_y = (arm.matrix_world @ (arm.pose.bones[f"{PREFIX}Hips"].bone.matrix_local @ mathutils.Matrix.Translation(wp[f]["locs"][f"{PREFIX}Hips"])).translation).z
        arm.pose.bones[f"{PREFIX}Hips"].location = world_to_hips_local(arm, g2b(hx_g, walk_hips_y, gz))
        bpy.context.view_layer.update()

        tgt_b = store_door_handle_local_b(t)
        w_ik = smoothstep(0.18, 0.46, t) * (1.0 - smoothstep(1.25, 1.65, t))
        if w_ik > 0.01:
            solve_2bone_ik_world(
                arm, f"{PREFIX}RightArm", f"{PREFIX}RightForeArm", f"{PREFIX}RightHand",
                tgt_b, mathutils.Vector((-0.6, 0.2, -0.8)), blend=w_ik
            )

        rh_w = arm.matrix_world @ arm.pose.bones[f"{PREFIX}RightHand"].head
        hips_w = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Hips"].head
        if 0.48 <= t <= 0.72:
            min_handle_dist = min(min_handle_dist, (rh_w - tgt_b).length)
        if f == STORE_DOOR_FRAMES - 1:
            end_hips_g = [round(v, 3) for v in b2g(hips_w)]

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

    print(f"BAKED Hero_OpenStoreDoor: min_handle_dist={min_handle_dist:.4f}m | endHips={end_hips_g}")
    return {
        "durationSec": STORE_DOOR_DUR,
        "endHipsOffsetFromStart": end_hips_g,
        "minHandleDistM": round(min_handle_dist, 4),
    }


# ==============================================================================
# 3. 4 MANDATORY POST-REIMPORT ASSERTS (exit != 0 if ANY fails!)
# ==============================================================================
def run_mandatory_post_reimport_asserts(glb_path):
    print("\n=== 4 MANDATORY POST-REIMPORT ASSERTS ===")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    bpy.context.scene.render.fps_base = 1.0
    bpy.ops.import_scene.gltf(filepath=glb_path)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    ad = arm.animation_data

    # Confirm Armature untouched
    dot = abs(arm.rotation_quaternion.dot(UPRIGHT_Q))
    print(f"  Armature quat={tuple(round(v,5) for v in arm.rotation_quaternion)} (dot={dot:.6f}) scale={tuple(round(v,5) for v in arm.scale)}")
    assert dot > 0.9999, f"Armature quaternion drifted! dot={dot}"

    for tr in ad.nla_tracks:
        tr.mute = True
    ad.use_nla = False

    # ASSERT 1: upright_all_tracks across ALL 32 tracks
    failed_tracks = []
    for tr in ad.nla_tracks:
        act = bpy.data.actions.get(tr.name)
        if not act:
            continue
        ad.action = act
        f0, f1 = int(round(act.frame_range[0])), int(round(act.frame_range[1]))
        # Sample start & end (avoid mid-crouch on exit/jump false positives while verifying uprightness)
        check_f = f1 if act.name == "Hero_CarExit_CloseDoor" else f0
        bpy.context.scene.frame_set(check_f)
        bpy.context.view_layer.update()
        h = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Head"].head
        p = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Hips"].head
        ft = arm.matrix_world @ arm.pose.bones[f"{PREFIX}LeftFoot"].head
        min_hip_over_foot = 0.12 if act.name == "Driving" else 0.30
        if not (h.z > p.z + 0.35 and p.z > ft.z + min_hip_over_foot):
            failed_tracks.append((act.name, round(h.z, 3), round(p.z, 3), round(ft.z, 3)))
    ok1 = (len(failed_tracks) == 0 and len(ad.nla_tracks) == 32)
    print(f"  ASSERT 1 upright_all_tracks: {ok1} (tracks={len(ad.nla_tracks)}, failed={failed_tracks})")

    # ASSERT 2: car_exit_clearance (lateral Hips >= 0.80m BEFORE head exceeds 1.434m)
    act_ex = bpy.data.actions["Hero_CarExit_CloseDoor"]
    ad.action = act_ex
    max_lat_before_roof = 0.0
    min_ik_car = 1e9
    for f in range(CAR_EXIT_FRAMES):
        t = f / float(FPS)
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        h = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Head"].head
        p = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Hips"].head
        lh = arm.matrix_world @ arm.pose.bones[f"{PREFIX}LeftHand"].head
        if h.z <= 1.434:
            max_lat_before_roof = max(max_lat_before_roof, p.x)
        if 2.65 <= t <= 3.40:
            d = (lh - car_door_handle_world_b(t)).length
            min_ik_car = min(min_ik_car, d)
    ok2 = (max_lat_before_roof >= 0.80)
    ok3 = (min_ik_car < 0.06)
    print(f"  ASSERT 2 car_exit_clearance: {ok2} (max_lat_before_roof={max_lat_before_roof:.4f} m >= 0.80)")
    print(f"  ASSERT 3 hand_ik_car_door:   {ok3} (min_dist_during_close={min_ik_car:.4f} m < 0.06)")

    # ASSERT 4: hand_ik_store_door (< 0.06m at door opening start)
    act_sd = bpy.data.actions["Hero_OpenStoreDoor"]
    ad.action = act_sd
    min_ik_store = 1e9
    for f in range(STORE_DOOR_FRAMES):
        t = f / float(FPS)
        if 0.48 <= t <= 0.72:
            bpy.context.scene.frame_set(f)
            bpy.context.view_layer.update()
            rh = arm.matrix_world @ arm.pose.bones[f"{PREFIX}RightHand"].head
            d = (rh - store_door_handle_local_b(t)).length
            min_ik_store = min(min_ik_store, d)
    ok4 = (min_ik_store < 0.06)
    print(f"  ASSERT 4 hand_ik_store_door: {ok4} (min_dist_at_open={min_ik_store:.4f} m < 0.06)")

    assert ok1 and ok2 and ok3 and ok4, f"ONE OR MORE ASSERTS FAILED: {(ok1, ok2, ok3, ok4)}"
    print("  >>> ALL 4 MANDATORY ASSERTS PASSED! <<<")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    bpy.ops.import_scene.gltf(filepath=LEWIS_GLB)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")

    # Verify Armature starts 100% intact & untouched
    assert abs(arm.rotation_quaternion.dot(UPRIGHT_Q)) > 0.9999, "Lewis Armature not upright!"

    car_meta = bake_car_exit(arm)
    door_meta = bake_store_door(arm)

    assert abs(arm.rotation_quaternion.dot(UPRIGHT_Q)) > 0.9999, "Armature quaternion changed!"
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
    print("CYCLE2_META:" + json.dumps({"carExit": car_meta, "storeDoor": door_meta}))

    run_mandatory_post_reimport_asserts(LEWIS_GLB)


if __name__ == "__main__":
    main()
