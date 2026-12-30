"""
Build Gate 1 cast & vehicles for ep01_bomba04:
  - assets/vehicles/carro_prata.glb
  - assets/vehicles/carro_branco_bia.glb
  - assets/characters/cliente_bone_vermelho.glb

Run headless:
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python tools/blender-build-bomba04-cast.py
"""
import os
import math
import tempfile
import subprocess
import bpy
import bmesh
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CAR_SRC = os.path.join(ROOT, "assets", "vehicles", "carro_01.glb")
CAR_SILVER_OUT = os.path.join(ROOT, "assets", "vehicles", "carro_prata.glb")
CAR_WHITE_OUT = os.path.join(ROOT, "assets", "vehicles", "carro_branco_bia.glb")
JOHNSON_SRC = os.path.join(ROOT, "assets", "characters", "johnson.glb")
CLIENTE_OUT = os.path.join(ROOT, "assets", "characters", "cliente_bone_vermelho.glb")
PREVIEW_DIR = os.path.join(ROOT, "episodes", "ep01_bomba04", "out")


def g2b(x, y, z):
    return mathutils.Vector((x, -z, y))


def srgb_hex_to_linear_rgba(hex_color):
    h = hex_color.lstrip("#")
    r, g, b = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]

    def to_lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (to_lin(r), to_lin(g), to_lin(b), 1.0)


def generate_cap_fabric_textures(tmp_dir):
    col_png = os.path.join(tmp_dir, "cap_red_diffuse.png")
    nor_png = os.path.join(tmp_dir, "cap_red_normal.png")
    rgh_png = os.path.join(tmp_dir, "cap_red_rough.png")
    script = f"""
import numpy as np
from PIL import Image

size = 512
yy, xx = np.mgrid[0:size, 0:size]
# Diagonal cotton twill weave
twill = 0.5 + 0.5 * np.sin((xx + yy * 0.5) * 1.15) * 0.55 + 0.25 * np.sin((xx - yy) * 0.65)
rng = np.random.default_rng(42)
grain = rng.normal(0.0, 0.04, (size, size))
h = np.clip(0.5 + (twill - 0.5) * 0.35 + grain, 0.0, 1.0)

# Base matte red #b82424 with subtle weave modulation
r = np.clip((184 + (h - 0.5) * 26), 0, 255).astype(np.uint8)
g = np.clip((36 + (h - 0.5) * 12), 0, 255).astype(np.uint8)
b = np.clip((36 + (h - 0.5) * 12), 0, 255).astype(np.uint8)
Image.fromarray(np.stack([r, g, b], axis=-1), "RGB").save(r"{col_png}")

# Roughness map (matte fabric 0.78 - 0.94)
rough = np.clip((0.86 - (h - 0.5) * 0.14) * 255.0, 195, 245).astype(np.uint8)
Image.fromarray(rough, "L").save(r"{rgh_png}")

# Normal map from height field
dx = np.gradient(h, axis=1) * 1.8
dy = np.gradient(h, axis=0) * 1.8
nx = -dx
ny = -dy
nz = np.ones_like(h)
ln = np.sqrt(nx*nx + ny*ny + nz*nz)
nx = np.clip((nx / ln * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
ny = np.clip((ny / ln * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
nz = np.clip((nz / ln * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
Image.fromarray(np.stack([nx, ny, nz], axis=-1), "RGB").save(r"{nor_png}")
print("CAP_TEXTURES_OK")
"""
    res = subprocess.run(["python", "-c", script], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Failed generating cap textures: {res.stderr}")
    print(res.stdout.strip())
    return col_png, nor_png, rgh_png


def export_car_variant(out_path, hex_color, roughness, metallic):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=CAR_SRC)

    mat = bpy.data.materials.get("Riverside88_Bodymat")
    if not mat or not mat.use_nodes:
        raise RuntimeError("Riverside88_Bodymat not found in carro_01.glb")
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if not bsdf:
        raise RuntimeError("Principled BSDF not found on Riverside88_Bodymat")

    # Apply target matte paint color without breaking existing AO/Specular maps
    bsdf.inputs["Base Color"].default_value = srgb_hex_to_linear_rgba(hex_color)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    # Add mandatory Socket_Passenger_Door_Outside at glTF [1.25, 0.0, -0.10]
    root = bpy.data.objects.get("Car_Root")
    sock = bpy.data.objects.new("Socket_Passenger_Door_Outside", None)
    sock.empty_display_type = "ARROWS"
    sock.empty_display_size = 0.22
    sock.location = g2b(1.25, 0.0, -0.10)
    bpy.context.scene.collection.objects.link(sock)
    if root:
        sock.parent = root
        sock.matrix_parent_inverse = root.matrix_world.inverted()

    total_tris = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=84,
    )
    size_mb = os.path.getsize(out_path) / (1024 * 1024)
    print(f"EXPORTED {out_path} ({size_mb:.2f} MB, {total_tris} polys, color={hex_color})")
    return size_mb, total_tris


def build_baseball_cap_mesh(head_pos_b, cap_mat):
    """Build a stylized PBR baseball cap positioned in Blender Z-up on Johnson's head.
    Johnson faces Blender -Y (glTF +Z)."""
    bm = bmesh.new()

    # 1) Dome / crown (hemisphere shaped gently oval to hug skull)
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=14, radius=0.116)
    del_verts = [v for v in bm.verts if v.co.z < -0.022]
    bmesh.ops.delete(bm, geom=del_verts, context="VERTS")
    for v in bm.verts:
        # Slightly longer front-to-back (Y), slightly narrower side-to-side (X)
        v.co.x *= 0.92
        v.co.y *= 1.12
        v.co.z *= 0.94
        # Slight structured front panel lift
        if v.co.y < -0.04 and v.co.z > 0.01:
            v.co.z += 0.010

    # 2) Top button
    btn_bm = bmesh.new()
    bmesh.ops.create_uvsphere(btn_bm, u_segments=10, v_segments=6, radius=0.013)
    for v in btn_bm.verts:
        v.co.z = v.co.z * 0.45 + 0.110
    for f in btn_bm.faces:
        verts = [bm.verts.new(v.co) for v in f.verts]
        bm.faces.new(verts)
    btn_bm.free()

    # 3) Curved visor / brim extending toward Blender -Y (front = glTF +Z)
    # Smooth elliptical rounded arc at front edge; starts tucked inside dome (-0.068)
    nx, ny = 16, 8
    grid_top = []
    grid_bot = []
    thick = 0.006
    for iy in range(ny):
        ty = iy / (ny - 1)  # 0 = inside brow seam, 1 = rounded tip of visor
        # Elliptical curve narrows & sweeps back naturally at the sides
        width = 0.094 * math.sqrt(max(0.08, 1.0 - 0.62 * (ty ** 2.0)))
        row_t, row_b = [], []
        for ix in range(nx):
            tx = (ix / (nx - 1)) * 2.0 - 1.0  # -1..+1
            x = tx * width
            # Elliptical front contour (round cap bill instead of square corners)
            arc_sweep = (tx * tx) * (0.022 + 0.048 * (ty ** 1.35))
            y = -0.068 - ty * 0.112 + arc_sweep
            # Athletic arch dipping slightly on sides, gentle upward tilt so eyes stay open
            z = 0.004 - (tx * tx) * (0.022 * (0.35 + 0.65 * ty)) + ty * 0.004
            row_t.append(bm.verts.new((x, y, z + thick * 0.5)))
            row_b.append(bm.verts.new((x, y, z - thick * 0.5)))
        grid_top.append(row_t)
        grid_bot.append(row_b)

    for iy in range(ny - 1):
        for ix in range(nx - 1):
            bm.faces.new([grid_top[iy][ix], grid_top[iy][ix + 1], grid_top[iy + 1][ix + 1], grid_top[iy + 1][ix]])
            bm.faces.new([grid_bot[iy][ix], grid_bot[iy + 1][ix], grid_bot[iy + 1][ix + 1], grid_bot[iy][ix + 1]])
    # Side / tip rims of visor
    for ix in range(nx - 1):
        bm.faces.new([grid_top[ny - 1][ix], grid_bot[ny - 1][ix], grid_bot[ny - 1][ix + 1], grid_top[ny - 1][ix + 1]])
    for iy in range(ny - 1):
        bm.faces.new([grid_top[iy][0], grid_top[iy + 1][0], grid_bot[iy + 1][0], grid_bot[iy][0]])
        bm.faces.new([grid_top[iy][nx - 1], grid_bot[iy][nx - 1], grid_bot[iy + 1][nx - 1], grid_top[iy + 1][nx - 1]])

    # Clean box/spherical UV unwrap
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            u = 0.5 + co.x * 3.8
            v = 0.5 + co.y * 3.8 + co.z * 2.2
            loop[uv_layer].uv = (u, v)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Cap_Red_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    # Smooth shading
    for p in mesh.polygons:
        p.use_smooth = True

    obj = bpy.data.objects.new("Cap_Red", mesh)
    obj.data.materials.append(cap_mat)
    # Raise cap +0.048m (0.118 -> 0.166) and tilt back ~6 deg (-X rotation lifts -Y visor)
    obj.location = (head_pos_b.x, head_pos_b.y - 0.052, head_pos_b.z + 0.160)
    obj.rotation_euler = (math.radians(-6.0), 0.0, 0.0)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def build_cliente_bone_vermelho(tmp_dir):
    col_png, nor_png, rgh_png = generate_cap_fabric_textures(tmp_dir)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=JOHNSON_SRC)

    # Remove spare Icosphere if present
    ico = bpy.data.objects.get("Icosphere")
    if ico:
        bpy.data.objects.remove(ico, do_unlink=True)
        print("Removed spare Icosphere from johnson.glb")

    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    if not arm:
        raise RuntimeError("Armature not found in johnson.glb")
    head_bone = arm.data.bones.get("mixamorig:Head")
    if not head_bone:
        raise RuntimeError("mixamorig:Head bone not found in johnson.glb")

    head_world = arm.matrix_world @ head_bone.head_local
    print(f"mixamorig:Head world head={tuple(round(v, 3) for v in head_world)}")

    # Create matte red PBR twill fabric material
    cap_mat = bpy.data.materials.new("Cap_Red_Fabric_Mat")
    cap_mat.use_nodes = True
    nt = cap_mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    im_c = bpy.data.images.load(col_png, check_existing=True)
    im_c.colorspace_settings.name = "sRGB"
    im_c.pack()
    tc = nt.nodes.new("ShaderNodeTexImage")
    tc.image = im_c
    nt.links.new(tc.outputs["Color"], bsdf.inputs["Base Color"])

    im_r = bpy.data.images.load(rgh_png, check_existing=True)
    im_r.colorspace_settings.name = "Non-Color"
    im_r.pack()
    tr = nt.nodes.new("ShaderNodeTexImage")
    tr.image = im_r
    nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])

    im_n = bpy.data.images.load(nor_png, check_existing=True)
    im_n.colorspace_settings.name = "Non-Color"
    im_n.pack()
    tn = nt.nodes.new("ShaderNodeTexImage")
    tn.image = im_n
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = 0.85
    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    cap = build_baseball_cap_mesh(head_world, cap_mat)

    # Skin cap with weight 1.0 to mixamorig:Head on the same Armature
    # (works reliably across both Blender and Three.js SkinnedMesh!)
    bpy.ops.object.select_all(action="DESELECT")
    cap.select_set(True)
    bpy.context.view_layer.objects.active = cap
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    cap.parent = arm
    cap.matrix_parent_inverse = arm.matrix_world.inverted()
    vg = cap.vertex_groups.new(name="mixamorig:Head")
    vg.add([v.index for v in cap.data.vertices], 1.0, "REPLACE")
    mod = cap.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm

    # Render quick Workbench close-up preview of the cap on head
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.render.resolution_x = 640
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = "PNG"
    cam_d = bpy.data.cameras.new("CapCam")
    cam_d.lens = 50.0
    cam_o = bpy.data.objects.new("CapCam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o
    eye = mathutils.Vector((0.48, -0.58, 1.72))
    tgt = mathutils.Vector((0.0, 0.0, 1.62))
    cam_o.location = eye
    cam_o.rotation_euler = (tgt - eye).to_track_quat("-Z", "Y").to_euler()
    preview_path = os.path.join(PREVIEW_DIR, "gate1_preview_cliente_cap.png")
    scene.render.filepath = preview_path
    bpy.ops.render.render(write_still=True)
    print(f"Saved cap preview: {preview_path}")
    bpy.data.objects.remove(cam_o, do_unlink=True)
    bpy.data.cameras.remove(cam_d, do_unlink=True)

    actions = [a.name for a in bpy.data.actions]
    total_tris = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    bpy.ops.export_scene.gltf(
        filepath=CLIENTE_OUT,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_skins=True,
        export_animations=True,
    )
    size_mb = os.path.getsize(CLIENTE_OUT) / (1024 * 1024)
    print(f"EXPORTED {CLIENTE_OUT} ({size_mb:.2f} MB, {total_tris} polys, {len(actions)} actions: {actions})")
    return size_mb, total_tris, actions


def main():
    tmp_dir = tempfile.mkdtemp(prefix="bomba04_cast_")
    export_car_variant(CAR_SILVER_OUT, "#9aa2ab", roughness=0.62, metallic=0.22)
    export_car_variant(CAR_WHITE_OUT, "#d8dce0", roughness=0.68, metallic=0.08)
    build_cliente_bone_vermelho(tmp_dir)


if __name__ == "__main__":
    main()
