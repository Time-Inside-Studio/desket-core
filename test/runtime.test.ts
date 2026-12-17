import { describe, expect, test } from 'bun:test';
import { createCoreRuntime, createRuntimeRegistry, type RuntimeSignal } from '../src/index';

const platform = {
  now: () => 123,
  newId: () => 'test-id',
  monotonicMs: () => 0,
  schedule(delayMs: number, run: () => void) {
    const timer = setTimeout(run, delayMs);
    return () => clearTimeout(timer);
  },
};

const binding = {
  pack: { characterId: 'role', packageVersion: '1' },
  profile: { characterId: 'role', profileId: 'profile' },
  instance: { characterId: 'role', packageVersion: '1', profileId: 'profile', instanceId: 'one' },
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => { resolve = complete; });
  return { promise, resolve };
}

describe('core runtime', () => {
  test('excludes another writer until the runtime closes', async () => {
    const registry = createRuntimeRegistry();
    const options = {
      binding,
      registry,
      platform,
      create() { return { start() {}, save() {}, quiesce() {} }; },
    };
    const runtime = createCoreRuntime(options);
    await runtime.ready;
    expect(runtime.view().phase).toBe('ready');
    expect(() => createCoreRuntime({
      ...options,
      binding: { ...binding, instance: { ...binding.instance, instanceId: 'two' } },
    })).toThrow(expect.objectContaining({ code: 'profile-busy' }));

    await runtime.close();
    const reopened = createCoreRuntime(options);
    await reopened.ready;
    expect(reopened.view().phase).toBe('ready');
    await reopened.close();
  });

  test('continues queued events in order after a failure', async () => {
    const registry = createRuntimeRegistry();
    const calls: string[] = [];
    const gate = deferred();
    const entered = deferred();
    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    const runtime = createCoreRuntime({
      binding, registry, platform,
      create(scope) {
        return {
          start() {
            first = scope.enqueue(async () => {
              calls.push('first');
              entered.resolve();
              await gate.promise;
              throw new Error('event failed');
            });
            first.catch(() => {});
            second = scope.enqueue(async ({ commit }) => {
              commit(() => calls.push('second'));
            });
          },
          save() {},
          quiesce() {},
        };
      },
    });
    await runtime.ready;
    await entered.promise;
    expect(calls).toEqual(['first']);
    gate.resolve();
    await expect(first).rejects.toThrow('event failed');
    await second;
    expect(calls).toEqual(['first', 'second']);
    await runtime.close();
  });

  test('cancels queued events and drains running tasks before saving', async () => {
    const registry = createRuntimeRegistry();
    const gate = deferred();
    const entered = deferred();
    const calls: string[] = [];
    let task!: Promise<unknown>;
    let queued!: Promise<unknown>;
    let taskSignal!: RuntimeSignal;
    const stopped = deferred();
    const runtime = createCoreRuntime({
      binding, registry, platform,
      create(scope) {
        return {
          start() {
            task = scope.task(async ({ signal, commit }) => {
              taskSignal = signal;
              entered.resolve();
              await gate.promise;
              commit(() => calls.push('late write'));
            });
            task.catch(() => {});
            scope.enqueue(async () => { await gate.promise; }).catch(() => {});
            queued = scope.enqueue(async () => { calls.push('queued'); });
            queued.catch(() => {});
          },
          quiesce() { calls.push('quiesce'); stopped.resolve(); },
          save() { calls.push('save'); },
        };
      },
    });
    await runtime.ready;
    await entered.promise;
    const closing = runtime.close();
    await stopped.promise;
    expect(taskSignal.aborted).toBe(true);
    expect(calls).not.toContain('save');
    await expect(queued).rejects.toMatchObject({ code: 'scope-stopped' });
    gate.resolve();
    await expect(task).rejects.toMatchObject({ code: 'scope-stopped' });
    await closing;
    expect(calls).toEqual(['quiesce', 'save']);
  });

  test('uses injected deadlines, bounds the event backlog and retires scoped timers', async () => {
    const callbacks = new Set<() => void>();
    const gate = deferred();
    const entered = deferred();
    let timer!: () => void;
    let fired = false;
    const runtime = createCoreRuntime({
      binding, registry: createRuntimeRegistry(),
      platform: { ...platform, schedule(_delay, run) { callbacks.add(run); return () => { callbacks.delete(run); }; } },
      create(scope) {
        return {
          start() {
            scope.platform.schedule(10, () => { fired = true; });
            timer = [...callbacks].at(-1)!;
            scope.enqueue(() => gate.promise);
            for (let index = 0; index < 256; index++) scope.enqueue(() => {});
            expect(() => scope.enqueue(() => {})).toThrow('runtime-queue-full');
            entered.resolve();
            return new Promise<void>(resolve => scope.signal.addEventListener('abort', () => { gate.resolve(); resolve(); }));
          },
        };
      },
    });
    await entered.promise;
    const deadline = [...callbacks][0];
    deadline();
    expect((await runtime.ready).reasonCode).toBe('startup-timeout');
    timer();
    expect(fired).toBe(false);
    expect(callbacks.size).toBe(0);
  });

  test('retries a failed save before releasing resources in reverse order', async () => {
    const registry = createRuntimeRegistry();
    const calls: string[] = [];
    let attempts = 0;
    const runtime = createCoreRuntime({
      binding, registry, platform,
      create(scope) {
        scope.own(() => { calls.push('first'); });
        scope.own(() => { calls.push('second'); });
        return {
          start() {
            expect(scope.platform.now()).toBe(123);
            expect(scope.platform.newId()).toBe('test-id');
          },
          quiesce() { calls.push('quiesce'); },
          save({ commit }) {
            if (++attempts === 1) throw new Error('save failed');
            commit(() => calls.push('save'));
          },
        };
      },
    });
    await runtime.ready;
    await runtime.close();
    expect(runtime.view().phase).toBe('save-failed');
    expect(calls).toEqual(['quiesce']);
    await runtime.close();
    expect(runtime.view().phase).toBe('stopped');
    expect(calls).toEqual(['quiesce', 'save', 'second', 'first']);
  });
});
