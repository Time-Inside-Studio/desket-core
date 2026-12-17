# Desket Core 抽离进度

更新：2026-12-17 · 第二阶段：Presentation IR v1、Presentation Plan v1 与桌面 Player 接入

## 当前范围

| 边界 | 进度 | Core 源码 | 桌面接入与职责 |
| --- | --- | --- | --- |
| 会话业务 | 已接入 | `src/chat-session.ts` | `SessionStore` 注入时间和 UUID，SQLite 仓储负责写事务；共享会话校验、自动标题、时间线、记忆策略和元数据更新 |
| 对话与提示词 | 已接入 | `src/dialogue-packet.ts`、`src/model-prompts.ts` | 沿用 `dialogue-packet.cjs` 与 `model-prompts.js` 入口，服务端请求编排和偏好编辑器读取同一套规则 |
| Host Protocol v1 | 已接入 | `src/host.ts`、`src/wire.ts` | `sidecar/rpc.ts` 负责桌面传输与计时；Core 处理信封、派发、请求关联和清理 |
| Presentation Protocol v1 | 已接入 | `src/presentation.ts`、`src/descriptions.ts` | `native-pet-frames.cts` 调用描述发布器，`desktop-host.ts` 发送有序消息；MyGo 管理播放和回执 |
| Presentation IR v1 | 已接入 | `src/presentation-ir.ts` | 角色包提供资源 ID、图层和可见性，Core 编译图层池与表情组合；桌面绑定路径，供待机、对白、静态候选和换装使用 |
| Presentation Plan v1 | 已接入 | `src/presentation-plan.ts`、`src/presentation.ts` | Core 识别表情变化与时间边界，按场景序号下发镜像、动画和数值轨道；MyGo 在本地采样，复用分段并处理重同步 |
| 外观参考求值 | 已接入 | `src/appearance-frame.ts` | `appearance-frame.cjs` 供现有角色包工具、CLI 和测试使用 |
| Pocket 嵌入 | 验证阶段 | `src/embedded.ts` | QuickJS/WASM 裸环境完成会话创建、RPC 解析、IR 编译和 Plan 发送；原生设备验证列入后续阶段 |

桌面源码快照包含 10 个模块，工具与协议入口见 [README](../README.md)。SQLite 保持现有资料格式和迁移链。角色素材、窗口、模型传输、插件沙箱和密钥由各自宿主管理。

## 仓库交付

`desket-core` 当前是同级独立工作目录，建议作为共享代码的上游仓库。桌面当前采用 `0.1.0-dev` 工作区快照，记录包版本和逐文件 SHA-256。`tools/core-snapshot.ts` 已支持指定本地来源、标签或提交、工作区对照和离线核验。完成工作区同步、上游对照、离线核验、来源包名和参数冲突校验。独立仓库首次发布时，以有效标签执行 `core:sync --ref` 和 `core:check`，核对清单中的提交号，再由桌面主仓审阅升级差异。

## 验证记录

| 项目 | 本轮结果 |
| --- | --- |
| `desket-core`：`bun run check` | ES2022 严格类型检查、嵌入构建（42,067 字节）、16 项测试通过 |
| `desket-public`：`bun run core:check`、`bun run check` | 上游与本地快照一致，类型与静态检查通过 |
| `desket-public`：`bun run test:mygo` | 55 项 Sidecar 测试与 Go 各包测试通过 |
| `desket-public`：`bun tools/build-host.cts` 后执行 `bun tools/run-tests.cts --test-reporter=dot` | 1761 项通过，3 项跳过 |

`internal/pet/testdata/` 的三组向量由 TypeScript 和 Go 共同读取：`presentation-v1.json` 验证描述、活动切换与恢复；`plan-v1.json` 验证场景复用、镜像、数值轨道中点、基准失配与重同步；`player-v1.json` 验证口型、眨眼、注视、睡眠和镜像锚点。Go 另测跨对白版本的分段隔离。Core 单测连续提交 600 次相同描述，发布 1 条消息。

### 桌面桥接样例

在桌面主仓设置环境变量 `DESKET_MEASURE_PLANS=1` 后运行 `bun run test:mygo`。`sidecar/presentation.test.ts` 使用公开示例包和固定的两段对白，每 30 ms 输入一次有效进度，连续 600 次均为说话状态，中途读取静态衣柜候选。统计 `native-pet:playback` 内层 JSON 信封 UTF-8 字节数，完整描述的大小随本地资源路径变化。

| 步骤 | 消息 | 本机字节数 |
| --- | --- | ---: |
| 待机 | `describe` | 1,501 |
| 对白准备，含两组表情候选 | `describe` | 4,561 |
| 600 次进度输入 | 偏移 1、301 各一条 `plan` | 884 + 892 |

上述阶段合计 4 条消息、7,838 字节。随后的恢复快照携带偏移 600、进度序号 600，暂停与恢复计划共用新基准。统计范围为 Sidecar 到 MyGo 的播放链路；文字窗口进度、外层 RPC、设备帧率与功耗分别计量。

## 下一阶段

1. **版本交付**：建立独立 Core 仓库，发布首个标签和嵌入产物，验证桌面固定提交升级与回退。
2. **跨端求值对齐**：将现有时间与几何向量接入 Android、iOS Player，增加真实贴图、图层矩阵、资源替换和应用前后台恢复样例。
3. **业务端口**：按会话读取与整轮提交、模型流式传输、资源读取的顺序扩展适配器；保留各宿主的事务、取消及权限管理。
4. **Pocket 原型**：Android 与 iOS 分别加载嵌入包，验证队列、前后台切换、单角色对话和离线动画。记录启动耗时、内存、桥接流量及 Core 暂停期间的播放连续性。
