import { expect, test } from 'bun:test';
import { canRecordUsage, cancel, clearPending, recordUsage, runJob, trackJob } from '../src/companion-runtime';
import { extractMemory } from '../src/memory-runtime';

test('job lifecycle tracks success and clears its registration', async () => {
  const state = {
    epoch: 0,
    memoryEpoch: 0,
    presentationEpoch: 0,
    jobs: new Map<string, AbortController>(),
    pendingJobs: new Set<Promise<unknown>>(),
  };
  const data = { usage: {} };
  const task = trackJob(state, () =>
    runJob(
      state,
      'memory',
      {
        controller: () => new AbortController(),
        now: () => 10,
        changed: () => {},
        fatal: () => false,
        canRecord: () => true,
        record: (result) => recordUsage(data, 'memory', result),
      },
      async () => 'ok',
    ),
  );
  expect(state.pendingJobs.size).toBe(1);
  expect(await task).toBe('ok');
  expect(state.jobs.size).toBe(0);
  expect(data.usage).toEqual({ memory: { attempts: 1, success: 1, failed: 0, lastLatencyMs: 0, lastError: '' } });
  cancel(state, 'memory', 'manual');
  expect(state.memoryEpoch).toBe(1);
});

test('memory ownership and chat cleanup respect current state', () => {
  const owner = {};
  const state = {
    dialogueOwner: null,
    aborted: false,
    proactiveManaged: false,
    proactiveEpoch: 0,
    currentProactiveEpoch: 0,
    proactive: null,
    currentProactive: () => null,
    proactiveSendAborted: () => undefined,
    memory: owner,
    currentMemory: () => owner,
    memoryEpoch: 1,
    currentMemoryEpoch: 2,
  };
  expect(canRecordUsage('memory', state)).toBe(false);
  expect(canRecordUsage('memory', { ...state, memoryCancelReason: 'manual' })).toBe(true);
  const data = {
    pending: [1],
    memoryPaused: true,
    qqInbox: [{ status: 'generating', media: ['image'] }],
    outbox: [{ status: 'pending', kind: 'reply' }],
  };
  clearPending(data);
  expect(data).toMatchObject({
    pending: [],
    memoryPaused: false,
    qqInbox: [{ status: 'expired', media: [] }],
    outbox: [{ status: 'expired' }],
  });
});

test('extraction ignores stale results and pauses on current failures', async () => {
  let epoch = 1,
    applied = 0,
    paused = 0;
  const ports = {
    enabled: true,
    busy: false,
    config: {},
    rows: () => [{ id: '1', text: 'hello', time: 0 }],
    request: async () => {
      epoch++;
      return [];
    },
    live: () => true,
    epoch: () => epoch,
    clearedVersion: () => 0,
    cancelReason: () => undefined,
    apply: () => {
      applied++;
    },
    pause: () => {
      paused++;
    },
    sync: () => {},
  };
  await extractMemory(ports);
  expect(applied).toBe(0);
  epoch = 1;
  await expect(
    extractMemory({
      ...ports,
      request: async () => {
        throw Error('failure');
      },
    }),
  ).rejects.toThrow('failure');
  expect(paused).toBe(1);
});
