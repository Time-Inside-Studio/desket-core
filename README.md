<div align="center">

<img src="brand-kit/png/lockup-bg/desket-b3a-framed-bg-light.png" height="74" alt="Desket">

# Desket Core

Desket 桌面端与移动端共同嵌入的 TypeScript 核心库，统一角色运行时、对话编排、记忆与表现协议

**简体中文** · [English](README.en.md)

[![Runtime](https://img.shields.io/badge/runtime-TypeScript%20%C2%B7%20ES2022-1D1815?style=flat-square)](#接入方式)
[![Toolchain](https://img.shields.io/badge/toolchain-Bun%201.4.4-4A423C?style=flat-square)](#从源码构建)
[![Targets](https://img.shields.io/badge/targets-Desktop%20%C2%B7%20Android%20%C2%B7%20Apple-766D66?style=flat-square)](#相关仓库)
[![License](https://img.shields.io/badge/license-MITNC--1.0-1D1815?style=flat-square)](LICENSE)

[核心能力](#核心能力) · [接入方式](#接入方式) · [从源码构建](#从源码构建) · [相关仓库](#相关仓库)

</div>

## 核心能力

- **实例隔离的角色运行时**：进程内共享注册表，按角色绑定资源包、档案与写租约，通过任务作用域序列化状态写入并在切换或关闭时清理过期异步任务。
- **状态、作息与外观规则**：统一管理饱腹、精力、洁净等状态推进、触摸互动、衣柜草稿预检与服装样式（子状态）求值。
- **对话编排与多端一致的记忆体系**：封装会话元数据、本地台词、流式在线对话、关键词与预算受控的长期记忆召回、合集/个人世界书及故事时间线边界。
- **宿主与表现协议（Host / Presentation v1）**：定义与平台解耦的 Platform Adapter 端口、RPC 请求/回执编解码，以及供原生 Player 自主采样的 Presentation IR 与 Plan。
- **零平台耦合与多引擎可嵌入**：以 ES2022 为编译基线，窗口渲染、本地持久化、网络请求、音频播放与系统凭据完全由各端宿主注入，同时通过 Bun 与 QuickJS/WASM 嵌入测试验证。
- **跨端品牌套件与研发规范**：本仓库同时集中维护三端通用的[品牌标识套件](brand-kit/README.md)与[跨端研发规范](dev-specs/README.md)。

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
