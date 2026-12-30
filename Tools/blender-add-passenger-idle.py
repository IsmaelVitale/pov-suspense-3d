"""
STAGE 1 Item 2 — Add clean NLA track 'Sitting_Passenger' (4.00s, 120 frames @ 30fps)
to assets/characters/josh.glb:
  - Seated lower body copied from calibrated 'Driving' (feet Y >= 0.42m, zero floor clipping).
  - BOTH arms/forearms/hands relaxed DOWN resting naturally on thighs/lap (NO steering wheel pose!).
  - Gentle chest breathing and calm head micro-motion.
  - Preserves all 30 existing NLA tracks (-> 31 total) and ~12.8k decimated tris.

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-add-passenger-idle.py
"""
import os
import math
import bpy
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
JOSH_GLB = os.path.join(ROOT, "assets", "characters", "josh.glb")
PREFIX = "mixamorig:"
FPS = 30
NUM_FRAMES = 121  # 0..120 = 4.00s


def aim_bone_world(arm, bone_name, target_dir_world, blend=1.0):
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
    bpy.context.scene.render.fps = FPS
    bpy.ops.import_scene.gltf(filepath=JOSH_GLB)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    ad = arm.animation_data

    # Remove old Sitting_Passenger if re-running
    old_act = bpy.data.actions.get("Sitting_Passenger")
    if old_act:
        bpy.data.actions.remove(old_act)
    for tr in list(ad.nla_tracks):
        if tr.name == "Sitting_Passenger":
            ad.nla_tracks.remove(tr)

    drv = bpy.data.actions.get("Driving")
    if not drv:
        raise RuntimeError("Driving action missing in josh.glb!")

    # Sample base seated pose from frame 1 of calibrated Driving
    prev_mutes = [tr.mute for tr in ad.nla_tracks]
    for tr in ad.nla_tracks:
        tr.mute = True
    ad.use_nla = False
    ad.action = drv
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()

    base_quats = {pb.name: pb.rotation_quaternion.copy() for pb in arm.pose.bones}
    base_locs = {pb.name: pb.location.copy() for pb in arm.pose.bones}

    # Build clean Sitting_Passenger action
    new_act = bpy.data.actions.new(name="Sitting_Passenger")
    new_act.use_fake_user = True
    ad.action = new_act

    min_foot_y = 1e9
    max_hand_y = -1e9
    # Character faces Blender -Y (glTF +Z), right = Blender -X, left = Blender +X, up = Blender +Z
    sample_frames = list(range(0, NUM_FRAMES, 4))
    if sample_frames[-1] != NUM_FRAMES - 1:
        sample_frames.append(NUM_FRAMES - 1)

    for f in sample_frames:
        t = f / float(FPS)
        phase = (t / 4.0) * math.tau
        breath = math.sin(phase)
        head_sway = math.sin(phase * 0.5 + 0.4)

        for pb in arm.pose.bones:
            pb.rotation_quaternion = base_quats[pb.name].copy()
            pb.location = base_locs[pb.name].copy()
        bpy.context.view_layer.update()

        # Subtle upright relaxed torso + breathing
        for bname, deg_x in ((f"{PREFIX}Spine", 1.2 * breath), (f"{PREFIX}Spine1", 1.8 * breath)):
            pb = arm.pose.bones.get(bname)
            if pb:
                pb.rotation_quaternion = (pb.rotation_quaternion @ mathutils.Euler((math.radians(deg_x), 0.0, 0.0), "XYZ").to_quaternion()).normalized()

        # Calm head micro-motion
        pb_head = arm.pose.bones.get(f"{PREFIX}Head")
        if pb_head:
            pb_head.rotation_quaternion = (pb_head.rotation_quaternion @ mathutils.Euler((math.radians(1.5 * breath), math.radians(4.5 * head_sway), 0.0), "XYZ").to_quaternion()).normalized()

        # BOTH arms relaxed DOWN onto thighs/lap (zero steering wheel pose!)
        aim_bone_world(arm, f"{PREFIX}LeftArm", mathutils.Vector((0.20, -0.26, -0.94)))
        aim_bone_world(arm, f"{PREFIX}LeftForeArm", mathutils.Vector((-0.14, -0.94, -0.28)))
        aim_bone_world(arm, f"{PREFIX}RightArm", mathutils.Vector((-0.20, -0.26, -0.94)))
        aim_bone_world(arm, f"{PREFIX}RightForeArm", mathutils.Vector((0.14, -0.94, -0.28)))

        # Relaxed open palm resting gently on thighs
        for side, sgn in (("Left", 1), ("Right", -1)):
            for fname in ("Index", "Middle", "Ring", "Pinky"):
                for seg, ang in (("1", 14.0), ("2", 18.0), ("3", 10.0)):
                    pb = arm.pose.bones.get(f"{PREFIX}{side}Hand{fname}{seg}")
                    if pb:
                        pb.rotation_quaternion = mathutils.Euler((math.radians(ang), 0.0, math.radians(-2.0 * sgn)), "XYZ").to_quaternion()

        bpy.context.view_layer.update()
        for fn in (f"{PREFIX}LeftFoot", f"{PREFIX}RightFoot"):
            min_foot_y = min(min_foot_y, (arm.matrix_world @ arm.pose.bones[fn].head).z)
        for hn in (f"{PREFIX}LeftHand", f"{PREFIX}RightHand"):
            max_hand_y = max(max_hand_y, (arm.matrix_world @ arm.pose.bones[hn].head).z)

        for pb in arm.pose.bones:
            pb.keyframe_insert(data_path="rotation_quaternion", frame=f)
            if pb.name == f"{PREFIX}Hips":
                pb.keyframe_insert(data_path="location", frame=f)

    ad.action = None
    for tr, m in zip(ad.nla_tracks, prev_mutes):
        tr.mute = m
    ad.use_nla = True

    tr = ad.nla_tracks.new()
    tr.name = "Sitting_Passenger"
    strip = tr.strips.new("Sitting_Passenger", 0, new_act)
    assign_slot(strip, new_act)
    tr.mute = False

    bpy.context.view_layer.update()
    total_tris = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            total_tris += len(o.data.loop_triangles)

    nla_count = len(ad.nla_tracks)
    print(f"Sitting_Passenger baked: 4.00s | min_foot_y={min_foot_y:.3f}m | max_hand_y={max_hand_y:.3f}m | nla_tracks={nla_count} | tris={total_tris}")
    assert min_foot_y >= 0.41, f"Feet too low: {min_foot_y}"
    assert max_hand_y <= 0.88, f"Hands too high (should rest on lap!): {max_hand_y}"

    bpy.ops.export_scene.gltf(
        filepath=JOSH_GLB,
        export_format="GLB",
        export_yup=True,
        export_animations=True,
        export_nla_strips=True,
        export_nla_strips_merged_animation_name="",
        export_image_format="WEBP",
        export_image_quality=82,
    )
    mb = os.path.getsize(JOSH_GLB) / (1024 * 1024)
    print(f"EXPORTED josh.glb | {mb:.2f} MB | {total_tris} tris | nla_tracks={nla_count} | actions={len(bpy.data.actions)}")


if __name__ == "__main__":
    main()
