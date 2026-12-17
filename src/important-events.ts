type EventRecord = Record<string, any>;

function day(now: number): string {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

function parse(when: unknown): number {
  if (typeof when !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) {
    throw new Error('日期须为公历 YYYY-MM-DDTHH:mm（北京时间）');
  }
  const timestamp = Date.parse(when + ':00+08:00');
  if (!Number.isFinite(timestamp) || new Date(timestamp + 8 * 3600000).toISOString().slice(0, 16) !== when) {
    throw new Error('日期或时间无效');
  }
  return timestamp;
}

function event(input: EventRecord, old: EventRecord = {}, confirmed = true, createId?: () => string): EventRecord {
  const title = String(input.title ?? old.title ?? '').trim();
  const when = input.when ?? old.when;
  parse(when);
  if (!title || title.length > 160) throw new Error('事件名称须为 1–160 字');
  for (const field of ['advanceHours', 'remindMinutes']) {
    if (!Number.isFinite(Number(input[field] ?? old[field] ?? 0))) throw new Error('提醒提前量无效');
  }
  if (!old.id && !createId) throw new Error('事件 ID 生成器未配置');
  return {
    id: old.id || createId!(),
    revision: (old.revision || 0) + 1,
    title,
    when,
    annual: (input.annual ?? old.annual) === true,
    enabled: confirmed && (input.enabled ?? old.enabled ?? true),
    confirmed: !!confirmed,
    generate: (input.generate ?? old.generate) !== false,
    advanceHours: Math.max(0, Math.min(720, Number(input.advanceHours ?? old.advanceHours ?? 24))),
    remindMinutes: Math.max(0, Math.min(43200, Number(input.remindMinutes ?? old.remindMinutes ?? 0))),
    channel: ['qq', 'both'].includes(input.channel ?? old.channel) ? (input.channel ?? old.channel) : 'desktop',
    memoryId: old.memoryId || input.memoryId || '',
    sourceId: old.sourceId || input.sourceId || '',
  };
}

function occurrence(eventRecord: EventRecord, now = Date.now()): number | null {
  if (!eventRecord.enabled || !eventRecord.confirmed) return null;
  if (!eventRecord.annual) return parse(eventRecord.when);
  const year = Number(day(now).slice(0, 4));
  for (let currentYear = year; currentYear <= year + 8; currentYear++) {
    let at: number;
    try {
      at = parse(String(currentYear) + eventRecord.when.slice(4));
    } catch {
      continue;
    }
    if (at >= now - 86400000) return at;
  }
  return null;
}

function key(eventRecord: EventRecord, at: number): string {
  return eventRecord.id + ':' + eventRecord.revision + ':' + at;
}

function quiet(now: number, start = 23, end = 8): boolean {
  const hour = new Date(now + 8 * 3600000).getUTCHours();
  if (start === end) return true;
  if (start > end) return hour >= start || hour < end;
  return hour >= start && hour < end;
}

export { day, parse, event, occurrence, key, quiet };
