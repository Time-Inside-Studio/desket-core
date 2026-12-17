import { describe } from './memory-concepts';
import * as Proactive from './proactive-config';
import * as Limits from './generation-limits';
import { modelPrompts } from './model-prompts';
import { parse } from './important-events';

type Fields = Record<string, any>;
type Occurrence = { generation: string; delivery: string; channels?: Record<string, { status: string }> };
export function defaults() {
  return {
    version: 1,
    image: { baseUrl: '', model: '' },
    routes: {
      presentation: {
        prompt: '',
        provider: 'jev',
        baseUrl: 'https://api.typesafe.ai/v1',
        model: 'jev-latest',
        enabled: false,
        maxOutputTokens: Limits.DEFAULT_PLAN_TOKENS,
        timeoutMs: Limits.DEFAULT_PLAN_TIMEOUT,
      },
      memory: { prompt: '', provider: 'chat', baseUrl: '', model: '', enabled: false },
    },
    automaticMemory: true,
    memories: [] as Memory[],
    forgotten: [] as string[],
    pending: [] as Fields[],
    memoryPaused: false,
    outbox: [] as Fields[],
    events: [] as Fields[],
    occurrences: {} as Record<string, Occurrence>,
    usage: {} as Fields,
    proactiveConfig: Proactive.defaults(),
    proactive: Proactive.state({ day: '', attempts: 0, next: 0, lastChat: 0 }),
  };
}

type CompanionData = ReturnType<typeof defaults>;
export function validate(
  data: CompanionData,
  ports: { assert(schema: string, value: unknown, message: string): void; byteLength(text: string): number },
) {
  if (data?.image !== undefined) ports.assert('image', data.image, '生图设置格式无效');
  ports.assert('companion', data, '陪伴资料格式无效或超出容量');
  if (ports.byteLength(JSON.stringify(data.memories)) > 4 * 1024 * 1024) throw new Error('陪伴资料超出容量');
  for (const memory of data.memories) ports.assert('memory', memory, '记忆格式无效');
  for (const role of ['presentation', 'memory'] as const) {
    const route = data.routes[role];
    if (role === 'memory' && route.provider === 'jev') throw new Error('模型分区格式无效');
    modelPrompts.validate(route.prompt === undefined ? '' : route.prompt);
  }
  Limits.planningLimit(data.routes.presentation.maxOutputTokens);
  Limits.planningTimeout(data.routes.presentation.timeoutMs);
  for (const row of data.pending) ports.assert('pending', row, '记忆设置格式无效');
  for (const mark of data.forgotten) ports.assert('forgotten', mark, '记忆设置格式无效');
  for (const event of data.events) ports.assert('event', event, '事件格式无效');
  for (const event of data.events) parse(event.when);
  for (const record of Object.values(data.occurrences)) ports.assert('occurrence', record, '事件执行记录无效');
  if (data.proactiveConfig !== undefined) Proactive.config(data.proactiveConfig);
  Proactive.validateState(Proactive.state(data.proactive));
  ports.assert('proactive', data.proactive, '机器人调度资料无效');
}

export function recover(data: CompanionData, legacyChannel?: Fields) {
  for (const role of ['presentation', 'memory'] as const) data.routes[role].prompt ??= '';
  data.image ||= { baseUrl: '', model: '' };
  data.routes.presentation.maxOutputTokens ??= Limits.DEFAULT_PLAN_TOKENS;
  data.routes.presentation.timeoutMs ??= Limits.DEFAULT_PLAN_TIMEOUT;
  for (const job of Object.values(data.occurrences)) {
    if (job.generation === 'running') job.generation = 'failed';
    if (job.delivery === 'sending') job.delivery = 'uncertain';
    for (const channel of Object.values(job.channels || {}))
      if (channel.status === 'sending') channel.status = 'uncertain';
  }
  data.proactiveConfig = Proactive.config(data.proactiveConfig || Proactive.legacy(legacyChannel));
  data.proactive = Proactive.state(data.proactive);
  const task = data.proactive.task;
  if (task && ['generating', 'sending', 'queued'].includes(task.status)) {
    task.status = task.status === 'generating' ? 'failed' : 'uncertain';
    data.proactive.lastResult = '上次任务已中断，不自动重发';
    return task.id as string;
  }
}

export type Memory = {
  id: string;
  fingerprint: string;
  text: string;
  topics: string[];
  importance: number;
  sources: string[];
  pinned: boolean;
  created: number;
  updated: number;
  mentions: number;
};
export type MemoryData = {
  memories: Memory[];
  forgotten: string[];
  pending: unknown[];
  events: { enabled: boolean; memoryId?: string }[];
};
export type MemoryInput = {
  text?: unknown;
  topics?: unknown;
  importance?: unknown;
  sources?: unknown[];
  pinned?: boolean;
};
export type MemoryPorts = { hash(value: string): string; randomId(): string; byteLength(value: string): number };

function keys(text: string): string[] {
  return describe(text).keys;
}

export function putMemory(data: MemoryData, input: MemoryInput, ports: MemoryPorts, now: number): Memory | null {
  const text = String(input.text || '').trim();
  if (!text || text.length > 600) throw new Error('记忆须为 1–600 字');
  const fingerprint = ports.hash(text),
    facts = keys(text);
  if (data.forgotten.includes(fingerprint) || facts.some((key) => data.forgotten.includes(ports.hash('fact:' + key))))
    return null;
  const existing = data.memories.find(
    (memory) =>
      memory.fingerprint === fingerprint || (facts.length > 0 && keys(memory.text).join('|') === facts.join('|')),
  );
  if (existing) {
    existing.mentions++;
    existing.updated = now;
    existing.pinned ||= input.pinned === true;
    existing.sources = [
      ...new Set([
        ...existing.sources,
        ...(input.sources || []).filter((source): source is string => typeof source === 'string'),
      ]),
    ].slice(-12);
    return existing;
  }
  const memory: Memory = {
    id: ports.randomId(),
    fingerprint,
    text,
    topics: Array.isArray(input.topics)
      ? input.topics
          .filter((topic): topic is string => typeof topic === 'string')
          .slice(0, 8)
          .map((topic) => topic.slice(0, 40))
      : [],
    importance: Math.max(0, Math.min(100, Number(input.importance) || 50)),
    sources: (input.sources || []).filter((source): source is string => typeof source === 'string').slice(0, 12),
    pinned: input.pinned === true,
    created: now,
    updated: now,
    mentions: 0,
  };
  data.memories.push(memory);
  while (data.memories.length > 1000 || ports.byteLength(JSON.stringify(data.memories)) > 4 * 1024 * 1024) {
    const removable = data.memories.filter(
      (row) => !row.pinned && !data.events.some((event) => event.enabled && event.memoryId === row.id),
    );
    const weight = (row: Memory) =>
      row.importance + Math.min(20, row.mentions * 2) + Math.max(0, 20 - (now - row.updated) / 86400000);
    removable.sort((left, right) => weight(left) - weight(right) || left.updated - right.updated);
    const victim = removable[0];
    if (!victim || victim.id === memory.id) throw new Error('记忆容量已满且没有更低权重的可淘汰项，请清理或取消置顶');
    data.memories = data.memories.filter((row) => row.id !== victim.id);
  }
  return memory;
}

export function forget(data: MemoryData, id: string, ports: Pick<MemoryPorts, 'hash'>): true {
  const memory = data.memories.find((row) => row.id === id);
  if (!memory) throw new Error('记忆不存在');
  const marks = [memory.fingerprint, ...keys(memory.text).map((key) => ports.hash('fact:' + key))];
  if (data.forgotten.length + marks.length > 10000) throw new Error('遗忘标记已满，请先导出并整理资料');
  data.forgotten = [...new Set([...data.forgotten, ...marks])];
  data.memories = data.memories.filter((row) => row.id !== id);
  data.pending = [];
  return true;
}
