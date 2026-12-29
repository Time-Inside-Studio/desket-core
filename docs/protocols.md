# Desket 宿主与表现协议

## GitHub 公开文件分发

共享模块 `DesketCore.githubDistribution.sources(url, options)` 接收 GitHub Raw 或 Release 附件的公开 HTTPS 地址，返回按尝试顺序排列的地址数组。默认先访问原站，再按 `proxyPrefixes` 顺序尝试代理。`prefixes` 可覆盖列表，空数组只走原站，`proxyFirst: true` 将原站置于最后。输入使用纯文件地址，认证材料和重定向参数由宿主单独管理。

`download(url, attempt, options, now)` 将候选地址与本次剩余毫秒数传给宿主的 `attempt`。宿主负责中止超时的连接、限制响应大小和校验摘要或签名，验证通过后返回结果。抛出异常时继续切换来源。默认单次预算 3 秒，总预算 15 秒，宿主可按文件大小调整。`signal` 用于取消整个任务，`now` 可传入单调毫秒时钟。

## 运行边界

Core 维护业务语义和可复现的状态变更。Host 管理执行环境、异步任务和消息路由。Platform Adapter 对接系统与存储。Player 持有播放时钟、素材与渲染状态。桌面端使用进程间消息，Pocket 可以在同进程内传递同样的数据结构。

以聊天为例，`createSessionRules` 从 `SessionHost` 获取 `now()` 和 `newId()`，返回初始会话、创建、更新、追加后的元数据。调用方在本地事务中保存消息和返回值。`PacketStreamParser` 逐块解析模型输出，`decodePacket` 生成正文、表情区间和外观偏移。文本位置以 UTF-16 代码单元计数，区间为左闭右开。音频、贴图和绘制缓冲区由各端管理。

## 角色与对话业务

`createRoleState` 以角色包的外观能力、人设、规则服务和宿主时钟为输入。`normalize` 从存档恢复业务快照，`startSession` 执行开场规则，`advance` 处理在线或离线的数值变化，`interact` 和 `partInteract` 返回本地对白、动作及表现提示。宿主在加载后和前台恢复时传入实际时间，保存由本地仓储完成。`createDialogue` 和 `createDaily` 在初始化时复制所需的角色数据，按实例维护台词游标和最近使用记录。

一次用户对话的调用顺序：

1. `admitDialogue` 校验输入与交互状态；`runDialogue` 绑定当前会话，分配消息标识并发布待处理状态。
2. `dialogueConfig` 汇总会话、人设、记忆和世界书。外部共享渠道使用独立的历史和资料范围。宿主为 `generate` 注入角色规划、素材预检及模型调用。
3. `generateDialogue` 组装检索证据、消息和输出预算，通过 `request(body, onDelta)` 请求模型。宿主在请求闭包内持有凭据与连接。Core 解析可见正文，审核结果，按 UTF-16 偏移关联表现片段。
4. `runDialogue` 检查取消状态、活动会话及记忆授权，调用一次 `SessionPort.append` 写入用户和助手两条消息。`SessionStore` 在 `SessionRepository.write` 事务中更新消息与会话元数据。临时图片提示使用空上下文槽，隔离会话保留独立历史。
5. 提交后调用 `publish` 更新宿主窗口、语音与 Player。发布出错时 `committed: true` 标明已落盘。提交前的流式中断由 `interrupted` 交付临时草稿，取消与会话切换释放准备中的表现。

## Core Runtime 与 Platform Adapter

`createCoreRuntime({ registry, binding, platform, create })` 是宿主进程内的调用入口。`createRuntimeRegistry()` 管理同一注册表内的实例和写入权。`binding` 由 `pack`、`profile`、`instance` 组成，三者共享角色标识，实例同时匹配包版本与档案标识。注册表按实例 ID 去重，按档案 ID 授予单个写租约，也支持单独申请只读租约。角色运行时使用写租约。宿主负责跨进程存储协调。

### 生命周期

`create(scope)` 同步返回角色驱动，异步初始化放在 `driver.start()`。`ready` 返回启动结果，`view()` 读取快照，`accepting()` 表示当前可接收角色命令。`prepareClose()` 用于多实例统一确认，确认后宿主可调用 `close({ confirmed: true })`。启动期间 `cancel()` 取消初始化。

| 阶段 | 行为与结果 |
| --- | --- |
| `starting` → `ready` | 冻结身份上下文，启动驱动，完成初始化后开放命令 |
| `confirming` | 调用 `confirmClose()`；用户保留实例时回到 `ready`，结果带 `cancelled: true` |
| `stopping` | 触发取消信号、清空等待队列、调用 `quiesce()` 并等待在途任务；超时或停用出错进入 `stop-blocked` |
| `saving` | 正常关闭时用本轮独立的 `commit` 保存；超时或写入出错进入 `save-failed`，本轮提交权到期 |
| `disposing` | 逆序释放 `scope.own()` 登记的资源；释放出错进入 `dispose-failed` |
| `stopped`、`cancelled`、`failed` | 释放租约，对应正常关闭、启动取消和启动失败 |

并发关闭共享同一次操作。阻塞与失败阶段保留写租约，宿主可再次调用 `close()`，等待在途任务、重试保存或继续释放剩余资源。驱动通过 `retryQuiesce()` 明确声明停用步骤可重试。`timeoutMs` 默认 5000 ms，桌面角色宿主传入 20000 ms。资源释放共用单调时钟计算的截止时间。

### 任务与系统事件

`scope.task(run)` 跟踪并发工作，`scope.enqueue(run)` 按提交顺序执行，最多容纳 256 个等待项，超出时抛出 `runtime-queue-full`。单项出错后队列继续。异步工作读取 `signal` 并在写入前调用 `commit(() => write())`，把实际写入放在同步回调内。停用时等待项以 `scope-stopped` 结束，执行中的任务配合信号退出。`scope.own(dispose)` 在获取资源时登记释放动作，每实例最多 128 项。

`activity(reason, suspended)` 按顺序维护暂停原因集合，首个原因加入和最后一个原因移除时才调用 `driver.activity(suspended, now)`。桌面将休眠与锁屏分别映射到 `sleep`、`lock`；Pocket 可用 `background` 表示应用后台。驱动负责业务暂停与恢复，Player 的播放时钟和逐帧绘制继续由原生端管理。

### 宿主端口

| `PlatformAdapter` 能力 | 契约与桌面实现 |
| --- | --- |
| `now()`、`newId()`、`monotonicMs()` | 分别提供 Unix 毫秒、持久标识、单调毫秒；桌面使用系统时间、UUID 与性能时钟 |
| `schedule(delayMs, run)` | 一次性计时，返回取消函数。`scope.platform.schedule` 在停止时统一撤销，桌面首帧等待使用此入口 |
| `createCancellation()` | 可选。桌面使用 `AbortController`；嵌入环境可用 Core 内置的 ES2022 取消信号 |
| `withRequestScope(instanceId, signal, run)` | 可选。给并发和串行任务绑定请求归属与取消信号。桌面请求预算管理排队和并发，模型传输层管理凭据、网络与流式解码 |
| `openSessions(context)` | 可选。首次访问时创建并缓存 `SessionPort`，每次使用核对实例写入权。桌面用 `SessionStore` 在 SQLite 事务内追加整批消息与会话元数据 |
| `readResource(key, context)` | 可选。桌面核对角色包身份与版本，按 `characterResources` 提供 `interactionRules`、`behavior`、`persona`、`appearanceRules`、`interactionDialogue`、`layeredDialogue`、`canonRules`、`relationship`、`profile`、`dialogue`、`facts`、`canonContext` |

驱动使用 `scope.platform.openSessions()` 和 `scope.platform.readResource(key)`，身份上下文由 Runtime 注入。实例关闭后旧会话句柄返回 `scope-stopped`。嵌入宿主提供计时回调并在事件循环内推进 Promise 任务；端口调用属于进程内 API，跨进程收发由 Host Protocol 负责。

### 角色业务端口

宿主为每个角色实例建立独立上下文，按创建顺序登记资源，在实例关闭时逆序释放。桌面使用 Bun Sidecar，Pocket 可以在原生脚本环境中加载 `dist/desket-core.js`，通过同一组业务工厂接入本地能力。

| 入口 | 宿主提供 | Core 输出与提交时机 |
| --- | --- | --- |
| `createRoleDialogue` | `manifest`、实例资源端口、哈希与 UTF-16 字素边界；可复用现有 `composition`、`interaction` | 返回 `canon`、`mood`、`dialogue`、`touchDialogue` 和两个规则上下文；自建上下文由调用方释放，借用上下文由原所有者释放 |
| `createSubstateCatalog`、`createCharacterState` | 经校验的外观清单、素材目录、预设、资源可用性、设置校验与 ID | 解析可见搭配和子状态候选，准备带版本的会话变更。`createAppearanceTurn` 在会话有效、交付可用、计划通过复核时关联回复和事件 |
| `createDialogueTurn`、`modelRouting.createModelRouter` | 模型传输、计时、取消、凭据存取、诊断和字素边界 | 规划意图、整理表情与换装时机；备用模型切换窗口限于首段正文开始前，冷却表归路由实例所有 |
| `createTouchLibraryCore` | 角色与互动资料、哈希及取消能力；`TouchLibrarySession` 接收同步持久化回调 | 生成、审核、轮换、消费和跨日恢复；持久化成功后返回选中的台词 |
| `memoryRuntime`、`memoryRecall`、`companionStore` | 存档事务、授权可见记录、词项及向量命中、哈希和字节数 | 维护提取批次和记忆变更，按时间线与版本合并召回结果，默认上限 6 条、1200 个 UTF-16 码元 |
| `companion`、`proactive`、`reminders` | 时间、取消、生成、投递和状态持久化 | 处理提醒后再检查主动关心机会，按任务归属和渠道回执更新执行状态 |

角色包的图片、音频和本地路径由资源适配器管理。Core 在选择、预检、对话边界和状态变更时产生离散结果。Player 持有纹理、局部播放时钟和逐帧变换，以场景序号关联准备、上屏和重同步回执。

## Desket Host Protocol v1

`src/host.ts` 提供 `createHostProtocol`。每条连接独立维护请求序号和待完成任务。版本通过 `HOST_PROTOCOL_VERSION` 标明，桌面沿用现有 JSON 信封，双方在创建连接时选择协议版本。

| 方向 | 信封示例 | 语义 |
| --- | --- | --- |
| `send` | `{"method":"example.changed","params":{}}` | 单向通知 |
| `call` | `{"id":1,"method":"example.read","params":{}}` | 请求，返回 Promise |
| `receive` | `{"id":1,"result":null}` | 成功，空结果对应 `null` |
| `receive` | `{"id":1,"error":"unavailable"}` | 失败，错误字段使用有内容的字符串 |

`id` 为正安全整数，方法名占 1–128 个 UTF-8 字节。`receive` 同时接收入站请求与通知。每个请求通过 `id` 独立结算，响应可乱序到达。超时、写失败和断连都会结束相关任务；迟到响应按已完成处理。

适配器提供 `write(packet)`、`dispatch(method, params)`、`scheduleTimeout(method, expire)` 和可选的 `onError`。调度器返回取消函数。桌面适配器负责标准输入输出逐行编解码、诊断标识和各类超时时长。接收侧业务处理器负责方法授权与具体载荷校验。连接结束调用 `disconnect()`，重连创建新实例。

## Desket Presentation Protocol v1

`src/presentation.ts` 的 `createPresentationStream(generation, publish)` 为每个 Player 实例构造消息。`protocolVersion` 固定为 1，`generation` 标识此次播放器生命周期，`seq` 从 1 开始逐次递增。桌面适配器将消息放入 `native-pet:playback` 通道。消息序号、宿主 RPC 请求 ID、素材修订号各自独立。

| `kind` | `payload` | 执行边界 |
| --- | --- | --- |
| `describe` | 完整描述 | 初始化或表情候选版本变化 |
| `state` | 复用表情候选的描述 | 同版本状态更新 |
| `plan` | `version`、`baseSeq`、`mirror`、`animation`、`tracks` 和可选的 `baseSegments` | 复用已安装场景，替换本地播放输入 |
| `activity` | `active` | 播放器活动状态 |
| `action` | `operation`、`token`，启动时含 `durationMs` | 开始或取消本地阶段，时长范围 `(0, 10000]` 毫秒 |
| `prepare`、`preview`、`activate` | `transaction` 和 `frame` | 准备、试穿、激活 |
| `discard` | `transaction` | 释放准备结果 |
| `resync` | `active`，可附完整 `frame`、`action` | 序号缺口或候选版本失配时恢复 |

事务身份包含 `sessionId`、`epoch`、`revision`、`eventId`、`token`。传输层校验信封和控制字段，Player 校验具体图层、几何与资源范围。MyGo 以最近成功接收的序号为基准，跳过重复消息；发现缺口时请求一次完整快照，待快照恢复后继续接收增量。

`createDescriptionPublisher()` 只在业务输入变化时接收 `submit(frame, transition, publish)`。`frame` 在 v1 表示可持续播放的描述。发布器按描述内容和事务标识去重，`expressions` 的变化由生产端递增 `expressionRevision` 表示。`invalidate()` 使下次普通提交发送完整描述。重同步与事务回执由适配器处理。

## Presentation IR v1：场景与资源

`compilePresentationIR(scene, source)` 将角色选装结果编译为可序列化的单角色场景。一次性提供包内资源索引和可见范围，`source` 在本地完成候选选择。以角色包和修订号为资源命名空间。编译器按首次使用顺序建立 `assets` 和共享图层池 `pool`，各组按绘制顺序引用从零开始的池索引。

| 字段 | 定义 |
| --- | --- |
| `pose`、`outfit`、`substate` | 姿态、衣装和衣装子状态；`assetRevision`、`allowRestricted` 标识素材修订和可见范围 |
| `width`、`height`、`contentTop`、`anchors` | 逻辑画布尺寸 1–4096；锚点使用左上原点的归一化坐标，镜像先将横坐标映射至 `1-x`，再投影至显示矩形 |
| `pool` | `assetId`、位置、尺寸、中心定位、缩放、旋转、透明度、动态标记和效果；居中图层按中心点定位，其余图层按左上角定位 |
| `frames`、`fps` | 序列 2–64 项，1–24 整数帧每秒。可见范围之外的帧保留 `null` 时间槽，全透明序列在编译时移除 |
| `layers`、`blinkLayers`、`gazeLayers` | 基础、闭眼和左右注视图层组 |
| `expressions` | 每种情绪含静止、说话、对应眨眼和两级口型组合。上限为 32 种情绪、每组 4096 层、总计 65536 次引用 |

桌面 `native-pet-frames.cts` 负责角色包查询和编辑器布局，通过 `bindPresentationIR` 将每个池元素绑定到包内本地文件。MyGo 接收展开的 v1 描述，Pocket 可直接安装 IR 和本地纹理索引。资源绑定留在相应适配器。待机、对白、静态衣柜候选和换装事务共用编译器。静态候选由调用方直接取得，实时播放通过有序消息交付。

## Presentation Plan v1：播放与恢复

`compilePresentationPlan(baseSeq, animation, mirror, tracks)` 产生可替换的计划。`baseSeq` 指向同一 `generation` 内安装场景的消息序号。桌面使用 `createPresentationStream(generation, publish, { plans: true })`，将同场景 `state` 压缩为 `plan`。`describe`、包含场景的 `state` 和 `resync` 更新基准，后续 `plan` 持续引用该基准。试穿、激活和丢弃使流进入重新建立基准的状态。旧版发送端可以继续发送描述；启用计划的桌面 Sidecar 与 MyGo 一同发布。

`animation` 传递睡眠、能量、动作、静默反馈和对白等状态。桌面扩展包含边缘、拖拽、交互起点和性能偏好。`expressionTrack` 以 UTF-16 半开区间和有效对白时间（毫秒）描述情绪。`createExpressionPlanner` 识别开始、暂停、恢复、结束、口型活动变化、分段、入场切换、最短表情持续时间和汗滴期限。`baseSegments: true` 搭配空 `segments`，表示使用基准中同一对白 ID 与版本的分段；分段补丁建立新基准。宿主保留最新文本进度，重同步发送完整候选、分段、偏移、阶段和进行中的换装事务。

数值轨道使用 `id`、`revision`、`durationMs`、`elapsedMs` 以及递增的 `keyframes[{timeMs,value}]`。优先级由低到高为 `base`、`expression`、`action`、`presentation`。属性为 `x`、`y`、`scale`、`breath`、`squashX`、`squashY`；插值方式为 `linear` 或 `step`；`loop` 循环，`once` 到期释放，`hold` 保留终值。每份计划至多 256 条轨道，每条至多 256 个关键帧。整个轨道列表随计划替换，空列表释放轨道。相同 ID、修订号与起始偏移延续原有时钟。

Player 自主管理呼吸、眨眼、口型、注视、插值和绘制。眨眼周期 5100 ms，闭眼区间 `[4950,5100)`；口型以有效对白时间减去 130 ms 后每 115 ms 循环 `[0,1,0,2,0,0,1,0]`。待机每 12 秒交替向左、向右注视 600 ms。`src/appearance-frame.ts` 提供独立参考求值入口，`internal/pet/testdata/player-v1.json` 记录跨端测试向量。

## 回执

`PresentationReceipts` 和 `isPresentationReceipt` 定义三类回执。`action` 按 `token` 确认可见阶段达到目标时长；`preparation` 和 `presentation` 通过 `token`、`ok`、`message` 确认资源准备和切换上屏。桌面 Host 额外携带窗口 ID 路由至对应实例。对白上屏沿用 `id`、`version` 和 `emotion`，静默反应按令牌确认。`activity` 管理可见阶段计时，`resync` 负责恢复场景基准和活动状态。

## 单角色对话检索

上下文预算、工具批次、兼容性和预留的平台授权端口见[上下文与只读查询](../dev-specs/dialogue-context.md)。

### IM 会话

单聊可通过 accepted 传入已持久化的用户消息，回复沿用其 turnId，追加时只写入角色消息。未传时仍使用成对提交。宿主在会话切换、关闭或有新用户消息时使旧请求失效。群聊的 beats 可包含角色、台词、动作、输入等待和引用，continue 表示允许自主接话，空数组且不继续表示自然停顿。引用使用当前轮中较早的下标，或通过 quote 指定最近历史中的消息 ID。旧 turns 和单条纯文本仍可读取。时间单位为毫秒

群聊续聊同步沿用 groups 的 index、read 和 append。空群和正在生成的记录暂不参与交换。index 的 ids 保持兼容，新增 heads 按群 ID 返回消息数、末条 ID、改名时间和新群名组成的版本标识。对端未提供 heads 时仅交换缺失的群。变更时使用 mergeGroupRecords 验证群身份、成员版本和消息内容，保留共同前缀，并发追加按时间和 ID 合并，同 ID 的不同正文拒绝覆盖。候选摘要、确认信息和本地档案绑定不跨设备传送。

群聊 continue 为 true 时可指定 followUpMs，让下一次主动接话延后 1–30 秒。期间用户继续发送会取消等待，重新采用最新上下文。主动接话仍受每次用户发言后最多 8 条的限制，关闭或停止后不自动重放。
