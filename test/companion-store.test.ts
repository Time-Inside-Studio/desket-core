import { describe, expect, test } from 'bun:test';
import { forget, putMemory, type MemoryData } from '../src/companion-store';
import { visible, journal } from '../src/memory-recall';
import { portable, restore } from '../src/portable-profile';
import { applyExtraction, applyExtractionOutcome, backfillPendingRefs, extractionDue, extractionRows, localCommand, recordChat, recordChatWithOverflow } from '../src/memory-runtime';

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

test('MEM-04: risky candidate never mutates formal memory, never creates event, and review cannot masquerade as confirmed or evict formal items', () => {
  const origin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 1 };
  const validEvent = (ev: any, memoryId: string, sourceId?: string) => ({
    enabled: false,
    confirmed: false,
    memoryId,
    sourceId,
    title: ev.title,
    when: ev.when,
  });

  // 1. Existing formal memory + same-text risky candidate with event -> formal memory unchanged field-by-field, no event.
  const s1 = data();
  const formal = putMemory(s1, { text: '用户喜欢咖啡', origin, sources: ['old'], importance: 60 }, uniquePorts, 10)!;
  const snapshotBefore = structuredClone(formal);
  s1.pending = [{ id: 'risk1', text: '朋友说我喜欢咖啡', time: 20, origin }] as any;
  const r1 = applyExtractionOutcome(
    s1,
    {
      kind: 'complete',
      explicitEmpty: false,
      candidates: [{ sourceId: 'risk1', text: '用户喜欢咖啡', quote: '喜欢咖啡', review: true, event: { title: '咖啡节', when: '2026-10-01T09:00' } }],
      failedSources: [],
      unattributable: false,
    },
    structuredClone(s1.pending),
    false,
    uniquePorts,
    () => 99,
    validEvent,
    { verifyPending: true },
  );
  expect(s1.memories).toHaveLength(1);
  expect(s1.memories[0]).toEqual(snapshotBefore);
  expect(s1.events).toHaveLength(0);
  expect(r1.addedCount).toBe(0);
  expect(r1.updatedCount).toBe(0);

  // 2. Reverse: formal candidate hitting existing same-text review stays review and reports status=review (never saved).
  const s2 = data();
  const rev = putMemory(s2, { text: '用户喜欢咖啡', origin, sources: ['old-rev'], review: true }, uniquePorts, 10)!;
  expect(rev.review).toBe(true);
  s2.pending = [{ id: 'norm1', text: '我喜欢咖啡', time: 20, origin }] as any;
  const r2 = applyExtractionOutcome(
    s2,
    {
      kind: 'complete',
      explicitEmpty: false,
      candidates: [{ sourceId: 'norm1', text: '用户喜欢咖啡', quote: '喜欢咖啡' }],
      failedSources: [],
      unattributable: false,
    },
    structuredClone(s2.pending),
    false,
    uniquePorts,
    () => 30,
    validEvent,
    { verifyPending: true },
  );
  expect(r2.status).toBe('review');
  expect(r2.addedCount).toBe(0);
  expect(r2.updatedCount).toBe(0);
  expect(r2.reviewCount).toBe(1);
  expect(s2.memories).toHaveLength(1);
  expect(s2.memories[0].review).toBe(true);
  expect(s2.memories[0].confirmed).toBeUndefined();
  expect(visible(s2.memories, { id: 'A', timelineId: 't1', timelineOrder: 1, createdAt: 1 })).toEqual([]);

  // 3. Explicit + pinned cannot turn a review item into confirmed.
  const s3 = data();
  const explicitRev = putMemory(s3, { text: '用户花生过敏', origin, sources: ['exp'], explicit: true, pinned: true, review: true }, uniquePorts, 10)!;
  expect(explicitRev.review).toBe(true);
  expect(explicitRev.confirmed).toBeUndefined();
  expect(explicitRev.pinned).toBe(false);

  // 4. Duplicate review deduplicates only against review.
  const dupRev = putMemory(s3, { text: '用户花生过敏', origin, sources: ['exp2'], review: true }, uniquePorts, 20)!;
  expect(dupRev).toBe(explicitRev);
  expect(dupRev.review).toBe(true);
  expect(dupRev.sources).toEqual(['exp', 'exp2']);
  expect(s3.memories).toHaveLength(1);

  // 5. Capacity full: saving a review item must NOT evict any formal memory and throws without mutating list.
  const s4 = data();
  for (let i = 0; i < 1000; i++) {
    putMemory(s4, { text: '正式事项' + i, importance: 10 }, uniquePorts, i + 1);
  }
  const formalIds = s4.memories.map((m) => m.id);
  expect(() => putMemory(s4, { text: '待确认花生过敏', review: true }, uniquePorts, 2000)).toThrow(/容量/);
  expect(s4.memories).toHaveLength(1000);
  expect(s4.memories.map((m) => m.id)).toEqual(formalIds);
});

test('MEM-04: old message retry or legacy backfill cannot supersede newer value; reversed same-batch preserves input order', () => {
  const origin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 1 };
  const validEvent = (ev: any, memoryId: string, sourceId?: string) => ({
    enabled: false,
    confirmed: false,
    memoryId,
    sourceId,
    title: ev.title,
    when: ev.when,
  });

  // 1. "叫我小林" (t=100) failed -> "叫我小周" (t=200) active -> retry "叫我小林" (t=100) must not supersede 小周.
  const s1 = data();
  s1.pending = [{ id: 'n2', text: '叫我小周', time: 200, origin }] as any;
  applyExtractionOutcome(
    s1,
    { kind: 'complete', explicitEmpty: false, candidates: [{ sourceId: 'n2', text: '叫我小周', quote: '叫我小周' }], failedSources: [], unattributable: false },
    structuredClone(s1.pending),
    false,
    uniquePorts,
    () => 500,
    validEvent,
    { verifyPending: true },
  );
  s1.pending = [{ id: 'n1', text: '叫我小林', time: 100, origin }] as any;
  const retryOld = applyExtractionOutcome(
    s1,
    { kind: 'complete', explicitEmpty: false, candidates: [{ sourceId: 'n1', text: '叫我小林', quote: '叫我小林' }], failedSources: [], unattributable: false },
    structuredClone(s1.pending),
    false,
    uniquePorts,
    () => 600,
    validEvent,
    { verifyPending: true },
  );
  expect(retryOld.status).toBe('review');
  const lin = s1.memories.find((m) => m.text === '叫我小林')!;
  expect(lin.review).toBe(true);
  expect(lin.supersedes).toBeUndefined();
  expect(visible(s1.memories, { id: 'A', timelineId: 't1', timelineOrder: 1, createdAt: 1 }).map((m) => m.text)).toEqual(['叫我小周']);

  // 2. Legacy memory without sourceTime cannot be silently superseded by backfill.
  const s2 = data();
  putMemory(s2, { text: '叫我小周', origin, sources: ['legacy'] }, uniquePorts, 1000);
  s2.pending = [{ id: 'old-b', text: '叫我小林', time: 100, origin }] as any;
  applyExtractionOutcome(
    s2,
    { kind: 'complete', explicitEmpty: false, candidates: [{ sourceId: 'old-b', text: '叫我小林', quote: '叫我小林' }], failedSources: [], unattributable: false },
    structuredClone(s2.pending),
    false,
    uniquePorts,
    () => 2000,
    validEvent,
    { verifyPending: true },
  );
  expect(s2.memories.find((m) => m.text === '叫我小林')!.review).toBe(true);
  expect(s2.memories.find((m) => m.text === '叫我小林')!.supersedes).toBeUndefined();
  expect(visible(s2.memories, { id: 'A', timelineId: 't1', timelineOrder: 1, createdAt: 1 }).map((m) => m.text)).toEqual(['叫我小周']);

  // 3. Same batch two rows returned reversed: input order [小林, 小周] -> 小周 is the active address.
  const s3 = data();
  s3.pending = [
    { id: 'b1', text: '叫我小林', time: 100, origin },
    { id: 'b2', text: '叫我小周', time: 200, origin },
  ] as any;
  applyExtractionOutcome(
    s3,
    {
      kind: 'complete',
      explicitEmpty: false,
      candidates: [
        { sourceId: 'b2', text: '叫我小周', quote: '叫我小周' },
        { sourceId: 'b1', text: '叫我小林', quote: '叫我小林' },
      ],
      failedSources: [],
      unattributable: false,
    },
    structuredClone(s3.pending),
    false,
    uniquePorts,
    () => 300,
    validEvent,
    { verifyPending: true },
  );
  expect(visible(s3.memories, { id: 'A', timelineId: 't1', timelineOrder: 1, createdAt: 1 }).map((m) => m.text)).toEqual(['叫我小周']);
});

test('MEM-05: recordChatWithOverflow splits 59+3, 60+1, 61 batch atomically into pending and lightweight refs without copying text', () => {
  const origin = { sessionId: 's1', timelineId: 't1', timelineOrder: 1, startedAt: 100 };
  const canStoreRef = (row: { origin?: unknown }) => !!row.origin;

  // 59 + 3 -> 1 in pending (total 60), 2 in pendingRefs (no text property), uncollected 0, not paused.
  const s1 = data() as any;
  for (let i = 0; i < 59; i++) s1.pending.push({ id: 'p' + i, text: 'pad' + i, time: i + 1, origin });
  const r1 = recordChatWithOverflow(
    s1,
    { id: 'n3', text: 'n3', time: 103, origin },
    [],
    true,
    () => 200,
    [
      { id: 'n1', text: 'secret-1', time: 101, origin },
      { id: 'n2', text: 'secret-2', time: 102, origin },
      { id: 'n3', text: 'secret-3', time: 103, origin },
    ],
    { consentTarget: 'target-a', canStoreRef },
  );
  expect(r1).toEqual({ addedPending: 1, addedRefs: 2, uncollected: 0, overflowed: false, totalUnique: 3 });
  expect(s1.pending).toHaveLength(60);
  expect(s1.pendingRefs).toHaveLength(2);
  expect(s1.memoryPaused).toBe(false);
  expect('text' in s1.pendingRefs[0]).toBe(false);
  expect(s1.pendingRefs[0]).toEqual({ id: 'n2', time: 102, origin, consent: 'target-a' });

  // 60 + 1 -> existing refs force new row into pendingRefs preserving order.
  const r2 = recordChatWithOverflow(
    s1,
    { id: 'n4', text: 'secret-4', time: 104, origin },
    [],
    true,
    () => 201,
    [{ id: 'n4', text: 'secret-4', time: 104, origin }],
    { consentTarget: 'target-a', canStoreRef },
  );
  expect(r2).toEqual({ addedPending: 0, addedRefs: 1, uncollected: 0, overflowed: false, totalUnique: 1 });
  expect(s1.pendingRefs.map((ref: any) => ref.id)).toEqual(['n2', 'n3', 'n4']);

  // Single batch of 61 on empty queue -> 60 pending + 1 ref, uncollected 0.
  const s2 = data() as any;
  const big = Array.from({ length: 61 }, (_, i) => ({ id: 'b' + i, text: 'msg' + i, time: i + 1, origin }));
  const r3 = recordChatWithOverflow(s2, big[60], [], true, () => 300, big, { consentTarget: 'target-a', canStoreRef });
  expect(r3).toEqual({ addedPending: 60, addedRefs: 1, uncollected: 0, overflowed: false, totalUnique: 61 });
  expect(s2.pending).toHaveLength(60);
  expect(s2.pendingRefs.map((ref: any) => ref.id)).toEqual(['b60']);

  // Existing ref precedes new rows even when pending has spare slots.
  s2.pending.splice(0, 2); // 58 pending, 1 existing ref ('b60')
  const r4 = recordChatWithOverflow(
    s2,
    { id: 'after', text: 'after', time: 99, origin },
    [],
    true,
    () => 301,
    [{ id: 'after', text: 'after', time: 99, origin }],
    { consentTarget: 'target-a', canStoreRef },
  );
  expect(r4).toEqual({ addedPending: 0, addedRefs: 1, uncollected: 0, overflowed: false, totalUnique: 1 });
  expect(s2.pending).toHaveLength(58);
  expect(s2.pendingRefs.map((ref: any) => ref.id)).toEqual(['b60', 'after']);

  // Overflow past 60 refs -> whole batch rejected with ZERO partial enqueue and explicit uncollected count.
  const s3 = data() as any;
  s3.pending = Array.from({ length: 60 }, (_, i) => ({ id: 'p' + i, text: 't', time: i + 1, origin }));
  s3.pendingRefs = Array.from({ length: 59 }, (_, i) => ({ id: 'r' + i, time: i + 1, origin, consent: 'target-a' }));
  const r5 = recordChatWithOverflow(
    s3,
    { id: 'x2', text: 'x2', time: 202, origin },
    [],
    true,
    () => 400,
    [
      { id: 'x1', text: 'x1', time: 201, origin },
      { id: 'x2', text: 'x2', time: 202, origin },
    ],
    { consentTarget: 'target-a', canStoreRef },
  );
  expect(r5).toEqual({ addedPending: 0, addedRefs: 0, uncollected: 2, overflowed: true, totalUnique: 2 });
  expect(s3.pendingRefs).toHaveLength(59);
  expect(s3.pendingUncollected).toBe(2);
  expect(s3.memoryPaused).toBe(false);
});

test('MEM-05: backfillPendingRefs verifies exact source, skips bad refs without blocking others, and deduplicates', () => {
  const origin = { sessionId: 's1', timelineId: 't1', timelineOrder: 1, startedAt: 100 };
  const s = data() as any;
  s.memoryConsent = 'target-a';
  s.pending = Array.from({ length: 57 }, (_, i) => ({ id: 'p' + i, text: 'ok', time: i + 1, origin }));
  s.pendingRefs = [
    { id: 'missing', time: 10, origin, consent: 'target-a' },
    { id: 'dup', time: 20, origin, consent: 'target-a' },
    { id: 'replaced', time: 30, origin, consent: 'target-a' },
    { id: 'good', time: 40, origin, consent: 'target-a' },
    { id: 'wrong-consent', time: 50, origin, consent: 'target-old' },
  ];
  const res = backfillPendingRefs(
    s,
    {
      consentTarget: 'target-a',
      readSources: () => ({
        sessions: { s1: { id: 's1', timelineId: 't1', timelineOrder: 1, createdAt: 100, memoryPolicy: 'timeline' } },
        rowsBySession: {
          s1: [
            { id: 'dup', role: 'user', message: { id: 'dup', role: 'user', text: 'a', time: 20 }, contextText: 'a' },
            { id: 'dup', role: 'user', message: { id: 'dup', role: 'user', text: 'b', time: 20 }, contextText: 'b' },
            { id: 'replaced', role: 'user', message: { id: 'replaced', role: 'user', text: 'real', time: 30 }, contextText: 'replaced' },
            { id: 'good', role: 'user', message: { id: 'good', role: 'user', text: '真实消息', time: 40 }, contextText: '真实消息' },
            { id: 'wrong-consent', role: 'user', message: { id: 'wrong-consent', role: 'user', text: '旧授权', time: 50 }, contextText: '旧授权' },
          ],
        },
      }),
    },
  );
  expect(res.restored).toBe(1);
  expect(res.flagged).toBe(4);
  expect(s.pending.at(-1)).toEqual({ id: 'good', text: '真实消息', time: 40, origin });
  expect(s.pendingRefs.map((r: any) => [r.id, r.issue])).toEqual([
    ['missing', 'missing'],
    ['dup', 'invalid-source'],
    ['replaced', 'invalid-source'],
    ['wrong-consent', 'invalid-source'],
  ]);
});

test('MEM-05: forget and portable restore remove matching pendingRefs without touching other sessions', () => {
  const originA = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const originB = { sessionId: 'B', timelineId: 't1', timelineOrder: 2, startedAt: 20 };
  const s = data() as any;
  s.deletedIds = [];
  s.pendingRefs = [
    { id: 'dup', time: 1, origin: originA, consent: 't' },
    { id: 'dup', time: 2, origin: originB, consent: 't' },
  ];
  const mA = putMemory(s, { text: 'A记忆', origin: originA, sources: ['dup'] }, uniquePorts, 1)!;
  forget(s, mA.id, uniquePorts);
  expect(s.pendingRefs.map((r: any) => r.origin.sessionId)).toEqual(['B']);

  // Portable restore deleting B's memory also removes B's pendingRef and never exports pendingRefs.
  const s2 = data() as any;
  s2.deletedIds = [];
  s2.pendingRefs = [
    { id: 'dup', time: 1, origin: originA, consent: 't' },
    { id: 'dup', time: 2, origin: originB, consent: 't' },
  ];
  const mB = putMemory(s2, { text: 'B记忆', origin: originB, sources: ['dup'] }, uniquePorts, 2)!;
  const exported = portable('memories', { rows: s2.memories, deletedIds: [mB.id] });
  expect('pendingRefs' in exported).toBe(false);
  restore('memories', { rows: [], deletedIds: [mB.id] }, s2, ports.hash);
  expect(s2.pendingRefs.map((r: any) => r.origin.sessionId)).toEqual(['A']);
});

test('MEM-06: putMemory merges paired sources atomically up to 12 and never inserts oversized new candidates', () => {
  const origin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 1 };
  const s1 = data();
  const initial = Array.from({ length: 11 }, (_, i) => 'src_' + i);
  const existing = putMemory(s1, { text: '约定一起看海', kind: 'relationship', origin, sources: initial }, ports, 10)!;
  expect(existing.sources).toHaveLength(11);

  // Adding a 2-source pair would exceed 12 -> keep original 11 intact (no half-pair truncation).
  const mergedSkip = putMemory(
    s1,
    { text: '约定一起看海', kind: 'relationship', origin, sources: ['u_pair_1', 'a_pair_1'], atomicSources: true } as any,
    ports,
    20,
  );
  expect(mergedSkip).toBe(existing);
  expect(existing.sources).toEqual(initial);

  // Existing with 10 sources + 2-source pair -> fits exactly 12 atomically.
  const s2 = data();
  const ten = Array.from({ length: 10 }, (_, i) => 'src_' + i);
  const existing10 = putMemory(s2, { text: '约定一起看海', kind: 'relationship', origin, sources: ten }, ports, 10)!;
  putMemory(
    s2,
    { text: '约定一起看海', kind: 'relationship', origin, sources: ['u_pair_2', 'a_pair_2'], atomicSources: true } as any,
    ports,
    20,
  );
  expect(existing10.sources).toEqual([...ten, 'u_pair_2', 'a_pair_2']);

  // Brand-new candidate with >12 atomic sources -> not auto-inserted.
  const s3 = data();
  const tooMany = Array.from({ length: 13 }, (_, i) => 'e_' + i);
  const skipped = putMemory(
    s3,
    { text: '超大证据约定', kind: 'relationship', origin, sources: tooMany, atomicSources: true } as any,
    ports,
    30,
  );
  expect(skipped).toBeNull();
  expect(s3.memories).toHaveLength(0);
});

test('MEM-06: recordChatWithOverflow and backfillPendingRefs preserve contextRefs only while context consent matches target', () => {
  const origin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 1 };
  const s = data() as any;
  s.memoryConsent = 't1';
  s.memoryContextConsent = 't1';
  const row = {
    id: 'u1',
    text: '好啊，我答应你',
    time: 20,
    origin,
    contextConsent: 't1',
    contextRefs: [{ id: 'a1', time: 10, sequence: 1 }],
  };
  recordChatWithOverflow(s, row, [], true, () => 20, [row], { consentTarget: 't1', contextTarget: 't1', canStoreRef: () => true } as any);
  expect(s.pending[0].contextRefs).toEqual([{ id: 'a1', time: 10, sequence: 1 }]);
  expect(s.pending[0].contextConsent).toBe('t1');

  // Row with mismatched consent does NOT attach contextRefs.
  const oldRow = {
    id: 'u2',
    text: '行',
    time: 21,
    origin,
    contextConsent: 'old-target',
    contextRefs: [{ id: 'a0', time: 5, sequence: 1 }],
  };
  recordChatWithOverflow(s, oldRow, [], true, () => 21, [oldRow], { consentTarget: 't1', contextTarget: 't1', canStoreRef: () => true } as any);
  expect(s.pending[1].contextRefs).toBeUndefined();
  expect(s.pending[1].contextConsent).toBeUndefined();

  // Backfill keeps valid contextRefs only if contextConsent still active; strips otherwise.
  s.pending = [];
  s.pendingRefs = [
    { id: 'u3', time: 30, origin, consent: 't1', contextConsent: 't1', contextRefs: [{ id: 'a3', time: 25, sequence: 1 }] },
    { id: 'u4', time: 31, origin, consent: 't1', contextConsent: 'revoked', contextRefs: [{ id: 'a4', time: 26, sequence: 1 }] },
  ];
  backfillPendingRefs(s, {
    consentTarget: 't1',
    readSources: () => ({
      sessions: { A: { id: 'A', timelineId: 't1', timelineOrder: 1, createdAt: 1, memoryPolicy: 'timeline' } },
      rowsBySession: {
        A: [
          { id: 'u3', role: 'user', message: { id: 'u3', role: 'user', text: '好啊', time: 30 }, contextText: '好啊' },
          { id: 'u4', role: 'user', message: { id: 'u4', role: 'user', text: '嗯嗯', time: 31 }, contextText: '嗯嗯' },
        ],
      },
    }),
  });
  expect(s.pending.find((r: any) => r.id === 'u3').contextRefs).toEqual([{ id: 'a3', time: 25, sequence: 1 }]);
  expect(s.pending.find((r: any) => r.id === 'u4').contextRefs).toBeUndefined();
});
