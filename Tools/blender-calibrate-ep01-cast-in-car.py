"""
ETAPA 1 — Calibrate vehicle clips (Driving, Exiting Car, Entering Car) on:
  - assets/characters/lewis.glb (prefix mixamorig4:, 30 NLA tracks)
  - assets/characters/josh.glb  (prefix mixamorig:,  30 NLA tracks)

Follows exact recipe from tools/blender-calibrate-leonard-in-car.py:
  - Raise Driving feet cleanly above sedan floor (Y >= 0.42m) + ergonomic C-grip fingers.
  - Add +0.36m outward door-arc clearance step to Exiting Car Hips.X.
  - Preserve ~12.8k decimated tris and ALL 30 NLA tracks!

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-calibrate-ep01-cast-in-car.py
"""
import os
import math
import bpy
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TARGETS = [
    ("lewis.glb", "mixamorig4:"),
    ("josh.glb", "mixamorig:"),
]


def get_action_fcurves(action):
    fcs = []
    if hasattr(action, "layers") and action.layers:
        for layer in action.layers:
            for strip in layer.strips:
                for cb in strip.channelbags:
                    fcs.extend(cb.fcurves)
    elif hasattr(action, "fcurves"):
        fcs.extend(action.fcurves)
    return fcs


def set_bone_quat_override(action, bone_name, target_euler_deg=None, delta_euler_deg=None):
    dp = f'pose.bones["{bone_name}"].rotation_quaternion'
    fcs = [fc for fc in get_action_fcurves(action) if fc.data_path == dp]
    if len(fcs) != 4:
        return 0
    fcs.sort(key=lambda fc: fc.array_index)
    n_keys = len(fcs[0].keyframe_points)
    for k in range(n_keys):
        q = mathutils.Quaternion((
            fcs[0].keyframe_points[k].co.y,
            fcs[1].keyframe_points[k].co.y,
            fcs[2].keyframe_points[k].co.y,
            fcs[3].keyframe_points[k].co.y,
        )).normalized()
        if target_euler_deg is not None:
            q_new = mathutils.Euler([math.radians(a) for a in target_euler_deg], "XYZ").to_quaternion()
        elif delta_euler_deg is not None:
            dq = mathutils.Euler([math.radians(a) for a in delta_euler_deg], "XYZ").to_quaternion()
            q_new = (q @ dq).normalized()
        else:
            continue
        if k > 0:
            q_prev = mathutils.Quaternion((
                fcs[0].keyframe_points[k - 1].co.y,
                fcs[1].keyframe_points[k - 1].co.y,
                fcs[2].keyframe_points[k - 1].co.y,
                fcs[3].keyframe_points[k - 1].co.y,
            ))
            if q_new.dot(q_prev) < 0:
                q_new.negate()
        for idx in range(4):
            fcs[idx].keyframe_points[k].co.y = q_new[idx]
            fcs[idx].keyframe_points[k].handle_left.y = q_new[idx]
            fcs[idx].keyframe_points[k].handle_right.y = q_new[idx]
    for fc in fcs:
        fc.update()
    return n_keys


def calibrate_character(filename, prefix):
    path = os.path.join(ROOT, "assets", "characters", filename)
    print(f"\n=== CALIBRATING {filename} (prefix={prefix}) ===")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    bpy.context.view_layer.update()

    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    if not arm:
        raise RuntimeError(f"No Armature in {filename}")

    total_tris = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            total_tris += len(o.data.loop_triangles)

    nla_count = len(arm.animation_data.nla_tracks) if arm.animation_data else 0
    for nm in ("Driving", "Exiting Car", "Entering Car"):
        a = bpy.data.actions.get(nm)
        if a:
            dur = (a.frame_range[1] - a.frame_range[0]) / 30.0
            print(f"  FOUND clip '{nm}': frames={a.frame_range[0]:.1f}..{a.frame_range[1]:.1f} ({dur:.2f}s)")
        else:
            print(f"  MISSING clip '{nm}'!")

    act_drv = bpy.data.actions.get("Driving")
    if act_drv:
        arm.animation_data.use_nla = False
        arm.animation_data.action = act_drv
        bpy.context.scene.frame_set(1)
        bpy.context.view_layer.update()

        def measure_driving():
            bpy.context.scene.frame_set(1)
            bpy.context.view_layer.update()
            res = {}
            for bn in ("Hips", "LeftLeg", "LeftFoot", "LeftToeBase", "RightLeg", "RightFoot", "RightToeBase"):
                pb = arm.pose.bones[prefix + bn]
                v = arm.matrix_world @ pb.head
                res[bn] = (round(v.x, 3), round(v.z, 3), round(-v.y, 3))
            return res

        def test_leg_delta(side, up_dx, leg_dx, foot_dx):
            pb_u = arm.pose.bones[f"{prefix}{side}UpLeg"]
            pb_l = arm.pose.bones[f"{prefix}{side}Leg"]
            pb_f = arm.pose.bones[f"{prefix}{side}Foot"]
            pb_t = arm.pose.bones[f"{prefix}{side}ToeBase"]
            qu0, ql0, qf0 = pb_u.rotation_quaternion.copy(), pb_l.rotation_quaternion.copy(), pb_f.rotation_quaternion.copy()
            pb_u.rotation_quaternion = (qu0 @ mathutils.Euler((math.radians(up_dx), 0, 0), "XYZ").to_quaternion()).normalized()
            pb_l.rotation_quaternion = (ql0 @ mathutils.Euler((math.radians(leg_dx), 0, 0), "XYZ").to_quaternion()).normalized()
            pb_f.rotation_quaternion = (qf0 @ mathutils.Euler((math.radians(foot_dx), 0, 0), "XYZ").to_quaternion()).normalized()
            bpy.context.view_layer.update()
            vf = arm.matrix_world @ pb_f.head
            vt = arm.matrix_world @ pb_t.head
            vk = arm.matrix_world @ pb_l.head
            pb_u.rotation_quaternion, pb_l.rotation_quaternion, pb_f.rotation_quaternion = qu0, ql0, qf0
            bpy.context.view_layer.update()
            return (round(vk.z, 3), round(vf.z, 3), round(vt.z, 3), round(-vf.y, 3))

        def solve_best_leg_delta(side):
            best = None
            for up_dx in range(-24, 25, 4):
                for leg_dx in range(-65, 96, 5):
                    for foot_dx in range(-42, 36, 7):
                        ky, fy, ty, fz = test_leg_delta(side, up_dx, leg_dx, foot_dx)
                        if ky > 0.56 or ky < 0.44:
                            continue
                        if fy < 0.42 or ty < 0.40:
                            continue
                        if fz > 0.94:
                            continue
                        score = abs(ky - 0.51) * 3.0 + abs(fy - 0.44) * 2.5 + abs(ty - 0.43) * 2.0 + abs(fz - 0.78) * 0.5
                        if best is None or score < best[0]:
                            best = (score, up_dx, leg_dx, foot_dx, (ky, fy, ty, fz))
            return best

        print("  BEFORE Driving:", measure_driving())
        bl = solve_best_leg_delta("Left")
        br = solve_best_leg_delta("Right")
        print("  Solved L:", bl)
        print("  Solved R:", br)
        if bl and br:
            set_bone_quat_override(act_drv, f"{prefix}LeftUpLeg", delta_euler_deg=(bl[1], 0, 0))
            set_bone_quat_override(act_drv, f"{prefix}LeftLeg", delta_euler_deg=(bl[2], 0, 0))
            set_bone_quat_override(act_drv, f"{prefix}LeftFoot", delta_euler_deg=(bl[3], 0, 0))
            set_bone_quat_override(act_drv, f"{prefix}RightUpLeg", delta_euler_deg=(br[1], 0, 0))
            set_bone_quat_override(act_drv, f"{prefix}RightLeg", delta_euler_deg=(br[2], 0, 0))
            set_bone_quat_override(act_drv, f"{prefix}RightFoot", delta_euler_deg=(br[3], 0, 0))
        else:
            print(f"  WARN: fallback relaxed foot lift solver not matched exactly (L={bl}, R={br})")

        # Open fists into ergonomic C-grip
        for side, sgn in (("Left", 1), ("Right", -1)):
            set_bone_quat_override(act_drv, f"{prefix}{side}HandThumb1", target_euler_deg=(18.0, 10.0 * sgn, 8.0 * sgn))
            set_bone_quat_override(act_drv, f"{prefix}{side}HandThumb2", target_euler_deg=(8.0, 4.0 * sgn, -24.0 * sgn))
            set_bone_quat_override(act_drv, f"{prefix}{side}HandThumb3", target_euler_deg=(4.0, 2.0 * sgn, -16.0 * sgn))
            for fname, (a1, a2, a3) in (
                ("Index", (36.0, 46.0, 24.0)),
                ("Middle", (40.0, 50.0, 26.0)),
                ("Ring", (44.0, 52.0, 28.0)),
                ("Pinky", (46.0, 54.0, 30.0)),
            ):
                set_bone_quat_override(act_drv, f"{prefix}{side}Hand{fname}1", target_euler_deg=(a1, 4.0 * sgn, -5.0 * sgn))
                set_bone_quat_override(act_drv, f"{prefix}{side}Hand{fname}2", target_euler_deg=(a2, 3.0 * sgn, -4.0 * sgn))
                set_bone_quat_override(act_drv, f"{prefix}{side}Hand{fname}3", target_euler_deg=(a3, 1.0 * sgn, -2.0 * sgn))

        print("  AFTER  Driving:", measure_driving())

    act_ex = bpy.data.actions.get("Exiting Car")
    if act_ex:
        dp_loc = f'pose.bones["{prefix}Hips"].location'
        fcs_loc = [fc for fc in get_action_fcurves(act_ex) if fc.data_path == dp_loc and fc.array_index == 0]
        if fcs_loc:
            fc_x = fcs_loc[0]
            # Scale shift proportionally to armature scale (0.36m in world space)
            shift_local = 0.36 / max(1e-5, abs(arm.scale.x))
            for kp in fc_x.keyframe_points:
                f = kp.co.x
                if f > 62.0:
                    u = min(1.0, max(0.0, (f - 62.0) / 40.0))
                    s = u * u * (3.0 - 2.0 * u)
                    delta = shift_local * s
                    kp.co.y += delta
                    kp.handle_left.y += delta
                    kp.handle_right.y += delta
            fc_x.update()
            print(f"  Applied +0.36m ({shift_local:.2f} local units) door-arc clearance to Exiting Car Hips.X")

    if arm.animation_data:
        arm.animation_data.action = None
        arm.animation_data.use_nla = True
    bpy.context.view_layer.update()

    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_animations=True,
        export_nla_strips=True,
        export_nla_strips_merged_animation_name="",
        export_image_format="WEBP",
        export_image_quality=82,
    )
    mb = os.path.getsize(path) / (1024 * 1024)
    print(f"EXPORTED {filename} | {mb:.2f} MB | {total_tris} tris | nla_tracks={nla_count} | actions={len(bpy.data.actions)}")


def main():
    for fn, pfx in TARGETS:
        calibrate_character(fn, pfx)


if __name__ == "__main__":
    main()
