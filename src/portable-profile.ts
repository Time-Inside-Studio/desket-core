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
  return { id, text: item.text, topics: strings(item.topics, 8, 40), sources: strings(item.sources, 12, 200),
    importance: number(item.importance, 100), mentions: number(item.mentions), pinned: flag(item.pinned),
    created: number(item.created), updated: number(item.updated) };
}

export function portable(kind: string, source: Fields): Fields {
  check(kinds.includes(kind) && source && typeof source === 'object');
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
  const rows = source.rows.map((item: Fields) => row(kind, item));
  check(new Set(rows.map(item => item.id)).size === rows.length);
  return { rows: rows.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0) };
}

export function restore(kind: string, value: Fields, data: Fields, hash: (value: string) => string) {
  const { rows } = portable(kind, value);
  if (kind === 'memories') {
    data.memories = rows.map((item: Fields) => ({ ...item, fingerprint: hash(item.text) }))
      .sort((left: Fields, right: Fields) => left.created - right.created);
  } else if (kind === 'events') {
    const channels = new Map(data.events.map((item: Fields) => [item.id, item.channel]));
    data.events = rows.map((item: Fields) => ({ ...item, channel: channels.get(item.id) ?? 'desktop' }));
  } else throw Error('同步范围无效');
}
