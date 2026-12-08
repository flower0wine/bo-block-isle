# 《BO! 方糖浮岛》v2.0 — 深度玩法、机关视效与 10 关升级规格书

> 本规格书延续 [SPEC.md](./SPEC.md) 的大圆角盲盒潮玩美学，由 Antigravity 全权决定全部新增设计风格、色彩材质、Blender 模型细节、4 大新机制规则、3 套摄影棚主题氛围、动态特效与 Levels 7–10 精确坐标。DSH 必须严格按此落地执行。

---

## 一、新增 5 件 Blender 5.0 玩具积木模型（`tools/blender/build_assets.py` 追加）

全部遵循原有坐标铁律（Blender `-Y` 对应 Three.js `+Z`；地上物底面 `bz = 0.0`；地块盖板顶面 `bz = 0.0`，底面 `bz = -0.20`；大圆角 `Bevel segments = 4~5` + 平滑着色 + 精确 sRGB→Linear）：

1. **`spring_pad.glb`**（云端弹簧垫，底面 `bz = 0.0`，默认弹跳箭头指向 `+Z` / Blender `-Y`）：
   - 必须保留独立命名节点 `Base`（奶白圆角方形底座 `0.76 × 0.76 × 0.08`, `#EEF4FA`）与 `Pad`（便于弹射时做弹性压缩/弹出动画！）。
   - `Base` 与 `Pad` 之间用一圈螺旋状或双环圆润金属奶金色弹簧圈（`#F5C85B`, `metallic: 0.25, roughness: 0.28`）。
   - `Pad`：饱满圆角珊瑚红弹垫（`0.66 × 0.66 × 0.14`, 位于 `bz = 0.16..0.30`, `#F15B50`, `roughness: 0.24, clearcoat: 0.36`），顶面中央镶嵌一枚圆润奶白向前小箭头凸标（`#FFFDF7`），直观指示弹跳方向！
2. **`crumble_tile.glb`**（脆脆威化饼干砖盖板，顶面 `bz = 0.0`，底面 `bz = -0.22`，替代普通 `grass_cap`）：
   - 主体：`0.96 × 0.96 × 0.22` 圆角奶酥饼干色块（`#F2C98A`, `bevel = 0.055`, `roughness: 0.44`）。
   - 表面十字与斜向刻槽/凸起酥脆裂纹条（浅焦糖色 `#C98A4B`）+ 四角微量破碎缺口感圆润小块，让玩家一眼识别“踩过就会碎裂”！
   - 配套脆砖底座直接复用 `soil_plain` 或轻微做小一号的焦糖饼干底座（在 Three.js 场景中整格作为一个组合，离开时整格晃动并翻滚下落缩放消散！）。
3. **`ice_tile.glb`**（冰霜滑滑糖砖盖板，顶面 `bz = 0.0`，底面 `bz = -0.20`）：
   - 主体：`0.98 × 0.98 × 0.20` 圆角透亮冰蓝色块（`#8CE4FF`, `bevel = 0.055`, `roughness: 0.09`, `clearcoat: 0.90`）。
   - 顶面镶嵌两条精致的斜向纯白反光圆角滑痕条（`#F2FCFF`, 凸出 `0.008`），呈现晶莹滑溜的冰糖塑料感！
4. **`button_lilac.glb`**（紫丁香齿轮旋转按钮，底面 `bz = 0.0`，与 `button_blue` 同构，必须包含独立命名节点 `Base` 与 `Cap`）：
   - `Base`：奶白圆角底座（`0.74 × 0.74 × 0.09`, `#EEF4FA`）。
   - `Cap`：梦幻紫丁香色圆角按键帽（`0.58 × 0.58 × 0.14`, `#9B7BF7`, `roughness: 0.24, clearcoat: 0.36`），顶面中央镶嵌奶白圆润环形旋转符号（3/4 圆弧环 + 小三角箭头，`#FFFDF7`），挂在 `Cap` 节点下随按键一起下压！
5. **`turntable_hub.glb`**（《纪念碑谷》式旋转转盘中心齿轮盖板，顶面 `bz = 0.0`，底面 `bz = -0.24`）：
   - 外圈带 8 枚圆润软胶齿轮凸齿的圆盘（外径 `0.94`, `#7ED9C2` 薄荷青绿与 `#FAF6EC` 奶白双色同心圆环，`bevel = 0.03`），中央嵌一枚紫丁香小圆铆钉（`#9B7BF7`），与紫丁香按钮形成清晰的颜色视觉关联！

---

## 二、4 大全新解谜机关核心规则（`src/core/` 纯逻辑层）

保持零 DOM/Three 依赖，所有新机制全部纳入不可变 `GameState`、撤销栈 `history`、BFS 步行寻路与 `solver.ts` 状态空间求解器！

### 1. 云端弹簧垫 (`SpringDef`)
- 定义：`{ x: number; y: number; z: number; dir: Cardinal; target: Position }`
- **小猪踏入弹簧垫**：
  - 若目标格 `target` 当前可通行且没有被木箱占据：小猪落到弹簧垫瞬间自动弹飞至 `target`！产出事件 `{ type: 'spring', entity: 'piggy', from, to: target, pad }`，并在落点结算按钮/木桥/采花/终点（支持落到普通草地、按钮、甚至链式连跳，防死循环上限 6 跳）。
  - 若 `target` 不可通行或被木箱占住：小猪正常停在弹簧垫格上不发射。
- **推木箱上弹簧垫**：
  - 当小猪将 `crate` 推到弹簧垫格上时，若 `target` 是可行走格（且非管道/非其他木箱占据）：木箱立刻被弹飞到 `target`！产出事件 `{ type: 'spring', entity: 'crate', crateIndex, from, to: target, pad }`，小猪前进到原本木箱的位置，随后在落点结算 `hold` 踏板与木桥变化！

### 2. 脆脆威化饼干砖 (`kind: 'crumble'`)
- 地块 `TileDef` 新增 `'crumble'` 类型：`{ x, y, z, kind: 'crumble' }`。
- `GameState` 新增 `brokenTiles: readonly string[]`（记录已碎裂的 `positionKey`）。
- 规则：
  - 未碎裂时可通行。
  - 每当一次移动使**小猪**或**木箱**离开某个 `crumble` 格（且移动后该格上不再有任何实体）时，将该格加入 `brokenTiles` 并产出 `{ type: 'crumble', position }` 事件！碎裂后不可再通行。

### 3. 冰霜滑滑糖砖 (`kind: 'ice'`)
- 地块 `TileDef` 新增 `'ice'` 类型：`{ x, y, z, kind: 'ice', soil?: SoilVariant }`。
- 规则：
  - **小猪滑行**：当小猪沿方向 `dir` 走上一块 `ice` 格时，自动持续沿 `dir` 滑行（每经过一格均会触发途中采花、踩踏板），直到满足以下任一条件停止：
    1. 到达一块**非冰面**的可通行格（停在该格，若是弹簧垫/管道则继续正常触发！）；
    2. 前方一格不可通行或被木箱挡住（安全急停在当前冰格上！）；
    3. 防御上限 16 格。
  - 产出 `{ type: 'slide', from, to, path: Position[], entity: 'piggy' }` 事件，让 3D 小猪播放顺滑溜冰动画与冰晶尾迹！
  - **木箱滑行**：当小猪把 `crate` 沿方向 `dir` 推到一块 `ice` 格上时，木箱同样沿 `dir` 在冰面上持续滑行，直到停在非冰格（若是弹簧垫则接着弹射！）或被前方悬崖/障碍/管道/另一木箱挡住停在当前冰格！产出 `{ type: 'slide', from, to, path, entity: 'crate', crateIndex }` 事件。

### 4. 齿轮旋转转盘 (`TurntableDef` + `kind: 'rotate'` 紫丁香按钮)
- 定义：
  - `TurntableDef`: `{ id: string; pivot: Position; arms: readonly (readonly [number, number])[]; initialRotation?: 0 | 1 | 2 | 3 }`
    - `pivot` 格本身固定可行走（渲染 `turntable_hub.glb` + 土块）。
    - `arms` 列表定义旋转 `0` 时的相对 `(dx, dz)` 偏移（例如 `[[-1, 0], [0, 1]]`）。顺时针旋转 `90°` 公式（在 X 向右、Z 向前的网格中，顺时针 90° 为 `(dx, dz) -> (-dz, dx)`！请校验：`W(-1,0) -> N(0,-1) -> E(1,0) -> S(0,1)`！来验证一下：
      - `(-1, 0)` 代入 `(-dz, dx)` -> `(0, -1)` = **N**！
      - `(0, -1)` 代入 `(-dz, dx)` -> `(1, 0)` = **E**！
      - `(1, 0)` 代入 `(-dz, dx)` -> `(0, 1)` = **S**！
      - `(0, 1)` 代入 `(-dz, dx)` -> `(-1, 0)` = **W**！
      - 完美顺时针 90° 旋转！
  - `ButtonDef` 的 `kind` 新增 `'rotate'`（配置 `turntableId: string`，模型为 `button_lilac.glb`）。
  - `GameState` 新增 `turntableRotations: Readonly<Record<string, 0 | 1 | 2 | 3>>`。
  - **触发旋转**：当小猪踩上 `kind: 'rotate'` 按钮（且上一步不在该按钮上）时，对应 `turntableId` 顺时针旋转 `+1 mod 4`！
    - **转盘载箱联动**：若旋转前有任何 `crate` 位于该转盘的某条悬臂格上，该 `crate` 的坐标同步随该悬臂顺时针旋转 `90°` 到新悬臂位置（前提是新位置无静态阻塞，关卡设计保证旋转空间畅通）！
    - 产出 `{ type: 'rotate', turntableId, fromRotation, toRotation, movedCrates: { crateIndex, from, to }[] }` 事件，让 3D 转盘与上面的木箱以平滑缓动同步旋转 90°！

---

## 三、三套摄影棚昼夜主题氛围与炫酷视效（`src/scene/`）

1. **三套主题氛围（`ThemeId = 'mint' | 'peach' | 'twilight'`）**：
   - 每个 `LevelDef` 指定默认 `theme`：第 1–4 关 `'mint'`，第 5–7 关 `'peach'`，第 8–10 关 `'twilight'`；HUD 右上角新增 🎨 主题切换按钮（支持循环切换 `'auto' | 'mint' | 'peach' | 'twilight'`）。
   - **Mint Morning（薄荷晴空）**：沿用现有一致配方（背景 `#BCECD8 → #A6E1C8 → #91D4B8`，主光 `#FFF8EE` `2.85`，半球 `#DCF9EC / #C87C3E` `0.48`，肥皂泡）。
   - **Peach Golden Hour（蜜桃黄昏）**：背景 `#FFE6CF → #FFC9A6 → #F5A39B`，主光暖金 `#FFE0B0` `3.0`（位置压低更斜 `[-7.5, 9.2, 6.5]` 拉出温暖夕阳长影），半球 `#FFF0DF / #B5644C` `0.50`，空中增加柔和金色光斑微尘慢浮。
   - **Dreamy Twilight（星梦紫夜）**：背景 `#B6C4FA → #99A3EC → #7E87D6`，清透月光主光 `#E6EEFF` `2.55`，半球 `#C8D6FF / #6D5A9E` `0.56`，同时给小屋窗户/门洞、按钮发光环、小雏菊花心与冰砖赋予柔和暖金/星蓝自发光，空中漂浮微光星点！
2. **浮岛积木入场拼装动画（Block Pop-in Entrance）**：
   - 每次切换关卡，所有地形块与机关按距离岛心半径错峰延迟（`delay = dist * 0.032s`，总长约 `0.45s`），从 `y - 0.65, scale 0.2` 弹性过冲（back-out）弹起落位！`reducedMotion` 时瞬间到位。
3. **活灵活现的微缩生态动效**：
   - **烟囱小烟圈**：`house_goal` 烟囱口每隔 `1.8s` 吐出一颗奶白圆球小烟云，缓缓上升膨胀淡出。
   - **出水嘴滴水循环**：`soil_spout` 下的两颗水滴持续做平滑下坠与再生循环，落水更有生命力。
   - **小猪情绪微动作**：空闲 `4s` 后随机轻微歪头或小蹦一下；撞墙不可走时做短促 Q 弹“磕头回弹”动画（`bump(dir)`）并播放可爱的闷响 `playBump()`；滑冰时身体微微后仰并拖出冰晶小粒子；弹簧飞跃时高抛物线翻转 `360°` 伴随暖金圆环冲击波！
   - **悬停机关连线弧（Energy Circuit Arc）**：鼠标悬停在任意按钮、旋转按钮或传送管道上时，在空中绘制一条由流动发光小珠组成的柔和虚线抛物弧，直连对应的木桥/屋门/转盘或配对管道，因果关系一目了然！

---

## 四、新增 Levels 7–10 精确坐标（`src/core/levels.ts` 追加）

1. **Level 7：`弹跳云端 · 飞箱越海`**（`theme: 'peach'`）
   - `start`: `(-3, 0, 0, 'E')`
   - `house`: `{ centerX: -0.5, y: 0, centerZ: -5, facing: 'S', porch: (0, 0, -4) }`
   - 西主岛 `y=0`：
     - `blocked(-3,0,-1,'tree_cube')`, `grass(-2,0,-1)`, `grass(-1,0,-1)`
     - `grass(-3,0,0)`, `grass(-2,0,0)` [**Crate #1**], `grass(-1,0,0,'studs')`, `grass(0,0,0)` [**Spring #1**: `dir:'E', target:(2,0,0)`]
     - `grass(-3,0,1,'plain',{extraUnderSoil:'hollow',hasBoPlaque:true})`, `grass(-2,0,1,'recess')`, `grass(-1,0,1)`
   - 东侧孤岛 `y=0`：
     - `grass(2,0,0,'studs')` [**Amber Hold Plate `'holdBridge7'`**]
     - `grass(2,0,1,'spout')` [**Daisy #2**]
     - `grass(2,0,-1)` [**Spring #2**: `dir:'W', target:(-1,0,-1)`]
   - 北向木桥 `y=0`：`bridge(-1,0,-2,'holdBridge7','Z')`, `bridge(-1,0,-3,'holdBridge7','Z')`
   - 北侧小屋岛 `y=0`：`grass(-1,0,-4)` [**Daisy #3**], `grass(0,0,-4,'studs')` [**Goal Porch**], `blocked(-1,0,-5)`, `blocked(0,0,-5)`
   - `daisies`: `(-2,0,-1)`, `(2,0,1)`, `(-1,0,-4)`
   - `hint`: `'先自己飞去东岛摘花再弹回，然后把木箱弹上东岛琥珀踏板架桥！'`

2. **Level 8：`酥脆小径 · 威化一笔画`**（`theme: 'twilight'`）
   - `start`: `(-2, 0, 1, 'E')`
   - `house`: `{ centerX: 0.5, y: 1, centerZ: -5, facing: 'S', porch: (0, 1, -4), requiredSwitchId: 'door8' }`
   - 下层 `y=0`：
     - `grass(-2,0,1,'recess')`, `grass(-2,0,0)`, `crumble(-2,0,-1)`, `grass(-1,0,-1)`（北侧诱饵捷径）
     - `crumble(-1,0,1)`, `grass(0,0,1,'studs')` [**Daisy #1**], `crumble(1,0,1)`, `grass(2,0,1)` [**Blue Latch Button `'door8'`**]
     - `crumble(2,0,0)`, `grass(2,0,-1,'spout')` [**Daisy #2**], `crumble(1,0,-1)`, `grass(0,0,-1)` [**Green Pipe A**]
     - `blocked(-3,0,0,'tree_cube')`, `blocked(1,0,0,'logs_prop')`
   - 上层 `y=1`：
     - `grass(-1,1,-3,'studs')` [**Green Pipe B**], `crumble(0,1,-3)`, `grass(1,1,-3)` [**Daisy #3**], `crumble(1,1,-4)`, `grass(0,1,-4,'studs')` [**Goal Porch**]
     - `blocked(0,1,-5)`, `blocked(1,1,-5)`
   - `daisies`: `(0,0,1)`, `(2,0,-1)`, `(1,1,-3)`
   - `hint`: `'威化饼干砖踩离即碎！规划一笔画路线按蓝钮并集齐小花。'`

3. **Level 9：`冰糖滑道 · 挡板巧思`**（`theme: 'twilight'`）
   - `start`: `(-3, 0, 0, 'E')`
   - `house`: `{ centerX: 0.5, y: 0, centerZ: -3, facing: 'S', porch: (1, 0, -2), requiredSwitchId: 'door9' }`
   - 西岸 `y=0`：
     - `blocked(-4,0,-1,'tree_cube')`, `grass(-3,0,-1)` [**Daisy #1**], `grass(-2,0,-1)`
     - `grass(-3,0,0)`, `grass(-2,0,0,'recess')` [**Crate #1** 初始位于 `(-2,0,0)`]
     - `grass(-3,0,1,'plain',{extraUnderSoil:'hollow',hasBoPlaque:true})`, `grass(-2,0,1)`
   - 中央 `3×3` 冰糖滑场 `y=0`：`x ∈ {-1, 0, 1}, z ∈ {-1, 0, 1}` 全部 `ice(x, 0, z)`（共 9 格）
   - 南岸出口 `y=0`：`grass(0,0,2,'studs')` [**Daisy #2** + **Blue Latch Button `'door9'`**]
   - 北岸小屋岛 `y=0`：`grass(0,0,-2)` [**Daisy #3**], `grass(1,0,-2,'studs')` [**Goal Porch**], `blocked(0,0,-3)`, `blocked(1,0,-3)`, `blocked(2,0,-2,'logs_prop')`
   - `daisies`: `(-3,0,-1)`, `(0,0,2)`, `(0,0,-2)`
   - `hint`: `'冰面会一路滑到底！先把木箱滑进冰场当挡板，借它急停转向。'`

4. **Level 10：`星辰齿轮 · 终极浮岛`**（`theme: 'twilight'`）
   - `start`: `(-3, 0, 0, 'E')`
   - `house`: `{ centerX: 4.5, y: 1, centerZ: -2, facing: 'S', porch: (5, 1, -1) }`
   - 中央旋转齿轮转盘：`turntables: [{ id: 'gear1', pivot: (0,0,0), arms: [[-1,0], [0,1]], initialRotation: 0 }]`（`pivot` `(0,0,0)` 也放入 `tiles` 作为可行走转轴格，悬臂格由转盘动态提供通行与渲染！）
   - 西翼起点岛 `y=0`：`grass(-3,0,0)`, `grass(-2,0,0)` [**Crate #1**], `grass(-3,0,1,'studs')` [**Daisy #1**], `grass(-2,0,1)` [**Purple Rotate Button `'gear1'`**], `blocked(-3,0,-1,'tree_cube')`
   - 南翼花岛 `y=0`：`grass(0,0,2,'recess')`, `grass(1,0,2,'spout')` [**Daisy #2**]
   - 北翼机关岛 `y=0`：`grass(0,0,-2)`, `grass(0,0,-3,'studs')` [**Amber Hold Plate `'finalBridge'`**], `grass(1,0,-2)` [**Purple Rotate Button `'gear1'`**]
   - 东翼跨海桥与云巅 `y=0..1`：
     - `grass(2,0,0,'plain',{extraUnderSoil:'hollow',hasBoPlaque:true})`, `bridge(3,0,0,'finalBridge','X')`, `grass(4,0,0,'studs')`
     - 木梯连接 `upper: (4,1,-1)` 与 `lower: (4,0,0)`
     - 云巅 `y=1`：`grass(4,1,-1)` [**Daisy #3**], `grass(5,1,-1,'studs')` [**Goal Porch**], `blocked(4,1,-2)`, `blocked(5,1,-2)`, `blocked(3,1,-1,'logs_prop')`
   - `daisies`: `(-3,0,1)`, `(1,0,2)`, `(4,1,-1)`
   - `hint`: `'把木箱推上齿轮转盘，按紫丁香按钮将它旋转 90° 送往北岸压踏板！'`

---

## 五、HUD 与智能锦囊升级（`src/ui/hud.ts`, `src/audio/soundBox.ts`）

1. 右上角工具栏新增：
   - **`💡 提示` 按钮**：调用 `solveFromState(currentState)` 计算三花最优下一步；若可达，在 3D 场景用柔和金色脉冲光环标出推荐落脚格（若推荐原地钻管则标出脚下管口）并弹出轻量胶囊提示；若当前已无三花解（例如威化砖踩错或木箱推死），温柔提示 `"当前路线无法拿齐三花，试试撤销 (Z) 或重置 (R) 哦"`！
   - **`🎨 氛围` 按钮**：循环切换 `自动 / 晴空 / 黄昏 / 星夜` 摄影棚主题。
2. 选关抽屉按 3 大章节分组展示 10 关（第 1 章·薄荷晴空 1–4 关、第 2 章·蜜桃黄昏 5–7 关、第 3 章·星梦紫夜 8–10 关），展示总收集雏菊进度（例如 `🌼 12 / 30`）。
3. `soundBox.ts` 新增 5 种玩具音效：`playSpring()`（弹性 boing 滑音）、`playCrumble()`（清脆饼干咔嚓）、`playSlide()`（晶莹滑冰风铃）、`playRotate()`（机械发条咔哒咔哒）、`playBump()`（软胶轻磕闷音）。
