import * as Events from './important-events';
import { copy } from './snapshot-value';

export const instruction = '这是一次用户已开启的主动关心机会。参考最近六轮和已提供的相关记忆，没有合适话题时只返回 [SKIP]；否则只说一句自然、不催促、不责怪用户未回复的角色对白，不虚构用户经历。';

type SignalLike = { aborted: boolean };
type Followup = {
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
    now +
    (context.store.data.proactiveConfig.minHours +
      random() * (context.store.data.proactiveConfig.maxHours - context.store.data.proactiveConfig.minHours)) *
      3600000;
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
  function reason(context: any, now = clock(), delivering = false, followup?: Followup) {
    const data = context.store.data;
    const config = data.proactiveConfig;
    const state = data.proactive;
    if (!live(context)) return '插件已停用';
    if (!config.enabled) return '自动关心未开启';
    if (context.getDialogue && !context.getDialogue().enabled) return '角色对话插件已停用';
    if (!context.proactiveGenerate || !context.proactiveModelReady?.()) return '请配置并启用聊天模型';
    if (Events.quiet(now, config.quietStart, config.quietEnd)) return '免打扰时段';
    if (state.unanswered >= config.maxUnanswered) return '连续未回复已达上限';
    if (!delivering && state.day === Events.day(now) && state.attempts >= 3) return '今日生成尝试已达上限';
    if (followup && (config.channel !== 'desktop' || followup.signal.aborted || !followup.available())) return '对话已变化';
    if (!followup && now - state.lastChat < 1800000) return '最近聊天冷却中';
    if (!followup && context.proactiveBlocked?.(config.channel)) return context.proactiveBlocked(config.channel);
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
    if (reason(context, now, false, followup) || (!followup && now < context.store.data.proactive.next)) return;
    const config = copy(context.store.data.proactiveConfig);
    const lastChat = context.store.data.proactive.lastChat;
    const controller = current.abort;
    const id = createId();
    context.change((data: any) => {
      const state = data.proactive;
      if (state.day !== Events.day(now)) {
        state.day = Events.day(now);
        state.attempts = 0;
      }
      state.attempts++;
      state.next = next(context, now);
      state.task = { id, channel: config.channel, status: 'generating', created: now, expires: now + 1800000 };
      state.lastResult = '正在生成';
    });
    try {
      const text = await context.job('proactive', (jobSignal: SignalLike) =>
        followup
          ? followup.generate(combineSignals(controller.signal, jobSignal, followup.signal), config.maxOutputTokens)
          : context.proactiveGenerate(combineSignals(controller.signal, jobSignal), config),
      );
      if (
        !live(context) ||
        controller.signal.aborted ||
        context.store.data.proactive.lastChat !== lastChat ||
        JSON.stringify(context.store.data.proactiveConfig) !== JSON.stringify(config)
      )
        return;
      const blocked = reason(context, clock(), true, followup);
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
        context.qq.enqueue({ id, text, kind: 'proactive', now: clock() });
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
          : await context.deliverProactive({ id, text, channel: 'desktop', signal: controller.signal });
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
      context.change((data: any) => { data.proactive.next = data.proactiveConfig.enabled ? next(context, now) : 0; });
    },
    followup(context: any, request: Followup) {
      return schedule(context, clock(), request);
    },
    tick(context: any, now = clock()) {
      return schedule(context, now);
    },
    status(context: any, now = clock()) {
      return {
        owner: service.owner,
        reason: reason(context, now),
        next: context.store.data.proactive.next,
        ...copy(context.store.data.proactive),
      };
    },
    noteUser,
    noteSyncedUser(context: any, rows: readonly { role: string; time: number }[], now = clock()) {
      const { proactiveConfig, proactive } = context.store.data;
      if (!proactiveConfig.enabled) return;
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
          context.proactiveGenerate(combineSignals(controller.signal, jobSignal), config),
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
