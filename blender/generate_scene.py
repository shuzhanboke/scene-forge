"""Scene Forge Blender builder.
Usage: blender --background --factory-startup --python generate_scene.py -- <spec.json> <out.glb> <out.blend> <status.json>
场景规格使用 glTF/three.js 的 Y-up 坐标；Blender 内部为 Z-up，转换公式: (x, y, z)_spec -> (x, -z, y)_blender。
"""
import bpy
import json
import math
import os
import sys
import traceback
from mathutils import Vector


def argv_after_separator():
    if '--' not in sys.argv:
        return []
    return sys.argv[sys.argv.index('--') + 1:]


args = argv_after_separator()
if len(args) < 4:
    raise SystemExit('需要 4 个参数: spec.json out.glb out.blend status.json')

spec_path, glb_path, blend_path, status_path = args[:4]


def write_status(ok, error=None):
    with open(status_path, 'w', encoding='utf-8') as fh:
        json.dump({'ok': bool(ok), 'error': error}, fh, ensure_ascii=False)


def to_blender(pos):
    x, y, z = pos if pos else (0, 0, 0)
    return (float(x), -float(z), float(y))


def hex_rgba(value, fallback='#808080'):
    text = (value or fallback).lstrip('#')
    if len(text) != 6:
        text = fallback.lstrip('#')
    return tuple(int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4)) + (1.0,)


def linearize(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgba_linear(value, fallback='#808080'):
    rgba = hex_rgba(value, fallback)
    return tuple(linearize(v) if i < 3 else v for i, v in enumerate(rgba))


def make_material(name, color, metallic=0.0, roughness=0.6, emission=None, emission_strength=0.0,
                  image=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = rgba_linear(color)
    bsdf.inputs['Metallic'].default_value = float(metallic)
    bsdf.inputs['Roughness'].default_value = float(roughness)
    if emission:
        for key in ('Emission Color', 'Emission'):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = rgba_linear(emission)
                break
        if 'Emission Strength' in bsdf.inputs:
            bsdf.inputs['Emission Strength'].default_value = float(emission_strength)
    if image:
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = image
        links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    return mat


def assign_material(obj, mat):
    if obj.data and hasattr(obj.data, 'materials'):
        obj.data.materials.clear()
        obj.data.materials.append(mat)


def bake_transform(obj):
    """把缩放与旋转烘焙进网格顶点。
    Blender 的 glTF 导出器对非均匀缩放的 Z-up -> Y-up 轴序处理不可靠
    （实测 scale 的 Y/Z 会被原样透传导致高度与深度互换），烘焙后节点只剩平移，导出即正确。
    """
    try:
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    except Exception as exc:
        print('[scene-forge] bake transform failed for', obj.name, exc)


def load_image(path, url):
    if not path or not os.path.exists(path):
        return None
    try:
        return bpy.data.images.load(path, check_existing=True)
    except Exception as exc:
        print('[scene-forge] image load failed:', exc)
        return None


def add_primitive(item):
    kind = item.get('type', 'cube')
    scale = float(item.get('scale') or 1)
    loc = to_blender(item.get('position'))
    rot = item.get('rotation') or [0, 0, 0]
    rot_x, rot_y, rot_z = float(rot[0]), float(rot[1]), float(rot[2])
    scale3 = item.get('scale3')
    mat = make_material(
        'mat_' + item.get('id', kind),
        item.get('color'),
        item.get('metallic', 0.1),
        item.get('roughness', 0.65),
        item.get('emission'),
        item.get('emissionStrength', 1.0),
    )

    created = []
    if kind == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20, radius=0.72 * scale, location=loc)
        created = [bpy.context.object]
    elif kind == 'cylinder':
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.55 * scale, depth=1.5 * scale, location=loc)
        created = [bpy.context.object]
    elif kind == 'cone':
        bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=0.65 * scale, radius2=0, depth=1.6 * scale, location=loc)
        created = [bpy.context.object]
    elif kind == 'torus':
        bpy.ops.mesh.primitive_torus_add(major_radius=0.72 * scale, minor_radius=0.18 * scale,
                                        major_segments=40, minor_segments=12, location=loc)
        created = [bpy.context.object]
    elif kind in ('crystal', 'rock'):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.8 * scale, location=loc)
        created = [bpy.context.object]
    elif kind == 'tree':
        trunk_loc = (loc[0], loc[1], loc[2] + 0.55 * scale)
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.16 * scale,
                                            depth=1.1 * scale, location=trunk_loc)
        trunk = bpy.context.object
        trunk.name = 'tree_trunk'
        assign_material(trunk, make_material('mat_trunk', '#6b4a33', 0, 0.9))
        crown_loc = (loc[0], loc[1], loc[2] + 1.55 * scale)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.72 * scale, location=crown_loc)
        crown = bpy.context.object
        crown.name = 'tree_crown'
        created = [crown]
    else:  # cube / building / fallback
        bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
        cube = bpy.context.object
        # 单位立方体直接用 scale 表达尺寸，比 dimensions 的包围盒计算更可靠（旋转前必须完成）。
        # scale3 是 spec/glTF 的 Y-up 尺寸 (宽, 高, 厚)，而 Blender 以 Z 为高度，
        # 必须先把 Y 与 Z 互换再赋值，否则墙、屋顶会被压平成水平板（整栋建筑散架）。
        if scale3:
            cube.scale = (float(scale3[0]), float(scale3[2]), float(scale3[1]))
        elif kind == 'building':
            cube.scale = (1.05 * scale, 1.05 * scale, 2.4 * scale)
        else:
            cube.scale = (1.15 * scale, 1.15 * scale, 1.15 * scale)
        created = [cube]

    for obj in created:
        obj.name = item.get('id', obj.name)
        assign_material(obj, mat)
        # Y-up 欧拉角 (rx, ry, rz) 映射到 Blender Z-up: (rx, -rz, ry)
        obj.rotation_euler = (rot_x, -rot_z, rot_y)
        bake_transform(obj)


def import_model(path, meta, spec=None):
    if not path or not os.path.exists(path):
        print('[scene-forge] model file missing:', path)
        return
    ext = os.path.splitext(path)[1].lower()
    try:
        if ext == '.glb' or ext == '.gltf':
            bpy.ops.import_scene.gltf(filepath=path)
        elif ext == '.obj':
            bpy.ops.wm.obj_import(filepath=path)
        elif ext == '.fbx':
            bpy.ops.import_scene.fbx(filepath=path)
        else:
            print('[scene-forge] unsupported model type:', ext)
            return
    except Exception as exc:
        print('[scene-forge] model import failed:', exc)
        return
    imported = list(bpy.context.selected_objects)
    if not imported:
        return

    # 上传的模型常常是别的工具导出的完整场景，自带相机 / 灯光 / 地面。
    # 这些必须丢掉，否则会和本场景的灯光叠加（画面过曝）并抢走渲染相机。
    keep_ground = not (spec or {}).get('ground', {}).get('enabled', True)
    dropped = []
    for obj in list(imported):
        if obj.type in ('CAMERA', 'LIGHT'):
            dropped.append(obj.name)
            imported.remove(obj)
            bpy.data.objects.remove(obj, do_unlink=True)
        elif obj.type == 'MESH' and not keep_ground and obj.name.lower().startswith('ground'):
            # 模型自带的地面与 spec 的地面重叠，留一个就够。
            dropped.append(obj.name)
            imported.remove(obj)
            bpy.data.objects.remove(obj, do_unlink=True)
    if dropped:
        print('[scene-forge] model extras removed:', ', '.join(dropped[:8]))

    if not imported:
        return

    scale = float(meta.get('scale') or 1)
    loc = to_blender(meta.get('position'))
    rot_y = float((meta.get('rotation') or [0, 0, 0])[1])

    # Blender 的 glTF/OBJ/FBX 导入器已经把 Y-up 转成 Z-up，这里不要再换轴：
    # 只做「包围盒居中 → 平移到目标位置 → 整体缩放」。
    meshes = [o for o in imported if o.type == 'MESH']
    if meshes:
        corners = []
        for obj in meshes:
            corners.extend(obj.matrix_world @ Vector(c) for c in obj.bound_box)
        center = sum(corners, Vector((0, 0, 0))) / len(corners)
        lowest = min(c.z for c in corners)
        extent = max(
            max(c.x for c in corners) - min(c.x for c in corners),
            max(c.y for c in corners) - min(c.y for c in corners),
            max(c.z for c in corners) - min(c.z for c in corners),
        )
        # 外部模型单位五花八门：几厘米的微缩件和几百米的城市模型都见过。
        # 只在一个「离谱」区间外才自动归一化，正常尺寸的模型保持原样。
        if extent > 0:
            auto = 1.0
            if extent * scale > 14:
                auto = 6.0 / (extent * scale)
            elif extent * scale < 0.4:
                auto = 1.2 / (extent * scale)
            if auto != 1.0:
                scale *= auto
                print('[scene-forge] model auto-scaled x%.3f (extent %.2f)' % (auto, extent))
    else:
        center = Vector((0, 0, 0))
        lowest = 0.0

    for obj in imported:
        obj.location = (loc[0] + scale * (obj.location.x - center.x),
                        loc[1] + scale * (obj.location.y - center.y),
                        loc[2] + scale * (obj.location.z - lowest))
        obj.scale *= scale
        obj.rotation_euler.z += rot_y


def main():
    with open(spec_path, 'r', encoding='utf-8') as fh:
        spec = json.load(fh)

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in \
        bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items.keys() else 'BLENDER_EEVEE'
    bg = spec.get('environment', {}).get('background') or '#0c1119'
    world = bpy.data.worlds.new('SceneForgeWorld')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = rgba_linear(bg)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.75
    scene.world = world

    image_meta = spec.get('image') or {}
    image = load_image(image_meta.get('path'), image_meta.get('url'))

    ground = spec.get('ground') or {}
    if ground.get('enabled', True):
        size = float(ground.get('size') or 40)
        bpy.ops.mesh.primitive_plane_add(size=size, location=(0, 0, -0.02))
        plane = bpy.context.object
        plane.name = 'ground'
        ground_mat = make_material('mat_ground', ground.get('color') or '#1a2430', 0.05, 0.9,
                                   image=image if image_meta.get('mode') == 'ground' else None)
        assign_material(plane, ground_mat)
        bake_transform(plane)

    if image and image_meta.get('mode') != 'ground':
        bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 13, 7))
        backdrop = bpy.context.object
        backdrop.name = 'image_backdrop'
        backdrop.scale = (26, 15, 1)
        backdrop.rotation_euler.x = math.radians(90)
        mat = bpy.data.materials.new('mat_backdrop')
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        nodes.clear()
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = image
        emit = nodes.new('ShaderNodeEmission')
        emit.inputs['Strength'].default_value = 1.0
        out = nodes.new('ShaderNodeOutputMaterial')
        mat.node_tree.links.new(tex.outputs['Color'], emit.inputs['Color'])
        mat.node_tree.links.new(emit.outputs[0], out.inputs['Surface'])
        assign_material(backdrop, mat)
        bake_transform(backdrop)

    for item in spec.get('objects', []):
        add_primitive(item)

    model_meta = spec.get('model') or {}
    import_model(model_meta.get('path'), model_meta, spec)

    for idx, light in enumerate(spec.get('lights', [])):
        if light.get('type') != 'point':
            continue
        data = bpy.data.lights.new(f'light_{idx}', type='POINT')
        data.color = rgba_linear(light.get('color') or '#ffffff')[:3]
        data.energy = float(light.get('energy') or 10) * 1.5
        data.shadow_soft_size = 1.2
        obj = bpy.data.objects.new(f'light_{idx}', data)
        scene.collection.objects.link(obj)
        obj.location = to_blender(light.get('position'))

    cam_data = bpy.data.cameras.new('scene_camera')
    cam_data.lens = 50
    cam = bpy.data.objects.new('scene_camera', cam_data)
    scene.collection.objects.link(cam)
    cam.location = to_blender(spec.get('camera', {}).get('position') or [9, 7, 11])
    target = Vector(to_blender(spec.get('camera', {}).get('target') or [0, 1.2, 0]))
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam

    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    export_kwargs = dict(
        filepath=glb_path,
        export_format='GLB',
        use_selection=False,
        # 缩放与旋转已在 add_primitive 中烘焙进网格；开启 export_apply 会让导出器
        # 跳过顶点坐标的 Z-up -> Y-up 转换，造成网格与节点平移坐标系不一致。
        export_apply=False,
        export_cameras=True,
        export_lights=True,
    )
    try:
        bpy.ops.export_scene.gltf(**export_kwargs)
    except TypeError:
        export_kwargs.pop('export_lights', None)
        export_kwargs.pop('export_cameras', None)
        bpy.ops.export_scene.gltf(**export_kwargs)

    write_status(True)


try:
    main()
except Exception:
    message = traceback.format_exc()
    print('[scene-forge] fatal:', message)
    write_status(False, message)
