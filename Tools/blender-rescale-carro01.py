import bpy
import mathutils
import os

IN_GLB = r"C:\pov-suspense-3d\assets\vehicles\carro_01.glb"
OUT_GLB = r"C:\pov-suspense-3d\assets\vehicles\carro_01.glb"
BACKUP_GLB = r"C:\pov-suspense-3d\assets\vehicles\carro_01_orig_backup.glb"
SCALE = 1.20  # 1.195m -> 1.434m height (real 1988 American full-size sedan: ~1.43m H, ~1.98m W, ~5.34m L, wheel r=0.33m)

if not os.path.exists(BACKUP_GLB):
    import shutil
    shutil.copy2(IN_GLB, BACKUP_GLB)
    print(f"Backed up original to {BACKUP_GLB}")

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=BACKUP_GLB)
bpy.context.view_layer.update()

car_root = bpy.data.objects.get("Car_Root")
if not car_root:
    raise RuntimeError("Car_Root not found in carro_01.glb")

# Scale every direct child of Car_Root uniformly by SCALE around origin (0,0,0),
# applying scale on mesh geometry so exported glTF has clean scale=[1,1,1] and exact wheel/door pivots!
bpy.ops.object.select_all(action='DESELECT')

def scale_subtree_baked(obj, factor):
    # Scale local translation relative to parent
    obj.location = obj.location * factor
    if obj.type == 'MESH':
        # Scale mesh vertices in local space so pivot stays exact and object scale stays (1,1,1)
        mat = mathutils.Matrix.Scale(factor, 4)
        obj.data.transform(mat)
        obj.data.update()
    for ch in obj.children:
        scale_subtree_baked(ch, factor)

for ch in list(car_root.children):
    scale_subtree_baked(ch, SCALE)

bpy.context.view_layer.update()

# Ensure lowest wheel vertex touches Y=0.000 (Blender Z=0.000)
wheel_names = ["Car_Wheel_FL", "Car_Wheel_FR", "Car_Wheel_RL", "Car_Wheel_RR"]
min_z = 999.0
for wn in wheel_names:
    wobj = bpy.data.objects.get(wn)
    if wobj and wobj.type == 'MESH':
        for c in wobj.bound_box:
            wz = (wobj.matrix_world @ mathutils.Vector(c)).z
            if wz < min_z:
                min_z = wz

if abs(min_z) > 1e-4 and min_z < 100:
    for ch in car_root.children:
        ch.location.z -= min_z
    bpy.context.view_layer.update()
    print(f"Grounded car by dz={-min_z:.4f}m")

# Helper: glTF (gx, gy_up, gz_back) -> Blender (bx=gx, by=-gz_back, bz=gy_up)
def gltf_to_blender(gx, gy, gz):
    return mathutils.Vector((gx, -gz, gy))

def set_or_create_socket(name, gx, gy, gz, parent=car_root):
    obj = bpy.data.objects.get(name)
    if obj is None:
        obj = bpy.data.objects.new(name, None)
        bpy.context.collection.objects.link(obj)
        obj.empty_display_type = 'PLAIN_AXES'
        obj.empty_display_size = 0.08
    obj.parent = parent
    obj.location = gltf_to_blender(gx, gy, gz)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    return obj

# Calibrated sockets for 1.20x Riverside 88 sedan (driver X = -0.380):
# - Seat cushion: glTF Y ~ 0.52..0.55m, Z in [-0.34 .. +0.02], backrest rises at Z = +0.06..+0.18
# - Steering wheel center: glTF (-0.381, 0.877, -0.458), radius 0.180m
# - Windshield top inside glass: glTF Y ~ 1.344m, Z ~ -0.375m
# - Roof interior headliner: glTF Y ~ 1.38m, exterior roof Y ~ 1.434m
set_or_create_socket("Socket_Driver_Seat",     -0.380, 0.565, -0.095)
set_or_create_socket("Socket_Driver_Eye",      -0.380, 1.195, -0.105)
set_or_create_socket("Socket_Rearview_Mirror", -0.055, 1.265, -0.355)

# Reposition Socket_Steering_L and Socket_Steering_R onto the unobstructed upper rim (10 o'clock & 2 o'clock)
# clear of the horizontal steering wheel spokes!
steer_wheel = bpy.data.objects.get("Car_Steering_Wheel")
if steer_wheel:
    # In Car_Steering_Wheel local space (Blender Z-up, wheel tilted in X; rim lies in local X-Z or X-Y depending on export):
    # Measure exact rim bounds in wheel local space first!
    w_pts = [mathutils.Vector(c) for c in steer_wheel.bound_box]
    wx = max(abs(p.x) for p in w_pts)
    wy = max(abs(p.y) for p in w_pts)
    wz = max(abs(p.z) for p in w_pts)
    print(f"Steering wheel local half-extents (Blender): x={wx:.3f}, y={wy:.3f}, z={wz:.3f}")
    # Rim radius is max(wx, wz) or max(wx, wy)
    rim_r = max(wx, wy, wz) * 0.91
    # 10h & 2h = 35 deg above horizontal
    import math
    ang = math.radians(34.0)
    sl = bpy.data.objects.get("Socket_Steering_L")
    sr = bpy.data.objects.get("Socket_Steering_R")
    if sl and sr:
        # Check which axis (Y or Z) is the vertical rim axis in local space
        if wz > wy:
            sl.location = (-rim_r * math.cos(ang), 0.0, rim_r * math.sin(ang))
            sr.location = ( rim_r * math.cos(ang), 0.0, rim_r * math.sin(ang))
        else:
            sl.location = (-rim_r * math.cos(ang), rim_r * math.sin(ang), 0.0)
            sr.location = ( rim_r * math.cos(ang), rim_r * math.sin(ang), 0.0)

bpy.context.view_layer.update()

# Print final verification summary in glTF coordinates
print("\n=== VERIFIED 1.20x CARRO_01 (glTF Y-up coords) ===")
all_min = [999, 999, 999]
all_max = [-999, -999, -999]
for obj in bpy.data.objects:
    if obj.type == 'MESH':
        pts = [obj.matrix_world @ mathutils.Vector(c) for c in obj.bound_box]
        gpts = [(p.x, p.z, -p.y) for p in pts]
        mn = [min(p[i] for p in gpts) for i in range(3)]
        mx = [max(p[i] for p in gpts) for i in range(3)]
        for i in range(3):
            all_min[i] = min(all_min[i], mn[i])
            all_max[i] = max(all_max[i], mx[i])
        print(f"  MESH {obj.name:22s}: X[{mn[0]:.3f}..{mx[0]:.3f}] Y[{mn[1]:.3f}..{mx[1]:.3f}] Z[{mn[2]:.3f}..{mx[2]:.3f}]")
    else:
        p = obj.matrix_world.translation
        print(f"  EMPT {obj.name:22s}: [{p.x:.3f}, {p.z:.3f}, {-p.y:.3f}]")

print(f"TOTAL SIZE (W x H x L): [{all_max[0]-all_min[0]:.3f}, {all_max[1]-all_min[1]:.3f}, {all_max[2]-all_min[2]:.3f}]")

bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format='GLB',
    export_yup=True,
    export_apply=False,
    export_image_format='WEBP',
    export_image_quality=85,
)
print(f"OK EXPORTED {OUT_GLB} ({os.path.getsize(OUT_GLB)/1024:.1f} KB)")
