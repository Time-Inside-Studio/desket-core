# 概念提示（Tip + Tooltip）与纯图标按钮 Tooltip 规范

本规范定义三端在「复杂概念渐进披露」与「纯图标按钮提示」上的统一交互与无障碍标准。

---

## 一、复杂概念 Tip 图标 + Tooltip 规范

### 1.1 说明文案（Description / Subtitle）分流决策

每个功能的说明文案均按以下 3 类处理：

1. **需要用户直接知道，且已简洁明了** → 保留在界面副标题/描述中
2. **需要用户直接知道，但不简洁** → 精简为短句（直给动作结果、必要前提或风险）
3. **不需要用户直接知道**（底层技术术语、协议细节、实现方式、罕见边界） → 移入标签旁的 **Tip 图标 + Tooltip**

### 1.2 何时必须使用 Tip 图标 + Tooltip

界面主标签与副标题应尽量使用普通用户能直接理解的中文表达。当某个设置项、状态或概念满足以下任一条件时，在其标签右侧紧邻放置一个 **Tip 图标**（信息图标 `Info` / 问号图标 `HelpCircle`），并在 Tooltip / Popover 中给出清晰详情：

1. **背后存在技术术语或协议细节**：例如「服务地址（含 `/v1`）」「逐字显示回复（流式传输）」「单次回复字数额度（Token）」「自动发现（mDNS / Tailscale）」「来源验证（Ed25519 / SHA-256）」「语义记忆增强（Embeddings）」。
2. **存在费用或隐私影响**：例如开启「输入补全」会发送未发送草稿、开启「主动关心 / 自动记录长期记忆」会额外消耗模型用量、「超时不确定时切换备用模型」可能重复计费、开启「发送图片给角色看」会上传图片。
3. **存在容易混淆的相近概念**：例如 PC 端的「鼠标穿透 / 专注模式 / 桌面免打扰」、记忆范围的「顺延 / 独立 / 互通」、「应用背景」与「陪伴背景」、以及「背景资料（世界书）」的触发机制。
4. **存在容易误解的画质/行为权衡**：例如「防止立绘模糊放大（原图 1:1 上限）」「省电与流畅度」各档位的帧率与待机策略。

### 1.2 Tip 内容编写规则

- **先讲结果，再补技术词**：第 1 句用白话说明作用或影响；如有必要，第 2 句用括号或短句补充技术细节（方便进阶用户对照文档）。
  - 推荐示例：`回复边生成边显示，减少等待感。底层启用流式传输（Streaming），若服务不支持可关闭`
  - 避免示例：`启用 OpenAI Chat Completions SSE streaming chunk parser`
- **长度控制**：普通 Tooltip 控制在 **15–80 字**（约 1–3 行）；超过 80 字或包含多条对比（如「顺延 / 独立 / 互通」三档对比）时使用 Rich Tooltip / Popover 卡片，不强行塞进单行黑条。
- **标点规则**：句尾省略句号。
- **不替代关键安全确认**：涉及删除数据、信任未知发布者、确认已满 18 周岁、手动替换未开启自动同步的密钥等高风险操作，仍必须保留明确的确认弹窗，不能仅靠 Tooltip 提示。

### 1.3 三端组件实现标准

三端均应封装**唯一的共享组件**，禁止各业务页面散写样式或省略无障碍属性。

| 平台 | 推荐共享组件名与位置 | 底层实现 | 触发方式 | 触控/焦点与无障碍 |
| --- | --- | --- | --- | --- |
| **PC (`desket`)** | `Tooltip` + `InfoTip`（新建于 `src/renderer/shared/ui/tooltip.tsx`） | `radix-ui` 的 `Tooltip`（纯悬停/聚焦提示，不再额外叠加点击 Popover） | 鼠标悬停（延迟 200–300ms）、键盘 `Tab` 聚焦触发，`Esc` 关闭 | 按钮具备 `aria-label`（如「查看“逐字显示回复”说明」），可见焦点环；尊重 `prefers-reduced-motion` |
| **Android (`desket-pocket-android`)** | `InfoTip` + `TooltipIconButton`（新建于 `PocketDesign.kt` 或独立 `PocketTooltips.kt`） | Material 3 `TooltipBox` + `PlainTooltip` / `RichTooltip` + `rememberTooltipState(isPersistent = true)` | **InfoTip**：点击直接弹出（触屏首要交互），同时支持长按与鼠标/触控笔悬停；点击外部或返回键关闭 | 触控区域 ≥ `48dp × 48dp`（图标视觉 `18–20dp`）；`contentDescription` 写明「查看<概念名>说明」 |
| **Apple (`desket-pocket-ios`)** | `InfoTip` + `TooltipIconButton`（新建共享视图） | **InfoTip**：`Button` + `.popover` + `.presentationCompactAdaptation(.popover)`（iPhone 上亦以气泡呈现而非全屏 Sheet），同时附 `.help(...)` 兼顾 iPadOS 指针/键盘悬停 | **InfoTip**：轻点弹出说明气泡，点击空白处关闭；外接触控板/键盘悬停显示 `.help` | 触控区域 ≥ `44pt × 44pt`；设置 `.accessibilityLabel("查看<概念名>说明")` 与 `.accessibilityHint` |

---

## 二、纯图标按钮（Icon-Only Button）Tooltip 强制规范

### 2.1 硬性要求

**三端中所有仅显示图标、没有可见文字标签的按钮（Icon-Only Button），都必须提供 Tooltip 提示，且满足以下四条：**

1. **必须有简明操作文案**：以「动词 + 对象」命名（如「管理会话」「发起群聊」「记住这条消息」「隐藏密钥」「收起导航栏」），避免模糊词（如「更多」「操作」若上下文不明确，应写「陪伴菜单」「更多操作」）。
2. **PC 端须附带快捷键（如有）**：例如 `收起导航栏 (Ctrl+Shift+S)`、`打开快速聊天 (Ctrl+Alt+C)`。
3. **文案与无障碍名称同源**：Tooltip 文案直接复用作 `aria-label`（PC）、`contentDescription`（Android）、`.accessibilityLabel`（Apple），杜绝「有 Tooltip 没读屏标签」或两者描述不一致。
4. **高歧义图标优先考虑加文字或更换更直观图标**：Tooltip 是兜底与效率增强，不能用来掩盖本身极难猜的图标。例如：
   - 设置页里独立的「小眼睛」图标（恢复悬浮角色）应改为带文字按钮（如「恢复显示」）或在保留图标时清晰呈现 Tooltip。
   - 聊天输入框左侧的 `+` 若只做「附加动作」，应使用更贴合的动作图标或展开明确菜单（如 Apple 端 `+` 打开「对话选项」菜单），并配 Tooltip。

### 2.2 三端纯图标按钮交互细节

| 平台 | 实现方式 | 交互行为 |
| --- | --- | --- |
| **PC (`desket`)** | 所有 `Button size="icon"` / 图标型 `<button>` 均由共享 `Tooltip` 包裹（或内置 `tooltip` 属性的 `IconButton`），禁用仅依赖原生浏览器 `title` 属性的慢延迟提示 | 鼠标悬停 250ms 后立即展示主题一致的 Tooltip；键盘聚焦时同步显示；打开关联 Popover/Menu 时自动隐藏 Tooltip，避免遮挡 |
| **Android (`desket-pocket-android`)** | 所有 `IconButton` / `FilledIconButton` / `FilledTonalIconButton` 统一通过 `TooltipIconButton` 封装（基于 Material 3 `TooltipBox` + `PlainTooltip`） | 长按或外接鼠标/触控笔悬停时显示 `PlainTooltip`；常规点击保持即时触发主操作，不阻塞点击 |
| **Apple (`desket-pocket-ios`)** | 所有 `.labelStyle(.iconOnly)` 按钮与纯 `Image(systemName:)` 按钮统一设置 `.help(title)` 与 `.accessibilityLabel(title)`；自定义工具栏/悬浮图标按钮确保最小 `44×44pt` 点击区 | 系统导航栏 `ToolbarItem` 自动支持长按显示放大提示（Large Content Viewer）与指针悬停 `.help`；非系统导航栏的自绘图标按钮须补充 `.accessibilityShowsLargeContentViewer` 与 `.help`，保证触屏与指针端均有清晰提示 |

---

## 三、三端现状排查清单（本轮优先补齐项）

以下为当前三端审计中确认缺失 Tooltip 或存在高歧义的典型纯图标按钮与说明点，落地实现时逐项核销：

### 3.1 PC 端（`desket`）
- **组件基建**：在 `src/renderer/shared/ui/` 新增基于 `radix-ui` 的 `tooltip.tsx`（含 `TooltipProvider`、`Tooltip`、`InfoTip`、`IconButton`）。
- **高频纯图标按钮**：
  - 主窗口标题栏：导航栏展开/收起按钮（含 `Ctrl+Shift+S`）、同步状态按钮、语言切换图标按钮、明暗主题切换图标按钮。
  - 聊天中心与长聊窗：会话侧栏折叠按钮、消息操作图标按钮（复制、记住这条消息）、附加动作开关、对话辅助设置齿轮按钮、衣柜快速选择按钮。
  - 角色卡片、资源包列表、关系网工具栏（2D/3D 切换、缩放复位、筛选图标）、角色编辑器画布工具条上的所有图标按钮。
- **高频 Tip 图标落点**：
  - 设置 → 外观与显示（窗口毛玻璃系统要求、自定义主题色算法配对）
  - 设置 → 陪伴与交互（鼠标穿透 / 专注模式 / 桌面免打扰区别、贴边探头、换装样式）
  - 设置 → 聊天与智能（服务地址、访问密钥、接口类型、逐字显示、图片理解、单次回复字数额度、异常备用切换、语义记忆增强、外部记忆库、QQ 机器人协议参数）
  - 角色设置（照顾节奏、记忆范围、背景资料与字数上限、随场景自动调整外观、成人内容）
  - 设备同步与资源包（配对码、自动发现与手动地址、来源验证指纹、清理未使用缓存）

### 3.2 Android 端（`desket-pocket-android`）
- **组件基建**：基于 Material 3 `TooltipBox` 封装 `TooltipIconButton` 与 `InfoTip`。
- **首批 34 处 `IconButton` 全部接入 `TooltipIconButton`**（重点消歧）：
  - `PocketWorkspace.kt`：顶栏返回、`聊天` 页顶栏 `+`（`发起群聊`）、单聊顶栏三横线（`管理会话`）、顶栏设置、卡片卸载垃圾桶。
  - `PocketScreen.kt`：聊天抽屉 `管理会话`、用户消息旁脑形图标（`记住这条消息`，同步扩大触控区至 ≥ 44dp）、输入框清除动作、`+`（`添加动作`）、发送、陪伴画布返回与 `陪伴菜单`、设置页悬浮窗恢复眼睛图标（改为清晰按钮 + Tooltip）。
  - `PocketEditors.kt`：密钥显示/隐藏眼睛图标、会话行刷新图标（`重新生成标题`）/编辑/删除、记忆/日程/背景资料条目的编辑与删除。
  - `PocketDesign.kt`（搜索清除）、`PocketSyncPage.kt`（移出设备）、`GroupChatPage.kt`（开始群聊/插话/删除记录）、`OverlayPanel.kt`（收起菜单/取消/发送/回复）、`BoundCodeScannerSheet.kt`（手电筒/关闭扫码）。
- **高频 Tip 图标落点**：
  - 省电与流畅度各档位说明、防止立绘模糊放大、小组件刷新说明、限时陪伴说明
  - 在线聊天服务（服务地址、访问密钥、逐字显示）、对话辅助（输入补全隐私提示）、主动关心（用量与免打扰）
  - 会话记忆范围（顺延 / 独立 / 互通）、背景资料（世界书与字数上限）、来源验证（作者指纹与签名状态）、设备同步（自动发现 / 手动地址 / 访问密钥同步范围）

### 3.3 Apple 端（`desket-pocket-ios`）
- **组件基建**：封装 `InfoTip`（`.popover` + `.presentationCompactAdaptation(.popover)` + `.help`）与 `TooltipIconButton`（`.help` + `.accessibilityLabel` + `.accessibilityShowsLargeContentViewer` + 44×44pt 触控区）。
- **首批 21 处纯图标按钮全部接入标准封装并修复缺陷**：
  - 修复 `BoundCodeScannerSheet.swift:452` 降级页关闭按钮缺失 `.accessibilityLabel("关闭扫码")` 的问题。
  - 扩大 `Conversation.swift:281` 会话管理按钮（现 `36×34`）与 `Conversation.swift:421` 忽略补全按钮的触控区至 `44×44pt`。
  - 全量覆盖顶栏按钮（返回、陪伴菜单、设置、发起群聊、导入资源包、新建、刷新）、聊天输入区按钮（管理会话、忽略补全、移除动作、`+` 对话选项、发送、收起对话）、迷你陪伴栏按钮（打开对话、更多陪伴操作）、列表行更多菜单、设备同步移除按钮、扫码器关闭与补光按钮。
- **高频 Tip 图标落点**：
  - 与 Android 端保持一致，并补充 Apple 端特有的「应用内迷你陪伴」「主屏幕小组件」「锁屏与灵动岛限时陪伴」「自定义主题色深浅推算」说明。

---

## 四、交付与走查标准

1. **零无提示图标按钮**：代码审查与 UI 走查中，任一纯图标按钮必须具备可见/可触发的 Tooltip 与无障碍名称。
2. **明暗主题与窄屏兼容**：Tooltip / Popover 在浅色、深色模式、大字号（Dynamic Type / 字体缩放）与窄窗/小屏下不被裁切、不遮挡关键输入区。
3. **键盘与读屏可达**：PC 端可通过 `Tab` 访问每个 `InfoTip` 与图标按钮并按 `Esc` 关闭浮层；移动端开启 TalkBack / VoiceOver 时朗读顺序与语义准确。
