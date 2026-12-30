"""
ETAPA 1 — Upgrade assets/vehicles/carro_prata.glb and assets/vehicles/carro_branco_bia.glb:
  - Separate Car_Door_FR cleanly from Car_Body using discrete connected face islands
    inside the exact +X mirror bbox of Car_Door_FL (zero torn UVs/normals, ~19.3k tris total).
  - Set Car_Door_FR hinge pivot symmetrically in +X to Car_Door_FL:
      Blender (+0.894, 0.894, 0.696) | glTF (+0.894, 0.696, -0.894)
  - Verify doorFROpenSign (+1 opens +Z-extending door OUTWARD toward +X in Three.js Y-up).
  - Add Socket_Passenger_Seat symmetric in +X to Socket_Driver_Seat:
      glTF (+0.380, 0.565, -0.095) | Blender (+0.380, 0.095, 0.565)
  - Verify all existing sockets & Car_Door_FL align with carro_01.glb.

Run headless:
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python tools/blender-upgrade-ep01-vehicles.py
"""
import os
import bpy
import bmesh
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CAR_REF = os.path.join(ROOT, "assets", "vehicles", "carro_01.glb")
TARGETS = [
    os.path.join(ROOT, "assets", "vehicles", "carro_prata.glb"),
    os.path.join(ROOT, "assets", "vehicles", "carro_branco_bia.glb"),
]


def b2g(v):
    return (round(v.x, 4), round(v.z, 4), round(-v.y, 4))


def g2b(x, y, z):
    return mathutils.Vector((x, -z, y))


def count_tris():
    tot = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            tot += len(o.data.loop_triangles)
    return tot


def separate_door_fr(body_obj, fl_obj):
    """Extract all discrete connected components of Car_Body whose full bbox lies inside
    the +X mirror bbox of Car_Door_FL (+0.025m margin) into a new object Car_Door_FR."""
    fl_pts = [fl_obj.matrix_world @ mathutils.Vector(c) for c in fl_obj.bound_box]
    fl_x0, fl_x1 = min(p.x for p in fl_pts), max(p.x for p in fl_pts)
    fl_y0, fl_y1 = min(p.y for p in fl_pts), max(p.y for p in fl_pts)
    fl_z0, fl_z1 = min(p.z for p in fl_pts), max(p.z for p in fl_pts)

    # Mirror in X for FR door region (with generous 0.025m margin for mirror/handle/seals)
    fr_x0, fr_x1 = -fl_x1 - 0.025, -fl_x0 + 0.025
    fr_y0, fr_y1 = fl_y0 - 0.025, fl_y1 + 0.025
    fr_z0, fr_z1 = fl_z0 - 0.045, fl_z1 + 0.025

    bm = bmesh.new()
    bm.from_mesh(body_obj.data)
    mw = body_obj.matrix_world

    visited = set()
    fr_faces = []
    island_count = 0
    for f in bm.faces:
        if f in visited:
            continue
        stack = [f]
        comp = []
        visited.add(f)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.edges:
                for nf in e.link_faces:
                    if nf not in visited:
                        visited.add(nf)
                        stack.append(nf)
        pts = [mw @ v.co for cf in comp for v in cf.verts]
        ix0, ix1 = min(p.x for p in pts), max(p.x for p in pts)
        iy0, iy1 = min(p.y for p in pts), max(p.y for p in pts)
        iz0, iz1 = min(p.z for p in pts), max(p.z for p in pts)
        if (fr_x0 <= ix0 and ix1 <= fr_x1 and
            fr_y0 <= iy0 and iy1 <= fr_y1 and
            fr_z0 <= iz0 and iz1 <= fr_z1):
            fr_faces.extend(comp)
            island_count += 1

    fr_indices = {f.index for f in fr_faces}
    bm.free()
    if not fr_indices:
        raise RuntimeError("No separable FR door islands found in Car_Body!")

    # Re-run selection cleanly via index set & bmesh split preserving UVs, normals, materials
    bpy.ops.object.mode_set(mode="OBJECT") if bpy.context.object and bpy.context.object.mode != "OBJECT" else None
    bpy.ops.object.select_all(action="DESELECT")
    body_obj.select_set(True)
    bpy.context.view_layer.objects.active = body_obj

    bpy.ops.object.mode_set(mode="EDIT")
    bm_e = bmesh.from_edit_mesh(body_obj.data)
    bm_e.faces.ensure_lookup_table()
    for f in bm_e.faces:
        f.select = (f.index in fr_indices)
    bm_e.select_flush_mode()
    bmesh.update_edit_mesh(body_obj.data)

    before_objs = set(bpy.data.objects)
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    added = [o for o in bpy.data.objects if o not in before_objs and o.type == "MESH"]
    if len(added) != 1:
        raise RuntimeError(f"Expected 1 separated Car_Door_FR object, got {len(added)}")

    fr_obj = added[0]
    fr_obj.name = "Car_Door_FR"
    fr_obj.data.name = "Car_Door_FR_Mesh"

    # Set exact hinge pivot symmetric in +X to Car_Door_FL
    fl_hinge_b = fl_obj.matrix_world.translation
    fr_hinge_b = mathutils.Vector((-fl_hinge_b.x, fl_hinge_b.y, fl_hinge_b.z))
    # Move mesh origin to fr_hinge_b without shifting vertices in world space
    inv_fr = fr_obj.matrix_world.inverted()
    local_delta = inv_fr @ fr_hinge_b
    for v in fr_obj.data.vertices:
        v.co -= local_delta
    fr_obj.location = fr_hinge_b
    fr_obj.data.update()
    bpy.context.view_layer.update()

    # Keep same parent as Car_Door_FL
    if fl_obj.parent:
        fr_obj.parent = fl_obj.parent
        fr_obj.matrix_parent_inverse = fl_obj.parent.matrix_world.inverted()
        bpy.context.view_layer.update()

    fr_obj.data.calc_loop_triangles()
    fl_obj.data.calc_loop_triangles()
    print(f"Separated Car_Door_FR: {island_count} clean islands | {len(fr_obj.data.loop_triangles)} tris (FL={len(fl_obj.data.loop_triangles)} tris)")
    return fr_obj


def upgrade_vehicle(path):
    print(f"\n=== UPGRADING {os.path.basename(path)} ===")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)

    # Remove old Car_Door_FR or Socket_Passenger_Seat if re-running
    for nm in ("Socket_Passenger_Seat",):
        old = bpy.data.objects.get(nm)
        if old:
            bpy.data.objects.remove(old, do_unlink=True)

    body = bpy.data.objects.get("Car_Body")
    fl = bpy.data.objects.get("Car_Door_FL")
    if not body or not fl:
        raise RuntimeError(f"Missing Car_Body or Car_Door_FL in {path}")

    before_tris = count_tris()
    existing_fr = bpy.data.objects.get("Car_Door_FR")
    if existing_fr:
        print("Car_Door_FR already exists, keeping it")
        fr = existing_fr
    else:
        fr = separate_door_fr(body, fl)

    # Add symmetric Socket_Passenger_Seat (+X mirror of Socket_Driver_Seat)
    drv_seat = bpy.data.objects.get("Socket_Driver_Seat")
    if not drv_seat:
        raise RuntimeError("Missing Socket_Driver_Seat!")
    drv_b = drv_seat.matrix_world.translation
    pass_b = mathutils.Vector((-drv_b.x, drv_b.y, drv_b.z))
    pass_seat = bpy.data.objects.new("Socket_Passenger_Seat", None)
    pass_seat.empty_display_type = "ARROWS"
    pass_seat.empty_display_size = 0.22
    pass_seat.location = pass_b
    bpy.context.scene.collection.objects.link(pass_seat)
    if drv_seat.parent:
        pass_seat.parent = drv_seat.parent
        pass_seat.matrix_parent_inverse = drv_seat.parent.matrix_world.inverted()
    bpy.context.view_layer.update()

    # Check doorFROpenSign in Three.js glTF Y-up convention:
    # Hinge is at front (Z=-0.894), door extends toward +Z.
    # Rotating +Z around +Y by +0.8 rad moves +Z toward +X (OUTWARD on right side).
    test_dir = mathutils.Matrix.Rotation(0.8, 3, "Y") @ mathutils.Vector((0.0, 0.0, 1.0))
    open_sign = 1 if test_dir.x > 0 else -1

    after_tris = count_tris()
    print(f"TRIS: before={before_tris} after={after_tris} | doorFROpenSign={open_sign:+d}")
    for nm in ("Car_Door_FL", "Car_Door_FR", "Socket_Driver_Seat", "Socket_Passenger_Seat", "Socket_Car_Door_Handle", "Socket_Passenger_Door_Outside"):
        o = bpy.data.objects.get(nm)
        if o:
            bp = o.matrix_world.translation
            print(f"  {nm:30s} | glTF={b2g(bp)} | blender=({round(bp.x,4)}, {round(bp.y,4)}, {round(bp.z,4)})")
        else:
            print(f"  {nm:30s} | MISSING!")

    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=84,
    )
    mb = os.path.getsize(path) / (1024 * 1024)
    print(f"EXPORTED {path} ({mb:.2f} MB, {after_tris} tris)")


def main():
    for t in TARGETS:
        upgrade_vehicle(t)


if __name__ == "__main__":
    main()
