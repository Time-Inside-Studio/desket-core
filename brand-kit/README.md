# Desket Brand Kit

本目录集中存放 Desket 与 Desket Pocket 的官方基础图标、高清位图与纯矢量转曲 Logo 套件。使用约束、色彩规范、排版参数与三端接入方式详见 [品牌标识与 Logo 使用规范](../dev-specs/brand-and-logo.md)。

## 目录结构

| 目录 | 数量 | 说明 |
| --- | :---: | --- |
| `marks/` | 3 | 三套基础源图：`b1-color.png`（彩色主图）、`b3-lineart.png`（Runtime 精细线稿）、`b3a-monochrome.svg`（抽象单色矢量） |
| `png/lockup/` | 24 | B1 / B3 / B3a + Desket / Desket Pocket 横置组合（透明底 × 有/无图标边框 × 深浅色，高 `512px`） |
| `png/lockup-bg/` | 24 | 同上横置组合的带圆角背景卡片版（高 `512px`） |
| `png/mark/` | 12 | 仅图标：`framed` 圆角边框徽章（6）与 `bg` 满幅实色方图（6），`512×512px` |
| `png/wordmark/` | 8 | 纯文字标（Desket / Desket Pocket × 有/无背景 × 深浅色） |
| `svg/lockup/` | 8 | B3a 横置纯矢量转曲 SVG（有/无图标边框 × 深浅色） |
| `svg/mark/` | 4 | B3a 仅图标纯矢量 SVG（`framed` 圆角边框 + `bg` 满幅实色背景 × 深浅色） |
| `svg/wordmark/` | 8 | 纯文字标纯矢量转曲 SVG（有/无背景 × 深浅色） |

> 各客户端仓库（`desket`、`desket-pocket-android`、`desket-pocket-apple`）仅按需同步实际引用的最小子集，不重复提交整套套件。
