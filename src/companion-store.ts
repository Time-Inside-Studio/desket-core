import { describe } from './memory-concepts';
import * as Proactive from './proactive-config';
import * as Limits from './generation-limits';
import { modelPrompts } from './model-prompts';
import { parse } from './important-events';

export const MAX_PENDING_TEXT = 60;
export const MAX_PENDING_REFS = 60; // Provisional capacity matching 1 extra working set; kept well under 8 MiB file limit.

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
    useMemories: true,
    memoryNotices: true,
    deletedIds: [] as string[],
    memories: [] as Memory[],
    forgotten: [] as string[],
    pending: [] as Fields[],
    pendingRefs: [] as PendingRef[],
    pendingUncollected: 0,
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
  data: CompanionData & { memoryContextConsent?: string },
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
  if (data.memoryContextConsent !== undefined && (typeof data.memoryContextConsent !== 'string' || data.memoryContextConsent.length > 128)) {
    throw new Error('记忆上下文授权格式无效');
  }
  if (data.pendingRefs !== undefined) {
    if (!Array.isArray(data.pendingRefs) || data.pendingRefs.length > MAX_PENDING_REFS) {
      throw new Error('记忆引用格式无效');
    }
    for (const ref of data.pendingRefs) ports.assert('pendingRef', ref, '记忆引用格式无效');
  }
  if (
    data.pendingUncollected !== undefined &&
    (!Number.isSafeInteger(data.pendingUncollected) || data.pendingUncollected < 0)
  ) {
    throw new Error('记忆引用格式无效');
  }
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

export type MemoryOrigin = {
  sessionId: string;
  timelineId: string;
  timelineOrder: number | null;
  startedAt: number;
};
export const memoryKinds = ['fact', 'preference', 'stage', 'experience', 'relationship', 'boundary', 'emotion', 'event'] as const;
export type MemoryKind = typeof memoryKinds[number];
export const memoryIssueCodes = [
  'invalid-shape',
  'invalid-source',
  'invalid-text',
  'invalid-quote',
  'invalid-field',
  'invalid-event',
  'conflict',
  'unattributable',
  'truncated',
  'refused',
  'unfinished-wrapper',
  'reasoning-only',
  'missing',
  'empty',
  'invalid-json',
  'invalid-memory',
] as const;
export type MemoryIssueCode = typeof memoryIssueCodes[number];
export type Memory = {
  origin?: MemoryOrigin;
  kind?: MemoryKind;
  expiresAt?: number;
  supersedes?: string;
  retired?: boolean;
  review?: boolean;
  confirmed?: boolean;
  lastRecalledAt?: number;
  sourceTime?: number;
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
export type MemoryContextRef = {
  id: string;
  time: number;
  sequence: number;
  turnId?: string;
};
export type PendingRef = {
  origin: MemoryOrigin;
  id: string;
  time: number;
  consent?: string;
  issue?: MemoryIssueCode;
  contextRefs?: MemoryContextRef[];
  contextConsent?: string;
};
export type MemoryData = {
  memories: Memory[];
  forgotten: string[];
  pending: unknown[];
  pendingRefs?: PendingRef[];
  pendingUncollected?: number;
  deletedIds?: string[];
  useMemories?: boolean;
  memoryNotices?: boolean;
  memoryConsent?: string;
  memoryContextConsent?: string;
  events: { enabled: boolean; memoryId?: string }[];
};
export type MemoryInput = {
  origin?: MemoryOrigin;
  kind?: string;
  explicit?: boolean;
  review?: boolean;
  supersedes?: string;
  sourceTime?: number;
  text?: unknown;
  topics?: unknown;
  importance?: unknown;
  sources?: unknown[];
  atomicSources?: boolean;
  pinned?: boolean;
};
export type MemoryPorts = { hash(value: string): string; randomId(): string; byteLength(value: string): number };

// Preserve qualifiers and the actual object. Topic classes are useful for retrieval only.
function factText(text: string) {
  return text.normalize('NFKC').trim().replace(/^(?:我|用户)(?=爱喝|爱吃|喜欢|讨厌|不能|不喜欢)/, '').replace(/[。.!！]+$/, '')
    .replace(/^(爱喝|喜欢喝)/, '喜欢喝').replace(/^(爱吃|喜欢吃)/, '喜欢吃');
}

export function memoryKind(text: string, hint?: string): MemoryKind {
  if (/过敏|忌口|不要叫|别叫|不想被|不能吃|不能喝/.test(text)) return 'boundary';
  if (hint === 'experience' || hint === 'relationship') return hint;
  if (/我们一起|我们第一次|共同经历/.test(text)) return 'experience';
  if (/叫我|称呼|我们的关系/.test(text)) return 'relationship';
  if (/心情|难过|焦虑|不开心/.test(text)) return 'emotion';
  if (/最近|正在|这周|本周|准备考试|备考/.test(text)) return 'stage';
  if (/喜欢|爱喝|爱吃|讨厌/.test(text)) return 'preference';
  return memoryKinds.find(kind => kind === hint) ?? 'fact';
}

// Milliseconds from the source turn. Short-lived observations remain visible in history.
const dayMs = 86_400_000;
const lifetimeDays: Partial<Record<MemoryKind, number>> = { emotion: 2, stage: 30, event: 7 };
export function classify(memory: Memory, hint?: string, since = memory.created) {
  memory.kind = memoryKind(memory.text, hint);
  const days = lifetimeDays[memory.kind];
  if (days) memory.expiresAt = since + days * dayMs;
  else delete memory.expiresAt;
}

function mergeSources(existing: string[], incoming: string[], atomic: boolean, max = 12): string[] {
  if (!atomic) return [...new Set([...existing, ...incoming])].slice(-max);
  const existingSet = new Set(existing);
  const additions = [...new Set(incoming)].filter((source) => !existingSet.has(source));
  if (existing.length + additions.length <= max) return [...existing, ...additions];
  // Never truncate a paired evidence group into a half-pair.
  return existing.slice();
}

export function putMemory(data: MemoryData, input: MemoryInput, ports: MemoryPorts, now: number): Memory | null {
  const text = String(input.text || '').trim();
  if (!text || text.length > 600) throw new Error('记忆须为 1–600 字');
  const fingerprint = ports.hash(text);
  const normalized = factText(text);
  const mark = ports.hash('exact:' + normalized);
  const isReview = input.review === true;
  const effectiveExplicit = input.explicit === true && !isReview;
  const inputSourceTime =
    typeof input.sourceTime === 'number' && Number.isFinite(input.sourceTime) ? input.sourceTime : undefined;
  const incomingSources = (input.sources || []).filter((source): source is string => typeof source === 'string' && source.length > 0);
  const atomicSources = input.atomicSources === true;
  // Legacy broad marks still protect old profiles. A deliberate user entry can override them.
  const blocked = [fingerprint, mark, ...describe(text).keys.map(key => ports.hash('fact:' + key))];
  if (!effectiveExplicit && blocked.some(key => data.forgotten.includes(key))) return null;
  if (effectiveExplicit) data.forgotten = data.forgotten.filter(key => key !== fingerprint && key !== mark);

  const sameFact = (memory: Memory) =>
    !memory.retired &&
    memory.origin?.sessionId === input.origin?.sessionId &&
    (memory.fingerprint === fingerprint || factText(memory.text) === normalized);
  const existingConfirmed = data.memories.find(
    memory => sameFact(memory) && !memory.review && !data.memories.some(row => row.supersedes === memory.id && !row.review),
  );
  const existingReview = data.memories.find(memory => sameFact(memory) && !!memory.review);

  // Risky/review candidates never boost, merge sources into, pin, or alter an existing formal memory.
  if (isReview) {
    if (existingConfirmed) return null;
    if (existingReview) {
      existingReview.updated = now;
      existingReview.sources = mergeSources(existingReview.sources, incomingSources, atomicSources);
      return existingReview;
    }
  } else if (existingConfirmed) {
    existingConfirmed.mentions++;
    if (effectiveExplicit) {
      existingConfirmed.review = false;
      existingConfirmed.confirmed = true;
    }
    classify(existingConfirmed, existingConfirmed.kind, now);
    existingConfirmed.updated = now;
    if (inputSourceTime !== undefined && (existingConfirmed.sourceTime === undefined || inputSourceTime >= existingConfirmed.sourceTime)) {
      existingConfirmed.sourceTime = inputSourceTime;
    }
    existingConfirmed.pinned ||= input.pinned === true;
    existingConfirmed.sources = mergeSources(existingConfirmed.sources, incomingSources, atomicSources);
    return existingConfirmed;
  } else if (existingReview) {
    if (effectiveExplicit) {
      existingReview.review = false;
      existingReview.confirmed = true;
      existingReview.pinned ||= input.pinned === true;
      if (input.supersedes) existingReview.supersedes = input.supersedes;
      if (inputSourceTime !== undefined && (existingReview.sourceTime === undefined || inputSourceTime >= existingReview.sourceTime)) {
        existingReview.sourceTime = inputSourceTime;
      }
      classify(existingReview, existingReview.kind, now);
    }
    existingReview.updated = now;
    existingReview.sources = mergeSources(existingReview.sources, incomingSources, atomicSources);
    return existingReview;
  }

  const initialSources = [...new Set(incomingSources)];
  if (atomicSources && initialSources.length > 12) return null;

  const memory: Memory = {
    id: ports.randomId(),
    ...(input.origin ? { origin: input.origin } : {}),
    ...(effectiveExplicit ? { confirmed: true } : {}),
    ...(isReview ? { review: true } : {}),
    ...(input.supersedes ? { supersedes: input.supersedes } : {}),
    ...(inputSourceTime !== undefined ? { sourceTime: inputSourceTime } : {}),
    fingerprint,
    text,
    topics: Array.isArray(input.topics)
      ? input.topics
          .filter((topic): topic is string => typeof topic === 'string')
          .slice(0, 8)
          .map((topic) => topic.slice(0, 40))
      : [],
    importance: Math.max(0, Math.min(100, Number(input.importance) || 50)),
    sources: initialSources.slice(0, 12),
    pinned: !isReview && input.pinned === true,
    created: now,
    updated: now,
    mentions: 0,
  };
  classify(memory, input.kind);
  // Storing a review item must never evict any formal memory or mutate the list on failure.
  if (isReview && (data.memories.length >= 1000 || ports.byteLength(JSON.stringify([...data.memories, memory])) > 4 * 1024 * 1024)) {
    throw new Error('记忆容量已满，无法保存待确认记忆，请先清理');
  }
  data.memories.push(memory);
  while (data.memories.length > 1000 || ports.byteLength(JSON.stringify(data.memories)) > 4 * 1024 * 1024) {
    const removable = data.memories.filter(
      (row) => !row.pinned && !data.events.some((event) => event.enabled && event.memoryId === row.id),
    );
    const weight = (row: Memory) =>
      row.importance + Math.min(20, row.mentions * 2) + Math.max(0, 20 - (now - row.updated) / 86400000);
    removable.sort((left, right) => weight(left) - weight(right) || left.updated - right.updated);
    const victim = removable[0];
    if (!victim || victim.id === memory.id) {
      data.memories = data.memories.filter((row) => row.id !== memory.id);
      throw new Error('记忆容量已满且没有更低权重的可淘汰项，请清理或取消置顶');
    }
    data.memories = data.memories.filter((row) => row.id !== victim.id);
  }
  return memory;
}

export function forget(data: MemoryData, id: string, ports: Pick<MemoryPorts, 'hash'>, undo = false): true {
  const memory = data.memories.find((row) => row.id === id);
  if (!memory) throw new Error('记忆不存在');
  const marks = [memory.fingerprint, ports.hash('exact:' + factText(memory.text))];
  const deleted = new Set(data.deletedIds);
  deleted.add(id);
  if (deleted.size > 10000) throw new Error('删除记录已满');

  if (data.forgotten.length + marks.length > 10000) throw new Error('遗忘标记已满，请先导出并整理资料');
  data.forgotten = [...new Set([...data.forgotten, ...marks])];
  if (!undo && !memory.review && memory.supersedes) {
    const previous = data.memories.find(row => row.id === memory.supersedes);
    if (previous) previous.retired = true;
  }
  data.memories = data.memories.filter((row) => row.id !== id);
  data.deletedIds = [...deleted];
  const matchesMemorySource = (pending: { id: string; origin?: MemoryOrigin }) => {
    if (!memory.sources.includes(pending.id)) return true;
    if (memory.origin?.sessionId) {
      return !(
        pending.origin?.sessionId === memory.origin.sessionId &&
        (memory.origin.timelineId === undefined || pending.origin?.timelineId === memory.origin.timelineId)
      );
    }
    return !!pending.origin?.sessionId;
  };
  data.pending = data.pending.filter((row) => matchesMemorySource(row as { id: string; origin?: MemoryOrigin }));
  if (data.pendingRefs) {
    data.pendingRefs = data.pendingRefs.filter((ref) => matchesMemorySource(ref));
  }
  data.events = data.events.filter(event => event.memoryId !== id || event.enabled || (event as { confirmed?: boolean }).confirmed);
  return true;
}
