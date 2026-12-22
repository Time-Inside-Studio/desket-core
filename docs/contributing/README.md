# Desket Core 开发指南

Core 将业务规则与平台能力分开。先从模块入口找到要修改的规则，再用内存实现和嵌入测试验证同一输入在不同宿主中的结果。

## 设计与验证

- **模块边界。** 每个领域对象维护自己的状态和约束。将时间、调度、存储与网络抽象为宿主端口，在创建实例时注入。用纯函数处理可重放的数据转换。
- **实例隔离。** 每个角色绑定资源包、档案和实例身份。用注册表维护写租约，用任务作用域取消工作。保存成功后逆序释放资源。覆盖启动取消、重复关闭、保存失败重试和跨实例隔离。
- **协议兼容。** 变更字段时定义缺省行为、旧数据读取方式和版本边界。同步维护[协议参考](../protocols.md)、类型、解析器、嵌入导出和宿主可复用的测试数据。
- **数据脱敏。** 测试使用合成对话、内存仓库和模拟服务。错误通过阶段、原因码和匿名实例标识传递，凭据由平台适配器保管。

## 本地检查

在本目录使用 Bun 1.4.4：

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check
```

`check` 顺序运行严格类型检查、嵌入包构建和测试。源码的编译基线为 ES2022，宿主通过参数提供计时、身份生成、收发消息等能力。测试使用 Bun 和 QuickJS/WASM。

| 入口 | 使用场景 |
| --- | --- |
| `@desket/core` | 通过 TypeScript 加载器或打包器使用共享业务与协议 |
| `@desket/core/runtime` | 创建进程内实例注册表、角色运行时与任务作用域 |
| `@desket/core/platform-adapter` | 定义时钟、调度、取消、请求上下文、会话与角色资源端口 |
| `@desket/core/role-state` | 通过 `createRoleState` 恢复角色快照、推进时间并执行互动 |
| `@desket/core/role-dialogue` | 通过 `createRoleDialogue` 按角色实例装配原作证据、心情、触摸与本地对白 |
| `@desket/core/dialogue-turn` | 通过 `createDialogueTurn` 规划意图、表情与外观，处理预检和模型回退 |
| `@desket/core/appearance` | 通过 `createCharacterState` 建立外观会话，维护手动锁、版本和恢复状态 |
| `@desket/core/companion` | 陪伴资料默认值、校验、重启恢复、记忆写入和遗忘 |
| `@desket/core/collection-worldbook` | 通过 `createModel` 处理集合资料、证据、合并、预算与导入导出 |
| `@desket/core/dialogue` | 通过 `admitDialogue` 与 `runDialogue` 处理一次对话和整轮提交 |
| `@desket/core/sessions` | 通过 `SessionStore` 对接宿主注入的 `SessionRepository` |
| `@desket/core/memory-recall` | 按关键词、概念、限制与置顶状态排序，并按条数与字符预算裁剪 |
| `@desket/core/host` | 为宿主建立请求、通知、响应与断连处理 |
| `@desket/core/presentation` | 编译 Presentation IR、Presentation Plan，为每个 Player 建立有序消息流并校验回执 |
| `@desket/core/reference` | 供创作工具、CLI 和测试按指定时刻求值 |
| `dist/desket-core.js` | 原生宿主以普通脚本加载一次，通过 `globalThis.DesketCore` 访问业务与协议 |

## 角色运行时

宿主在同一进程中共享 `createRuntimeRegistry()`，每次打开角色时传入角色包、档案与实例身份 `binding`、平台能力 `platform` 和角色驱动工厂 `create`。驱动通过 `scope.platform` 使用绑定到当前实例的端口，通过 `scope.task` 管理并发任务，通过 `scope.enqueue` 排序状态变更。`ready` 和 `close()` 的结果均包含 `phase` 与 `reasonCode`。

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

`test/embedded.test.ts` 展示 QuickJS 宿主如何注入最小平台能力、推进 Promise 任务并检查停止结果。业务样例串联 `createRoleState`、`admitDialogue`、`runDialogue` 与 `generateDialogue`，使用内存会话和模拟流式传输。角色样例通过 `createRoleDialogue` 和 `createDialogueTurn` 验证本地对白、触摸、换装预检、对白偏移与长期记忆。生命周期、保存重试与端口约定见 [Runtime 与 Platform Adapter](../protocols.md#core-runtime-与-platform-adapter) 和 [角色业务端口](../protocols.md#角色业务端口)。

## 仓库与版本

`desket-core` 作为独立上游仓库，统一维护业务、协议、参考求值器、测试和进度。各宿主按自己的发布周期选择 Core 版本。Core 包版本描述实现，Host、Presentation、IR 和 Plan 各自声明数据版本。发布时由维护者核对 `package.json` 版本与标签，运行 `bun run check`，归档同一提交构建的 `dist/desket-core.js`、SHA-256 和提交号。

| 消费端 | 版本载体 | 构建与运行 |
| --- | --- | --- |
| Desket 桌面 | `src/shared/core/` 源码快照和 `snapshot.json` | 主仓直接编译快照，支持独立克隆、源码分发和离线核验 |
| Desket Pocket Android / iOS | 发行包脚本、SHA-256、提交号 | 应用内置脚本和来源清单，原生 JS 宿主加载一次，原生 Player 自主管理画面 |

桌面源码快照属于主仓的发布内容，Core 的模块清单同时界定公开分发范围。Core 仓库的可见性与桌面快照的分发权限分别管理。平台密钥、角色资源和用户数据由各宿主管理。

## 桌面端接入

默认目录为同级的 `desket-core` 与 `desket-public`。共享改动从本目录的 `src/` 发起。在上游选择准备发布的提交，从桌面仓库根目录执行以下命令。

```sh
bun run core:sync --ref=提交号
bun run core:check
bun run check
bun run test:mygo
```

`--ref` 接受标签或提交号。工具从本地 Git 对象读取清单和源码，将解析得到的完整提交号、包版本、各模块 LF 归一化后的 SHA-256 写入 `snapshot.json`。审阅并一起提交快照与清单。后续 `core:sync` 和 `core:check` 默认读取已锁定提交。切换版本和回退使用相同命令。`--source=绝对路径` 可以指定其他本地上游目录。桌面常规 CI 执行 `core:verify` 仅校验本地快照，升级任务另执行 `core:check` 对照上游。

本地联调使用工作区模式，用于核对尚在开发中的源码。

```sh
bun run core:sync --worktree
bun run core:check --worktree
bun run check
bun run test:mygo
bun tools/build-host.cts
bun tools/run-tests.cts test/platform/instance-runtime.test.cts test/platform/core-adapter.test.cts
```

`sync --worktree` 将清单切换为开发快照，`check --worktree` 只比较工作区内容与版本。发布前通过 `sync --ref` 恢复提交锁定。新增桌面依赖模块时，将模块登记到 `tools/core-snapshot.ts` 的清单。

[早期接入和验收记录](progress.md)保留各阶段的版本、测试条件和结果。
