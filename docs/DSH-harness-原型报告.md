# Scene Forge × DSH harness 原型报告

> 日期：2026-12-08。目标：验证「以 DSH 框架为底座、大模型为大脑」能否撑起
> Planner → Actor → Inspector → Critic → Revise 的场景生成闭环（调研里说的 harness）。
> 结论：**能**。原型跑通了一轮完整自评闭环，v1 → v2 的 critic 评分 4.4 → 6.1，
> 四项视觉指标全面改善。本报告记录做法、数据与固化建议。

## 1. 为什么是 DSH

裸 LLM 只能「一次性吐代码」，缺少三样东西：工具执行、视觉反馈、独立评审。
DSH（本机版本 `dsh-desktop-runtime 0.2.2-rc.5`）正好提供这层骨架：

- `workflow`：用 JS 脚本编排多个子代理，支持 phase / pipeline / schema 结构化输出；
- `subagent`：planner、builder、inspector、critic 各司其职，critic 是 fresh context；
- `skill`：把 prompt / rubric 固化成可复用指令；
- shell / 文件 / Playwright：跑 Blender 无头、截图、读文件；
- MCP bundle：将来可接 `ahujasid/mcp-for-blender`（`execute_blender_code` / `look` / `generate_3d`）。

我（混元 Hy）作为其中的大模型提供规划、代码生成与评分判断。DSH 是 harness，不是模型。

## 2. 原型结构（工作文件都在 `.tmp/harness/`，不入库）

```
.tmp/harness/
├─ _blender_render.py   Blender 后台渲染 runner：exec 脚本 → 补相机/灯 → EEVEE 出 PNG
├─ render.py            python 调 Blender 的封装（捕获 Traceback）
├─ vision_check.py      Pillow 量化 PNG → metrics + heuristic_gaps + 64×24 亮度 ASCII 图
├─ plan_r1.py / r1.png  Planner 首轮脚本 / 渲染
└─ plan_r2.py / r2.png  Revise 修订脚本 / 渲染
```

**关键设计：文本模型看不到图片**。`vision_check.py` 把渲染结果转成两类可判读信号：
1. 量化 metrics（亮度分位数、饱和度、edge_density、color_buckets、黑白占比）；
2. 亮度 ASCII 图（`. :- = + * # % @`），作为「视觉代理」喂给 critic。

这解决了「LLM 没有眼睛」的根本问题——critic 依据 ASCII 图里能看到的结构
（比如「第 2–7 行同一列图案重复」→楼体复制粘贴、「最亮只到 `=`」→辉光不足）
给出**具体可执行**的 gap，而不是「不够好」。

## 3. 闭环流程（6 个 phase，全部由 DSH workflow 驱动）

```
Planner ─写脚本→ Actor/Inspector ─渲染+体检→ Critic(4维打分) ─具体gap→
Revise ─改脚本→ Actor/Inspector ─渲染+体检→ Critic(对比打分+verdict)
```

- 场景意图：「一座赛博朋克风格的城市夜景，蓝紫色霓虹灯光，雨夜，高低错落的摩天楼，电影感构图」。
- Critic rubric：composition / lighting / materials / details，各 0–10，取平均。
- 退出条件原设计含「≥8 或停滞」，本次只跑一轮修订用于验证闭环。

## 4. 结果（量化）

| 指标 | v1（首轮） | v2（修订后） | 变化 |
|---|---|---|---|
| critic 总分 | 4.4 | 6.1 | **+1.7** |
| edge_density | 0.0018 | 0.0037 | +106% |
| color_buckets | 192 | 385 | +100% |
| 亮度 p90 | 117.6 | 184.6 | +57% |
| near_white_ratio | 0 | 0.0016 | 出现高光 |
| near_black_ratio | 0.0265 | 0.0078 | 暗部减少 |

v1 的 5 条 critic gap（原文节选）：
- 「霓虹辉光不足、整体偏暗 … ASCII 最亮仅到 `=`/`*`、无 `#%@`，画面像灰盒子」；
- 「建筑缺少屋顶与立面细节：edge_density=0.0018（远低于 0.01）」；
- 「几何重复单调：ASCII 第 2–7 行同一列图案反复出现」；
- 「材质与色彩种类偏少：color_buckets=192」；
- 「雨夜氛围缺失」。

Revise 逐条回应：加了 bloom 合成器节点 + 自发光霓虹、窗格阵列 + 四种屋顶结构、
三种地标异形塔楼、6 色霓虹 + 暖色车灯、420 条雨丝 + 湿滑镜面地面。渲染 379 对象，脚本 199 行。

v2 verdict（critic 原文）：「保留 v2 … 四项可量化指标全面改善且直击 v1 五大 gap …
唯一未达标项是细节密度仍只有 0.0037（目标 0.01），且 p10 抬升到 48 使暗部略平、
饱和度降至 0.452。总体 v2 明显优于 v1，值得保留为当前基线」。

## 5. 学到的教训

1. **`inspect.py` 会遮蔽标准库 `inspect`** → Pillow/dataclasses 导入崩。改名 `vision_check.py`。
2. **Blender 5.2 的 EEVEE 标识是 `BLENDER_EEVEE`**，不是 `BLENDER_EEVEE_NEXT`；
   用错会 `enum not found`，脚本仍 `EXIT 0` 但不出图——必须检查 PNG 是否存在。
3. **文本模型必须拿到「视觉代理」**：只有 metrics 不够，ASCII 图让 critic 能指出
   「列图案重复」「无近白高光」这类结构性 gap。
4. **critic 必须 fresh context**：看过 planner 思路的 agent 打分会偏宽松。
5. **heuristic gap 与 critic gap 要分工**：前者是确定性阈值线索，后者做语义判断，
   两者一起喂给 Revise 效果最好。

## 6. 固化进产品的建议

当前原型是「DSH 里手工跑通」，离线上产品还差两步：

### 阶段 1（低成本，DSH 内）：把原型变成可复用 skill
- 把 6 个 phase 的 prompt 固化为 DSH skill（`scene-forge-harness`），
  以后一句「优化这个场景」就能跑闭环。
- 接 `mcp-for-blender`，用 `look` 工具替代 ASCII 图，critic 直接看多视角截图。

### 阶段 2（产品化）：固化进 scene-forge 的 Node 服务
- 把 `vision_check.py` 的指标逻辑移植成 JS/TS，避免线上依赖 Python；
- 把闭环做成服务端「精修」动作：生成后渲染 → critic agent（走 `SCENE_LLM_*`）
  评分 → 低分带 gap 改脚本重跑一轮，作为「真实感」模式的额外选项；
- 保留「快速」模式（现在的单次生成），把「精修」做成用户可选的按钮，
  明确标注额外耗时/成本。

### 不建议
- 不建议把 DSH 本身当线上引擎：它是桌面/操作者环境（profile、审批、ACP 会话），
  不适合匿名网友每人开会话。DSH 用来**建和打磨**这条流水线最合适。

## 7. 原型验证命令（复现）

```powershell
cd 'D:\ai\自制ai应用\网站集成\scene-forge'
# 渲染 + 体检（单张）
python .tmp/harness/render.py <脚本绝对路径> <输出png绝对路径>
python .tmp/harness/vision_check.py <png绝对路径> --ascii
# 完整闭环：在 DSH 里调用 workflow 工具，meta.name=scene-forge-harness-prototype
# 脚本见本会话记录（6 个 phase 的 prompt）。
```

> 成熟度：原型验证通过，非产品代码。`.tmp/harness/` 全部在 `.gitignore` 内，
> 本报告是唯一入库的交付物。
