"""Build and round-trip the BO! Block Isle toy assets with Blender 5.0.

Author in Blender units with Z up and -Y forward. The glTF exporter maps
(x, y, z) to (x, z, -y), with one root at the authored game pivot.
"""

import argparse
import json
import math
import struct
import sys
from math import cos, pi, sin
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector


OUTPUT = Path(__file__).resolve().parents[2] / "public" / "models"
PALETTE = {
    "soil": "D78B44", "soil_hole": "8F5122",
    "grass": "87CF4E", "grass_sprout": "9CE060", "grass_tuft": "4DA137",
    "leaf_mid": "55A63A", "leaf_bright": "7FD655",
    "pig_pink": "F3869E", "pig_ear": "E86A89", "pig_cheek": "E95578",
    "pig_snout": "F796AC", "pig_nostril": "C54C6B", "pig_eye": "2C1C21",
    "house_white": "FAF8F0", "toy_blue": "3598FA", "toy_blue_deep": "2573D9",
    "button_base": "EEF4FA", "amber": "F8B62D",
    "pipe_green": "61AE43", "pipe_coral": "F06A4E",
    "pipe_dark": "24491A", "pipe_coral_dark": "4A1E15",
    "wood_brown": "A54A31", "wood_rung": "B55338", "wood_end": "CE7E56",
    "wood_trunk": "9E4830", "wood_beam": "8F3D27",
    "crate_amber": "DF9642", "crate_cream": "FAF6EC",
    "plaque_frame": "B5AFA9", "plaque_white": "F9FAF7",
    "plaque_green": "5FB648", "plaque_red": "E5433A", "plaque_lime": "C8DF46",
    "water": "5CA7F7", "balloon_rope": "5B766C", "balloon_pink": "F58FA6",
    "balloon_blue": "7AD7FA", "dot_yellow": "F8BC32", "dot_blue": "3598FA",
    "dot_pink": "F58FA6", "flag_pole": "B5AFA9",
    "daisy_white": "FFFFFF", "daisy_stem": "59AC3E", "daisy_center": "F9C623",
    "spring_gold": "F5C85B", "spring_coral": "F15B50", "badge_white": "FFFDF7",
    "cookie": "F2C98A", "cookie_crack": "C98A4B", "ice": "8CE4FF",
    "ice_glint": "F2FCFF", "button_lilac": "9B7BF7", "gear_mint": "7ED9C2",
    "buddy_caramel": "F5B971", "buddy_cream": "FFF3DB", "buddy_ear": "E0974A",
    "buddy_nose": "8C4B28", "buddy_blush": "EE8462",
    "duck_yellow": "FFD64D", "duck_bill": "F47B42", "duck_key": "F3C44F",
    "geyser_water": "58B8FF", "belt_pink": "FF9BB5",
    "magnet_red": "EA5455", "magnet_blue": "3B9EFF", "magnet_silver": "DCE6F2",
    "sticker_gold": "FFD23F", "crown_gold": "FFD23F", "straw": "F7D77E",
    "crown_gem": "F46B92", "bow_pink": "FF7FA8",
}
MATERIAL_FINISHES = {
    "spring_gold": (0.28, 0.08), "spring_coral": (0.24, 0.36),
    "cookie": (0.44, 0.08), "ice": (0.09, 0.90),
    "button_lilac": (0.24, 0.36), "gear_mint": (0.34, 0.08),
    "buddy_caramel": (0.34, 0.24), "duck_yellow": (0.30, 0.28),
    "duck_bill": (0.30, 0.28), "duck_key": (0.25, 0.28),
    "geyser_water": (0.12, 0.90), "belt_pink": (0.30, 0.25),
    "magnet_silver": (0.22, 0.25), "sticker_gold": (0.20, 0.50),
    "crown_gold": (0.20, 0.32), "crown_gem": (0.22, 0.40),
    "bow_pink": (0.32, 0.24),
}
METALLIC = {
    "spring_gold": 0.25, "duck_key": 0.35, "magnet_silver": 0.35,
    "sticker_gold": 0.25, "crown_gold": 0.30,
}
TRANSMISSION = {"geyser_water": 0.55}
GLOSSY = {
    "toy_blue", "toy_blue_deep", "house_white", "button_base", "pipe_green",
    "pipe_coral", "amber", "water", "balloon_blue", "balloon_pink",
}
FRONT = (0, -1, 0)
RIGHT = (1, 0, 0)
FRONT_ROTATION = (pi / 2, 0, 0)


def linear_rgba(hex_value):
    def linear(channel):
        if channel <= 0.04045:
            return channel / 12.92
        return ((channel + 0.055) / 1.055) ** 2.4

    return (*(linear(int(hex_value[i:i + 2], 16) / 255) for i in (0, 2, 4)), 1.0)


def material_parameters(name):
    if name in MATERIAL_FINISHES:
        return MATERIAL_FINISHES[name]
    return (0.24, 0.32) if name in GLOSSY else (0.42, 0.08)


def toy_material(name):
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    material = bpy.data.materials.new(name)
    if material.node_tree is None:
        material.use_nodes = True
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    color = linear_rgba(PALETTE[name])
    roughness, coat = material_parameters(name)
    material.diffuse_color = color
    material.roughness = roughness
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = METALLIC.get(name, 0.0)
    bsdf.inputs["Roughness"].default_value = roughness
    if name in TRANSMISSION:
        bsdf.inputs["Transmission Weight"].default_value = TRANSMISSION[name]
    coat_input = bsdf.inputs.get("Coat Weight") or bsdf.inputs.get("Clearcoat")
    if coat_input is not None:
        coat_input.default_value = coat
    coat_roughness = bsdf.inputs.get("Coat Roughness") or bsdf.inputs.get("Clearcoat Roughness")
    if coat_roughness is not None:
        coat_roughness.default_value = 0.18
    return material


def bake(obj):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = bpy.data.meshes.new_from_object(evaluated, depsgraph=depsgraph)
    old_data = obj.data
    obj.modifiers.clear()
    obj.data = mesh
    bpy.data.meshes.remove(old_data)
    mesh.name = obj.name


def bevel_modifier(obj, width, segments):
    modifier = obj.modifiers.new("Rounded edges", "BEVEL")
    modifier.width = width
    modifier.segments = segments
    modifier.limit_method = "ANGLE"
    modifier.angle_limit = math.radians(35)
    # Polygonal approximations of continuous arcs have very short adjacent edges.
    # Sizes are chosen per part so unrelated edges never meet during beveling.
    modifier.use_clamp_overlap = False
    return modifier


def smooth(obj, weighted=False):
    obj.data.shade_smooth()
    if weighted:
        normals = obj.modifiers.new("Weighted corner normals", "WEIGHTED_NORMAL")
        normals.mode = "FACE_AREA"
        normals.weight = 25
        bake(obj)
    return obj


def link_mesh(name, mesh, loc, material, bevel, segments, rotation):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    if isinstance(rotation, Quaternion):
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = rotation
    elif rotation is not None:
        obj.rotation_euler = rotation
    if material is not None:
        mesh.materials.append(toy_material(material))
    if bevel:
        bevel_modifier(obj, bevel, segments)
        bake(obj)
    return smooth(obj, weighted=bool(bevel))


def mesh_object(name, verts, faces, loc, material, bevel=0, segments=4, rotation=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    return link_mesh(name, mesh, loc, material, bevel, segments, rotation)


def bmesh_object(name, bm, loc, material, bevel=0, segments=4, rotation=None):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return link_mesh(name, mesh, loc, material, bevel, segments, rotation)


def box(name, size, loc, material, bevel=0.035, segments=4, rotation=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=list(bm.verts))
    return bmesh_object(name, bm, loc, material, bevel, segments, rotation)


def cylinder(name, radius, depth, loc, material, bevel=0.02, sides=48,
             axis=(0, 0, 1), top_radius=None, segments=4):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=sides,
                          radius1=radius, radius2=radius if top_radius is None else top_radius,
                          depth=depth)
    rotation = Vector((0, 0, 1)).rotation_difference(Vector(axis).normalized())
    return bmesh_object(name, bm, loc, material, bevel, segments, rotation)


def rod(name, start, end, radius, material, bevel=None, sides=32):
    start, end = Vector(start), Vector(end)
    delta = end - start
    if bevel is None:
        bevel = min(radius * 0.82, delta.length * 0.24)
    return cylinder(name, radius, delta.length, (start + end) / 2, material,
                    bevel=bevel, sides=sides, axis=delta)


def ellipsoid(name, radii, loc, material, rotation=None, segments=(48, 24)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments[0], v_segments=segments[1], radius=1.0)
    bmesh.ops.scale(bm, vec=Vector(radii), verts=list(bm.verts))
    return bmesh_object(name, bm, loc, material, rotation=rotation)


def drop(name, radii, loc, material, taper=0.30):
    """Round lower belly and a tapered upper end, with a continuous smooth silhouette."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=28, radius=1.0)
    for vert in bm.verts:
        height = vert.co.z
        width = 1 - taper * height
        vert.co.x *= radii[0] * width
        vert.co.y *= radii[1] * width
        vert.co.z *= radii[2]
    return bmesh_object(name, bm, loc, material)


def tube(name, points, radius, material, sides=12):
    """Sweep a round profile along an authored centerline with hemispherical ends."""
    points = [Vector(point) for point in points]
    tangents = [(points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
                for i in range(len(points))]
    rings = [(point, tangent, radius) for point, tangent in zip(points, tangents)]
    angles = [pi / 2 * i / 5 for i in range(1, 5)]
    for index, sign in ((0, -1), (-1, 1)):
        cap = [(points[index] + sign * radius * sin(angle) * tangents[index],
                tangents[index], radius * cos(angle)) for angle in angles]
        if sign < 0:
            rings = cap[::-1] + rings
        else:
            rings.extend(cap)
    # Transport the frame so long sweeps and spirals do not twist at axis changes.
    tangent = rings[0][1]
    guide = min((Vector(axis) for axis in ((1, 0, 0), (0, 1, 0), (0, 0, 1))),
                key=lambda axis: abs(axis.dot(tangent)))
    normal = tangent.cross(guide).normalized()
    verts = []
    for center, next_tangent, ring_radius in rings:
        normal = tangent.rotation_difference(next_tangent) @ normal
        tangent = next_tangent
        binormal = tangent.cross(normal).normalized()
        for i in range(sides):
            angle = 2 * pi * i / sides
            verts.append(center + ring_radius * (normal * cos(angle) + binormal * sin(angle)))
    faces = loop_faces(len(rings), sides)
    for index, sign, offset in ((0, -1, 0), (-1, 1, (len(rings) - 1) * sides)):
        pole = len(verts)
        verts.append(points[index] + sign * radius * tangents[index])
        faces.extend((offset + i, offset + (i + 1) % sides, pole) for i in range(sides))
    return mesh_object(name, verts, faces, (0, 0, 0), material)


def loop_faces(loop_count, sides, closed=False):
    return [(ring * sides + i, ring * sides + (i + 1) % sides,
             ((ring + 1) % loop_count) * sides + (i + 1) % sides,
             ((ring + 1) % loop_count) * sides + i)
            for ring in range(loop_count if closed else loop_count - 1)
            for i in range(sides)]


def lathe(name, profile, loc, material, sides=64, bevel=0, axis=(0, 0, 1), closed=False):
    verts = [(radius * cos(2 * pi * i / sides), radius * sin(2 * pi * i / sides), height)
             for radius, height in profile for i in range(sides)]
    faces = loop_faces(len(profile), sides, closed)
    if not closed:
        faces += [tuple(range(sides)), tuple(range(len(verts) - sides, len(verts)))]
    rotation = Vector((0, 0, 1)).rotation_difference(Vector(axis).normalized())
    return mesh_object(name, verts, faces, loc, material, bevel, rotation=rotation)


def ring(name, outer, inner, depth, loc, material, bevel=0.015, axis=(0, 0, 1), sides=64):
    low, high = -depth / 2, depth / 2
    profile = [(inner, low), (outer, low), (outer, high), (inner, high)]
    return lathe(name, profile, loc, material, sides, bevel, axis, closed=True)


def prism(name, profile, depth, loc, material, bevel, segments=4, rotation=None):
    count = len(profile)
    verts = [(x, y, height) for height in (-depth / 2, depth / 2) for x, y in profile]
    faces = [tuple(range(count)), tuple(range(count, count * 2))] + loop_faces(2, count)
    return mesh_object(name, verts, faces, loc, material, bevel, segments, rotation)


def rounded_rectangle(width, height, radius, arc_steps=8):
    points = []
    for corner, (x_sign, y_sign) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        cx, cy = x_sign * (width / 2 - radius), y_sign * (height / 2 - radius)
        for step in range(arc_steps + 1):
            angle = (corner + step / arc_steps) * pi / 2
            points.append((cx + radius * cos(angle), cy + radius * sin(angle)))
    return points


def rectangular_ring(name, outer, inner, depth, loc, material, bevel):
    verts = [(x, y, z) for z, outline in ((-depth / 2, inner), (-depth / 2, outer),
                                          (depth / 2, outer), (depth / 2, inner))
             for x, y in outline]
    return mesh_object(name, verts, loop_faces(4, len(outer), closed=True), loc, material, bevel)


def subtract(obj, cutter):
    modifier = obj.modifiers.new("Recess", "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.solver = "EXACT"
    modifier.material_mode = "TRANSFER"
    modifier.object = cutter
    bake(obj)
    cutter_mesh = cutter.data
    bpy.data.objects.remove(cutter, do_unlink=True)
    bpy.data.meshes.remove(cutter_mesh)
    return obj


def empty(name, loc=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    return obj


def parent_keep(obj, parent):
    bpy.context.view_layer.update()
    world = obj.matrix_world.copy()
    obj.parent = parent
    obj.matrix_world = world


def build_grass_cap():
    box("Turf", (0.98, 0.98, 0.20), (0, 0, -0.10), "grass", 0.055)
    for index, (x, y) in enumerate(((-0.35, 0.34), (-0.26, 0.375)), 1):
        ellipsoid(f"Sprout {index}", (0.032, 0.032, 0.022), (x, y, 0.013), "grass_sprout")


def build_soil_plain():
    return box("Soil", (0.96, 0.96, 0.80), (0, 0, -0.60), "soil", 0.065)


def build_soil_studs():
    build_soil_plain()
    for column, x in enumerate((-0.21, 0.21), 1):
        for row, z in enumerate((-0.79, -0.41), 1):
            cylinder(f"Stud {row}.{column}", 0.11, 0.091, (x, -0.4995, z),
                     "soil", bevel=0.025, axis=FRONT)


def soil_socket(radius, depth, rim, floor_round, interior):
    soil = build_soil_plain()
    # The cutter begins outside the face. Its curved profile rolls the entrance
    # into the wall and the wall into the floor without beveling boolean edges.
    profile = [(radius, -0.09)]
    for step in range(9):
        angle = (pi / 2) * step / 8
        profile.append((radius - rim * sin(angle), rim * (1 - cos(angle))))
    wall_radius = radius - rim
    for step in range(9):
        angle = (pi / 2) * step / 8
        profile.append((wall_radius - floor_round * (1 - cos(angle)),
                        depth - floor_round * (1 - sin(angle))))
    # The cutter local axis points inward (+Y), the opposite of front.
    cutter = lathe("Socket cutter", profile, (0, -0.48, -0.60), "soil", sides=96, axis=(0, 1, 0))
    if interior != "soil":
        cutter.data.materials.append(toy_material(interior))
        for polygon in cutter.data.polygons:
            inward = polygon.center.z
            if inward > rim + 0.001:
                polygon.material_index = 1
    subtract(soil, cutter)
    # Preserve flat front normals while letting the many rim segments shade smoothly.
    soil.data.set_sharp_from_angle(angle=math.radians(30))


def build_soil_recess():
    soil_socket(0.26, 0.045, 0.018, 0.017, "soil")


def build_soil_hollow():
    soil_socket(0.30, 0.26, 0.032, 0.035, "soil_hole")


def build_soil_spout():
    build_soil_plain()
    ring("Caramel flange", 0.11, 0.081, 0.08, (0.515, 0, -0.60), "soil",
         bevel=0.013, axis=RIGHT)
    ellipsoid("Blue nozzle", (0.11, 0.11, 0.11), (0.505, 0, -0.60), "toy_blue")
    drop("Upper drop", (0.042, 0.041, 0.077), (0.68, -0.05, -0.78), "water", taper=0.46)
    drop("Lower drop", (0.031, 0.030, 0.059), (0.74, 0.04, -1.05), "water", taper=0.46)


def build_bo_plaque():
    frame = rectangular_ring("Warm gray frame", rounded_rectangle(0.82, 0.82, 0.09),
                             rounded_rectangle(0.69, 0.69, 0.035), 0.07,
                             (0, -0.035, 0), "plaque_frame", 0.013)
    frame.rotation_euler = FRONT_ROTATION
    box("Ivory insert", (0.712, 0.044, 0.712), (0, -0.034, 0), "plaque_white", 0.018)
    # Each half is an extruded solid. Their touching diameters in O and flats
    # in B produce a fine seam as the 0.012 roundovers roll into one another.
    b_profile = [(0.147 * cos(-pi / 2 + pi * i / 32),
                  0.137 * sin(-pi / 2 + pi * i / 32)) for i in range(33)]
    for label, z, color in (("B upper", 0.137, "plaque_green"),
                            ("B lower", -0.137, "plaque_red")):
        prism(label, b_profile, 0.035, (-0.282, -0.069, z), color, 0.012,
              rotation=FRONT_ROTATION)
    for label, start, color in (("O upper", 0, "plaque_lime"),
                                ("O lower", pi, "plaque_green")):
        profile = [(0.155 * cos(start + pi * i / 40), 0.155 * sin(start + pi * i / 40))
                   for i in range(41)]
        prism(label, profile, 0.035, (0.112, -0.069, 0), color, 0.012,
              rotation=FRONT_ROTATION)


def folded_ear(side):
    name = "Left fold ear" if side < 0 else "Right fold ear"
    profile = [(side * x, y) for x, y in ((-0.092, -0.051), (0.098, -0.051), (0.039, 0.180))]
    ear = prism(name, profile, 0.064, (side * 0.19, -0.22, 0.57), "pig_ear", 0.022, 5)
    # Cross-sections through the already rounded solid let the fold bend smoothly
    # across its broad faces and through the tip without creasing the perimeter.
    bm = bmesh.new()
    bm.from_mesh(ear.data)
    for step in range(10):
        bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces),
                              dist=0.00001, plane_co=(0, 0.033 + 0.014 * step, 0),
                              plane_no=(0, 1, 0))
    shoulder, bend_radius, initial_angle = 0.033, 0.076, 0.20
    for vertex in bm.verts:
        x, along, thickness = vertex.co
        travel = max(0, along - shoulder)
        angle = initial_angle + travel / bend_radius
        upright = along - travel
        forward = upright * sin(initial_angle) + bend_radius * (cos(initial_angle) - cos(angle))
        height = upright * cos(initial_angle) + bend_radius * (sin(angle) - sin(initial_angle))
        vertex.co = (x, -forward - thickness * cos(angle), height - thickness * sin(angle))
    bm.to_mesh(ear.data)
    bm.free()
    ear.data.update()
    # Drop the undeformed custom normals and let the curved mesh recalculate them.
    if ear.data.has_custom_normals:
        ear.data.normals_split_custom_set([(0, 0, 0)] * len(ear.data.loops))
    smooth(ear)


def build_piggy():
    box("Candy body", (0.68, 0.64, 0.56), (0, 0, 0.30), "pig_pink", 0.11, 5)
    for side, side_name in ((-1, "Left"), (1, "Right")):
        for y, end_name in ((-0.205, "front"), (0.205, "rear")):
            ellipsoid(f"{side_name} {end_name} hoof", (0.067, 0.073, 0.030),
                      (side * 0.213, y, 0.030), "pig_ear")
        folded_ear(side)
        x = side * 0.18
        box(f"{side_name} brow", (0.11, 0.042, 0.042), (x, -0.325, 0.39),
            "pig_ear", 0.020, 5, rotation=(0, -side * 0.10, 0))
        arch = [(x + 0.052 * cos(pi * i / 32), -0.328, 0.27 + 0.052 * sin(pi * i / 32))
                for i in range(33)]
        tube(f"{side_name} smiling eye", arch, 0.011, "pig_eye", sides=16)
        ellipsoid(f"{side_name} cheek", (0.045, 0.018, 0.045),
                  (side * 0.24, -0.322, 0.18), "pig_cheek")
    ellipsoid("Oval snout", (0.115, 0.045, 0.0725), (0, -0.34, 0.21), "pig_snout")
    for x, side_name in ((-0.052, "Left"), (0.052, "Right")):
        ellipsoid(f"{side_name} nostril", (0.020, 0.008, 0.025), (x, -0.382, 0.21), "pig_nostril")
    curl = [(0, 0.308, 0.22)]
    for i in range(65):
        t = i / 64
        angle = -pi / 2 + t * 2.33 * pi
        radius = 0.063 * (1 - t) + 0.015 * t
        curl.append((radius * cos(angle), 0.330 + t * 0.073, 0.283 + radius * sin(angle)))
    tube("Curled tail", curl, 0.022, "pig_ear", sides=16)


def build_button(color):
    box("Base", (0.74, 0.74, 0.09), (0, 0, 0.045), "button_base", 0.035)
    cap = box("Cap", (0.58, 0.58, 0.14), (0, 0, 0.14), color, 0.048)
    if color == "amber":
        mark = rectangular_ring("Cream inlay", rounded_rectangle(0.395, 0.395, 0.084),
                                rounded_rectangle(0.356, 0.356, 0.065), 0.012,
                                (0, 0, 0.210), "house_white", 0.004)
        parent_keep(mark, cap)
    return cap


def build_button_blue():
    build_button("toy_blue")


def build_button_amber():
    build_button("amber")


def build_bridge_plank():
    for index, y in enumerate((-0.32, 0.0, 0.32), 1):
        box(f"Plank {index}", (0.86, 0.27, 0.13), (0, y, -0.065), "wood_brown", 0.035)
    for x, side in ((-0.26, "Left"), (0.26, "Right")):
        box(f"{side} bearer", (0.13, 0.89, 0.09), (x, 0, -0.151), "wood_beam", 0.026)


def build_pipe(color, interior):
    cylinder("Barrel", 0.31, 0.46, (0, 0, 0.23), color, bevel=0.035, sides=32)
    # The collar wraps a 0.62 diameter barrel, so 0.38 is its outside radius.
    ring("Rounded hollow collar", 0.38, 0.249, 0.18, (0, 0, 0.45), color, 0.042)
    cylinder("Recessed dark opening", 0.254, 0.062, (0, 0, 0.459), interior, bevel=0.007, sides=64)


def build_pipe_green():
    build_pipe("pipe_green", "pipe_dark")


def build_pipe_coral():
    build_pipe("pipe_coral", "pipe_coral_dark")


def build_house_goal():
    first_floor = box(
        "First Floor", (1.42, 0.92, 0.68), (0, 0, 0.34), "house_white",
        bevel=0.065, segments=4,
    )
    box(
        "Second Floor", (1.38, 0.88, 0.58), (0, 0, 0.96), "house_white",
        bevel=0.065, segments=4,
    )

    # The sky-blue molding lines a blind pocket in the wall.
    door_z = 0.305
    subtract(first_floor, box(
        "Door Socket Cutter", (0.514, 0.30, 0.478), (0, -0.455, door_z),
        "house_white", bevel=0.036,
    ))
    door = box("Door", (0.56, 0.158, 0.52), (0, -0.45, door_z), "toy_blue", bevel=0.040)
    subtract(door, box(
        "Door Pocket Cutter", (0.432, 0.235, 0.404), (0, -0.512, door_z),
        "toy_blue", bevel=0.032,
    ))
    box("Deep Blue Door Recess", (0.421, 0.040, 0.393), (0, -0.389, door_z),
        "toy_blue_deep", bevel=0.018)

    for side, direction in (("Left", -1), ("Right", 1)):
        for level, wall_x, window_z in (("Lower", 0.710, 0.35), ("Upper", 0.690, 0.955)):
            name = f"{side} {level} Window"
            box(
                f"{name} Frame", (0.070, 0.310, 0.306),
                (direction * (wall_x + 0.005), 0, window_z), "house_white", bevel=0.026,
            )
            for column, pane_y in enumerate((-0.067, 0.067), start=1):
                for row, pane_z in enumerate((-0.066, 0.066), start=1):
                    box(
                        f"{name} Pane {row}-{column}", (0.037, 0.106, 0.105),
                        (direction * (wall_x + 0.0305), pane_y, window_z + pane_z),
                        "toy_blue", bevel=0.013,
                    )

    for side, x in (("Left", -0.44), ("Right", 0.44)):
        ellipsoid(f"{side} Rivet", (0.045, 0.027, 0.045), (x, -0.445, 0.80), "house_white")
    ring(
        "Porthole Rim", 0.130, 0.055, 0.075, (0, -0.45, 1.02),
        "house_white", bevel=0.010, axis=FRONT,
    )
    ellipsoid("Porthole Glass", (0.057, 0.018, 0.057), (0, -0.453, 1.02), "toy_blue_deep")

    # One continuous roof profile keeps the crest smooth across both pitches.
    roof_peak, eave_x, eave_y = 1.88, 0.88, 0.56
    roof_thickness, slope = 0.15, 0.58
    pitch = math.atan(slope)
    slope_scale = 1 / cos(pitch)
    outer_radius, inner_radius = 0.105, 0.065
    inner_peak = roof_peak - roof_thickness * slope_scale + (outer_radius - inner_radius) * (slope_scale - 1)

    def arch_z(x, peak, radius):
        if abs(x) <= radius * sin(pitch):
            return peak - radius + math.sqrt(radius * radius - x * x)
        return peak + radius * (slope_scale - 1) - abs(x) * slope

    def roof_arch(peak, radius):
        eave_z = arch_z(eave_x, peak, radius)
        arch = [(-eave_x, eave_z)]
        for index in range(11):
            angle = pitch * (index / 5 - 1)
            arch.append((radius * sin(angle), peak - radius + radius * cos(angle)))
        arch.append((eave_x, eave_z))
        return arch

    facade_rotation = (pi / 2, 0, 0)
    prism(
        "White Gable", [(-0.675, 1.195), (0.675, 1.195), (0.675, 1.366),
                        (0, 1.764), (-0.675, 1.366)],
        0.876, (0, 0, 0), "house_white", bevel=0.026, rotation=facade_rotation,
    )
    roof_profile = roof_arch(inner_peak, inner_radius) + roof_arch(roof_peak, outer_radius)[::-1]
    prism(
        "Gabled Roof", roof_profile, 2 * eave_y, (0, 0, 0), "toy_blue",
        bevel=0.045, segments=4, rotation=facade_rotation,
    )

    chimney_x, chimney_y = 0.36, -0.10
    chimney = box(
        "Chimney", (0.24, 0.24, 0.520), (chimney_x, chimney_y, 1.72),
        "toy_blue", bevel=0.031,
    )
    subtract(chimney, box(
        "Chimney Pocket Cutter", (0.138, 0.138, 0.244), (chimney_x, chimney_y, 1.930),
        "toy_blue", bevel=0.022,
    ))
    box(
        "Chimney Pocket Floor", (0.115, 0.115, 0.020), (chimney_x, chimney_y, 1.814),
        "toy_blue_deep", bevel=0.007,
    )

    balloons = empty("Balloons")
    balloon_specs = (
        ("White", "house_white", (-0.49, -0.135, 2.56), (0.211, 0.188, 0.249),
         (-0.16, -0.05, 1), (-0.180, -0.135), (-0.052, -0.018, 0)),
        ("Pink", "balloon_pink", (-0.095, 0.135, 2.94), (0.247, 0.211, 0.284),
         (0.07, 0.14, 1), (0.025, -0.050), (0.055, 0.020, 0)),
        ("Cyan", "balloon_blue", (0.43, -0.080, 2.70), (0.217, 0.194, 0.261),
         (0.17, -0.025, 1), (0.190, -0.258), (0.044, -0.035, 0)),
    )
    for name, material, center, radii, lean, anchor, bow in balloon_specs:
        axis = Vector(lean).normalized()
        balloon = drop(f"{name} Balloon", radii, center, material, taper=-0.22)
        balloon.rotation_mode = 'QUATERNION'
        balloon.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(axis)

        neck = Vector(center) - axis * (radii[2] - 0.006)
        knot = cylinder(
            f"{name} Knot", 0.027, 0.043, neck - axis * 0.014, material,
            bevel=0.005, sides=32, axis=axis, top_radius=0.013,
        )
        end = neck - axis * 0.031
        start = Vector((*anchor, arch_z(anchor[0], roof_peak, outer_radius) - 0.007))
        bow_offset = Vector(bow)
        points = []
        for index in range(17):
            t = index / 16
            points.append(start.lerp(end, t) + bow_offset * sin(pi * t))
        string = tube(f"{name} String", points, 0.012, "balloon_rope")
        for obj in (balloon, knot, string):
            parent_keep(obj, balloons)


def build_ladder():
    center_y = -0.05
    rail_radius = 0.048
    for side, x in (("Left", -0.22), ("Right", 0.22)):
        tube(
            f"{side} Rail",
            [(x, center_y, -1.02 + rail_radius), (x, center_y, 0.08 - rail_radius)],
            rail_radius,
            "wood_brown",
            sides=32,
        )

    for index, z in enumerate((-0.18, -0.42, -0.66, -0.90), start=1):
        rod(
            f"Rung {index}", (-0.22, center_y, z), (0.22, center_y, z),
            0.036, "wood_rung", bevel=0.018,
        )


def build_crate_box():
    box("Amber Crate Body", (0.68, 0.68, 0.64), (0, 0, 0.32), "crate_amber", bevel=0.075)

    # The center cross joins the perimeter, leaving four amber panels exposed.
    columns = (-0.266, -0.217, -0.025, 0.025, 0.217, 0.266)
    rows = (-0.246, -0.198, -0.025, 0.025, 0.198, 0.246)
    vertices = [(x, y, z) for z in (-0.016, 0.016) for y in rows for x in columns]
    layer_size = len(columns) * len(rows)
    cells = {(x, y) for y in range(5) for x in range(5) if x % 2 == 0 or y % 2 == 0}
    faces = []
    for x, y in sorted(cells):
        lower_left = y * len(columns) + x
        upper_left = lower_left + len(columns)
        corners = (lower_left, lower_left + 1, upper_left + 1, upper_left)
        faces.append(tuple(reversed(corners)))
        faces.append(tuple(index + layer_size for index in corners))
        neighbors = ((x, y - 1), (x + 1, y), (x, y + 1), (x - 1, y))
        for edge, neighbor in enumerate(neighbors):
            if neighbor not in cells:
                start, end = corners[edge], corners[(edge + 1) % 4]
                faces.append((start, end, end + layer_size, start + layer_size))

    band_faces = (
        ("Front", (0, -0.342, 0.32), (pi / 2, 0, 0)),
        ("Right", (0.342, 0, 0.32), (pi / 2, 0, pi / 2)),
        ("Back", (0, 0.342, 0.32), (pi / 2, 0, pi)),
        ("Left", (-0.342, 0, 0.32), (pi / 2, 0, -pi / 2)),
    )
    for side, location, rotation in band_faces:
        mesh_object(
            f"{side} Cream Frame", vertices, faces, location, "crate_cream",
            bevel=0.010, segments=5, rotation=rotation,
        )


def build_tree_cube():
    cylinder("Trunk", 0.095, 0.44, (0, 0, 0.22), "wood_trunk", bevel=0.035)
    tube(
        "Right Branch", [(0.045, -0.009, 0.19), (0.123, -0.016, 0.258), (0.209, -0.021, 0.369)],
        0.045, "wood_trunk", sides=24,
    )
    box("Cube Canopy", (0.76, 0.76, 0.74), (0, 0, 0.76), "leaf_mid", bevel=0.11, segments=5)

    tile_groups = (
        ("Front", (pi / 2, 0, 0), ((-0.187, -0.398, 0.867), (-0.024, -0.398, 0.714), (0.161, -0.398, 0.928))),
        ("Right", (pi / 2, 0, pi / 2), ((0.398, -0.136, 0.604), (0.398, 0.113, 0.862))),
        ("Back", (pi / 2, 0, pi), ((-0.127, 0.398, 0.657), (0.142, 0.398, 0.866))),
        ("Left", (pi / 2, 0, -pi / 2), ((-0.398, -0.124, 0.651), (-0.398, 0.122, 0.878))),
        ("Top", (0, 0, 0), ((-0.167, -0.129, 1.148), (0.002, 0.083, 1.148), (0.186, 0.158, 1.148))),
    )
    for side, rotation, locations in tile_groups:
        for index, location in enumerate(locations, start=1):
            box(
                f"{side} Leaf Tile {index}", (0.13, 0.13, 0.06), location, "leaf_bright",
                bevel=0.022, rotation=rotation,
            )

    ground_dots = (
        ("Yellow", "dot_yellow", (-0.226, -0.138, 0.01), (0.026, 0.023, 0.01)),
        ("Blue", "dot_blue", (-0.100, -0.257, 0.01), (0.021, 0.019, 0.01)),
        ("Pink", "dot_pink", (0.176, -0.203, 0.01), (0.028, 0.024, 0.01)),
    )
    for color, material, location, radii in ground_dots:
        ellipsoid(f"{color} Ground Dot", radii, location, material)


def build_logs_prop():
    log_axis = (1, 0, 0)
    log_centers = ((-0.142, 0.15), (0.142, 0.15), (0, 0.411))
    for index, (y, z) in enumerate(log_centers, start=1):
        cylinder(
            f"Log {index} Bark", 0.15, 0.566, (0, y, z), "wood_brown",
            bevel=0.025, axis=log_axis, segments=5,
        )
        for side, x in (("Left", -0.272), ("Right", 0.272)):
            cylinder(
                f"Log {index} {side} Cut End", 0.131, 0.036, (x, y, z), "wood_end",
                bevel=0.011, axis=log_axis,
            )

    pole_base = Vector((-0.178, 0.149, 0.06))
    pole_top = Vector((0.025, 0.308, 0.724))
    tube("Leaning Flagpole", [pole_base, pole_top], 0.015, "flag_pole", sides=20)

    up = (pole_top - pole_base).normalized()
    across = (Vector((1, 0, 0)) - up * up.x).normalized()
    normal = across.cross(up)
    orientation = Matrix((across, up, normal)).transposed().to_quaternion()
    prism(
        "Rounded Yellow Flag", [(-0.012, -0.069), (0.205, 0.018), (-0.012, 0.105)],
        0.038, pole_base.lerp(pole_top, 0.82), "amber", bevel=0.015, segments=5,
        rotation=orientation,
    )


def _prop_shell(name, rings, bottom, top, material, location=(0, 0, 0), rotation=None):
    """Close a set of counterclockwise cross-sections with rounded poles."""
    sides = len(rings[0])
    vertices = [vertex for section in rings for vertex in section]
    bottom_index = len(vertices)
    top_index = bottom_index + 1
    vertices.extend((bottom, top))
    faces = []
    for section in range(len(rings) - 1):
        lower = section * sides
        upper = lower + sides
        for index in range(sides):
            following = (index + 1) % sides
            faces.append((lower + index, lower + following, upper + following, upper + index))
    top_ring = (len(rings) - 1) * sides
    for index in range(sides):
        following = (index + 1) % sides
        faces.append((bottom_index, following, index))
        faces.append((top_ring + index, top_ring + following, top_index))
    return mesh_object(name, vertices, faces, location, material, rotation=rotation)


def build_grass_tuft():
    leaves = (
        ("Left", (-0.027, -0.006), (-0.181, -0.035), 0.28, 0.057, 0.034, -0.21),
        ("Center", (-0.002, 0.024), (-0.021, 0.077), 0.38, 0.059, 0.035, 0.19),
        ("Right", (0.030, -0.017), (0.172, -0.054), 0.33, 0.062, 0.038, 0.33),
    )
    sections, sides = 24, 24
    for name, base, tip, height, width, thickness, yaw in leaves:
        rings = []
        for step in range(1, sections):
            ratio = (1 - cos(pi * step / sections)) / 2
            bend = ratio ** 2.25
            x = base[0] + bend * (tip[0] - base[0])
            y = base[1] + bend * (tip[1] - base[1])
            taper = sin(pi * ratio) ** 0.58 * (1.17 - 0.52 * ratio)
            section = []
            for index in range(sides):
                angle = 2 * pi * index / sides
                across = width * taper * cos(angle)
                depth = thickness * taper * sin(angle)
                section.append((
                    x + across * cos(yaw) - depth * sin(yaw),
                    y + across * sin(yaw) + depth * cos(yaw),
                    height * ratio,
                ))
            rings.append(section)
        _prop_shell(f"{name} Curved Grass Leaf", rings, (*base, 0), (*tip, height), "grass_tuft")


def build_daisy():
    cylinder("Flower Stem", 0.016, 0.14, (0, 0, 0.07), "daisy_stem", bevel=0.010)

    rotation = Quaternion((1, 0, 0), math.radians(25))
    center = Vector((0, 0, 0.15))
    # Broad scallops at the shoulder suggest petals in a single molded disc.
    petal_profile = (
        (0.033, -0.032), (0.073, -0.030), (0.109, -0.023), (0.132, -0.014),
        (0.140, -0.002), (0.137, 0.010), (0.125, 0.020), (0.107, 0.026),
        (0.077, 0.027), (0.040, 0.024),
    )
    rings = []
    for radius, z in petal_profile:
        section = []
        for index in range(96):
            angle = 2 * pi * index / 96
            scallop = (1 - cos(8 * angle)) / 2
            outline = radius * (1 - 0.115 * (radius / 0.14) ** 2 * scallop)
            section.append((outline * cos(angle), outline * sin(angle), z))
        rings.append(section)
    _prop_shell(
        "Rounded White Petal Disc", rings, (0, 0, -0.032), (0, 0, 0.023),
        "daisy_white", location=center, rotation=rotation,
    )
    ellipsoid(
        "Plush Yellow Center", (0.068, 0.068, 0.035), center + rotation @ Vector((0, 0, 0.027)),
        "daisy_center", rotation=rotation,
    )


def build_spring_pad():
    base = box("Base", (0.76, 0.76, 0.08), (0, 0, 0.04), "button_base", 0.036, 5)
    pad = box("Pad", (0.66, 0.66, 0.14), (0, 0, 0.23), "spring_coral", 0.057, 5)

    section = [(0.270 + 0.028 * cos(2 * pi * i / 20), 0.028 * sin(2 * pi * i / 20))
               for i in range(20)]
    for name, height in (("Lower spring ring", 0.098), ("Upper spring ring", 0.152)):
        coil = lathe(name, section, (0, 0, height), "spring_gold", closed=True)
        parent_keep(coil, base)

    # The longest point faces Blender -Y, which exports as Three.js +Z.
    arrow_outline = [(-0.104, -0.026), (0, -0.137), (0.104, -0.026),
                     (0.042, -0.026), (0.042, 0.107), (-0.042, 0.107), (-0.042, -0.026)]
    arrow = prism("Forward arrow", arrow_outline, 0.020, (0, 0, 0.303),
                  "badge_white", bevel=0.008, segments=5)
    parent_keep(arrow, pad)


def build_crumble_tile():
    box("Wafer", (0.96, 0.96, 0.22), (0, 0, -0.11), "cookie", 0.055, 5)
    cracks = (
        ("Cross crack X", [(-0.4, 0.012), (-0.19, -0.007), (0, 0),
                           (0.17, 0.018), (0.4, -0.012)], 0.012),
        ("Cross crack Y", [(0.014, -0.4), (-0.017, -0.20), (0, 0),
                           (-0.012, 0.19), (0.012, 0.4)], 0.011),
        ("Diagonal crack A", [(-0.37, -0.33), (-0.22, -0.29), (-0.18, -0.18),
                              (-0.017, -0.20)], 0.009),
        ("Diagonal crack B", [(0.17, 0.018), (0.27, 0.12), (0.24, 0.23),
                              (0.37, 0.34)], 0.009),
        ("Diagonal crack C", [(-0.19, -0.007), (-0.24, 0.15), (-0.36, 0.24)], 0.009),
    )
    for name, points, radius in cracks:
        tube(name, [(x, y, -0.004) for x, y in points], radius, "cookie_crack")

    crumbs = (
        ((-0.376, 0.366, -0.012), (0.063, 0.045, 0.044), 0.44),
        ((0.384, -0.355, -0.011), (0.053, 0.040, 0.038), -0.52),
        ((0.329, -0.395, -0.010), (0.027, 0.023, 0.030), 0.28),
    )
    for index, (center, size, yaw) in enumerate(crumbs, 1):
        box(f"Wafer crumb {index}", size, center, "cookie_crack", bevel=0.009,
            rotation=(0, 0, yaw))


def build_ice_tile():
    box("Ice slab", (0.98, 0.98, 0.20), (0, 0, -0.10), "ice", 0.055, 5)
    for index, (length, width, x, y) in enumerate(((0.48, 0.042, -0.06, 0.04),
                                                    (0.26, 0.033, 0.09, -0.06)), 1):
        prism(f"Glint {index}", rounded_rectangle(length, width, width / 2 - 0.003),
              0.020, (x, y, -0.002), "ice_glint", bevel=0.008,
              rotation=(0, 0, pi / 4))


def build_button_lilac():
    cap = build_button("button_lilac")
    arc = [(0.112 * cos(angle), 0.112 * sin(angle), 0.208)
           for angle in (-1.5 * pi * i / 48 for i in range(49))]
    curve = tube("Rotation arc", arc, 0.013, "badge_white", sides=16)
    tip = prism("Rotation arrowhead", [(-0.026, 0.073), (0.063, 0.112), (-0.026, 0.151)],
                0.020, (0, 0, 0.213), "badge_white", bevel=0.008, segments=5)
    for part in (curve, tip):
        parent_keep(part, cap)


def build_turntable_hub():
    # Rotate a single tooth and its preceding valley around the center eight times.
    tooth = [(0.384 * cos(pi / 8), -0.384 * sin(pi / 8)),
             (0.365, -0.119), (0.470, -0.073), (0.470, 0.073), (0.365, 0.119)]
    outline = [(x * cos(angle) - y * sin(angle), x * sin(angle) + y * cos(angle))
               for angle in (index * pi / 4 for index in range(8)) for x, y in tooth]
    gear = prism("Eight-tooth gear", outline, 0.24, (0, 0, -0.12), "gear_mint",
                 bevel=0.025, segments=5)
    # Seat the ivory ring flush with the gear face and keep the rivet slightly proud.
    cutter = cylinder("Ring seat cutter", 0.216, 0.072, (0, 0, 0.012), "gear_mint",
                      bevel=0, sides=64)
    subtract(gear, cutter)
    # The cut triangulates the broad face. Keep that face's normals planar.
    for face in gear.data.polygons:
        if face.normal.z > 0.9999 and face.center.z > 0.1199:
            face.use_smooth = False
    ring("Ivory ring", 0.210, 0.104, 0.026, (0, 0, -0.013), "crate_cream", bevel=0.007)
    cylinder("Lilac rivet", 0.110, 0.052, (0, 0, -0.001), "button_lilac",
             bevel=0.016, segments=5)


def build_buddy_pig():
    box("Caramel body", (0.66, 0.55, 0.45), (0, -0.021, 0.225), "buddy_caramel", 0.11, 5)
    ellipsoid("Cream belly", (0.149, 0.026, 0.090), (0, -0.283, 0.105), "buddy_cream")
    ellipsoid("Cream muzzle", (0.109, 0.034, 0.065), (0, -0.278, 0.228), "buddy_cream")
    ellipsoid("Brown nose", (0.042, 0.019, 0.025), (0, -0.301, 0.248), "buddy_nose")
    ellipsoid("Round tail", (0.065, 0.070, 0.062), (0, 0.250, 0.163), "buddy_ear")
    for side, label in ((-1, "Left"), (1, "Right")):
        ellipsoid(f"{label} round ear", (0.096, 0.068, 0.103),
                  (side * 0.224, -0.158, 0.457), "buddy_ear")
        ellipsoid(f"{label} cream inner ear", (0.059, 0.024, 0.064),
                  (side * 0.224, -0.213, 0.464), "buddy_cream")
        ellipsoid(f"{label} bean eye", (0.025, 0.018, 0.036),
                  (side * 0.133, -0.302, 0.307), "pig_eye")
        ellipsoid(f"{label} blush", (0.044, 0.014, 0.024),
                  (side * 0.219, -0.304, 0.219), "buddy_blush")
    smile = [(0.038 * sin(angle), -0.308 + 0.003 * abs(sin(angle)), 0.216 - 0.013 * cos(angle))
             for angle in (pi * (i / 12 - 0.5) for i in range(13))]
    tube("Smile", smile, 0.0045, "buddy_nose")


def build_duck_toy():
    box("Yellow duck body", (0.56, 0.60, 0.50), (0, 0, 0.25), "duck_yellow", 0.10, 5)
    box("Upper orange bill", (0.230, 0.154, 0.065), (0, -0.321, 0.212), "duck_bill", 0.030, 5)
    box("Lower orange bill", (0.196, 0.128, 0.043), (0, -0.320, 0.167), "duck_bill", 0.020, 5)
    for side, label in ((-1, "Left"), (1, "Right")):
        ellipsoid(f"{label} wing", (0.066, 0.145, 0.091), (side * 0.253, 0.048, 0.202),
                  "duck_yellow", rotation=(0.25, 0, 0))
        ellipsoid(f"{label} bean eye", (0.024, 0.017, 0.034), (side * 0.115, -0.298, 0.313), "pig_eye")
        ellipsoid(f"{label} pink cheek", (0.034, 0.013, 0.021), (side * 0.175, -0.298, 0.233), "bow_pink")

    # The shaft and both loops rotate together around the rear-facing local Z axis in glTF.
    key = empty("Key", (0, 0.30, 0.275))
    stem = cylinder("Key shaft", 0.028, 0.141, (0, 0.350, 0.275), "duck_key", 0.010, axis=(0, 1, 0))
    parent_keep(stem, key)
    loop_section = [(0.052 + 0.016 * cos(angle), 0.016 * sin(angle))
                    for angle in (2 * pi * i / 20 for i in range(20))]
    for x, label in ((-0.057, "Left"), (0.057, "Right")):
        loop = lathe(f"{label} key loop", loop_section, (x, 0.427, 0.275),
                     "duck_key", sides=40, axis=FRONT, closed=True)
        parent_keep(loop, key)


def build_geyser_pad():
    base = empty("Base")
    jet = empty("Jet", (0, 0, 0.08))
    platform = empty("Platform", (0, 0, 1.00))
    for part in (
        cylinder("Ivory well foot", 0.410, 0.069, (0, 0, 0.0345), "button_base", 0.022, sides=64, segments=5),
        ring("Sky-blue well rim", 0.394, 0.259, 0.084, (0, 0, 0.078), "toy_blue", 0.024),
    ):
        parent_keep(part, base)

    sides, sections = 72, 48
    water_rings = []
    for step in range(sections + 1):
        t = step / sections
        taper = 0.74 + 0.26 * sin(pi * t) ** 0.6
        section = []
        for index in range(sides):
            angle = 2 * pi * index / sides
            radius = taper * (0.214 + 0.026 * cos(3 * angle - 5 * pi * t))
            section.append((radius * cos(angle), radius * sin(angle), 0.08 + 0.90 * t))
        water_rings.append(section)
    # Only the pole reaches the cloud's top plane, so the two caps never overlap there.
    water = _prop_shell("Helical water column", water_rings, (0, 0, 0.08), (0, 0, 1.00), "geyser_water")
    parent_keep(water, jet)
    for index in range(8):
        angle = 2 * pi * index / 8
        radius = 0.027 + 0.005 * (index % 3)
        bead = ellipsoid(f"Foam bead {index + 1}", (radius, radius, radius),
                         (0.236 * cos(angle), 0.236 * sin(angle), 0.142 + 0.021 * (index % 3)),
                         "house_white", segments=(24, 14))
        parent_keep(bead, jet)

    # A rounded square with soft scallops keeps the puffy cloud as one continuous mesh.
    cloud_profile = [(0.33 + 0.06 * cos(angle), 0.90 + 0.06 * sin(angle))
                     for angle in (-pi / 2 + pi * i / 10 for i in range(6))]
    cloud_profile.extend((0.33 + 0.06 * cos(angle), 0.94 + 0.06 * sin(angle))
                         for angle in (pi * i / 10 for i in range(6)))
    cloud_rings = []
    for radius, height in cloud_profile:
        section = []
        for index in range(96):
            angle = 2 * pi * index / 96
            x, y = cos(angle), sin(angle)
            scale = radius * (0.962 + 0.038 * cos(8 * angle)) / (x ** 4 + y ** 4) ** 0.25
            section.append((scale * x, scale * y, height))
        cloud_rings.append(section)
    cloud = _prop_shell("Scalloped cloud cushion", cloud_rings, (0, 0, 0.84), (0, 0, 1.00), "house_white")
    parent_keep(cloud, platform)


def build_conveyor_tile():
    box("Ivory belt housing", (0.98, 0.98, 0.165), (0, 0, -0.1175), "house_white", 0.052, 5)
    box("Pink belt surface", (0.968, 0.968, 0.039), (0, 0, -0.0255), "belt_pink", 0.017, 5)
    # The nose is the foremost point along Blender -Y. The relief tops out at the walk plane.
    chevron = [(-0.24, 0.057), (0, -0.064), (0.24, 0.057),
               (0.207, 0.106), (0, 0.005), (-0.207, 0.106)]
    for index, y in enumerate((-0.28, -0.026, 0.228), 1):
        prism(f"Forward chevron {index}", chevron, 0.014, (0, y, -0.007), "badge_white", 0.005, 5)


def build_magnet_crate():
    crate = box("Split magnetic block", (0.68, 0.68, 0.628), (0, 0, 0.314), "magnet_red", 0.075, 5)
    for key in ("house_white", "magnet_blue"):
        crate.data.materials.append(toy_material(key))
    # Slice the rounded shell to color the band without a seam in its silhouette or normals.
    bm = bmesh.new()
    bm.from_mesh(crate.data)
    band_edge = 0.031
    for x in (-band_edge, band_edge):
        bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces),
                              dist=0.000001, plane_co=(x, 0, 0), plane_no=(1, 0, 0))
    for face in bm.faces:
        x = face.calc_center_median().x
        face.material_index = 0 if x < -band_edge else 2 if x > band_edge else 1
    bm.to_mesh(crate.data)
    bm.free()
    crate.data.update()

    path = [(-0.102, -0.104, 0.614)]
    path.extend((0.102 * cos(angle), 0.020 + 0.102 * sin(angle), 0.614)
                for angle in (pi * (1 - i / 32) for i in range(33)))
    path.append((0.102, -0.104, 0.614))
    tube("Raised silver horseshoe magnet", path, 0.026, "magnet_silver", sides=20)


def build_sticker_star():
    cylinder("Ivory sticker backing", 0.24, 0.060, (0, -0.030, 0), "badge_white", 0.020, axis=FRONT, segments=5)
    outline = []
    for index in range(10):
        angle = pi / 2 + pi * index / 5
        radius = 0.202 if index % 2 == 0 else 0.103
        outline.append((radius * cos(angle), radius * sin(angle)))
    prism("Rounded golden star", outline, 0.046, (0, -0.071, 0), "sticker_gold", 0.017, 5,
          rotation=FRONT_ROTATION)
    for x, label in ((-0.033, "Left"), (0.033, "Right")):
        ellipsoid(f"{label} sticker eye", (0.010, 0.006, 0.013), (x, -0.093, 0.022), "buddy_nose")
    smile = [(0.028 * sin(angle), -0.094, -0.019 - 0.013 * cos(angle))
             for angle in (pi * (i / 16 - 0.5) for i in range(17))]
    tube("Sticker smile", smile, 0.005, "buddy_nose")


def build_hat_straw():
    # Start at the crown exterior and return up the inside to leave the underside open.
    profile = [(0.008, 0.221), (0.106, 0.221), (0.141, 0.216), (0.166, 0.201),
               (0.180, 0.177), (0.184, 0.090), (0.192, 0.067), (0.223, 0.049),
               (0.269, 0.041), (0.295, 0.037), (0.307, 0.031), (0.310, 0.022),
               (0.308, 0.011), (0.299, 0.003), (0.281, 0.000), (0.252, 0.003),
               (0.211, 0.015), (0.175, 0.028), (0.160, 0.032), (0.151, 0.025),
               (0.150, 0.012), (0.145, 0.002), (0.138, 0.000), (0.132, 0.006),
               (0.133, 0.135), (0.128, 0.162), (0.109, 0.177), (0.008, 0.177)]
    lathe("Hollow straw hat with curved brim", profile, (0, 0, 0), "straw", sides=80)
    ring("Coral ribbon band", 0.189, 0.171, 0.044, (0, 0, 0.105), "magnet_red", 0.007)
    ellipsoid("Ribbon tie", (0.032, 0.016, 0.023), (0.120, 0.145, 0.106), "magnet_red")


def build_hat_crown():
    sides = 96
    vertices = []
    # Five segments per quarter-turn round the lips between the outer and inner walls.
    lower = [(0.150 + 0.018 * cos(angle), 0.018 + 0.018 * sin(angle))
             for angle in (pi + pi * i / 10 for i in range(11))]
    upper = [(0.162 + 0.018 * cos(angle), 0.018 * sin(angle))
             for angle in (pi * i / 10 for i in range(11))]
    for index, (radius, height) in enumerate(lower + upper):
        for step in range(sides):
            angle = -pi / 2 + 2 * pi * step / sides
            distance = min(abs(math.remainder(angle - peak, 2 * pi))
                           for peak in (-5 * pi / 6, -pi / 2, -pi / 6))
            tooth = 0.5 + 0.5 * cos(pi * min(distance / 0.44, 1))
            z = height if index < len(lower) else height + 0.108 + 0.114 * tooth
            vertices.append((radius * cos(angle), radius * sin(angle), z))
    mesh_object("Three-point gold circlet", vertices, loop_faces(len(lower + upper), sides, closed=True),
                (0, 0, 0), "crown_gold")
    ellipsoid("Pink crown jewel", (0.036, 0.025, 0.036), (0, -0.154, 0.127), "crown_gem")


def build_hat_bow():
    for side, label in ((-1, "Left"), (1, "Right")):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=1.0)
        # The knot gathers the inner edge while the outer side keeps its stuffed silhouette.
        for vert in bm.verts:
            x, y, z = vert.co
            vert.co = (side * (0.137 + 0.103 * x), y * (0.061 + 0.019 * x), z * (1 + 0.39 * x))
        height = max(abs(vert.co.z) for vert in bm.verts)
        for vert in bm.verts:
            vert.co.z *= 0.110 / height
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bmesh_object(f"{label} gathered pink wing", bm, (0, 0, 0.110), "bow_pink")
    box("Ivory center knot", (0.118, 0.137, 0.131), (0, -0.004, 0.111), "badge_white", 0.045, 5)


BUILDERS = (
    build_soil_plain, build_soil_studs, build_soil_recess, build_soil_hollow, build_soil_spout,
    build_bo_plaque, build_grass_cap, build_piggy, build_house_goal, build_button_blue,
    build_button_amber, build_bridge_plank, build_pipe_green, build_pipe_coral, build_ladder,
    build_crate_box, build_tree_cube, build_logs_prop, build_grass_tuft, build_daisy,
    build_spring_pad, build_crumble_tile, build_ice_tile, build_button_lilac, build_turntable_hub,
    build_buddy_pig, build_duck_toy, build_geyser_pad, build_conveyor_tile, build_magnet_crate,
    build_sticker_star, build_hat_straw, build_hat_crown, build_hat_bow,
)
GROUND_ASSETS = {
    "piggy", "house_goal", "button_blue", "button_amber", "pipe_green", "pipe_coral",
    "crate_box", "tree_cube", "logs_prop", "grass_tuft", "daisy", "spring_pad", "button_lilac",
    "buddy_pig", "duck_toy", "geyser_pad", "magnet_crate", "hat_straw", "hat_crown", "hat_bow",
}
COVER_SURFACES = {
    "crumble_tile": ("Wafer", -0.22, 0.010),
    "ice_tile": ("Ice slab", -0.20, 0.008),
    "turntable_hub": ("Eight-tooth gear", -0.24, 0.025),
}
TOLERANCE = 0.0001


def clear_scene():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for mesh in list(bpy.data.meshes):
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)
    for material in list(bpy.data.materials):
        if material.users == 0:
            bpy.data.materials.remove(material)


def export_asset(builder):
    clear_scene()
    name = builder.__name__.removeprefix("build_")
    root = empty(name)
    builder()
    for obj in bpy.context.scene.objects:
        if obj != root and obj.parent is None:
            # Root is at identity, so local transforms are already correct.
            obj.parent = root
    result = bpy.ops.export_scene.gltf(
        filepath=str(OUTPUT / f"{name}.glb"), export_format="GLB", export_yup=True,
        export_apply=True, export_normals=True, export_materials="EXPORT", export_texcoords=False,
        export_animations=False, export_cameras=False, export_lights=False,
    )
    if result != {"FINISHED"}:
        raise RuntimeError(f"{name}: Blender export returned {result}")
    return name


def check(condition, label):
    if not condition:
        raise RuntimeError(label)


def close(actual, target, label):
    check(abs(actual - target) <= TOLERANCE, f"{label}: expected {target}, got {actual:.6f}")


def glb_document(path):
    with path.open("rb") as stream:
        magic, version, total_length = struct.unpack("<4sII", stream.read(12))
        length, kind = struct.unpack("<I4s", stream.read(8))
        check(magic == b"glTF" and version == 2 and total_length == path.stat().st_size
              and kind == b"JSON", f"{path.name}: invalid GLB 2.0 header")
        return json.loads(stream.read(length))


def verify_materials(document, name):
    for material in document["materials"]:
        key = material["name"]
        pbr = material["pbrMetallicRoughness"]
        roughness, coat = material_parameters(key)
        for actual, expected in zip(pbr.get("baseColorFactor", [1.0] * 4), linear_rgba(PALETTE[key])):
            close(actual, expected, f"{name}/{key} linear base color")
        close(pbr.get("metallicFactor", 1.0), METALLIC.get(key, 0.0), f"{name}/{key} metallic")
        close(pbr.get("roughnessFactor", 1.0), roughness, f"{name}/{key} roughness")
        clearcoat = material["extensions"]["KHR_materials_clearcoat"]
        close(clearcoat["clearcoatFactor"], coat, f"{name}/{key} clearcoat")
        close(clearcoat["clearcoatRoughnessFactor"], 0.18, f"{name}/{key} clearcoat roughness")
        if key in TRANSMISSION:
            transmission = material["extensions"]["KHR_materials_transmission"]
            close(transmission["transmissionFactor"], TRANSMISSION[key], f"{name}/{key} transmission")


def world_bounds(objects):
    """Measure actual mesh vertices in Three.js/glTF world axes after Blender import."""
    minimum, maximum = [math.inf] * 3, [-math.inf] * 3
    tri_count = 0
    for obj in objects:
        if obj.type != "MESH":
            continue
        matrix = obj.matrix_world
        for vertex in obj.data.vertices:
            x, y, z = matrix @ vertex.co
            for axis, coordinate in enumerate((x, z, -y)):
                minimum[axis] = min(minimum[axis], coordinate)
                maximum[axis] = max(maximum[axis], coordinate)
        obj.data.calc_loop_triangles()
        tri_count += len(obj.data.loop_triangles)
    return minimum, maximum, tri_count


def world_hit(obj, position, direction):
    inverse = obj.matrix_world.inverted()
    hit, local_point, normal, index = obj.ray_cast(inverse @ Vector(position),
                                                 inverse.to_3x3() @ Vector(direction))
    check(hit and normal.length > 0.5, f"{obj.name}: expected a valid surface along the inspection ray")
    polygon = obj.data.polygons[index]
    return obj.matrix_world @ local_point, obj.data.materials[polygon.material_index].name


def verify_pose(name, objects, minimum, maximum):
    if name in GROUND_ASSETS:
        close(minimum[1], 0, f"{name} ground plane")
    if name in COVER_SURFACES:
        surface, underside, detail_top = COVER_SURFACES[name]
        _, high, _ = world_bounds([objects[surface]])
        close(high[1], 0, f"{name} walking surface")
        close(minimum[1], underside, f"{name} underside")
        close(maximum[1], detail_top, f"{name} detail height")
    if name == "spring_pad":
        low, high, _ = world_bounds([objects["Pad"]])
        close(low[1], 0.16, f"{name} pad underside")
        close(high[1], 0.30, f"{name} pad top")
        low, high, _ = world_bounds([objects["Lower spring ring"], objects["Upper spring ring"]])
        close(low[1], 0.07, f"{name} spring underside")
        close(high[1], 0.18, f"{name} spring top")
        low, high, _ = world_bounds([objects["Forward arrow"]])
        check(high[2] > -low[2], f"{name}: arrow must point along +Z")
    if name.startswith("soil_"):
        low, high, _ = world_bounds([objects["Soil"]])
        for axis, (lower, upper) in enumerate(((-0.48, 0.48), (-1.0, -0.20), (-0.48, 0.48))):
            close(low[axis], lower, f"{name} soil minimum axis {axis}")
            close(high[axis], upper, f"{name} soil maximum axis {axis}")
        close(maximum[1], -0.20, f"{name} full top surface")
        close(minimum[1], -1.109 if name == "soil_spout" else -1.0, f"{name} full lower extent")
        if name == "soil_studs":
            close(maximum[2], 0.545, f"{name} +Z stud extension")
        if name in {"soil_recess", "soil_hollow"}:
            depth, expected_material = (0.045, "soil") if name == "soil_recess" else (0.26, "soil_hole")
            point, material = world_hit(objects["Soil"], (0, -0.60, -0.60), (0, 1, 0))
            close(point.y + 0.48, depth, f"{name} +Z cavity depth")
            check(material == expected_material, f"{name}: incorrect cavity floor material")
        if name == "soil_spout":
            nozzle = objects["Blue nozzle"]
            check(nozzle.matrix_world.translation.x > 0.48, f"{name}: nozzle must face +X")
    if name == "grass_cap":
        low, high, _ = world_bounds([objects["Turf"]])
        close(low[1], -0.20, f"{name} turf underside")
        close(high[1], 0, f"{name} turf walking surface")
        close(maximum[1], 0.035, f"{name} sprout height")
    if name == "bo_plaque":
        close(minimum[2], 0, f"{name} mounting face")
        _, high, _ = world_bounds([objects["Warm gray frame"]])
        close(high[2], 0.07, f"{name} frame thickness")
    if name == "piggy":
        check(objects["Oval snout"].matrix_world.translation.y < 0
              and objects["Curled tail"].bound_box[0][1] > 0, f"{name}: face and tail orientation")
    if name == "bridge_plank":
        close(maximum[1], 0, f"{name} walkable surface")
        for index, depth in enumerate((0.32, 0, -0.32), 1):
            close(-objects[f"Plank {index}"].matrix_world.translation.y, depth,
                  f"{name} plank {index} along glTF Z")
    if name == "ladder":
        close(minimum[1], -1.02, f"{name} rail bottom")
        close(maximum[1], 0.08, f"{name} rail top")
        close((minimum[2] + maximum[2]) / 2, 0.05, f"{name} cliff offset along glTF +Z")
    if name.startswith("pipe_"):
        close(maximum[1], 0.54, f"{name} lip height")
        _, high, _ = world_bounds([objects["Recessed dark opening"]])
        close(high[1], 0.49, f"{name} recessed floor height")
    if name == "house_goal":
        roof_min, roof_max, _ = world_bounds([objects["Gabled Roof"]])
        for value, target in ((roof_min[0], -0.88), (roof_max[0], 0.88), (roof_min[2], -0.56),
                              (roof_max[2], 0.56), (roof_max[1], 1.88)):
            close(value, target, f"{name} roof extent")
        _, chimney_max, _ = world_bounds([objects["Chimney"]])
        close(chimney_max[1], 1.98, f"{name} chimney top")
        point, _ = world_hit(objects["Chimney"], (0.36, -0.10, 2.1), (0, 0, -1))
        check(1.75 < point.z < 1.95, f"{name}: chimney pocket must be recessed")
        close(objects["Door"].matrix_world.translation.x, 0, f"{name} door center")
        point, material = world_hit(objects["Deep Blue Door Recess"], (0, -0.65, 0.305), (0, 1, 0))
        check(-0.44 < point.y < -0.38 and material == "toy_blue_deep",
              f"{name}: door must have a recessed blue insert on glTF +Z")
        for side in ("Left", "Right"):
            for level in ("Lower", "Upper"):
                prefix = f"{side} {level} Window Pane "
                check(sum(obj.name.startswith(prefix) for obj in objects) == 4,
                      f"{name}: expected four blue panes for {side} {level} window")


def verify_v3_pose(name, objects, minimum, maximum):
    dimensions = {
        "buddy_pig": (0.66, 0.56, 0.64), "geyser_pad": (0.82, 1.00, 0.82),
        "conveyor_tile": (0.98, 0.20, 0.98), "magnet_crate": (0.68, 0.64, 0.68),
        "sticker_star": (0.48, 0.48, None), "hat_straw": (0.62, None, 0.62),
        "hat_crown": (0.36, 0.24, 0.36), "hat_bow": (0.48, 0.22, None),
    }
    for axis, size in enumerate(dimensions.get(name, ())):
        if size is not None:
            close(maximum[axis] - minimum[axis], size, f"{name} size along {'XYZ'[axis]}")
    if name == "buddy_pig":
        check(objects["Cream muzzle"].matrix_world.translation.y < 0 < objects["Round tail"].matrix_world.translation.y,
              f"{name}: muzzle and tail must face opposite directions")
    if name == "duck_toy":
        low, high, _ = world_bounds([objects["Yellow duck body"]])
        for axis, size in enumerate((0.56, 0.50, 0.60)):
            close(high[axis] - low[axis], size, f"{name} body size along {'XYZ'[axis]}")
        check(objects["Upper orange bill"].matrix_world.translation.y < 0 < objects["Key"].matrix_world.translation.y,
              f"{name}: bill must face +Z and key must face -Z")
    if name == "geyser_pad":
        for label, bottom, top in (("Base", 0, 0.12), ("Jet", 0.08, 1.00), ("Platform", 0.84, 1.00)):
            low, high, _ = world_bounds(objects[label].children)
            close(low[1], bottom, f"{name}/{label} bottom")
            close(high[1], top, f"{name}/{label} top")
            if label == "Platform":
                for axis in (0, 2):
                    close(high[axis] - low[axis], 0.78, f"{name}/{label} span along {'XYZ'[axis]}")
    if name == "conveyor_tile":
        close(minimum[1], -0.20, f"{name} underside")
        close(maximum[1], 0, f"{name} raised walking surface")
        for index in range(1, 4):
            chevron = objects[f"Forward chevron {index}"]
            z = chevron.matrix_world.translation.z
            point, _ = world_hit(chevron, (0, chevron.matrix_world.translation.y - 0.04, z + 0.1), (0, 0, -1))
            close(point.z, 0, f"{name} chevron {index} points forward on +Z")
    if name == "sticker_star":
        close(minimum[2], 0, f"{name} rear mounting face")
        _, high, _ = world_bounds([objects["Ivory sticker backing"]])
        close(high[2], 0.06, f"{name} backing thickness")
        check(maximum[2] > high[2], f"{name}: star must project from the backing along +Z")
    if name == "hat_straw":
        point, _ = world_hit(objects["Hollow straw hat with curved brim"], (0, 0, -0.01), (0, 0, 1))
        close(point.z, 0.177, f"{name} open underside")


def verify_hierarchy(name, document, objects):
    nodes = document["nodes"]
    root_indices = document["scenes"][document.get("scene", 0)]["nodes"]
    check(len(root_indices) == 1, f"{name}: expected exactly one root")
    root = nodes[root_indices[0]]
    check(root["name"] == name and objects[name].parent is None, f"{name}: wrong root")
    for coordinate in objects[name].matrix_world.translation:
        close(coordinate, 0, f"{name} root pivot")
    children = {nodes[index]["name"]: nodes[index] for index in root["children"]}
    if name.startswith("button_") or name == "spring_pad":
        pivots = (("Base", 0.04), ("Pad", 0.23)) if name == "spring_pad" else (("Base", 0.045), ("Cap", 0.14))
        for label, height in pivots:
            check(label in children and "mesh" in children[label] and objects[label].type == "MESH"
                  and objects[label].parent == objects[name], f"{name}: missing separate mesh node {label}")
            close(objects[label].matrix_world.translation.z, height, f"{name}/{label} pivot height")
        attachments = {
            "button_amber": {"Cap": ("Cream inlay",)},
            "button_lilac": {"Cap": ("Rotation arc", "Rotation arrowhead")},
            "spring_pad": {"Base": ("Lower spring ring", "Upper spring ring"), "Pad": ("Forward arrow",)},
        }
        for parent, labels in attachments.get(name, {}).items():
            for label in labels:
                check(objects[label].parent == objects[parent], f"{name}: {label} must be under {parent}")
        return " + ".join(label for label, _ in pivots)
    if name == "house_goal":
        check("Balloons" in children and objects["Balloons"].type == "EMPTY"
              and objects["Balloons"].parent == objects[name] and len(objects["Balloons"].children) == 9,
              f"{name}: Balloons must group three strings, balloons, and knots")
        return "Balloons (9 meshes)"
    animated_parts = {"duck_toy": {"Key": 3}, "geyser_pad": {"Base": 2, "Jet": 9, "Platform": 1}}
    parts = animated_parts.get(name, {})
    for label, mesh_count in parts.items():
        check(label in children and objects[label].type == "EMPTY" and objects[label].parent == objects[name],
              f"{name}: missing independent child node {label}")
        node = children[label]
        check(len(node.get("children", [])) == mesh_count
              and all("mesh" in nodes[index] for index in node["children"]),
              f"{name}/{label}: expected {mesh_count} attached meshes")
    if name == "duck_toy":
        close(-objects["Key"].matrix_world.translation.y, -0.30, f"{name}/Key rear hinge")
    if name == "geyser_pad":
        for label, height in (("Base", 0), ("Jet", 0.08), ("Platform", 1.00)):
            close(objects[label].matrix_world.translation.z, height, f"{name}/{label} pivot height")
    return " + ".join(parts)


def verify_asset(name):
    clear_scene()
    path = OUTPUT / f"{name}.glb"
    check(path.is_file() and path.stat().st_size > 1024, f"{path}: missing or smaller than 1 KiB")
    document = glb_document(path)
    verify_materials(document, name)
    result = bpy.ops.import_scene.gltf(filepath=str(path))
    check(result == {"FINISHED"}, f"{name}: Blender reimport returned {result}")
    bpy.context.view_layer.update()
    objects = bpy.context.scene.objects
    minimum, maximum, tri_count = world_bounds(objects)
    check(tri_count > 0 and all(math.isfinite(value) for value in minimum + maximum),
          f"{name}: missing or invalid mesh vertices")
    for mesh in document["meshes"]:
        for primitive in mesh["primitives"]:
            check("NORMAL" in primitive["attributes"], f"{name}: normals missing")
    verify_pose(name, objects, minimum, maximum)
    verify_v3_pose(name, objects, minimum, maximum)
    hierarchy = verify_hierarchy(name, document, objects)
    return {
        "model": path.name, "bytes": path.stat().st_size, "tri_count": tri_count,
        "min": [round(value, 4) + 0.0 for value in minimum],
        "max": [round(value, 4) + 0.0 for value in maximum], "hierarchy": hierarchy,
    }


def main():
    builders = {builder.__name__.removeprefix("build_"): builder for builder in BUILDERS}
    check(len(BUILDERS) == len(builders) == 34, "The asset manifest must contain 34 distinct models")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", nargs="+", metavar="MODEL",
                        help="export and verify model names separated by spaces or commas, without .glb")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    selected = builders
    if args.only is not None:
        selected = dict.fromkeys(name.strip() for group in args.only for name in group.split(","))
        unknown = selected.keys() - builders.keys()
        if unknown:
            parser.error(f"unknown model(s): {', '.join(repr(name) for name in sorted(unknown))}")

    OUTPUT.mkdir(parents=True, exist_ok=True)
    names = [export_asset(builders[name]) for name in selected]
    reports = [verify_asset(name) for name in names]
    print("\n=== Validated GLB assets | Three.js world axes X, Y, Z ===")
    for report in reports:
        print(json.dumps(report), flush=True)
    print(f"Verified {len(reports)} assets, {sum(row['tri_count'] for row in reports):,} triangles, "
          f"{sum(row['bytes'] for row in reports):,} bytes.", flush=True)


if __name__ == "__main__":
    main()
