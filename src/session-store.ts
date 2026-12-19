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
