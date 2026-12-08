# Scene Forge

提示词 / 图片参考 / 3D 模型 → 本机 Blender 无头建模 → three.js 实时预览的 3D 场景生成站。
输入一句中文描述，几十秒内拿到可旋转查看、可导出 GLB / BLEND / JSON 的场景。

![场景示例](docs/preview.png)

## 它做什么

- **三种输入**：提示词（必填）、图片参考（PNG/JPG/WEBP）、3D 模型（GLB/GLTF/OBJ/FBX）。
- **两套引擎**：本机有 Blender 就走 Blender 无头建模并导出 GLB + .blend；没装或失败时自动降级为浏览器里的 three.js 程序化渲染，页面不会白屏。
- **结果可复用**：每次生成都写历史记录，右栏可回看；`?scene=<id>` 是分享深链，`?prompt=...&auto=1` 是一键复现链接。
- **导出**：GLB（引擎用）、BLEND（进 Blender 继续改）、JSON（场景规格，可手改后再喂回来）。

## 快速开始

```powershell
cd D:\ai\自制ai应用\网站集成\scene-forge
npm install

# 开发模式（Vite 中间件，改前端代码即时生效）
npm run dev            # http://localhost:8787

# 生产模式（先构建，再由 Express 直接托管 dist/）
npm run build
npm start              # 同样是 8787
```

端口用 `PORT` 覆盖：`$env:PORT=9000; npm start`。

### Blender 便携版（可选，但强烈建议）

仓库不含 Blender（体积 1.3GB）。把官方便携版解压到 `blender/`：

```
blender/blender-5.2.5-windows-x64/blender.exe
```

服务启动时会自动探测：`BLENDER_PATH` 环境变量 → `blender/` 下的任意子目录 → 系统 PATH 上的 `blender`。
`GET /api/health` 会告诉你当前找没找到、版本号是多少。找不到时页面右上角显示「程序化降级」。

> 官方 `download.blender.org` 在国内常被 TLS 拦截，实测可用阿里云镜像：
> `https://mirrors.aliyun.com/blender/release/Blender5.2/`（清华 / 中科大镜像不通）。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/health` | Blender 可用性、版本、LLM 是否配置 |
| `POST` | `/api/generate` | multipart：`prompt`、`style`、`density`、`image`、`model` → `{ jobId }` |
| `GET` | `/api/jobs/:id` | 轮询任务：`status` / `stage` / `logs` / `result` |
| `GET` | `/api/scenes` | 历史列表（最近 30 条） |
| `GET` | `/api/scenes/:id/result` | 单条历史完整结果 |
| `GET` | `/api/scenes/:id/glb` \| `/blend` \| `/spec` | 下载产物 |
| `GET` | `/api/assets/:file` | 上传的原始素材 |

生成是异步的：`POST /api/generate` 立刻返回 `jobId`，前端每 700ms 轮询 `/api/jobs/:id`，
任务在内存里保留 30 分钟。

### 可选：LLM 精修场景规格

不配也能用（走本地规则引擎 `buildSpec`）。配上之后，规则的初始规格会再交给 LLM 调一遍参数：

```powershell
$env:SCENE_LLM_URL='https://api.openai.com/v1/chat/completions'
$env:SCENE_LLM_KEY='sk-...'
$env:SCENE_LLM_MODEL='gpt-4o-mini'   # 可选，默认 gpt-4o-mini
```

LLM 超时 20 秒，任何异常都退回规则引擎的规格，不会阻塞生成。

## 目录

```
scene-forge/
├─ index.html            单页 UI（左：输入与旅程；中：3D 视口；右：规格与历史）
├─ src/
│  ├─ main.js            three.js 渲染、程序化建模降级、任务轮询、历史与导出
│  └─ style.css
├─ server/
│  ├─ index.js           Express：上传、任务队列、历史、静态托管、Vite 中间件
│  ├─ sceneSpec.js       提示词 → 场景规格（规则引擎 + 可选 LLM 精修）
│  └─ blenderRunner.js   探测 Blender、跑无头脚本、收集日志
├─ blender/
│  └─ generate_scene.py  spec.json → scene.glb + scene.blend（Blender 5.2）
├─ scripts/
│  ├─ build.js           Vite 构建（把 TEMP 指到 .tmp，规避 Windows 权限问题）
│  ├─ start.js           生产启动（跨平台设置 NODE_ENV）
│  ├─ smoke-generate.mjs 端到端冒烟：提交任务并轮询到结束
│  └─ screenshot.mjs     Playwright 截图 + 运行时错误采集
└─ data/                 uploads / outputs / history（运行时生成，不入库）
```

## 坐标系（改这里之前务必读）

场景**规格**用 glTF 的 Y-up；Blender 内部是 Z-up。两边约定：

- 平移：`(x, y, z)_spec → (x, -z, y)_blender`
- 欧拉角：`(rx, ry, rz)_spec → (rx, -rz, ry)_blender`
- 立方体的 `scale3` 是 Y-up 的 `(宽, 高, 厚)`，赋给 Blender 必须**先把 Y 和 Z 互换**：
  `cube.scale = (scale3[0], scale3[2], scale3[1])`。
  写反了墙和屋顶会被压平成水平板，整栋建筑看起来「散架」。
- 缩放与旋转在 `bake_transform()` 里烘焙进网格，导出时用 `export_apply=False`。
  开 `export_apply` 会让导出器跳过顶点坐标的 Z-up → Y-up 转换，节点平移与顶点就会处在
  不同坐标系，同样表现为散架。

## 踩过的坑

| 现象 | 原因 / 处理 |
|---|---|
| 建筑散架、屋顶压平 | 见上面「坐标系」三条，尤其 `scale3` 的 Y/Z 互换 |
| 材质全白过曝 | Blender point 光 energy 乘 1.5（不是 10）；three 端 GLB 模式 ambient 0.55 / key 0.8 / exposure 0.95 |
| `primitive_cylinder_add` 报错 | Blender 5.2 已没有 `radius1/radius2`，只有 `radius` |
| 构建报 `esbuild Access is denied` | 系统 TEMP 权限受限；`scripts/build.js` 已把 TEMP/TMP 指向项目 `.tmp` |
| `NODE_ENV=production node ...` 在 Windows 无效 | 用 `npm start`（走 `scripts/start.js` 显式设环境变量） |
| 遮罩层 `[hidden]` 不生效 | CSS grid 会覆盖 `hidden`，必须显式写 `.viewport-overlay[hidden]{display:none}` |
| 程序化降级时看不到模型文件 | 上传素材原样留在 `data/uploads/`，规格里只保存相对 URL |

## 验收

```powershell
npm run check                                   # 四个 JS 文件的语法检查
npm run build                                   # 前端生产构建
npm start                                       # 另开一个窗口

npm run smoke -- "一个钢铁小屋，金属外墙，人字屋顶，工业风，冷灰色调"
# → 打印 create / 阶段推进 / final status = done / total 秒数

npm run shot -- 验收 "?scene=<刚生成的 id>" 3000  # 截图落到 .shots/验收.png
# → 同时输出 title / stats / engine / canvas 尺寸与运行时错误列表（应为空）
```

`smoke` 与 `shot` 依赖本机已装 Playwright 的 chromium（只 `shot` 用），
路径可用 `PLAYWRIGHT_CHROMIUM` / `PLAYWRIGHT_CORE` 覆盖。

## 部署说明

前端是纯静态（`dist/`），但 **Blender 是服务端原生依赖**：Vercel / Netlify 这类无状态
Serverless 环境没有 Blender，部署上去会自动走程序化降级，只能得到 three.js 画的近似场景。

要让线上也导出 GLB，需要一台装得下 Blender 的机器（自带 GPU 不必要，无头建模是 CPU）：

1. `npm ci && npm run build`
2. 把便携版 Blender 解压到 `blender/`（或用 `BLENDER_PATH` 指向已有安装）
3. `npm start`，前置 Nginx / Cloudflare Tunnel 反代 8787

## 数据与清理

`data/` 三个子目录都在 gitignore 里，可以随时整体删除，服务会自动重建。
单次生成产物在 `data/outputs/<jobId>/`：`scene.glb`、`scene.blend`、`spec.json`、
`spec.public.json`（脱敏，供前端与下载）、`status.json`。
