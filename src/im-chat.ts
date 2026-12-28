import { normalize } from './chat-input';
import type { SessionHost } from './chat-session';
import type { StoredMessage } from './platform-adapter';

// One quiet window per conversation. New sends restart the window, never the transcript.
export const imTiming = { collectMs: 420, messageGapMs: 650 } as const;
export function replySpeed(value: unknown) {
  // Legacy standard and slow settings both retain a conversational pause.
  return value === 'fast' ? 'fast' : 'slow';
}

export function collectDelay(speed: unknown) {
  return replySpeed(speed) === 'fast' ? 0 : imTiming.collectMs;
}

// Local delivery times in ms. Authored pauses can extend the reading interval.
export function replyDelay(ms: number, speed: unknown, text = '', first = false) {
  if (speed === 'fast') return 0;
  if (speed === undefined) return ms;
  const thinkingMs = first ? 900 : imTiming.messageGapMs;
  const typingMs = Math.min(3000, Array.from(text).length * 45);
  return Math.max(ms, thinkingMs + typingMs);
}

// Only decoded dialogue text is eligible. This object belongs to a
// live chat instance and never enters a session snapshot or memory extractor.
export class UnsentReply {
  private pending?: { scope: string; after: string; lines: string[] };

  stage(scope: string, after: string, rows: { spokenText: string }[]) {
    const lines = rows.slice(0, 4).map(row => Array.from(row.spokenText).slice(0, 240).join('')).filter(Boolean);
    this.pending = lines.length ? { scope, after, lines } : undefined;
  }

  accept(scope: string, previous: string, id: string) {
    if (this.pending?.scope === scope && this.pending.after === previous) this.pending.after = id;
    else this.clear();
  }

  peek(scope: string, id: string) {
    const draft = this.pending;
    if (draft?.scope === scope && draft.after === id) return draft.lines;
  }

  take(scope: string, id: string) {
    const lines = this.peek(scope, id);
    this.clear();
    return lines;
  }

  clear() { this.pending = undefined; }
}

export type AcceptedMessage = StoredMessage & {
  channel: string; turnId: string; sequence: number; dialogue?: string; action?: string; storyKey?: string; storyLabel?: string;
};

export function outgoingMessage(value: unknown, host: SessionHost, channel: string, story?: {storyKey: string; storyLabel: string}): AcceptedMessage {
  const input = normalize(value);
  return { id: host.newId(), turnId: host.newId(), sequence: 0, time: host.now(), channel, role: 'user', text: input.text,
    ...(input.structured ? { dialogue: input.dialogue, action: input.action } : {}), ...story };
}

export function pendingMessage(rows: AcceptedMessage[], id: string, storyKey?: string) {
  const row = rows.at(-1);
  if (!row || row.role !== 'user' || row.id !== id || (row.storyKey || '') !== (storyKey || '')) return;
  const input = normalize(row.action ? { dialogue: row.dialogue || '', action: row.action } : row.text);
  return { input, accepted: row };
}

export function deliveryWait(beat?: {pauseMs?: number; typingMs?: number; before?: {pauseMs?: number; typingMs?: number}[]}, fallbackMs = 0) {
  return [beat, ...(beat?.before ?? [])].reduce((time, item) => time + (item?.pauseMs || 0) + (item?.typingMs || 0), 0) || fallbackMs;
}
