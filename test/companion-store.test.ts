import { describe, expect, test } from 'bun:test';
import { forget, putMemory, type MemoryData } from '../src/companion-store';
import { visible, journal } from '../src/memory-recall';
import { portable, restore } from '../src/portable-profile';
import { applyExtraction, applyExtractionOutcome, extractionDue, extractionRows, localCommand, recordChat } from '../src/memory-runtime';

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

test('recordChat enqueues an optional batch in order, deduplicates by source, updates mentions once, and rejects partial overflow', () => {
  const state = data();
  const origin = { sessionId: 's1', timelineId: 't1', timelineOrder: 1, startedAt: 100 };
  const memory = putMemory(state, { text: '港口有猫', sources: ['seed'] }, uniquePorts, 1)!;
  const beforeMentions = memory.mentions;
  const batch = [
    { id: 'm1', text: '港口捡猫', time: 10, origin },
    { id: 'm2', text: '白色的', time: 20, origin },
    { id: 'm2', text: '白色的重复', time: 21, origin },
    { id: 'm3', text: '叫雪球', time: 30, origin },
  ];
  const added = recordChat(state, batch[3], [memory.id], true, () => 99, batch);
  expect(added).toBe(3);
  expect(memory.mentions).toBe(beforeMentions + 1);
  expect(memory.lastRecalledAt).toBe(99);
  expect(state.pending).toEqual([batch[0], batch[1], batch[3]]);

  // Same IDs in another session/timeline remain distinct, same source is skipped.
  const otherOrigin = { sessionId: 's2', timelineId: 't1', timelineOrder: 2, startedAt: 200 };
  const addedAgain = recordChat(state, batch[0], [memory.id], true, () => 100, [
    batch[0],
    { id: 'm1', text: '另一会话同ID', time: 40, origin: otherOrigin },
  ]);
  expect(addedAgain).toBe(1);
  expect(state.pending).toHaveLength(4);
  expect(state.pending[3]).toEqual({ id: 'm1', text: '另一会话同ID', time: 40, origin: otherOrigin });

  // Explicit empty batch updates mentions only and does not enqueue user.
  expect(recordChat(state, { id: 'm4', text: '不该入队', time: 50, origin }, [memory.id], true, () => 101, [])).toBe(0);
  expect(state.pending).toHaveLength(4);

  // Capacity overflow pauses without partial commit.
  while (state.pending.length < 59) {
    state.pending.push({ id: 'pad-' + state.pending.length, text: 'pad', time: 50 });
  }
  const overflow = recordChat(state, { id: 'o2', text: 'overflow-2', time: 61, origin }, [], true, () => 102, [
    { id: 'o1', text: 'overflow-1', time: 60, origin },
    { id: 'o2', text: 'overflow-2', time: 61, origin },
  ]);
  expect(overflow).toBe(0);
  expect(state.memoryPaused).toBe(true);
  expect(state.pending).toHaveLength(59);
});

test('applyExtractionOutcome enforces decision table, row order, dedup, event cap and issue isolation', () => {
  const originA = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 1 };
  const originB = { sessionId: 'B', timelineId: 't1', timelineOrder: 2, startedAt: 2 };
  const validEvent = (ev: any, memoryId: string, sourceId?: string) => {
    if (!ev || typeof ev !== 'object' || typeof ev.title !== 'string' || !ev.when || ev.when === 'bad') {
      throw new Error('invalid event');
    }
    return { enabled: false, confirmed: false, memoryId, sourceId, title: ev.title, when: ev.when };
  };

  // Unattributable -> zero write, zero dequeue, marks batch rows with finite reason.
  const s1 = data();
  s1.pending = [
    { id: 'a1', text: '喜欢温水', time: 1, origin: originA },
    { id: 'a2', text: '喜欢散步', time: 2, origin: originA },
  ] as any;
  const r1 = applyExtractionOutcome(
    s1,
    { kind: 'unattributable', explicitEmpty: false, candidates: [], failedSources: [], unattributable: true, unattributableReason: 'invalid-source' },
    structuredClone(s1.pending),
    false,
    uniquePorts,
    () => 10,
    validEvent,
    { verifyPending: true },
  );
  expect(r1.status).toBe('unattributable');
  expect(s1.memories).toHaveLength(0);
  expect(s1.pending.map((row: any) => row.issue)).toEqual(['invalid-source', 'invalid-source']);

  // Invalid-all -> keeps whole batch including unmentioned row and marks them.
  const s2 = data();
  s2.pending = [
    { id: 'a1', text: '喜欢温水', time: 1, origin: originA },
    { id: 'a2', text: '未提及', time: 2, origin: originA },
  ] as any;
  const r2 = applyExtractionOutcome(
    s2,
    { kind: 'invalid-all', explicitEmpty: false, candidates: [], failedSources: [{ sourceId: 'a1', reason: 'invalid-quote' }], unattributable: false },
    structuredClone(s2.pending),
    false,
    uniquePorts,
    () => 10,
    validEvent,
    { verifyPending: true },
  );
  expect(r2.status).toBe('invalid-all');
  expect(s2.pending).toHaveLength(2);
  expect(s2.pending.map((row: any) => row.issue)).toEqual(['invalid-quote', 'invalid-quote']);

  // Partial: A and C valid (returned reversed), B bad, D unmentioned -> commits A then C, completes D, keeps B flagged.
  // Duplicate candidate for A does not double-increment mentions.
  const s3 = data();
  s3.pending = [
    { id: 'a', text: '喜欢温水', time: 1, origin: originA },
    { id: 'b', text: '坏事件', time: 2, origin: originA },
    { id: 'c', text: '喜欢红茶', time: 3, origin: originA },
    { id: 'd', text: '闲聊', time: 4, origin: originA },
  ] as any;
  const r3 = applyExtractionOutcome(
    s3,
    {
      kind: 'partial',
      explicitEmpty: false,
      candidates: [
        { sourceId: 'c', text: '喜欢红茶', quote: '喜欢红茶' },
        { sourceId: 'a', text: '喜欢温水', quote: '喜欢温水' },
        { sourceId: 'a', text: '喜欢温水', quote: '喜欢温水' },
      ],
      failedSources: [{ sourceId: 'b', reason: 'invalid-event' }],
      unattributable: false,
    },
    structuredClone(s3.pending),
    false,
    uniquePorts,
    () => 10,
    validEvent,
    { verifyPending: true },
  );
  expect(r3.status).toBe('partial');
  expect(s3.memories.map((m) => m.text)).toEqual(['喜欢温水', '喜欢红茶']);
  expect(s3.memories[0].mentions).toBe(0);
  expect(s3.pending.map((row: any) => [row.id, row.issue])).toEqual([['b', 'invalid-event']]);

  // Auto extraction skips flagged issue rows and does not block session B.
  for (let i = 0; i < 6; i++) s3.pending.push({ id: 'b' + i, text: 'B' + i, time: 10 + i, origin: originB } as any);
  expect(extractionDue(s3)).toBe(true);
  expect(extractionRows(s3, undefined, undefined, () => '', () => 99, true, 'normal').map((r) => r.id)).toEqual([
    'b0', 'b1', 'b2', 'b3', 'b4', 'b5',
  ]);
  expect(extractionRows(s3, undefined, undefined, () => '', () => 99, true, 'issue').map((r) => r.id)).toEqual(['b']);

  // Event at 200 cap keeps main memory and reports dropped event count.
  const s4 = data();
  s4.events = Array.from({ length: 200 }, (_, i) => ({ enabled: false, title: 'e' + i, when: '2026-01-01T09:00' }));
  s4.pending = [{ id: 'ev', text: '我的生日是11月1日', time: 1, origin: originA }] as any;
  const r4 = applyExtractionOutcome(
    s4,
    {
      kind: 'complete',
      explicitEmpty: false,
      candidates: [{ sourceId: 'ev', text: '生日11月1日', quote: '生日是11月1日', event: { title: '生日', when: '2026-11-01T09:00' } }],
      failedSources: [],
      unattributable: false,
    },
    structuredClone(s4.pending),
    false,
    uniquePorts,
    () => 10,
    validEvent,
    { verifyPending: true },
  );
  expect(r4.status).toBe('saved');
  expect(r4.eventDroppedLimitCount).toBe(1);
  expect(s4.memories).toHaveLength(1);
  expect(s4.pending).toHaveLength(0);

  // Forgotten marker block counts as processed (blocked-forgotten), not added.
  const s5 = data();
  s5.forgotten.push('喜欢咖啡');
  s5.pending = [{ id: 'fg', text: '喜欢咖啡', time: 1, origin: originA }] as any;
  const r5 = applyExtractionOutcome(
    s5,
    {
      kind: 'complete',
      explicitEmpty: false,
      candidates: [{ sourceId: 'fg', text: '喜欢咖啡', quote: '喜欢咖啡' }],
      failedSources: [],
      unattributable: false,
    },
    structuredClone(s5.pending),
    false,
    uniquePorts,
    () => 10,
    validEvent,
    { verifyPending: true },
  );
  expect(r5.status).toBe('blocked-forgotten');
  expect(r5.blockedCount).toBe(1);
  expect(r5.addedCount).toBe(0);
  expect(s5.memories).toHaveLength(0);
  expect(s5.pending).toHaveLength(0);
});
