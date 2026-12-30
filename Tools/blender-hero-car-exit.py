"""
STAGE 1 Item 3 — Bake 'Hero_CarExit_CloseDoor' (4.10s, 123 frames @ 30fps) on
assets/characters/lewis.glb calibrated directly against assets/vehicles/carro_prata.glb.

  - 0.00s -> 0.45s: seated; LeftHand reaches handle, Car_Door_FL opens 0.0 -> 1.18 rad.
  - 0.45s -> 2.65s: exits cleanly onto asphalt (Y=0) outside door sweep arc (X ~ -1.65).
  - 2.65s -> 3.40s: 0.75s smooth ease-in-out! LeftHand pushes Car_Door_FL 1.18 -> 0.0 rad
                    (validated numerically against Car_Door_FL outer edge!).
  - 3.40s -> 4.10s: arm relaxes while turning toward front of car (+Z local).

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-hero-car-exit.py
"""
import os
import json
import math
import bpy
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LEWIS_GLB = os.path.join(ROOT, "assets", "characters", "lewis.glb")
CAR_GLB = os.path.join(ROOT, "assets", "vehicles", "carro_prata.glb")
PREFIX = "mixamorig4:"
FPS = 30
DUR_SEC = 4.10
NUM_FRAMES = 124  # 0..123 = 4.10s
DOOR_OPEN_RAD = 1.18
# Driver seat socket relative to Car_Root (glTF)
SEAT_GLTF = (-0.380, 0.565, -0.095)


def g2b(x, y, z):
    return mathutils.Vector((x, -z, y))


def b2g(v):
    return (v.x, v.z, -v.y)


def smoothstep(e0, e1, x):
    if e1 == e0:
        return 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def eval_door_angle(t):
    if t <= 0.45:
        return DOOR_OPEN_RAD * smoothstep(0.02, 0.45, t)
    if t <= 2.65:
        return DOOR_OPEN_RAD
    if t <= 3.40:
        return DOOR_OPEN_RAD * (1.0 - smoothstep(2.65, 3.40, t))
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


def door_outer_push_point_b(door_obj, door_angle_rad):
    """Compute world-space Blender point on outer edge/frame of Car_Door_FL at door_angle_rad.
    Door hinge is at glTF (-0.894, 0.696, -0.894); outer handle edge sits ~1.02m back from hinge."""
    hinge_b = door_obj.matrix_world.translation
    # glTF FL opens outward (-X) by rotating around Y by -door_angle_rad -> Blender Z by -door_angle_rad
    # Wait: in Blender Z-up, +Z is up, -Y is glTF +Z (backward from hinge).
    # Rotating (0, -1.02, 0) around +Z by +door_angle_rad? Let's check:
    # R_z(+theta) * (0, -1, 0) = (+sin, -cos, 0) (+X, inward!)
    # R_z(-theta) * (0, -1, 0) = (-sin, -cos, 0) (-X, OUTWARD!)
    local_handle_b = mathutils.Vector((-0.04, -1.02, 0.24))
    rot = mathutils.Matrix.Rotation(-door_angle_rad, 3, "Z")
    return hinge_b + rot @ local_handle_b


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS

    # 1) Import carro_prata.glb as physical jig
    bpy.ops.import_scene.gltf(filepath=CAR_GLB)
    car_objs = set(bpy.data.objects)
    door_fl = bpy.data.objects.get("Car_Door_FL")
    if not door_fl:
        raise RuntimeError("Car_Door_FL not found in carro_prata.glb")

    # 2) Import lewis.glb
    bpy.ops.import_scene.gltf(filepath=LEWIS_GLB)
    lewis_objs = [o for o in bpy.data.objects if o not in car_objs]
    arm = next(o for o in lewis_objs if o.type == "ARMATURE")
    ad = arm.animation_data

    # Remove old Hero_CarExit_CloseDoor if re-running
    old_act = bpy.data.actions.get("Hero_CarExit_CloseDoor")
    if old_act:
        bpy.data.actions.remove(old_act)
    for tr in list(ad.nla_tracks):
        if tr.name == "Hero_CarExit_CloseDoor":
            ad.nla_tracks.remove(tr)

    exit_act = bpy.data.actions.get("Exiting Car")
    idle_act = bpy.data.actions.get("idle")
    if not exit_act or not idle_act:
        raise RuntimeError("Missing Exiting Car or idle action in lewis.glb")

    prev_mutes = [tr.mute for tr in ad.nla_tracks]
    for tr in ad.nla_tracks:
        tr.mute = True
    ad.use_nla = False

    # Position arm root at origin while sampling poses relative to Car_Root via world offset
    seat_b = g2b(*SEAT_GLTF)
    arm.location = (0.0, 0.0, 0.0)
    arm.rotation_mode = "QUATERNION"
    arm.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
    bpy.context.view_layer.update()

    # Sample base 'Exiting Car' (0..2.65s) and 'idle' (2.65..4.10s)
    sample_frames = list(range(0, NUM_FRAMES, 3))
    if sample_frames[-1] != NUM_FRAMES - 1:
        sample_frames.append(NUM_FRAMES - 1)

    ex_f0, ex_f1 = exit_act.frame_range
    id_f0, id_f1 = idle_act.frame_range

    sampled_ex = {}
    ad.action = exit_act
    for f in sample_frames:
        t = f / float(FPS)
        u = min(1.0, t / 2.65)
        ef = ex_f0 + u * (ex_f1 - ex_f0)
        bpy.context.scene.frame_set(int(ef), subframe=ef - int(ef))
        bpy.context.view_layer.update()
        sampled_ex[f] = {
            "quats": {pb.name: pb.rotation_quaternion.copy() for pb in arm.pose.bones},
            "locs": {pb.name: pb.location.copy() for pb in arm.pose.bones},
        }

    sampled_id = {}
    ad.action = idle_act
    for f in sample_frames:
        t = f / float(FPS)
        if_f = id_f0 + ((t * FPS) % max(1.0, id_f1 - id_f0))
        bpy.context.scene.frame_set(int(if_f), subframe=if_f - int(if_f))
        bpy.context.view_layer.update()
        sampled_id[f] = {
            "quats": {pb.name: pb.rotation_quaternion.copy() for pb in arm.pose.bones},
            "locs": {pb.name: pb.location.copy() for pb in arm.pose.bones},
        }

    # Bake clean new action 'Hero_CarExit_CloseDoor'
    new_act = bpy.data.actions.new(name="Hero_CarExit_CloseDoor")
    new_act.use_fake_user = True
    ad.action = new_act

    min_close_dist = 1e9
    max_close_dist = 0.0
    end_hips_local = None

    for f in sample_frames:
        t = f / float(FPS)
        ang = eval_door_angle(t)
        w_idle = smoothstep(2.40, 2.85, t)
        w_open_reach = smoothstep(0.0, 0.22, t) * (1.0 - smoothstep(0.45, 0.72, t))
        w_close_push = smoothstep(2.50, 2.75, t) * (1.0 - smoothstep(3.35, 3.68, t))

        # World placement of arm during bake = Car_Root space offset from Socket_Driver_Seat
        # Exiting Car naturally steps out; once standing (t >= 2.65), settle smoothly at X=-1.65, Y=0, Z=0.05 (glTF)
        w_stand_pos = smoothstep(2.50, 2.95, t)
        # During exit (0..2.65), keep seat-relative root; blend cleanly to clear asphalt spot
        px_g = -0.380 + (-1.650 - (-0.380)) * smoothstep(0.95, 2.60, t)
        py_g = 0.565 * (1.0 - smoothstep(0.55, 1.85, t))
        pz_g = -0.095 + (0.050 - (-0.095)) * smoothstep(1.20, 2.60, t)
        # Orient toward door during close (facing +X toward car), then turn toward front of car (-Z in carro_prata!)
        # Wait: carro_01/carro_prata front is -Z glTF (Blender +Y). Lewis faces +Z glTF (Blender -Y).
        # To face -Z (front of car), yaw = 180 deg. To face +X (car door), yaw = -90 deg (Blender Z).
        turn_to_front = smoothstep(3.35, 4.05, t)
        yaw_close_b = math.radians(-90.0)
        yaw_front_b = math.radians(180.0)

        for pb in arm.pose.bones:
            qe = sampled_ex[f]["quats"][pb.name]
            qi = sampled_id[f]["quats"][pb.name]
            pb.rotation_quaternion = qe.slerp(qi, w_idle)
            if pb.name == f"{PREFIX}Hips":
                # Keep Hips strictly centered relative to arm root XZ while preserving vertical bounce
                pb.location = (0.0, 0.0, sampled_ex[f]["locs"][pb.name].z * (1.0 - w_idle) + sampled_id[f]["locs"][pb.name].z * w_idle)
            else:
                pb.location = sampled_ex[f]["locs"][pb.name].lerp(sampled_id[f]["locs"][pb.name], w_idle)

        # Temporarily place arm in Car_Root world space for exact physical door contact aiming
        arm.location = g2b(px_g, py_g, pz_g)
        arm.rotation_euler = (0.0, 0.0, yaw_close_b + (yaw_front_b - yaw_close_b) * turn_to_front)
        bpy.context.view_layer.update()

        push_pt = door_outer_push_point_b(door_fl, ang)
        if w_open_reach > 0.02:
            aim_bone_to_world_point(arm, f"{PREFIX}LeftArm", push_pt, blend=w_open_reach * 0.75)
            aim_bone_to_world_point(arm, f"{PREFIX}LeftForeArm", push_pt, blend=w_open_reach * 0.90)
        if w_close_push > 0.02:
            aim_bone_to_world_point(arm, f"{PREFIX}LeftArm", push_pt, blend=w_close_push * 0.85)
            aim_bone_to_world_point(arm, f"{PREFIX}LeftForeArm", push_pt, blend=w_close_push * 0.98)

        if 2.68 <= t <= 3.38:
            lh_w = arm.matrix_world @ arm.pose.bones[f"{PREFIX}LeftHand"].head
            d = (lh_w - push_pt).length
            min_close_dist = min(min_close_dist, d)
            max_close_dist = max(max_close_dist, d)

        if f == sample_frames[-1]:
            hips_w = arm.matrix_world @ arm.pose.bones[f"{PREFIX}Hips"].head
            end_hips_local = [round(v, 3) for v in b2g(hips_w)]

        for pb in arm.pose.bones:
            pb.keyframe_insert(data_path="rotation_quaternion", frame=f)
            if pb.name == f"{PREFIX}Hips":
                pb.keyframe_insert(data_path="location", frame=f)

    ad.action = None
    for tr, m in zip(ad.nla_tracks, prev_mutes):
        tr.mute = m
    ad.use_nla = True
    tr = ad.nla_tracks.new()
    tr.name = "Hero_CarExit_CloseDoor"
    strip = tr.strips.new("Hero_CarExit_CloseDoor", 0, new_act)
    assign_slot(strip, new_act)
    tr.mute = False

    # Reset arm transform and remove temporary car objects before exporting lewis.glb
    arm.location = (0.0, 0.0, 0.0)
    arm.rotation_euler = (0.0, 0.0, 0.0)
    for o in list(car_objs):
        bpy.data.objects.remove(o, do_unlink=True)

    # Dense 19-point door curve [u, angleRad]
    curve = []
    for i in range(19):
        u = round(i / 18.0, 4)
        curve.append([u, round(eval_door_angle(u * DUR_SEC), 4)])

    meta = {
        "clip": "Hero_CarExit_CloseDoor",
        "durationSec": DUR_SEC,
        "frames": NUM_FRAMES - 1,
        "exitCloseDoorCurve": curve,
        "endHipsLocalOffset": end_hips_local,
        "endYawLocal": round(math.pi, 4),
        "leftHandDoorCloseDistMinM": round(min_close_dist, 3),
        "leftHandDoorCloseDistMaxM": round(max_close_dist, 3),
    }
    print("HERO_CAR_EXIT_JSON:" + json.dumps(meta))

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
