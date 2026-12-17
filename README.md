# Desket Core

Desket Core 为 Desket 桌面端和 Desket Pocket 提供共享的角色业务规则与通信协议。桌面端采用 Bun Sidecar 和 MyGo；Pocket 的目标是由原生宿主加载同一份业务逻辑，各端 Player 在本地推进动画。

[抽离进度与下一步](docs/progress.md) · [协议与接入约定](docs/protocols.md)

## 开发与构建

在本目录使用 Bun 1.4.4：

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check
```

`check` 顺序运行严格类型检查、嵌入包构建和测试。源码的编译基线为 ES2022，宿主通过参数提供计时、身份生成、收发消息等能力。测试使用 Bun 和 QuickJS/WASM。

| 入口 | 使用场景 |
| --- | --- |
| `@desket/core` | 通过 TypeScript 加载器或打包器使用共享业务与协议 |
| `@desket/core/host` | 为宿主建立请求、通知、响应与断连处理 |
| `@desket/core/presentation` | 编译 Presentation IR、Presentation Plan，为每个 Player 建立有序消息流并校验回执 |
| `@desket/core/reference` | 供创作工具、CLI 和测试按指定时刻求值 |
| `dist/desket-core.js` | 原生宿主以普通脚本加载一次，通过 `globalThis.DesketCore` 访问业务与协议 |

## 仓库与版本

建议以 `desket-core` 作为独立上游仓库，统一维护业务、协议、参考求值器、测试和进度。各宿主按自己的发布周期选择 Core 版本。Core 包版本描述实现，Host、Presentation、IR 和 Plan 各自声明数据版本。发布时由维护者核对 `package.json` 版本与标签，运行 `bun run check`，归档同一提交构建的 `dist/desket-core.js`、SHA-256 和提交号。

| 消费端 | 版本载体 | 构建与运行 |
| --- | --- | --- |
| Desket 桌面 | `src/shared/core/` 源码快照和 `snapshot.json` | 主仓直接编译快照，支持独立克隆、源码分发和离线核验 |
| Desket Pocket Android / iOS（目标） | 发行包脚本、SHA-256、提交号 | 应用构建时校验并内置脚本，原生 JS 宿主加载一次，原生 Player 自主管理画面 |

桌面源码快照属于主仓的发布内容，Core 的模块清单同时界定公开分发范围。Core 仓库的可见性与桌面快照的分发权限分别管理。平台密钥、角色资源和用户数据由各宿主管理。

## 桌面端接入

默认目录为同级的 `desket-core` 与 `desket-public`。共享改动从本目录的 `src/` 发起。以 `v0.2.0` 为示例，在上游已有该标签的环境中，从桌面主仓执行：

```sh
bun run core:sync --ref=v0.2.0
bun run core:check
bun run check
bun run test:mygo
```

`--ref` 接受标签或提交号。工具从本地 Git 对象读取清单和源码，将解析得到的完整提交号、包版本、各模块 LF 归一化后的 SHA-256 写入 `snapshot.json`。审阅并一起提交快照与清单。后续 `core:sync` 和 `core:check` 默认读取已锁定提交。切换版本和回退使用相同命令。`--source=绝对路径` 可以指定其他本地上游目录。桌面常规 CI 执行 `core:verify` 仅校验本地快照，升级任务另执行 `core:check` 对照上游。

本地联调使用工作区模式，适用于 Core 初次建仓前和跨仓开发：

```sh
bun run core:sync --worktree
bun run core:check --worktree
bun run check
bun run test:mygo
bun tools/build-host.cts
bun tools/run-tests.cts test/session-store.test.cts test/dialogue-packet.test.cts test/model-prompts.test.cts test/shared-domain.test.ts test/platform/character-appearance.test.cts
```

`sync --worktree` 将清单切换为开发快照，`check --worktree` 只比较工作区内容与版本。发布前通过 `sync --ref` 恢复提交锁定。新增桌面依赖模块时，将模块登记到 `tools/core-snapshot.ts` 的清单。
