# 品牌标识与 Logo 使用规范

本文档定义 Desket 桌面端（`desket`）、Desket Pocket 移动端（`desket-pocket-android`、`desket-pocket-apple`）与 Desket Core（`desket-core`）统一使用的品牌图标、文字标、组合锁标、深浅色配色及工程接入规范。

所有完整品牌套件集中维护于本仓库 [brand-kit/](../brand-kit/README.md)（`desket-core/brand-kit/`）；各客户端仓库（`desket`、`desket-pocket-android`、`desket-pocket-apple`）仅按需同步实际引用的最小子集，不重复提交整套素材包。

---

## 一、三套官方图形标志（B1 / B3 / B3a）

| 编号 | 资产位置（`desket-core/brand-kit/marks/`） | 视觉形态 | 定位与适用场景 |
| --- | --- | --- | --- |
| **B1** | `b1-color.png`（PC 实装于 `desket/assets/icon.png` / `.icns` / `.ico`） | 彩色手绘插画爪子 | **主品牌图标**：应用图标、桌面与移动端关于页主标识、欢迎页、README 主横幅、官网与宣传主视觉 |
| **B3** | `b3-lineart.png`（PC 实装于 `desket/assets/runtime.png` / `.ico`） | 精细单色手绘线稿 | **Runtime 与极简文档线稿**：Runtime CLI/工具标识、极简风格横幅、需要保留手绘笔触的黑白或反白视觉 |
| **B3a** | `b3a-monochrome.svg`（PC 菜单栏源 `desket/tools/branding/menubar.svg` → `internal/desktop/menubar.png`） | 基于 B3 骨架抽象的纯矢量单色线稿 | **纯矢量单色标与小尺寸图标**：macOS 菜单栏图标、纯矢量 SVG 锁标、需按主题色动态着色的 UI 场景、印刷与周边单色制版 |

> **统一原则**：不再使用早期的粗线简化版菜单栏图标；所有单色矢量与小尺寸线稿需求统一基于 **B3a**。

---

## 二、文字标排版与色彩规范

### 2.1 字体与字距（Satoshi）

- **品牌字体**：**Satoshi**（Fontshare / ITF Free Font License，免费可商用）
- **主标 `Desket`**：`Satoshi Bold (700)`，整体字距（Tracking）`-0.03em`
- **副标 `Pocket`**：`Satoshi Medium (500)`，整体字距 `-0.03em`，字偶 **`Po`** 额外收紧 `-0.025em`
- **双词间距**：`Desket` 与 `Pocket` 间距为 `0.24em`，共用同一基线
- **图文垂直对齐**：横置组合（方案 B）中，图标中心与文字**真实墨水包围盒（Ink Bounding Box）垂直中心**对齐，而非按字体 `em-box` 居中
- **转曲与授权约束**：所有入库的矢量 SVG 品牌标**必须将文字转为轮廓路径（`<path>`）**，不得在公开仓库中提交 Satoshi 原始字体文件（`.ttf` / `.otf` / `.woff2`），也不得在品牌 SVG 中依赖未内嵌的运行时字体回退

### 2.2 深浅色色板（暖碳石墨默认体系）

| 语义角色 | 浅色模式（`light`，用于浅底） | 深色模式（`dark`，用于深底） | 说明 |
| --- | --- | --- | --- |
| 主文字与 B3a / B3 线稿色 | `#1D1815` | `#F6F2EC` | `Desket` 主标、B3a 路径及着色后的 B3 线稿 |
| 副文字色 | `#766D66` | `#A39990` | `Pocket` 副标 |
| 图标圆角底框填充（`framed`） | `#F2EEE9` | `#231F1C` | 圆角矩形底框内部填充 |
| 图标圆角底框描边（`framed`） | `#DDD6CE` | `#3D3733` | 细腻外框描边 |
| 卡片背景填充（`bg`） | `#FAF8F5` | `#141210` | 带背景版锁标与文字标的圆角底板 |
| 卡片背景描边（`bg`） | `#E4DDD5` | `#2E2A27` | 卡片外缘描边 |

---

## 三、官方资产目录与命名索引（`desket-core/brand-kit/`）

命名统一采用小写短横线格式：
- 品牌名：`desket` / `desket-pocket`
- 图标系：`b1` / `b3` / `b3a`
- 图标边框：`plain`（无图标边框背景）/ `framed`（有圆角图标边框背景）
- 整体背景：`nobg`（透明底）/ `bg`（带底色背景）
- 深浅色：`light`（浅底用深色字）/ `dark`（深底用浅色字）

### 3.1 基础源图（`brand-kit/marks/`，共 3 份）

- `brand-kit/marks/b1-color.png`
- `brand-kit/marks/b3-lineart.png`
- `brand-kit/marks/b3a-monochrome.svg`

### 3.2 位图资产（PNG，共 68 张）

| 目录 | 数量 | 命名格式 | 分辨率 | 典型用途 |
| --- | :---: | --- | --- | --- |
| `brand-kit/png/lockup/` | 24 | `{brand}-{icon}-{plain\|framed}-{light\|dark}.png` | 高 `512px`（透明底） | README 顶部横幅、官网导航、透明叠层 |
| `brand-kit/png/lockup-bg/` | 24 | `{brand}-{icon}-{plain\|framed}-bg-{light\|dark}.png` | 高 `512px`（带圆角底板） | 社交分享卡片、发布公告、直接展示无需额外配底的文档图 |
| `brand-kit/png/mark/` | 12 | `{icon}-{framed\|bg}-{light\|dark}.png` | `512×512px` | `framed` 为透明角圆角徽章（UI 卡片/关于页）；`bg` 为满幅实色方图（头像/社媒/封面） |
| `brand-kit/png/wordmark/` | 8 | `{brand}-{nobg\|bg}-{light\|dark}.png` | 高 `360px` / `448px` | 仅需文字标题的页眉、水印、卡片标题 |

### 3.3 矢量资产（SVG，共 20 个，文字全转曲）

| 目录 | 数量 | 命名格式 | 典型用途 |
| --- | :---: | --- | --- |
| `brand-kit/svg/lockup/` | 8 | `{brand}-b3a-{plain\|framed}-{light\|dark}.svg` | 无损矢量单色锁标、高 DPI 网页、印刷与周边 |
| `brand-kit/svg/mark/` | 4 | `b3a-{framed\|bg}-{light\|dark}.svg` | 无损单色圆角徽章（`framed`）与满幅实色方图（`bg`） |
| `brand-kit/svg/wordmark/` | 8 | `{brand}-{nobg\|bg}-{light\|dark}.svg` | 三端界面内嵌文字标、高 DPI 标题与文档 |

---

## 四、各平台与场景接入规范

### 4.1 GitHub README 顶部 Logo（深浅色自适应）

各仓库 `README.md` 与 `README.en.md` 顶部统一使用 `<picture>` 标签自动适配 GitHub 深浅色主题，并在视觉上替代原有的裸单图：

```html
<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo/desket-b1-framed-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/logo/desket-b1-framed-light.png">
  <img src="docs/assets/logo/desket-b1-framed-light.png" height="72" alt="Desket">
</picture>

</div>
```

各仓库默认选型：
- **`desket`**：`docs/assets/logo/desket-b1-framed-{light|dark}.png`（高度 `72px`）
- **`desket-pocket-android` / `desket-pocket-apple`**：`docs/assets/logo/desket-pocket-b1-framed-{light|dark}.png`（高度 `72px`）
- **`desket-core`**：`brand-kit/svg/lockup/desket-b3a-framed-{light|dark}.svg`（高度 `64px`，直接引用本仓 `brand-kit/`，不重复存放副本）

### 4.2 PC 桌面端（`desket`）

- **窗口标题栏 / 侧边栏品牌区**：B1 图标（`24×24`）搭配内联转曲矢量 `Desket` 文字标（`fill="currentColor"`，自动跟随界面深浅色；窄屏折叠时仅保留图标，并保持无障碍文本 `Desket`）。
- **关于页**：采用方案 B 横置锁标规范——B1 带圆角边框图标搭配转曲矢量 `Desket` 文字标，副标题显示 `Time Inside Studio`。
- **macOS 菜单栏**：使用 `tools/branding/menubar.svg`（B3a）渲染生成的 `internal/desktop/menubar.png`（`36×36` 透明底黑线模板图）。

### 4.3 Android 移动端（`desket-pocket-android`）

- **资源存放**：同步所需官方文字标为 Android `VectorDrawable`（或高清 PNG）至 `app/src/main/res/drawable/`，文字标通过 Compose `Icon` / `tint` 或深浅色资源自动适配明暗主题；README 展示图存放于仓库 `docs/assets/logo/`。
- **关于页与欢迎页**：关于页主标使用圆角底框 B1 图标（`desket_icon`）搭配官方转曲 `Desket Pocket` 文字标，副标题为 `Time Inside Studio`；欢迎页保留 B1 图标并展示官方 `Desket Pocket` 文字标，保证可访问描述完整。

### 4.4 Apple 移动端（`desket-pocket-ios`）

- **资源存放**：在 `Assets.xcassets` 中以支持 `Any / Dark` 外观的矢量 `.imageset`（`preserves-vector-representation: true`）管理官方 `Desket Pocket` 文字标；README 展示图存放于仓库 `docs/assets/logo/`。
- **关于页与欢迎页**：关于页与欢迎页使用 B1 圆角图标搭配 `Image("desket_pocket_wordmark")`（带 `.accessibilityLabel("Desket Pocket")`），在亮色、暗色和不同字号下均清晰无锯齿。

---

## 五、禁止事项与自查清单

1. **禁止字体替代**：在关于页、启动页、README 横幅等正式品牌展示位，禁止仅用系统默认无衬线体手打 `Desket` / `Desket Pocket` 替代官方 Satoshi 转曲文字标。
2. **禁止深浅色错配**：深色界面不得放置 `*-light.*` 资产，浅色界面不得放置 `*-dark.*` 资产；暗色环境中使用 B3 线稿时必须使用暖白反白版。
3. **禁止变形与裁切**：缩放 Logo 必须锁定原始宽高比，保留资产内置安全留白，不得挤压、拉宽、旋转或私自添加强发光/重投影特效。
4. **禁止入库字体原文件**：不得向任何公开仓库提交 Satoshi 原始字体文件，矢量输出必须保持 `<path>` 转曲形态。
5. **可访问性检查**：所有以图片或内联 SVG 呈现的 Logo 必须提供准确的 `alt` / `aria-label` / `contentDescription` / `accessibilityLabel`（纯装饰性旁侧图标标为隐藏，避免读屏重复播报）。
