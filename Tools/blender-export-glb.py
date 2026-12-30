import argparse
import json
import math
import os
import sys
import bpy
from mathutils import Vector


REQUIRED_CAR_NODES = [
    "Car_Root",
    "Car_Door_FL",
    "Car_Steering_Wheel",
    "Car_Wheel_FL",
    "Car_Wheel_FR",
    "Car_Wheel_RL",
    "Car_Wheel_RR",
    "Socket_Driver_Eye",
    "Socket_Car_Door_Handle",
    "Socket_Steering_L",
    "Socket_Steering_R",
]

STANDARD_SHAPE_KEYS = [
    "mouthOpen",
    "eyeBlinkL",
    "eyeBlinkR",
    "browDown",
    "browUp",
    "mouthTense",
]


def parse_cli_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []

    parser = argparse.ArgumentParser(
        description="Validate and export Blender scene/vehicle/character to Three.js r188 .glb"
    )
    parser.add_argument(
        "--out",
        required=True,
        help="Output .glb path (e.g. assets/sets/posto_vale.glb)",
    )
    parser.add_argument(
        "--kind",
        choices=["set", "vehicle", "character", "prop"],
        default="set",
        help="Asset category for validation rules",
    )
    parser.add_argument(
        "--max-tex",
        type=int,
        default=1024,
        help="Maximum texture width/height in pixels (default 1024; use 2048 for large valley terrain)",
    )
    parser.add_argument(
        "--draco",
        action="store_true",
        help="Enable Draco mesh compression during glTF export",
    )
    parser.add_argument(
        "--selected-only",
        action="store_true",
        help="Export only selected objects",
    )
    parser.add_argument(
        "--enforce-matte",
        action="store_true",
        help="Clamp low roughness (<0.55) to 0.72 on Principled BSDF materials for F2F look",
    )
    return parser.parse_args(argv)


def get_target_objects(selected_only):
    if selected_only:
        return list(bpy.context.selected_objects)
    return [obj for obj in bpy.context.scene.objects if obj.visible_get()]


def compute_scene_stats(objects):
    total_tris = 0
    unapplied_scales = []
    has_shape_keys = False
    shape_keys_found = set()
    sockets = []
    car_nodes = []
    armatures = []

    min_v = Vector((math.inf, math.inf, math.inf))
    max_v = Vector((-math.inf, -math.inf, -math.inf))

    depsgraph = bpy.context.evaluated_depsgraph_get()

    for obj in objects:
        if obj.name.startswith("Socket_"):
            sockets.append(obj.name)
        if obj.name.startswith("Car_"):
            car_nodes.append(obj.name)
        if obj.type == "ARMATURE":
            armatures.append(obj.name)

        sx, sy, sz = obj.scale
        if (
            abs(sx - 1.0) > 1e-3
            or abs(sy - 1.0) > 1e-3
            or abs(sz - 1.0) > 1e-3
        ):
            unapplied_scales.append(
                {"name": obj.name, "scale": [round(sx, 4), round(sy, 4), round(sz, 4)]}
            )

        if obj.type == "MESH":
            if obj.data.shape_keys and obj.data.shape_keys.key_blocks:
                has_shape_keys = True
                for kb in obj.data.shape_keys.key_blocks:
                    if kb.name != "Basis":
                        shape_keys_found.add(kb.name)

            eval_obj = obj.evaluated_get(depsgraph)
            eval_mesh = eval_obj.to_mesh()
            try:
                eval_mesh.calc_loop_triangles()
                total_tris += len(eval_mesh.loop_triangles)
            finally:
                eval_obj.to_mesh_clear()

            for corner in obj.bound_box:
                world_corner = obj.matrix_world @ Vector(corner)
                min_v.x = min(min_v.x, world_corner.x)
                min_v.y = min(min_v.y, world_corner.y)
                min_v.z = min(min_v.z, world_corner.z)
                max_v.x = max(max_v.x, world_corner.x)
                max_v.y = max(max_v.y, world_corner.y)
                max_v.z = max(max_v.z, world_corner.z)

    if math.isinf(min_v.x):
        dimensions = [0.0, 0.0, 0.0]
        bounds_min = [0.0, 0.0, 0.0]
        bounds_max = [0.0, 0.0, 0.0]
    else:
        dimensions = [
            round(max_v.x - min_v.x, 3),
            round(max_v.y - min_v.y, 3),
            round(max_v.z - min_v.z, 3),
        ]
        bounds_min = [round(min_v.x, 3), round(min_v.y, 3), round(min_v.z, 3)]
        bounds_max = [round(max_v.x, 3), round(max_v.y, 3), round(max_v.z, 3)]

    return {
        "totalTriangles": total_tris,
        "hasShapeKeys": has_shape_keys,
        "shapeKeysFound": sorted(shape_keys_found),
        "sockets": sorted(sockets),
        "carNodes": sorted(car_nodes),
        "armatures": sorted(armatures),
        "unappliedScales": unapplied_scales,
        "dimensionsBlenderXYZ": dimensions,
        "boundsMinBlenderXYZ": bounds_min,
        "boundsMaxBlenderXYZ": bounds_max,
    }


def downscale_large_images_in_memory(max_tex):
    resized = []
    for img in bpy.data.images:
        if img.type != "IMAGE":
            continue
        w, h = img.size[0], img.size[1]
        if w == 0 or h == 0:
            continue
        if max(w, h) > max_tex:
            scale = max_tex / float(max(w, h))
            new_w = max(2, int(round(w * scale / 2.0) * 2))
            new_h = max(2, int(round(h * scale / 2.0) * 2))
            img.scale(new_w, new_h)
            resized.append({"image": img.name, "from": [w, h], "to": [new_w, new_h]})
    return resized


def enforce_matte_materials():
    adjusted = []
    for mat in bpy.data.materials:
        if not mat.use_nodes or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                rough_input = node.inputs.get("Roughness")
                if rough_input and not rough_input.is_linked:
                    if rough_input.default_value < 0.55:
                        old_val = round(rough_input.default_value, 3)
                        rough_input.default_value = 0.72
                        adjusted.append(
                            {"material": mat.name, "roughnessFrom": old_val, "roughnessTo": 0.72}
                        )
    return adjusted


def collect_warnings(kind, stats):
    warnings = []

    if kind == "set" and stats["totalTriangles"] > 65000:
        warnings.append(
            f"Set triangle count is high ({stats['totalTriangles']} > 65000); consider decimation for fast 30fps integrated GPU render."
        )
    if kind == "character" and stats["totalTriangles"] > 20000:
        warnings.append(
            f"Character triangle count is high ({stats['totalTriangles']} > 20000); target 4k-15k triangles."
        )

    if stats["unappliedScales"]:
        names = ", ".join(item["name"] for item in stats["unappliedScales"][:8])
        warnings.append(
            f"Objects with unapplied scale detected ({len(stats['unappliedScales'])}): {names}. Apply Scale (Ctrl+A) in Blender to avoid socket/physics mismatch."
        )

    if stats["boundsMinBlenderXYZ"][2] < -0.15 or stats["boundsMinBlenderXYZ"][2] > 0.15:
        if kind in ("character", "vehicle"):
            warnings.append(
                f"Lowest Z in Blender is {stats['boundsMinBlenderXYZ'][2]}m (expected near 0.0m ground plane)."
            )

    if kind == "vehicle":
        present = set(stats["carNodes"] + stats["sockets"])
        missing = [n for n in REQUIRED_CAR_NODES if n not in present]
        if missing:
            warnings.append(f"Missing required vehicle nodes/sockets: {', '.join(missing)}")

    if kind == "character":
        if not stats["armatures"]:
            warnings.append("No Armature found on character asset.")
        missing_keys = [k for k in STANDARD_SHAPE_KEYS if k not in stats["shapeKeysFound"]]
        if missing_keys:
            warnings.append(
                f"Character missing optional standard Shape Keys ({', '.join(missing_keys)}); engine will use Jaw bone / head-accent fallback."
            )

    return warnings


def build_catalog_snippet(kind, out_rel_path, stats):
    stem = os.path.splitext(os.path.basename(out_rel_path))[0]
    if kind == "set":
        return {
            stem: {
                "file": out_rel_path.replace("\\", "/"),
                "type": "exterior",
                "defaultMood": "day_overcast",
                "defaultFog": "subtle",
                "sockets": {s.replace("Socket_", "").lower(): s for s in stats["sockets"]},
            }
        }
    if kind == "vehicle":
        return {
            stem: {
                "file": out_rel_path.replace("\\", "/"),
                "forwardAxis": "-z",
                "wheelRadius": 0.33,
                "sockets": {s: s for s in stats["sockets"]},
            }
        }
    if kind == "character":
        return {
            stem: {
                "file": out_rel_path.replace("\\", "/"),
                "rigType": "humanoid",
                "heightMeters": stats["dimensionsBlenderXYZ"][2],
                "forwardAxis": "+z",
                "shapeKeysFound": stats["shapeKeysFound"],
            }
        }
    return {
        stem: {
            "file": out_rel_path.replace("\\", "/"),
            "sockets": {s: s for s in stats["sockets"]},
        }
    }


def main():
    args = parse_cli_args()
    out_abs = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    target_objects = get_target_objects(args.selected_only)
    stats = compute_scene_stats(target_objects)
    resized_images = downscale_large_images_in_memory(args.max_tex)
    matte_adjustments = enforce_matte_materials() if args.enforce_matte else []
    warnings = collect_warnings(args.kind, stats)

    # IMPORTANT: In Blender's glTF exporter, export_apply=True strips Shape Keys.
    export_apply = not stats["hasShapeKeys"]
    if stats["hasShapeKeys"]:
        warnings.append(
            "Shape Keys detected: exporting with export_apply=False to preserve morph targets. Ensure modifiers are applied manually if needed."
        )

    export_kwargs = {
        "filepath": out_abs,
        "export_format": "GLB",
        "use_selection": args.selected_only,
        "export_yup": True,
        "export_apply": export_apply,
        "export_texcoords": True,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_skins": True,
        "export_morph": True,
        "export_morph_normal": True,
        "export_animations": True,
        "export_draco_mesh_compression_enable": bool(args.draco),
    }

    bpy.ops.export_scene.gltf(**export_kwargs)

    rel_path = os.path.relpath(out_abs, os.getcwd()).replace("\\", "/")
    snippet = build_catalog_snippet(args.kind, rel_path, stats)
    snippet_path = os.path.splitext(out_abs)[0] + ".catalog-snippet.json"
    with open(snippet_path, "w", encoding="utf-8") as fp:
        json.dump(snippet, fp, indent=2, ensure_ascii=False)

    report = {
        "status": "ok",
        "kind": args.kind,
        "exportedGlb": rel_path,
        "catalogSnippet": os.path.relpath(snippet_path, os.getcwd()).replace("\\", "/"),
        "fileSizeKB": round(os.path.getsize(out_abs) / 1024.0, 1),
        "stats": stats,
        "resizedImages": resized_images,
        "matteAdjustments": matte_adjustments,
        "warnings": warnings,
    }
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()