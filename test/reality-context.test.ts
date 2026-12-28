import { expect, test } from 'bun:test';
import { instruction, prepare } from '../src/reality-context';
import { config } from '../src/proactive-config';

const now = Date.parse('2026-12-17T17:45:00Z');
const snapshot = { generatedAt: now, timezone: 'Asia/Shanghai', offsetMinutes: 480 };

test('daily context filters private fields, handles day boundaries and expires', () => {
  const data = { ...snapshot, latitude: 45, city: '虚构市',
    weather: { temperatureC: 9, code: 63, observedAt: now, longitude: 88 },
    calendar: { title: '下周\n排练', start: now + 60000, notes: 'private' } };
  const context = prepare(data, now);
  const prompt = instruction(context, now);
  expect(prompt).toContain('2026-12-18T01:45');
  expect(prompt).toContain('星期五');
  expect(prompt).toContain('下周 排练');
  expect(prompt).toContain('雨');
  expect(JSON.stringify(context)).not.toMatch(/latitude|longitude|private/);
  expect(instruction(context, now + 301000)).toBe('');
  expect(prepare({ ...data, generatedAt: now - 1, weather: { ...data.weather, observedAt: now - 3600001 },
    calendar: { ...data.calendar, start: now - 1 } }, now)).toEqual({ ...snapshot, generatedAt: now - 1, city: '虚构市' });
});

test('reality is opt-in, selects the next confirmed important event and preserves settings across updates', () => {
  const initial = config({ enabled: true });
  expect(initial.reality.enabled).toBe(false);
  const saved = config({ reality: { ...initial.reality, enabled: true, city: ' 城市 ' } }, initial);
  expect(config({ minHours: 1 }, saved).reality).toMatchObject({ enabled: true, city: '城市', care: false });
  const annual = { title: '周年', when: '2020-12-18T10:00', confirmed: true, enabled: true, annual: true };
  const events = [{ ...annual, when: '2026-12-20T13:00' }, { ...annual, when: '2026-12-18T02:00', confirmed: false },
    { ...annual, when: '2026-12-18T03:00', enabled: false }, annual];
  expect(prepare(snapshot, now, events)?.importantEvent).toBeUndefined();
  expect(prepare({ ...snapshot, important: true }, now, events)?.importantEvent).toEqual({
    title: '周年', start: Date.parse('2026-12-18T02:00:00Z'),
  });
});
