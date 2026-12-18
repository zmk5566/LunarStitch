# Discussion Case: 桌面 1:1 投影裁剪与真皮避伤排料（Projector Cutting-Table & Hide-Aware Nesting）

> **用途说明**：本文档作为 **LunarStitch v2** 的设计讨论与论文写作案例备忘（面向 ACM DIS / UIST 论文 Discussion 章节与博士论文相关章节），聚焦「开源参数化软结构系统如何通过轻量家用投影仪走出屏幕、回到独立手艺人的真实裁床桌面」，并梳理草根手工社区、工业闭源裁床与批判性设计理论之间的张力与汇合点。

---

## 1. 核心论点：夹在「死 PDF 草根投影」与「天价工业避伤裁床」之间的中间道路

在传统服装与手工皮具制作流程中，数字纸样落到真实布料或皮革之间始终横着一道高摩擦的断层：要么打印并手动拼接数十张一次性 A4 纸（耗纸、胶带拼缝累计误差大、修改版型后全套作废），要么找激光切割制作亚克力硬版（适合量产，但扼杀了单件定制与反复试错的弹性）。

围绕“用光影代替纸版”这一想法，现实世界中其实已经生长出两个彼此几乎毫无交集的领域：

| 维度 | 草根开源世界（Projector Sewing） | 闭源工业世界（视觉皮革/纺织裁床） | **LunarStitch v2 的中间道路（`@lunarstitch/plugin-projector`）** |
| :--- | :--- | :--- | :--- |
| **代表实践** | [Pattern Projector](https://github.com/Pattern-Projector/pattern-projector)（开源 PWA）、全球独立裁缝社区 | 奢侈皮具工坊与自动化裁床的相机-投影双向单应视觉排料系统 | Cordis 插件化投影视图 + Plan-9 VFS 实时单源工艺管线 |
| **硬件门槛** | 二手短焦/超短焦家用投影仪 + 普通吊架/悬臂 + 切割垫 | 数十万级闭源光学标定机台 + 专有工业相机与数控刀头 | 沿用普通家用投影仪 + 浏览器 4 点单应性矩阵（Homography）校准 |
| **投射内容** | **静态死 PDF**：无法边投边改参数，缺乏工艺图层语义与物理状态 | 静态/半自动 DXF 排料轮廓，服务于工厂计件与出材率最大化 | **活的参数化工艺矢量**：`CUT`、`SEW_LINE`、`EDGE_FINISH`、`PUNCH`、`FOLD`、`ZIPPER`、`HARDWARE` 与 3D 物理张力联动 |
| **材料关系** | 主要面向均质卷布（省纸、格纹对条、轮刀直裁） | 擅长应对有机不规则真皮原皮的疤痕识别与自动套排 | 同时覆盖**织物对格/直裁**与**天然原皮的手工避伤排料（Hide-Aware Nesting）** |
| **谁掌握主导权** | 个人手艺人拥有工具，但受限于静态图纸无法反向对话 | 算法与工厂指标主导，工人沦为执行机器指令的操作员 | 保持**人与材料之间的商议空间**：机器负责 1:1 透视校准与单源联动，审美取舍与避伤留疤由手艺人亲手决定 |

**核心主张**：LunarStitch v2 的投影裁剪台不是把工业自动裁床廉价复刻到书桌上，而是借助浏览器里的轻量单应性变换与 Plan-9 VFS 的响应式编译，把**“活的 2D/3D 工艺单源真值”直接投射为桌面上毫米级可交互的光线**——既延续了草根 Projector Sewing 的开源去纸化精神，又把原先被闭源工厂垄断的“真皮原皮避伤排料”归还给独立作坊与个人制作者。

---

## 2. 案例细读：同一束光，在「织物」与「天然原皮」上的两种手艺对话

在 LunarStitch v2 的双领域（Apparel + Leathercraft）语境下，桌面投影展现出两种截然不同却彼此照亮的物质性场景：

### 2.1 服装场景：去纸化直裁、格纹对条与「裁床边改版」
- 以 `Men's Short-Sleeve Work Shirt`（5 片开襟男装工装衬衫）为例：桌面投影把 `front_right`、`front_left`、`back_shirt`、`sleeve_left`、`sleeve_right` 切换为黑底高对比度亮线（适配深橄榄斜纹或深蓝牛仔），按需点亮 `CUT`、`SEW_LINE`、`EDGE_FINISH`（折边明线）与 `HARDWARE`（5 颗古铜扣定位与 5 个竖向锁眼位置）。
- **超越静态 PDF 的关键差异**：
  - 格纹/条纹布料铺在桌上时，裁缝可在光影中单独平移微调左、右前片，让胸前 16 mm 搭门处的条纹精准对齐；
  - 若在裁床边临时决定把胸围放松 20 mm 或把衣长加长 30 mm，修改 `.lunar` 参数或滑杆后，**3D 人台上的扣子张力（N）与合体度实时重算，桌面上投射的 1:1 光影裁片也同步呼吸变形**，彻底消除了“改一处尺寸 → 重导 PDF → 重拼 24 张 A4 纸”的创作中断。

### 2.2 皮具场景：天然牛皮的「光影避伤排版（Hide-Aware Nesting）」
- 与规整的机织卷布不同，**每一张天然植鞣革或头层牛皮都是不可复制的有机个体**：轮廓边缘蜿蜒起伏，背脊紧实厚重、肚腩纤维疏松，皮面上散落着牛角划痕、生长纹、虫眼与烙印。
- 以 `Lunar Mini Satchel 220` 与 `Lunar Accordion Zip Camera Bag` 为例：
  - 将整张不规则原皮平铺在桌面上，通过顶置投影把全部包片以 1:1 光影打在真实皮面上；
  - 匠人用鼠标或触控板在光影里逐片拖拽、旋转排料：**把最致密、最洁净的背脊部位留给大面积包盖与前幅，让风琴侧围、内衬贴片或背带巧妙绕开天然伤疤与松面区**；
  - 排定后一键点亮 `PUNCH`（3.85 mm 法式斜斩孔）、`FOLD`（风琴折痕线）与 `HARDWARE`（D 环、铆钉、居中隐形磁吸定位），拿银笔或锥子顺着荧光标点定位即可下刀，连亚克力硬版都省去，且单件尺寸微调（例如改装不同型号的相机或笔记本内胆 `.STL`）零沉没成本。

---

## 3. 插件化系统架构构想：`@lunarstitch/plugin-projector`

得益于 LunarStitch v2 的 **Cordis 可逆微内核 + Plan-9 VFS** 架构，桌面投影模式不需要侵入核心编译器或物理引擎，而是一个纯粹可热插拔的投影插件：

1. **零侵入消费单源 VFS 产物**：
   - 直接订阅 `/compiled/ir.json` 与各工艺插件注册的导出图层（`CUT`、`SEW_LINE`、`EDGE_FINISH`、`PUNCH`、`FOLD`、`ZIPPER`、`HARDWARE`、`GRAINLINE`），保证桌面光线与 3D 工艺模型、BOM、DXF 严格同源。
2. **4 点单应性矩阵校准（`/projector/calibration.json`，经 OPFS 持久化）**：
   - 用户无需费力将家用投影仪调至绝对水平垂直；只需在桌面切割垫（或手绘矩形标尺）上拖拽 4 个投影角点，插件即时求解 $3 \times 3$ 平面单应性矩阵 $H$（将物理毫米坐标系精确映射到投影仪像素坐标系），以 CSS `matrix3d(...)` 或 WebGL/SVG 透视变换实时消除梯形畸变，实现毫米级 1:1 投射。
   - 校准矩阵写入 Browser OPFS（`/workspace/projector/calibration.json`），一次校准后跨所有服装与皮具项目自动复用，并且对用户完全透明可读。
3. **非破坏式桌面光影排料（`/projector/nest.json`）**：
   - 支持在投影画布中对任意单块裁片独立拖拽、旋转（含 0°/45°/90° 丝绺锁角与自由微调）、镜像翻转及显隐单个工艺图层；
   - 排料变换只写入独立的 `/projector/nest.json` 覆盖层，**绝不污染源 `.lunar` 文件中的结构参数**。
4. **物理与工艺语义叠加（可选层）**：
   - 相比仅显示黑线的静态 PDF 投影，可按需在桌面上轻量叠显：相邻缝合边的颜色配对标记（避免把左右袖或前后袖笼缝反）、经纬丝绺箭头、或 3D 物理算出的局部高张力预警区域。

---

## 4. 面向 DIS / 博士论文的批判性讨论维度（Discussion Framing）

以下四个论点可直接拆解为 ACM DIS 论文的 Discussion 小节，或作为博士论文中连接 **LunarStitch** 与 **Low-Fidelity Embodied Intelligence / Convivial Craft** 理论脉络的案例支撑：

### 4.1 康维尔工具与手艺主权（Convivial Tools & Post-Shanzhai Reuse）
- 呼应 Ivan Illich 的 *Tools for Conviviality*（1973）以及 Simondon 对技术物开放性的讨论：工业界将光学投影裁剪封装在闭源、高价、依赖厂商维护的自动化流水线中；而草根社区与 LunarStitch 的做法，是利用消费电子剩余产能中随手可得的**二手家用短焦投影仪** + **浏览器里透明可检视的单应性校准文件**，把原本服务于资本增殖的视觉排版能力重新转译为个人与小作坊握在自己手里的工具。
- 关键不在于硬件是否“便宜”，而在于**生产关系与校准关系由谁持有**——当校准参数、裁片源码与工艺图层都以纯文本/JSON 形式留在本地 VFS 中，手艺人就不再被任何云端 SaaS 订阅或专有硬件绑架。

### 4.2 案头上的「可商议物质」（Negotiable Matter on the Cutting Table）
- 在工业自动套排算法眼中，天然牛皮上的疤痕、生长纹、色差都是必须被算法自动识别并剔除的“噪声”或“次品率损失”；
- 但在手工光影避伤排料中，**材料的不完美重新变成了人与物对话的界面**：匠人透过 1:1 光影直接审视整张原皮的肌理，既可以绕开影响结构强度的深疤，也可以**有意将一道温润的天然生长纹保留在包盖侧缘作为这件器物的生命印记**。算法退回至辅助定位与约束校验的上游位置，审美判断与物质取舍保留在人的眼与手之间。

### 4.3 弥合「屏幕仿真」与「物理裁剪台」的断裂（Closing the Screen–Workbench Seam）
- 许多数字服装 CAD/仿真系统停留在屏幕里的渲染奇观，一旦进入真实制作便重新跌回繁琐的纸样缩放、打印拼接与人工转录；
- 桌面投影让 LunarStitch v2 的 **2D ↔ 3D Single Source of Truth** 真正抵达了物理终端：你在 3D 里检验过扣合张力的那 5 个锁眼、调整过吃势的那条袖山曲线、核对过间距的那排 3.85 mm 法式斜斩孔，不再隔着打印误差与纸张变形，而是以**同一份 IR 直接化作落到布面与真皮上的 1:1 光线**。

### 4.4 诚实面对物质与环境局限（Material Friction & Honest Limitations）
- 批判性讨论同样需要避免将“投影裁剪”浪漫化为无代价的环保乌托邦：
  - **环境与人体工学门槛**：家用投影仪在强日照裁床下对比度迅速下降，常迫使工作室拉窗帘、在偏暗环境中长时间操作，容易引发视觉疲劳；同时天花板吊装或高臂支架对租房/小空间手艺人仍有实际物理门槛；
  - **手与剪刀的遮挡（Occlusion）**：顶置单投影仪在手部与剪刀切入时必然产生阴影，需要通过双线高对比轮廓、反色切换或轻量侧向补光/分步打点描线（先用银笔/水消笔描点再开灯裁剪）来顺应而非掩盖这一物理特性；
  - **生态账本的诚实核算**：投影裁剪确实省去了大量一次性 A4 纸与胶带消耗，但电子投影设备本身的制造能耗、灯泡/LED 寿命与闲置电子垃圾也应被如实纳入讨论，因此**保留 1:1 A4/A0 拼接 PDF 与开放投影双通道并存**，让不同物质条件下的手艺人自行选择，比强推单一“无纸化”叙事更诚实。

---

## 5. 可直接改写进英文论文的精简段落草稿（English Draft Snippet for Discussion）

> **Case Vignette: Bringing Live Craft Truth to the Physical Cutting Table via Commodity Projection.**
> Beyond screen-based simulation, LunarStitch's plugin architecture suggests how open, fabrication-linked representations can bridge the gap between two otherwise disconnected worlds of projection-assisted making. On one side, the grassroots *projector sewing* community—exemplified by open-source browser tools such as *Pattern Projector*—repurposes commodity short-throw projectors and 4-point homography calibration to beam 1:1 cutting lines directly onto fabric, eliminating tiled A4 paper waste; yet because it operates on static PDFs, the projected pattern remains severed from parametric edits, seam semantics, and 3D fit feedback. On the other side, industrial leather-cutting systems employ overhead camera–projector projection to nest panels around organic scars and grain variations on irregular animal hides, but lock this capability inside proprietary, factory-scale machinery optimized for yield extraction.
>
> Exposed as a lightweight Cordis plugin (`@lunarstitch/plugin-projector`) reading the same VFS craft layers (`CUT`, `SEW_LINE`, `PUNCH`, `HARDWARE`, `EDGE_FINISH`) and persisting local homography calibration in Browser OPFS, desktop projection turns the studio table itself into a live fabrication viewport. On woven cloth, a maker can align stripes across split shirt plackets and watch projected cutting contours update immediately when chest ease or neckline depth changes alongside 3D button-tension feedback. On natural vegetable-tanned hides, the artisan can drag and rotate individual bag panels directly within the projected light to navigate scars, belly stretch, and dense spine grain—preserving human judgment over which organic marks to avoid and which to keep as part of the artifact's voice. Rather than framing projection as frictionless automation, this case illustrates a convivial middle ground: pairing commodity hardware with user-held calibration and live craft semantics, while acknowledging real studio frictions such as ambient light, hand occlusion, and workspace constraints.

---

## 6. 参考项目与理论锚点（Verified References）

1. **Pattern Projector**（开源浏览器投影裁剪工具，4 点单应性矩阵校准与无纸裁剪社区标准）：
   - GitHub: `https://github.com/Pattern-Projector/pattern-projector`
   - Web App: `https://www.patternprojector.com/`
2. **Pietroni, N., Dumery, C., Falque, R., Liu, M., Vidal-Calleja, T., & Sorkine-Hornung, O. (2022).** *Computational Pattern Making from 3D Garment Models.* ACM Transactions on Graphics (TOG), 41(4), Article 157 (SIGGRAPH 2022).
3. **Illich, I. (1973).** *Tools for Conviviality.* Harper & Row.（康维尔工具与反对专家黑箱垄断）
4. **Simondon, G. (2017 [1958]).** *On the Mode of Existence of Technical Objects.* Univocal Publishing.（技术物的开放性、调节余地与人与技术对象的协同关系）
