import { describe, expect, test } from 'bun:test';
import { forget, putMemory, type MemoryData } from '../src/companion-store';
import { visible, journal } from '../src/memory-recall';
import { portable, restore } from '../src/portable-profile';
import { applyExtraction, localCommand, recordChat } from '../src/memory-runtime';

const ports = { hash: (value: string) => value, randomId: () => 'id', byteLength: (value: string) => new TextEncoder().encode(value).length };
const data = () => ({ memories: [], forgotten: [], pending: [], events: [], automaticMemory: true, memoryPaused: false, routes: { memory: { enabled: true } } }) as MemoryData & { pending: { id: string; text: string; time: number }[]; events: { enabled: boolean; memoryId?: string; title: string; when: string }[]; automaticMemory: boolean; memoryPaused: boolean; routes: { memory: { enabled: boolean } } };

describe('memory rules', () => {
  test('merges equivalent facts and remembers forgotten concepts', () => {
    const state = data();
    const memory = putMemory(state, { text: '喜欢喝咖啡', sources: ['chat'] }, ports, 1)!;
    expect(putMemory(state, { text: '爱喝咖啡', sources: ['manual'], pinned: true }, ports, 2)).toBe(memory);
    expect(memory).toMatchObject({ mentions: 1, pinned: true, sources: ['chat', 'manual'] });
    forget(state, memory.id, ports);
    expect(putMemory(state, { text: '爱喝咖啡' }, ports, 3)).toBeNull();
  });

  test('records chat and applies extracted memories and unique events', () => {
    const state = data(), user = { id: 'chat', text: '喜欢喝咖啡', time: 1 };
    recordChat(state, user, [], true, () => 1);
    const makeEvent = (_event: unknown, memoryId: string) => ({ enabled: true, memoryId, title: '纪念日', when: '2026-01-01' });
    applyExtraction(state, [{ text: user.text, sourceId: user.id, event: {} }, { text: '爱喝拿铁', event: {} }], [user], false, ports, () => 2, makeEvent);
    expect(state.pending).toEqual([]);
    expect(state.memories).toHaveLength(1);
    expect(state.events).toHaveLength(1);
  });
});

const session = { id: 'first', memoryPolicy: 'timeline', timelineId: 'main', timelineOrder: 2, createdAt: 100 };
const uniquePorts = { ...ports, randomId: () => crypto.randomUUID() };
const makeEvent = () => ({ enabled: false, title: '纪念日', when: '2026-01-01' });

test('review stays local across sync and aged observations move to history', () => {
  const state = data();
  const source = { id: 'chat', text: '花生过敏', time: 1 };
  applyExtraction(state, [{ text: source.text, sourceId: source.id }], [source], true, uniquePorts, () => 2, makeEvent);
  expect(visible(state.memories)).toEqual([]);
  expect(portable('memories', { rows: state.memories }).rows).toEqual([]);
  restore('memories', { rows: [] }, state, ports.hash);
  expect(journal(state.memories, '', 0, 3, 'review').total).toBe(1);
  const mood = putMemory(state, { text: '心情难过' }, uniquePorts, 3)!;
  expect(visible(state.memories, session, mood.expiresAt! - 1)).toEqual([mood]);
  expect(journal(state.memories, '', 0, mood.expiresAt, 'history').rows[0].id).toBe(mood.id);
});

test('undo restores the prior value while deletion keeps old facts in history', () => {
  for (const undo of [true, false]) {
    const state = data();
    for (const text of ['叫我小树', '叫我阿树']) {
      const source = { id: text, text, time: 1 };
      applyExtraction(state, [{ text, sourceId: source.id }], [source], false, uniquePorts, () => 2, makeEvent);
    }
    const [old, current] = state.memories;
    expect(visible(state.memories)).toEqual([current]);
    forget(state, current.id, ports, undo);
    expect(visible(state.memories)).toEqual(undo ? [old] : []);
  }
});

test('local commands respect scope, avoid duplicate undo and support localized prefixes', () => {
  const state = data();
  const submit = (text: string) => localCommand(state, { id: text, text, time: 101 }, session, uniquePorts);
  expect(submit('記住：我喜欢喝咖啡')?.id).toBeTruthy();
  expect(submit('Remember: 我喜欢喝咖啡')?.id).toBeUndefined();
  expect(visible(state.memories, { ...session, id: 'early', timelineOrder: 1 })).toEqual([]);
  expect(visible(state.memories, { ...session, id: 'other', timelineId: 'other' })).toEqual([]);
  expect(visible(state.memories, { ...session, memoryPolicy: 'isolated' })).toEqual([]);
  expect(submit('Forget: 我喜欢喝咖啡')?.message).toContain('忘记');
  expect(state.memories).toEqual([]);
});

test('a later correction follows its timeline and keeps the earlier point of view', () => {
  const state = data();
  const later = { ...session, id: 'later', timelineOrder: 3, createdAt: 110 };
  localCommand(state, { id: 'a', time: 105, text: '记住：叫我小树' }, session, uniquePorts);
  localCommand(state, { id: 'b', time: 120, text: '记住：叫我阿树' }, later, uniquePorts);
  expect(visible(state.memories, later).map(row => row.text)).toEqual(['叫我阿树']);
  expect(visible(state.memories, session).map(row => row.text)).toEqual(['叫我小树']);
});
