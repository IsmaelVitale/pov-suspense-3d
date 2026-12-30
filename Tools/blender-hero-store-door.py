"""
STAGE 1 Item 4 — Bake 'Hero_OpenStoreDoor' (2.20s, 66 frames @ 30fps) on
assets/characters/lewis.glb calibrated directly against assets/sets/posto_vale_interior.glb.

  - 0.00s -> 0.55s: Lewis steps from external start [12.62, 0.09, -0.35] (facing +X)
                    and extends RightHand onto Store_Door_Handle_Out ([13.1935, 1.12, -0.145]).
                    Door stays 0.0 rad until 0.55s.
  - 0.55s -> 1.45s: RightHand pushes Store_Door inward (0.0 -> 1.48 rad ease-in-out)
                    while Lewis crosses the frame (X: 12.92 -> 13.75, Z: -0.38 -> -0.52).
  - 1.45s -> 2.20s: Lewis exits doorway (X: 13.75 -> 14.32, Z: -0.52 -> -0.82, curving to -Z)
                    and relaxes arm. Door stays open at 1.48 rad (hydraulic close over 1.40s after!).

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-hero-store-door.py
"""
import os
import json
import math
import bpy
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LEWIS_GLB = os.path.join(ROOT, "assets", "characters", "lewis.glb")
SET_GLB = os.path.join(ROOT, "assets", "sets", "posto_vale_interior.glb")
PREFIX = "mixamorig4:"
FPS = 30
DUR_SEC = 2.20
NUM_FRAMES = 67  # 0..66 = 2.20s
DOOR_OPEN_RAD = 1.48
PIVOT_G = (13.24, 0.09, -0.97)
START_G = (12.62, 0.09, -0.35)
END_G = (14.32, 0.12, -0.82)


def g2b(x, y, z):
    return mathutils.Vector((x, -z, y))


def b2g(v):
    return (v.x, v.z, -v.y)


def smoothstep(e0, e1, x):
    if e1 == e0:
        return 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def eval_store_door_angle(t):
    if t <= 0.55:
        return 0.0
    if t <= 1.45:
        return DOOR_OPEN_RAD * smoothstep(0.55, 1.45, t)
    if t <= 2.20:
        return DOOR_OPEN_RAD
    if t <= 3.60:
        return DOOR_OPEN_RAD * (1.0 - smoothstep(2.20, 3.60, t))
    return 0.0


def assign_slot(strip, action):
    slots = getattr(action, "slots", None)
    if not slots:
        return
    chosen = next((s for s in slots if getattr(s, "target_id_type", "") == "OBJECT"), slots[0])
    try:
        strip.action_slot = chosen
    except Exception:
        pass


def aim_bone_to_world_point(arm, bone_name, target_world_b, blend=1.0):
    pb = arm.pose.bones.get(bone_name)
    if not pb or blend <= 1e-4:
        return
    bpy.context.view_layer.update()
    mw = arm.matrix_world
    head_w = mw @ pb.head
    cur_vec = mw.to_3x3() @ (pb.tail - pb.head)
    tgt_vec = target_world_b - head_w
    if cur_vec.length < 1e-5 or tgt_vec.length < 1e-5:
        return
    q_delta = cur_vec.normalized().rotation_difference(tgt_vec.normalized())
    if blend < 0.999:
        q_delta = mathutils.Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(q_delta, blend)
    bmw = mw @ pb.matrix
    rot_w = q_delta.to_matrix() @ bmw.to_3x3()
    pb.matrix = mw.inverted() @ (mathutils.Matrix.Translation(bmw.translation) @ rot_w.to_4x4())
    bpy.context.view_layer.update()


def store_door_handle_world_b(handle_init_g, door_angle_rad):
    """Rotate initial glTF handle point around Store_Door hinge pivot [13.24, 0.09, -0.97]
    inward (+X) around vertical axis by door_angle_rad."""
    px, py, pz = PIVOT_G
    hx, hy, hz = handle_init_g
    dx, dz = hx - px, hz - pz
    # In Blender Z-up, R_z(+theta) swings (0, -dz) toward (+dx, -dz) (+X, inward!)
    c, s = math.cos(door_angle_rad), math.sin(door_angle_rad)
    # glTF (x, z) -> Blender (x, -z)
    rx = dx * c + dz * s
    rz = -dx * s + dz * c
    return g2b(px + rx, hy, pz + rz)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS

    bpy.ops.import_scene.gltf(filepath=SET_GLB)
    set_objs = set(bpy.data.objects)
    handle_obj = bpy.data.objects.get("Store_Door_Handle_Out")
    if not handle_obj:
        raise RuntimeError("Store_Door_Handle_Out not found in posto_vale_interior.glb")
    h_pts = [b2g(handle_obj.matrix_world @ mathutils.Vector(c)) for c in handle_obj.bound_box]
    handle_init_g = tuple(sum(p[i] for p in h_pts) / 8.0 for i in range(3))
    print(f"Store_Door_Handle_Out center (glTF): {tuple(round(v, 4) for v in handle_init_g)}")

    bpy.ops.import_scene.gltf(filepath=LEWIS_GLB)
    lewis_objs = [o for o in bpy.data.objects if o not in set_objs]
    arm = next(o for o in lewis_objs if o.type == "ARMATURE")
    ad = arm.animation_data

    old_act = bpy.data.actions.get("Hero_OpenStoreDoor")
    if old_act:
        bpy.data.actions.remove(old_act)
    for tr in list(ad.nla_tracks):
        if tr.name == "Hero_OpenStoreDoor":
            ad.nla_tracks.remove(tr)

    walk_act = bpy.data.actions.get("walk_slow")
    if not walk_act:
        raise RuntimeError("walk_slow action missing in lewis.glb")

    prev_mutes = [tr.mute for tr in ad.nla_tracks]
    for tr in ad.nla_tracks:
        tr.mute = True
    ad.use_nla = False

    w_f0, w_f1 = walk_act.frame_range
    w_span = max(1.0, w_f1 - w_f0)
    sample_frames = list(range(0, NUM_FRAMES, 2))
    if sample_frames[-1] != NUM_FRAMES - 1:
        sample_frames.append(NUM_FRAMES - 1)

    sampled_w = {}
    ad.action = walk_act
    for f in sample_frames:
        t = f / float(FPS)
        wf = w_f0 + ((t * FPS * 1.1) % w_span)
        bpy.context.scene.frame_set(int(wf), subframe=wf - int(wf))
        bpy.context.view_layer.update()
        sampled_w[f] = {
            "quats": {pb.name: pb.rotation_quaternion.copy() for pb in arm.pose.bones},
            "locs": {pb.name: pb.location.copy() for pb in arm.pose.bones},
        }

    arm.rotation_mode = "XYZ"
    arm.location = (0.0, 0.0, 0.0)
    arm.rotation_euler = (0.0, 0.0, 0.0)
    bpy.context.view_layer.update()

    new_act = bpy.data.actions.new(name="Hero_OpenStoreDoor")
    new_act.use_fake_user = True
    ad.action = new_act

    handle_dist_at_contact = None
    for f in sample_frames:
        t = f / float(FPS)
        ang = eval_store_door_angle(t)
        # Smooth path through doorway (Blender Z-up: -90 deg faces +X toward Store_Door)
        if t <= 0.55:
            u = smoothstep(0.0, 0.55, t)
            px = 12.62 + (12.92 - 12.62) * u
            pz = -0.35 + (-0.38 - (-0.35)) * u
            py = 0.09
            yaw_b = math.radians(-90.0)  # facing +X into store
        elif t <= 1.45:
            u = smoothstep(0.55, 1.45, t)
            px = 12.92 + (13.75 - 12.92) * u
            pz = -0.38 + (-0.52 - (-0.38)) * u
            py = 0.09 + 0.03 * u
            yaw_b = math.radians(-90.0 + 18.0 * u)
        else:
            u = smoothstep(1.45, 2.20, t)
            px = 13.75 + (14.32 - 13.75) * u
            pz = -0.52 + (-0.82 - (-0.52)) * u
            py = 0.12
            yaw_b = math.radians(-72.0 + 72.0 * u)  # curving smoothly toward counter (-Z)

        for pb in arm.pose.bones:
            pb.rotation_quaternion = sampled_w[f]["quats"][pb.name].copy()
            if pb.name == f"{PREFIX}Hips":
                pb.location = (0.0, 0.0, sampled_w[f]["locs"][pb.name].z)
            else:
                pb.location = sampled_w[f]["locs"][pb.name].copy()

        arm.location = g2b(px, py, pz)
        arm.rotation_euler = (0.0, 0.0, yaw_b)
        bpy.context.view_layer.update()

        handle_b = store_door_handle_world_b(handle_init_g, ang)
        w_reach = smoothstep(0.10, 0.55, t) * (1.0 - smoothstep(1.30, 1.75, t))
        if w_reach > 0.02:
            aim_bone_to_world_point(arm, f"{PREFIX}RightArm", handle_b, blend=w_reach * 0.88)
            aim_bone_to_world_point(arm, f"{PREFIX}RightForeArm", handle_b, blend=w_reach * 1.0)
            aim_bone_to_world_point(arm, f"{PREFIX}RightHand", handle_b, blend=w_reach * 1.0)

        if abs(t - 0.55) < 0.034:
            rh_w = arm.matrix_world @ arm.pose.bones[f"{PREFIX}RightHand"].head
            handle_dist_at_contact = round((rh_w - handle_b).length, 4)

        for pb in arm.pose.bones:
            pb.keyframe_insert(data_path="rotation_quaternion", frame=f)
            if pb.name == f"{PREFIX}Hips":
                pb.keyframe_insert(data_path="location", frame=f)

    ad.action = None
    for tr, m in zip(ad.nla_tracks, prev_mutes):
        tr.mute = m
    ad.use_nla = True
    tr = ad.nla_tracks.new()
    tr.name = "Hero_OpenStoreDoor"
    strip = tr.strips.new("Hero_OpenStoreDoor", 0, new_act)
    assign_slot(strip, new_act)
    tr.mute = False

    arm.location = (0.0, 0.0, 0.0)
    arm.rotation_euler = (0.0, 0.0, 0.0)
    for o in list(set_objs):
        bpy.data.objects.remove(o, do_unlink=True)

    # Full door curve including 1.40s hydraulic close after clip end (0.00s -> 3.60s)
    door_curve = []
    for i in range(25):
        lt = round(i * 0.15, 2)
        door_curve.append([lt, round(eval_store_door_angle(lt), 4)])

    meta = {
        "clip": "Hero_OpenStoreDoor",
        "durationSec": DUR_SEC,
        "frames": NUM_FRAMES - 1,
        "startWorldGltf": list(START_G),
        "endWorldGltf": list(END_G),
        "startOffsetFromPivot": [round(START_G[i] - PIVOT_G[i], 3) for i in range(3)],
        "endOffsetFromPivot": [round(END_G[i] - PIVOT_G[i], 3) for i in range(3)],
        "endYaw": 3.1416,
        "rightHandHandleDistAt055sM": handle_dist_at_contact,
        "storeDoorCurve": door_curve,
    }
    print("HERO_STORE_DOOR_JSON:" + json.dumps(meta))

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
    tris = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            tris += len(o.data.loop_triangles)
    print(f"EXPORTED lewis.glb | {mb:.2f} MB | {tris} tris | nla_tracks={len(ad.nla_tracks)} | actions={len(bpy.data.actions)}")


if __name__ == "__main__":
    main()
