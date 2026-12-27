import { expect, test } from 'bun:test';
import * as events from '../src/important-events';
import * as proactive from '../src/proactive-config';
import { createProactiveRuntime } from '../src/proactive-runtime';
import { createReminderRuntime } from '../src/reminders-runtime';

test('important event contracts parse Beijing local dates and stable occurrences', () => {
  const idFactory = () => 'event-1';
  const event = events.event({ title: '生日', when: '2026-12-18T09:30', annual: true }, {}, true, idFactory);
  expect(event).toMatchObject({ id: 'event-1', revision: 1, title: '生日', annual: true, enabled: true, confirmed: true });
  const at = events.parse('2026-12-18T09:30');
  expect(events.occurrence(event, at - 3600000)).toBe(at);
  expect(events.key(event, at)).toBe('event-1:1:' + at);
  expect(events.quiet(Date.parse('2026-12-18T23:00:00Z'))).toBe(true);
  expect(() => events.parse('2026-02-30T09:30')).toThrow();
});

test('proactive settings preserve defaults, legacy values and state validation', () => {
  expect(proactive.config({ enabled: true, maxOutputTokens: 512 })).toMatchObject({ enabled: true, maxOutputTokens: 512, minHours: 2 });
  expect(proactive.legacy({ proactive: true, minHours: 4 })).toMatchObject({ enabled: true, channel: 'qq', minHours: 4 });
  expect(proactive.state()).toMatchObject({ unanswered: 0, lastDelivery: 0, lastResult: '尚未执行', task: null });
  const paused = proactive.config({ messagingEnabled: false, careEnabled: true, enabled: true });
  expect(paused.enabled).toBe(false);
  expect(proactive.config({ minHours: 1 }, paused)).toMatchObject({ messagingEnabled: false, careEnabled: true });
  expect(proactive.config({ messagingEnabled: true }, paused).enabled).toBe(true);
  expect(() => proactive.config({ messagingEnabled: 'true' })).toThrow();
  expect(() => proactive.config({ minHours: 25 })).toThrow();
  expect(() => proactive.validateState({ ...proactive.state(), unanswered: -1 })).toThrow();
});

test('only newer synced user messages clear unanswered care and restart cooldown', () => {
  const now = Date.parse('2026-12-18T12:00:00+08:00');
  const service = createProactiveRuntime({ clock: () => now, random: () => 0, createId: () => 'owner',
    createController: () => new AbortController(), combineSignals: first => first });
  const data = { proactiveConfig: proactive.config({ enabled: true }),
    proactive: proactive.state({ unanswered: 1, lastChat: 0, lastDelivery: now - 60000 }) };
  const context = { store: { data }, cancel() {}, change: (update: (value: typeof data) => void) => update(data),
    proactiveService: () => service, proactiveGenerate: () => '', proactiveModelReady: () => true };
  service.noteSyncedUser(context, [{ role: 'user', time: now - 60100 }, { role: 'assistant', time: now }]);
  expect(data.proactive.unanswered).toBe(1);
  service.noteSyncedUser(context, [{ role: 'user', time: now + 1000 }]);
  expect(data.proactive).toMatchObject({ unanswered: 0, lastChat: now });
  expect(service.status(context).reason).toContain('冷却');
  data.proactiveConfig.minHours = 1;
  service.reschedule(context);
  expect(data.proactive.next).toBe(now + 3600000);
});

test('reminder runtime persists delivery state through the host bridge', async () => {
  const at = Date.parse('2026-12-18T01:30:00Z');
  const event = events.event({ title: '约定', when: '2026-12-18T09:30', generate: false }, {}, true, () => 'reminder-1');
  const data = { events: [event], occurrences: {}, outbox: [] as any[] };
  const delivered: any[] = [];
  let service: ReturnType<typeof createReminderRuntime>;
  const context: any = {
    store: { data, fatal: false },
    pendingJobs: new Set(),
    stopped: false,
    remindersManaged: true,
    reminderService: () => service,
    available: () => true,
    cancel: () => {},
    change: (mutate: (value: typeof data) => void) => mutate(data),
    view: () => data,
    deliver: async (input: any) => {
      delivered.push(input);
      return { status: 'presented' };
    },
  };
  service = createReminderRuntime({ createId: () => 'owner', createController: () => ({ signal: { aborted: false }, abort() {} }) });
  await service.tick(context, at);
  expect(delivered).toHaveLength(1);
  expect(data.occurrences).toMatchObject({ [`reminder-1:1:${at}`]: { delivered: true, delivery: 'done' } });
});
