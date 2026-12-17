import { bindRuntimePlatform, createRuntimeCancellation, type PlatformAdapter, type RuntimePlatform, type RuntimeSignal } from './platform-adapter';
import type { RuntimeBinding, RuntimeContext, RuntimeRegistry } from './runtime-registry';
import { isWireName } from './wire';

export * from './platform-adapter';
export * from './runtime-registry';

export type RuntimePhase = 'starting' | 'ready' | 'confirming' | 'stopping' | 'stop-blocked' | 'saving' |
  'save-failed' | 'disposing' | 'dispose-failed' | 'cancelled' | 'stopped' | 'failed';
export interface RuntimeView {
  readonly context: RuntimeContext;
  readonly phase: RuntimePhase;
  readonly reasonCode: string;
  readonly writable: boolean;
  readonly accepting: boolean;
  readonly suspended: boolean;
  readonly runtime: unknown;
  readonly cancelled?: boolean;
}

type Commit = <Result>(write: () => Result) => Result;
type Work<Result> = (access: { signal: RuntimeSignal; commit: Commit }) => Result | Promise<Result>;
export interface RuntimeScope {
  readonly context: RuntimeContext;
  readonly platform: RuntimePlatform;
  readonly signal: RuntimeSignal;
  readonly commit: Commit;
  task<Result>(run: Work<Result>): Promise<Result>;
  enqueue<Result>(run: Work<Result>): Promise<Result>;
  activity(reason: string, suspended: boolean): Promise<void>;
  own(dispose: () => unknown): void;
}

export interface RuntimeDriver {
  start(): unknown;
  view?(): unknown;
  activity?(suspended: boolean, now: number): unknown;
  confirmClose?(): boolean | Promise<boolean>;
  quiesce?(): unknown;
  retryQuiesce?(): unknown;
  save?(access: { context: RuntimeContext; commit: Commit }): unknown;
}

export interface CoreRuntimeOptions {
  platform: PlatformAdapter;
  binding: RuntimeBinding;
  registry: RuntimeRegistry;
  create(scope: RuntimeScope): RuntimeDriver;
  timeoutMs?: number;
  onChange?(state: RuntimeView): void;
  onError?(stage: 'start' | 'stop-hook' | 'save' | 'release', error: unknown): void;
}

function fault(code: string) { return Object.assign(Error(code), { code }); }
function codeOf(error: unknown) { return (error as { code?: string } | null)?.code; }

export function createCoreRuntime(options: CoreRuntimeOptions) {
  const { platform, registry, binding, timeoutMs = 5000 } = options;
  if (!registry || typeof registry.acquire !== 'function' || typeof options.create !== 'function' || binding?.writable === false ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000 || typeof platform?.now !== 'function' ||
      typeof platform.newId !== 'function' || typeof platform.monotonicMs !== 'function' || typeof platform.schedule !== 'function') {
    throw fault('invalid-runtime-options');
  }
  const cancellation = platform.createCancellation?.() ?? createRuntimeCancellation();
  const { signal } = cancellation;
  if (!signal || signal.aborted || typeof signal.addEventListener !== 'function' ||
      typeof signal.removeEventListener !== 'function' || typeof cancellation.abort !== 'function') throw fault('invalid-runtime-options');
  const acquired = registry.acquire(binding);
  if (acquired.status !== 'accepted') throw fault(acquired.reasonCode);
  const lease = acquired;
  const { context } = lease;
  const tasks = new Set<Promise<unknown>>();
  const resources: { dispose(): unknown; task?: Promise<void>; done: boolean }[] = [];
  const suspended = new Set<string>();
  const queue: { begin(): void; cancel(): void }[] = [];
  let processing = false;
  let phase: RuntimePhase = 'starting';
  let reasonCode = 'none';
  let driver: RuntimeDriver | undefined;
  let initialized = false;
  let releasing = false;
  let quiesced = false;
  let needsSave = false;
  let stopFailed = false;
  let saveEpoch = 0;
  let stopTask: Promise<RuntimeView> | undefined;
  let closeTask: Promise<RuntimeView> | undefined;
  let terminal: RuntimePhase = 'stopped';
  let terminalReason = 'none';

  function accepting() { return phase === 'ready' && !signal.aborted; }
  function view(): RuntimeView {
    return Object.freeze({ context, phase, reasonCode, writable: lease.canWrite(), accepting: accepting(),
      suspended: suspended.size > 0, runtime: initialized && !releasing ? driver?.view?.() ?? null : null });
  }
  function change(next: RuntimePhase, reason = 'none') {
    phase = next;
    reasonCode = reason;
    try { options.onChange?.(view()); } catch {}
  }
  function report(stage: Parameters<NonNullable<CoreRuntimeOptions['onError']>>[0], error: unknown) {
    try { options.onError?.(stage, error); } catch {}
  }
  function bounded(task: Promise<unknown>, delay = timeoutMs, cancelOnStop = false) {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let cancel: () => void = () => {};
      const abort = () => finish(() => reject(fault('cancelled')));
      function finish(done: () => void) {
        if (settled) return;
        settled = true;
        try {
          if (cancelOnStop) signal.removeEventListener('abort', abort);
          cancel();
        } catch (error) { report('release', error); }
        done();
      }
      task.then(() => finish(resolve), error => finish(() => reject(error)));
      cancel = platform.schedule(delay, () => finish(() => reject(fault('timeout'))));
      if (settled) cancel();
      else if (cancelOnStop) {
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      }
    });
  }
  function track<Result>(task: Promise<Result>) {
    tasks.add(task);
    const remove = () => tasks.delete(task);
    task.then(remove, remove);
    return task;
  }
  const commit: Commit = write => {
    if (!lease.canWrite() || signal.aborted || !['starting', 'ready', 'confirming'].includes(phase)) throw fault('scope-stopped');
    if (typeof write !== 'function') throw fault('invalid-commit');
    return write();
  };
  function advance() {
    processing = false;
    if (!signal.aborted) queue.shift()?.begin();
  }
  function submit<Result>(run: Work<Result>, ordered: boolean): Promise<Result> {
    if (typeof run !== 'function' || signal.aborted || !lease.canWrite() || !['starting', 'ready'].includes(phase)) throw fault('scope-stopped');
    const start = () => Promise.resolve().then(() => commit(() => {
      const execute = () => run({ signal, commit });
      return platform.withRequestScope ? platform.withRequestScope(context.instance.instanceId, signal, execute) : execute();
    }));
    if (!ordered) return track(start());
    if (queue.length >= 256) throw fault('runtime-queue-full');
    return track(new Promise<Result>((resolve, reject) => {
      function begin() {
        processing = true;
        start().then(resolve, reject).then(advance);
      }
      if (processing) queue.push({ begin, cancel: () => reject(fault('scope-stopped')) });
      else begin();
    }));
  }
  function activity(reason: string, paused: boolean) {
    if (!isWireName(reason) || typeof paused !== 'boolean') throw fault('invalid-activity');
    return submit(async () => {
      if (suspended.has(reason) === paused) return;
      const before = suspended.size > 0;
      if (paused) suspended.add(reason);
      else suspended.delete(reason);
      if (before === (suspended.size > 0)) return;
      try { await driver?.activity?.(paused, platform.now()); }
      catch (error) {
        if (paused) suspended.delete(reason);
        else suspended.add(reason);
        throw error;
      }
    }, true);
  }
  const scope: RuntimeScope = Object.freeze({
    context, signal, platform: bindRuntimePlatform(platform, context, signal, commit), commit, activity,
    task: <Result>(run: Work<Result>) => submit(run, false),
    enqueue: <Result>(run: Work<Result>) => submit(run, true),
    own(dispose: () => unknown) {
      if (!lease.isActive() || releasing || typeof dispose !== 'function') throw fault('scope-stopped');
      if (resources.length >= 128) throw fault('too-many-resources');
      resources.push({ dispose, done: false });
    },
  });

  function runStopHook(hook: () => unknown) {
    stopFailed = false;
    track(Promise.resolve().then(() => hook.call(driver)).catch(error => {
      stopFailed = true;
      report('stop-hook', error);
    }));
  }
  async function shutdown(): Promise<RuntimeView> {
    if (!quiesced) {
      quiesced = true;
      cancellation.abort();
      for (const event of queue.splice(0)) event.cancel();
      if (driver?.quiesce) runStopHook(driver.quiesce);
    } else if (stopFailed && driver?.retryQuiesce) runStopHook(driver.retryQuiesce);
    change('stopping');
    try {
      await bounded(Promise.allSettled(tasks));
      if (stopFailed) throw fault('stop-failed');
    } catch (error) {
      change('stop-blocked', codeOf(error) === 'timeout' ? 'task-timeout' : 'stop-failed');
      return view();
    }
    if (needsSave) {
      change('saving');
      const generation = ++saveEpoch;
      const saveCommit: Commit = write => {
        if (!lease.canWrite() || phase !== 'saving' || generation !== saveEpoch) throw fault('scope-stopped');
        if (typeof write !== 'function') throw fault('invalid-commit');
        return write();
      };
      try {
        const save = driver?.save;
        if (!save) throw fault('save-unavailable');
        await bounded(track(Promise.resolve().then(() => save.call(driver, { context, commit: saveCommit }))));
        needsSave = false;
      } catch (error) {
        saveEpoch++;
        report('save', error);
        change('save-failed', codeOf(error) === 'timeout' ? 'save-timeout' : 'save-failed');
        return view();
      }
    }
    releasing = true;
    change('disposing');
    let failed = false;
    const deadline = platform.monotonicMs() + timeoutMs;
    for (const resource of [...resources].reverse()) {
      if (resource.done) continue;
      resource.task ??= Promise.resolve().then(resource.dispose).then(() => { resource.done = true; }, error => {
        resource.task = undefined;
        throw error;
      });
      try { await bounded(resource.task, Math.max(1, deadline - platform.monotonicMs())); }
      catch (error) { report('release', error); failed = true; }
    }
    if (failed) change('dispose-failed', 'resource-release-failed');
    else {
      lease.release();
      change(terminal, terminalReason);
    }
    return view();
  }
  function stop() {
    stopTask ??= Promise.resolve().then(shutdown).finally(() => { stopTask = undefined; });
    return stopTask;
  }
  const ready = (async (): Promise<RuntimeView> => {
    try {
      const created = options.create(scope);
      if (created && typeof (created as { then?: unknown }).then === 'function') {
        track(Promise.resolve(created));
        throw fault('invalid-adapter');
      }
      if (typeof created?.start !== 'function') throw fault('invalid-adapter');
      driver = created;
      await bounded(track(Promise.resolve().then(() => {
        if (signal.aborted) throw fault('cancelled');
        return created.start();
      })), timeoutMs, true);
      if (signal.aborted) throw fault('cancelled');
      initialized = true;
      change('ready');
      return view();
    } catch (error) {
      report('start', error);
      const code = codeOf(error);
      terminal = code === 'cancelled' ? 'cancelled' : 'failed';
      terminalReason = code === 'cancelled' ? 'user-request' : code === 'timeout' ? 'startup-timeout' :
        code === 'restore-failed' ? 'restore-failed' : 'startup-failed';
      return stop();
    }
  })();
  async function prepareClose() {
    if (!lease.isActive() || phase !== 'ready') return true;
    try { return driver?.confirmClose ? !!(await driver.confirmClose()) : true; } catch { return false; }
  }
  function close({ confirmed = false } = {}) {
    closeTask ??= Promise.resolve().then(async (): Promise<RuntimeView> => {
      if (!lease.isActive()) return view();
      if (!initialized && !quiesced) {
        cancellation.abort();
        return ready;
      }
      if (phase === 'ready') {
        change('confirming');
        let approved: boolean;
        try { approved = confirmed || !driver?.confirmClose || await driver.confirmClose(); }
        catch { change('ready', 'confirmation-failed'); return view(); }
        if (!approved) {
          change('ready');
          return Object.freeze({ ...view(), cancelled: true });
        }
        needsSave = true;
      }
      return stop();
    }).finally(() => { closeTask = undefined; });
    return closeTask;
  }
  return Object.freeze({ context, ready, view, accepting, close, prepareClose, activity,
    cancel() {
      if (initialized) throw fault('use-close-to-save');
      return close();
    },
  });
}
