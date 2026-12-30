import bpy
import math
import mathutils
import os

LEONARD_GLB = r"C:\pov-suspense-3d\assets\characters\leonard.glb"
LEONARD_BAK = r"C:\pov-suspense-3d\assets\characters\leonard_pre_car_calib.glb"
CAR_GLB = r"C:\pov-suspense-3d\assets\vehicles\carro_01.glb"

if not os.path.exists(LEONARD_BAK):
    import shutil
    shutil.copy2(LEONARD_GLB, LEONARD_BAK)
    print(f"Backed up Leonard to {LEONARD_BAK}")

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=LEONARD_BAK)
bpy.context.view_layer.update()

arm = bpy.data.objects.get("Armature")
if not arm:
    raise RuntimeError("Armature not found in leonard.glb")

# Helper to get fcurves for an action in Blender 5.x (Action Slots / channelbags) or legacy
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

def set_bone_quat_override(action, bone_name, target_euler_deg=None, delta_euler_deg=None, frame_range=None):
    """Adjust rotation_quaternion keyframes of a bone across an action (or frame_range)."""
    dp = f'pose.bones["{bone_name}"].rotation_quaternion'
    fcs = [fc for fc in get_action_fcurves(action) if fc.data_path == dp]
    if len(fcs) != 4:
        print(f"  WARN: {action.name} missing quat fcurves for {bone_name} (found {len(fcs)})")
        return 0
    fcs.sort(key=lambda fc: fc.array_index)
    n_keys = len(fcs[0].keyframe_points)
    changed = 0
    for k in range(n_keys):
        frame = fcs[0].keyframe_points[k].co.x
        if frame_range and (frame < frame_range[0] or frame > frame_range[1]):
            continue
        q = mathutils.Quaternion((
            fcs[0].keyframe_points[k].co.y,
            fcs[1].keyframe_points[k].co.y,
            fcs[2].keyframe_points[k].co.y,
            fcs[3].keyframe_points[k].co.y,
        )).normalized()
        if target_euler_deg is not None:
            e = mathutils.Euler([math.radians(a) for a in target_euler_deg], 'XYZ')
            q_new = e.to_quaternion()
        elif delta_euler_deg is not None:
            dq = mathutils.Euler([math.radians(a) for a in delta_euler_deg], 'XYZ').to_quaternion()
            q_new = (q @ dq).normalized()
        else:
            continue
        # Preserve hemisphere continuity with previous keyframe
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
        changed += 1
    for fc in fcs:
        fc.update()
    return changed

# ==============================================================================
# 1. CALIBRATE "Driving" ACTION:
#    A) Lift legs/feet cleanly above sedan floor (Y >= 0.42m, never Flintstones!)
#    B) Open closed fists into relaxed ergonomic C-grip for 3.5cm steering rim!
# ==============================================================================
act_drv = bpy.data.actions.get("Driving")
if not act_drv:
    raise RuntimeError("Driving action not found in leonard.glb")

# Print initial leg/foot positions in Driving (at root=0, glTF Y-up = Blender Z-up)
arm.animation_data.use_nla = False
arm.animation_data.action = act_drv
bpy.context.scene.frame_set(1)
bpy.context.view_layer.update()

def measure_driving():
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()
    res = {}
    for bn in ["Hips", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]:
        pb = arm.pose.bones["mixamorig9:" + bn]
        v = arm.matrix_world @ pb.head
        res[bn] = (round(v.x, 3), round(v.z, 3), round(-v.y, 3)) # glTF (X, Y_up, Z_fwd)
    return res

print("BEFORE Driving calibration:", measure_driving())

# Check exact sign of leg pitch axes in Driving before modifying!
for bn in ["LeftUpLeg", "LeftLeg", "LeftFoot", "RightUpLeg", "RightLeg", "RightFoot"]:
    pb = arm.pose.bones["mixamorig9:" + bn]
    e = pb.rotation_quaternion.to_euler('XYZ')
    print(f"  {bn:12s} rot_euler(deg): ({math.degrees(e.x):+.1f}, {math.degrees(e.y):+.1f}, {math.degrees(e.z):+.1f})")

# Lift thighs slightly higher and extend knees forward toward pedals so feet rest cleanly at Y ~ 0.44..0.52m!
# In Mixamo legs: LeftUpLeg/RightUpLeg X is flexion (negative raises thigh forward/up in glTF; verify numerically below!)
# Let's test candidate signs non-destructively on pose_bones first to be 100% mathematically sure!
def test_leg_delta(side, up_dx, leg_dx, foot_dx):
    pb_u = arm.pose.bones[f"mixamorig9:{side}UpLeg"]
    pb_l = arm.pose.bones[f"mixamorig9:{side}Leg"]
    pb_f = arm.pose.bones[f"mixamorig9:{side}Foot"]
    pb_t = arm.pose.bones[f"mixamorig9:{side}ToeBase"]
    qu0, ql0, qf0 = pb_u.rotation_quaternion.copy(), pb_l.rotation_quaternion.copy(), pb_f.rotation_quaternion.copy()
    pb_u.rotation_quaternion = (qu0 @ mathutils.Euler((math.radians(up_dx), 0, 0), 'XYZ').to_quaternion()).normalized()
    pb_l.rotation_quaternion = (ql0 @ mathutils.Euler((math.radians(leg_dx), 0, 0), 'XYZ').to_quaternion()).normalized()
    pb_f.rotation_quaternion = (qf0 @ mathutils.Euler((math.radians(foot_dx), 0, 0), 'XYZ').to_quaternion()).normalized()
    bpy.context.view_layer.update()
    vf = arm.matrix_world @ pb_f.head
    vt = arm.matrix_world @ pb_t.head
    vk = arm.matrix_world @ pb_l.head
    pb_u.rotation_quaternion, pb_l.rotation_quaternion, pb_f.rotation_quaternion = qu0, ql0, qf0
    bpy.context.view_layer.update()
    return (round(vk.z, 3), round(vf.z, 3), round(vt.z, 3), round(-vf.y, 3))

print("Probe Left  (+15 thigh, -45 knee):", test_leg_delta("Left",  +15, -45, 0))
print("Probe Left  (-15 thigh, -45 knee):", test_leg_delta("Left",  -15, -45, 0))
print("Probe Left  (-15 thigh, +45 knee):", test_leg_delta("Left",  -15, +45, 0))
print("Probe Left  (+15 thigh, +45 knee):", test_leg_delta("Left",  +15, +45, 0))
print("Probe Right (-15 thigh, -45 knee):", test_leg_delta("Right", -15, -45, 0))
print("Probe Right (-15 thigh, +45 knee):", test_leg_delta("Right", -15, +45, 0))

# Automatically pick the best (up_dx, leg_dx, foot_dx) for Left & Right so:
# - Knee stays comfortable (Y ~ 0.56..0.64m, below steering wheel at 0.69m)
# - Foot & ToeBase are BOTH cleanly above sedan interior carpet (Y >= 0.42m, Z_fwd <= 0.85m)!
def solve_best_leg_delta(side):
    best = None
    for up_dx in range(-20, 21, 4):
        for leg_dx in range(-60, 96, 5):
            for foot_dx in range(-42, 36, 7):
                ky, fy, ty, fz = test_leg_delta(side, up_dx, leg_dx, foot_dx)
                # Want: knee Y in [0.47, 0.54] (below steering rim), foot Y in [0.42, 0.48], toe Y >= 0.40, foot Z_fwd <= 0.90
                if ky > 0.545 or ky < 0.46:
                    continue
                if fy < 0.42 or ty < 0.40:
                    continue
                if fz > 0.90:
                    continue
                score = abs(ky - 0.51) * 3.0 + abs(fy - 0.44) * 2.5 + abs(ty - 0.43) * 2.0 + abs(fz - 0.78) * 0.5 + (abs(up_dx) + abs(leg_dx) * 0.5) * 0.002
                if best is None or score < best[0]:
                    best = (score, up_dx, leg_dx, foot_dx, (ky, fy, ty, fz))
    return best

best_l = solve_best_leg_delta("Left")
best_r = solve_best_leg_delta("Right")
print("Solved Left  leg delta:", best_l)
print("Solved Right leg delta:", best_r)

if not best_l or not best_r:
    raise RuntimeError(f"Could not solve seated leg clearance: L={best_l}, R={best_r}")

set_bone_quat_override(act_drv, "mixamorig9:LeftUpLeg",  delta_euler_deg=(best_l[1], 0, 0))
set_bone_quat_override(act_drv, "mixamorig9:LeftLeg",    delta_euler_deg=(best_l[2], 0, 0))
set_bone_quat_override(act_drv, "mixamorig9:LeftFoot",   delta_euler_deg=(best_l[3], 0, 0))

set_bone_quat_override(act_drv, "mixamorig9:RightUpLeg", delta_euler_deg=(best_r[1], 0, 0))
set_bone_quat_override(act_drv, "mixamorig9:RightLeg",   delta_euler_deg=(best_r[2], 0, 0))
set_bone_quat_override(act_drv, "mixamorig9:RightFoot",  delta_euler_deg=(best_r[3], 0, 0))

# Open closed fists in Driving into ergonomic C-grip wrapping a 3.5cm steering wheel rim!
# Original was Index1=+82, Index2=+78, Index3=+39 (199 deg closed fist).
# Ergonomic steering grip: phalanx1=+36..42, phalanx2=+46..52, phalanx3=+24..30 (~115 deg clean C-wrap)
for side, sgn in [("Left", 1), ("Right", -1)]:
    set_bone_quat_override(act_drv, f"mixamorig9:{side}HandThumb1",  target_euler_deg=(18.0, 10.0 * sgn, 8.0 * sgn))
    set_bone_quat_override(act_drv, f"mixamorig9:{side}HandThumb2",  target_euler_deg=(8.0, 4.0 * sgn, -24.0 * sgn))
    set_bone_quat_override(act_drv, f"mixamorig9:{side}HandThumb3",  target_euler_deg=(4.0, 2.0 * sgn, -16.0 * sgn))
    for fname, (a1, a2, a3) in [
        ("Index",  (36.0, 46.0, 24.0)),
        ("Middle", (40.0, 50.0, 26.0)),
        ("Ring",   (44.0, 52.0, 28.0)),
        ("Pinky",  (46.0, 54.0, 30.0)),
    ]:
        set_bone_quat_override(act_drv, f"mixamorig9:{side}Hand{fname}1", target_euler_deg=(a1, 4.0 * sgn, -5.0 * sgn))
        set_bone_quat_override(act_drv, f"mixamorig9:{side}Hand{fname}2", target_euler_deg=(a2, 3.0 * sgn, -4.0 * sgn))
        set_bone_quat_override(act_drv, f"mixamorig9:{side}Hand{fname}3", target_euler_deg=(a3, 1.0 * sgn, -2.0 * sgn))

after_drv = measure_driving()
print("AFTER  Driving calibration:", after_drv)
assert after_drv["LeftFoot"][1] >= 0.41 and after_drv["LeftToeBase"][1] >= 0.39, f"Left foot too low: {after_drv}"
assert after_drv["RightFoot"][1] >= 0.41 and after_drv["RightToeBase"][1] >= 0.39, f"Right foot too low: {after_drv}"

# ==============================================================================
# 2. CALIBRATE "Exiting Car" ACTION:
#    Add smooth +0.36m outward step on Hips.X from frame 65..105 so Leonard steps
#    COMPLETELY CLEAR of carro_01's 1.33m front door sweep arc before the door closes!
# ==============================================================================
act_ex = bpy.data.actions.get("Exiting Car")
if act_ex:
    dp_loc = 'pose.bones["mixamorig9:Hips"].location'
    fcs_loc = [fc for fc in get_action_fcurves(act_ex) if fc.data_path == dp_loc and fc.array_index == 0]
    if fcs_loc:
        fc_x = fcs_loc[0]
        # Armature scale is ~0.00996, so +36.0 local units = +0.36m outward (-X in car frame)!
        for kp in fc_x.keyframe_points:
            f = kp.co.x
            if f > 62.0:
                u = min(1.0, max(0.0, (f - 62.0) / 40.0))
                s = u * u * (3.0 - 2.0 * u)
                shift = 36.0 * s
                kp.co.y += shift
                kp.handle_left.y += shift
                kp.handle_right.y += shift
        fc_x.update()
        print("Applied +0.36m door-arc clearance step to Exiting Car Hips.X (f=62..102)")

# Restore NLA mode before export
arm.animation_data.action = None
arm.animation_data.use_nla = True
bpy.context.view_layer.update()

bpy.ops.export_scene.gltf(
    filepath=LEONARD_GLB,
    export_format='GLB',
    export_yup=True,
    export_animations=True,
    export_nla_strips=True,
    export_nla_strips_merged_animation_name="",
    export_image_format='WEBP',
    export_image_quality=85,
)
print(f"OK EXPORTED {LEONARD_GLB} ({os.path.getsize(LEONARD_GLB)/1024:.1f} KB)")
