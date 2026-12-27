import * as Events from './important-events';
import { copy } from './snapshot-value';

export const instruction = '这是一次用户已开启的主动关心机会。参考最近六轮和已提供的相关记忆，没有合适话题时只返回 [SKIP]；否则只说一句自然、不催促、不责怪用户未回复的角色对白，不虚构用户经历。';

export const followupDelayMs = 12_000;
export const followupInstruction = '承接刚才的对话，有新的具体内容时自然补充一句，避免重复和催促。话题已经结束或无需补充时只返回 [SKIP]。';
const delayByPlan = { 'continue': followupDelayMs, 'check-in-30m': 1_800_000, 'check-in-1h': 3_600_000, 'check-in-3h': 10_800_000 };
type ReplyPlan = keyof typeof delayByPlan;
type PendingReply = { plan: ReplyPlan; sessionId: string; created: number; due: number; expires: number; visible?: boolean };

function pendingReply(context: any, now: number): PendingReply | undefined {
  const { proactive, proactiveConfig: config } = context.store.data;
  const item: PendingReply = proactive.pendingReply;
  if (config.channel !== 'desktop' || !item || !Object.hasOwn(delayByPlan, item.plan) || !(config.messagingEnabled ?? config.enabled) ||
      !Number.isFinite(item.created) || !Number.isFinite(item.due) || !(now < item.expires) ||
      item.sessionId !== context.proactiveSessionId?.()) return;
  if (item.plan === 'continue' ? config.followupEnabled === false : !config.checkInEnabled) return;
  return item;
}

function replyInstruction(item: PendingReply, now: number) {
  if (item.plan === 'continue') return followupInstruction;
  const minutes = Math.floor((now - item.created) / 60000);
  const visibility = item.visible ? '这段对话曾在前台显示，实际阅读情况未知' : '阅读情况未知';
  return '这是一条可选的后续关心。上次交谈已过去约' + minutes + '分钟，用户尚未继续回复，' + visibility +
    '。结合角色性格、关系和最近对话，重新判断先前牵挂的具体事情是否仍值得询问。尊重独处意愿和约定时间，避免催促、责怪或猜测现实状况。若事情已解决、依据不足或现在不宜打扰，只返回 [SKIP]。否则只说一句自然的关心。';
}

type SignalLike = { aborted: boolean };
type Followup = {
  sessionId: string;
  signal: SignalLike;
  available: () => boolean;
  generate: (signal: SignalLike, maxOutputTokens: number) => Promise<string>;
  deliver: (id: string, text: string, signal: SignalLike) => Promise<{ status: string }>;
};
type ControllerLike = { signal: SignalLike; abort: () => void };
type RuntimeOptions = {
  signal?: SignalLike;
  clock?: () => number;
  random?: () => number;
  resumeOverdue?: boolean;
  createId: () => string;
  createController: () => ControllerLike;
  combineSignals: (...signals: SignalLike[]) => SignalLike;
};

function createProactiveRuntime({
  signal,
  clock = Date.now,
  random = Math.random,
  resumeOverdue = false,
  createId,
  createController,
  combineSignals,
}: RuntimeOptions) {
  let active = true;
  const contexts = new Map<any, any>();
  const tasks = new Set<Promise<any>>();
  const live = (context: any) =>
    active && !signal?.aborted && !context.stopped && context.proactiveService() === service;
  function entry(context: any) {
    if (!contexts.has(context)) contexts.set(context, { abort: createController(), busy: false, recovered: false });
    return contexts.get(context);
  }
  const next = (context: any, now: number) =>
    !scheduled(context.store.data.proactiveConfig) ? 0 : now +
    (context.store.data.proactiveConfig.minHours +
      random() * (context.store.data.proactiveConfig.maxHours - context.store.data.proactiveConfig.minHours)) *
      3600000;
  function scheduled(config: any) {
    return (config.messagingEnabled ?? config.enabled) && (config.careEnabled ?? config.enabled);
  }
  function track(context: any, run: () => Promise<any>) {
    const promise = Promise.resolve().then(run);
    tasks.add(promise);
    context.pendingJobs.add(promise);
    const finish = () => {
      tasks.delete(promise);
      context.pendingJobs.delete(promise);
    };
    promise.then(finish, finish);
    return promise;
  }
  function cancel(context: any, reason = '主动关心已取消') {
    const current = contexts.get(context);
    if (current) {
      current.abort.abort();
      current.abort = createController();
    }
    context.cancel('proactive');
    const task = context.store.data.proactive.task;
    if (task && ['generating', 'sending', 'queued'].includes(task.status)) {
      context.change((data: any) => {
        data.proactive.task.status =
          task.status === 'sending' || data.outbox.some((row: any) => row.id === task.id && row.status === 'sending')
            ? 'uncertain'
            : 'expired';
        data.proactive.lastResult = reason;
        for (const row of data.outbox)
          if (row.kind === 'proactive' && row.id === task.id && ['pending', 'sending'].includes(row.status))
            row.status = row.status === 'sending' ? 'uncertain' : 'expired';
      });
    }
  }
  function noteUser(context: any, now = clock()) {
    cancel(context, '用户已发来新消息');
    context.change((data: any) => {
      delete data.proactive.pendingReply;
      data.proactive.lastChat = now;
      data.proactive.unanswered = 0;
      data.proactive.next = next(context, now);
    });
  }
  function recover(context: any, current: any, now: number) {
    if (current.recovered) return;
    const task = context.store.data.proactive.task;
    context.change((data: any) => {
      if (task && ['generating', 'sending', 'queued'].includes(task.status)) {
        data.proactive.task.status = task.status === 'sending' || task.status === 'queued' ? 'uncertain' : 'failed';
        data.proactive.lastResult = '上次任务已中断，不自动重发';
      }
      if (!data.proactive.next || (!resumeOverdue && data.proactive.next < now)) data.proactive.next = next(context, now);
    });
    current.recovered = true;
  }
  function reason(context: any, now = clock(), delivering = false, followup?: Followup, pending = pendingReply(context, now)) {
    const data = context.store.data;
    const config = data.proactiveConfig;
    const messagingEnabled = config.messagingEnabled ?? config.enabled;
    const careEnabled = config.careEnabled ?? config.enabled;
    const state = data.proactive;
    if (!live(context)) return '插件已停用';
    if (followup && config.followupEnabled === false) return '对话后主动补充已关闭';
    if (!followup && !pending && !careEnabled) return '自动关心未开启';
    if (!messagingEnabled) return '主动消息发送未开启';
    const target = context.proactiveSessionId?.();
    if (target === null || (followup && target !== undefined && followup.sessionId !== target)) return '主动消息会话已改变';
    if (context.getDialogue && !context.getDialogue().enabled) return '角色对话插件已停用';
    if (!context.proactiveGenerate || !context.proactiveModelReady?.()) return '请配置并启用聊天模型';
    if (Events.quiet(now, config.quietStart, config.quietEnd)) return '免打扰时段';
    if (state.unanswered >= config.maxUnanswered) return '连续未回复已达上限';
    if (!delivering && state.day === Events.day(now) && state.attempts >= 3) return '今日生成尝试已达上限';
    if (followup && (config.channel !== 'desktop' || followup.signal.aborted || !followup.available())) return '对话已变化';
    if (!followup && !pending && now - state.lastChat < 1800000) return '最近聊天冷却中';
    const blocked = !followup && context.proactiveBlocked?.(config.channel, pending?.sessionId);
    if (blocked) return blocked;
    if (config.channel === 'qq' && (!context.qq?.sendReady() || !context.qq.connected)) return 'QQ 未绑定或未连接';
    if (context.jobs.has('proactive')) return '正在处理主动关心';
    return '';
  }
  function receipt(context: any, id: string, status: string, now = clock()) {
    if (
      !live(context) ||
      context.store.data.proactive.task?.id !== id ||
      !['sending', 'queued'].includes(context.store.data.proactive.task.status)
    )
      return;
    context.change((data: any) => {
      data.proactive.task.status = status;
      data.proactive.lastResult =
        (
          {
            done: '已送达，等待用户新消息',
            uncertain: '送达不明，不自动重发',
            failed: '投递失败',
            expired: '候选已过期',
          } as Record<string, string>
        )[status] || status;
      if (status === 'done') {
        data.proactive.unanswered++;
        data.proactive.lastDelivery = now;
      }
    });
  }
  async function process(context: any, now: number, current: any, followup?: Followup) {
    if (!live(context) || context.store.fatal) return;
    recover(context, current, now);
    const task = context.store.data.proactive.task;
    if (task?.status === 'queued') {
      const row = context.store.data.outbox.find((item: any) => item.id === task.id);
      const status = (
        { sent: 'done', failed: 'failed', uncertain: 'uncertain', expired: 'expired' } as Record<string, string>
      )[row?.status];
      if (status) receipt(context, task.id, status, now);
      else if (task.expires < now) receipt(context, task.id, 'expired', now);
      return;
    }
    const pending = followup ? undefined : pendingReply(context, now);
    if (!followup && context.store.data.proactive.pendingReply && !pending) {
      context.change((data: any) => { delete data.proactive.pendingReply; });
    }
    if (reason(context, now, false, followup, pending) || (!followup && now < (pending?.due ?? context.store.data.proactive.next))) return;
    const config = copy(context.store.data.proactiveConfig);
    const sessionId = context.proactiveSessionId?.();
    const lastChat = context.store.data.proactive.lastChat;
    const controller = current.abort;
    const id = createId();
    context.change((data: any) => {
      const state = data.proactive;
      if (state.day !== Events.day(now)) {
        state.day = Events.day(now);
        state.attempts = 0;
      }
      if (pending) delete state.pendingReply;
      state.attempts++;
      state.next = next(context, now);
      state.task = { id, channel: config.channel, status: 'generating', created: now, expires: now + 1800000,
        ...(sessionId ? { sessionId } : {}) };
      state.lastResult = '正在生成';
    });
    try {
      const text = await context.job('proactive', (jobSignal: SignalLike) =>
        followup
          ? followup.generate(combineSignals(controller.signal, jobSignal, followup.signal), config.maxOutputTokens)
          : context.proactiveGenerate(combineSignals(controller.signal, jobSignal), config, sessionId,
              pending ? replyInstruction(pending, now) : instruction),
      );
      if (
        !live(context) ||
        controller.signal.aborted ||
        context.store.data.proactive.lastChat !== lastChat ||
        JSON.stringify(context.store.data.proactiveConfig) !== JSON.stringify(config)
      )
        return;
      const blocked = sessionId !== context.proactiveSessionId?.() ? '主动消息会话已改变' : pending && clock() >= pending.expires
        ? '已超过跟进时间' : reason(context, clock(), true, followup, pending);
      if (blocked) {
        context.change((data: any) => {
          data.proactive.task.status = 'expired';
          data.proactive.lastResult = blocked;
        });
        return;
      }
      if (!text || String(text).trim() === '[SKIP]') {
        context.change((data: any) => {
          data.proactive.task.status = 'skipped';
          data.proactive.lastResult = '本次没有合适话题，已跳过';
        });
        return;
      }
      if (typeof text !== 'string' || text.length > 40000) throw Error('主动关心返回内容无效');
      context.change((data: any) => {
        data.proactive.task.text = text;
        data.proactive.task.status = 'sending';
        data.proactive.lastResult = '正在投递';
      });
      if (config.channel === 'qq') {
        context.qq.enqueue({ id, text, kind: 'proactive', now: clock(), sessionId });
        context.change((data: any) => (data.proactive.task.status = 'queued'));
        await context.qq.flush();
        const row = context.store.data.outbox.find((item: any) => item.id === id);
        const status = (
          { sent: 'done', failed: 'failed', uncertain: 'uncertain', expired: 'expired' } as Record<string, string>
        )[row?.status];
        if (status) receipt(context, id, status);
      } else {
        const delivery = followup
          ? await followup.deliver(id, text, combineSignals(controller.signal, followup.signal))
          : await context.deliverProactive({ id, text, channel: 'desktop', sessionId, signal: controller.signal,
              ...(pending ? { replyPlan: pending.plan } : {}) });
        if (live(context) && !controller.signal.aborted)
          receipt(
            context,
            id,
            delivery?.status === 'presented' ? 'done' : delivery?.status === 'deferred' ? 'expired' : 'uncertain',
          );
      }
    } catch (error) {
      if (live(context) && !controller.signal.aborted) {
        context.change((data: any) => {
          data.proactive.task.status = data.proactive.task.status === 'sending' ? 'uncertain' : 'failed';
          data.proactive.lastResult = String((error as any)?.message || '生成失败').slice(0, 240);
        });
      }
    }
  }
  function schedule(context: any, now: number, followup?: Followup) {
    if (!live(context)) return Promise.resolve();
    const current = entry(context);
    if (current.busy) return Promise.resolve();
    current.busy = true;
    return track(context, async () => {
      try {
        await process(context, now, current, followup);
      } finally {
        current.busy = false;
      }
    });
  }
  const service = Object.freeze({
    owner: createId(),
    reschedule(context: any, now = clock()) {
      cancel(context, '主动关心设置已更新');
      context.change((data: any) => {
        data.proactive.next = next(context, now);
        if (!pendingReply(context, now)) delete data.proactive.pendingReply;
      });
    },
    planReply(context: any, sessionId: string, plan: string, visible = false) {
      const config = context.store.data.proactiveConfig;
      if (!live(context) || !Object.hasOwn(delayByPlan, plan) || sessionId !== context.proactiveSessionId?.() ||
          !(config.messagingEnabled ?? config.enabled) || config.channel !== 'desktop' ||
          (plan === 'continue' ? config.followupEnabled === false : !config.checkInEnabled)) return;
      const created = clock();
      const due = created + delayByPlan[plan as ReplyPlan];
      // Brief additions expire after a minute. A check-in can wait for one more interval of availability.
      const expires = due + (plan === 'continue' ? 60_000 : due - created);
      context.change((data: any) => {
        data.proactive.pendingReply = { sessionId, plan, created, due, expires, visible };
      });
    },
    discardReply(context: any, sessionId: string) {
      const state = context.store.data.proactive;
      if (state.task?.sessionId === sessionId && state.task.status === 'generating') cancel(context, '会话设置已变化');
      if (state.pendingReply?.sessionId === sessionId) {
        context.change((data: any) => { delete data.proactive.pendingReply; });
      }
    },
    markVisible(context: any, sessionId: string) {
      const pending = pendingReply(context, clock());
      if (pending?.sessionId === sessionId && !pending.visible) {
        context.change((data: any) => { data.proactive.pendingReply.visible = true; });
      }
    },
    followup(context: any, request: Followup) {
      return schedule(context, clock(), request);
    },
    tick(context: any, now = clock()) {
      return schedule(context, now);
    },
    status(context: any, now = clock()) {
      const pending = pendingReply(context, now);
      return {
        ...copy(context.store.data.proactive),
        owner: service.owner,
        reason: reason(context, now, false, undefined, pending),
        next: pending?.due ?? (scheduled(context.store.data.proactiveConfig) ? context.store.data.proactive.next : 0),
        replyKind: pending ? (pending.plan === 'continue' ? 'followup' : 'check-in') : undefined,
      };
    },
    noteUser,
    noteSyncedUser(context: any, rows: readonly { role: string; time: number }[], now = clock()) {
      const { proactiveConfig, proactive } = context.store.data;
      if (!(proactiveConfig.messagingEnabled ?? proactiveConfig.enabled)) return;
      const latest = rows.reduce((time, row) => row.role === 'user' ? Math.max(time, Math.min(row.time, now)) : time, 0);
      if (latest > Math.max(proactive.lastChat, proactive.lastDelivery) && (proactive.unanswered || now - latest < 1800000)) {
        noteUser(context, latest);
      }
    },
    cancel,
    receipt,
    sendSignal: (context: any) => entry(context).abort.signal,
    preview(context: any, input: Record<string, any> = {}) {
      if (!live(context) || input.proactiveOwner !== service.owner) throw Error('主动关心入口已改变，请重新打开设置');
      if (!input.generate) return service.status(context);
      if (input.confirmed !== true) throw Error('请先确认模型预览可能产生费用');
      if (!context.proactiveModelReady?.()) throw Error('请先配置并启用聊天模型');
      if (context.jobs.has('proactive')) throw Error('主动关心正在请求');
      const controller = entry(context).abort;
      const config = copy(context.store.data.proactiveConfig);
      return track(context, async () => {
        const text = await context.job('proactive', (jobSignal: SignalLike) =>
          context.proactiveGenerate(combineSignals(controller.signal, jobSignal), config, context.proactiveSessionId?.()),
        );
        if (!live(context) || controller.signal.aborted) throw Error('预览已取消');
        return { text: text || '[SKIP]', preview: true };
      });
    },
    async close() {
      active = false;
      for (const context of contexts.keys()) if (!context.stopped) cancel(context, '插件已停用，旧候选不再发送');
      await Promise.allSettled([
        ...tasks,
        ...[...contexts.keys()].map((context: any) => context.qq?.drainProactive?.()),
      ]);
      contexts.clear();
    },
  });
  return service;
}

export { createProactiveRuntime };
