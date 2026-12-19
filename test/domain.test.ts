import { expect, test } from 'bun:test';
import { createSessionRules, MAX_SESSIONS, modelPrompts, decodePacket, HEAD_START, BODY_START, END_MARKER } from '../src';

test('session rules use injected identity and time while preserving the previous snapshot', () => {
  let time = 10;
  const rules = createSessionRules({ now: () => time++, newId: () => 'portable' });
  const session = rules.create(1, { memoryPolicy: 'isolated', timelineOrder: 4.2 });
  expect(session).toMatchObject({ id: 'portable', title: '会话 2', createdAt: 10, timelineOrder: 4, memoryPolicy: 'isolated' });
  const appended = rules.append(session, [{ role: 'user', text: ' 晚安\0朋友\n' }]);
  expect(appended).toMatchObject({ title: '晚安 朋友', automaticTitle: null, updatedAt: 11, messageCount: 1 });
  expect(session.messageCount).toBe(0);
  expect(rules.update(appended, { pinned: true, summary: '好'.repeat(3000) }).summary).toHaveLength(2000);
  expect(appended.pinned).toBe(false);
  const greeting = rules.append(session, [{ role: 'assistant', text: '下午好' }]);
  expect(rules.append(greeting, [{ role: 'user', text: '喝杯茶吧' }])).toMatchObject({ title: '喝杯茶吧', automaticTitle: null });
  expect(() => rules.create(MAX_SESSIONS)).toThrow();
});

test('packet output preserves UTF-16 offsets for expression and outfit cues', () => {
  const content = `${HEAD_START}{"mood":"neutral"}${BODY_START}🌙[m:happy][a:0]晚安${END_MARKER}`;
  const packet = decodePacket(content);
  expect(packet?.presentation).toEqual([
    { start: 0, end: 2, emotion: 'neutral' },
    { start: 2, end: 4, emotion: 'happy' },
  ]);
  expect(packet?.appearanceOffset).toBe(2);
  expect(modelPrompts.compose('dialogue', ' 轻声 ', '固定规则')).toContain('轻声\n\n' + modelPrompts.boundary + '\n固定规则');
});
