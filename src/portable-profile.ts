import { memoryKinds } from './companion-store';
import { isSessionId, MAX_SESSIONS, MEMORY_POLICIES } from './chat-session';
import { validate as validateBook } from './worldbook';
import { parse } from './important-events';

export const kinds = ['memories', 'events', 'summaries', 'care', 'wardrobe'];
type Fields = Record<string, any>;

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('同步资料格式无效');
}
function text(value: unknown, limit: number): string {
  check(typeof value === 'string' && value.length <= limit && !value.includes(String.fromCharCode(0)));
  return value;
}
function flag(value: unknown): boolean {
  check(typeof value === 'boolean');
  return value;
}
function number(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  check(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max);
  return value;
}
function strings(value: unknown, count: number, limit: number) {
  check(Array.isArray(value) && value.length <= count);
  return value.map(item => text(item, limit));
}
function row(kind: string, item: Fields) {
  const id = text(item.id, 200);
  check(id.trim());
  if (kind === 'summaries') return { id, summary: text(item.summary, 2000) };
  if (kind === 'events') {
    parse(item.when);
    check(Number.isSafeInteger(item.revision) && item.revision > 0 && text(item.title, 160).trim());
    return { id, title: item.title, when: item.when, revision: item.revision, annual: flag(item.annual),
      enabled: flag(item.enabled), confirmed: flag(item.confirmed), generate: flag(item.generate),
      advanceHours: number(item.advanceHours, 720), remindMinutes: number(item.remindMinutes, 43200),
      memoryId: text(item.memoryId ?? '', 200), sourceId: text(item.sourceId ?? '', 200) };
  }
  check(text(item.text, 600).trim());
  const metadata: Fields = {};
  if (item.origin != null) {
    const {sessionId, timelineId, timelineOrder, startedAt} = item.origin;
    check(timelineOrder === null || Number.isSafeInteger(timelineOrder));
    metadata.origin = {sessionId: text(sessionId, 200), timelineId: text(timelineId, 64), timelineOrder, startedAt: number(startedAt)};
  }
  if (item.kind !== undefined) {
    check(memoryKinds.includes(item.kind));
    metadata.kind = item.kind;
  }
  if (item.expiresAt !== undefined) metadata.expiresAt = number(item.expiresAt);
  if (item.supersedes !== undefined) {
    check(item.supersedes !== id);
    metadata.supersedes = text(item.supersedes, 200);
  }
  if (item.confirmed !== undefined) metadata.confirmed = flag(item.confirmed);
  if (item.retired !== undefined) metadata.retired = flag(item.retired);
  if (item.review !== undefined) metadata.review = flag(item.review);
  return { id, ...metadata, text: item.text, topics: strings(item.topics, 8, 40), sources: strings(item.sources, 12, 200),
    importance: number(item.importance, 100), mentions: number(item.mentions), pinned: flag(item.pinned),
    created: number(item.created), updated: number(item.updated) };
}

// Freeze a post-action snapshot. Advancing the simulation alone keeps its sync revision stable.
export function careCheckpoint(state: Fields) {
  const at = number(state.at ?? state.lastUpdated, 253402214400000);
  const entries = Object.entries(state.interactions ?? {});
  check(entries.length <= 64);
  const interactions = Object.fromEntries(entries.map(([key, value]) => {
    check(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key));
    return [key, number(value, at)];
  }));
  const sleep = state.sleepOverride;
  const mode = state.careMode ?? state.settings?.careMode;
  check(mode === 'light' || mode === 'standard');
  const actionId = state.actionId;
  if (actionId != null) check(typeof actionId === 'string' && /^[a-zA-Z0-9_-]{16,64}$/.test(actionId));
  return { ...(actionId ? { actionId } : {}), at, hunger: number(state.hunger, 100), energy: number(state.energy, 100), cleanliness: number(state.cleanliness, 100),
    careMode: mode, interactions, sleepOverride: sleep ? { value: flag(sleep.value), until: number(sleep.until, at + 7200000) } : null };
}

export function carePatch(input: Fields, now: number, settings?: Fields) {
  const value = portable('care', input);
  if (value.at == null) return { ...value, lastUpdated: now, careAnchor: undefined };
  check(value.at <= now + 300000);
  const { hunger, energy, cleanliness, sleepOverride, interactions } = value;
  return { hunger, energy, cleanliness, lastUpdated: Math.min(now, value.at), sleepOverride,
    ...(settings ? { settings: { ...settings, careMode: value.careMode } } : {}),
    interactions: Object.fromEntries(Object.entries(interactions).map(([key, time]) => [key, Math.min(now, Number(time))])),
    careAnchor: value };
}

export function portable(kind: string, source: Fields): Fields {
  check(kinds.includes(kind) && source && typeof source === 'object');
  if (kind === 'care' && (source.careAnchor || source.at != null)) return careCheckpoint(source.careAnchor ?? source);
  if (kind === 'care') return Object.fromEntries(['hunger', 'energy', 'cleanliness'].map(key => [key, Math.round(number(source[key], 100))]));
  if (kind === 'wardrobe') {
    const parts = source.outfitSubstates;
    check(parts && typeof parts === 'object' && !Array.isArray(parts) && Object.keys(parts).length <= 200);
    const outfitSubstates = Object.fromEntries(Object.entries<Fields>(parts).map(([key, poses]) => {
      check(poses && typeof poses === 'object' && !Array.isArray(poses) && Object.keys(poses).length <= 200);
      return [text(key, 120), Object.fromEntries(Object.entries(poses).map(([pose, choice]) => [text(pose, 120), text(choice, 120)]))];
    }));
    return { outfit: text(source.outfit, 120), pose: text(source.pose, 120), headwear: text(source.headwear, 120),
      waist: text(source.waist, 120), shoes: flag(source.shoes), outfitSubstates, expression: text(source.expression, 120),
      expressionEyes: text(source.expressionEyes, 120), expressionMouth: text(source.expressionMouth, 120),
      expressionBlush: flag(source.expressionBlush) };
  }
  check(Array.isArray(source.rows) && source.rows.length <= (kind === 'events' ? 200 : 1000));
  const deleted = new Set<string>(kind === 'memories' ? strings(source.deletedIds ?? [], 10000, 200) : []);
  const rows = source.rows.map((item: Fields) => row(kind, item)).filter((entry: Fields) => !entry.review && !deleted.has(entry.id));
  check(new Set(rows.map(item => item.id)).size === rows.length);
  return { ...(deleted.size ? { deletedIds: [...deleted].sort() } : {}), rows: rows.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0) };
}

export function restore(kind: string, value: Fields, data: Fields, hash: (value: string) => string) {
  const { rows, deletedIds = [] } = portable(kind, value);
  if (kind === 'memories') {
    const deleted = new Set<string>([...(data.deletedIds ?? []), ...deletedIds]);
    check(deleted.size <= 10000);
    const removed = (data.memories ?? []).filter((item: Fields) => deleted.has(item.id));
    const sources = new Set(removed.flatMap((item: Fields) => item.sources));
    const marks = new Set<string>(data.forgotten);
    for (const old of removed) marks.add(hash(old.text));
    check(marks.size <= 10000);
    const incoming = new Set(rows.map((item: Fields) => item.id));
    const matchesRemoved = (item: Fields) =>
      removed.some((memory: Fields) => {
        if (!Array.isArray(memory.sources) || !memory.sources.includes(item.id)) return false;
        if (memory.origin?.sessionId) {
          return (
            item.origin?.sessionId === memory.origin.sessionId &&
            (memory.origin.timelineId === undefined || item.origin?.timelineId === memory.origin.timelineId)
          );
        }
        return !item.origin?.sessionId;
      });
    const candidates = (data.memories ?? []).filter((item: Fields) => item.review && !deleted.has(item.id) && !incoming.has(item.id));
    const memories = rows.filter((item: Fields) => !deleted.has(item.id) && (item.confirmed || !marks.has(hash(item.text))))
      .map((item: Fields) => ({ ...item, fingerprint: hash(item.text) }))
      .concat(candidates)
      .sort((left: Fields, right: Fields) => left.created - right.created);
    check(memories.length <= 1000);
    data.deletedIds = [...deleted].sort();
    data.forgotten = [...marks];
    data.pending = (data.pending ?? []).filter((item: Fields) => !matchesRemoved(item) && (item.origin?.sessionId ? true : !sources.has(item.id)));
    if (Array.isArray(data.pendingRefs)) {
      data.pendingRefs = data.pendingRefs.filter((item: Fields) => !matchesRemoved(item));
    }
    data.memories = memories;
  } else if (kind === 'events') {
    const channels = new Map(data.events.map((item: Fields) => [item.id, item.channel]));
    data.events = rows.map((item: Fields) => ({ ...item, channel: channels.get(item.id) ?? 'desktop' }));
  } else throw Error('同步范围无效');
}

// The same allowlist is applied both on export and on restore. Never copy runtime or provider objects wholesale.
export const backupLimits = { bytes: 16 * 1024 * 1024, messages: 100_000 } as const;
export const backupKinds = ['preferences', 'worldbook', 'memories', 'events', 'care', 'wardrobe'] as const;

function backupMessage(row: Fields) {
  check(row && (row.role === 'user' || row.role === 'assistant') && text(row.id, 200).trim());
  check(Number.isSafeInteger(row.time));
  const data: Fields = { id: row.id, role: row.role, text: text(row.text, 65536), time: number(row.time, 8640000000000000) };
  for (const key of ['storyKey', 'storyLabel', 'action', 'dialogue']) if (row[key] != null) data[key] = text(row[key], 4000);
  if (row.turnId != null) {
    check(isSessionId(row.turnId) && Number.isSafeInteger(row.sequence));
    data.turnId = row.turnId;
    data.sequence = number(row.sequence, 4);
  }
  if (row.origin === 'follow-up') data.origin = row.origin;
  if (row.kind === 'event') data.kind = row.kind;
  if (row.localMemory === true) data.localMemory = true;
  if (row.incomplete === true) data.incomplete = true;
  if (row.channel === 'pocket' || row.channel === 'desktop') data.channel = row.channel;
  return data;
}

export function roleBackup(value: Fields, identity: { characterId: string; packageVersion: string }) {
  check(value?.format === 'desket.role' && value.version === 1 && value.characterId === identity.characterId &&
    value.packageVersion === identity.packageVersion && !!identity.packageVersion && !!identity.characterId);
  check(Array.isArray(value.sessions) && value.sessions.length > 0 && value.sessions.length <= MAX_SESSIONS);
  const seen = new Set<string>();
  let count = 0;
  const sessions = value.sessions.map((entry: Fields) => {
    const info = entry?.info;
    check(info && isSessionId(info.id) && !seen.has(info.id) && Array.isArray(entry.messages));
    seen.add(info.id);
    const ids = new Set<string>();
    const messages = entry.messages.filter(item => item?.channel !== 'qq').map(item => {
      const row = backupMessage(item);
      check(++count <= backupLimits.messages && !ids.has(row.id));
      ids.add(row.id);
      return row;
    });
    check(MEMORY_POLICIES.includes(info.memoryPolicy));
    check(info.timelineOrder == null || Number.isSafeInteger(info.timelineOrder));
    const title = text(info.title, 80);
    const automaticTitle = info.automaticTitle ?? null;
    check(automaticTitle === null || automaticTitle === 'default' || Number.isSafeInteger(automaticTitle));
    return { info: { id: info.id, title, automaticTitle, summary: text(info.summary ?? '', 2000),
      createdAt: number(info.createdAt), updatedAt: number(info.updatedAt), memoryPolicy: info.memoryPolicy,
      timelineId: text(info.timelineId ?? 'default', 64), timelineOrder: info.timelineOrder ?? null,
      pinned: flag(info.pinned), archived: flag(info.archived), messageCount: messages.length,
      ...(info.storyKey ? { storyKey: text(info.storyKey, 4000) } : {}) }, messages };
  });
  check(seen.has(value.activeSessionId));
  const profile: Fields = {};
  for (const kind of backupKinds) {
    const input = value.profile?.[kind];
    check(input && typeof input === 'object');
    if (kind === 'preferences') profile[kind] = Object.fromEntries(['address', 'relationship', 'catchphrase', 'notes'].map(key => [key, text(input[key], 600)]));
    else if (kind === 'worldbook') profile[kind] = validateBook(input, identity.characterId);
    else profile[kind] = portable(kind, input);
  }
  return { format: 'desket.role', version: 1, characterId: identity.characterId, packageVersion: identity.packageVersion,
    createdAt: number(value.createdAt), activeSessionId: value.activeSessionId as string, sessions, profile };
}
