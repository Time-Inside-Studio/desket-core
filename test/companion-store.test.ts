import { describe, expect, test } from 'bun:test';
import { forget, putMemory, type MemoryData } from '../src/companion-store';
import { applyExtraction, recordChat } from '../src/memory-runtime';

const ports = { hash: (value: string) => value, randomId: () => 'id', byteLength: (value: string) => new TextEncoder().encode(value).length };
const data = () => ({ memories: [], forgotten: [], pending: [], events: [], automaticMemory: true, memoryPaused: false, routes: { memory: { enabled: true } } }) as MemoryData & { pending: { id: string; text: string; time: number }[]; events: { enabled: boolean; memoryId?: string; title: string; when: string }[]; automaticMemory: boolean; memoryPaused: boolean; routes: { memory: { enabled: boolean } } };

describe('memory rules', () => {
  test('merges equivalent facts and remembers forgotten concepts', () => {
    const state = data();
    const memory = putMemory(state, { text: '喜欢喝咖啡', sources: ['chat'] }, ports, 1)!;
    expect(putMemory(state, { text: '爱喝拿铁', sources: ['manual'], pinned: true }, ports, 2)).toBe(memory);
    expect(memory).toMatchObject({ mentions: 1, pinned: true, sources: ['chat', 'manual'] });
    forget(state, memory.id, ports);
    expect(putMemory(state, { text: '爱喝拿铁' }, ports, 3)).toBeNull();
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
