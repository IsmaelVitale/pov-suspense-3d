"""
Build assets/sets/posto_vale_interior.glb from assets/sets/posto_vale.glb
WITHOUT modifying posto_vale.glb on disk.

Run headless:
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python tools/blender-build-posto-interior.py
"""
import os
import sys
import math
import tempfile
import subprocess
import bpy
import bmesh
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_SET = os.path.join(ROOT, "assets", "sets", "posto_vale.glb")
OUT_SET = os.path.join(ROOT, "assets", "sets", "posto_vale_interior.glb")
TEX_DIR = os.path.join(ROOT, "assets", "polyhaven_src", "tex")
MOD_DIR = os.path.join(ROOT, "assets", "polyhaven_src", "mod")
PREVIEW_DIR = os.path.join(ROOT, "episodes", "ep01_bomba04", "out")


# Coordinate helpers: glTF Y-up <-> Blender Z-up
# glTF (x, y, z) == Blender (x, -z, y)
# Blender (bx, by, bz) == glTF (bx, bz, -by)
def g2b(x, y, z):
    return mathutils.Vector((x, -z, y))


def b2g(v):
    return (v.x, v.z, -v.y)


def generate_sign_textures(tmp_dir):
    """Generate crisp packed signage & convenience store packaging PNGs via system Python + Pillow."""
    panel_png = os.path.join(tmp_dir, "panel_tranca_alarme.png")
    pump04_png = os.path.join(tmp_dir, "bomba_04_plate.png")
    pump04_disp_png = os.path.join(tmp_dir, "bomba_04_display.png")
    pump03_png = os.path.join(tmp_dir, "bomba_03_plate.png")
    pump03_disp_png = os.path.join(tmp_dir, "bomba_03_display.png")
    caixa_png = os.path.join(tmp_dir, "sign_caixa.png")
    prices_png = os.path.join(tmp_dir, "sign_prices.png")
    monitor_png = os.path.join(tmp_dir, "sign_monitor.png")
    cans_png = os.path.join(tmp_dir, "label_cooler_cans.png")
    snacks_png = os.path.join(tmp_dir, "label_snacks.png")
    stock_png = os.path.join(tmp_dir, "cardboard_stock.png")
    clip_png = os.path.join(tmp_dir, "clipboard_sheet.png")
    script = f"""
import os
from PIL import Image, ImageDraw, ImageFont

def load_font(size):
    for p in [
        r"C:\\Windows\\Fonts\\arialbd.ttf",
        r"C:\\Windows\\Fonts\\seguisb.ttf",
        r"C:\\Windows\\Fonts\\consolab.ttf",
    ]:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def make_pump_plate(out_path, num_str):
    img2 = Image.new("RGB", (512, 512), (206, 198, 180))
    d2 = ImageDraw.Draw(img2)
    d2.rectangle([10, 10, 501, 501], outline=(142, 32, 28), width=18)
    d2.rectangle([38, 38, 473, 473], outline=(36, 34, 32), width=4)
    d2.rectangle([42, 42, 469, 134], fill=(142, 32, 28))
    fb_hdr = load_font(60)
    hdr = "BOMBA"
    hw = d2.textlength(hdr, font=fb_hdr)
    d2.text(((512 - hw) / 2, 56), hdr, fill=(232, 226, 212), font=fb_hdr)
    fb_num = load_font(260)
    nw = d2.textlength(num_str, font=fb_num)
    d2.text(((512 - nw) / 2, 155), num_str, fill=(22, 22, 24), font=fb_num)
    for rx, ry in [(56, 56), (456, 56), (56, 456), (456, 456)]:
        d2.ellipse([rx-9, ry-9, rx+9, ry+9], fill=(82, 78, 72), outline=(42, 40, 36), width=2)
    img2.save(out_path)

def make_pump_display(out_path, total_str, litros_str):
    img3 = Image.new("RGB", (512, 320), (18, 22, 20))
    d3 = ImageDraw.Draw(img3)
    d3.rectangle([8, 8, 503, 311], outline=(72, 76, 74), width=6)
    f_lbl = load_font(24)
    f_dig = load_font(56)
    d3.rectangle([28, 28, 484, 118], fill=(32, 38, 30), outline=(92, 96, 86), width=2)
    d3.text((42, 36), "TOTAL R$", fill=(208, 198, 168), font=f_lbl)
    d3.text((236, 42), total_str, fill=(242, 210, 128), font=f_dig)
    d3.rectangle([28, 134, 484, 224], fill=(32, 38, 30), outline=(92, 96, 86), width=2)
    d3.text((42, 142), "LITROS", fill=(208, 198, 168), font=f_lbl)
    d3.text((262, 148), litros_str, fill=(238, 226, 178), font=f_dig)
    d3.rectangle([28, 240, 484, 294], fill=(24, 28, 24), outline=(72, 76, 68), width=2)
    d3.text((42, 253), "GASOLINA COMUM", fill=(182, 174, 152), font=load_font(20))
    d3.text((346, 250), "5.91/L", fill=(232, 204, 132), font=load_font(26))
    img3.save(out_path)

# 1) Panel TRANCA / ALARME (512x256)
img = Image.new("RGB", (512, 256), (26, 29, 33))
d = ImageDraw.Draw(img)
d.rectangle([6, 6, 505, 249], outline=(180, 184, 188), width=5)
d.rectangle([16, 16, 495, 239], outline=(78, 84, 90), width=2)
for x in range(-40, 560, 48):
    d.polygon([(x, 224), (x+24, 224), (x+8, 240), (x-16, 240)], fill=(195, 148, 24))
f_big = load_font(44)
f_sm = load_font(26)
title = "TRANCA / ALARME"
tw = d.textlength(title, font=f_big)
d.text(((512 - tw) / 2, 34), title, fill=(236, 238, 240), font=f_big)
d.line([48, 96, 464, 96], fill=(140, 145, 150), width=2)
l1 = "TRANCAR"
l2 = "ALARME"
w1 = d.textlength(l1, font=f_sm)
w2 = d.textlength(l2, font=f_sm)
d.text((135 - w1 / 2, 128), l1, fill=(110, 185, 245), font=f_sm)
d.text((375 - w2 / 2, 128), l2, fill=(245, 92, 92), font=f_sm)
d.text((100, 166), "PORTA", fill=(185, 189, 194), font=load_font(20))
d.text((334, 166), "EMERG.", fill=(185, 189, 194), font=load_font(20))
img.save(r"{panel_png}")

# 2) Pump 04 & Pump 03 Plates + Displays
make_pump_plate(r"{pump04_png}", "04")
make_pump_display(r"{pump04_disp_png}", "142.80", "24.16")
make_pump_plate(r"{pump03_png}", "03")
make_pump_display(r"{pump03_disp_png}", "86.40", "14.62")

# 3) Hanging CAIXA sign (512x192)
im_cx = Image.new("RGB", (512, 192), (24, 28, 34))
dc = ImageDraw.Draw(im_cx)
dc.rectangle([8, 8, 503, 183], outline=(212, 168, 42), width=8)
fc = load_font(86)
tx = "CAIXA"
dc.text(((512 - dc.textlength(tx, font=fc)) / 2, 46), tx, fill=(238, 224, 186), font=fc)
im_cx.save(r"{caixa_png}")

# 4) Price table poster (512x512)
im_pr = Image.new("RGB", (512, 512), (28, 32, 30))
dp = ImageDraw.Draw(im_pr)
dp.rectangle([12, 12, 499, 499], outline=(196, 186, 162), width=6)
dp.rectangle([28, 28, 483, 112], fill=(134, 34, 28))
fh = load_font(44)
dp.text(((512 - dp.textlength("CONVENIENCIA", font=fh)) / 2, 46), "CONVENIENCIA", fill=(238, 232, 214), font=fh)
fi = load_font(30)
rows = [
    ("CAFE PASSADO", "R$ 4,50"),
    ("REFRIGERANTE", "R$ 6,50"),
    ("AGUA 500ML", "R$ 4,00"),
    ("ENERGETICO", "R$ 10,00"),
    ("SALGADINHO", "R$ 7,50"),
    ("CHOCOLATE", "R$ 5,50"),
]
y0 = 148
for lbl, pr in rows:
    dp.text((44, y0), lbl, fill=(224, 220, 206), font=fi)
    dp.text((342, y0), pr, fill=(236, 204, 112), font=fi)
    dp.line([40, y0 + 42, 472, y0 + 42], fill=(72, 76, 70), width=2)
    y0 += 56
im_pr.save(r"{prices_png}")

# 5) Security warning poster (512x320)
im_m = Image.new("RGB", (512, 320), (222, 214, 194))
dm = ImageDraw.Draw(im_m)
dm.rectangle([10, 10, 501, 309], outline=(156, 32, 28), width=14)
dm.rectangle([30, 30, 481, 106], fill=(156, 32, 28))
fa = load_font(48)
dm.text(((512 - dm.textlength("AVISO", font=fa)) / 2, 42), "AVISO", fill=(242, 238, 226), font=fa)
fb = load_font(36)
for idx, line in enumerate(["AREA MONITORADA", "POR CAMERAS", "24 HORAS"]):
    dm.text(((512 - dm.textlength(line, font=fb)) / 2, 134 + idx * 52), line, fill=(26, 28, 30), font=fb)
im_m.save(r"{monitor_png}")

# 6) Beverage cans/bottles label atlas (512x256 - 4 colorful stripes)
im_can = Image.new("RGB", (512, 256), (140, 32, 30))
dn = ImageDraw.Draw(im_can)
colors = [((148, 30, 28), "COLA"), ((32, 112, 54), "CITRUS"), ((28, 72, 136), "AGUA"), ((164, 112, 26), "CHA")]
for i, (col, nm) in enumerate(colors):
    x0 = i * 128
    dn.rectangle([x0, 0, x0 + 128, 256], fill=col)
    dn.rectangle([x0, 88, x0 + 128, 168], fill=(228, 224, 212))
    fl = load_font(22)
    dn.text((x0 + (128 - dn.textlength(nm, font=fl)) / 2, 116), nm, fill=(22, 22, 24), font=fl)
im_can.save(r"{cans_png}")

# 7) Snack box / chips label atlas (512x256)
im_sn = Image.new("RGB", (512, 256), (186, 132, 34))
ds = ImageDraw.Draw(im_sn)
scols = [((196, 146, 36), "CHIPS"), ((168, 52, 32), "PIZZA"), ((44, 96, 148), "DOCE"), ((58, 128, 56), "GOMA")]
for i, (col, nm) in enumerate(scols):
    x0 = i * 128
    ds.rectangle([x0, 0, x0 + 128, 256], fill=col)
    ds.rectangle([x0 + 8, 24, x0 + 120, 120], fill=(236, 228, 206))
    fl = load_font(22)
    ds.text((x0 + (128 - ds.textlength(nm, font=fl)) / 2, 58), nm, fill=(28, 24, 22), font=fl)
    ds.rectangle([x0 + 12, 152, x0 + 116, 232], fill=(38, 34, 30))
im_sn.save(r"{snacks_png}")

# 8) Cardboard stock box texture (512x512)
im_st = Image.new("RGB", (512, 512), (126, 98, 66))
dt = ImageDraw.Draw(im_st)
for y in range(0, 512, 8):
    dt.line([0, y, 512, y], fill=(116, 88, 58), width=2)
dt.rectangle([0, 220, 512, 286], fill=(166, 146, 108))  # packing tape
dt.rectangle([42, 48, 470, 182], outline=(38, 32, 26), width=5)
fs = load_font(44)
dt.text((88, 72), "ESTOQUE", fill=(38, 32, 26), font=fs)
dt.text((84, 124), "BEBIDAS", fill=(38, 32, 26), font=load_font(34))
dt.rectangle([42, 340, 220, 440], fill=(214, 208, 194), outline=(42, 38, 34), width=3)
dt.text((62, 376), "FRAGIL", fill=(148, 34, 28), font=load_font(30))
im_st.save(r"{stock_png}")

# 9) Counter clipboard checklist (256x384)
im_cl = Image.new("RGB", (256, 384), (218, 212, 196))
dl = ImageDraw.Draw(im_cl)
dl.rectangle([16, 24, 240, 74], fill=(42, 48, 54))
dl.text((28, 36), "TURNO NOITE", fill=(232, 232, 224), font=load_font(26))
fcl = load_font(18)
for idx, line in enumerate(["[x] BOMBA 03 OK", "[!] BOMBA 04 CFTV", "[x] CAIXA R$ 340", "[ ] TRANCAR 03:00", "[ ] CONFERIR EST."]):
    y = 104 + idx * 44
    dl.text((26, y), line, fill=(32, 34, 38), font=fcl)
    dl.line([24, y + 30, 232, y + 30], fill=(156, 152, 140), width=1)
im_cl.save(r"{clip_png}")

print("SIGN_TEXTURES_OK")
"""
    res = subprocess.run(["python", "-c", script], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Failed to generate signage textures: {res.stderr}")
    print(res.stdout.strip())
    return {
        "panel": panel_png,
        "pump04": pump04_png,
        "pump04_disp": pump04_disp_png,
        "pump03": pump03_png,
        "pump03_disp": pump03_disp_png,
        "caixa": caixa_png,
        "prices": prices_png,
        "monitor": monitor_png,
        "cans": cans_png,
        "snacks": snacks_png,
        "stock": stock_png,
        "clip": clip_png,
    }


def make_pbr_material(name, tex_folder, uv_scale=(1.0, 1.0), rough_mult=1.0, tint=None):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (250, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-800, 0)
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.location = (-600, 0)
    mapping.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    folder = os.path.join(TEX_DIR, tex_folder)
    diff_path = os.path.join(folder, "Diffuse.jpg")
    nor_path = os.path.join(folder, "nor_gl.jpg")
    rough_path = os.path.join(folder, "Rough.jpg")

    if os.path.exists(diff_path):
        im_d = bpy.data.images.load(diff_path, check_existing=True)
        im_d.colorspace_settings.name = "sRGB"
        t_d = nt.nodes.new("ShaderNodeTexImage")
        t_d.location = (-300, 220)
        t_d.image = im_d
        nt.links.new(mapping.outputs["Vector"], t_d.inputs["Vector"])
        if tint is not None:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs[7].default_value = (tint[0], tint[1], tint[2], 1.0)
            mix.location = (-10, 220)
            nt.links.new(t_d.outputs["Color"], mix.inputs[6])
            nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
        else:
            nt.links.new(t_d.outputs["Color"], bsdf.inputs["Base Color"])

    if os.path.exists(rough_path):
        im_r = bpy.data.images.load(rough_path, check_existing=True)
        im_r.colorspace_settings.name = "Non-Color"
        t_r = nt.nodes.new("ShaderNodeTexImage")
        t_r.location = (-300, -40)
        t_r.image = im_r
        nt.links.new(mapping.outputs["Vector"], t_r.inputs["Vector"])
        if abs(rough_mult - 1.0) > 0.01:
            math_n = nt.nodes.new("ShaderNodeMath")
            math_n.operation = "MULTIPLY"
            math_n.use_clamp = True
            math_n.inputs[1].default_value = rough_mult
            math_n.location = (-20, -40)
            nt.links.new(t_r.outputs["Color"], math_n.inputs[0])
            nt.links.new(math_n.outputs["Value"], bsdf.inputs["Roughness"])
        else:
            nt.links.new(t_r.outputs["Color"], bsdf.inputs["Roughness"])

    if os.path.exists(nor_path):
        im_n = bpy.data.images.load(nor_path, check_existing=True)
        im_n.colorspace_settings.name = "Non-Color"
        t_n = nt.nodes.new("ShaderNodeTexImage")
        t_n.location = (-300, -320)
        t_n.image = im_n
        nt.links.new(mapping.outputs["Vector"], t_n.inputs["Vector"])
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.location = (-10, -320)
        nmap.inputs["Strength"].default_value = 0.85
        nt.links.new(t_n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def make_image_sign_material(name, img_path, roughness=0.55, metallic=0.12, emission=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    im = bpy.data.images.load(img_path, check_existing=True)
    im.colorspace_settings.name = "sRGB"
    im.pack()
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = im
    tex.extension = "CLIP"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission > 0.0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission
    return mat


def make_glass_material(name="Store_Glass_Transparent", alpha=0.12, roughness=0.14):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    mat.diffuse_color = (0.76, 0.87, 0.90, alpha)
    if hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.76, 0.87, 0.90, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Alpha"].default_value = alpha
    return mat


def make_emissive_material(name, color, strength=4.0, roughness=0.35):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.diffuse_color = (*color, 1.0)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Emission Color"].default_value = (*color, 1.0)
    bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def make_textured_metal(name, tint=(0.55, 0.57, 0.60), metallic=0.82, rough_mult=0.58, tex_folder="gravel_concrete_04"):
    mat = make_pbr_material(name, tex_folder, uv_scale=(2.0, 2.0), rough_mult=rough_mult, tint=tint)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Metallic"].default_value = metallic
    return mat


def add_beveled_box_gltf(name, g_min, g_max, mat, bevel_width=0.02, segments=2, uv_tile=1.4, parent=None):
    """Create a chamfered/beveled box in glTF Y-up coordinates with world-scaled box UVs."""
    b0 = g2b(g_min[0], g_min[1], g_min[2])
    b1 = g2b(g_max[0], g_max[1], g_max[2])
    mn = mathutils.Vector((min(b0.x, b1.x), min(b0.y, b1.y), min(b0.z, b1.z)))
    mx = mathutils.Vector((max(b0.x, b1.x), max(b0.y, b1.y), max(b0.z, b1.z)))
    center = (mn + mx) * 0.5
    size = mx - mn

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size.x
        v.co.y *= size.y
        v.co.z *= size.z
    if bevel_width > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.normal_update()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co + center
            if abs(n.z) > 0.7:
                loop[uv_layer].uv = (co.x * uv_tile, co.y * uv_tile)
            elif abs(n.x) > 0.7:
                loop[uv_layer].uv = (co.y * uv_tile, co.z * uv_tile)
            else:
                loop[uv_layer].uv = (co.x * uv_tile, co.z * uv_tile)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = center
    if mat:
        obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    if parent:
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def add_box_uv_gltf(name, g_min, g_max, mat, uv_tile=1.0, parent=None):
    """Create a box in world coordinates specified in glTF Y-up [g_min, g_max] with world-scaled box UVs."""
    b0 = g2b(g_min[0], g_min[1], g_min[2])
    b1 = g2b(g_max[0], g_max[1], g_max[2])
    mn = mathutils.Vector((min(b0.x, b1.x), min(b0.y, b1.y), min(b0.z, b1.z)))
    mx = mathutils.Vector((max(b0.x, b1.x), max(b0.y, b1.y), max(b0.z, b1.z)))
    center = (mn + mx) * 0.5
    size = mx - mn

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size.x
        v.co.y *= size.y
        v.co.z *= size.z
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co + center
            if abs(n.z) > 0.7:
                loop[uv_layer].uv = (co.x * uv_tile, co.y * uv_tile)
            elif abs(n.x) > 0.7:
                loop[uv_layer].uv = (co.y * uv_tile, co.z * uv_tile)
            else:
                loop[uv_layer].uv = (co.x * uv_tile, co.z * uv_tile)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = center
    if mat:
        obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    if parent:
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def add_quad_uv(name, g_center, width, height, normal_axis, mat):
    """Create a vertical planar quad with clean [0..1] UVs facing normal_axis ('+X', '-X', '+Z', '-Z')."""
    bm = bmesh.new()
    hw, hh = width * 0.5, height * 0.5
    if normal_axis == "+X":
        coords = [(0, -hw, -hh), (0, hw, -hh), (0, hw, hh), (0, -hw, hh)]
        uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
    elif normal_axis == "-X":
        coords = [(0, hw, -hh), (0, -hw, -hh), (0, -hw, hh), (0, hw, hh)]
        uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
    elif normal_axis == "+Z":
        # glTF +Z -> Blender -Y
        coords = [(-hw, 0, -hh), (hw, 0, -hh), (hw, 0, hh), (-hw, 0, hh)]
        uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
    else:  # -Z -> Blender +Y
        coords = [(hw, 0, -hh), (-hw, 0, -hh), (-hw, 0, hh), (hw, 0, hh)]
        uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]

    verts = [bm.verts.new(c) for c in coords]
    face = bm.faces.new(verts)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = g2b(*g_center)
    if mat:
        obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def add_empty(name, g_pos, size=0.18):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "ARROWS"
    e.empty_display_size = size
    e.location = g2b(*g_pos)
    bpy.context.scene.collection.objects.link(e)
    return e


def import_polyhaven_prop(mod_name, g_pos, yaw_deg=0.0, scale=1.0, keep_only=None, rename_prefix=None, ground_align=True, match_base=False):
    """Import a Poly Haven 1k glTF model, optionally keeping only named object(s),
    grounding its bottom at g_pos[1], placing at g_pos (glTF Y-up) with yaw_deg around up axis."""
    gltf_path = os.path.join(MOD_DIR, mod_name, f"{mod_name}_1k.gltf")
    if not os.path.exists(gltf_path):
        raise FileNotFoundError(f"Missing Poly Haven model: {gltf_path}")

    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=gltf_path)
    added = [o for o in bpy.data.objects if o not in before]

    kept = []
    for o in added:
        base_name = o.name.split(".")[0]
        if keep_only is not None and o.name not in keep_only and not (match_base and base_name in keep_only):
            bpy.data.objects.remove(o, do_unlink=True)
            continue
        kept.append(o)

    meshes = [o for o in kept if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No meshes kept from {mod_name} (keep_only={keep_only})")

    # Compute local bounds across kept meshes in world space
    parent = bpy.data.objects.new(rename_prefix or f"Prop_{mod_name}", None)
    bpy.context.scene.collection.objects.link(parent)
    for o in kept:
        if o.parent is None:
            o.parent = parent
    bpy.context.view_layer.update()

    # Scale first
    parent.scale = (scale, scale, scale)
    bpy.context.view_layer.update()

    # Ground alignment using bounding box in Blender world space
    xs, ys, zs = [], [], []
    for m in meshes:
        for c in m.bound_box:
            v = m.matrix_world @ mathutils.Vector(c)
            xs.append(v.x)
            ys.append(v.y)
            zs.append(v.z)
    cx = (min(xs) + max(xs)) * 0.5
    cy = (min(ys) + max(ys)) * 0.5
    z_ref = min(zs) if ground_align else (min(zs) + max(zs)) * 0.5

    target_b = g2b(*g_pos)
    parent.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
    bpy.context.view_layer.update()

    # Recompute offset after rotation
    xs, ys, zs = [], [], []
    for m in meshes:
        for c in m.bound_box:
            v = m.matrix_world @ mathutils.Vector(c)
            xs.append(v.x)
            ys.append(v.y)
            zs.append(v.z)
    cx = (min(xs) + max(xs)) * 0.5
    cy = (min(ys) + max(ys)) * 0.5
    z_ref = min(zs) if ground_align else (min(zs) + max(zs)) * 0.5
    parent.location += mathutils.Vector((target_b.x - cx, target_b.y - cy, target_b.z - z_ref))
    bpy.context.view_layer.update()

    # Disconnect any Displacement links and ensure matte roughness floor
    for m in meshes:
        for mat in m.data.materials:
            if not mat or not mat.use_nodes:
                continue
            nt = mat.node_tree
            for n in nt.nodes:
                if n.type == "OUTPUT_MATERIAL":
                    disp = n.inputs.get("Displacement")
                    if disp and disp.is_linked:
                        for lk in list(disp.links):
                            nt.links.remove(lk)

    return parent, meshes


def make_window_glass_transparent(obj_name, glass_mat, frame_mat=None):
    obj = bpy.data.objects.get(obj_name)
    if not obj or obj.type != "MESH":
        print(f"WARN: window object not found: {obj_name}")
        return 0
    if glass_mat.name not in [m.name for m in obj.data.materials if m]:
        obj.data.materials.append(glass_mat)
    glass_slot = [i for i, m in enumerate(obj.data.materials) if m and m.name == glass_mat.name][0]
    frame_slot = None
    if frame_mat is not None:
        if frame_mat.name not in [m.name for m in obj.data.materials if m]:
            obj.data.materials.append(frame_mat)
        frame_slot = [i for i, m in enumerate(obj.data.materials) if m and m.name == frame_mat.name][0]
    mw3 = obj.matrix_world.to_3x3()
    converted = 0
    framed = 0
    for p in obj.data.polygons:
        n = (mw3 @ p.normal).normalized()
        # Any front/back-facing pane or curved edge facing the view becomes clean transparent glass
        # so zero opaque black curved/oval bevels obstruct Bomba 04.
        if abs(n.x) > 0.35:
            p.material_index = glass_slot
            converted += 1
        elif frame_slot is not None:
            p.material_index = frame_slot
            framed += 1
    print(f"Window {obj_name}: glass={converted}, metal_frame={framed}, total={len(obj.data.polygons)}")
    return converted


def add_oriented_box_gltf(name, g_center, size_xyz, yaw_rad, mat, bevel_width=0.008, segments=1, uv_tile=1.6, parent=None):
    """Create a box in glTF Y-up coordinates centered at g_center, rotated around vertical Y axis by yaw_rad."""
    sx, sy, sz = size_xyz
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        # glTF (x,y,z) -> Blender (x,-z,y)
        v.co.x *= sx
        v.co.y *= sz
        v.co.z *= sy
    if bevel_width > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.normal_update()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co
            if abs(n.z) > 0.7:
                loop[uv_layer].uv = (co.x * uv_tile, co.y * uv_tile)
            elif abs(n.x) > 0.7:
                loop[uv_layer].uv = (co.y * uv_tile, co.z * uv_tile)
            else:
                loop[uv_layer].uv = (co.x * uv_tile, co.z * uv_tile)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = g2b(*g_center)
    obj.rotation_euler = (0.0, 0.0, yaw_rad)
    if mat:
        obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    if parent:
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def build_storefront_windows(mat_glass, mat_frame, mat_alu):
    """Remove the bowed/octagonal original window meshes and replace them with
    clean rectangular dark aluminum storefront frames that completely cover
    the chamfered wall cutouts, paired with subtle double-sided translucent glass."""
    removed = []
    for nm in ("facadeWindows_DoorsWindows_0", "facadeWindows.001_DoorsWindows_0"):
        old = bpy.data.objects.get(nm)
        if old:
            bpy.data.objects.remove(old, do_unlink=True)
            removed.append(nm)
    print(f"Removed bowed window meshes: {removed}")

    # Shared frame depth spanning cleanly across concrete wall X=[13.173..13.268]
    x0, x1 = 13.135, 13.305
    gx0, gx1 = 13.214, 13.226
    y_bot, y_bot_in = 0.91, 1.00
    y_top_in, y_top = 2.01, 2.10
    # Slight trim lip for realistic storefront aluminum profile
    tx0, tx1 = 13.190, 13.250

    # --- 1) SOUTH (RIGHT) STOREFRONT WINDOW: Z in [0.00..3.26] ---
    add_beveled_box_gltf("StoreWin_S_Sill", (x0, y_bot, -0.01), (x1, y_bot_in, 3.27), mat_frame, bevel_width=0.008)
    add_beveled_box_gltf("StoreWin_S_Head", (x0, y_top_in, -0.01), (x1, y_top, 3.27), mat_frame, bevel_width=0.008)
    # Wide jambs cover the bowed/octagonal corners at Z=0.01..0.18 and Z=3.12..3.24
    add_beveled_box_gltf("StoreWin_S_Jamb_Door", (x0, y_bot, -0.01), (x1, y_top, 0.22), mat_frame, bevel_width=0.008)
    add_beveled_box_gltf("StoreWin_S_Jamb_End", (x0, y_bot, 3.07), (x1, y_top, 3.27), mat_frame, bevel_width=0.008)
    add_beveled_box_gltf("StoreWin_S_Mullion", (13.175, y_bot_in, 1.60), (13.265, y_top_in, 1.68), mat_frame, bevel_width=0.006)
    # Inner aluminum glazing beads
    add_box_uv_gltf("StoreWin_S_Bead_Bot", (tx0, y_bot_in, 0.22), (tx1, y_bot_in + 0.025, 3.07), mat_alu, uv_tile=2.0)
    add_box_uv_gltf("StoreWin_S_Bead_Top", (tx0, y_top_in - 0.025, 0.22), (tx1, y_top_in, 3.07), mat_alu, uv_tile=2.0)
    # Clean translucent glass panes (double-sided)
    add_box_uv_gltf("StoreWin_S_Glass_A", (gx0, y_bot_in + 0.02, 0.22), (gx1, y_top_in - 0.02, 1.60), mat_glass, uv_tile=0.5)
    add_box_uv_gltf("StoreWin_S_Glass_B", (gx0, y_bot_in + 0.02, 1.68), (gx1, y_top_in - 0.02, 3.07), mat_glass, uv_tile=0.5)

    # --- 2) NORTH (LEFT) STOREFRONT WINDOW, STRAIGHT SECTION: Z in [-4.30..-0.99] ---
    add_beveled_box_gltf("StoreWin_N_Sill", (x0, y_bot, -4.34), (x1, y_bot_in, -0.98), mat_frame, bevel_width=0.008)
    add_beveled_box_gltf("StoreWin_N_Head", (x0, y_top_in, -4.34), (x1, y_top, -0.98), mat_frame, bevel_width=0.008)
    # Wide jamb next to door covers bowed corner Z=-1.18..-1.01
    add_beveled_box_gltf("StoreWin_N_Jamb_Door", (x0, y_bot, -1.22), (x1, y_top, -0.98), mat_frame, bevel_width=0.008)
    add_beveled_box_gltf("StoreWin_N_Jamb_Bend", (x0, y_bot, -4.36), (x1, y_top, -4.20), mat_frame, bevel_width=0.008)
    add_beveled_box_gltf("StoreWin_N_Mullion", (13.175, y_bot_in, -2.75), (13.265, y_top_in, -2.67), mat_frame, bevel_width=0.006)
    # Inner aluminum glazing beads
    add_box_uv_gltf("StoreWin_N_Bead_Bot", (tx0, y_bot_in, -4.20), (tx1, y_bot_in + 0.025, -1.22), mat_alu, uv_tile=2.0)
    add_box_uv_gltf("StoreWin_N_Bead_Top", (tx0, y_top_in - 0.025, -4.20), (tx1, y_top_in, -1.22), mat_alu, uv_tile=2.0)
    # Clean translucent glass panes
    add_box_uv_gltf("StoreWin_N_Glass_A", (gx0, y_bot_in + 0.02, -4.20), (gx1, y_top_in - 0.02, -2.75), mat_glass, uv_tile=0.5)
    add_box_uv_gltf("StoreWin_N_Glass_B", (gx0, y_bot_in + 0.02, -2.67), (gx1, y_top_in - 0.02, -1.22), mat_glass, uv_tile=0.5)

    # --- 3) NORTH ANGLED BAY WINDOW: from (13.22, -4.28) to (12.53, -5.94) ---
    p0 = g2b(13.22, 1.50, -4.28)
    p1 = g2b(12.53, 1.50, -5.94)
    diff = p1 - p0
    length = diff.xy.length
    mid = (p0 + p1) * 0.5
    yaw = math.atan2(diff.y, diff.x) - math.pi * 0.5  # align local +Z_gltf (Blender -Y) or local X thickness
    # Use angle so local sz (Blender Y) runs along bay vector
    bay_yaw = math.atan2(diff.y, diff.x) + math.pi * 0.5
    g_mid_x, g_mid_y, g_mid_z = b2g(mid)
    depth = 0.175
    add_oriented_box_gltf("StoreWin_Bay_Sill", (g_mid_x, (y_bot + y_bot_in) * 0.5, g_mid_z), (depth, y_bot_in - y_bot, length + 0.12), bay_yaw, mat_frame, bevel_width=0.008)
    add_oriented_box_gltf("StoreWin_Bay_Head", (g_mid_x, (y_top_in + y_top) * 0.5, g_mid_z), (depth, y_top - y_top_in, length + 0.12), bay_yaw, mat_frame, bevel_width=0.008)
    # Outer jamb covers bowed north bay corner near P1
    j_end = p0 + (p1 - p0) * 0.94
    ge = b2g(j_end)
    add_oriented_box_gltf("StoreWin_Bay_Jamb_End", (ge[0], (y_bot + y_top) * 0.5, ge[2]), (depth, y_top - y_bot, 0.28), bay_yaw, mat_frame, bevel_width=0.008)
    # Bay inner glazing beads
    add_oriented_box_gltf("StoreWin_Bay_Bead_Bot", (g_mid_x, y_bot_in + 0.012, g_mid_z), (0.06, 0.025, length - 0.18), bay_yaw, mat_alu, bevel_width=0.0)
    add_oriented_box_gltf("StoreWin_Bay_Bead_Top", (g_mid_x, y_top_in - 0.012, g_mid_z), (0.06, 0.025, length - 0.18), bay_yaw, mat_alu, bevel_width=0.0)
    # Bay glass pane
    add_oriented_box_gltf("StoreWin_Bay_Glass", (g_mid_x, (y_bot_in + y_top_in) * 0.5, g_mid_z), (0.012, (y_top_in - y_bot_in) - 0.04, length - 0.18), bay_yaw, mat_glass, bevel_width=0.0)
    print(f"Built clean rectangular storefront frames (South, North straight, North angled bay len={length:.2f}m)")


def build_gas_pump(root_name, prefix, cx, base_y, cz, remove_names, pump_plate_png, pump_disp_png, shared_mats):
    """Remove a primitive red/white-globe pump and build a realistic chamfered PBR
    gas pump with nozzle, curved hose, subtle backlit display, and integrated plate."""
    removed = []
    for name in remove_names:
        old = bpy.data.objects.get(name)
        if old:
            bpy.data.objects.remove(old, do_unlink=True)
            removed.append(name)
    print(f"Removed old {root_name} meshes: {removed}")

    mat_red, mat_dark, mat_chrome, mat_hose = shared_mats
    mat_disp = make_image_sign_material(f"{prefix}_Display_Mat", pump_disp_png, roughness=0.22, metallic=0.05, emission=0.52)
    mat_plate = make_image_sign_material(f"Sign_{prefix}_Mat", pump_plate_png, roughness=0.50, metallic=0.18, emission=0.16)

    root = bpy.data.objects.new(root_name, None)
    root.location = g2b(cx, base_y, cz)
    bpy.context.scene.collection.objects.link(root)
    bpy.context.view_layer.update()

    add_beveled_box_gltf(f"{prefix}_Base", (cx - 0.23, base_y, cz - 0.32), (cx + 0.23, base_y + 0.14, cz + 0.32), mat_dark, bevel_width=0.018, parent=root)
    add_beveled_box_gltf(f"{prefix}_Plinth_Ring", (cx - 0.20, base_y + 0.14, cz - 0.28), (cx + 0.20, base_y + 0.20, cz + 0.28), mat_chrome, bevel_width=0.008, parent=root)
    add_beveled_box_gltf(f"{prefix}_Body", (cx - 0.19, base_y + 0.20, cz - 0.26), (cx + 0.19, base_y + 1.38, cz + 0.26), mat_red, bevel_width=0.026, segments=2, parent=root)
    for sx in (-0.192, 0.192):
        for sz in (-0.235, 0.235):
            add_box_uv_gltf(f"{prefix}_Trim_{sx:.2f}_{sz:.2f}", (cx + sx - 0.014, base_y + 0.22, cz + sz - 0.018), (cx + sx + 0.014, base_y + 1.36, cz + sz + 0.018), mat_dark, uv_tile=2.0, parent=root)

    add_beveled_box_gltf(f"{prefix}_Display_Bezel_E", (cx + 0.175, base_y + 0.90, cz - 0.20), (cx + 0.206, base_y + 1.24, cz + 0.20), mat_dark, bevel_width=0.010, parent=root)
    add_beveled_box_gltf(f"{prefix}_Display_Bezel_W", (cx - 0.206, base_y + 0.90, cz - 0.20), (cx - 0.175, base_y + 1.24, cz + 0.20), mat_dark, bevel_width=0.010, parent=root)
    q_e = add_quad_uv(f"{prefix}_Display_E", (cx + 0.208, base_y + 1.07, cz), 0.34, 0.24, "+X", mat_disp)
    q_e.parent = root
    q_e.matrix_parent_inverse = root.matrix_world.inverted()
    q_w = add_quad_uv(f"{prefix}_Display_W", (cx - 0.208, base_y + 1.07, cz), 0.34, 0.24, "-X", mat_disp)
    q_w.parent = root
    q_w.matrix_parent_inverse = root.matrix_world.inverted()

    add_beveled_box_gltf(f"{prefix}_Panel_E", (cx + 0.184, base_y + 0.28, cz - 0.19), (cx + 0.202, base_y + 0.78, cz + 0.19), mat_dark, bevel_width=0.008, parent=root)
    add_beveled_box_gltf(f"{prefix}_Panel_W", (cx - 0.202, base_y + 0.28, cz - 0.19), (cx - 0.184, base_y + 0.78, cz + 0.19), mat_dark, bevel_width=0.008, parent=root)

    add_beveled_box_gltf(f"{prefix}_Cap", (cx - 0.24, base_y + 1.38, cz - 0.32), (cx + 0.24, base_y + 1.50, cz + 0.32), mat_dark, bevel_width=0.022, segments=2, parent=root)
    add_beveled_box_gltf(f"{prefix}_Cap_Crown", (cx - 0.18, base_y + 1.50, cz - 0.25), (cx + 0.18, base_y + 1.55, cz + 0.25), mat_red, bevel_width=0.015, segments=2, parent=root)

    add_box_uv_gltf(f"{prefix}_Sign_Post_L", (cx - 0.02, base_y + 1.54, cz - 0.13), (cx + 0.02, base_y + 1.66, cz - 0.09), mat_dark, uv_tile=2.0, parent=root)
    add_box_uv_gltf(f"{prefix}_Sign_Post_R", (cx - 0.02, base_y + 1.54, cz + 0.09), (cx + 0.02, base_y + 1.66, cz + 0.13), mat_dark, uv_tile=2.0, parent=root)
    add_beveled_box_gltf(f"Sign_{prefix}_Backing", (cx - 0.024, base_y + 1.64, cz - 0.23), (cx + 0.024, base_y + 2.10, cz + 0.23), mat_dark, bevel_width=0.008, parent=root)
    s_e = add_quad_uv(f"Sign_{prefix}_East", (cx + 0.027, base_y + 1.87, cz), 0.43, 0.43, "+X", mat_plate)
    s_e.parent = root
    s_e.matrix_parent_inverse = root.matrix_world.inverted()
    s_w = add_quad_uv(f"Sign_{prefix}_West", (cx - 0.027, base_y + 1.87, cz), 0.43, 0.43, "-X", mat_plate)
    s_w.parent = root
    s_w.matrix_parent_inverse = root.matrix_world.inverted()

    add_beveled_box_gltf(f"{prefix}_Holster_Bay", (cx - 0.10, base_y + 0.62, cz + 0.245), (cx + 0.10, base_y + 1.18, cz + 0.295), mat_dark, bevel_width=0.009, parent=root)
    add_beveled_box_gltf(f"{prefix}_Nozzle_Body", (cx - 0.032, base_y + 0.80, cz + 0.295), (cx + 0.032, base_y + 1.00, cz + 0.355), mat_dark, bevel_width=0.008, parent=root)
    add_beveled_box_gltf(f"{prefix}_Nozzle_Handle", (cx - 0.022, base_y + 0.68, cz + 0.320), (cx + 0.022, base_y + 0.86, cz + 0.375), mat_chrome, bevel_width=0.005, parent=root)
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.015, depth=0.18, location=g2b(cx, base_y + 1.06, cz + 0.312))
    spout = bpy.context.active_object
    spout.name = f"{prefix}_Nozzle_Spout"
    spout.rotation_euler = (math.radians(-22.0), 0.0, 0.0)
    spout.data.materials.append(mat_chrome)
    spout.parent = root
    spout.matrix_parent_inverse = root.matrix_world.inverted()

    curve_data = bpy.data.curves.new(f"{prefix}_Hose_Curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = 0.017
    curve_data.bevel_resolution = 5
    curve_data.resolution_u = 14
    spline = curve_data.splines.new("BEZIER")
    pts_g = [
        (cx, base_y + 1.32, cz + 0.26),
        (cx + 0.02, base_y + 1.24, cz + 0.42),
        (cx + 0.04, base_y + 0.56, cz + 0.47),
        (cx + 0.01, base_y + 0.34, cz + 0.40),
        (cx, base_y + 0.68, cz + 0.35),
    ]
    spline.bezier_points.add(len(pts_g) - 1)
    for idx, pt in enumerate(pts_g):
        bp = spline.bezier_points[idx]
        bp.co = g2b(*pt)
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    hose_obj = bpy.data.objects.new(f"{prefix}_Hose", curve_data)
    hose_obj.data.materials.append(mat_hose)
    bpy.context.scene.collection.objects.link(hose_obj)
    bpy.ops.object.select_all(action="DESELECT")
    hose_obj.select_set(True)
    bpy.context.view_layer.objects.active = hose_obj
    bpy.ops.object.convert(target="MESH")
    hose_obj.parent = root
    hose_obj.matrix_parent_inverse = root.matrix_world.inverted()
    bpy.context.view_layer.update()
    print(f"Built realistic chamfered PBR {root_name} at glTF ({cx:.2f}, {base_y:.2f}, {cz:.2f})")
    return root


def resize_images_for_budget(max_hero=1024, max_prop=512):
    hero_keywords = ("asphalt", "grass", "concrete", "floor_tiles", "plastered", "oldbare", "detailroof", "doorswindows", "gassign", "dispenser", "weathered", "panel_tranca", "bomba_04", "bomba04", "bomba_03", "bomba03", "sign_", "label_", "cardboard_", "clipboard_")
    resized = 0
    for im in bpy.data.images:
        if im.source != "FILE" or im.size[0] == 0 or im.size[1] == 0:
            continue
        low = im.name.lower()
        limit = max_hero if any(k in low for k in hero_keywords) else max_prop
        w, h = im.size[0], im.size[1]
        if max(w, h) > limit:
            scale = limit / float(max(w, h))
            nw = max(64, int(round(w * scale)))
            nh = max(64, int(round(h * scale)))
            try:
                im.scale(nw, nh)
                resized += 1
            except Exception as e:
                print(f"  WARN resize {im.name}: {e}")
    print(f"Resized {resized} images for GLB budget")


def build_store_door(glass_mat, alu_mat, brass_mat):
    """Build functional Store_Door with pivot EXACTLY at glTF [13.24, 0.09, -0.97].
    Opening spans glTF Z ∈ [-0.97..-0.03] (width 0.94m), Y ∈ [0.18..2.11]."""
    static_door = bpy.data.objects.get("facadeDoor_DoorsWindows_0")
    if static_door:
        bpy.data.objects.remove(static_door, do_unlink=True)
        print("Removed static facadeDoor_DoorsWindows_0")

    pivot_g = (13.24, 0.09, -0.97)
    pivot_b = g2b(*pivot_g)

    # Door parent empty (Store_Door) at exact hinge pivot
    door_root = bpy.data.objects.new("Store_Door", None)
    door_root.location = pivot_b
    bpy.context.scene.collection.objects.link(door_root)
    bpy.context.view_layer.update()

    # Also mandatory Socket_Store_Door_Pivot at same spot
    add_empty("Socket_Store_Door_Pivot", pivot_g, size=0.22)

    # In local door space (origin at hinge [13.24, 0.09, -0.97]):
    # glTF Z goes from 0.0 to +0.94 -> Blender Y goes from 0.0 to -0.94!
    # glTF Y goes from 0.09 to 2.02 -> Blender Z goes from 0.09 to 2.02
    door_w = 0.94
    y_bot, y_top = 0.09, 2.02
    frame_t = 0.055
    thick = 0.046

    def local_part(name, lx0, lx1, ly0, ly1, lz0, lz1, mat):
        # lx, ly, lz in local glTF-relative coords: ly=height, lz=width along door [0..0.94]
        return add_box_uv_gltf(
            name,
            (pivot_g[0] + lx0, pivot_g[1] + ly0, pivot_g[2] + lz0),
            (pivot_g[0] + lx1, pivot_g[1] + ly1, pivot_g[2] + lz1),
            mat,
            uv_tile=1.5,
            parent=door_root,
        )

    # Left/right/top/bottom aluminum frame stiles
    local_part("Store_Door_Frame_Hinge", -thick * 0.5, thick * 0.5, y_bot, y_top, 0.0, frame_t, alu_mat)
    local_part("Store_Door_Frame_Latch", -thick * 0.5, thick * 0.5, y_bot, y_top, door_w - frame_t, door_w, alu_mat)
    local_part("Store_Door_Frame_Top", -thick * 0.5, thick * 0.5, y_top - frame_t, y_top, frame_t, door_w - frame_t, alu_mat)
    local_part("Store_Door_Frame_Bot", -thick * 0.5, thick * 0.5, y_bot, y_bot + 0.14, frame_t, door_w - frame_t, alu_mat)
    # Center rail
    local_part("Store_Door_Frame_Mid", -thick * 0.5, thick * 0.5, 0.96, 1.02, frame_t, door_w - frame_t, alu_mat)

    # Transparent glass panes
    local_part("Store_Door_Glass_Upper", -0.006, 0.006, 1.02, y_top - frame_t, frame_t, door_w - frame_t, glass_mat)
    local_part("Store_Door_Glass_Lower", -0.006, 0.006, y_bot + 0.14, 0.96, frame_t, door_w - frame_t, glass_mat)

    # Metallic pull handles (outside & inside)
    local_part("Store_Door_Handle_Out", -0.068, -0.025, 0.88, 1.18, door_w - 0.13, door_w - 0.10, alu_mat)
    local_part("Store_Door_Handle_In", 0.025, 0.068, 0.88, 1.18, door_w - 0.13, door_w - 0.10, alu_mat)

    # Small brass doorbell mounted on the frame lintel (static, not moving with door)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.042, location=g2b(13.34, 2.02, -0.50))
    bell = bpy.context.active_object
    bell.name = "Store_Door_Bell"
    bell.data.materials.append(brass_mat)
    bpy.context.view_layer.update()
    # Assert door frame bounds sit cleanly in doorway
    door_meshes = [o for o in bpy.data.objects if o.parent == door_root and o.type == "MESH"]
    g_pts = [b2g(m.matrix_world @ mathutils.Vector(c)) for m in door_meshes for c in m.bound_box]
    xs = [p[0] for p in g_pts]; ys = [p[1] for p in g_pts]; zs = [p[2] for p in g_pts]
    print(f"Store_Door world glTF bounds: X=[{min(xs):.2f}..{max(xs):.2f}] Y=[{min(ys):.2f}..{max(ys):.2f}] Z=[{min(zs):.2f}..{max(zs):.2f}]")
    assert 13.10 <= min(xs) and max(xs) <= 13.40, f"Store_Door X misaligned: {min(xs)}..{max(xs)}"
    assert -1.00 <= min(zs) and max(zs) <= 0.02, f"Store_Door Z misaligned: {min(zs)}..{max(zs)}"
    print(f"Built Store_Door at exact hinge glTF {pivot_g}")


def build_interior_architecture(mat_floor, mat_wall, mat_ceiling, mat_wood, mat_conc, mat_alu, mat_dark_metal):
    # Floor: X ∈ [12.70..18.60], Z ∈ [-6.90..3.05], Y = 0.12 (slab 0.04 thick)
    add_box_uv_gltf("Store_Interior_Floor", (12.70, 0.08, -6.90), (18.60, 0.12, 3.05), mat_floor, uv_tile=0.95)

    # Ceiling: Y = 3.50 (darker stained ceiling)
    add_box_uv_gltf("Store_Interior_Ceiling", (12.70, 3.50, -6.90), (18.60, 3.58, 3.05), mat_ceiling, uv_tile=0.72)

    # Interior plaster lining on N, S, E walls (thin 0.06m liner inside shell)
    add_box_uv_gltf("Store_Wall_Liner_N", (12.70, 0.12, -6.90), (18.60, 3.50, -6.84), mat_wall, uv_tile=0.85)
    add_box_uv_gltf("Store_Wall_Liner_S", (12.70, 0.12, 2.99), (18.60, 3.50, 3.05), mat_wall, uv_tile=0.85)
    # East wall liner with simple opening around backWindows Z ∈ [-3.43..-0.89], Y ∈ [0.95..2.06]
    add_box_uv_gltf("Store_Wall_Liner_E_N", (18.54, 0.12, -6.84), (18.60, 3.50, -3.45), mat_wall, uv_tile=0.85)
    add_box_uv_gltf("Store_Wall_Liner_E_S", (18.54, 0.12, -0.87), (18.60, 3.50, 2.99), mat_wall, uv_tile=0.85)
    add_box_uv_gltf("Store_Wall_Liner_E_Low", (18.54, 0.12, -3.45), (18.60, 0.94, -0.87), mat_wall, uv_tile=0.85)
    add_box_uv_gltf("Store_Wall_Liner_E_Top", (18.54, 2.08, -3.45), (18.60, 3.50, -0.87), mat_wall, uv_tile=0.85)

    # Baseboards / kick trims (weathered dark wood)
    add_box_uv_gltf("Store_Baseboard_N", (12.70, 0.12, -6.84), (18.54, 0.24, -6.81), mat_wood, uv_tile=1.2)
    add_box_uv_gltf("Store_Baseboard_S", (12.70, 0.12, 2.96), (18.54, 0.24, 2.99), mat_wood, uv_tile=1.2)
    add_box_uv_gltf("Store_Baseboard_E", (18.51, 0.12, -6.84), (18.54, 0.24, 2.99), mat_wood, uv_tile=1.2)

    # Main Counter: X ∈ [15.45..16.25], Z ∈ [-4.40..-0.65], Y ∈ [0.12..1.05]
    add_box_uv_gltf("Store_Counter_Body", (15.49, 0.12, -4.38), (16.21, 0.99, -0.67), mat_wood, uv_tile=1.05)
    add_box_uv_gltf("Store_Counter_Top", (15.45, 0.99, -4.40), (16.25, 1.05, -0.65), mat_conc, uv_tile=1.10)
    # Kickplate strip
    add_box_uv_gltf("Store_Counter_Kick", (15.47, 0.12, -4.38), (15.49, 0.22, -0.67), mat_dark_metal, uv_tile=2.0)

    # Store floor stays 100% open (Store_Panel_Post completely removed; Panel_Tranca_Alarme mounts flush on inner west wall next to Store_Door!)


def build_cctv_monitor_and_props(panel_png, pump04_png, mat_alu, mat_brass, mat_dark_metal):
    # 1) CashRegister_01 on counter [15.85, 1.05, -2.95], front -X toward customer
    import_polyhaven_prop("CashRegister_01", (15.85, 1.05, -2.95), yaw_deg=-90.0, scale=0.82, rename_prefix="Prop_CashRegister")

    # 2) Television_01 (CCTV monitor) at [15.85, 1.05, -1.65], facing +X toward Lucas [17.0, 1.64, -1.90]
    tv_parent, tv_meshes = import_polyhaven_prop("Television_01", (15.85, 1.05, -1.65), yaw_deg=90.0, scale=0.82, rename_prefix="Prop_CCTV_Monitor")
    # Compute exact +X front face of TV so CCTV_Screen quad sits cleanly recessed/flush on bezel
    bpy.context.view_layer.update()
    xs, ys, zs = [], [], []
    for m in tv_meshes:
        for c in m.bound_box:
            v = m.matrix_world @ mathutils.Vector(c)
            xs.append(v.x); ys.append(v.y); zs.append(v.z)
    tv_front_x = max(xs) + 0.004
    tv_z_min_g, tv_z_max_g = -max(ys), -min(ys)
    tv_y_min_g, tv_y_max_g = min(zs), max(zs)
    # CRT glass sits on the left ~68% (+Z when viewed from +X), knobs/speaker on right ~32% (-Z)
    crt_w = 0.238
    crt_h = 0.192
    tv_cz_gltf = (tv_z_min_g + tv_z_max_g) * 0.5 + 0.048
    tv_cy_gltf = tv_y_min_g + (tv_y_max_g - tv_y_min_g) * 0.545

    cctv_mat = bpy.data.materials.new("CCTV_Screen_Mat")
    cctv_mat.use_nodes = True
    bsdf = cctv_mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.04, 0.07, 0.06, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.25
    bsdf.inputs["Emission Color"].default_value = (0.10, 0.24, 0.20, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.85

    add_quad_uv("CCTV_Screen", (tv_front_x, tv_cy_gltf, tv_cz_gltf), crt_w, crt_h, "+X", cctv_mat)
    print(f"CCTV_Screen CRT inset at glTF ({tv_front_x:.3f}, {tv_cy_gltf:.3f}, {tv_cz_gltf:.3f}) size=({crt_w:.3f}x{crt_h:.3f}m) inside TV Z=[{tv_z_min_g:.3f}..{tv_z_max_g:.3f}] Y=[{tv_y_min_g:.3f}..{tv_y_max_g:.3f}]")

    # 3) mounted_fluorescent_lights_a ONLY (never all 7!)
    import_polyhaven_prop(
        "mounted_fluorescent_lights",
        (15.20, 3.46, -3.50),
        yaw_deg=90.0,
        scale=1.15,
        keep_only=["mounted_fluorescent_lights_a"],
        rename_prefix="Prop_Fluor_Light_N",
        ground_align=False,
    )
    import_polyhaven_prop(
        "mounted_fluorescent_lights",
        (15.20, 3.46, 0.20),
        yaw_deg=90.0,
        scale=1.15,
        keep_only=["mounted_fluorescent_lights_a"],
        rename_prefix="Prop_Fluor_Light_S",
        ground_align=False,
        match_base=True,
    )

    # 4) Shelves + Russian food cans + bottles on north/back walls
    import_polyhaven_prop("painted_wooden_shelves", (18.20, 0.12, -5.40), yaw_deg=-90.0, scale=1.35, rename_prefix="Prop_Shelves_N")
    import_polyhaven_prop("painted_wooden_shelves", (18.20, 0.12, 1.60), yaw_deg=-90.0, scale=1.35, rename_prefix="Prop_Shelves_S")
    for idx, (cx, cy, cz) in enumerate([
        (18.18, 0.56, -5.35), (18.18, 0.56, -5.52), (18.18, 0.56, -5.18),
        (18.18, 1.04, -5.38), (18.18, 1.04, -5.56),
        (18.18, 0.56, 1.55), (18.18, 0.56, 1.72),
        (18.18, 1.04, 1.68), (18.18, 1.04, 1.48),
    ]):
        import_polyhaven_prop("russian_food_cans_01", (cx, cy, cz), yaw_deg=-90.0 + idx * 17.0, scale=1.1, rename_prefix=f"Prop_Cans_{idx}")
    # Cleaning bottles on shelves & floor corner
    import_polyhaven_prop("all_purpose_cleaner", (18.14, 1.04, -5.18), yaw_deg=-75.0, scale=1.0, rename_prefix="Prop_Cleaner_Shelf")
    import_polyhaven_prop("bleach_bottle", (18.14, 1.52, -5.45), yaw_deg=-105.0, scale=1.0, rename_prefix="Prop_Bleach_Shelf")
    import_polyhaven_prop("all_purpose_cleaner", (18.14, 1.52, 1.58), yaw_deg=-80.0, scale=1.0, rename_prefix="Prop_Cleaner_S")

    # 5) Fire extinguisher, picture frame, trash can, toolbox, wooden bench
    import_polyhaven_prop("korean_fire_extinguisher_01", (18.12, 0.12, 0.52), yaw_deg=-130.0, scale=1.0, rename_prefix="Prop_Extinguisher")
    import_polyhaven_prop("hanging_picture_frame_01", (18.51, 1.88, -4.35), yaw_deg=-90.0, scale=0.85, rename_prefix="Prop_PictureFrame", ground_align=False)
    import_polyhaven_prop("metal_trash_can", (13.82, 0.12, -6.28), yaw_deg=0.0, scale=0.88, keep_only=["metal_trash_can", "metal_trash_can_handle_left", "metal_trash_can_handle_right"], rename_prefix="Prop_TrashCan")
    import_polyhaven_prop("metal_toolbox", (17.95, 0.12, -4.25), yaw_deg=-98.0, scale=1.05, rename_prefix="Prop_Toolbox")
    import_polyhaven_prop("painted_wooden_bench", (16.25, 0.12, 2.48), yaw_deg=180.0, scale=0.92, rename_prefix="Prop_Bench_S")

    # 6) Coffee station at [16.05, 1.05, -4.05] (real Poly Haven vintage_electric_kettle!)
    import_polyhaven_prop("vintage_electric_kettle", (16.02, 1.05, -4.02), yaw_deg=110.0, scale=1.05, rename_prefix="Prop_Coffee_Kettle")
    # Small ceramic mug + paper coffee cup next to kettle (PBR matte texture, zero flat plastic)
    mug_mat = make_pbr_material("Mug_Ceramic_Mat", "plastered_wall_02", uv_scale=(3.0, 3.0), rough_mult=0.65, tint=(0.62, 0.56, 0.48))
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.044, depth=0.095, location=g2b(15.86, 1.098, -3.96))
    mug = bpy.context.active_object
    mug.name = "Prop_Coffee_Mug"
    mug.data.materials.append(mug_mat)
    cup_mat = make_pbr_material("Cup_Paper_Mat", "plastered_wall_05", uv_scale=(3.5, 3.5), rough_mult=0.92, tint=(0.76, 0.72, 0.64))
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.038, depth=0.105, location=g2b(15.79, 1.103, -4.08))
    cup = bpy.context.active_object
    cup.name = "Prop_Coffee_Cup_2"
    cup.data.materials.append(cup_mat)

    # 7) Panel_Tranca_Alarme mounted FLUSH on inner west wall beside Store_Door latch (X=13.305, Z=0.10, Y=1.36)
    # Solid strip between Store_Door latch (Z=-0.03) and South window glass (Z=+0.22) is 0.25m wide.
    # Compact scale 0.48 (~0.18m wide x 0.24m tall), facing +X into the store toward the counter!
    wall_x_in, panel_y, panel_z = 13.305, 1.36, 0.10
    panel_parent, panel_meshes = import_polyhaven_prop(
        "power_box_01",
        (wall_x_in + 0.03, panel_y, panel_z),
        yaw_deg=90.0,
        scale=0.48,
        keep_only=["power_box_01_box"],
        rename_prefix="Panel_Tranca_Alarme",
        ground_align=False,
    )
    bpy.context.view_layer.update()
    # Snap back (-X) face of power_box_01_box EXACTLY to wall_x_in (X=13.305) -> zero floating gap!
    gpts = [b2g(m.matrix_world @ mathutils.Vector(c)) for m in panel_meshes for c in m.bound_box]
    back_x_cur = min(p[0] for p in gpts)
    panel_parent.location.x += (wall_x_in - back_x_cur)
    bpy.context.view_layer.update()
    gpts = [b2g(m.matrix_world @ mathutils.Vector(c)) for m in panel_meshes for c in m.bound_box]
    pz_min, pz_max = min(p[2] for p in gpts), max(p[2] for p in gpts)
    py_min, py_max = min(p[1] for p in gpts), max(p[1] for p in gpts)
    panel_front_x = max(p[0] for p in gpts)
    print(f"Panel_Tranca_Alarme flush-mounted on west wall X={wall_x_in:.3f} (Z=[{pz_min:.3f}..{pz_max:.3f}], Y=[{py_min:.3f}..{py_max:.3f}], front_x={panel_front_x:.3f})")

    # Clean matte industrial steel faceplate covering the front (+X) face (hides 'PowerHaven' logo)
    face_front_x = panel_front_x + 0.010
    add_beveled_box_gltf(
        "Panel_Faceplate_Cover",
        (panel_front_x - 0.006, py_min - 0.003, pz_min - 0.003),
        (face_front_x, py_max + 0.003, pz_max + 0.003),
        mat_dark_metal,
        bevel_width=0.004,
    )
    add_beveled_box_gltf(
        "Panel_Faceplate_Bezel",
        (face_front_x, py_min + 0.018, pz_min + 0.012),
        (face_front_x + 0.004, py_max - 0.018, pz_max - 0.012),
        mat_alu,
        bevel_width=0.003,
    )

    # Calibrated emissive colors (no bloom blowout!)
    # Facing +X into store: viewer looking -X sees -Z (door side) on LEFT (TRANCAR -> BLUE), +Z on RIGHT (ALARME -> RED)
    mat_btn_tranca = make_emissive_material("Btn_Tranca_Mat", (0.10, 0.54, 1.00), strength=0.55, roughness=0.28)
    mat_btn_alarme = make_emissive_material("Btn_Alarme_Mat", (1.00, 0.12, 0.12), strength=0.65, roughness=0.28)
    mat_panel_sign = make_image_sign_material("Panel_Tranca_Alarme_Sign_Mat", panel_png, roughness=0.52, metallic=0.18, emission=0.22)

    # Compact collar rings & buttons
    for nm, bz in (("Btn_Tranca_Collar", panel_z - 0.036), ("Btn_Alarme_Collar", panel_z + 0.036)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.022, depth=0.010, location=g2b(face_front_x + 0.006, panel_y - 0.012, bz))
        col = bpy.context.active_object
        col.name = nm
        col.rotation_euler = (0.0, math.radians(90.0), 0.0)
        col.data.materials.append(mat_dark_metal)

    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.017, depth=0.022, location=g2b(face_front_x + 0.013, panel_y - 0.012, panel_z - 0.036))
    btn_t = bpy.context.active_object
    btn_t.name = "Btn_Tranca"
    btn_t.rotation_euler = (0.0, math.radians(90.0), 0.0)
    btn_t.data.materials.append(mat_btn_tranca)

    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.017, depth=0.022, location=g2b(face_front_x + 0.013, panel_y - 0.012, panel_z + 0.036))
    btn_a = bpy.context.active_object
    btn_a.name = "Btn_Alarme"
    btn_a.rotation_euler = (0.0, math.radians(90.0), 0.0)
    btn_a.data.materials.append(mat_btn_alarme)

    # Discreet warning sign mounted flush directly above the panel on the west wall jamb
    add_box_uv_gltf("Panel_Tranca_Alarme_Backing", (wall_x_in, py_max + 0.02, panel_z - 0.10), (wall_x_in + 0.016, py_max + 0.12, panel_z + 0.10), mat_dark_metal, uv_tile=2.0)
    add_quad_uv("Panel_Tranca_Alarme_Sign_N", (wall_x_in + 0.019, py_max + 0.07, panel_z), 0.19, 0.095, "+X", mat_panel_sign)
    return (face_front_x + 0.020, panel_y, panel_z)


def add_sockets_and_colliders(panel_socket_pos):
    # Mandatory sockets (glTF Y-up)
    add_empty("Socket_Counter_HandOff", (15.35, 0.12, -2.00), size=0.22)
    add_empty("Socket_Counter_Block", (14.80, 0.12, -0.60), size=0.22)
    add_empty("Socket_CCTV_Cam04", (6.40, 3.65, -5.80), size=0.28)
    add_empty("Socket_Tranca_Alarme", panel_socket_pos, size=0.20)

    # Invisible collision boxes (Col_*)
    col_mat = bpy.data.materials.new("Col_Invisible_Mat")
    col_mat.use_nodes = True
    bsdf = col_mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Alpha"].default_value = 0.0
    if hasattr(col_mat, "blend_method"):
        col_mat.blend_method = "BLEND"

    colliders = [
        ("Col_Counter", (15.45, 0.12, -4.40), (16.25, 1.05, -0.65)),
        ("Col_Store_Wall_N", (12.60, 0.09, -7.13), (18.83, 3.70, -6.82)),
        ("Col_Store_Wall_S", (12.60, 0.09, 2.97), (18.83, 3.70, 3.28)),
        ("Col_Store_Wall_E", (18.52, 0.09, -7.13), (18.83, 3.70, 3.28)),
    ]
    for name, mn, mx in colliders:
        obj = add_box_uv_gltf(name, mn, mx, col_mat)
        obj.display_type = "WIRE"
        obj.hide_render = True
        print(f"Collider {name}: glTF {mn} .. {mx}")


def _add_label_band_mesh(name, kind, g_center, size_wh, mat, u_slot=0):
    """Create a cylinder (can/bottle) or box (snack pack) mapped cleanly to one of 4 horizontal atlas bands (0..3)."""
    bm = bmesh.new()
    if kind == "can":
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=10, radius1=size_wh[0], radius2=size_wh[0], depth=size_wh[1])
    else:
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= size_wh[0]
            v.co.y *= size_wh[2]
            v.co.z *= size_wh[1]
    uv_layer = bm.loops.layers.uv.new("UVMap")
    u0 = u_slot * 0.25 + 0.01
    u1 = (u_slot + 1) * 0.25 - 0.01
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            tx = max(0.0, min(1.0, (co.x / max(0.04, size_wh[0] * 2.0)) + 0.5))
            ty = max(0.0, min(1.0, (co.z / max(0.04, size_wh[1])) + 0.5))
            loop[uv_layer].uv = (u0 + tx * (u1 - u0), ty)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = g2b(*g_center)
    obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def build_store_life_dressing(tex_paths, mat_glass, mat_alu, mat_dark_metal, mat_wood):
    """Populate convenience store with beverage coolers, stocked gondolas, low snack island,
    inhabited counter items, signage/posters, doormat, stock boxes, and ceiling conduits."""
    mat_can_lbl = make_image_sign_material("Store_Can_Label_Mat", tex_paths["cans"], roughness=0.42, metallic=0.32)
    mat_snack_lbl = make_image_sign_material("Store_Snack_Label_Mat", tex_paths["snacks"], roughness=0.78, metallic=0.04)
    mat_stock = make_image_sign_material("Store_Stock_Box_Mat", tex_paths["stock"], roughness=0.88, metallic=0.02)
    mat_caixa = make_image_sign_material("Store_Sign_Caixa_Mat", tex_paths["caixa"], roughness=0.52, metallic=0.14, emission=0.18)
    mat_prices = make_image_sign_material("Store_Sign_Prices_Mat", tex_paths["prices"], roughness=0.62, metallic=0.06, emission=0.08)
    mat_monitor = make_image_sign_material("Store_Sign_Monitor_Mat", tex_paths["monitor"], roughness=0.58, metallic=0.08)
    mat_clip = make_image_sign_material("Store_Clipboard_Mat", tex_paths["clip"], roughness=0.86, metallic=0.02)
    mat_cooler_led = make_emissive_material("Store_Cooler_LED_Mat", (0.66, 0.86, 1.0), strength=1.15, roughness=0.25)
    mat_rubber_mat = make_pbr_material("Store_Doormat_Mat", "asphalt_02", uv_scale=(3.5, 3.5), rough_mult=0.96, tint=(0.14, 0.14, 0.15))
    mat_cup_white = make_pbr_material("Store_Paper_Cup_Mat", "plastered_wall_05", uv_scale=(3.0, 3.0), rough_mult=0.92, tint=(0.82, 0.79, 0.74))
    mat_sleeve = make_pbr_material("Store_Cup_Sleeve_Mat", "weathered_brown_planks", uv_scale=(3.0, 3.0), rough_mult=0.94, tint=(0.56, 0.42, 0.28))

    # --- 1) 3-Door Beverage Cooler Bank on North wall (Z=-6.84..-6.16, facing +Z) ---
    cx0, cx1 = 14.35, 16.75
    cz_back, cz_front = -6.82, -6.16
    cy_bot, cy_top = 0.12, 2.22
    # Outer dark steel carcass (hollow front)
    add_box_uv_gltf("Cooler_Back", (cx0, cy_bot, cz_back), (cx1, cy_top, cz_back + 0.08), mat_dark_metal, uv_tile=1.4)
    add_box_uv_gltf("Cooler_Top", (cx0, cy_top - 0.18, cz_back), (cx1, cy_top, cz_front), mat_dark_metal, uv_tile=1.4)
    add_box_uv_gltf("Cooler_Bot", (cx0, cy_bot, cz_back), (cx1, cy_bot + 0.26, cz_front), mat_dark_metal, uv_tile=1.4)
    add_box_uv_gltf("Cooler_Side_W", (cx0, cy_bot, cz_back), (cx0 + 0.06, cy_top, cz_front), mat_dark_metal, uv_tile=1.4)
    add_box_uv_gltf("Cooler_Side_E", (cx1 - 0.06, cy_bot, cz_back), (cx1, cy_top, cz_front), mat_dark_metal, uv_tile=1.4)
    # Cool internal top LED strip (#a8dcff, subtle strength 1.15)
    add_box_uv_gltf("Cooler_LED_Bar", (cx0 + 0.10, cy_top - 0.21, cz_front - 0.10), (cx1 - 0.10, cy_top - 0.18, cz_front - 0.04), mat_cooler_led)
    # 3 glass doors with vertical aluminum frames & handles
    bay_w = (cx1 - cx0 - 0.12) / 3.0
    for bi in range(3):
        bx0 = cx0 + 0.06 + bi * bay_w
        bx1 = bx0 + bay_w
        if bi > 0:
            add_box_uv_gltf(f"Cooler_Div_{bi}", (bx0 - 0.025, cy_bot + 0.26, cz_back + 0.08), (bx0 + 0.025, cy_top - 0.18, cz_front - 0.02), mat_dark_metal, uv_tile=1.8)
        # Door frame + handle + glass
        add_box_uv_gltf(f"Cooler_Door_L_{bi}", (bx0, cy_bot + 0.26, cz_front - 0.02), (bx0 + 0.045, cy_top - 0.18, cz_front + 0.01), mat_alu, uv_tile=2.0)
        add_box_uv_gltf(f"Cooler_Door_R_{bi}", (bx1 - 0.045, cy_bot + 0.26, cz_front - 0.02), (bx1, cy_top - 0.18, cz_front + 0.01), mat_alu, uv_tile=2.0)
        add_box_uv_gltf(f"Cooler_Door_T_{bi}", (bx0, cy_top - 0.23, cz_front - 0.02), (bx1, cy_top - 0.18, cz_front + 0.01), mat_alu, uv_tile=2.0)
        add_box_uv_gltf(f"Cooler_Door_B_{bi}", (bx0, cy_bot + 0.26, cz_front - 0.02), (bx1, cy_bot + 0.31, cz_front + 0.01), mat_alu, uv_tile=2.0)
        add_box_uv_gltf(f"Cooler_Handle_{bi}", (bx1 - 0.06, 0.96, cz_front + 0.015), (bx1 - 0.035, 1.38, cz_front + 0.045), mat_alu, uv_tile=2.0)
        add_box_uv_gltf(f"Cooler_Glass_{bi}", (bx0 + 0.045, cy_bot + 0.31, cz_front - 0.012), (bx1 - 0.045, cy_top - 0.23, cz_front - 0.002), mat_glass, uv_tile=0.5)
        # 4 internal shelves loaded with colorful cans/bottles
        for si, sy in enumerate((0.52, 0.94, 1.36, 1.76)):
            add_box_uv_gltf(f"Cooler_Shelf_{bi}_{si}", (bx0 + 0.03, sy, cz_back + 0.08), (bx1 - 0.03, sy + 0.025, cz_front - 0.06), mat_alu, uv_tile=2.0)
            for ci in range(4):
                px = bx0 + 0.11 + ci * ((bay_w - 0.22) / 3.0)
                is_bottle = (si % 2 == 1)
                rad = 0.036 if is_bottle else 0.033
                h = 0.21 if is_bottle else 0.13
                _add_label_band_mesh(f"Cooler_Drink_{bi}_{si}_{ci}", "can", (px, sy + 0.025 + h * 0.5, cz_front - 0.16), (rad, h), mat_can_lbl, u_slot=(bi + si) % 4)
                _add_label_band_mesh(f"Cooler_DrinkB_{bi}_{si}_{ci}", "can", (px, sy + 0.025 + h * 0.5, cz_front - 0.28), (rad, h), mat_can_lbl, u_slot=(bi + si + 1) % 4)

    # --- 2) 3rd Stocked Wall Gondola on East wall (mid) + Low Central Snack Island ---
    import_polyhaven_prop("painted_wooden_shelves", (18.20, 0.12, -0.15), yaw_deg=-90.0, scale=1.35, rename_prefix="Prop_Shelves_E_Mid")
    for idx, (sy, slot) in enumerate(((0.56, 0), (1.04, 1), (1.52, 2))):
        for oi, dz in enumerate((-0.18, 0.0, 0.18)):
            _add_label_band_mesh(f"ShelfE_Snack_{idx}_{oi}", "box", (18.16, sy + 0.11, -0.15 + dz), (0.14, 0.22, 0.12), mat_snack_lbl, u_slot=(slot + oi) % 4)

    # Low central snack island (south of panel post Z=0.78, height <= 1.02 so zero sightline blockage)
    ix0, ix1, iz0, iz1 = 14.20, 14.72, 1.40, 2.52
    add_box_uv_gltf("Snack_Island_Base", (ix0, 0.12, iz0), (ix1, 0.24, iz1), mat_dark_metal, uv_tile=1.5)
    add_box_uv_gltf("Snack_Island_Spine", (ix0 + 0.22, 0.24, iz0 + 0.04), (ix1 - 0.22, 0.98, iz1 - 0.04), mat_wood, uv_tile=1.3)
    for si, sy in enumerate((0.46, 0.74, 0.98)):
        add_box_uv_gltf(f"Snack_Island_Shelf_{si}", (ix0, sy, iz0), (ix1, sy + 0.025, iz1), mat_alu, uv_tile=1.8)
    for side_x, side_tag in ((14.33, "W"), (14.59, "E")):
        for si, sy in enumerate((0.485, 0.765, 1.005)):
            for bi in range(4):
                pz = iz0 + 0.14 + bi * 0.27
                _add_label_band_mesh(f"Island_Pack_{side_tag}_{si}_{bi}", "box", (side_x, sy + 0.095, pz), (0.13, 0.19, 0.16), mat_snack_lbl, u_slot=(bi + si) % 4)

    # --- 3) Inhabited Counter Props (Y = 1.05) ---
    # Stack of 5 disposable coffee cups + brown sleeve
    for ci in range(5):
        bpy.ops.mesh.primitive_cone_add(vertices=14, radius1=0.032, radius2=0.038, depth=0.105, location=g2b(15.72, 1.102 + ci * 0.024, -3.72))
        cp = bpy.context.active_object
        cp.name = f"Counter_Coffee_Cup_{ci}"
        cp.data.materials.append(mat_cup_white if ci % 2 == 0 else mat_sleeve)
    # Napkin dispenser
    add_beveled_box_gltf("Counter_Napkin_Box", (15.60, 1.05, -3.55), (15.73, 1.19, -3.41), mat_alu, bevel_width=0.008)
    add_box_uv_gltf("Counter_Napkin_Paper", (15.62, 1.12, -3.41), (15.71, 1.18, -3.39), mat_cup_white, uv_tile=2.0)
    # Small 2-tier candy/gum impulse display rack (height 0.17m)
    add_box_uv_gltf("Counter_Candy_Rack", (15.50, 1.05, -2.52), (15.67, 1.09, -2.18), mat_dark_metal, uv_tile=2.0)
    for bi in range(3):
        _add_label_band_mesh(f"Counter_Candy_{bi}", "box", (15.58, 1.13, -2.46 + bi * 0.105), (0.11, 0.09, 0.08), mat_snack_lbl, u_slot=bi)
    # Clipboard with shift checklist + pen on Lucas's side
    add_box_uv_gltf("Counter_Clipboard_Base", (15.96, 1.05, -2.52), (16.16, 1.062, -2.24), mat_dark_metal, uv_tile=2.0)
    bm_c = bmesh.new()
    vs = [bm_c.verts.new((-0.09, -0.125, 0.0)), bm_c.verts.new((0.09, -0.125, 0.0)), bm_c.verts.new((0.09, 0.125, 0.0)), bm_c.verts.new((-0.09, 0.125, 0.0))]
    fc = bm_c.faces.new(vs)
    uvl = bm_c.loops.layers.uv.new("UVMap")
    for lp, uv in zip(fc.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        lp[uvl].uv = uv
    mc = bpy.data.meshes.new("Counter_Clipboard_Sheet_Mesh")
    bm_c.to_mesh(mc)
    bm_c.free()
    sheet_o = bpy.data.objects.new("Counter_Clipboard_Sheet", mc)
    sheet_o.location = g2b(16.06, 1.065, -2.38)
    sheet_o.data.materials.append(mat_clip)
    bpy.context.scene.collection.objects.link(sheet_o)

    # --- 4) Entrance rubberized doormat, stacked cardboard stock boxes, signs/posters, ceiling conduits ---
    add_box_uv_gltf("Store_Entrance_Doormat", (13.34, 0.12, -0.94), (14.08, 0.132, -0.06), mat_rubber_mat, uv_tile=2.0)
    # Stacked stock boxes in SE corner
    for nm, mn, mx in (
        ("Stock_Box_1", (17.42, 0.12, 2.08), (17.92, 0.50, 2.58)),
        ("Stock_Box_2", (17.94, 0.12, 2.12), (18.42, 0.46, 2.56)),
        ("Stock_Box_3", (17.48, 0.50, 2.14), (17.90, 0.84, 2.54)),
    ):
        add_box_uv_gltf(nm, mn, mx, mat_stock, uv_tile=1.8)
    # Hanging CAIXA sign above counter (double-sided facing -X and +X)
    add_box_uv_gltf("Sign_Caixa_Rod_A", (15.84, 2.68, -3.22), (15.86, 3.50, -3.20), mat_dark_metal, uv_tile=2.0)
    add_box_uv_gltf("Sign_Caixa_Rod_B", (15.84, 2.68, -2.68), (15.86, 3.50, -2.66), mat_dark_metal, uv_tile=2.0)
    add_box_uv_gltf("Sign_Caixa_Body", (15.82, 2.34, -3.38), (15.88, 2.68, -2.52), mat_dark_metal, uv_tile=2.0)
    add_quad_uv("Sign_Caixa_W", (15.816, 2.51, -2.95), 0.82, 0.30, "-X", mat_caixa)
    add_quad_uv("Sign_Caixa_E", (15.884, 2.51, -2.95), 0.82, 0.30, "+X", mat_caixa)
    # East wall price table poster
    add_box_uv_gltf("Sign_Prices_Backing", (18.51, 1.72, -0.52), (18.54, 2.40, 0.16), mat_dark_metal, uv_tile=1.5)
    add_quad_uv("Sign_Prices_Face", (18.506, 2.06, -0.18), 0.64, 0.64, "-X", mat_prices)
    # Warning poster on north wall next to cooler bank
    add_box_uv_gltf("Sign_Monitor_Backing", (13.48, 1.76, -6.84), (14.22, 2.24, -6.81), mat_dark_metal, uv_tile=1.5)
    add_quad_uv("Sign_Monitor_Face", (13.85, 2.00, -6.806), 0.68, 0.43, "+Z", mat_monitor)
    # Ceiling electrical conduits running between lights and across to the west wall panel
    add_box_uv_gltf("Ceiling_Conduit_Main", (15.18, 3.45, -6.80), (15.22, 3.49, 2.95), mat_dark_metal, uv_tile=2.5)
    add_box_uv_gltf("Ceiling_Conduit_Panel", (13.31, 3.45, 0.08), (15.20, 3.49, 0.12), mat_dark_metal, uv_tile=2.5)
    add_box_uv_gltf("Ceiling_Conduit_Drop", (13.30, 1.62, 0.08), (13.33, 3.49, 0.12), mat_dark_metal, uv_tile=2.5)
    print("Built store life dressing: 3-door coolers, stocked gondolas, low snack island, inhabited counter, posters, doormat, stock boxes, conduits")


def render_workbench_previews():
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.shading.show_object_outline = False
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    cam_data = bpy.data.cameras.new("Gate1_Cam")
    cam_data.lens = 24.0
    cam_obj = bpy.data.objects.new("Gate1_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    views = [
        ("gate1_preview_counter_to_pump04.png", (17.0, 1.64, -1.90), (8.29, 1.65, -2.0)),
        ("gate1_preview_store_interior.png", (13.6, 1.65, -0.35), (16.4, 1.25, -2.6)),
        ("gate1_preview_exterior_front.png", (9.2, 2.1, 2.6), (14.4, 1.4, -1.8)),
        ("gate1_preview_panel_tranca.png", (14.88, 1.48, -0.52), (14.88, 1.48, 0.52)),
        ("store_life_check_01.png", (17.05, 1.64, -1.95), (14.40, 1.25, -3.40)),
        ("store_life_check_02.png", (13.75, 1.72, 1.15), (16.30, 1.20, -4.10)),
    ]
    for fname, g_eye, g_tgt in views:
        eye = g2b(*g_eye)
        tgt = g2b(*g_tgt)
        cam_obj.location = eye
        direction = tgt - eye
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(PREVIEW_DIR, fname)
        bpy.ops.render.render(write_still=True)
        print(f"Saved preview: {scene.render.filepath}")

    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data, do_unlink=True)


def clamp_all_roughness_factors():
    """Ensure every material Principled BSDF Roughness default is <= 1.0."""
    clamped = 0
    for mat in bpy.data.materials:
        if not mat or not mat.use_nodes:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                r = node.inputs.get("Roughness")
                if r and not r.is_linked and r.default_value > 1.0:
                    r.default_value = 1.0
                    clamped += 1
    print(f"Roughness check complete (clamped={clamped})")


def fix_terrain_and_add_forecourt_apron():
    """Definitive fix for grass bleeding onto the gas station forecourt:
    1) Delete all Valley_Terrain faces whose center OR any vertex falls inside X in [3.6..22.5], Z in [-17.0..16.0].
    2) Lower all remaining border vertices inside X in [-8.0..26.0], Z in [-24.0..24.0] to glTF Y <= -0.35.
    3) Assert 0 remaining faces with any vertex Y > -0.02 inside X in [4.0..14.0], Z in [-14.5..13.5].
    4) Remove Station_Lot_Pad (avoid z-fighting) and build Store_Forecourt_Apron at Y_top=+0.020 (PBR asphalt_02)."""
    vt = bpy.data.objects.get("Valley_Terrain")
    deleted_faces = 0
    lowered_verts = 0
    if vt and vt.type == "MESH":
        mw = vt.matrix_world
        mwi = mw.inverted()
        bm = bmesh.new()
        bm.from_mesh(vt.data)
        to_del = []
        for f in bm.faces:
            fc = b2g(mw @ f.calc_center_median())
            hit = (3.6 <= fc[0] <= 22.5 and -17.0 <= fc[2] <= 16.0)
            if not hit:
                for v in f.verts:
                    gv = b2g(mw @ v.co)
                    if 3.6 <= gv[0] <= 22.5 and -17.0 <= gv[2] <= 16.0:
                        hit = True
                        break
            if hit:
                to_del.append(f)
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="FACES")
            deleted_faces = len(to_del)
        # Lower remaining border vertices
        for v in bm.verts:
            gx, gy, gz = b2g(mw @ v.co)
            if -8.0 <= gx <= 26.0 and -24.0 <= gz <= 24.0 and gy > -0.35:
                v.co = mwi @ g2b(gx, -0.40, gz)
                lowered_verts += 1
        bm.to_mesh(vt.data)
        bm.free()
        vt.data.update()

        # Hard geometric assert: 0 faces inside forecourt above Y = -0.02
        violating = 0
        for p in vt.data.polygons:
            for vi in p.vertices:
                gx, gy, gz = b2g(mw @ vt.data.vertices[vi].co)
                if 4.0 <= gx <= 14.0 and -14.5 <= gz <= 13.5 and gy > -0.02:
                    violating += 1
                    break
        print(f"Valley_Terrain: deleted_faces={deleted_faces} | lowered_border_verts={lowered_verts} | ASSERT_violating_faces={violating}")
        assert violating == 0, f"Valley_Terrain still has {violating} faces above Y=-0.02 in forecourt!"

    # Remove Station_Lot_Pad to avoid z-fighting
    old_pad = bpy.data.objects.get("Station_Lot_Pad")
    if old_pad:
        bpy.data.objects.remove(old_pad, do_unlink=True)
        print("Removed Station_Lot_Pad (anti z-fighting)")

    # Build Store_Forecourt_Apron: X=[4.15..13.35], Z=[-14.50..13.50], Y=[-0.040..+0.020] (thickness 0.06m)
    mat_apron = make_pbr_material(
        "Store_Forecourt_Asphalt_Mat",
        "asphalt_02",
        uv_scale=(0.35, 0.35),
        rough_mult=0.96,
        tint=(0.72, 0.72, 0.74),
    )
    apron = add_box_uv_gltf(
        "Store_Forecourt_Apron",
        (4.15, -0.040, -14.50),
        (13.35, 0.020, 13.50),
        mat_apron,
        uv_tile=0.35,
    )
    bpy.context.view_layer.update()
    pts = [b2g(apron.matrix_world @ mathutils.Vector(c)) for c in apron.bound_box]
    ys = [p[1] for p in pts]
    print(f"Store_Forecourt_Apron world glTF Y bounds: min={min(ys):.4f}, max={max(ys):.4f} (X=[4.15..13.35], Z=[-14.50..13.50])")


def join_static_batch(target_name, predicate):
    """Join static unparented mesh objects matching predicate into a single mesh object."""
    objs = [
        o for o in bpy.data.objects
        if o.type == "MESH" and o.parent is None and predicate(o.name)
    ]
    if len(objs) < 2:
        return 0
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = target_name
    joined.data.name = target_name + "_Mesh"
    return len(objs) - 1


def merge_repetitive_static_meshes():
    """Merge repetitive static store meshes by category to slash draw calls from ~401 to ~150-180.
    NEVER touches Store_Door, CCTV_Screen, Panel_Tranca_Alarme, Btn_*, Bomba_03/04_Root, Socket_*, Col_*, Interact_*."""
    protected = (
        "Store_Door", "CCTV_Screen", "Panel_Tranca_Alarme", "Panel_Faceplate",
        "Btn_Tranca", "Btn_Alarme", "Bomba_03_Root", "Bomba_04_Root",
        "Bomba03", "Bomba04", "Sign_Bomba", "Socket_", "Col_", "Interact_",
    )
    def safe(name):
        return not any(name.startswith(p) for p in protected)

    before_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    removed = 0
    batches = [
        ("Merged_Cooler_Drinks", lambda n: safe(n) and (n.startswith("Cooler_Drink") or n.startswith("Cooler_DrinkB"))),
        ("Merged_Cooler_Glass", lambda n: safe(n) and n.startswith("Cooler_Glass_")),
        ("Merged_Cooler_Structure", lambda n: safe(n) and n.startswith("Cooler_") and not n.startswith("Cooler_Drink") and not n.startswith("Cooler_Glass_")),
        ("Merged_Snack_Packs", lambda n: safe(n) and (n.startswith("Island_Pack_") or n.startswith("ShelfE_Snack_"))),
        ("Merged_Snack_Island_Frame", lambda n: safe(n) and n.startswith("Snack_Island_")),
        ("Merged_StoreWin_Glass", lambda n: safe(n) and n.startswith("StoreWin_") and "Glass" in n),
        ("Merged_StoreWin_Frames", lambda n: safe(n) and n.startswith("StoreWin_") and "Glass" not in n),
        ("Merged_Counter_Props", lambda n: safe(n) and (n.startswith("Counter_") or n.startswith("Prop_Coffee_Mug") or n.startswith("Prop_Coffee_Cup"))),
        ("Merged_Static_Signs", lambda n: safe(n) and (n.startswith("Sign_Caixa_") or n.startswith("Sign_Prices_") or n.startswith("Sign_Monitor_"))),
        ("Merged_Store_Shell", lambda n: safe(n) and (
            n.startswith("Store_Interior_") or n.startswith("Store_Wall_Liner_") or
            n.startswith("Store_Baseboard_") or n.startswith("Store_Counter_") or
            n.startswith("Stock_Box_") or
            n.startswith("Ceiling_Conduit_") or n == "Store_Entrance_Doormat"
        )),
    ]
    for tgt, pred in batches:
        removed += join_static_batch(tgt, pred)
    after_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    print(f"MERGED STATIC MESHES: {before_meshes} -> {after_meshes} mesh objects (collapsed {removed} objects)")
    return before_meshes, after_meshes


def decimate_heavy_set_meshes():
    """Collapse-decimate high-poly Poly Haven villain props while preserving UVs, PBR,
    and leaving hero structural/interactive meshes untouched."""
    protected_prefixes = ("Valley_Terrain", "Bomba03", "Bomba04", "Sign_Bomba", "StoreWin", "Store_Door", "CCTV_Screen", "Btn_", "Panel_Tranca", "Panel_Faceplate", "Col_", "Socket_")
    rules = [
        ("power_box_01", 0.055, 600),
        ("vintage_electric_kettle", 0.085, 650),
        ("korean_fire_extinguisher", 0.095, 600),
        ("CashRegister_01", 0.13, 700),
        ("metal_toolbox", 0.10, 350),
        ("all_purpose_cleaner", 0.095, 350),
        ("bleach_bottle", 0.11, 350),
        ("metal_trash_can", 0.14, 350),
        ("gasSignText", 0.22, 600),
        ("hanging_picture_frame", 0.20, 300),
        ("russian_food_cans", 0.20, 120),
        ("Can", 0.35, 60),
    ]
    before_total = 0
    after_total = 0
    decimated_count = 0
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        o.data.calc_loop_triangles()
        cur = len(o.data.loop_triangles)
        before_total += cur
        if any(o.name.startswith(p) for p in protected_prefixes):
            after_total += cur
            continue
        target_ratio = None
        min_t = 120
        low = o.name.lower()
        for kw, r, mt in rules:
            if kw.lower() in low:
                target_ratio = r
                min_t = mt
                break
        # Generic cap for any other heavy imported prop > 1400 tris
        if target_ratio is None and cur > 1400:
            target_ratio = 900.0 / float(cur)
            min_t = 650
        if target_ratio is not None and cur > min_t:
            eff = max(float(min_t) / float(cur), min(0.95, target_ratio))
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            mod = o.modifiers.new(name="BudgetDecimate", type="DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = eff
            bpy.ops.object.modifier_apply(modifier=mod.name)
            o.data.calc_loop_triangles()
            cur = len(o.data.loop_triangles)
            decimated_count += 1
        after_total += cur
    print(f"SET DECIMATE: {before_total} -> {after_total} tris across {decimated_count} meshes")
    return before_total, after_total


def main():
    tmp_dir = tempfile.mkdtemp(prefix="posto_int_")
    tex_paths = generate_sign_textures(tmp_dir)
    panel_png = tex_paths["panel"]
    pump04_png = tex_paths["pump04"]
    pump04_disp_png = tex_paths["pump04_disp"]
    pump03_png = tex_paths["pump03"]
    pump03_disp_png = tex_paths["pump03_disp"]

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC_SET)

    # Materials (unified dark mottled concrete PBR on ALL interior walls to eliminate plain beige strip)
    mat_glass = make_glass_material("Store_Glass_Transparent", alpha=0.12, roughness=0.14)
    mat_floor = make_pbr_material("Store_Floor_Tiles_Mat", "large_floor_tiles_02", uv_scale=(1.35, 1.35), rough_mult=0.94, tint=(0.44, 0.45, 0.46))
    mat_wall = make_pbr_material("Store_Plaster_Wall_Mat", "gravel_concrete_04", uv_scale=(0.85, 0.85), rough_mult=0.96, tint=(0.56, 0.55, 0.52))
    mat_ceiling = make_pbr_material("Store_Ceiling_Plaster_Mat", "gravel_concrete_04", uv_scale=(0.75, 0.75), rough_mult=0.96, tint=(0.36, 0.35, 0.33))
    mat_wood = make_pbr_material("Store_Counter_Wood_Mat", "weathered_brown_planks", uv_scale=(1.15, 1.15), rough_mult=0.95, tint=(0.44, 0.37, 0.31))
    mat_conc = make_pbr_material("Store_Counter_Top_Mat", "gravel_concrete_04", uv_scale=(1.4, 1.4), rough_mult=0.95, tint=(0.42, 0.41, 0.39))
    mat_alu = make_textured_metal("Store_Alu_Mat", tint=(0.42, 0.44, 0.46), metallic=0.78, rough_mult=0.52)
    mat_brass = make_textured_metal("Store_Brass_Mat", tint=(0.72, 0.56, 0.24), metallic=0.86, rough_mult=0.45)
    mat_dark_metal = make_textured_metal("Store_Dark_Metal_Mat", tint=(0.15, 0.16, 0.18), metallic=0.70, rough_mult=0.58)

    # 1) Replace bowed/octagonal side storefront windows with clean rectangular aluminum frames + double-sided glass
    build_storefront_windows(mat_glass, mat_dark_metal, mat_alu)

    # 2) Shared PBR materials for both realistic gas pumps (zero primitive globes remaining!)
    pump_red = make_pbr_material("Bomba_Red_Body_Mat", "gravel_concrete_04", uv_scale=(1.8, 1.8), rough_mult=0.68, tint=(0.46, 0.085, 0.075))
    bsdf_r = pump_red.node_tree.nodes.get("Principled BSDF")
    if bsdf_r:
        bsdf_r.inputs["Metallic"].default_value = 0.36
    pump_dark = make_textured_metal("Bomba_Dark_Steel_Mat", tint=(0.14, 0.15, 0.17), metallic=0.76, rough_mult=0.52)
    pump_chrome = make_textured_metal("Bomba_Chrome_Mat", tint=(0.60, 0.62, 0.64), metallic=0.86, rough_mult=0.38, tex_folder="plastered_wall_02")
    pump_hose = make_pbr_material("Bomba_Hose_Rubber_Mat", "asphalt_02", uv_scale=(4.0, 4.0), rough_mult=0.95, tint=(0.12, 0.12, 0.13))
    shared_pump_mats = (pump_red, pump_dark, pump_chrome, pump_hose)

    build_gas_pump(
        "Bomba_04_Root", "Bomba04", 8.29, 0.09, -2.00,
        ("Place_GasPump_02_6", "Place_GasPump_02_7", "Place_GasPump_02_8"),
        pump04_png, pump04_disp_png, shared_pump_mats,
    )
    build_gas_pump(
        "Bomba_03_Root", "Bomba03", 8.29, 0.09, 1.10,
        ("Vintage_Gas_Dispenser_GasDispenser_Alpha_0", "Vintage_Gas_Dispenser_GasDispenser_Emission_0", "Vintage_Gas_Dispenser_GasDispenser_Main_0"),
        pump03_png, pump03_disp_png, shared_pump_mats,
    )

    # 3) Functional Store_Door + Socket_Store_Door_Pivot
    build_store_door(mat_glass, mat_alu, mat_brass)

    # 4) PBR interior architecture (floor, ceiling, wall liners, counter, full-height panel column)
    build_interior_architecture(mat_floor, mat_wall, mat_ceiling, mat_wood, mat_conc, mat_alu, mat_dark_metal)

    # 5) Poly Haven props, CCTV monitor, coffee station, flush-mounted Panel_Tranca_Alarme
    panel_socket_pos = build_cctv_monitor_and_props(panel_png, pump04_png, mat_alu, mat_brass, mat_dark_metal)

    # 5b) Store life dressing (coolers, stocked gondolas, low snack island, inhabited counter, signs, doormat, stock boxes, conduits)
    build_store_life_dressing(tex_paths, mat_glass, mat_alu, mat_dark_metal, mat_wood)

    # 6) Mandatory sockets & colliders
    add_sockets_and_colliders(panel_socket_pos)
    clamp_all_roughness_factors()
    bpy.context.view_layer.update()

    # 7) Print exact coordinates of key sockets & meshes for verification
    print("=== EXACT GLTF COORDINATES ===")
    for nm in (
        "Socket_Store_Door_Pivot",
        "Store_Door",
        "Socket_Counter_HandOff",
        "Socket_Counter_Block",
        "Socket_CCTV_Cam04",
        "CCTV_Screen",
        "Socket_Tranca_Alarme",
        "Panel_Tranca_Alarme",
        "Bomba_04_Root",
        "Bomba_03_Root",
    ):
        o = bpy.data.objects.get(nm)
        if o:
            gp = b2g(o.matrix_world.translation)
            print(f"  {nm:28s}: [{gp[0]:.3f}, {gp[1]:.3f}, {gp[2]:.3f}]")
        else:
            print(f"  {nm:28s}: MISSING!")

    # 8) Workbench verification stills
    render_workbench_previews()

    # 9) Decimate heavy Poly Haven props to meet triangle budget (~55k-70k tris)
    before_t, after_t = decimate_heavy_set_meshes()

    # 9b) Lower Valley_Terrain under road/forecourt AFTER decimation + add real PBR Store_Forecourt_Apron
    fix_terrain_and_add_forecourt_apron()

    # 9c) Merge repetitive static store meshes to cut draw calls (~401 -> ~150-180)
    before_m, after_m = merge_repetitive_static_meshes()

    # 10) Optimize image sizes & export WEBP GLB (q82)
    resize_images_for_budget(max_hero=1024, max_prop=384)
    total_tris = sum(len(o.data.loop_triangles) for o in bpy.data.objects if o.type == "MESH")
    # Refresh loop triangles for accurate count
    total_tris = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            total_tris += len(o.data.loop_triangles)
    print(f"Total triangles before export: {total_tris} | meshes: {before_m} -> {after_m}")

    os.makedirs(os.path.dirname(OUT_SET), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_SET,
        export_format="GLB",
        export_apply=False,
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
    )
    size_mb = os.path.getsize(OUT_SET) / (1024 * 1024)
    print(f"EXPORTED {OUT_SET} ({size_mb:.2f} MB, {total_tris} tris)")


if __name__ == "__main__":
    main()
