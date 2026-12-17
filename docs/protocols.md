# Desket 宿主与表现协议

## 运行边界

Core 维护业务语义和可复现的状态变更。Host 管理执行环境、异步任务和消息路由。Platform Adapter 对接系统与存储。Player 持有播放时钟、素材与渲染状态。桌面端使用进程间消息，Pocket 可以在同进程内传递同样的数据结构。

以聊天为例，`createSessionRules` 从 `SessionHost` 获取 `now()` 和 `newId()`，返回初始会话、创建、更新、追加后的元数据。调用方在本地事务中保存消息和返回值。`PacketStreamParser` 逐块解析模型输出，`decodePacket` 生成正文、表情区间和外观偏移。文本位置以 UTF-16 代码单元计数，区间为左闭右开。音频、贴图和绘制缓冲区由各端管理。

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
