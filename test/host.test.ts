import { describe, expect, test } from 'bun:test';
import { createHostProtocol, parseRpcPacket, type RpcPacket } from '../src/host';

function createHarness(dispatch: (method: string, params: unknown) => unknown = () => null) {
  const writes: RpcPacket[] = [];
  const timers = new Map<string, () => void>();
  const cancelled: string[] = [];
  const errors: Array<{ kind: string; method?: string; error?: unknown }> = [];
  let timerId = 0;
  const protocol = createHostProtocol({
    write(packet) { writes.push(packet); },
    dispatch,
    scheduleTimeout(method, expire) {
      const key = `${method}:${++timerId}`;
      timers.set(key, expire);
      return () => { timers.delete(key); cancelled.push(key); };
    },
    onError(kind, method, error) { errors.push({ kind, method, error }); },
  });
  return { protocol, writes, timers, cancelled, errors };
}

describe('host protocol', () => {
  test('sends notifications and dispatches inbound requests', async () => {
    const harness = createHarness((method, params) => `${method}:${String(params)}`);
    harness.protocol.send('notice', { enabled: true });
    await harness.protocol.receive({ id: 7, method: 'lookup', params: 'item' });

    expect(harness.writes).toEqual([
      { method: 'notice', params: { enabled: true } },
      { id: 7, result: 'lookup:item' },
    ]);
  });

  test('settles calls from out-of-order replies and cancels timers', async () => {
    const harness = createHarness();
    const first = harness.protocol.call('first', null);
    const second = harness.protocol.call('second', null);
    const [, firstKey] = [...harness.timers.keys()][0].split(':');
    const [, secondKey] = [...harness.timers.keys()][1].split(':');

    await harness.protocol.receive({ id: 2, result: 'second-result' });
    await harness.protocol.receive({ id: 1, result: 'first-result' });

    expect(await Promise.all([first, second])).toEqual(['first-result', 'second-result']);
    expect(harness.timers.size).toBe(0);
    expect(harness.cancelled).toEqual([`second:${secondKey}`, `first:${firstKey}`]);
  });

  test('rejects timed out calls and reports timeout', async () => {
    const harness = createHarness();
    const call = harness.protocol.call('slow', undefined);
    const timeout = harness.timers.get('slow:1')!;
    timeout();

    await expect(call).rejects.toThrow('Host request timed out: slow');
    expect(harness.timers.has('slow:1')).toBe(true);
    expect(harness.errors).toEqual([{ kind: 'timeout', method: 'slow', error: undefined }]);
    await harness.protocol.receive({ id: 1, result: 'late' });
  });

  test('rejects send failures and remote errors', async () => {
    const writeError = new Error('write failed');
    const harness = createHarness();
    harness.protocol.disconnect();
    await expect(harness.protocol.call('closed', null)).rejects.toThrow('Desket host disconnected');

    const errors: Array<{ kind: string; method?: string; error?: unknown }> = [];
    let timerCancelled = false;
    const protocol = createHostProtocol({
      write() { throw writeError; },
      dispatch: () => null,
      scheduleTimeout: () => () => { timerCancelled = true; },
      onError(kind, method, error) { errors.push({ kind, method, error }); },
    });
    const failedWrite = protocol.call('write', null);
    await expect(failedWrite).rejects.toBe(writeError);
    expect(timerCancelled).toBe(true);
    expect(errors).toEqual([{ kind: 'send', method: 'write', error: writeError }]);

    const remote = createHarness();
    const failedRemote = remote.protocol.call('remote', null);
    await remote.protocol.receive({ id: 1, error: 'remote failed' });
    await expect(failedRemote).rejects.toThrow('remote failed');
    expect(remote.cancelled).toEqual(['remote:1']);
  });

  test('returns dispatch errors and ignores requests after disconnect', async () => {
    const failure = new Error('dispatch failed');
    const harness = createHarness(() => { throw failure; });
    await harness.protocol.receive({ id: 4, method: 'broken' });
    expect(harness.writes).toEqual([{ id: 4, error: 'dispatch failed' }]);
    expect(harness.errors).toEqual([{ kind: 'receive', method: 'broken', error: failure }]);

    harness.protocol.disconnect();
    await harness.protocol.receive({ id: 5, method: 'ignored' });
    expect(harness.writes).toHaveLength(1);
  });

  test('rejects invalid RPC packets and answers invalid requests with IDs', async () => {
    const harness = createHarness();
    await harness.protocol.receive({ id: 9, method: '', extra: true });
    expect(harness.writes).toEqual([{ id: 9, error: 'rpc-invalid-message' }]);
    expect(harness.errors).toEqual([{ kind: 'invalid-message', method: undefined, error: undefined }]);

    for (const input of [null, [], {}, { id: 0, method: 'x' }, { id: 1, result: null, error: 'bad' }]) {
      expect(parseRpcPacket(input)).toBeNull();
    }
    expect(parseRpcPacket({ id: 1, method: 'ok', params: null })).toEqual({ id: 1, method: 'ok', params: null });
    expect(parseRpcPacket({ id: 1, result: null })).toEqual({ id: 1, result: null });
  });
});
