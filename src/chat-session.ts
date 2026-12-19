export const MEMORY_POLICIES = ['timeline', 'isolated', 'global'] as const;
export type MemoryPolicy = (typeof MEMORY_POLICIES)[number];
export type SessionCreateInput = {
  title?: string;
  timelineId?: string;
  timelineOrder?: number | null;
  memoryPolicy?: MemoryPolicy;
};
export type SessionUpdateFields = SessionCreateInput & { pinned?: boolean; archived?: boolean; summary?: string; storyKey?: string | null };
export type SessionUpdateInput = SessionUpdateFields & { id: string; patch?: SessionUpdateFields };

export const MAX_SESSIONS = 200;
export type SessionRecord = Required<Omit<SessionUpdateFields, 'storyKey'>> & {
  storyKey?: string;
  id: string;
  automaticTitle: 'default' | number | null;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
};

export interface SessionHost {
  now(): number;
  newId(): string;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

function validFields(value: unknown, update: boolean): value is SessionUpdateFields {
  if (!record(value)) return false;
  const allowed = update
    ? ['title', 'timelineId', 'timelineOrder', 'memoryPolicy', 'pinned', 'archived', 'summary']
    : ['title', 'timelineId', 'timelineOrder', 'memoryPolicy'];
  if (Object.keys(value).some(key => !allowed.includes(key))) return false;
  for (const key of ['title', 'timelineId', 'summary']) {
    if (value[key] !== undefined && (typeof value[key] !== 'string' || value[key].length > 4000)) return false;
  }
  if (value.timelineOrder !== undefined && value.timelineOrder !== null &&
    (typeof value.timelineOrder !== 'number' || !Number.isFinite(value.timelineOrder))) return false;
  if (value.memoryPolicy !== undefined && (typeof value.memoryPolicy !== 'string' ||
    !MEMORY_POLICIES.some(policy => policy === value.memoryPolicy))) return false;
  return ['pinned', 'archived'].every(key => value[key] === undefined || typeof value[key] === 'boolean');
}

export function isSessionCreateInput(value: unknown): value is SessionCreateInput {
  return validFields(value, false);
}

export function isSessionUpdateInput(value: unknown): value is SessionUpdateInput {
  if (!record(value) || !isSessionId(value.id)) return false;
  const { id: _id, patch, ...fields } = value;
  return validFields(fields, true) && (patch === undefined || validFields(patch, true));
}

function cleanTitle(value: unknown) {
  return String(value ?? '').replace(/[\r\n]/g, ' ').replaceAll('\0', ' ').trim().slice(0, 80);
}

export function createSessionRules(host: SessionHost) {
  function initial(): SessionRecord {
    const now = host.now();
    return {
      id: 'default', title: '默认会话', automaticTitle: 'default', timelineId: 'default', timelineOrder: null,
      memoryPolicy: 'timeline', pinned: false, archived: false, createdAt: now, updatedAt: now, messageCount: 0, summary: '',
    };
  }

  function apply(session: SessionRecord, patch: SessionUpdateFields) {
    const title = cleanTitle(patch.title);
    if (title) {
      session.title = title;
      session.automaticTitle = null;
    }
    if (typeof patch.timelineId === 'string' && patch.timelineId.trim()) session.timelineId = patch.timelineId.trim().slice(0, 64);
    if (patch.timelineOrder !== undefined) {
      session.timelineOrder = typeof patch.timelineOrder === 'number' && Number.isFinite(patch.timelineOrder)
        ? Math.floor(patch.timelineOrder) : null;
    }
    if (patch.memoryPolicy && MEMORY_POLICIES.includes(patch.memoryPolicy)) session.memoryPolicy = patch.memoryPolicy;
    if (typeof patch.pinned === 'boolean') session.pinned = patch.pinned;
    if (typeof patch.archived === 'boolean') session.archived = patch.archived;
    if (typeof patch.summary === 'string') session.summary = patch.summary.slice(0, 2000);
    if (patch.storyKey === null) delete session.storyKey;
    else if (patch.storyKey) session.storyKey = patch.storyKey;
    return session;
  }

  function create(count: number, { title, timelineId, timelineOrder, memoryPolicy }: SessionCreateInput = {}) {
    if (count >= MAX_SESSIONS) throw Error('会话数量已达上限');
    const session = initial();
    session.id = host.newId();
    session.title = '会话 ' + (count + 1);
    session.automaticTitle = count + 1;
    return apply(session, { title, timelineId, timelineOrder, memoryPolicy });
  }

  function update(session: SessionRecord, patch: SessionUpdateFields) {
    return apply({ ...session, updatedAt: host.now() }, patch);
  }

  function append(session: SessionRecord, rows: readonly { role: string; text: string }[]) {
    const next = { ...session, messageCount: session.messageCount + rows.length, updatedAt: host.now() };
    if (session.automaticTitle != null) {
      const firstUser = rows.find(row => row.role === 'user' && row.text.trim());
      if (firstUser) {
        next.title = cleanTitle(firstUser.text.slice(0, 24)) || session.title;
        next.automaticTitle = null;
      }
    }
    return next;
  }

  return { initial, create, update, append };
}
