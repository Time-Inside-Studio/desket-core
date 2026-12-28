import { expect, test } from 'bun:test';
import { forget, putMemory, type MemoryOrigin } from '../src/companion-store';
import { applyExtraction, clearSession, localCommand, memoryCommand, issueBatchSummary } from '../src/memory-runtime';

function fixture() {
  const data = { memories: [], forgotten: [], pending: [{ id: 'p', text: '待整理', time: 1 }], events: [], automaticMemory: true, memoryPaused: false, routes: { memory: { enabled: true, provider: 'chat', baseUrl: 'https://example.test' } } };
  const context = { store: { data, revision: 1, explain: async () => ({ items: [] }) }, memoryEpoch: 1, memoryContext: 'context', roleId: 'role', jobs: new Map(), secrets: { get: () => 'old', set: () => {} }, moodRoutes: { listModels: async () => [], extract: async () => [] }, cancel: () => {}, change: (callback: (value: typeof data) => void) => callback(data), view: () => data, job: async (_role: string, run: (signal: unknown) => Promise<unknown>) => run({}) };
  const ports = { owner: 'owner', assert: () => {}, live: () => true, track: <Result>(run: () => Promise<Result>) => run(), extract: async () => {}, prepare: (_input: unknown, current: typeof data.routes.memory, key: string) => ({ config: current, key }), anySignal: (signal: unknown) => signal, memory: { hash: (text: string) => text, randomId: () => 'id', byteLength: (text: string) => new TextEncoder().encode(text).length }, now: () => 5 };
  return { context, ports, data };
}

test('memory commands save, update, forget and preserve unrelated pending', async () => {
  const { context, ports, data } = fixture();
  await memoryCommand(context, 'memory:save', { text: '喜欢咖啡' }, ports);
  expect(data.memories).toHaveLength(1);
  await memoryCommand(context, 'memory:save', { id: 'id', text: '喜欢拿铁' }, ports);
  expect(data.forgotten).toContain('喜欢咖啡');
  await memoryCommand(context, 'memory:delete', { id: 'id' }, ports);
  expect(data.memories).toHaveLength(0);
  expect(data.pending).toHaveLength(1);
  expect(data.forgotten).toContain('喜欢拿铁');
});

test('preview rejects stale revisions and settings clear pending', async () => {
  const { context, ports, data } = fixture();
  context.store.explain = async () => { context.store.revision++; return { items: [] }; };
  await expect(memoryCommand(context, 'memory:preview', { query: '咖啡', memoryOwner: 'owner', memoryContext: 'context', revision: 1 }, ports)).rejects.toThrow('记忆或角色已改变');
  await memoryCommand(context, 'memory:settings', { enabled: false }, ports);
  expect(data.automaticMemory).toBe(false);
  expect(data.pending).toEqual([]);
});

test('memory:retry rejects reentrancy, stale frozen snapshot and unauthorized calls without clearing pause', async () => {
  const { context, ports, data } = fixture();
  let extractCalls = 0;
  ports.extract = async () => { extractCalls++; };
  data.memoryPaused = true;

  context.jobs.set('memory', {});
  await expect(memoryCommand(context, 'memory:retry', {}, ports)).rejects.toThrow('正在进行');
  expect(data.memoryPaused).toBe(true);
  expect(extractCalls).toBe(0);
  context.jobs.clear();

  await expect(
    memoryCommand(context, 'memory:retry', { memoryOwner: 'old', memoryContext: 'context', revision: 1 }, ports),
  ).rejects.toThrow('入口已改变');
  await expect(
    memoryCommand(context, 'memory:retry', { memoryOwner: 'owner', memoryContext: 'old', revision: 1 }, ports),
  ).rejects.toThrow('已改变');
  await expect(
    memoryCommand(context, 'memory:retry', { memoryOwner: 'owner', memoryContext: 'context', revision: 99 }, ports),
  ).rejects.toThrow('已改变');
  expect(data.memoryPaused).toBe(true);
  expect(extractCalls).toBe(0);

  await expect(
    memoryCommand(context, 'memory:retry', {}, { ...ports, consentTarget: 'target-a' }),
  ).rejects.toThrow('允许在线整理');
  expect(data.memoryPaused).toBe(true);
  expect(extractCalls).toBe(0);

  data.routes.memory.enabled = false;
  await expect(
    memoryCommand(context, 'memory:retry', {}, { ...ports, consentTarget: '' }),
  ).rejects.toThrow('启用记忆模型');
  expect(data.memoryPaused).toBe(true);
  expect(extractCalls).toBe(0);

  data.routes.memory.enabled = true;
  data.pending = [];
  data.memoryPaused = false;
  await memoryCommand(context, 'memory:retry', { memoryOwner: 'owner', memoryContext: 'context', revision: 1 }, ports);
  expect(extractCalls).toBe(0);
});

test('clearSession and forget match session origin before bare ID fallback for legacy rows', () => {
  const originA: MemoryOrigin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const originB: MemoryOrigin = { sessionId: 'B', timelineId: 't1', timelineOrder: 2, startedAt: 20 };
  const makePorts = () => {
    let seq = 0;
    return {
      hash: (text: string) => text,
      randomId: () => 'm' + ++seq,
      byteLength: (text: string) => new TextEncoder().encode(text).length,
    };
  };
  const makeState = () => {
    const p = makePorts();
    const state = {
      memories: [] as any[],
      forgotten: [] as string[],
      pending: [
        { id: 'dup', text: 'A消息', time: 1, origin: originA },
        { id: 'dup', text: 'B消息', time: 2, origin: originB },
        { id: 'dup', text: '旧无来源', time: 3 },
        { id: 'legacy-only', text: '旧唯一', time: 4 },
      ] as any[],
      events: [] as any[],
      deletedIds: [] as string[],
    };
    putMemory(state, { text: 'A的记忆', origin: originA, sources: ['dup'] }, p, 1);
    putMemory(state, { text: 'B的记忆', origin: originB, sources: ['dup'] }, p, 2);
    putMemory(state, { text: '旧无来源记忆', sources: ['legacy-only'] }, p, 3);
    return { state, p };
  };

  // Preserve saved memories: removes A pending + legacy matching ID, keeps B pending and all memories.
  const keepSaved = makeState();
  clearSession(keepSaved.state, 'A', ['dup'], false, keepSaved.p);
  expect(keepSaved.state.pending.map((row) => [row.id, row.origin?.sessionId])).toEqual([
    ['dup', 'B'],
    ['legacy-only', undefined],
  ]);
  expect(keepSaved.state.memories.map((row) => row.text)).toEqual(['A的记忆', 'B的记忆', '旧无来源记忆']);

  // Also forget saved memories: removes A and matching legacy memories/pending, preserves B pending and memory.
  const forgetSaved = makeState();
  clearSession(forgetSaved.state, 'A', ['dup', 'legacy-only'], true, forgetSaved.p);
  expect(forgetSaved.state.pending.map((row) => [row.id, row.origin?.sessionId])).toEqual([['dup', 'B']]);
  expect(forgetSaved.state.memories.map((row) => row.text)).toEqual(['B的记忆']);

  // Direct forget: originated memory A only removes A pending, not B or legacy.
  const directA = makeState();
  forget(directA.state, directA.state.memories[0].id, directA.p);
  expect(directA.state.pending.map((row) => [row.id, row.origin?.sessionId])).toEqual([
    ['dup', 'B'],
    ['dup', undefined],
    ['legacy-only', undefined],
  ]);

  // Direct forget: legacy memory without origin only removes legacy pending, never originated B.
  const directLegacy = makeState();
  const legacyMem = putMemory(directLegacy.state, { text: '旧dup记忆', sources: ['dup'] }, directLegacy.p, 4)!;
  forget(directLegacy.state, legacyMem.id, directLegacy.p);
  expect(directLegacy.state.pending.map((row) => [row.id, row.origin?.sessionId])).toEqual([
    ['dup', 'A'],
    ['dup', 'B'],
    ['legacy-only', undefined],
  ]);
});

test('applyExtraction verifies pending snapshots and preserves concurrent additions and other-group same IDs', () => {
  const originA: MemoryOrigin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const originB: MemoryOrigin = { sessionId: 'B', timelineId: 't1', timelineOrder: 2, startedAt: 20 };
  let seq = 0;
  const ports = {
    hash: (text: string) => text,
    randomId: () => 'm' + ++seq,
    byteLength: (text: string) => new TextEncoder().encode(text).length,
  };
  const makeEvent = () => ({ enabled: false, title: 'e', when: '2026-01-01' });
  const state = {
    memories: [] as any[],
    forgotten: [] as string[],
    pending: [
      { id: 'a1', text: '喜欢温水', time: 1, origin: originA },
      { id: 'a2', text: '原始文本', time: 2, origin: originA },
      { id: 'a1', text: 'B会话同ID', time: 3, origin: originB },
    ],
    events: [] as any[],
    automaticMemory: true,
    memoryPaused: true,
    routes: { memory: { enabled: true } },
  };
  const snapshot = [structuredClone(state.pending[0]), structuredClone(state.pending[1])];
  state.pending[1].text = '已变更文本';
  state.pending.push({ id: 'a3', text: '在途新增', time: 4, origin: originA });

  applyExtraction(
    state,
    [
      { text: '用户喜欢温水', sourceId: 'a1' },
      { text: '过期提取', sourceId: 'a2' },
    ],
    snapshot,
    false,
    ports,
    () => 10,
    makeEvent,
    true,
  );
  expect(state.memories.map((row) => row.text)).toEqual(['用户喜欢温水']);
  expect(state.pending.map((row) => [row.id, row.origin?.sessionId, row.text])).toEqual([
    ['a2', 'A', '已变更文本'],
    ['a1', 'B', 'B会话同ID'],
    ['a3', 'A', '在途新增'],
  ]);
  expect(state.memoryPaused).toBe(false);

  // If every selected row disappeared in flight, do nothing and preserve memoryPaused.
  state.memoryPaused = true;
  const disappeared = [{ id: 'gone', text: '已删', time: 1, origin: originA }];
  const changes = applyExtraction(
    state,
    [{ text: '不应复活', sourceId: 'gone' }],
    disappeared,
    false,
    ports,
    () => 20,
    makeEvent,
    true,
  );
  expect(changes).toEqual([]);
  expect(state.memories.map((row) => row.text)).toEqual(['用户喜欢温水']);
  expect(state.memoryPaused).toBe(true);
});

test('memory:discard-issues removes only frozen selected issue rows and never touches normal rows, memories or pause', async () => {
  const { context, ports, data } = fixture();
  const originA: MemoryOrigin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const originB: MemoryOrigin = { sessionId: 'B', timelineId: 't1', timelineOrder: 2, startedAt: 20 };
  (context as any).memorySession = () => ({ id: 'A', timelineId: 't1', timelineOrder: 1, createdAt: 10, memoryPolicy: 'timeline' });
  (data as any).memories = [{ id: 'm1', text: '已有记忆', fingerprint: '已有记忆', topics: [], importance: 50, sources: ['x'], pinned: false, created: 1, updated: 1, mentions: 0 }];
  data.memoryPaused = true;
  data.pending = [
    { id: 'n1', text: '正常消息', time: 1, origin: originA },
    { id: 'i1', text: '异常A1', time: 2, origin: originA, issue: 'invalid-quote' },
    { id: 'i2', text: '异常A2', time: 3, origin: originA, issue: 'invalid-event' },
    { id: 'ib', text: '异常B1', time: 4, origin: originB, issue: 'unattributable' },
  ] as any;
  const summary = issueBatchSummary(data, true, ports.memory.hash);
  expect(summary.count).toBe(2);
  expect(summary.reasons).toEqual(['invalid-quote', 'invalid-event']);

  // Stale revision or wrong snapshot hash is rejected with zero mutations.
  await expect(
    memoryCommand(context, 'memory:discard-issues', { memoryOwner: 'owner', memoryContext: 'context', revision: 99, snapshotHash: summary.snapshotHash }, ports),
  ).rejects.toThrow('已改变');
  await expect(
    memoryCommand(context, 'memory:discard-issues', { memoryOwner: 'owner', memoryContext: 'context', revision: 1, snapshotHash: 'wrong' }, ports),
  ).rejects.toThrow('已改变');
  expect(data.pending).toHaveLength(4);

  // Matching frozen snapshot removes ONLY A's two issue rows; keeps normal row, B's issue row, memories and memoryPaused.
  await memoryCommand(context, 'memory:discard-issues', { memoryOwner: 'owner', memoryContext: 'context', revision: 1, snapshotHash: summary.snapshotHash }, ports);
  expect(data.pending.map((row: any) => row.id)).toEqual(['n1', 'ib']);
  expect(data.memories).toHaveLength(1);
  expect(data.memoryPaused).toBe(true);
});

test('route:test fails on unattributable or invalid extraction outcome instead of reporting success', async () => {
  const { context, ports } = fixture();
  (context.moodRoutes as any).extractOutcome = async () => ({
    kind: 'unattributable',
    explicitEmpty: false,
    candidates: [],
    failedSources: [],
    unattributable: true,
    unattributableReason: 'invalid-source',
  });
  await expect(
    memoryCommand(context, 'route:test', { role: 'memory', provider: 'chat', baseUrl: 'https://example.test', model: 'm' }, ports),
  ).rejects.toThrow();
});

test('MEM-04: pinning review does not confirm it, confirming activates supersedes, changing attribute clears supersedes, rejecting preserves formal memory', async () => {
  const { context, ports, data } = fixture();
  let seq = 0;
  ports.memory.randomId = () => 'm' + ++seq;
  const origin: MemoryOrigin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const old = putMemory(data as any, { text: '叫我小林', origin, sources: ['s1'], pinned: true }, ports.memory, 100)!;
  const pendingRev = putMemory(
    data as any,
    { text: '叫我小周', origin, sources: ['s2'], review: true, supersedes: old.id },
    ports.memory,
    200,
  )!;

  // 1. Only pinning does NOT confirm review item.
  await memoryCommand(context, 'memory:save', { id: pendingRev.id, pinned: true }, ports);
  expect(pendingRev.pinned).toBe(true);
  expect(pendingRev.review).toBe(true);
  expect(pendingRev.confirmed).toBeUndefined();
  const { visible } = await import('../src/memory-recall');
  expect(visible(data.memories as any).map((m: any) => m.text)).toEqual(['叫我小林']);

  // 2. Rejecting review item does NOT retire or pollute formal memory.
  await memoryCommand(context, 'memory:delete', { id: pendingRev.id }, ports);
  expect(old.retired).toBeUndefined();
  expect(old.sources).toEqual(['s1']);
  expect(visible(data.memories as any).map((m: any) => m.text)).toEqual(['叫我小林']);

  // 3. Re-add pending review and confirm with same text -> activates supersedes.
  const pendingConfirm = putMemory(
    data as any,
    { text: '叫我小陈', origin, sources: ['s3'], review: true, supersedes: old.id },
    ports.memory,
    300,
  )!;
  await memoryCommand(context, 'memory:save', { id: pendingConfirm.id, text: '叫我小陈' }, ports);
  expect(pendingConfirm.review).toBe(false);
  expect(pendingConfirm.confirmed).toBe(true);
  expect(pendingConfirm.supersedes).toBe(old.id);
  expect(visible(data.memories as any).map((m: any) => m.text)).toEqual(['叫我小陈']);

  // 4. Editing a pending correction into an unrelated attribute clears supersedes so old fact stays visible.
  const base = putMemory(data as any, { text: '住在上海', origin, sources: ['r1'], pinned: true }, ports.memory, 400)!;
  const wrongAttr = putMemory(
    data as any,
    { text: '住在杭州', origin, sources: ['r2'], review: true, supersedes: base.id },
    ports.memory,
    500,
  )!;
  await memoryCommand(context, 'memory:save', { id: wrongAttr.id, text: '喜欢喝红茶' }, ports);
  expect(wrongAttr.review).toBe(false);
  expect(wrongAttr.supersedes).toBeUndefined();
  expect(visible(data.memories as any).map((m: any) => m.text)).toEqual(expect.arrayContaining(['住在上海', '喜欢喝红茶']));
});

test('MEM-05: localCommand forgets previous message by origin across both pending and pendingRefs without touching other sessions', () => {
  const originA: MemoryOrigin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const originB: MemoryOrigin = { sessionId: 'B', timelineId: 't1', timelineOrder: 2, startedAt: 20 };
  const sessionA = { id: 'A', timelineId: 't1', timelineOrder: 1, createdAt: 10, memoryPolicy: 'timeline' };
  const ports = { hash: (t: string) => t, randomId: () => 'id', byteLength: (t: string) => new TextEncoder().encode(t).length };
  const state: any = {
    memories: [],
    forgotten: [],
    pending: [
      { id: 'u1', text: 'B会话同ID', time: 1, origin: originB },
    ],
    pendingRefs: [
      { id: 'u1', time: 2, origin: originA, consent: 't' },
      { id: 'u1', time: 3, origin: originB, consent: 't' },
    ],
    events: [],
  };

  // Forgetting "刚才那句话" in session A removes ONLY A's ref, preserving B's pending & B's ref.
  const res = localCommand(state, { id: 'cmd1', text: '忘记刚才那句话', time: 10 }, sessionA, ports, 'u1');
  expect(res?.changed).toBe(true);
  expect(state.pending.map((r: any) => r.origin.sessionId)).toEqual(['B']);
  expect(state.pendingRefs.map((r: any) => r.origin.sessionId)).toEqual(['B']);
});

test('MEM-05: clearSession removes session pendingRefs and memory:discard-issues discards frozen issue refs', async () => {
  const { context, ports, data } = fixture();
  const originA: MemoryOrigin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const originB: MemoryOrigin = { sessionId: 'B', timelineId: 't1', timelineOrder: 2, startedAt: 20 };
  (context as any).memorySession = () => ({ id: 'A', timelineId: 't1', timelineOrder: 1, createdAt: 10, memoryPolicy: 'timeline' });
  data.pending = [];
  (data as any).pendingRefs = [
    { id: 'r1', time: 1, origin: originA, consent: 't', issue: 'missing' },
    { id: 'r2', time: 2, origin: originB, consent: 't', issue: 'invalid-source' },
  ];
  const summary = issueBatchSummary(data as any, true, ports.memory.hash);
  expect(summary.count).toBe(1);
  expect(summary.reasons).toEqual(['missing']);

  await memoryCommand(
    context,
    'memory:discard-issues',
    { memoryOwner: 'owner', memoryContext: 'context', revision: 1, snapshotHash: summary.snapshotHash },
    ports,
  );
  expect((data as any).pendingRefs.map((r: any) => r.id)).toEqual(['r2']);

  clearSession(data as any, 'B', ['r2'], false, ports.memory);
  expect((data as any).pendingRefs).toEqual([]);
});

test('MEM-06: allowContext requires online consent, binds to target, clears only context on disable, and never revives on switching back', async () => {
  const { context, ports, data } = fixture();
  (data as any).onlineChat = true;
  (data.routes.memory as any).model = 'm1';
  const target1 = 'target-1';
  const target2 = 'target-2';
  (ports as any).consentTarget = target1;

  // Cannot enable allowContext before allowOnline.
  await expect(memoryCommand(context, 'memory:settings', { allowContext: true }, ports)).rejects.toThrow(/在线整理/);

  await memoryCommand(context, 'memory:settings', { allowOnline: true }, ports);
  expect((data as any).memoryConsent).toBe(target1);
  expect((data as any).memoryContextConsent).toBeUndefined();

  await memoryCommand(context, 'memory:settings', { allowContext: true }, ports);
  expect((data as any).memoryContextConsent).toBe(target1);

  const originA: MemoryOrigin = { sessionId: 'A', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  data.pending = [
    { id: 'u1', text: '好啊', time: 10, origin: originA, contextConsent: target1, contextRefs: [{ id: 'a1', time: 9, sequence: 1 }] } as any,
  ];
  (data as any).pendingRefs = [
    { id: 'u2', time: 11, origin: originA, consent: target1, contextConsent: target1, contextRefs: [{ id: 'a1', time: 9, sequence: 1 }] },
  ];

  // Disabling allowContext clears ONLY context qualifications, preserving player queue & 05 pendingRefs.
  await memoryCommand(context, 'memory:settings', { allowContext: false }, ports);
  expect((data as any).memoryContextConsent).toBeUndefined();
  expect((data as any).memoryConsent).toBe(target1);
  expect(data.pending).toHaveLength(1);
  expect((data.pending[0] as any).contextRefs).toBeUndefined();
  expect((data.pending[0] as any).contextConsent).toBeUndefined();
  expect((data as any).pendingRefs).toHaveLength(1);
  expect((data as any).pendingRefs[0].contextRefs).toBeUndefined();
  expect((data as any).pendingRefs[0].contextConsent).toBeUndefined();

  // Re-enable, switch target, then switch back -> context consent and refs MUST NOT revive.
  await memoryCommand(context, 'memory:settings', { allowContext: true }, ports);
  (data.pending[0] as any).contextConsent = target1;
  (data.pending[0] as any).contextRefs = [{ id: 'a1', time: 9, sequence: 1 }];
  (ports as any).consentTarget = target2;
  await memoryCommand(context, 'memory:settings', { allowOnline: true }, ports);
  expect((data as any).memoryContextConsent).toBeUndefined();
  expect((data.pending[0] as any).contextRefs).toBeUndefined();
  (ports as any).consentTarget = target1;
  await memoryCommand(context, 'memory:settings', { allowOnline: true }, ports);
  expect((data as any).memoryContextConsent).toBeUndefined();
  expect((data.pending[0] as any).contextRefs).toBeUndefined();

  // Disabling allowOnline clears both consents and player queue.
  await memoryCommand(context, 'memory:settings', { allowContext: true }, ports);
  await memoryCommand(context, 'memory:settings', { allowOnline: false }, ports);
  expect((data as any).memoryConsent).toBeUndefined();
  expect((data as any).memoryContextConsent).toBeUndefined();
  expect(data.pending).toEqual([]);
  expect((data as any).pendingRefs).toEqual([]);
});
