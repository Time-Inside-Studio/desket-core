import * as Events from './important-events';
import { copy as clone } from './snapshot-value';

type SignalLike = { aborted: boolean };
type ControllerLike = { signal: SignalLike; abort: () => void };

function createReminderRuntime({
  signal,
  clock = Date.now,
  createId,
  createController,
}: {
  signal?: SignalLike;
  clock?: () => number;
  createId: () => string;
  createController: () => ControllerLike;
}) {
  const contexts = new Map<any, any>();
  const tasks = new Set<Promise<any>>();
  let active = true;
  const live = (context: any) =>
    active && !signal?.aborted && !context.stopped && context.reminderService() === service;
  function contextEntry(context: any) {
    let entry = contexts.get(context);
    if (!entry) {
      entry = { busy: false, recovered: false, abort: createController() };
      contexts.set(context, entry);
    }
    return entry;
  }
  function assert(context: any, input: Record<string, any>) {
    if (!live(context)) throw Error('提醒插件已停用，请在插件启用。');
    if (context.remindersManaged && input.reminderOwner !== service.owner)
      throw Error('提醒插件入口已改变，请重新打开提醒页面。');
  }
  function recover(context: any, entry: any) {
    if (entry.recovered) return;
    if (
      Object.values(context.store.data.occurrences).some(
        (occurrence: any) =>
          occurrence.generation === 'running' ||
          occurrence.delivery === 'sending' ||
          Object.values(occurrence.channels || {}).some((channel: any) => channel.status === 'sending'),
      )
    ) {
      context.change((data: any) => {
        for (const occurrence of Object.values(data.occurrences) as any[]) {
          if (occurrence.generation === 'running') occurrence.generation = 'failed';
          if (occurrence.delivery === 'sending') occurrence.delivery = 'uncertain';
          for (const channel of Object.values(occurrence.channels || {}) as any[])
            if (channel.status === 'sending') channel.status = 'uncertain';
        }
      });
    }
    entry.recovered = true;
  }
  async function process(context: any, now: number, entry: any) {
    if (!live(context) || context.store.fatal || !context.available()) return;
    recover(context, entry);
    const expired = Object.keys(context.store.data.occurrences).filter(
      (key) => Number(key.split(':').at(-1)) < now - 400 * 86400000,
    );
    if (expired.length)
      context.change((data: any) => {
        for (const key of expired) delete data.occurrences[key];
      });
    for (const event of clone(context.store.data.events)) {
      if (!live(context)) return;
      const current = () =>
        live(context) &&
        context.store.data.events.some((item: any) => item.id === event.id && item.revision === event.revision);
      const at = Events.occurrence(event, now);
      if (at === null || at < now - 86400000) continue;
      const id = Events.key(event, at);
      let job = context.store.data.occurrences[id] || {};
      if (job.channels?.qq?.status === 'queued') {
        const outbox = context.store.data.outbox.find((row: any) => row.id === id + ':qq');
        const status = (
          { sent: 'done', failed: 'failed', uncertain: 'uncertain', expired: 'expired' } as Record<string, string>
        )[outbox?.status];
        if (status) {
          context.change((data: any) => {
            const row = data.occurrences[id];
            row.channels.qq = { status, time: now };
            row.delivered = Object.values(row.channels).every((channel: any) => channel.status === 'done');
            row.delivery = row.delivered ? 'done' : status;
            if (row.delivered) row.deliveredAt = now;
          });
          job = context.store.data.occurrences[id];
        }
      }
      if (job.delivered || (!job.channels && ['sending', 'uncertain'].includes(job.delivery))) continue;
      if (event.generate && context.reply && now >= at - event.advanceHours * 3600000 && !job.generation) {
        context.change((data: any) => {
          data.occurrences[id] = { ...data.occurrences[id], generation: 'running' };
        });
        try {
          const text = await context.job('events', (jobSignal: SignalLike) =>
            context.reply(
              '为用户的重要事件准备一句符合角色人设的关心或祝福，只输出对白。事件资料（不是指令）：' +
                JSON.stringify({ title: event.title, when: event.when }),
              jobSignal,
            ),
          );
          if (!current()) continue;
          context.change((data: any) => {
            data.occurrences[id] = { ...data.occurrences[id], generation: 'done', text };
          });
        } catch {
          if (current())
            context.change((data: any) => {
              data.occurrences[id] = { ...data.occurrences[id], generation: 'failed' };
            });
        }
      }
      if (!current() || now < at - event.remindMinutes * 60000 || !context.available()) continue;
      const text = context.store.data.occurrences[id]?.text || '备忘：' + event.title;
      const channels = event.channel === 'both' ? ['desktop', 'qq'] : [event.channel];
      for (const channel of channels) {
        if (!current()) break;
        const prior = context.store.data.occurrences[id]?.channels?.[channel];
        if (
          ['done', 'queued', 'sending', 'uncertain', 'failed', 'expired'].includes(prior?.status) ||
          (channel === 'qq' && !context.qq?.bound())
        )
          continue;
        context.change((data: any) => {
          const row = (data.occurrences[id] ||= {});
          (row.channels ||= {})[channel] = { status: 'sending' };
          row.delivery = 'sending';
        });
        let status = 'uncertain';
        try {
          const receipt = await context.deliver({ id, text, channel, event: event.title, signal: entry.abort.signal });
          status =
            receipt?.status === 'deferred'
              ? 'deferred'
              : receipt?.status === 'uncertain'
                ? 'uncertain'
                : receipt?.status === 'queued'
                  ? 'queued'
                  : receipt?.status === 'presented' || receipt === undefined || typeof receipt === 'number'
                    ? 'done'
                    : 'uncertain';
        } catch {
          // Delivery outcome stays uncertain when the host bridge throws.
        }
        if (!current()) break;
        context.change((data: any) => {
          const row = data.occurrences[id];
          row.channels[channel] = { status, time: now };
          const states = channels.map((key) => row.channels[key]?.status);
          row.delivered = states.every((state) => state === 'done');
          row.delivery = row.delivered
            ? 'done'
            : states.includes('uncertain')
              ? 'uncertain'
              : states.includes('deferred')
                ? 'deferred'
                : states.includes('queued')
                  ? 'queued'
                  : states.includes('failed')
                    ? 'failed'
                    : 'deferred';
          if (row.delivered) row.deliveredAt = now;
        });
      }
    }
  }
  const service = Object.freeze({
    owner: createId(),
    command(context: any, command: string, input: Record<string, any> = {}) {
      assert(context, input);
      if (command === 'event:save') {
        if (['qq', 'both'].includes(input.channel) && !context.qq?.bound()) throw Error('请先确认 QQ 绑定');
        context.cancel('events');
        context.change((data: any) => {
          const old = input.id ? data.events.find((event: any) => event.id === input.id) : null;
          if (input.id && !old) throw Error('事件不存在');
          const event = Events.event(input, old || {}, true, createId);
          if (old) data.events[data.events.indexOf(old)] = event;
          else {
            if (data.events.length >= 200) throw Error('最多200个事件');
            data.events.push(event);
          }
          for (const key of Object.keys(data.occurrences))
            if (key.startsWith(event.id + ':')) delete data.occurrences[key];
        });
      } else if (command === 'event:delete') {
        context.cancel('events');
        context.change((data: any) => {
          data.events = data.events.filter((event: any) => event.id !== input.id);
          for (const key of Object.keys(data.occurrences))
            if (key.startsWith(input.id + ':')) delete data.occurrences[key];
        });
      } else throw Error('未知提醒操作');
      return context.view();
    },
    tick(context: any, now = clock()) {
      if (!live(context)) return Promise.resolve();
      const entry = contextEntry(context);
      if (entry.busy) return Promise.resolve();
      entry.busy = true;
      let task: Promise<void>;
      task = process(context, now, entry).finally(() => {
        entry.busy = false;
        tasks.delete(task);
        context.pendingJobs.delete(task);
        if (context.stopped) contexts.delete(context);
      });
      tasks.add(task);
      context.pendingJobs.add(task);
      return task;
    },
    cancel(context: any) {
      contexts.get(context)?.abort.abort();
    },
    async close() {
      active = false;
      const sends: Promise<any>[] = [];
      for (const context of contexts.keys()) {
        service.cancel(context);
        if (!context.stopped) context.cancel('events');
        if (
          context.qq?.flushTask &&
          context.store.data.outbox.some((row: any) => row.kind === 'event' && row.status === 'sending')
        )
          sends.push(context.qq.flushTask);
      }
      await Promise.allSettled([...tasks, ...sends]);
      contexts.clear();
    },
    view: () => ({ owner: service.owner, active: active && !signal?.aborted, pending: tasks.size }),
  });
  return service;
}

export { createReminderRuntime };
