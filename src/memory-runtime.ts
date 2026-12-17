import { forget, putMemory, type MemoryData, type MemoryInput, type MemoryPorts } from './companion-store';
import { copy } from './snapshot-value';

type Pending = { id: string; text: string; time: number };
type RuntimeData = Omit<MemoryData, 'pending'> & {
  pending: Pending[];
  automaticMemory: boolean;
  memoryPaused: boolean;
  routes: { memory: { enabled: boolean } };
};

const extractionSize = 6;

export function extractionDue(data: Pick<RuntimeData, 'pending' | 'memoryPaused'>): boolean {
  return data.pending.length >= extractionSize && !data.memoryPaused;
}

export function extractionRows(
  data: Pick<RuntimeData, 'pending'>,
  explicit: string | undefined,
  sourceId: string | undefined,
  randomId: () => string,
  now: () => number,
): Pending[] {
  return explicit
    ? [{ id: sourceId || randomId(), text: String(explicit).slice(0, 2000), time: now() }]
    : copy(data.pending.slice(0, extractionSize));
}

export function recordChat(
  data: RuntimeData,
  user: Pending,
  used: string[],
  successful: boolean,
  now: () => number,
): void {
  for (const memory of data.memories)
    if (used.includes(memory.id)) {
      memory.updated = now();
      memory.mentions++;
    }
  if (successful && data.automaticMemory && data.routes.memory.enabled) {
    if (data.pending.length >= 60) {
      data.memoryPaused = true;
      return;
    }
    data.pending.push({ id: user.id, text: user.text, time: user.time });
  }
}

export function applyExtraction<Event extends { enabled: boolean; memoryId?: string; title: string; when: string }>(
  data: Omit<RuntimeData, 'events'> & { events: Event[] },
  result: (MemoryInput & { sourceId?: string; event?: unknown })[],
  rows: Pending[],
  explicit: boolean,
  ports: MemoryPorts,
  now: () => number,
  makeEvent: (event: unknown, memoryId: string, sourceId: string | undefined) => Event,
): void {
  for (const item of result) {
    const memory = putMemory(data, { ...item, sources: [item.sourceId], pinned: explicit }, ports, now());
    if (memory && item.event && data.events.length < 200) {
      try {
        const event = makeEvent(item.event, memory.id, item.sourceId);
        if (!data.events.some((old) => old.title === event.title && old.when === event.when)) data.events.push(event);
      } catch {}
    }
  }
  if (!explicit) data.pending = data.pending.filter((row) => !rows.some((source) => source.id === row.id));
  data.memoryPaused = false;
}

export async function extractMemory<Config, Result>(ports: {
  enabled: boolean;
  busy: boolean;
  config: Config;
  rows(): Pending[];
  request(config: Config, rows: Pending[]): Promise<Result>;
  live(): boolean;
  epoch(): number;
  clearedVersion(): number;
  cancelReason(): string | undefined;
  apply(result: Result, rows: Pending[]): void;
  pause(): void;
  sync(): void;
}): Promise<void> {
  if (!ports.enabled) throw Error('请先配置并启用记忆模型');
  if (ports.busy) throw Error('记忆整理正在进行');
  const rows = ports.rows();
  if (!rows.length) return;
  const version = ports.epoch(),
    cleared = ports.clearedVersion();
  try {
    const result = await ports.request(ports.config, rows);
    if (!ports.live() || version !== ports.epoch()) return;
    ports.apply(result, rows);
    ports.sync();
  } catch (error) {
    if (
      ports.live() &&
      cleared === ports.clearedVersion() &&
      (version === ports.epoch() || ports.cancelReason() === 'manual')
    )
      ports.pause();
    throw error;
  }
}

type RouteConfig = { enabled: boolean; provider: string; baseUrl: string; [key: string]: unknown };
type CommandData = Omit<RuntimeData, 'routes'> & { routes: { memory: RouteConfig } };
type CommandInput = Record<string, unknown> & { sources?: unknown[]; topics?: unknown; pinned?: boolean };
type CommandStore = {
  data: CommandData;
  revision: number;
  explain(query: string): Promise<Record<string, unknown>> | Record<string, unknown>;
};
type CommandEngine<Signal> = {
  resume(): void;
  search(
    role: unknown,
    store: CommandStore,
    query: string,
    options: { signal?: Signal },
  ): Promise<Record<string, unknown>>;
  share(role: unknown, store: CommandStore, id: unknown, scope: unknown): void;
  link(role: unknown, store: CommandStore, input: CommandInput): void;
  retry(): Promise<unknown>;
  rebuild(role: unknown, store: CommandStore, signal: Signal): Promise<unknown>;
  forget(role: unknown, id: unknown): void;
  sync(role: unknown, store: CommandStore): void;
};
type CommandContext<Signal, Key> = {
  store: CommandStore;
  memoryEpoch: number;
  memoryContext: unknown;
  roleId: unknown;
  memoryEngine?: CommandEngine<Signal> | null;
  jobs: { has(role: string): boolean };
  secrets: { get(role: string): Key; set(role: string, key: Key): void };
  moodRoutes: {
    listModels(config: RouteConfig, key: Key, signal: Signal): Promise<unknown>;
    extract(config: RouteConfig, key: Key, rows: Pending[], signal: Signal): Promise<unknown>;
  };
  cancel(role: string, reason?: string): void;
  change(callback: (data: CommandData) => void): void;
  view(): unknown;
  job<Result>(role: string, run: (signal: Signal) => Promise<Result>): Promise<Result>;
};
type CommandPorts<Signal, Key> = {
  owner: string;
  signal?: Signal;
  assert(input: CommandInput): void;
  live(): boolean;
  track<Result>(run: () => Promise<Result>): Promise<Result>;
  extract(text?: string, sourceId?: unknown): Promise<unknown>;
  prepare(input: CommandInput, current: RouteConfig, key: Key): { config: RouteConfig; key: Key };
  anySignal(jobSignal: Signal, signal?: Signal): Signal;
  memory: MemoryPorts;
  now(): number;
};

export async function memoryCommand<Signal, Key>(
  context: CommandContext<Signal, Key>,
  command: string,
  input: CommandInput,
  ports: CommandPorts<Signal, Key>,
): Promise<unknown> {
  const c = context;
  ports.assert(input);
  if (command === 'memory:preview')
    return ports.track(async () => {
      if (input.memoryOwner !== ports.owner) throw Error('记忆插件入口已改变，请重新打开记忆页面。');
      if (typeof input.query !== 'string' || input.query.length > 2000 || !input.query.trim())
        throw Error('请输入要预览的话，最多2000字');
      const revision = c.store.revision,
        epoch = c.memoryEpoch,
        memoryContext = c.memoryContext;
      const current = () => {
        ports.assert(input);
        if (
          input.memoryContext !== memoryContext ||
          c.memoryContext !== memoryContext ||
          input.revision !== revision ||
          c.store.revision !== revision ||
          c.memoryEpoch !== epoch
        )
          throw Error('记忆或角色已改变，请刷新后重新预览。');
      };
      current();
      c.memoryEngine?.resume();
      const result = c.memoryEngine
        ? await c.memoryEngine.search(c.roleId, c.store, input.query, { signal: ports.signal })
        : await c.store.explain(input.query);
      current();
      return { ...result, memoryOwner: ports.owner, memoryContext, revision };
    });
  if (command === 'memory:share' || command === 'memory:link' || command === 'memory:sync') {
    if (!c.memoryEngine) throw Error('请从平台入口使用增强记忆');
    c.cancel('memory', 'mutation');
    if (command === 'memory:share') c.memoryEngine.share(c.roleId, c.store, input.id, input.scope);
    if (command === 'memory:link') c.memoryEngine.link(c.roleId, c.store, input);
    if (command === 'memory:sync') await c.memoryEngine.retry();
    return c.view();
  }
  if (command === 'memory:rebuild') {
    if (input.confirmed !== true) throw Error('请先确认本次向量重建的条数与服务');
    if (!c.memoryEngine) throw Error('请从平台入口使用增强记忆');
    return ports.track(() =>
      c.job('memory-index', (jobSignal) =>
        c.memoryEngine!.rebuild(c.roleId, c.store, ports.anySignal(jobSignal, ports.signal)),
      ),
    );
  }
  if (command === 'memory:index-cancel') {
    c.cancel('memory-index');
    return c.view();
  }
  if (command === 'memory:settings') {
    c.cancel('memory', 'mutation');
    c.change((data) => {
      data.automaticMemory = input.enabled === true;
      if (!data.automaticMemory) data.pending = [];
    });
  } else if (command === 'memory:remember') {
    if (typeof input.text !== 'string' || input.text.length > 2000 || !input.text.trim())
      throw Error('请输入要记住的内容，最多2000字');
    await ports.extract(input.text, input.sourceId);
  } else if (command === 'memory:retry') {
    c.change((data) => {
      data.memoryPaused = false;
    });
    await ports.extract();
  } else if (command === 'memory:save') {
    c.cancel('memory', 'mutation');
    c.change((data) => {
      if (input.id) {
        const memory = data.memories.find((row) => row.id === input.id);
        if (!memory) throw Error('记忆不存在');
        if (typeof input.text === 'string') {
          if (!input.text.trim() || input.text.length > 600) throw Error('记忆须为1–600字');
          const fingerprint = ports.memory.hash(input.text.trim());
          if (fingerprint !== memory.fingerprint && !data.forgotten.includes(memory.fingerprint)) {
            if (data.forgotten.length >= 10000) throw Error('遗忘标记已满');
            data.forgotten.push(memory.fingerprint);
          }
          memory.text = input.text.trim();
          memory.fingerprint = fingerprint;
        }
        if (typeof input.pinned === 'boolean') memory.pinned = input.pinned;
        memory.updated = ports.now();
      } else putMemory(data, { ...input, pinned: true, sources: ['manual'] }, ports.memory, ports.now());
    });
  } else if (command === 'memory:delete') {
    c.cancel('memory', 'mutation');
    if (!c.store.data.memories.some((memory) => memory.id === input.id)) throw Error('记忆不存在');
    c.memoryEngine?.forget(c.roleId, input.id);
    c.change((data) => {
      forget(data, input.id as string, ports.memory);
    });
  } else if (command === 'route:cancel') c.cancel('memory');
  else if (command === 'route:save') {
    if (input.provider === 'jev') throw Error('记忆整理需要文本生成模型');
    const oldKey = c.secrets.get('memory'),
      prepared = ports.prepare(input, c.store.data.routes.memory, oldKey);
    c.cancel('memory', 'mutation');
    c.secrets.set('memory', prepared.key);
    try {
      c.change((data) => {
        data.routes.memory = prepared.config;
      });
    } catch (error) {
      c.secrets.set('memory', oldKey);
      throw error;
    }
  } else if (command === 'route:models' || command === 'route:test') {
    if (c.jobs.has('memory')) throw Error('该分区正在请求，请先取消');
    const { config, key } = ports.prepare(
      { ...input, enabled: command === 'route:test' },
      c.store.data.routes.memory,
      c.secrets.get('memory'),
    );
    if (config.provider === 'jev') throw Error('记忆整理需要文本生成模型');
    if (!config.baseUrl) throw Error('请填写接口地址');
    const start = ports.now(),
      result = await ports.track(() =>
        c.job('memory', (jobSignal) =>
          command === 'route:models'
            ? c.moodRoutes.listModels(config, key, jobSignal)
            : c.moodRoutes.extract(
                config,
                key,
                [{ id: 'probe', text: '我喜欢喝温水。', time: ports.now() }],
                jobSignal,
              ),
        ),
      );
    if (!ports.live()) throw Error('记忆插件已停用');
    return command === 'route:models' ? result : { latencyMs: ports.now() - start };
  } else throw Error('未知记忆操作');
  if (c.memoryEngine) c.memoryEngine.sync(c.roleId, c.store);
  return c.view();
}
