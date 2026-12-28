import { expect, test } from 'bun:test';
import { normalize } from '../src/chat-input';
import { runDialogue, type DialoguePorts, type DialogueRequest } from '../src/dialogue-engine';
import type { SessionRecord } from '../src/chat-session';
import type { RuntimeSignal, StoredMessage } from '../src/platform-adapter';

function createHarness(options: { memoryPolicy?: SessionRecord['memoryPolicy']; config?: Record<string, unknown>; generate?: (request: DialogueRequest) => Promise<{ text: string; presentation?: unknown; usage?: StoredMessage['usage'] }> } = {}) {
  let aborted = false;
  let current = true;
  let activeId = 'session-1';
  let id = 0;
  let time = 100;
  const signal: RuntimeSignal = {
    get aborted() { return aborted; },
    addEventListener() {},
    removeEventListener() {},
  };
  const session = (): SessionRecord => ({
    id: activeId, title: '会话', automaticTitle: null, timelineId: 'timeline', timelineOrder: 1,
    memoryPolicy: options.memoryPolicy || 'timeline', pinned: false, archived: false, summary: '',
    createdAt: 1, updatedAt: 1, messageCount: 0,
  });
  const appended: { id: string; rows: StoredMessage[]; options?: { contextTexts?: (string | null)[] } }[] = [];
  const published: { user: StoredMessage; assistant: StoredMessage; history: unknown[] | null }[] = [];
  const remembered: unknown[][] = [];
  const pending: unknown[] = [];
  const interrupted: StoredMessage[] = [];
  const fallbacks: unknown[] = [];
  const discarded: number[] = [];
  const configs: Record<string, unknown>[] = [];
  const histories: { role: string; content: string }[][] = [];
  let sessionCalls = 0;
  let historyCalls = 0;
  const config = { model: 'test-model', memories: [], notes: 'private notes', worldbook: { id: 'personal' }, collectionWorldbook: { id: 'shared' }, ...options.config };
  const ports: DialoguePorts = {
    signal,
    now: () => ++time,
    newId: () => `generated-${++id}`,
    current: () => current,
    sessions: () => {
      sessionCalls++;
      return { active: session, append: (sessionId, rows, appendOptions) => appended.push({ id: sessionId, rows, options: appendOptions }) };
    },
    history: () => {
      historyCalls++;
      const history = [{ role: 'user', content: '之前的话' }];
      histories.push(history);
      return history;
    },
    pending: value => pending.push(value),
    config: () => {
      configs.push(config);
      return config;
    },
    prepareMedia: async text => ({ text, images: [], notice: '', localOnly: false }),
    generate: options.generate || (async request => {
      request.onStage('生成中');
      request.onDelta('你好');
      return { text: '你好', presentation: { mood: 'warm' } };
    }),
    validatePresentation() {},
    localPresentation: () => ({ mood: 'neutral' }),
    publish: (user, assistant, history) => published.push({ user, assistant, history }),
    remember: (...args) => remembered.push(args),
    memoryFailed() {},
    interrupted: (_user, assistant) => interrupted.push(assistant),
    fallback: canon => fallbacks.push(canon),
    discard: () => discarded.push(1),
  };
  return {
    ports, signal, appended, published, remembered, pending, interrupted, fallbacks, discarded, configs, histories,
    setAborted: () => { aborted = true; },
    switchSession: () => { activeId = 'session-2'; },
    setCurrent: (value: boolean) => { current = value; },
    counts: () => ({ sessionCalls, historyCalls }),
  };
}

function run(ports: DialoguePorts, options: Partial<Parameters<typeof runDialogue>[1]> = {}) {
  return runDialogue(normalize('现在怎么样？'), { channel: 'desktop', ...options }, ports);
}

function deferred<Result>() {
  let resolve!: (value: Result) => void;
  const promise = new Promise<Result>(finish => { resolve = finish; });
  return { promise, resolve: (value: Result) => resolve(value) };
}

test('streams a successful reply and appends the complete turn with matching context', async () => {
  const harness = createHarness();
  const result = await run(harness.ports);
  expect(result).toMatchObject({ ok: true, text: '你好', spokenText: '你好' });
  expect(harness.appended).toHaveLength(1);
  expect(harness.appended[0].rows.map(row => [row.role, row.text])).toEqual([
    ['user', '现在怎么样？'], ['assistant', '你好'],
  ]);
  expect(harness.appended[0].options?.contextTexts).toEqual(['现在怎么样？', '你好']);
  expect(harness.published[0].history).toEqual([
    { role: 'user', content: '之前的话' },
    { role: 'user', content: '现在怎么样？' },
    { role: 'assistant', content: '你好' },
  ]);
  expect(harness.remembered).toHaveLength(1);
  expect(harness.pending.at(-1)).toBeNull();
});

test('persists reported token usage on the assistant message', async () => {
  const harness = createHarness({ generate: async () => ({
    text: '你好', presentation: { mood: 'warm' }, usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
  }) });
  await run(harness.ports);
  expect(harness.appended[0].rows[1].usage).toEqual({ prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 });
  expect(harness.published[0].assistant.usage).toEqual({ prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 });
});

test('cancels aborted work and rejects a completed reply after the active session changes', async () => {
  const aborted = createHarness({ generate: async request => {
    const task = deferred<{ text: string }>();
    const result = task.promise;
    queueMicrotask(() => {
      aborted.setAborted();
      request.onDelta('late draft');
      task.resolve({ text: '迟到的回复' });
    });
    return result;
  } });
  expect(await run(aborted.ports)).toEqual({ error: '已取消这次对话。' });
  expect(aborted.appended).toHaveLength(0);
  expect(aborted.published).toHaveLength(0);

  const switched = createHarness({ generate: async () => {
    const task = deferred<{ text: string }>();
    queueMicrotask(() => {
      switched.switchSession();
      task.resolve({ text: '旧会话回复' });
    });
    return task.promise;
  } });
  expect(await run(switched.ports)).toEqual({ error: '已取消这次对话。' });
  expect(switched.appended).toHaveLength(0);
  expect(switched.published).toHaveLength(0);
});

test('turns an image recognition failure into a local notice without retaining image context', async () => {
  const harness = createHarness({ generate: async () => { throw Error('vision unavailable'); } });
  harness.ports.prepareMedia = async text => ({ text, images: ['image-data'], notice: '', localOnly: false });
  const result = await run(harness.ports, { hasMedia: true });
  expect(result).toMatchObject({ ok: true, localOnly: true });
  expect(result.text).toContain('vision unavailable');
  expect(harness.appended[0].rows).toHaveLength(2);
  expect(harness.appended[0].options?.contextTexts).toEqual([null, null]);
  expect(harness.remembered).toHaveLength(0);
});

test('respects isolated memory policy and keeps external shared turns outside private sessions', async () => {
  const isolated = createHarness({ memoryPolicy: 'isolated' });
  await run(isolated.ports);
  expect(isolated.histories).toHaveLength(1);
  expect(isolated.appended).toHaveLength(1);
  expect(isolated.remembered).toHaveLength(0);

  const external = createHarness({ config: { sessionSummary: 'private summary', timelineOrder: 3 } });
  const result = await run(external.ports, { externalShared: true });
  expect(result).toMatchObject({ ok: true });
  expect(external.counts()).toEqual({ sessionCalls: 0, historyCalls: 0 });
  expect(external.appended).toHaveLength(0);
  expect(external.published[0].history).toBeNull();
  expect(external.configs[0]).toMatchObject({ memories: [], notes: '', sessionSummary: '', timelineOrder: null, worldbook: null, collectionWorldbook: null });
  expect(external.remembered).toHaveLength(0);
});

test('a player failure after commit does not duplicate a streamed draft or publish a fallback', async () => {
  const harness = createHarness();
  harness.ports.publish = () => { throw Error('player disconnected'); };
  expect(await run(harness.ports)).toMatchObject({ committed: true });
  expect(harness.appended).toHaveLength(1);
  expect(harness.interrupted).toHaveLength(0);
  expect(harness.fallbacks).toHaveLength(0);
  expect(harness.pending.at(-1)).toBeNull();
});

test('discards a reply when memory authorization changes during generation', async () => {
  const harness = createHarness({ config: { memories: { _validate: () => false } } });
  const result = await run(harness.ports);
  expect(result).toMatchObject({ error: '记忆或共享授权已改变，旧回复已取消。', fallback: true });
  expect(harness.appended).toHaveLength(0);
  expect(harness.published).toHaveLength(0);
  expect(harness.discarded).toHaveLength(1);
  expect(harness.fallbacks).toHaveLength(1);
});

test('reports an interrupted streamed draft without appending it as a completed turn', async () => {
  const harness = createHarness({ generate: async request => {
    request.onDelta('还没说完');
    throw Error('connection lost');
  } });
  const result = await run(harness.ports);
  expect(result).toMatchObject({ error: 'connection lost', fallback: true });
  expect(harness.appended).toHaveLength(0);
  expect(harness.interrupted).toHaveLength(1);
  expect(harness.interrupted[0]).toMatchObject({
    role: 'assistant', incomplete: true, text: '[回复中断，未保存为成功对话]\n还没说完',
  });
});

test('a reply to an accepted message appends only the assistant using the original turn id', async () => {
  const harness = createHarness();
  const accepted = { id:'user-1', time:1, role:'user', channel:'desktop', turnId:'sent-1', sequence:0, text:'现在怎么样？' };
  expect(await run(harness.ports, {accepted})).toMatchObject({ok:true});
  expect(harness.appended[0].rows).toMatchObject([{role:'assistant',turnId:'sent-1',sequence:1}]);
  expect(harness.appended[0].options?.contextTexts).toEqual(['你好']);
});
