import { createSessionRules, isSessionId, MAX_SESSIONS, MEMORY_POLICIES, type SessionCreateInput, type SessionHost, type SessionRecord, type SessionUpdateFields } from './chat-session';
import type { SessionPort, StoredMessage } from './platform-adapter';

export type SessionRow = {
  session_key: number;
  session_id: string;
  title: string;
  summary: string;
  created_at: number;
  updated_at: number;
  metadata_json: string;
  message_count: number;
  context_after: number;
  is_active?: number;
};

export type SessionProfile = { profileId: string; characterId?: string; name?: string };

export type SessionMessage = StoredMessage;

export type InitialSession = {
  session: SessionRecord;
  rows: SessionMessage[];
  contextTexts?: (string | null)[];
};

export type InitialSessions = { activeSessionId: string; sessions: InitialSession[] };

export type StoredSourceRow = {
  id: string;
  role: string;
  payload_json: string;
  context_text: string | null;
};

export type SessionRepository = {
  write<Result>(action: () => Result): Result;
  ensureProfile(profile: SessionProfile): void;
  active(): SessionRow | null;
  find(id: string): SessionRow | null;
  list(): Array<SessionRow & { is_active: number }>;
  count(): number;
  insert(session: SessionRecord, messageCount: number): number;
  setActive(key: number): void;
  save(key: number, session: SessionRecord): void;
  replacement(key: number): { session_key: number } | null;
  remove(key: number): void;
  readMessages(key: number, limit: number, contextAfter?: number): { payload_json: string }[];
  readMessagesByIds?(key: number, ids: string[]): StoredSourceRow[];
  insertMessages(key: number, entries: { role: string; payload: string; context: string | null }[]): void;
  resetContext(key: number): void;
  clearAllMessages(now: number): void;
  history(key: number, after: number, limit: number, storyKey?: string): { role: string; content: string }[];
};

export function view(row: SessionRow): SessionRecord {
  const metadata = JSON.parse(row.metadata_json) as Partial<SessionRecord>;
  return {
    automaticTitle: null,
    ...metadata,
    id: row.session_id,
    title: row.title,
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: row.message_count,
  } as SessionRecord;
}

export class SessionStore implements SessionPort {
  private host: SessionHost;
  private rules: ReturnType<typeof createSessionRules>;
  private repository: SessionRepository;

  constructor(repository: SessionRepository, profile: SessionProfile, initial: InitialSessions | undefined, host: SessionHost) {
    this.host = host;
    this.rules = createSessionRules(host);
    this.repository = repository;
    if (!initial && this.activeRow()) return;
    this.write(() => {
      if (this.activeRow()) {
        if (initial) throw Error('聊天档案已初始化。');
        return;
      }
      this.repository.ensureProfile(profile);
      if (initial) {
        for (const { session, rows, contextTexts } of [...initial.sessions].reverse()) {
          this.insertMessages(this.insertSession(session, rows.length), rows, contextTexts);
        }
        this.setActive(this.requireSession(initial.activeSessionId).session_key);
        return;
      }
      this.setActive(this.insertSession(this.rules.initial()));
    });
  }

  write<Result>(action: () => Result): Result {
    return this.repository.write(action);
  }

  activeRow() {
    return this.repository.active();
  }

  active() {
    const row = this.activeRow();
    if (!row) throw Error('缺少当前会话');
    return view(row);
  }

  sessionRow(id: string) {
    if (!isSessionId(id)) return null;
    return this.repository.find(id);
  }

  requireSession(id: string) {
    const row = this.sessionRow(id);
    if (!row) throw Error('会话不存在');
    return row;
  }

  list() {
    const rows = this.repository.list();
    const active = rows.find(row => row.is_active);
    if (!active) throw Error('缺少当前会话');
    return { activeSessionId: active.session_id, sessions: rows.map(view) };
  }

  insertSession(session: SessionRecord, messageCount = 0) {
    return this.repository.insert(session, messageCount);
  }

  setActive(key: number) {
    this.repository.setActive(key);
  }

  saveMetadata(key: number, session: SessionRecord) {
    this.repository.save(key, session);
  }

  create(input: SessionCreateInput = {}) {
    return this.write(() => {
      const session = this.rules.create(this.repository.count(), input);
      this.setActive(this.insertSession(session));
      return session;
    });
  }

  importChats(value: unknown, characterId: string) {
    return this.write(() => {
      const chats = restoreChats(value, characterId, this.repository.count(), this.host);
      for (const { info, messages } of chats) this.insertMessages(this.insertSession(info, messages.length), messages);
      return chats.length;
    });
  }

  switchTo(id: string) {
    return this.write(() => {
      const target = this.requireSession(id);
      this.setActive(target.session_key);
      return view(target);
    });
  }

  update(id: string, patch: SessionUpdateFields = {}) {
    return this.write(() => {
      const target = this.requireSession(id);
      const session = this.rules.update(view(target), patch);
      this.saveMetadata(target.session_key, session);
      return session;
    });
  }

  remove(id: string) {
    return this.write(() => {
      const target = this.requireSession(id);
      const replacement = this.repository.replacement(target.session_key);
      if (!replacement) throw Error('至少保留一个会话');
      if (this.activeRow()!.session_key === target.session_key) this.setActive(replacement.session_key);
      this.repository.remove(target.session_key);
      return this.list();
    });
  }

  readMessages(id = this.active().id, { limit = 200, contextOnly = false }: { limit?: number; contextOnly?: boolean } = {}): SessionMessage[] {
    const target = this.sessionRow(id);
    if (!target) return [];
    const rows = this.repository.readMessages(target.session_key, limit > 0 ? Math.floor(limit) : -1,
      contextOnly ? target.context_after : undefined);
    return rows.reverse().map(row => JSON.parse(row.payload_json) as SessionMessage);
  }

  readMessagesByIds(id: string, ids: string[]): { id: string; role: string; message: SessionMessage | null; contextText: string | null }[] {
    const target = this.sessionRow(id);
    if (!target || !this.repository.readMessagesByIds || !ids.length) return [];
    const uniqueIds = [...new Set(ids)];
    return this.repository.readMessagesByIds(target.session_key, uniqueIds).map((row) => {
      let message: SessionMessage | null = null;
      try {
        message = JSON.parse(row.payload_json) as SessionMessage;
      } catch {
        message = null;
      }
      return { id: row.id, role: row.role, message, contextText: row.context_text };
    });
  }

  insertMessages(key: number, rows: SessionMessage[], contextTexts?: (string | null)[]) {
    const entries: { role: string; payload: string; context: string | null }[] = [];
    for (const [index, row] of rows.entries()) {
      if (typeof row?.id !== 'string' || typeof row.role !== 'string' || typeof row.text !== 'string' || !Number.isFinite(row.time)) {
        throw Error('聊天消息格式无效。');
      }
      const usable = (row.role === 'user' || row.role === 'assistant') && !row.incomplete;
      entries.push({ role: row.role, payload: JSON.stringify(row), context: contextTexts ? contextTexts[index] : usable ? row.text : null });
    }
    this.repository.insertMessages(key, entries);
  }

  append(id: string, rows: SessionMessage[], { contextTexts }: { contextTexts?: (string | null)[] } = {}) {
    if (!Array.isArray(rows) || !rows.length) return;
    this.write(() => {
      const target = this.requireSession(id);
      const session = view(target);
      this.insertMessages(target.session_key, rows, contextTexts);
      this.saveMetadata(target.session_key, this.rules.append(session, rows));
    });
  }

  resetContext(id = this.active().id) {
    this.write(() => {
      const target = this.requireSession(id);
      this.repository.resetContext(target.session_key);
    });
  }

  clearAllMessages() {
    this.write(() => {
      this.repository.clearAllMessages(this.host.now());
    });
  }

  historyForContext(id = this.active().id, maxTurns = 12, storyKey?: string) {
    const target = this.requireSession(id);
    return this.repository.history(target.session_key, target.context_after, maxTurns, storyKey).reverse();
  }
}

export { isSessionId, MAX_SESSIONS, MEMORY_POLICIES };

/** Complete session directory and incremental message writes for a serialized host bridge. */
export class TranscriptChanges {
  private readonly pending = new Map<string, SessionMessage[]>();
  private readonly reordered = new Set<string>();

  constructor(private revision: number) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw Error('无效存档版本');
  }

  append(id: string, rows: SessionMessage[]) {
    if (!isSessionId(id) || !Array.isArray(rows)) throw Error('无效会话');
    const pending = this.pending.get(id) ?? [];
    for (const row of rows) {
      if (!row?.id || typeof row.id !== 'string' || typeof row.role !== 'string' ||
        typeof row.text !== 'string' || !Number.isFinite(row.time)) throw Error('无效聊天消息');
      pending.push(row);
    }
    this.pending.set(id, pending);
  }

  merge(id: string, additions: SessionMessage[]) {
    this.append(id, additions);
    this.reordered.add(id);
  }

  // Only advance once the owner confirms a durable commit on its next request.
  acknowledge(revision: number) {
    if (revision === this.revision) return;
    if (revision !== this.revision + 1) throw Error('角色资料已改变，请重新打开');
    this.pending.clear();
    this.reordered.clear();
    this.revision = revision;
  }

  write(records: Iterable<{ info: SessionRecord; messages: SessionMessage[]; history: unknown[] }>) {
    const sessions = Array.from(records, ({ info, history, messages }) => ({ info, history,
      additions: this.pending.get(info.id) ?? [],
      ...(this.reordered.has(info.id) ? { order: messages.map(row => row.id) } : {}),
    }));
    return { storage: 'sqlite-v1', revision: this.revision, sessions };
  }
}

// Desket chat v1. File pickers enforce the byte limit before parsing.
export const chatFileLimits = { bytes: 8 * 1024 * 1024, messages: 50_000, text: 65_536 } as const;

export function restoreChats(value: unknown, owner: string, existing: number, host: SessionHost) {
  const file = value as { format?: string; version?: number; characterId?: string; sessions?: unknown[] };
  if (!owner || file?.format !== 'desket.chat' || file.version !== 1 || file.characterId !== owner ||
      !Array.isArray(file.sessions) || !file.sessions.length || existing + file.sessions.length > MAX_SESSIONS) {
    throw Error('请检查角色、文件版本与剩余会话数量');
  }
  const rules = createSessionRules(host);
  let count = 0;
  return file.sessions.map((item, index) => {
    const chat = item as {title?: string; messages?: unknown[]};
    if (typeof chat?.title !== 'string' || chat.title.length > 80 || !Array.isArray(chat.messages) || !chat.messages.length ||
        (count += chat.messages.length) > chatFileLimits.messages) throw Error('会话格式或数量无效');
    const messages = chat.messages.map(input => {
      const row = input as Partial<SessionMessage>;
      if ((row?.role !== 'user' && row?.role !== 'assistant') || typeof row.text !== 'string' || !row.text.trim() ||
          row.text.length > chatFileLimits.text || typeof row.time !== 'number' || !Number.isSafeInteger(row.time) ||
          row.time < 0 || row.time > 8_640_000_000_000_000) throw Error('聊天记录格式无效');
      return { id: host.newId(), role: row.role, text: row.text, time: row.time };
    });
    const info = rules.create(existing + index, { title: chat.title, memoryPolicy: 'isolated' });
    return { info: rules.append(info, messages), messages };
  });
}
