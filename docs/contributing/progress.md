# Desket Core 早期接入记录

更新：2026-12-17 · 第五阶段：单角色共享业务与桌面接入

## 第五阶段范围

| 边界 | 进度 | Core 源码 | 桌面接入与职责 |
| --- | --- | --- | --- |
| Core Runtime | 已接入 | `src/runtime.ts`、`src/runtime-registry.ts` | `ProfileLeases` 沿用桌面身份校验，`instance-runtime.cts` 委托 Core 管理实例、任务、暂停原因、停用、保存和释放 |
| Platform Adapter | 已接入 | `src/platform-adapter.ts` | `desktop-adapter.cts` 提供时钟、调度、取消、请求归属、SQLite 会话、十二类角色资源；角色驱动通过作用域使用端口 |
| 角色状态 | 已接入 | `src/role-state.ts`、`src/role-settings.ts`、`src/persona-defaults.ts` | Core 创建、恢复和校验快照，处理人设继承与会话重置；`state.cts` 负责接入角色资料、文件和备份 |
| 养成与交互 | 已接入 | `src/role-interactions.ts`、`src/care-policy.ts`、`src/routine-policy.ts` | Core 推进饱腹、精力、洁净度，判断作息、冷却、触摸与动作结果；桌面承接插件启停和角色移动 |
| 本地对白 | 已接入 | `src/local-dialogue.ts`、`src/daily-factory.ts` | 两种角色包的台词选择、去重、场景、日常反应和主页候选使用同一套共享实现 |
| 会话业务 | 已接入 | `src/chat-session.ts`、`src/session-store.ts` | Core 编排建档、导入、切换、更新、删除、消息追加和上下文重置；`ChatRepository` 实现事务与 SQL |
| 对话事务 | 已接入 | `src/chat-input.ts`、`src/dialogue-engine.ts` | Core 处理输入、历史、草稿、取消、会话与授权复核、整轮提交及记忆策略；桌面承接渠道、窗口和表现交付 |
| 模型对话 | 已接入 | `src/model-dialogue.ts`、`src/model-prompts.ts`、`src/generation-limits.ts` | Core 组装提示词、控制输出预算、执行响应校验与回退；`ai-factory.cts` 注入角色服务、请求传输和日志 |
| 流式与结构化回复 | 已接入 | `src/dialogue-packet.ts`、`src/dialogue-stream.ts`、`src/dialogue-result.ts`、`src/model-content.ts` | 解析正文、表情与外观偏移，按宿主提供的字素边界截断 |
| 记忆与世界书 | 已接入 | `src/memory-recall.ts`、`src/memory-runtime.ts`、`src/companion-store.ts`、`src/worldbook.ts`、`src/collection-worldbook-model.ts` | Core 处理长期记忆、召回与集合资料策略；桌面提供索引、向量后端、权限目录、数据库和文件读写 |
| 角色对白与证据 | 已接入 | `src/role-dialogue.ts`、`src/mood-plan.ts`、`src/dialogue-turn.ts` | `role/runtime.cts` 组装角色资料、字素边界与哈希，Core 完成原作约束、意图规划、表情选择和换装决策 |
| 外观与触摸 | 已接入 | `src/appearance-selection.ts`、`src/character-state.ts`、`src/appearance-turn.ts`、`src/interaction-regions.ts`、`src/touch-library.ts` | Core 维护选择、版本锁、姿态迁移、资源预检结果和台词消费；宿主提供素材、输入、展示回执与持久化 |
| 陪伴事件 | 已接入 | `src/companion-runtime.ts`、`src/proactive-runtime.ts`、`src/reminders-runtime.ts` | Core 处理任务归属、清理、主动关心与提醒；桌面提供插件生命周期、渠道和通知 |
| Host Protocol v1 | 已接入 | `src/host.ts`、`src/wire.ts` | `sidecar/rpc.ts` 负责桌面传输与计时；Core 处理信封、派发、请求关联和清理 |
| Presentation Protocol v1 | 已接入 | `src/presentation.ts`、`src/descriptions.ts` | `native-pet-frames.cts` 调用描述发布器，`desktop-host.ts` 发送有序消息；MyGo 管理播放和回执 |
| Presentation IR v1 | 已接入 | `src/presentation-ir.ts` | 角色包提供资源 ID、图层和可见性，Core 编译图层池与表情组合；桌面绑定路径，供待机、对白、静态候选和换装使用 |
| Presentation Plan v1 | 已接入 | `src/presentation-plan.ts`、`src/presentation.ts` | Core 识别表情变化与时间边界，按场景序号下发镜像、动画和数值轨道；MyGo 在本地采样，复用分段并处理重同步 |
| 外观参考求值 | 已接入 | `src/appearance-frame.ts` | `appearance-frame.cjs` 供现有角色包工具、CLI 和测试使用 |
| Pocket 嵌入 | 验证阶段 | `src/embedded.ts` | QuickJS/WASM 裸环境完成运行时启动、暂停、恢复、保存和清理，以及会话创建、RPC 解析、IR 编译和 Plan 发送；原生设备验证列入后续阶段 |

桌面源码快照包含 76 个模块，工具与协议入口见 [README](README.md)。SQLite 保持现有资料格式和迁移链。角色素材、窗口、模型传输、插件沙箱和密钥由各自宿主管理。

## 第五阶段接入结果

本阶段按单角色陪伴、对话与表现链路划分共享范围。桌面生产入口直接使用快照；浏览器与 Sidecar 共用的组合、触摸和表情模块在构建时内联相同规则。桌面多窗口、跨角色世界与共享聊天、插件管理、机器人渠道、创作工具和外部检索服务属于独立宿主功能。

| 业务路径 | Core 决策 | 桌面端口与入口 |
| --- | --- | --- |
| 原作与本地对白 | `createRoleDialogue` 按角色包适配器组合证据、关系、人设、心情、触摸与本地对白 | `role/runtime.cts` 提供实例绑定的资源读取、哈希、字素边界与已有外观上下文 |
| 对话生成 | `createDialogueTurn`、`createModelRouter` 处理意图、模型预算、切换、冷却、流式首段保护、结构化回复与本地回退 | `plugins/dialogue-turn.cts`、`model-routes.cts`、`model-transport.cts` 提供凭据、请求、取消、计时和日志 |
| 衣柜与换装 | `createAppearanceSelection`、`createSubstateCatalog`、`createCharacterState` 管理可选搭配、受限资源、换姿态、手动锁、恢复与预览；`createAppearanceTurn` 在交付时复核会话与计划 | `plugins/presentation-runtime.cts` 装载预设，`plugins/dialogue-transaction.cts` 连接素材预检、窗口送达和待提交事件；Player 负责本地采样和上屏 |
| 触摸台词 | `createInteractionRegions` 处理部位和区域；`createTouchLibraryCore` 管理轮换、特别台词、草稿审核、跨日、取消和重试 | `interaction.cts` 更新按钮，`touch-library-factory.cts` 提供文件、备份与取消控制器 |
| 长期记忆 | `memoryRuntime` 控制自动批次和显式提取，`companionStore` 执行去重、容量控制与遗忘；`memoryRecall` 合并时间线、词项、概念、关系和向量结果，交付前复核版本 | `plugins/memory-runtime.cts` 管理插件所有者，`memory-search.cts`、`memory-engine.cts` 管理分词服务、索引、共享授权目录和向量 I/O |
| 世界书 | 个人与集合资料共享来源验证、候选筛选、优先级、预算与导入导出规则 | `worldbook.cts`、`collection-worldbook.cts` 负责存储、锁和资料来源装载 |
| 提醒与主动关心 | `companion` 处理任务状态、整轮后续动作与清理；`importantEvents`、`reminders`、`proactive` 负责日期、触发、取消与投递状态 | `companion-runtime.cts` 连接插件、系统服务与消息渠道 |

`test/platform/role-core.test.cts` 通过桌面适配器读取公开角色包，对照宿主提供外观上下文和 Core 自建上下文的对白及触摸提示，检查角色版本切换。`test/embedded.test.ts` 在裸 QuickJS 中执行角色资源装配、触摸命中、换装预检与对白偏移、记忆去重、主动状态与北京时间解析。测试另用合成素材目录和实际 `CharacterSession` 验证资源缺失、恢复、过期回执和重复提交，最终只生效一次。`test/role-decisions.test.ts` 单独覆盖姿态迁移、镜像、提取快照、召回版本和模型切换。

## 第四阶段接入结果

共享业务以 `desket-core/src/` 为实现源。桌面沿用原有调用入口，`tools/runtime-sources.json` 将纯业务直接映射到快照，混合模块由桌面代码组装端口后调用 Core。`test/platform/dialogue-core.test.cts` 从桌面 `sendChat` 入口验证完整回复与在途取消。`test/embedded.test.ts` 在同一裸 QuickJS 实例中执行角色恢复、喂食、输入校验、提示词构造、模拟流式响应、结构化解码、整轮写入和历史更新。测试使用内存会话端口及模拟模型传输；SQLite 与请求调度另由桌面集成测试验证。

## 第三阶段接入结果

桌面 `startCharacter` 为每个角色组装平台适配器。Core 按实例跟踪并发任务与串行事件，合并休眠和锁屏原因；桌面驱动按状态切换处理窗口、业务计时与恢复。首帧等待使用实例定时器，模型请求通过既有请求预算继承实例身份和取消信号。会话端口按档案延迟打开，关闭后旧句柄失效。正常退出先排空任务，再保存并逆序释放，重试期间保留档案写租约。详见 [Runtime 与端口契约](../protocols.md#core-runtime-与-platform-adapter)。

`test/runtime.test.ts` 覆盖写租约互斥、队列顺序与容量、停止排空、计时器撤销和保存重试。桌面 `test/platform/core-adapter.test.cts` 使用临时 SQLite 库和实际请求调度器，验证角色包版本核对、双消息整轮写入、关停取消请求、重开档案与旧句柄隔离。

## 仓库交付

`desket-core` 已建立独立 Git 仓库。第二阶段桌面快照锁定首个提交 `f5c5869eecf88612e50cee3274290ebfc521f328`，其 10 个模块与当时的桌面主仓版本配套。第三、四、五阶段分别包含 13、32、76 个模块。第五阶段桌面快照以 `snapshot.json` 记录 `0.1.0-dev`、上游提交和模块 SHA-256。更新时在桌面主仓运行 `bun run core:sync --ref=HEAD`、`bun run core:check` 和 `bun run check`。跨阶段回退时同步选用配套的桌面版本。

## 验证记录

| 项目 | 本轮结果 |
| --- | --- |
| `desket-core`：`bun run check` | ES2022 严格类型检查、嵌入构建（586,224 字节）、90 项测试通过 |
| `desket-public`：`bun run core:check`、`bun run check` | 76 个模块的提交、离线摘要、类型与静态检查 |
| `desket-public`：`bun run test:mygo` | 55 项 Sidecar 测试与 Go 各包测试通过 |
| `desket-public`：`bun tools/build-host.cts` 后执行 `bun tools/run-tests.cts --test-reporter=dot` | 1766 项通过，3 项跳过 |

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

1. **版本交付**：配置 Core 远程仓库，确定首个发行版本，发布同一提交的标签、嵌入脚本与 SHA-256，验证桌面按标签升级和按提交回退。
2. **Pocket 原型**：Android 与 iOS 分别加载嵌入包，验证队列、前后台切换、单角色对话和离线动画。记录启动耗时、内存、桥接流量及 Core 暂停期间的播放连续性。
3. **跨端求值对齐**：将现有时间与几何向量接入 Android、iOS Player，增加真实贴图、图层矩阵、资源替换和应用前后台恢复样例。
4. **局域网同步设计**：梳理可同步记录、设备身份、配对授权、冲突合并、删除与恢复语义，分别验证离线双写与断线重连。
