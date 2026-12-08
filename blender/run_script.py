"""Execute an arbitrary Blender Python script, then export the resulting scene to GLB.
Usage: blender --background --factory-startup --python run_script.py -- <script.py> <out.glb> <status.json>
"""
import bpy
import sys
import json
import traceback

argv = sys.argv[sys.argv.index('--') + 1:]
script_path, glb_path, status_path = argv[:3]

status = {'ok': False}
try:
    # 清空工厂启动场景
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

    with open(script_path, 'r', encoding='utf-8') as f:
        code = f.read()
    exec(compile(code, script_path, 'exec'), {'__name__': '__main__', '__file__': script_path})

    # 自动补一盏相机/灯（若脚本没建）
    if not bpy.context.scene.camera:
        bpy.ops.object.camera_add(location=(12, -16, 10))
        bpy.context.scene.camera = bpy.context.object
    if not any(o.type == 'LIGHT' for o in bpy.context.scene.objects):
        bpy.ops.object.light_add(type='AREA', location=(6, -6, 12))
        bpy.context.object.data.energy = 2000

    export_kwargs = dict(
        filepath=glb_path,
        export_format='GLB',
        use_selection=False,
        export_apply=False,
        export_cameras=True,
        export_lights=True,
    )
    try:
        bpy.ops.export_scene.gltf(**export_kwargs)
    except TypeError:
        # 某些 Blender 版本的 glTF 导出器不接受 cameras/lights 参数，去掉后重试。
        export_kwargs.pop('export_lights', None)
        export_kwargs.pop('export_cameras', None)
        bpy.ops.export_scene.gltf(**export_kwargs)
    status['ok'] = True
    status['objects'] = len(bpy.context.scene.objects)
except Exception as e:
    status['error'] = str(e)
    status['traceback'] = traceback.format_exc()
finally:
    with open(status_path, 'w', encoding='utf-8') as f:
        json.dump(status, f, ensure_ascii=False)
    print('[scene-forge] run_script status:', json.dumps(status, ensure_ascii=False))
