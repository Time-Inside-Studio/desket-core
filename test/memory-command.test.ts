import { expect, test } from 'bun:test';
import { memoryCommand } from '../src/memory-runtime';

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
