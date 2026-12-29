# Desket 跨端研发与体验规范（dev-specs）

本目录沉淀 Desket 桌面端（Windows / macOS）与 Desket Pocket 移动端（Android / Apple）共用的产品概念、术语词表、设置信息架构及交互提示规范。

## 适用仓库

| 仓库 | 定位 | 引用本目录的方式 |
| --- | --- | --- |
| `desket-core` | 跨端共享核心库与本规范维护仓 | `dev-specs/` |
| `desket` | Windows / macOS 桌面客户端 | `desket-core/dev-specs/` |
| `desket-pocket-android` | Android 原生客户端 | `desket-core/dev-specs/` |
| `desket-pocket-apple` | Apple 平台原生客户端（iPhone / iPad） | `desket-core/dev-specs/` |

## 规范文档目录

| 文档 | 内容与用途 |
| --- | --- |
| [概念与术语表](concepts-and-glossary.md) | 统一三端全部产品概念、面向用户的标准文案、技术术语降维对照表、Tooltip 详情文案与写作约束 |
| [面向用户的设置结构规范](settings-architecture.md) | 以用户心智模型（而非工程模块）重排全局设置与角色设置层级，附三端现状到目标结构的完整映射 |
| [概念提示与纯图标按钮 Tooltip 规范](ui-tooltips-and-accessibility.md) | 复杂概念 Tip 图标 + Tooltip 的渐进披露规则、纯图标按钮强制 Tooltip 规则及三端组件实现标准 |
| [品牌标识与 Logo 使用规范](brand-and-logo.md) | 统一 B1 / B3 / B3a 图标体系、Satoshi 转曲文字标规范、深浅色资产目录与三端及 README 接入标准 |
| [跨端诊断与日志](diagnostics-and-logs.md) | 统一事件格式、业务阶段、等级和导出语义 |
| [设备连接与错时同步](device-connectivity.md) | 设备别名、连接方式、配对码、会合中继与常驻节点 |
| [保存、应用与导出交互规范](save-and-commit.md) | 统一保存按钮、草稿状态、生效时机、运行生命周期与文件导出的动作和反馈 |

## 核心设计原则

1. **先讲用户能懂的话，再提供技术细节**：界面主标签与日常选项避免出现未经解释的协议名、算法名、内部模块名或文件后缀；确实需要说明底层机制时，使用 Tip 图标 + Tooltip 渐进披露。
2. **三端同一概念只用一个名字**：同一功能在 PC、Android 与 Apple 上使用一致的中文主名称（平台特有能力如「桌面散步」「悬浮窗陪伴」「灵动岛」除外）。
3. **设置按用户意图组织**：参照成熟消费级应用（如微信设置）的浅层清晰分组，让用户按「外观与显示 → 陪伴与交互 → 聊天与智能 → 内容与多设备 → 帮助与关于」自然找到入口，减少重复入口与技术孤岛。
4. **纯图标按钮必须有提示**：任何无可见文字标签的图标按钮（Icon-Only Button），都必须配备 Tooltip 与无障碍名称，确保悬停、长按、键盘聚焦和读屏都能明确表达操作意图。

## 变更与协作流程

- 新增跨端功能、设置项、导航入口或用户可见概念前，先更新本目录对应规范，再同步落地到各客户端与本地化资源。
- 若某客户端因系统限制需要平台特化表达，在本目录对应表格的「平台差异」列写明原因与映射关系，不私自造新词。
- 本目录文本统一使用 UTF-8 编码与 LF 换行，文档中的示例角色、作品与地址统一使用虚构数据与相对路径。

- [单角色文字对话的上下文与只读查询](dialogue-context.md)
