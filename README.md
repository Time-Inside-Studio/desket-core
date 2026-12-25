<div align="center">

<img src="brand-kit/png/lockup-bg/desket-b3a-framed-bg-light.png" height="74" alt="Desket">

# Desket Core

Desket 桌面端与移动端共用的 TypeScript 核心引擎，统一「桌宠 + 角色扮演（RP）」核心规则与跨端扩展能力

**简体中文** · [English](README.en.md)

[![Runtime](https://img.shields.io/badge/runtime-TypeScript%20%C2%B7%20ES2022-1D1815?style=flat-square)](#架构与核心设计)
[![Toolchain](https://img.shields.io/badge/toolchain-Bun%201.4.4-4A423C?style=flat-square)](#从源码构建)
[![Targets](https://img.shields.io/badge/targets-Desktop%20%C2%B7%20Android%20%C2%B7%20Apple-766D66?style=flat-square)](#相关仓库)
[![License](https://img.shields.io/badge/license-MITNC--1.0-1D1815?style=flat-square)](LICENSE)

[驱动的核心体验](#驱动的核心体验) · [架构与核心设计](#架构与核心设计) · [接入方式](#接入方式) · [从源码构建](#从源码构建) · [相关仓库](#相关仓库)

</div>

## 驱动的核心体验

Desket Core 是整个 Desket 生态共享的业务内核，直接支撑终端用户感受到的三项核心体验：

- **桌宠与角色扮演（RP）合一的统一规则**：将桌宠的养成状态、触摸反馈、衣柜换装与服装样式，与角色扮演所需的本地台词、在线对话编排、长期记忆召回、世界书及故事时间线融为同一套运行时规则。
- **支撑低门槛同人角色包生态**：为 `.petpkg` v4 角色包、合集包与扩展包提供一致的外观求值、剧情知情边界与参考校验逻辑，使创作工具、CLI 与各端客户端表现完全一致。
- **跨设备无感同步的数据一致性基础**：标准化会话元数据、角色状态快照、记忆条目与冲突合并边界，让电脑与手机之间的多端同步稳定可预期。

## 架构与核心设计

面向希望了解核心边界、低开销实现与跨端扩展能力的开发者：

- **零宿主耦合，支撑各端低资源占用**：以纯 ES2022 实现领域逻辑，不绑定特定 UI 框架或重型运行时。窗口渲染、本地持久化、网络请求、音频播放与系统凭据全部抽象为 Platform Adapter 端口由宿主注入，使 PC 端（Go + Bun + 系统 WebView）与移动端（Kotlin / SwiftUI 原生宿主）都能以更低的常驻开销复用同一套内核，并通过 Bun 与 QuickJS/WASM 双重嵌入测试验证。
- **统一的 Core 设计理念与可扩展性**：
  - **实例隔离的角色运行时**：进程内共享注册表，按角色绑定资源包、档案与写租约，通过任务作用域序列化状态提交并在切换或关闭时清理过期异步任务。
  - **Host & Presentation Protocol v1**：定义标准 RPC 请求/回执编解码，以及 Presentation IR / Plan 编译协议，让各端原生 Player 自主采样呼吸、眨眼、眼神、口型与帧动画。
  - **模块化导出与跨端规范中心**：提供 16 个 TypeScript 子路径导出与单文件 IIFE 嵌入包，同时在本仓库集中维护三端通用的[品牌标识套件](brand-kit/README.md)与[跨端研发规范](dev-specs/README.md)。

## 接入方式

各宿主按自身技术栈选择源码快照、TypeScript 子路径导入或单文件 IIFE 嵌入包：

| 消费端 / 场景 | 入口与载体 | 说明与参考 |
| --- | --- | --- |
| TypeScript / 打包器直接引入 | [src/index.ts](src/index.ts) 与 [package.json](package.json) `exports` | 支持按需引入 `@desket/core/runtime`、`@desket/core/dialogue`、`@desket/core/presentation` 等 16 个子路径 |
| 原生应用 JS 引擎嵌入 | `dist/desket-core.js`（IIFE 单文件） | 在每个 JS 上下文加载一次，通过 `globalThis.DesketCore` 访问导出接口；见[嵌入测试](test/embedded.test.ts) |
| Desket 桌面端 | 源码快照 `src/shared/core/` + `snapshot.json` | 桌面仓直接编译锁定提交的快照并核验逐模块 SHA-256 |
| Desket Pocket（Android / Apple） | 内置 `dist/desket-core.js` + `vendor.json` | 随应用打包并在 AndroidX JavaScriptEngine / JavaScriptCore 中加载 |

**最小运行时接入示例**

```ts
import { createCoreRuntime, createRuntimeRegistry } from '@desket/core/runtime';

const registry = createRuntimeRegistry();
const runtime = createCoreRuntime({ registry, binding, platform, create: createRoleDriver });

const state = await runtime.ready;
if (state.phase === 'ready') {
  await runtime.activity('background', true);
  await runtime.activity('background', false);
}
const result = await runtime.close();
```

完整的宿主端口契约、生命周期状态机、RPC 帧格式与 Presentation IR / Plan 定义见[协议参考](docs/protocols.md)，多角色隔离与测试样例见[运行时测试](test/runtime.test.ts)与[宿主协议测试](test/host.test.ts)。

## 从源码构建

构建与测试依赖 Bun 1.4.4。在仓库根目录执行全量检查，依次完成严格 TypeScript 类型检查、构建原生宿主嵌入包 `dist/desket-core.js` 以及运行单元测试（覆盖 Bun 与 QuickJS/WASM）：

```sh
git clone https://github.com/Time-Inside-Studio/desket-core.git
cd desket-core
bun install --frozen-lockfile --ignore-scripts
bun run check
```

**常用开发命令**

| 任务 | 命令 | 说明 |
| --- | --- | --- |
| 专项运行时测试 | `bun test ./test/runtime.test.ts` | 修改实例生命周期或隔离边界时快速验证 |
| 校验宿主协议解析 | `bun -e 'import { parseRpcPacket } from "./src/host.ts"; console.log(parseRpcPacket({ id: 1, method: "role.open" })?.method)'` | 输出 `role.open` 表示请求包通过格式校验；`id` 为 `0` 时返回 `null` |
| 仅构建嵌入包 | `bun run build` | 输出供 Android / Apple 宿主加载的 `dist/desket-core.js` |

模块划分、端口定义、桌面快照同步与版本发布规范见[开发指南](docs/contributing/README.md)。

## 相关仓库

| 仓库 | 说明 |
| --- | --- |
| [desket](https://github.com/Time-Inside-Studio/desket) | Windows 与 macOS 桌面客户端（含资源包制作工具） |
| [desket-pocket-android](https://github.com/Time-Inside-Studio/desket-pocket-android) | Desket Pocket Android 原生客户端 |
| [desket-pocket-apple](https://github.com/Time-Inside-Studio/desket-pocket-apple) | Desket Pocket Apple 原生客户端（iPhone / iPad） |

## 支持与反馈

欢迎给仓库点 Star 支持项目开发。协议讨论、Bug 报告与功能建议请提交至 [GitHub Issues](https://github.com/Time-Inside-Studio/desket-core/issues)。

## 许可证

本项目自有代码采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)。随项目提供的第三方组件及资源分别适用其各自的许可条款。
