# Scene Forge

提示词 / 图片参考 / 3D 模型 → 本机 Blender 无头建模 → three.js 实时预览的 3D 场景生成站。
输入一句中文描述，几十秒内拿到可旋转查看、可导出 GLB / BLEND / JSON 的场景。

![场景示例](docs/preview.png)

## 它做什么

- **三种生成能力**（左栏可切换，对应抖音视频《最近爆火的 Blender+Three.js 是什么？》的三种玩法）：
  1. **经典 GLB 管线**：关键词 → 场景规格 → Blender 无头渲染导出 GLB → three.js 展示交互。画质上限最高。
  2. **AI 操纵 Blender**：LLM 直接写 Blender Python 建模脚本 → 无头执行导出 GLB。没配 LLM 时用内置模板脚本，链路照样跑通。
  3. **AI 直写 three.js**：LLM 写一段自包含场景代码 → 浏览器执行，无需模型文件，最适合快速原型与互动网站。
- **三种输入**：提示词（必填）、图片参考（PNG/JPG/WEBP）、3D 模型（GLB/GLTF/OBJ/FBX）。
- **降级不白屏**：前两种能力依赖本机 Blender，没装或失败时自动降级为浏览器 three.js 程序化渲染；第三种能力纯浏览器执行。
- **结果可复用**：每次生成都写历史记录，右栏可回看；`?scene=<id>` 是分享深链，`?prompt=...&auto=1` 是一键复现链接。
- **导出**：GLB（引擎用）、BLEND（进 Blender 继续改）、JS（能力三的场景代码）、JSON（场景规格，可手改后再喂回来）。

## 快速开始

```powershell
git clone https://github.com/shuzhanboke/scene-forge.git
cd scene-forge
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

### 版本锁定

本项目**只针对 Blender 5.2.x 验证过**（当前实测 5.2.5）。换大版本前请先跑一遍
`npm run smoke` 与 `npm run shot`，重点看建筑是否散架、材质是否过曝 —— 这两类问题
都是 Blender API 变更（而不是本项目逻辑）引起的：

| 依赖的 Blender API | 5.2 下的约束 |
|---|---|
| `bpy.ops.mesh.primitive_cylinder_add` | 已无 `radius1` / `radius2`，只有 `radius` |
| `bpy.ops.mesh.primitive_cone_add` | 仍有 `radius1` / `radius2`，与 cylinder 不对称 |
| `bpy.ops.object.transform_apply` | 用于把缩放/旋转烘焙进网格（见「坐标系」） |
| `bpy.ops.export_scene.gltf` | `export_apply` 必须为 `False` |
| 渲染引擎枚举 | `BLENDER_EEVEE_NEXT` 存在则用之，否则回退 `BLENDER_EEVEE` |

`GET /api/health` 的 `blenderVersion` 会把实际版本报出来，部署后第一件事就看它。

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

### 三种生成能力与 LLM

`POST /api/generate` 的 `mode` 字段决定走哪条路（默认 `classic`）：

| `mode` | 引擎（`result.engine`） | 产物 | 依赖 |
|---|---|---|---|
| `classic` | `blender` / `procedural` | GLB + BLEND | Blender；LLM 可选（精修规格） |
| `blenderMcp` | `blender-script` / `procedural` | GLB | Blender；LLM 可选（写建模脚本） |
| `liveThree` | `live-three` | 场景 JS 代码 | 纯浏览器，无需 Blender / 模型文件 |

三种能力下 LLM 都不是必须的：没配 `SCENE_LLM_*` 时分别回退到规则引擎 / 内置 Blender 模板脚本 / 内置 three.js 模板。`GET /api/health` 的 `modes` 字段会列出三档的说明，`llmConfigured` 告诉你当前是否配了 LLM。

### 可选：LLM 精修与代码生成

配上 LLM 后：classic 会精修场景规格，blenderMcp 会写建模脚本，liveThree 会写 three.js 场景代码：

```powershell
$env:SCENE_LLM_URL='https://api.openai.com/v1/chat/completions'
$env:SCENE_LLM_KEY='sk-...'
$env:SCENE_LLM_MODEL='gpt-4o-mini'   # 可选，默认 gpt-4o-mini
```

LLM 超时 90 秒，任何异常都退回规则引擎的规格，不会阻塞生成。

配置也可以写进项目根目录的 `.env`（Node 22+ 自带 `loadEnvFile`，无需装 dotenv；
真实环境变量优先，`.env` 只补空缺）。从 `.env.example` 复制即可：

```powershell
Copy-Item .env.example .env
# 编辑 .env 填入 SCENE_LLM_URL / SCENE_LLM_KEY
```

启动日志出现 `[scene-forge] 已载入 .env` 说明生效。

想在没有真实 Key 的情况下验证这条链路，用内置的假端点（它会故意把第一个物体改成金色球、
背景改纯黑，方便肉眼确认精修确实生效）：

```powershell
node scripts/mock-llm.mjs 9911          # 成功模式
node scripts/mock-llm.mjs 9911 --fail   # 失败模式（返回 500，验证自动回退）

$env:SCENE_LLM_URL='http://127.0.0.1:9911/v1/chat/completions'
$env:SCENE_LLM_KEY='test'
npm start
```

成功时服务端日志无异常、`spec.environment.background` 变 `#000000`、首个物体变 `sphere/#ffd700`；
失败时日志出现 `[sceneSpec] LLM refine skipped: LLM HTTP 500`，场景仍按规则引擎正常生成。

## 目录

```
scene-forge/
├─ index.html            单页 UI（左：输入与旅程；中：3D 视口；右：规格与历史）
├─ src/
│  ├─ main.js            three.js 渲染、程序化建模降级、任务轮询、历史与导出
│  └─ style.css
├─ server/
│  ├─ index.js           Express：上传、任务队列、历史、静态托管、Vite 中间件
│  ├─ config.js          三种生成能力的定义与模式归一化
│  ├─ aiClient.js        OpenAI 兼容 LLM 客户端（超时降级）
│  ├─ sceneSpec.js       提示词 → 场景规格（规则引擎 + 可选 LLM 精修）
│  ├─ blenderScript.js   LLM 写 Blender 建模脚本（能力二，内置模板兜底）
│  ├─ liveThree.js       LLM 写 three.js 场景代码（能力三，内置模板兜底）
│  └─ blenderRunner.js   探测 Blender、跑无头脚本、收集日志
├─ blender/
│  ├─ generate_scene.py  spec.json → scene.glb + scene.blend（能力一，Blender 5.2）
│  └─ run_script.py      执行 LLM 写的 Python 建模脚本 → scene.glb（能力二）
├─ scripts/
│  ├─ build.js           Vite 构建（把 TEMP 指到 .tmp，规避 Windows 权限问题）
│  ├─ start.js           生产启动（跨平台设置 NODE_ENV）
│  ├─ smoke-generate.mjs 端到端冒烟：提交任务并轮询到结束
│  ├─ smoke-inputs.mjs   端到端冒烟（素材版）：图片 + 模型 + 提示词一起提交
│  ├─ mock-llm.mjs       假 LLM 端点（成功 / --fail 两模式），验证 LLM 精修与回退
│  ├─ probe-ui.mjs       DOM 体检：历史列表、规格面板、按钮可用性、遮罩状态
│  └─ screenshot.mjs     Playwright 截图 + 运行时错误采集
└─ data/                 uploads / outputs / history（运行时生成，不入库）
```

## 上传的模型怎么进场景

Blender 的 glTF / OBJ / FBX 导入器已经把 Y-up 转成 Z-up，所以 `import_model()` **不再换轴**，
只做三件事（`blender/generate_scene.py:174-238`）：

1. **丢掉模型自带的相机与灯光**。上传的常常是别的工具导出的整包场景，自带 point 光会和本场景的
   两盏灯叠加（画面直接过曝），自带相机还会抢走渲染视角。名字以 `ground` 开头的网格在
   spec 已经有地面时也一并丢掉，避免两层地面打架。
2. **按包围盒居中**（不是按各物体 location 的平均值）：`center` 取所有网格世界坐标包围盒的
   平均，`lowest` 取最低点，模型因此稳踩在 y=0 上，不再半截埋进地面。
3. **整体缩放 + 绕 Z 旋转**，幅度来自 `spec.model.scale` / `rotation`。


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
| 上传模型后整个场景过曝 / 视角乱飞 | 模型自带 light / camera 被原样导入；`import_model()` 现在先删掉它们 |
| 上传模型陷进地面 / 悬空 | 之前用各物体 `location` 求平均当中心，多网格模型会算错；改用世界坐标包围盒中心 + 最低点贴地 |
| 历史场景标题全是「已生成场景」 | `job.result` 之前没带 `title`；现在补上，前端再回退到 `spec.title` 兼容老记录 |
| 能力二（AI 写 Blender 脚本）只建模不导出、报「Blender 未写出状态文件」 | `runBlender()` 把用户脚本当 harness 直接跑了，脚本里没有导出/写状态逻辑；现改为 `run_script.py` 包裹执行用户脚本再导出 |
| 能力一（classic）首跑 FileNotFoundError | `spec.json` 之前写在 Blender 调用之后；现各分支都在 runBlender 前先写 spec |
| `liveThree` 场景不显示或动画不动 | 代码必须由浏览器执行，服务端只提供 JS 文本；前端需 fetch `codeUrl` → `executeLiveThree` → 每帧调 `ctx.onFrame` |
| 手机上页面横向滚动、右侧被切掉 | 三栏 grid 的最小宽（320+420）撑破视口；`@media (max-width:820px)` 压成一栏纵向流 |

## 响应式断点

| 宽度 | 布局 |
|---|---|
| > 1100px | 三栏：输入 / 视口 / 规格 + 历史 |
| 820–1100px | 两栏：隐藏右侧面板（规格与历史），视口变宽 |
| ≤ 820px | 一栏纵向流：输入 → 视口（62vh）→ 规格与历史；顶栏副标题与按钮文字缩小 |

## 验收

```powershell
npm run check                                   # 四个 JS 文件的语法检查
npm run build                                   # 前端生产构建
npm start                                       # 另开一个窗口

npm run smoke -- "一个钢铁小屋，金属外墙，人字屋顶，工业风，冷灰色调"
# → 打印 create / 阶段推进 / final status = done / total 秒数

npm run smoke:inputs -- .tmp/ground-test.png .tmp/monkey.obj "极简展厅，白色墙面，一个中央展品"
# → 图片 + 模型 + 提示词一起提交，末尾打印 spec.image / spec.model / objects 数

npm run shot -- 验收 "?scene=<刚生成的 id>" 3000  # 截图落到 .shots/验收.png
# → 同时输出 title / stats / engine / canvas 尺寸与运行时错误列表（应为空）

npm run probe -- "?scene=<刚生成的 id>" 3000
# → 输出 JSON：标题/状态/引擎/历史条数/规格面板行数/六个按钮的 disabled 状态/遮罩是否隐藏
```

三种生成能力逐一验收（提交时带 `mode=classic|blenderMcp|liveThree`）：

```powershell
# 用 Node fetch+FormData 最方便（PowerShell 的 Invoke-RestMethod -Body hashtable
# 提交 multipart 会报「提示词不能为空」，别用）
node .tmp/test-modes.mjs
# → classic: engine=blender, GLB 约 13 KB
# → blenderMcp: engine=blender-script, GLB 约 55 KB（内置模板 40 物体）
# → liveThree: engine=live-three, codeUrl 有值（内置模板约 1 KB）
# 浏览器截图（需 Playwright chromium）：node .tools/sf-modes-shot.mjs
```

素材冒烟用的样例文件可以现做一个（OBJ / FBX 都能测）：

```powershell
blender/blender-5.2.5-windows-x64/blender.exe --background --factory-startup --python .tmp/make_samples.py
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

### 现网：scene.shuzhan.one

线上入口是 **Cloudflare Tunnel**（`gpu-lab/bin/cloudflared.exe tunnel --protocol http2 run lumi-chat`），
ingress 里 `scene.shuzhan.one → http://127.0.0.1:8787`，DNS 是灰云 CNAME 指向
`3f1b99ba-0c70-4bee-9407-9284a23d8e69.cfargotunnel.com`。隧道与门户同机，**本机关机就 502**。

### 公网护栏（必读）

挂到公网后，任何拿到链接的人都能让本机跑 Blender。`server/index.js` 里做了三层限制，
默认值可在 `.env` 里改：

| 变量 | 默认 | 作用 |
|---|---|---|
| `SCENE_MAX_CONCURRENT` | `2` | 同时最多几个任务，超了直接 429 |
| `SCENE_COOLDOWN` | `30` | 同一 IP 两次生成的最小间隔（秒） |
| `SCENE_DAILY_QUOTA` | `80` | 全站每日上限，计数写在 `data/quota.json`（跨重启用） |
| `SCENE_ACCESS_PASSWORD` | 空 | 配了就开 HTTP Basic 鉴权；**不配 = 完全公开** |

`GET /api/health` 会返回 `guarded` 与 `limits.usedToday`，部署后先看这两个值。

## 数据与清理

`data/` 三个子目录都在 gitignore 里，可以随时整体删除，服务会自动重建。
单次生成产物在 `data/outputs/<jobId>/`：`scene.glb`、`scene.blend`、`spec.json`、
`spec.public.json`（脱敏，供前端与下载）、`status.json`。

历史列表只读 `data/history/*.json`，所以**没有历史记录的 `outputs` 目录在页面上看不到**
（早期手工调试留下的产物就是这种）。产物仍可直连 `/api/scenes/<id>/glb` 取到，
要彻底清掉就删对应目录：

```powershell
# 列出「有产物但没历史记录」的孤儿目录
node -e "const fs=require('fs');const o=fs.readdirSync('data/outputs');const h=new Set(fs.readdirSync('data/history').map(f=>f.slice(0,-5)));console.log(o.filter(d=>!h.has(d)).join('\n'))"
```

