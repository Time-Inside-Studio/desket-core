# 跨端诊断与日志

三端诊断事件使用 desket-diagnostics JSONL v2。每条事件包含事件编号、运行会话、启动批次、UTC 时间、递增序号、等级、分类、状态、模块、事件码和经过字段白名单处理的详情。traceId 关联一次用户操作，spanId 关联嵌套阶段，incidentId 关联需要反馈的问题。事件详情记录阶段、决策、计数、耗时、系统错误码与恢复结果。对话正文、模型凭据、服务地址、设备地址和个人路径通过脱敏字段处理。

## 状态语义

started 表示阶段开始，succeeded 表示目标完成，partial 表示部分完成，rejected 表示校验或权限拒绝，cancelled 表示用户或生命周期取消，failed 表示异常失败，stopped 表示生命周期停止。超时在 failed 或 partial 的详情中使用 outcome=timeout。降级使用 outcome=degraded 并保留 reason。

## 业务阶段

对话按 dialogue.turn.started、dialogue.context.started、dialogue.context.ready、dialogue.generation.started、dialogue.generation.succeeded、dialogue.persist.succeeded、dialogue.turn.succeeded 或 dialogue.turn.failed 记录。记忆、外观、同步、存储与生命周期复用相同的阶段命名方式。事件详情使用数量、布尔结果和稳定标识，避免将完整输入与输出写入日志。

## 读取与导出

桌面诊断页面实时刷新当前运行记录，可按问题编号、链路编号、运行会话、模块、等级和事件码筛选，并生成包含 summary.txt、environment.json、events.jsonl、health.json 和 manifest.json 的诊断 ZIP。Android 与 Apple 反馈页读取多个历史运行目录，保留轮转文件，导出的 .jsonl 文件每行都是一个完整 JSON 事件。写入失败在页面和导出状态中显示，记录继续保存在内存并等待后续写入。

## 分享范围

默认导出使用字段白名单和稳定的匿名标识。共享诊断包提供启动环境、业务阶段、失败原因、恢复决策、耗时、计数和源码相对位置或文件摘要。开发者可通过问题编号定位相关链路与前后文。