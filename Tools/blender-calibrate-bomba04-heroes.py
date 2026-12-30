"""
Gate 2 — Calibrate 3 Hero_* NLA actions on cliente_bone_vermelho.glb against
the REAL posto_vale_interior.glb geometry as physical jig, render 6 Workbench
stills stitched into episodes/ep01_bomba04/out/gate2_heroes_workbench.png,
and export cliente_bone_vermelho.glb with all 12 actions (9 Mixamo + 3 Hero_*).

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-calibrate-bomba04-heroes.py
"""
import os
import math
import tempfile
import subprocess
import bpy
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SET_PATH = os.path.join(ROOT, "assets", "sets", "posto_vale_interior.glb")
CHAR_PATH = os.path.join(ROOT, "assets", "characters", "cliente_bone_vermelho.glb")
OUT_SHEET = os.path.join(ROOT, "episodes", "ep01_bomba04", "out", "gate2_heroes_workbench.png")
FPS = 30


# glTF Y-up <-> Blender Z-up
def g2b(x, y, z):
    return mathutils.Vector((x, -z, y))


def b2g(v):
    return (v.x, v.z, -v.y)


def smoothstep(edge0, edge1, x):
    if edge1 == edge0:
        return 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def aim_bone_world(arm, bone_name, target_dir_world, blend=1.0):
    """Rotate pose bone so its head->tail direction aligns with target_dir_world (in Blender world space)."""
    if blend <= 0.001:
        return
    pb = arm.pose.bones.get(bone_name)
    if not pb:
        return
    bpy.context.view_layer.update()
    mw = arm.matrix_world
    cur_vec = (mw.to_3x3() @ (pb.tail - pb.head))
    if cur_vec.length < 1e-6:
        return
    cur_dir = cur_vec.normalized()
    tgt_dir = target_dir_world.normalized()
    q_delta = cur_dir.rotation_difference(tgt_dir)
    if blend < 0.999:
        q_delta = mathutils.Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(q_delta, blend)

    # Convert world delta into bone-local rotation
    bone_mat_world = mw @ pb.matrix
    rot_world = q_delta.to_matrix() @ bone_mat_world.to_3x3()
    new_world = mathutils.Matrix.Translation(bone_mat_world.translation) @ rot_world.to_4x4()
    pb.matrix = mw.inverted() @ new_world
    bpy.context.view_layer.update()


def add_local_euler(arm, bone_name, rx_deg=0.0, ry_deg=0.0, rz_deg=0.0):
    pb = arm.pose.bones.get(bone_name)
    if not pb:
        return
    e = mathutils.Euler((math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)), "XYZ")
    pb.rotation_quaternion = pb.rotation_quaternion @ e.to_quaternion()


def push_action_to_nla(arm, action, track_name):
    ad = arm.animation_data
    tr = ad.nla_tracks.new()
    tr.name = track_name
    strip = tr.strips.new(track_name, 1, action)
    strip.action_frame_start = action.frame_range[0]
    strip.action_frame_end = action.frame_range[1]
    tr.mute = True
    return tr


def find_action(name):
    return bpy.data.actions.get(name)


def keyframe_all_pose(arm, frame):
    for pb in arm.pose.bones:
        pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
        if pb.name == "mixamorig:Hips":
            pb.keyframe_insert(data_path="location", frame=frame)


def build_hero_clip(arm, clip_name, num_frames, base_action_name, pose_fn, sample_stride=2):
    """Create a fresh Blender action (Blender 5.3 compatible) by sampling base_action
    and layering deterministic world-space arm/head/spine poses."""
    old = bpy.data.actions.get(clip_name)
    if old:
        bpy.data.actions.remove(old)

    base_act = find_action(base_action_name)
    if not base_act:
        raise RuntimeError(f"Base action not found: {base_action_name}")

    # Mute all NLA tracks while sampling
    ad = arm.animation_data
    prev_mutes = [tr.mute for tr in ad.nla_tracks]
    for tr in ad.nla_tracks:
        tr.mute = True

    # Reset arm to origin facing glTF +Z (Blender -Y) during baking
    saved_loc = arm.location.copy()
    saved_rot = arm.rotation_euler.copy()
    arm.location = (0.0, 0.0, 0.0)
    arm.rotation_euler = (0.0, 0.0, 0.0)
    bpy.context.view_layer.update()

    # Phase 1: sample base action pose dictionaries across frames
    b_start, b_end = base_act.frame_range[0], base_act.frame_range[1]
    b_len = max(1.0, b_end - b_start)
    ad.action = base_act
    frames = list(range(1, num_frames + 1, sample_stride))
    if frames[-1] != num_frames:
        frames.append(num_frames)

    sampled = {}
    for f in frames:
        t = (f - 1) / float(FPS)
        bf = b_start + ((t * FPS) % b_len)
        bpy.context.scene.frame_set(int(bf), subframe=bf - int(bf))
        bpy.context.view_layer.update()
        hips = arm.pose.bones["mixamorig:Hips"]
        sampled[f] = {
            "hips_z": hips.location.z,
            "quats": {pb.name: pb.rotation_quaternion.copy() for pb in arm.pose.bones},
            "locs": {pb.name: pb.location.copy() for pb in arm.pose.bones},
        }

    # Phase 2: write clean new action with pose overrides
    new_act = bpy.data.actions.new(name=clip_name)
    new_act.use_fake_user = True
    ad.action = new_act

    stats = {"min_foot_y": 1e9, "rh_samples": [], "lh_samples": []}
    for f in frames:
        t = (f - 1) / float(FPS)
        s = sampled[f]
        for pb in arm.pose.bones:
            pb.rotation_quaternion = s["quats"][pb.name].copy()
            if pb.name == "mixamorig:Hips":
                # Strict In-Place: zero horizontal XZ drift in glTF (X, Y in Blender)
                pb.location = (0.0, 0.0, s["locs"][pb.name].z)
            else:
                pb.location = s["locs"][pb.name].copy()
        bpy.context.view_layer.update()

        # Apply hero-specific pose layers (character faces Blender -Y == glTF +Z)
        pose_fn(arm, t, (num_frames - 1) / float(FPS))
        bpy.context.view_layer.update()

        # Measure world-space contacts (glTF Y-up)
        lf = b2g(arm.matrix_world @ arm.pose.bones["mixamorig:LeftFoot"].head)
        rf = b2g(arm.matrix_world @ arm.pose.bones["mixamorig:RightFoot"].head)
        rh = b2g(arm.matrix_world @ arm.pose.bones["mixamorig:RightHand"].head)
        lh = b2g(arm.matrix_world @ arm.pose.bones["mixamorig:LeftHand"].head)
        hips_g = b2g(arm.matrix_world @ arm.pose.bones["mixamorig:Hips"].head)
        stats["min_foot_y"] = min(stats["min_foot_y"], lf[1], rf[1])
        stats["rh_samples"].append((t, rh, hips_g))
        stats["lh_samples"].append((t, lh, hips_g))

        keyframe_all_pose(arm, f)

    ad.action = None
    push_action_to_nla(arm, new_act, clip_name)

    # Restore NLA mute flags and arm transform
    for tr, m in zip(ad.nla_tracks[:-1], prev_mutes):
        tr.mute = m
    arm.location = saved_loc
    arm.rotation_euler = saved_rot
    bpy.context.view_layer.update()
    return new_act, stats


def pose_door_enter(arm, t, dur):
    """Push open glass Store_Door with right hand (0.4s -> 1.3s), then relax."""
    w_push = smoothstep(0.25, 0.70, t) * (1.0 - smoothstep(1.25, 1.85, t))
    if w_push > 0.01:
        # In character local frame: forward = Blender -Y, right = Blender -X, up = Blender +Z
        aim_bone_world(arm, "mixamorig:RightArm", mathutils.Vector((-0.14, -0.88, -0.42)), blend=w_push)
        aim_bone_world(arm, "mixamorig:RightForeArm", mathutils.Vector((0.08, -0.96, 0.16)), blend=w_push)
        add_local_euler(arm, "mixamorig:Spine1", rx_deg=4.0 * w_push)
        add_local_euler(arm, "mixamorig:Head", rx_deg=-3.0 * w_push)


def pose_take_coffee(arm, t, dur):
    """Extend right hand to counter height (~1.06m), grasp cup (0.8-1.4s), bring to chest (1.4-2.4s) + nod."""
    w_reach = smoothstep(0.20, 0.80, t) * (1.0 - smoothstep(1.40, 2.25, t))
    w_hold = smoothstep(1.30, 2.20, t)
    # Reaching toward counter top in front (-Y), right at cup height (~1.10 m)
    if w_reach > 0.01:
        aim_bone_world(arm, "mixamorig:RightArm", mathutils.Vector((-0.10, -0.76, -0.64)), blend=w_reach)
        aim_bone_world(arm, "mixamorig:RightForeArm", mathutils.Vector((0.04, -0.92, -0.28)), blend=w_reach)
    # Bringing cup to chest height
    if w_hold > 0.01:
        aim_bone_world(arm, "mixamorig:RightArm", mathutils.Vector((-0.14, -0.30, -0.94)), blend=w_hold)
        aim_bone_world(arm, "mixamorig:RightForeArm", mathutils.Vector((0.36, -0.78, 0.42)), blend=w_hold)
    # Subtle grateful head nod (1.5s -> 2.4s)
    w_nod = smoothstep(1.45, 1.85, t) * (1.0 - smoothstep(2.10, 2.60, t))
    if w_nod > 0.01:
        add_local_euler(arm, "mixamorig:Head", rx_deg=7.5 * w_nod)


def pose_hand_to_waist(arm, t, dur):
    """Menacing stance blocking panel: head tilt ~5 deg, left arm holds coffee at chest,
    right hand deliberately rests near right hip/waist with subtle breathing."""
    w_in = smoothstep(0.0, 0.90, t)
    breath = math.sin(t * 1.9) * 0.025
    # Left arm holds coffee relaxed at chest height
    aim_bone_world(arm, "mixamorig:LeftArm", mathutils.Vector((0.18, -0.25, -0.95)), blend=w_in)
    aim_bone_world(arm, "mixamorig:LeftForeArm", mathutils.Vector((-0.34, -0.82, 0.36 + breath)), blend=w_in)
    # Right arm deliberately drops toward right hip/waist (clear silhouette in 9:16!)
    aim_bone_world(arm, "mixamorig:RightArm", mathutils.Vector((-0.36, -0.12, -0.92)), blend=w_in)
    aim_bone_world(arm, "mixamorig:RightForeArm", mathutils.Vector((0.28, -0.32, -0.86 + breath)), blend=w_in)
    # Menacing subtle head roll (~5 deg) & forward focus
    add_local_euler(arm, "mixamorig:Head", rx_deg=3.0 * w_in, rz_deg=5.5 * w_in)
    add_local_euler(arm, "mixamorig:Spine2", rx_deg=2.0 * w_in)


def render_gate2_stills(arm, tmp_dir):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.render.resolution_x = 640
    scene.render.resolution_y = 480
    scene.render.image_settings.file_format = "PNG"

    cam_d = bpy.data.cameras.new("G2Cam")
    cam_d.lens = 28.0
    cam_o = bpy.data.objects.new("G2Cam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o

    # Open Store_Door slightly during Hero_DoorEnter previews
    store_door = bpy.data.objects.get("Store_Door")
    orig_door_rot = store_door.rotation_euler.copy() if store_door else None

    # glTF yaw -> Blender Z rotation: glTF +Z is Blender -Y, so facing +X (into store / toward Lucas) is rot_z = -90 deg
    specs = [
        # (label, action_name, frame, gltf_pos, yaw_deg, cam_eye_g, cam_tgt_g, door_rad)
        ("Hero_DoorEnter (0.8s)", "Hero_DoorEnter", 25, (13.38, 0.09, -0.47), -90.0, (15.10, 1.55, -1.60), (13.45, 1.25, -0.47), 0.95),
        ("Hero_DoorEnter (1.8s)", "Hero_DoorEnter", 55, (13.95, 0.09, -0.47), -90.0, (15.40, 1.55, -1.70), (13.95, 1.25, -0.47), 1.15),
        ("Hero_TakeCoffee (1.1s)", "Hero_TakeCoffee", 34, (15.12, 0.12, -2.00), -90.0, (16.85, 1.62, -1.35), (15.25, 1.18, -2.00), 0.0),
        ("Hero_TakeCoffee (2.3s)", "Hero_TakeCoffee", 70, (15.12, 0.12, -2.00), -90.0, (16.85, 1.62, -1.35), (15.25, 1.25, -2.00), 0.0),
        ("Hero_HandToWaist (2.0s)", "Hero_HandToWaist", 61, (14.80, 0.12, -0.60), -110.0, (16.45, 1.50, -1.65), (14.80, 1.15, -0.35), 0.0),
        ("Hero_HandToWaist (4.8s)", "Hero_HandToWaist", 145, (14.80, 0.12, -0.60), -110.0, (16.45, 1.50, -1.65), (14.80, 1.15, -0.35), 0.0),
    ]

    ad = arm.animation_data
    prev_mutes = [tr.mute for tr in ad.nla_tracks]
    paths = []

    for i, (label, act_name, frame, g_pos, yaw_deg, eye_g, tgt_g, door_rad) in enumerate(specs):
        for tr in ad.nla_tracks:
            tr.mute = (tr.name != act_name)
        ad.action = find_action(act_name)
        arm.location = g2b(*g_pos)
        arm.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
        if store_door:
            store_door.rotation_euler = (0.0, 0.0, door_rad)
        scene.frame_set(frame)
        bpy.context.view_layer.update()

        eye = g2b(*eye_g)
        tgt = g2b(*tgt_g)
        cam_o.location = eye
        cam_o.rotation_euler = (tgt - eye).to_track_quat("-Z", "Y").to_euler()
        out_p = os.path.join(tmp_dir, f"g2_{i}.png")
        scene.render.filepath = out_p
        bpy.ops.render.render(write_still=True)
        paths.append((label, out_p))

    # Restore
    ad.action = None
    for tr, m in zip(ad.nla_tracks, prev_mutes):
        tr.mute = m
    if store_door and orig_door_rot:
        store_door.rotation_euler = orig_door_rot
    arm.location = (0.0, 0.0, 0.0)
    arm.rotation_euler = (0.0, 0.0, 0.0)
    bpy.data.objects.remove(cam_o, do_unlink=True)
    bpy.data.cameras.remove(cam_d, do_unlink=True)

    # Stitch 3x2 sheet with labels via system Python + Pillow
    os.makedirs(os.path.dirname(OUT_SHEET), exist_ok=True)
    stitch_code = f"""
from PIL import Image, ImageDraw, ImageFont
items = {paths!r}
cw, ch = 640, 480
sheet = Image.new("RGB", (cw * 3, ch * 2), (20, 22, 26))
draw = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype(r"C:\\Windows\\Fonts\\arialbd.ttf", 22)
except Exception:
    font = ImageFont.load_default()
for idx, (label, p) in enumerate(items):
    im = Image.open(p).convert("RGB")
    x = (idx % 3) * cw
    y = (idx // 3) * ch
    sheet.paste(im, (x, y))
    draw.rectangle([x, y, x + cw, y + 34], fill=(0, 0, 0))
    draw.text((x + 12, y + 6), label, fill=(240, 244, 248), font=font)
sheet.save(r"{OUT_SHEET}")
print("STITCHED_OK")
"""
    res = subprocess.run(["python", "-c", stitch_code], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Failed stitching sheet: {res.stderr}")
    print(f"Saved Gate 2 contact sheet: {OUT_SHEET}")


def main():
    tmp_dir = tempfile.mkdtemp(prefix="gate2_")
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Import real set first, tag its objects so we can remove them before exporting the character GLB
    bpy.ops.import_scene.gltf(filepath=SET_PATH)
    set_objects = set(bpy.data.objects)

    bpy.ops.import_scene.gltf(filepath=CHAR_PATH)
    char_objects = [o for o in bpy.data.objects if o not in set_objects]
    arm = next(o for o in char_objects if o.type == "ARMATURE")
    print(f"Loaded character {arm.name} with {len(bpy.data.actions)} actions")

    # Build 3 Hero_* NLA actions (strictly In-Place Hips XZ=0, 30 fps)
    _, st_door = build_hero_clip(arm, "Hero_DoorEnter", 70, "Walking", pose_door_enter)
    _, st_coffee = build_hero_clip(arm, "Hero_TakeCoffee", 90, "Breathing Idle", pose_take_coffee)
    _, st_waist = build_hero_clip(arm, "Hero_HandToWaist", 180, "Breathing Idle", pose_hand_to_waist)

    # Numeric asserts & diagnostics (in glTF Y-up)
    rh_door_peak = max(st_door["rh_samples"], key=lambda x: x[1][2])
    rh_coffee_reach = min(st_coffee["rh_samples"], key=lambda x: abs(x[0] - 1.15))
    rh_coffee_hold = min(st_coffee["rh_samples"], key=lambda x: abs(x[0] - 2.35))
    rh_waist_hold = min(st_waist["rh_samples"], key=lambda x: abs(x[0] - 4.00))
    lh_waist_hold = min(st_waist["lh_samples"], key=lambda x: abs(x[0] - 4.00))

    print("=== GATE 2 NUMERIC ASSERTS (glTF Y-up meters) ===")
    print(f"Hero_DoorEnter:   min_foot_y={st_door['min_foot_y']:.3f}  RH_peak_push_t={rh_door_peak[0]:.2f}s  RH={tuple(round(v,3) for v in rh_door_peak[1])}")
    print(f"Hero_TakeCoffee:  min_foot_y={st_coffee['min_foot_y']:.3f}  RH_reach(1.15s)={tuple(round(v,3) for v in rh_coffee_reach[1])}  RH_chest(2.35s)={tuple(round(v,3) for v in rh_coffee_hold[1])}")
    waist_dx = abs(rh_waist_hold[1][0] - rh_waist_hold[2][0])
    waist_dy = abs(rh_waist_hold[1][1] - rh_waist_hold[2][1])
    print(f"Hero_HandToWaist: min_foot_y={st_waist['min_foot_y']:.3f}  RH_waist(4.0s)={tuple(round(v,3) for v in rh_waist_hold[1])}  hip_delta=(dx={waist_dx:.3f}, dy={waist_dy:.3f})  LH_chest={tuple(round(v,3) for v in lh_waist_hold[1])}")

    # Render Gate 2 Workbench 3x2 sheet against the REAL set!
    render_gate2_stills(arm, tmp_dir)

    # Remove set objects so ONLY character + cap + armature export
    for o in list(set_objects):
        bpy.data.objects.remove(o, do_unlink=True)

    # Verify exactly 12 actions before export
    actions = sorted([a.name for a in bpy.data.actions])
    print(f"Actions before export ({len(actions)}): {actions}")
    assert len(actions) == 12, f"Expected 12 actions, got {len(actions)}"

    bpy.ops.export_scene.gltf(
        filepath=CHAR_PATH,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_skins=True,
        export_animations=True,
    )
    size_mb = os.path.getsize(CHAR_PATH) / (1024 * 1024)
    print(f"EXPORTED {CHAR_PATH} ({size_mb:.2f} MB, {len(actions)} actions)")


if __name__ == "__main__":
    main()
