export type Usage = { attempts: number; success: number; failed: number; lastLatencyMs?: number; lastError?: string };
export type AbortHandle<Signal extends { aborted: boolean }> = { signal: Signal; abort(): void };
export type JobState<Signal extends { aborted: boolean }> = {
  stopped?: boolean;
  epoch: number;
  jobs: Map<string, AbortHandle<Signal>>;
  pendingJobs: Set<Promise<unknown>>;
};

export function noteUser(data: { proactive: { lastChat: number; unanswered: number; pendingReply?: unknown } }, now: number): void {
  delete data.proactive.pendingReply;
  data.proactive.lastChat = now;
  data.proactive.unanswered = 0;
}

export function clearPending(data: {
  proactive?: { lastChat: number; pendingReply?: unknown };
  pending: unknown[];
  pendingRefs?: unknown[];
  pendingUncollected?: number;
  memoryPaused: boolean;
  qqInbox?: { status: string; media: unknown[]; error?: string }[];
  outbox: { status: string; kind: string }[];
}): void {
  if (data.proactive) delete data.proactive.pendingReply;
  data.pending = [];
  if (data.pendingRefs !== undefined) data.pendingRefs = [];
  if (data.pendingUncollected !== undefined) data.pendingUncollected = 0;
  data.memoryPaused = false;
  for (const row of data.qqInbox || [])
    if (['pending', 'generating'].includes(row.status)) {
      row.status = 'expired';
      row.media = [];
      row.error = '聊天记录已清理，请重新发送消息';
    }
  for (const row of data.outbox)
    if (row.status === 'pending' && ['reply', 'proactive'].includes(row.kind)) row.status = 'expired';
}

type ChatData = Parameters<typeof clearPending>[0] & { proactive: { lastChat: number } };
type CompanionOwner = {
  memoryCleared?: number;
  lastMood?: { plan: unknown; time: number } | null;
  mood: { validate(plan: unknown): unknown };
  appearanceRequests: { clear(): void };
  change(update: (data: ChatData) => void): void;
  cancel(role: string): void;
  analyze(assistant: unknown, context: string): Promise<unknown>;
  proactiveService():
    | { cancel(owner: CompanionOwner, reason: string): void; tick(owner: CompanionOwner, now: number): unknown }
    | null
    | undefined;
  reminderService(): { tick(owner: CompanionOwner, now: number): unknown } | null | undefined;
  memoryService(): { afterChat(owner: CompanionOwner, user: unknown, successful: boolean, batch?: unknown[]): void } | null | undefined;
};

export function clearPendingChat(owner: CompanionOwner) {
  owner.proactiveService()?.cancel(owner, '聊天记录已清理');
  owner.appearanceRequests.clear();
  owner.lastMood = null;
  owner.memoryCleared = (owner.memoryCleared || 0) + 1;
  owner.cancel('memory');
  owner.cancel('presentation');
  owner.change(clearPending);
}

export function commitMood(owner: Pick<CompanionOwner, 'lastMood' | 'mood'>, plan: unknown, now: () => number) {
  if (plan) owner.lastMood = { plan: owner.mood.validate(plan), time: now() };
}

export function afterChat(
  owner: CompanionOwner,
  now: () => number,
  user: unknown,
  assistant: unknown,
  context = '',
  successful = true,
  analyzePresentation = false,
  batch?: unknown[],
) {
  owner.change((data) => {
    data.proactive.lastChat = now();
  });
  owner.memoryService()?.afterChat(owner, user, successful, batch);
  if (analyzePresentation) void owner.analyze(assistant, context);
}

export async function tick(owner: CompanionOwner, now: number) {
  await owner.reminderService()?.tick(owner, now);
  return owner.proactiveService()?.tick(owner, now);
}

export function cancel<Signal extends { aborted: boolean }>(
  state: {
    jobs: Map<string, AbortHandle<Signal>>;
    memoryEpoch: number;
    presentationEpoch: number;
    proactiveEpoch?: number;
    memoryCancelReason?: string;
  },
  role: string,
  reason: string,
): void {
  if (role === 'proactive') state.proactiveEpoch = (state.proactiveEpoch || 0) + 1;
  if (role === 'memory') {
    state.memoryEpoch++;
    state.memoryCancelReason = reason;
  }
  if (role === 'presentation') state.presentationEpoch++;
  state.jobs.get(role)?.abort();
}

export function recordUsage(
  data: { usage: Record<string, Usage> },
  role: string,
  result: { success: boolean; latency?: number; error?: string },
): void {
  const usage = (data.usage[role] ||= { attempts: 0, success: 0, failed: 0 });
  usage.attempts++;
  if (result.success) {
    usage.success++;
    usage.lastLatencyMs = result.latency;
    usage.lastError = '';
  } else {
    usage.failed++;
    usage.lastError = result.error;
  }
}

export function canRecordUsage<Memory, Proactive>(
  role: string,
  state: {
    dialogue?: { enabled: boolean; owner: unknown } | null;
    dialogueOwner: unknown;
    aborted: boolean;
    proactiveManaged: boolean;
    proactiveEpoch: number | undefined;
    currentProactiveEpoch: number | undefined;
    proactive: Proactive;
    currentProactive: () => Proactive;
    proactiveSendAborted: () => boolean | undefined;
    stopped?: boolean;
    memory: Memory;
    currentMemory: () => Memory;
    memoryEpoch: number;
    currentMemoryEpoch: number;
    memoryCancelReason?: string;
  },
): boolean {
  if (['dialogue', 'presentation'].includes(role) && state.dialogue)
    return state.dialogue.enabled && state.dialogue.owner === state.dialogueOwner && !state.aborted;
  if (role === 'proactive' && state.proactiveManaged)
    return (
      state.proactiveEpoch === state.currentProactiveEpoch &&
      state.proactive === state.currentProactive() &&
      state.proactiveSendAborted() === false
    );
  return (
    role !== 'memory' ||
    (!state.stopped &&
      state.memory === state.currentMemory() &&
      (state.memoryEpoch === state.currentMemoryEpoch || state.memoryCancelReason === 'manual'))
  );
}

export function summary(state: {
  memoryContext: string;
  proactive: { owner?: string; status(): unknown } | null | undefined;
  memory: { owner?: string } | null | undefined;
  reminders: { owner?: string } | null | undefined;
  revision: number;
  error: string;
  memories: number;
  events: number;
  pendingCount: number;
  normalPendingCount?: number;
  pendingRefCount?: number;
  issueRefCount?: number;
  uncollectedCount?: number;
  issueCount?: number;
  issueReasons?: string[];
  issueBatch?: { count: number; reasons: string[]; snapshotHash: string } | null;
  memoryContextAllowed?: boolean;
  memoryPaused: boolean;
  busy: string[];
  qqEnabled: boolean;
  qqStatus: unknown;
}) {
  return {
    memoryContext: state.memoryContext,
    proactiveEnabled: !!state.proactive,
    proactiveOwner: state.proactive?.owner || null,
    proactiveStatus: state.proactive?.status() || { reason: '插件已停用' },
    memoryEnabled: !!state.memory,
    memoryOwner: state.memory?.owner || null,
    remindersEnabled: !!state.reminders,
    reminderOwner: state.reminders?.owner || null,
    revision: state.revision,
    error: state.error,
    memories: state.memories,
    events: state.events,
    pendingCount: state.pendingCount,
    ...(state.normalPendingCount !== undefined ? { normalPendingCount: state.normalPendingCount } : {}),
    ...(state.pendingRefCount !== undefined ? { pendingRefCount: state.pendingRefCount } : {}),
    ...(state.issueRefCount !== undefined ? { issueRefCount: state.issueRefCount } : {}),
    ...(state.uncollectedCount !== undefined ? { uncollectedCount: state.uncollectedCount } : {}),
    ...(state.issueCount !== undefined ? { issueCount: state.issueCount } : {}),
    ...(state.issueReasons !== undefined ? { issueReasons: state.issueReasons } : {}),
    ...(state.issueBatch !== undefined ? { issueBatch: state.issueBatch } : {}),
    ...(state.memoryContextAllowed !== undefined ? { memoryContextAllowed: state.memoryContextAllowed } : {}),
    memoryPaused: state.memoryPaused,
    busy: state.busy,
    qqEnabled: state.qqEnabled,
    qqStatus: state.qqStatus,
  };
}

export function trackJob<Signal extends { aborted: boolean }, Result>(
  state: JobState<Signal>,
  run: () => Promise<Result>,
): Promise<Result> {
  if (state.stopped) return Promise.reject(new Error('角色任务已停止'));
  const task = run();
  state.pendingJobs.add(task);
  task.then(
    () => state.pendingJobs.delete(task),
    () => state.pendingJobs.delete(task),
  );
  return task;
}

export async function runJob<Signal extends { aborted: boolean }, Result>(
  state: JobState<Signal>,
  role: string,
  ports: {
    controller(): AbortHandle<Signal>;
    now(): number;
    changed(): void;
    canRecord(controller: AbortHandle<Signal>): boolean;
    record(result: { success: boolean; latency?: number; error?: string }): void;
    fatal(): boolean;
  },
  run: (signal: Signal) => Promise<Result>,
): Promise<Result | null> {
  if (state.jobs.has(role)) return null;
  const controller = ports.controller(),
    epoch = state.epoch;
  state.jobs.set(role, controller);
  ports.changed();
  const start = ports.now();
  try {
    const result = await run(controller.signal);
    if (controller.signal.aborted || epoch !== state.epoch) throw new Error('已取消');
    try {
      if (ports.canRecord(controller)) ports.record({ success: true, latency: ports.now() - start });
    } catch {}
    return result;
  } catch (error) {
    if (!state.stopped && !ports.fatal())
      try {
        if (ports.canRecord(controller))
          ports.record({
            success: false,
            error: controller.signal.aborted
              ? '已取消'
              : String((error as { message?: unknown }).message).slice(0, 240),
          });
      } catch {}
    throw error;
  } finally {
    if (state.jobs.get(role) === controller) state.jobs.delete(role);
    if (!state.stopped) ports.changed();
  }
}

export function viewData<
  Data extends {
    pending?: unknown;
    pendingRefs?: unknown;
    qqInbox?: { media?: unknown; replyContext?: unknown }[];
    outbox: { media?: unknown; replyContext?: unknown }[];
    image: object;
    routes: Record<string, object>;
  },
>(data: Data, secret: (role: string) => { hasKey: boolean; keyPersisted: boolean }): Data {
  delete data.pending;
  delete data.pendingRefs;
  for (const row of [...(data.qqInbox || []), ...data.outbox]) {
    delete row.media;
    delete row.replyContext;
  }
  data.image = { ...data.image, ...secret('image') };
  data.routes = Object.fromEntries(
    Object.entries(data.routes).map(([role, config]) => [role, { ...config, ...secret(role) }]),
  );
  return data;
}
