import {
  classify,
  forget,
  MAX_PENDING_REFS,
  MAX_PENDING_TEXT,
  putMemory,
  memoryIssueCodes,
  type MemoryContextRef,
  type MemoryIssueCode,
  type MemoryOrigin,
  type MemoryData,
  type MemoryInput,
  type MemoryPorts,
  type PendingRef,
} from './companion-store';
export type { MemoryContextRef, PendingRef };
import type { MemoryExtractionOutcome } from './model-routes';
import { visible } from './memory-recall';
import { copy } from './snapshot-value';

type Pending = {
  origin?: MemoryOrigin;
  id: string;
  text: string;
  time: number;
  issue?: MemoryIssueCode;
  contextRefs?: MemoryContextRef[];
  contextConsent?: string;
};
type RuntimeData = Omit<MemoryData, 'pending'> & {
  pending: Pending[];
  automaticMemory: boolean;
  memoryPaused: boolean;
  routes: { memory: { enabled: boolean } };
};

type Session = { id: string; timelineId: string; timelineOrder: number | null; createdAt: number; memoryPolicy: string };
export function origin(session?: Session): MemoryOrigin | undefined {
  if (!session) return;
  return { sessionId: session.id, timelineId: session.timelineId, timelineOrder: session.timelineOrder, startedAt: session.createdAt };
}

export function clearSession(data: MemoryData, id: string, ids: string[], removeSaved: boolean, ports: Pick<MemoryPorts, 'hash'>) {
  const sources = new Set(ids);
  data.pending = data.pending.filter(item => {
    const row = item as Pending;
    if (row.origin?.sessionId) return row.origin.sessionId !== id;
    return !sources.has(row.id);
  });
  if (data.pendingRefs) {
    data.pendingRefs = data.pendingRefs.filter(ref => {
      if (ref.origin?.sessionId) return ref.origin.sessionId !== id;
      return !sources.has(ref.id);
    });
  }
  if (!removeSaved) return;
  const victims = data.memories.filter(memory =>
    memory.origin?.sessionId
      ? memory.origin.sessionId === id
      : memory.sources.length > 0 && memory.sources.every(source => sources.has(source)),
  );
  for (const memory of victims) forget(data, memory.id, ports);
}

// Only unambiguous, whole-message commands mutate the user's journal.
export function memoryIntent(text: string) {
  const value = text.trim().replace(/[。！？!?]+$/, '');
  const add = /^(?:请|請)?(?:帮我|幫我)?[记記]住(?:[：:,，\s]+|(?=我))(.{1,600})$/.exec(value)
    ?? /^(?:please )?remember[:：]\s*(.{1,600})$/i.exec(value);
  if (add) return { action: 'remember', text: add[1].trim() } as const;
  const remove = /^(?:请|請)?(?:忘掉|忘[记記]|以[后後][别別]再提)(?:[：:,，\s]+|(?=我?[刚剛]才))(.{1,600})$/.exec(value)
    ?? /^(?:please )?forget[:：]\s*(.{1,600})$/i.exec(value);
  if (remove) return { action: 'forget', text: remove[1].trim() } as const;
  if (/^你[还還][记記]得我(什[么麼]|喜[欢歡]什[么麼]|的喜好)[吗嗎]?$/.test(value) || /^what do you remember about me$/i.test(value))
    return { action: 'recall', text: value } as const;
}

// Only single-valued facts with explicit evidence can supersede a previous value.
function attribute(text: string) {
  if (/以前|如果|朋友|同事|假如|曾经/.test(text)) return;
  if (/^(我|用户)?(现在|目前)?(住在|居住在|搬到)/.test(text)) return 'residence';
  if (/^(请|以后|用户希望)?(叫我|称呼我|被叫作|被称为)/.test(text)) return 'address';
  if (/^(我|用户)的?生日是/.test(text)) return 'birthday';
  if (/^(我|用户)?(正在|最近|已经)?(准备考研|考研结束|考完研)/.test(text)) return 'exam';
}

function previousAttribute(data: MemoryData, text: string, source: Pending) {
  const key = attribute(text);
  if (!key || key !== attribute(source.text)) return;
  const origin = source.origin;
  const scope = origin && {
    id: origin.sessionId, timelineId: origin.timelineId, timelineOrder: origin.timelineOrder, createdAt: origin.startedAt,
  };
  const previous = visible(data.memories, scope, source.time).reverse().find(row =>
    !!row.origin === !!origin && attribute(row.text) === key);
  return previous?.text === text ? undefined : previous;
}

export function localCommand(data: MemoryData, user: Pending, session: Session, ports: MemoryPorts, lastUserId?: string) {
  const intent = memoryIntent(user.text);
  if (!intent || session.memoryPolicy === 'isolated') return;
  const rows = visible(data.memories, session, user.time);
  if (intent.action === 'recall') {
    if (data.useMemories === false) return { message: '已暂停使用长期记忆' };
    const selected = rows.filter(row => !/喜[欢歡好]/.test(intent.text) || row.kind === 'preference')
      .sort((a,b) => b.updated - a.updated).slice(0, 3);
    return { message: selected.length ? selected.map(row => row.text).join('、') : '手记里暂时没有相关内容' };
  }
  if (intent.action === 'remember') {
    const source = { ...user, text: intent.text, origin: origin(session) };
    const previous = previousAttribute(data, intent.text, source);
    const memory = putMemory(data, {
      text: intent.text, origin: source.origin, sources: [user.id], explicit: true, supersedes: previous?.id, sourceTime: user.time,
    }, ports, user.time);
    return { message: '已经记在手记里了', changed: true, id: memory?.mentions === 0 ? memory.id : undefined };
  }
  const previous = /^我?[刚剛]才([说說]的|那句[话話])$/.test(intent.text);
  const matching = rows.filter(row => previous ? !!lastUserId && row.sources.includes(lastUserId) : row.text === intent.text);
  if (matching.length > 1) return { message: '找到了多条相关记忆，请在角色手记中选择' };
  if (matching.length === 1) {
    forget(data, matching[0].id, ports);
    return { message: '已经从手记中忘记这件事了', changed: true };
  }
  const matchesPendingSource = (item: { id: string; origin?: MemoryOrigin }) =>
    item.id === lastUserId &&
    (item.origin?.sessionId
      ? item.origin.sessionId === session.id && item.origin.timelineId === session.timelineId
      : true);
  if (previous && lastUserId) {
    const beforePending = data.pending.length;
    const beforeRefs = data.pendingRefs?.length ?? 0;
    data.pending = data.pending.filter(item => !matchesPendingSource(item as Pending));
    if (data.pendingRefs) {
      data.pendingRefs = data.pendingRefs.filter(ref => !matchesPendingSource(ref));
    }
    const removed = data.pending.length < beforePending || (data.pendingRefs?.length ?? 0) < beforeRefs;
    if (removed) return { message: '已从待整理消息中移除', changed: true };
  }
  return { message: '请在角色手记中查找并选择要忘记的内容' };
}

export function requiresReview(text: string) {
  return /身份[证證]|[护護]照|手[机機][号號]|[电電][话話][号號][码碼]|[银銀]行卡|住址|住在|密[码碼]|病史|[确確][诊診]|[过過]敏|抑[郁鬱]|性取向|收入|月薪|[隐隱]私|私密|[亲親]密[关關][系係]/.test(text)
    || /\b(password|passport|allerg\w*|diagnos\w*|depression|salary|phone number|home address|credit card)\b/i.test(text)
    || /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\d[ -]?){10,}/i.test(text);
}

export function onlineAllowed(data: MemoryData, target: string) {
  return !!target && data.memoryConsent === target;
}

export function contextAllowed(data: MemoryData, target: string) {
  return onlineAllowed(data, target) && !!target && data.memoryContextConsent === target;
}

export function clearPendingContext(data: Pick<MemoryData, 'pending' | 'pendingRefs'>) {
  for (const item of data.pending) {
    const row = item as Pending;
    delete row.contextRefs;
    delete row.contextConsent;
  }
  if (Array.isArray(data.pendingRefs)) {
    for (const ref of data.pendingRefs) {
      delete ref.contextRefs;
      delete ref.contextConsent;
    }
  }
}

export function settings(data: MemoryData & { automaticMemory: boolean; memoryPaused: boolean }, input: Record<string, unknown>, target = '') {
  if (input.allowOnline === true) {
    if (!target) throw Error('请先启用在线聊天和记忆整理模型');
    if (data.memoryConsent !== target) {
      delete data.memoryContextConsent;
      clearPendingContext(data);
    }
    data.memoryConsent = target;
  } else if (input.allowOnline === false) {
    delete data.memoryConsent;
    delete data.memoryContextConsent;
    clearPendingContext(data);
  }
  if (input.allowContext === true) {
    if (!onlineAllowed(data, target)) throw Error('请先允许在线整理并选择记忆整理模型');
    data.memoryContextConsent = target;
  } else if (input.allowContext === false) {
    delete data.memoryContextConsent;
    clearPendingContext(data);
  }
  if (typeof input.enabled === 'boolean') data.automaticMemory = input.enabled;
  if (typeof input.useMemories === 'boolean') data.useMemories = input.useMemories;
  if (typeof input.notices === 'boolean') data.memoryNotices = input.notices;
  if (!data.automaticMemory || input.allowOnline === false) {
    data.pending = [];
    if (data.pendingRefs !== undefined) data.pendingRefs = [];
    if (data.pendingUncollected !== undefined) data.pendingUncollected = 0;
    data.memoryPaused = false;
  }
}

const extractionSize = 6;
const protocolFailureCodes = new Set<string>(memoryIssueCodes);

export function isProtocolFailureCode(code: unknown): code is MemoryIssueCode {
  return typeof code === 'string' && protocolFailureCodes.has(code);
}

export function isExternalMemoryFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (isProtocolFailureCode(code)) return true;
  if (typeof code === 'string' && /^(?:ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|EHOSTUNREACH|ABORT_ERR|TIMEOUT|HTTP_)/.test(code)) {
    return true;
  }
  const name = (error as { name?: unknown }).name;
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  const message = (error as { message?: unknown }).message;
  if (typeof message !== 'string') return false;
  return /已取消|超时|网络|连接|未授权|密钥|权限|额度|路径或模型|返回|过大|停用|正在进行|允许在线整理|启用记忆模型|记忆模型|HTTP\s*\d{3}|fetch failed/i.test(message);
}

export function extractionDue(data: Pick<RuntimeData, 'pending' | 'memoryPaused'>): boolean {
  if (data.memoryPaused) return false;
  return data.pending.filter((row) => !row.issue).length >= extractionSize;
}

function hasPendingOrigin(row: Pending): boolean {
  return !!(
    row.origin &&
    typeof row.origin.sessionId === 'string' &&
    row.origin.sessionId &&
    typeof row.origin.timelineId === 'string' &&
    row.origin.timelineId
  );
}

function pendingGroupKey(row: Pending): string {
  return `${row.origin!.sessionId}\0${row.origin!.timelineId}`;
}

function contextRefsSignature(refs?: MemoryContextRef[]): string {
  if (!Array.isArray(refs) || !refs.length) return '';
  return refs.map((ref) => `${ref.id}:${ref.time}:${ref.sequence}:${ref.turnId ?? ''}`).join('|');
}

function pendingSnapshotMatches(current: Pending, selected: Pending): boolean {
  return (
    current.id === selected.id &&
    current.time === selected.time &&
    current.text === selected.text &&
    current.issue === selected.issue &&
    current.contextConsent === selected.contextConsent &&
    contextRefsSignature(current.contextRefs) === contextRefsSignature(selected.contextRefs) &&
    current.origin?.sessionId === selected.origin?.sessionId &&
    current.origin?.timelineId === selected.origin?.timelineId &&
    current.origin?.timelineOrder === selected.origin?.timelineOrder &&
    current.origin?.startedAt === selected.origin?.startedAt
  );
}

export type ExtractionMode = 'auto' | 'normal' | 'issue';

export function extractionRows(
  data: Pick<RuntimeData, 'pending'>,
  explicit: string | undefined,
  sourceId: string | undefined,
  randomId: () => string,
  now: () => number,
  strictByOrigin = false,
  mode: ExtractionMode = 'normal',
): Pending[] {
  if (explicit) {
    return [{ id: sourceId || randomId(), text: String(explicit).slice(0, 2000), time: now() }];
  }
  const pool = mode === 'issue'
    ? data.pending.filter((row) => !!row.issue)
    : data.pending.filter((row) => !row.issue);
  if (!strictByOrigin) return copy(pool.slice(0, extractionSize));
  const first = pool[0];
  if (!first) return [];
  if (!hasPendingOrigin(first)) return copy([first]);
  const group = pendingGroupKey(first);
  const selected: Pending[] = [];
  for (const row of pool) {
    if (hasPendingOrigin(row) && pendingGroupKey(row) === group) {
      selected.push(row);
      if (selected.length >= extractionSize) break;
    }
  }
  return copy(selected);
}

function refSnapshotMatches(current: PendingRef, selected: PendingRef): boolean {
  return (
    current.id === selected.id &&
    current.time === selected.time &&
    current.consent === selected.consent &&
    current.contextConsent === selected.contextConsent &&
    contextRefsSignature(current.contextRefs) === contextRefsSignature(selected.contextRefs) &&
    current.issue === selected.issue &&
    current.origin?.sessionId === selected.origin?.sessionId &&
    current.origin?.timelineId === selected.origin?.timelineId &&
    current.origin?.timelineOrder === selected.origin?.timelineOrder &&
    current.origin?.startedAt === selected.origin?.startedAt
  );
}

function selectIssueRefs(data: Pick<RuntimeData, 'pendingRefs'>, strictByOrigin: boolean): PendingRef[] {
  const pool = (data.pendingRefs ?? []).filter((ref) => !!ref.issue);
  if (!strictByOrigin) return copy(pool.slice(0, extractionSize));
  const first = pool[0];
  if (!first) return [];
  if (!first.origin?.sessionId || !first.origin?.timelineId) return copy([first]);
  const group = `${first.origin.sessionId}\0${first.origin.timelineId}`;
  const selected: PendingRef[] = [];
  for (const ref of pool) {
    if (ref.origin?.sessionId && ref.origin?.timelineId && `${ref.origin.sessionId}\0${ref.origin.timelineId}` === group) {
      selected.push(ref);
      if (selected.length >= extractionSize) break;
    }
  }
  return copy(selected);
}

export function issueBatchSummary(
  data: Pick<RuntimeData, 'pending' | 'pendingRefs'>,
  strictByOrigin: boolean,
  hash: (value: string) => string,
): { count: number; reasons: MemoryIssueCode[]; snapshotHash: string } {
  const rows = extractionRows(data, undefined, undefined, () => '', () => 0, strictByOrigin, 'issue');
  if (rows.length) {
    const reasons = [...new Set(rows.map((row) => row.issue).filter((issue): issue is MemoryIssueCode => !!issue))];
    const fingerprint = JSON.stringify(
      rows.map((row) => [
        row.id,
        row.time,
        row.text,
        row.issue ?? null,
        row.origin?.sessionId ?? null,
        row.origin?.timelineId ?? null,
        row.origin?.timelineOrder ?? null,
        row.origin?.startedAt ?? null,
      ]),
    );
    return { count: rows.length, reasons, snapshotHash: hash(fingerprint) };
  }
  const refs = selectIssueRefs(data, strictByOrigin);
  if (!refs.length) return { count: 0, reasons: [], snapshotHash: '' };
  const reasons = [...new Set(refs.map((ref) => ref.issue).filter((issue): issue is MemoryIssueCode => !!issue))];
  const fingerprint =
    'ref:' +
    JSON.stringify(
      refs.map((ref) => [
        ref.id,
        ref.time,
        ref.consent ?? null,
        ref.issue ?? null,
        ref.origin?.sessionId ?? null,
        ref.origin?.timelineId ?? null,
        ref.origin?.timelineOrder ?? null,
        ref.origin?.startedAt ?? null,
      ]),
    );
  return { count: refs.length, reasons, snapshotHash: hash(fingerprint) };
}

export function markPendingIssue(
  data: Pick<RuntimeData, 'pending'>,
  targets: Pending[],
  reason: MemoryIssueCode | Map<string, MemoryIssueCode>,
): number {
  let updated = 0;
  for (const row of data.pending) {
    const matched = targets.find((source) => pendingSnapshotMatches(row, source));
    if (!matched) continue;
    row.issue = typeof reason === 'string' ? reason : (reason.get(matched.id) ?? 'unattributable');
    updated++;
  }
  return updated;
}

function pendingSourceKey(row: { id: string; origin?: MemoryOrigin }): string {
  return `${row.origin?.sessionId ?? ''}\0${row.origin?.timelineId ?? ''}\0${row.id}`;
}

export type RecordChatOptions = {
  consentTarget?: string;
  contextTarget?: string;
  canStoreRef?: (row: Pending) => boolean;
};

function attachableContext(data: MemoryData, row: Pending, contextTarget?: string): { contextRefs: MemoryContextRef[]; contextConsent: string } | null {
  if (!contextTarget || !contextAllowed(data, contextTarget)) return null;
  if (row.contextConsent !== contextTarget) return null;
  if (!Array.isArray(row.contextRefs) || !row.contextRefs.length) return null;
  return {
    contextRefs: row.contextRefs.map((ref) => ({
      id: ref.id,
      time: ref.time,
      sequence: ref.sequence,
      ...(ref.turnId ? { turnId: ref.turnId } : {}),
    })),
    contextConsent: contextTarget,
  };
}

export type RecordChatDetails = {
  addedPending: number;
  addedRefs: number;
  uncollected: number;
  overflowed: boolean;
  totalUnique: number;
};

export function recordChatWithOverflow(
  data: RuntimeData,
  user: Pending,
  used: string[],
  successful: boolean,
  now: () => number,
  batch?: Pending[],
  options?: RecordChatOptions,
): RecordChatDetails {
  for (const memory of data.memories)
    if (used.includes(memory.id)) {
      memory.lastRecalledAt = now();
      memory.mentions++;
    }
  if (!successful || !data.automaticMemory || !data.routes.memory.enabled) {
    return { addedPending: 0, addedRefs: 0, uncollected: 0, overflowed: false, totalUnique: 0 };
  }
  const candidates = batch === undefined ? [user] : batch;
  const existingRefs = data.pendingRefs ?? [];
  const seen = new Set([
    ...data.pending.map(pendingSourceKey),
    ...existingRefs.map(pendingSourceKey),
  ]);
  const unique: Pending[] = [];
  for (const row of candidates) {
    const key = pendingSourceKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  if (!unique.length) {
    return { addedPending: 0, addedRefs: 0, uncollected: 0, overflowed: false, totalUnique: 0 };
  }

  // Legacy callers without ref capability keep the original all-or-nothing pause behavior.
  if (!options?.canStoreRef) {
    if (data.pending.length + unique.length > MAX_PENDING_TEXT) {
      data.memoryPaused = true;
      return { addedPending: 0, addedRefs: 0, uncollected: 0, overflowed: true, totalUnique: unique.length };
    }
    for (const row of unique) {
      data.pending.push({ id: row.id, text: row.text, time: row.time, ...(row.origin ? { origin: row.origin } : {}) });
    }
    return { addedPending: unique.length, addedRefs: 0, uncollected: 0, overflowed: false, totalUnique: unique.length };
  }

  // Existing queued refs take priority over newly arrived rows when occupying empty slots.
  const freePending = existingRefs.length > 0 ? 0 : Math.max(0, MAX_PENDING_TEXT - data.pending.length);
  const toPending = unique.slice(0, freePending);
  const toRef = unique.slice(freePending);

  const refsFit =
    toRef.length === 0 ||
    (existingRefs.length + toRef.length <= MAX_PENDING_REFS && toRef.every((row) => options.canStoreRef!(row)));
  if (!refsFit) {
    data.pendingUncollected = (data.pendingUncollected ?? 0) + unique.length;
    return { addedPending: 0, addedRefs: 0, uncollected: unique.length, overflowed: true, totalUnique: unique.length };
  }

  for (const row of toPending) {
    const ctx = attachableContext(data, row, options.contextTarget);
    const pending = {
      id: row.id,
      text: row.text,
      time: row.time,
      ...(row.origin ? { origin: row.origin } : {}),
    };
    if (ctx) Object.assign(pending, ctx);
    data.pending.push(pending);
  }
  if (toRef.length) {
    if (!data.pendingRefs) data.pendingRefs = [];
    for (const row of toRef) {
      const ctx = attachableContext(data, row, options.contextTarget);
      const pendingRef = {
        origin: row.origin!,
        id: row.id,
        time: row.time,
        ...(options.consentTarget ? { consent: options.consentTarget } : {}),
      };
      if (ctx) Object.assign(pendingRef, ctx);
      data.pendingRefs.push(pendingRef);
    }
  }
  return {
    addedPending: toPending.length,
    addedRefs: toRef.length,
    uncollected: 0,
    overflowed: false,
    totalUnique: unique.length,
  };
}

export function recordChat(
  data: RuntimeData,
  user: Pending,
  used: string[],
  successful: boolean,
  now: () => number,
  batch?: Pending[],
  options?: RecordChatOptions,
): number {
  const result = recordChatWithOverflow(data, user, used, successful, now, batch, options);
  return result.addedPending + result.addedRefs;
}

export type MemorySourceRow = {
  id: string;
  role: string;
  message: Record<string, unknown> | null;
  contextText: string | null;
};

export type MemorySourceLookup = {
  sessions: Record<string, Session | null>;
  rowsBySession: Record<string, MemorySourceRow[]>;
};

export type BackfillResult = {
  restored: number;
  deduped: number;
  flagged: number;
  remainingRefs: number;
};

export function selectBackfillRefs(
  data: Pick<RuntimeData, 'pending' | 'pendingRefs'>,
  options: { retryIssues?: boolean } = {},
): PendingRef[] {
  const capacity = Math.max(0, MAX_PENDING_TEXT - data.pending.length);
  if (!capacity) return [];
  const pool = (data.pendingRefs ?? []).filter((ref) => (options.retryIssues ? true : !ref.issue));
  return copy(pool.slice(0, capacity));
}

export function applyBackfillLookup(
  data: Pick<RuntimeData, 'pending' | 'pendingRefs' | 'memoryConsent' | 'memoryContextConsent'>,
  candidates: PendingRef[],
  lookup: MemorySourceLookup,
  consentTarget: string,
): BackfillResult {
  if (!candidates.length || !data.pendingRefs?.length) {
    return { restored: 0, deduped: 0, flagged: 0, remainingRefs: data.pendingRefs?.length ?? 0 };
  }
  const existingKeys = new Set(data.pending.map(pendingSourceKey));
  let capacity = Math.max(0, MAX_PENDING_TEXT - data.pending.length);
  const removeKeys = new Set<string>();
  const issueUpdates = new Map<string, MemoryIssueCode>();
  let restored = 0;
  let deduped = 0;
  let flagged = 0;

  for (const ref of candidates) {
    const current = data.pendingRefs.find((item) => refSnapshotMatches(item, ref));
    if (!current) continue;
    const key = pendingSourceKey(ref);
    if (existingKeys.has(key)) {
      removeKeys.add(key);
      deduped++;
      continue;
    }
    if (capacity <= 0) break;
    if (!consentTarget || ref.consent !== consentTarget || !onlineAllowed(data as unknown as MemoryData, consentTarget)) {
      issueUpdates.set(key, 'invalid-source');
      flagged++;
      continue;
    }
    const session = lookup.sessions[ref.origin.sessionId] ?? null;
    if (!session) {
      issueUpdates.set(key, 'missing');
      flagged++;
      continue;
    }
    if (
      session.memoryPolicy === 'isolated' ||
      session.createdAt !== ref.origin.startedAt ||
      session.timelineId !== ref.origin.timelineId ||
      session.timelineOrder !== ref.origin.timelineOrder
    ) {
      issueUpdates.set(key, 'invalid-source');
      flagged++;
      continue;
    }
    const matches = (lookup.rowsBySession[ref.origin.sessionId] ?? []).filter((row) => row.id === ref.id);
    if (matches.length === 0) {
      issueUpdates.set(key, 'missing');
      flagged++;
      continue;
    }
    if (matches.length > 1) {
      issueUpdates.set(key, 'invalid-source');
      flagged++;
      continue;
    }
    const row = matches[0];
    const message = row.message;
    const eligible =
      row.role === 'user' &&
      message !== null &&
      typeof message === 'object' &&
      message.id === ref.id &&
      message.role === 'user' &&
      typeof message.time === 'number' &&
      Number.isFinite(message.time) &&
      message.time === ref.time &&
      typeof message.text === 'string' &&
      message.text.trim().length > 0 &&
      message.text.length <= 2000 &&
      row.contextText !== null &&
      row.contextText === message.text &&
      !message.incomplete &&
      !message.localMemory &&
      !message.storyKey &&
      message.kind !== 'event' &&
      (message.channel === undefined || message.channel === 'desktop');
    if (!eligible) {
      issueUpdates.set(key, 'invalid-source');
      flagged++;
      continue;
    }
    const ctxAllowed =
      !!ref.contextConsent &&
      ref.contextConsent === consentTarget &&
      contextAllowed(data as unknown as MemoryData, consentTarget) &&
      Array.isArray(ref.contextRefs) &&
      ref.contextRefs.length > 0;
    data.pending.push({
      id: ref.id,
      text: message.text as string,
      time: ref.time,
      origin: ref.origin,
      ...(ctxAllowed ? { contextRefs: copy(ref.contextRefs!), contextConsent: ref.contextConsent } : {}),
    });
    existingKeys.add(key);
    removeKeys.add(key);
    capacity--;
    restored++;
  }

  if (issueUpdates.size) {
    for (const ref of data.pendingRefs) {
      const code = issueUpdates.get(pendingSourceKey(ref));
      if (code) ref.issue = code;
    }
  }
  if (removeKeys.size) {
    data.pendingRefs = data.pendingRefs.filter((ref) => !removeKeys.has(pendingSourceKey(ref)));
  }
  return { restored, deduped, flagged, remainingRefs: data.pendingRefs.length };
}

export function backfillPendingRefs(
  data: Pick<RuntimeData, 'pending' | 'pendingRefs' | 'memoryConsent' | 'memoryContextConsent'>,
  options: {
    consentTarget: string;
    readSources: (refs: PendingRef[]) => MemorySourceLookup;
    retryIssues?: boolean;
  },
): BackfillResult {
  const attempted = new Set<string>();
  let totalRestored = 0;
  let totalDeduped = 0;
  let totalFlagged = 0;
  while (data.pending.length < MAX_PENDING_TEXT && data.pendingRefs?.length) {
    const capacity = Math.max(0, MAX_PENDING_TEXT - data.pending.length);
    const pool = data.pendingRefs.filter(
      (ref) => (options.retryIssues ? true : !ref.issue) && !attempted.has(pendingSourceKey(ref)),
    );
    const candidates = copy(pool.slice(0, capacity));
    if (!candidates.length) break;
    for (const ref of candidates) attempted.add(pendingSourceKey(ref));
    const lookup = options.readSources(candidates);
    const step = applyBackfillLookup(data, candidates, lookup, options.consentTarget);
    totalRestored += step.restored;
    totalDeduped += step.deduped;
    totalFlagged += step.flagged;
    if (step.restored === 0 && step.deduped === 0 && step.flagged === 0) break;
  }
  return {
    restored: totalRestored,
    deduped: totalDeduped,
    flagged: totalFlagged,
    remainingRefs: data.pendingRefs?.length ?? 0,
  };
}

export type ApplyExtractionResult = {
  status: 'empty' | 'saved' | 'review' | 'partial' | 'invalid-all' | 'unattributable' | 'stale' | 'blocked-forgotten';
  changes: string[];
  addedCount: number;
  updatedCount: number;
  reviewCount: number;
  blockedCount: number;
  eventAddedCount: number;
  eventDroppedLimitCount: number;
  failedCount: number;
  failedReasons: MemoryIssueCode[];
};

const emptyApplyResult = (
  status: ApplyExtractionResult['status'],
  failedCount = 0,
  failedReasons: MemoryIssueCode[] = [],
): ApplyExtractionResult => ({
  status,
  changes: [],
  addedCount: 0,
  updatedCount: 0,
  reviewCount: 0,
  blockedCount: 0,
  eventAddedCount: 0,
  eventDroppedLimitCount: 0,
  failedCount,
  failedReasons,
});

export function applyExtractionOutcome<Event extends { enabled: boolean; memoryId?: string; title: string; when: string }>(
  data: Omit<RuntimeData, 'events'> & { events: Event[] },
  outcome: MemoryExtractionOutcome,
  rows: Pending[],
  explicit: boolean,
  ports: MemoryPorts,
  now: () => number,
  makeEvent: (event: unknown, memoryId: string, sourceId: string | undefined) => Event,
  options: { verifyPending?: boolean; clearPauseOnApply?: boolean } = {},
): ApplyExtractionResult {
  const verifyPending = options.verifyPending === true;
  const activeRows =
    !explicit && verifyPending
      ? rows.filter((source) => data.pending.some((current) => pendingSnapshotMatches(current, source)))
      : rows;
  if (!explicit && verifyPending && !activeRows.length) {
    return emptyApplyResult('stale');
  }

  if (outcome.unattributable || outcome.kind === 'unattributable') {
    const reason: MemoryIssueCode = outcome.unattributableReason ?? 'unattributable';
    if (!explicit) markPendingIssue(data, activeRows, reason);
    return emptyApplyResult('unattributable', activeRows.length, [reason]);
  }

  if (outcome.explicitEmpty || outcome.kind === 'empty') {
    if (!explicit) {
      data.pending = data.pending.filter((row) => !activeRows.some((source) => pendingSnapshotMatches(row, source)));
      if (options.clearPauseOnApply) data.memoryPaused = false;
    }
    return emptyApplyResult('empty');
  }

  const activeIds = new Set(activeRows.map((row) => row.id));
  const failedBySource = new Map<string, MemoryIssueCode>();
  for (const issue of outcome.failedSources) {
    if (activeIds.has(issue.sourceId) && !failedBySource.has(issue.sourceId)) {
      failedBySource.set(issue.sourceId, issue.reason);
    }
  }

  // Pre-validate every candidate's event before writing any memory for that source.
  const preparedEvents = new Map<object, Event>();
  for (const candidate of outcome.candidates) {
    if (!activeIds.has(candidate.sourceId) || failedBySource.has(candidate.sourceId)) continue;
    if (candidate.event !== undefined && candidate.event !== null) {
      try {
        preparedEvents.set(candidate, makeEvent(candidate.event, 'validate-only', candidate.sourceId));
      } catch {
        failedBySource.set(candidate.sourceId, 'invalid-event');
      }
    }
  }

  if (outcome.kind === 'invalid-all' || (outcome.candidates.length > 0 && failedBySource.size >= activeIds.size)) {
    const reasons = [...new Set(failedBySource.values())];
    const fallbackReason: MemoryIssueCode = reasons[0] ?? 'unattributable';
    if (!explicit) {
      const reasonMap = new Map<string, MemoryIssueCode>();
      for (const row of activeRows) reasonMap.set(row.id, failedBySource.get(row.id) ?? fallbackReason);
      markPendingIssue(data, activeRows, reasonMap);
    }
    return emptyApplyResult('invalid-all', activeRows.length, reasons.length ? reasons : [fallbackReason]);
  }

  const rowOrder = new Map(activeRows.map((row, index) => [row.id, index]));
  const ordered = outcome.candidates
    .filter((candidate) => activeIds.has(candidate.sourceId) && !failedBySource.has(candidate.sourceId))
    .slice()
    .sort((left, right) => (rowOrder.get(left.sourceId) ?? 0) - (rowOrder.get(right.sourceId) ?? 0));

  const seenPerSource = new Set<string>();
  const batchCreatedIds = new Set<string>();
  const changes: string[] = [];
  let addedCount = 0;
  let updatedCount = 0;
  let reviewCount = 0;
  let blockedCount = 0;
  let skippedRiskOnFormal = 0;
  let eventAddedCount = 0;
  let eventDroppedLimitCount = 0;

  for (const item of ordered) {
    const source = activeRows[rowOrder.get(item.sourceId)!];
    if (!source || !item.text) continue;
    const text = String(item.text).trim();
    if (!text) continue;
    const dedupKey = `${source.id}\0${text.normalize('NFKC')}`;
    if (seenPerSource.has(dedupKey)) continue;
    seenPerSource.add(dedupKey);

    // Assess candidate and source risk BEFORE previousAttribute, dedup writes, or event creation.
    const baseReview = item.review === true || requiresReview(text + ' ' + source.text);
    const previous = baseReview ? undefined : previousAttribute(data, text, source);
    const cannotProveNewer = !!(
      previous &&
      (previous.sourceTime === undefined ||
        !Number.isFinite(source.time) ||
        source.time < previous.sourceTime ||
        (source.time === previous.sourceTime && !batchCreatedIds.has(previous.id)))
    );
    const review = baseReview || cannotProveNewer || !!(previous?.pinned || previous?.confirmed);
    const supersedes = review && (baseReview || cannotProveNewer) ? undefined : previous?.id;

    const existingIds = new Set(data.memories.map((row) => row.id));
    const ctxIds = Array.isArray(item.contextRefs) ? item.contextRefs.map((ref) => ref.id) : [];
    const memory = putMemory(
      data,
      {
        text,
        topics: item.topics,
        importance: item.importance,
        kind: item.kind,
        origin: source.origin,
        sources: [source.id, ...ctxIds],
        atomicSources: ctxIds.length > 0,
        pinned: explicit && !review,
        explicit: explicit && !review,
        supersedes,
        sourceTime: source.time,
        review,
      },
      ports,
      now(),
    );
    if (!memory) {
      if (review) skippedRiskOnFormal++;
      else if (ctxIds.length === 0) blockedCount++;
      continue;
    }
    if (memory.review) {
      reviewCount++;
      continue;
    }
    if (!existingIds.has(memory.id)) {
      batchCreatedIds.add(memory.id);
      classify(memory, item.kind, source.time);
      changes.push(memory.id);
      addedCount++;
    } else {
      updatedCount++;
    }
    if (preparedEvents.has(item)) {
      if (data.events.length < 200) {
        const event = makeEvent(item.event, memory.id, source.id);
        if (!data.events.some((old) => old.title === event.title && old.when === event.when)) {
          data.events.push(event);
          eventAddedCount++;
        }
      } else {
        eventDroppedLimitCount++;
      }
    }
  }

  if (!explicit) {
    const failedRows = activeRows.filter((row) => failedBySource.has(row.id));
    const completedRows = activeRows.filter((row) => !failedBySource.has(row.id));
    if (failedRows.length) markPendingIssue(data, failedRows, failedBySource);
    if (completedRows.length) {
      data.pending = data.pending.filter((row) => !completedRows.some((source) => pendingSnapshotMatches(row, source)));
    }
    if (options.clearPauseOnApply) data.memoryPaused = false;
  }

  const failedReasons = [...new Set(failedBySource.values())];
  const status: ApplyExtractionResult['status'] =
    failedBySource.size > 0
      ? 'partial'
      : addedCount === 0 && updatedCount === 0 && reviewCount > 0
        ? 'review'
        : addedCount === 0 && updatedCount === 0 && skippedRiskOnFormal === 0 && blockedCount > 0
          ? 'blocked-forgotten'
          : 'saved';
  return {
    status,
    changes,
    addedCount,
    updatedCount,
    reviewCount,
    blockedCount,
    eventAddedCount,
    eventDroppedLimitCount,
    failedCount: failedBySource.size,
    failedReasons,
  };
}

export function applyExtraction<Event extends { enabled: boolean; memoryId?: string; title: string; when: string }>(
  data: Omit<RuntimeData, 'events'> & { events: Event[] },
  result: (MemoryInput & { sourceId?: string; event?: unknown })[],
  rows: Pending[],
  explicit: boolean,
  ports: MemoryPorts,
  now: () => number,
  makeEvent: (event: unknown, memoryId: string, sourceId: string | undefined) => Event,
  verifyPending = false,
) {
  const activeRows =
    !explicit && verifyPending
      ? rows.filter((source) => data.pending.some((current) => pendingSnapshotMatches(current, source)))
      : rows;
  if (!explicit && verifyPending && !activeRows.length) return [];
  const changes: string[] = [];
  for (const item of result) {
    const source = activeRows.find((row) => row.id === item.sourceId);
    if (!source || !item.text) continue;
    const text = String(item.text);
    const baseReview = item.review === true || requiresReview(text + ' ' + source.text);
    const previous = baseReview ? undefined : previousAttribute(data, text, source);
    const olderSource = !!(
      previous &&
      previous.sourceTime !== undefined &&
      Number.isFinite(source.time) &&
      source.time < previous.sourceTime
    );
    const review = baseReview || olderSource || !!(previous?.pinned || previous?.confirmed);
    const supersedes = review && (baseReview || olderSource) ? undefined : previous?.id;
    const existingIds = new Set(data.memories.map((row) => row.id));
    const memory = putMemory(data, {
      text, topics: item.topics, importance: item.importance, kind: item.kind, origin: source.origin,
      sources: [source.id], pinned: explicit && !review, explicit: explicit && !review, supersedes, sourceTime: source.time, review,
    }, ports, now());
    if (memory && !memory.review && !existingIds.has(memory.id)) {
      classify(memory, item.kind, source.time);
      changes.push(memory.id);
    }
    if (memory && !memory.review && item.event && data.events.length < 200) {
      try {
        const event = makeEvent(item.event, memory.id, item.sourceId);
        if (!data.events.some((old) => old.title === event.title && old.when === event.when)) data.events.push(event);
      } catch {}
    }
  }
  if (!explicit) {
    data.pending = data.pending.filter((row) => !activeRows.some((source) => pendingSnapshotMatches(row, source)));
  }
  data.memoryPaused = false;
  return changes;
}

export async function extractMemory<Config, Result>(ports: {
  enabled: boolean;
  busy: boolean;
  explicit?: boolean;
  config: Config;
  rows(): Pending[];
  request(config: Config, rows: Pending[]): Promise<Result | null>;
  live(): boolean;
  epoch(): number;
  clearedVersion(): number;
  cancelReason(): string | undefined;
  apply(result: Result, rows: Pending[]): unknown;
  pause(): void;
  markFailed?(rows: Pending[], code: MemoryIssueCode): void;
  sync(): void;
}): Promise<unknown> {
  if (!ports.enabled) throw Error('请先配置并启用记忆模型');
  if (ports.busy) throw Error('记忆整理正在进行');
  const rows = ports.rows();
  if (!rows.length) return;
  const version = ports.epoch(),
    cleared = ports.clearedVersion();
  try {
    const result = await ports.request(ports.config, rows);
    if (result === null || result === undefined) return;
    if (!ports.live() || version !== ports.epoch()) return;
    const applied = ports.apply(result, rows);
    ports.sync();
    return applied;
  } catch (error) {
    if (
      !ports.explicit &&
      ports.live() &&
      cleared === ports.clearedVersion() &&
      (version === ports.epoch() || ports.cancelReason() === 'manual')
    ) {
      const code = (error as { code?: unknown } | null)?.code;
      if (ports.markFailed && isProtocolFailureCode(code) && ports.cancelReason() !== 'manual') {
        ports.markFailed(rows, code);
      } else {
        ports.pause();
      }
    }
    throw error;
  }
}

type RouteConfig = { enabled: boolean; provider: string; baseUrl: string; [key: string]: unknown };
type CommandData = Omit<RuntimeData, 'routes'> & { routes: { memory: RouteConfig } };
type CommandInput = Record<string, unknown> & { sources?: unknown[]; topics?: unknown; pinned?: boolean };
type CommandStore = {
  data: CommandData;
  revision: number;
  explain(query: string, session?: Session): Promise<Record<string, unknown>> | Record<string, unknown>;
};
type CommandEngine<Signal> = {
  resume(): void;
  search(
    role: unknown,
    store: CommandStore,
    query: string,
    options: { signal?: Signal; session?: Session },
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
  memorySession?(): Session;
  memoryEpoch: number;
  memoryContext: unknown;
  roleId: unknown;
  memoryEngine?: CommandEngine<Signal> | null;
  jobs: { has(role: string): boolean };
  secrets: { get(role: string): Key; set(role: string, key: Key): void };
  moodRoutes: {
    listModels(config: RouteConfig, key: Key, signal: Signal): Promise<unknown>;
    extract(config: RouteConfig, key: Key, rows: Pending[], signal: Signal): Promise<unknown>;
    extractOutcome?(config: RouteConfig, key: Key, rows: Pending[], signal: Signal): Promise<MemoryExtractionOutcome>;
  };
  cancel(role: string, reason?: string): void;
  clearDeliveredProposal?(): void;
  change(callback: (data: CommandData) => void): void;
  view(): unknown;
  job<Result>(role: string, run: (signal: Signal) => Promise<Result>): Promise<Result>;
};
type CommandPorts<Signal, Key> = {
  owner: string;
  consentTarget?: string;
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
      const session = c.memorySession?.();
      c.memoryEngine?.resume();
      const result = c.memoryEngine
        ? await c.memoryEngine.search(c.roleId, c.store, input.query, { signal: ports.signal, session })
        : await c.store.explain(input.query, session);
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
    if (input.allowOnline === false || input.allowContext !== undefined) c.clearDeliveredProposal?.();
    c.change((data) => {
      if (input.allowOnline === true && ports.consentTarget && data.memoryConsent !== ports.consentTarget) {
        c.clearDeliveredProposal?.();
      }
      settings(data, input, ports.consentTarget);
    });
  } else if (command === 'memory:remember') {
    if (typeof input.text !== 'string' || input.text.length > 2000 || !input.text.trim())
      throw Error('请输入要记住的内容，最多2000字');
    const result = await ports.extract(input.text, input.sourceId);
    if (result && typeof result === 'object' && 'status' in result) {
      if (c.memoryEngine) c.memoryEngine.sync(c.roleId, c.store);
      const view = c.view();
      return view && typeof view === 'object' ? { ...(view as Record<string, unknown>), rememberResult: result } : view;
    }
  } else if (command === 'memory:retry') {
    if (input.memoryContext !== undefined || input.revision !== undefined) {
      if (input.memoryOwner !== ports.owner) throw Error('记忆插件入口已改变，请重新打开记忆页面。');
      if (input.memoryContext !== c.memoryContext || input.revision !== c.store.revision)
        throw Error('记忆或角色已改变，请刷新后再试。');
    }
    if (c.jobs.has('memory')) throw Error('记忆整理正在进行');
    if (!c.store.data.routes.memory.enabled) throw Error('请先配置并启用记忆模型');
    if (ports.consentTarget !== undefined && !onlineAllowed(c.store.data, ports.consentTarget))
      throw Error('请在角色手记中允许在线整理');
    if (!c.store.data.pending.length && !(c.store.data.pendingRefs?.length ?? 0)) {
      if (c.store.data.memoryPaused) c.change((data) => { data.memoryPaused = false; });
    } else {
      await ports.extract();
    }
  } else if (command === 'memory:discard-issues') {
    if (input.memoryOwner !== ports.owner) throw Error('记忆插件入口已改变，请重新打开记忆页面。');
    if (input.memoryContext !== c.memoryContext || input.revision !== c.store.revision)
      throw Error('记忆或角色已改变，请刷新后再试。');
    if (c.jobs.has('memory')) throw Error('记忆整理正在进行');
    const strictByOrigin = typeof c.memorySession === 'function';
    const current = issueBatchSummary(c.store.data, strictByOrigin, ports.memory.hash);
    if (!current.count || typeof input.snapshotHash !== 'string' || input.snapshotHash !== current.snapshotHash)
      throw Error('记忆或角色已改变，请刷新后再试。');
    const selected = extractionRows(c.store.data, undefined, undefined, ports.memory.randomId, ports.now, strictByOrigin, 'issue');
    if (selected.length) {
      c.cancel('memory', 'mutation');
      c.change((data) => {
        data.pending = data.pending.filter((row) => !selected.some((source) => pendingSnapshotMatches(row, source)));
      });
    } else {
      const selectedRefs = selectIssueRefs(c.store.data, strictByOrigin);
      c.cancel('memory', 'mutation');
      c.change((data) => {
        data.pendingRefs = (data.pendingRefs ?? []).filter(
          (ref) => !selectedRefs.some((source) => refSnapshotMatches(ref, source)),
        );
      });
    }
  } else if (command === 'memory:save') {
    c.cancel('memory', 'mutation');
    c.change((data) => {
      if (input.id) {
        const memory = data.memories.find((row) => row.id === input.id);
        if (!memory) throw Error('记忆不存在');
        if (typeof input.text === 'string') {
          const nextText = input.text.trim();
          if (!nextText || input.text.length > 600) throw Error('记忆须为1–600字');
          const fingerprint = ports.memory.hash(nextText);
          if (fingerprint !== memory.fingerprint && !data.forgotten.includes(memory.fingerprint)) {
            if (data.forgotten.length >= 10000) throw Error('遗忘标记已满');
            data.forgotten.push(memory.fingerprint);
          }
          const changed = memory.text !== nextText;
          if (changed) {
            memory.topics = [];
            if (memory.supersedes) {
              const previous = data.memories.find((row) => row.id === memory.supersedes);
              const nextAttr = attribute(nextText);
              if (!previous || !nextAttr || attribute(previous.text) !== nextAttr || previous.text === nextText) {
                delete memory.supersedes;
              }
            }
          }
          memory.text = nextText;
          memory.confirmed = true;
          memory.review = false;
          if (changed) classify(memory, undefined, ports.now());
          memory.fingerprint = fingerprint;
        }
        if (typeof input.pinned === 'boolean') memory.pinned = input.pinned;
        memory.updated = ports.now();
      } else putMemory(data, { text: input.text, explicit: true, pinned: true, sources: ['manual'] }, ports.memory, ports.now());
    });
  } else if (command === 'memory:delete' || command === 'memory:undo') {
    c.cancel('memory', 'mutation');
    if (!c.store.data.memories.some((memory) => memory.id === input.id)) throw Error('记忆不存在');
    c.change((data) => {
      forget(data, input.id as string, ports.memory, command === 'memory:undo');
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
        const previous = data.routes.memory;
        const targetChanged =
          previous.baseUrl !== prepared.config.baseUrl ||
          previous.model !== prepared.config.model ||
          previous.enabled !== prepared.config.enabled;
        data.routes.memory = prepared.config;
        if (targetChanged) {
          delete data.memoryContextConsent;
          clearPendingContext(data);
          c.clearDeliveredProposal?.();
        }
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
      probeRows: Pending[] = [{ id: 'probe', text: '我喜欢喝温水。', time: ports.now() }],
      result = await ports.track(() =>
        c.job('memory', (jobSignal) =>
          command === 'route:models'
            ? c.moodRoutes.listModels(config, key, jobSignal)
            : c.moodRoutes.extractOutcome
              ? c.moodRoutes.extractOutcome(config, key, probeRows, jobSignal)
              : c.moodRoutes.extract(config, key, probeRows, jobSignal),
        ),
      );
    if (!ports.live()) throw Error('记忆插件已停用');
    if (command === 'route:test') {
      if (result === null || result === undefined) throw Error('该分区正在请求，请先取消');
      if (typeof result === 'object' && 'kind' in result && 'unattributable' in result) {
        const outcome = result as MemoryExtractionOutcome;
        if (outcome.kind !== 'complete' && outcome.kind !== 'empty') {
          const code = outcome.unattributableReason ?? outcome.failedSources[0]?.reason ?? 'invalid-memory';
          throw Object.assign(new Error('记忆模型返回的协议结果无效'), { code });
        }
      }
      return { latencyMs: ports.now() - start };
    }
    return result;
  } else throw Error('未知记忆操作');
  if (c.memoryEngine) c.memoryEngine.sync(c.roleId, c.store);
  return c.view();
}
