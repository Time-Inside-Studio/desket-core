# Desket Core

Desket Core 是供桌面和移动应用嵌入的 TypeScript 库。它处理角色状态、对话、记忆和外观变化。应用负责窗口、存储、网络以及动画绘制。

[运行示例](#运行示例) · [接入应用](#接入应用) · [协议参考](docs/protocols.md) · [开发指南](docs/contributing/README.md)

## 运行示例

准备 Bun 1.4.4，在仓库根目录执行检查。命令依次完成类型检查、构建和测试，生成可供原生应用加载的 `dist/desket-core.js`。

```sh
git clone https://github.com/Time-Inside-Studio/desket-core.git
cd desket-core
bun install --frozen-lockfile --ignore-scripts
bun run check
```

试着让 Core 解析一条宿主请求。在仓库根目录直接运行以下命令。

```sh
bun -e 'import { parseRpcPacket } from "./src/host.ts"; console.log(parseRpcPacket({ id: 1, method: "role.open" })?.method)'
```

看到 `role.open` 表示请求格式通过校验。把 `id` 改为 `0`，解析器会返回 `null`。协议的收发和超时处理见[宿主协议测试](test/host.test.ts)。

## 接入应用

| 你在做什么 | 从哪里开始 |
| --- | --- |
| 在 TypeScript 里调用角色逻辑 | 从 [src/index.ts](src/index.ts) 查看导出，按 [package.json](package.json) 选择模块入口 |
| 在原生应用中运行脚本 | 在每个 JavaScript 上下文加载一次 `dist/desket-core.js`，从 `globalThis.DesketCore` 调用接口。参考[嵌入测试](test/embedded.test.ts) |
| 管理多个角色和存档 | 在进程内共享实例注册表，按角色绑定资源和档案。参考[运行时测试](test/runtime.test.ts) |
| 绘制立绘和动画 | 由宿主读取资源，按[表现协议](docs/protocols.md#desket-presentation-protocol-v1)执行场景和播放计划 |

## 开发快速上手

改动角色生命周期时，先运行 `bun test ./test/runtime.test.ts`，再运行 `bun run check`。在[开发指南](docs/contributing/README.md)查看模块职责、平台接口、版本管理和发布步骤。
