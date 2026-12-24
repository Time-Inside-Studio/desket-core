<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand-kit/svg/lockup/desket-b3a-framed-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="brand-kit/svg/lockup/desket-b3a-framed-light.svg">
  <img src="brand-kit/svg/lockup/desket-b3a-framed-light.svg" height="64" alt="Desket">
</picture>

# Desket Core

简体中文 · [English](README.en.md)

Desket Core（`@desket/core`）是供 Desket 桌面端与移动端共同嵌入的 TypeScript 核心库，负责角色实例生命周期、状态与养成、对话编排、记忆召回、世界书、时间线及表现协议。窗口渲染、本地持久化、网络请求、音频播放与系统凭据由各平台宿主提供。

[构建与验证](#构建与验证) · [接入方式](#接入方式) · [开发说明](#开发说明) · [相关仓库](#相关仓库)

</div>

## 构建与验证

构建与测试依赖 Bun 1.4.4。在仓库根目录执行检查命令，依次完成 TypeScript 严格类型检查、构建供原生宿主加载的 `dist/desket-core.js` 以及运行单元测试（包含 Bun 与 QuickJS/WASM 嵌入测试）：

```sh
git clone https://github.com/Time-Inside-Studio/desket-core.git
cd desket-core
bun install --frozen-lockfile --ignore-scripts
bun run check
```

校验宿主协议解析示例：

```sh
bun -e 'import { parseRpcPacket } from "./src/host.ts"; console.log(parseRpcPacket({ id: 1, method: "role.open" })?.method)'
```

输出 `role.open` 表示请求包通过格式校验；将 `id` 改为 `0` 时解析器返回 `null`。完整协议收发与超时行为见[宿主协议测试](test/host.test.ts)。

## 接入方式

| 使用场景 | 入口与参考 |
| --- | --- |
| TypeScript / 打包器直接引入 | 从 [src/index.ts](src/index.ts) 查看总导出，或按 [package.json](package.json) 的 `exports` 引入子路径（如 `@desket/core/runtime`、`@desket/core/dialogue`、`@desket/core/presentation`） |
| 原生应用脚本嵌入 | 在每个 JS 上下文加载一次 `dist/desket-core.js`，通过 `globalThis.DesketCore` 访问导出接口，参考[嵌入测试](test/embedded.test.ts) |
| 多角色运行时与存档隔离 | 在进程内共享实例注册表，按角色绑定资源与档案并注入平台适配器，参考[运行时测试](test/runtime.test.ts) |
| 宿主通信与画面渲染 | 宿主按[协议参考](docs/protocols.md)实现 Host Protocol v1、Platform Adapter 及 Presentation Protocol v1（IR / Plan / 回执） |

桌面端通过源码快照（`src/shared/core/`）消费本仓库；Apple 与 Android 客户端通过内置 `dist/desket-core.js` 及其版本摘要清单消费本仓库。

## 开发说明

修改角色生命周期或运行时边界时，可先运行专项测试，再执行全量检查：

```sh
bun test ./test/runtime.test.ts
bun run check
```

模块划分、端口定义、桌面同步与版本发布规范见[开发指南](docs/contributing/README.md)与[协议参考](docs/protocols.md)。

## 相关仓库

| 仓库 | 说明 |
| --- | --- |
| [desket](https://github.com/Time-Inside-Studio/desket) | Windows 与 macOS 桌面客户端 |
| [desket-pocket-apple](https://github.com/Time-Inside-Studio/desket-pocket-apple) | Apple 平台客户端（iPhone / iPad） |
| [desket-pocket-android](https://github.com/Time-Inside-Studio/desket-pocket-android) | Android 客户端 |
