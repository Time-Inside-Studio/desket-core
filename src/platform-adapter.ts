import type { SessionCreateInput, SessionHost, SessionRecord, SessionUpdateFields } from './chat-session';
import type { RuntimeContext } from './runtime-registry';

export interface RuntimeSignal {
  readonly aborted: boolean;
  addEventListener(event: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(event: 'abort', listener: () => void): void;
}

export interface RuntimeCancellation {
  readonly signal: RuntimeSignal;
  abort(): void;
}

export const characterResources = [
  'interactionRules',
  'behavior',
  'persona',
  'appearanceRules',
  'interactionDialogue',
  'layeredDialogue',
  'canonRules',
  'relationship',
  'profile',
  'dialogue',
  'facts',
  'canonContext',
] as const;
export type CharacterResource = (typeof characterResources)[number];
export type StoredMessage = {
  id: string;
  role: string;
  text: string;
  time: number;
  incomplete?: boolean;
  channel?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
};

export interface SessionPort {
  active(): SessionRecord;
  list(): { activeSessionId: string; sessions: SessionRecord[] };
  create(input?: SessionCreateInput): SessionRecord;
  switchTo(id: string): SessionRecord;
  update(id: string, patch?: SessionUpdateFields): SessionRecord;
  remove(id: string): ReturnType<SessionPort['list']>;
  readMessages(id?: string, options?: { limit?: number; contextOnly?: boolean }): StoredMessage[];
  append(id: string, rows: StoredMessage[], options?: { contextTexts?: (string | null)[] }): void;
  historyForContext(id?: string, maxTurns?: number, storyKey?: string): unknown[];
  resetContext(id?: string): void;
  clearAllMessages(): void;
  exportBatch?(id: string, after: number): { position: number; payload_json: string }[];
  importChats?(value: unknown, owner: string): number;
  replaceChats?(sessions: {info: SessionRecord; messages: StoredMessage[]}[], activeId: string): void;
}

export interface PlatformAdapter extends SessionHost {
  monotonicMs(): number;
  schedule(delayMs: number, run: () => void): () => void;
  createCancellation?(): RuntimeCancellation;
  withRequestScope?<Result>(instanceId: string, signal: RuntimeSignal, run: () => Result): Result;
  openSessions?(context: RuntimeContext): SessionPort;
  readResource?(key: CharacterResource, context: RuntimeContext): unknown;
}

export interface RuntimePlatform extends SessionHost {
  monotonicMs(): number;
  schedule(delayMs: number, run: () => void): () => void;
  openSessions(): SessionPort;
  readResource(key: CharacterResource): unknown;
}

export function bindRuntimePlatform(
  adapter: PlatformAdapter,
  context: RuntimeContext,
  signal: RuntimeSignal,
  commit: <Result>(run: () => Result) => Result,
): RuntimePlatform {
  let sessions: SessionPort | undefined;
  const timers = new Set<() => void>();
  signal.addEventListener(
    'abort',
    () => {
      for (const cancel of timers) {
        try {
          cancel();
        } catch {}
      }
      timers.clear();
    },
    { once: true },
  );
  function openSessions(): SessionPort {
    return commit(() => {
      if (sessions) return sessions;
      if (!adapter.openSessions) throw Error('sessions-unavailable');
      const store = adapter.openSessions(context);
      const port: SessionPort = {
        active: () => commit(() => store.active()),
        list: () => commit(() => store.list()),
        create: (input) => commit(() => store.create(input)),
        switchTo: (id) => commit(() => store.switchTo(id)),
        update: (id, patch) => commit(() => store.update(id, patch)),
        remove: (id) => commit(() => store.remove(id)),
        readMessages: (id, options) => commit(() => store.readMessages(id, options)),
        append: (id, rows, options) => commit(() => store.append(id, rows, options)),
        historyForContext: (id, turns, storyKey) => commit(() => store.historyForContext(id, turns, storyKey)),
        resetContext: (id) => commit(() => store.resetContext(id)),
        clearAllMessages: () => commit(() => store.clearAllMessages()),
        ...(store.exportBatch && { exportBatch: (id: string, after: number) => commit(() => store.exportBatch!(id, after)) }),
        ...(store.replaceChats && { replaceChats: (entries: {info: SessionRecord; messages: StoredMessage[]}[], activeId: string) =>
          commit(() => store.replaceChats!(entries, activeId)) }),
        ...(store.importChats && { importChats: (value: unknown, owner: string) => commit(() => {
          if (owner !== context.pack.characterId) throw Error('identity-mismatch');
          return store.importChats!(value, owner);
        }) }),
      };
      sessions = Object.freeze(port);
      return sessions;
    });
  }
  const platform: RuntimePlatform = {
    now: () => adapter.now(),
    newId: () => adapter.newId(),
    monotonicMs: () => adapter.monotonicMs(),
    schedule(delayMs, run) {
      return commit(() => {
        if (!Number.isFinite(delayMs) || delayMs < 0 || typeof run !== 'function') throw Error('invalid-runtime-timer');
        let pending = true;
        const cancel = () => {
          if (!pending) return;
          pending = false;
          timers.delete(cancel);
          release();
        };
        const release = adapter.schedule(delayMs, () => {
          if (!pending || signal.aborted) return;
          pending = false;
          timers.delete(cancel);
          run();
        });
        if (pending) timers.add(cancel);
        return cancel;
      });
    },
    openSessions,
    readResource: (key) =>
      commit(() => {
        if (!adapter.readResource) throw Error('resources-unavailable');
        return adapter.readResource(key, context);
      }),
  };
  return Object.freeze(platform);
}

export function createRuntimeCancellation(): RuntimeCancellation {
  let aborted = false;
  const listeners = new Set<() => void>();
  const signal: RuntimeSignal = Object.freeze({
    get aborted() {
      return aborted;
    },
    addEventListener(_event: 'abort', listener: () => void) {
      if (!aborted) listeners.add(listener);
    },
    removeEventListener(_event: 'abort', listener: () => void) {
      listeners.delete(listener);
    },
  });
  return {
    signal,
    abort() {
      if (aborted) return;
      aborted = true;
      for (const listener of listeners) {
        try {
          listener();
        } catch {}
      }
      listeners.clear();
    },
  };
}
