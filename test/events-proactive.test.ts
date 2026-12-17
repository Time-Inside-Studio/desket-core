import { expect, test } from 'bun:test';
import * as events from '../src/important-events';
import * as proactive from '../src/proactive-config';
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
  expect(() => proactive.config({ minHours: 25 })).toThrow();
  expect(() => proactive.validateState({ ...proactive.state(), unanswered: -1 })).toThrow();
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
