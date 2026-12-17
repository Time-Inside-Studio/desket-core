const HEAD_START = '<<<DESKET:HEAD>>>';
const BODY_START = '<<<DESKET:BODY>>>';
const END_MARKER = '<<<DESKET:END>>>';
const MAX_HEAD_CHARS = 4096;

type InstructionOptions = {
  moodTable?: Array<{ id: string; when?: string; avoid?: string }>;
  appearanceContext?: {
    outfit?: unknown;
    wear?: unknown;
    pose?: unknown;
    location?: unknown;
    candidates?: Record<string, unknown>;
    substateCandidates?: Array<{ id: string }>;
  } | null;
};

function inlineProtocolInstruction({ moodTable = [], appearanceContext = null }: InstructionOptions = {}) {
  const moodList = moodTable.map((row) => ({ id: row.id, when: row.when, ...(row.avoid ? { avoid: row.avoid } : {}) }));
  const headSchema = appearanceContext
    ? '{"mood":"neutral","intent":"respond","happiness":0,"desktopAction":"none","appearance":null}'
    : '{"mood":"neutral","intent":"respond","happiness":0,"desktopAction":"none"}';
  const appearanceHint = appearanceContext
    ? '\n外观变更规则（仅在用户明确请求且角色同意时填写，否则填 null）：' +
      JSON.stringify({
        current: {
          outfit: appearanceContext.outfit,
          wear: appearanceContext.wear,
          pose: appearanceContext.pose,
          location: appearanceContext.location,
        },
        allowedOutfits: Object.keys(appearanceContext.candidates || {}),
        allowedSubstates: (appearanceContext.substateCandidates || []).map((s) => s.id),
      })
    : '';
  return [
    '流式数据包输出格式（严格遵守，不要用 markdown 代码块包裹）：',
    `${HEAD_START}`,
    headSchema,
    `${BODY_START}`,
    '[m:表情ID]角色台词正文……（若中途情绪明显转折，可在新句前插入 [m:新表情ID]；若有外观动作完成时机，可插入 [a:0]）',
    `${END_MARKER}`,
    '约束：HEAD 必须是单行合法 JSON；mood 与 [m:...] 只能从以下可选表情 ID 中选取：' + JSON.stringify(moodList),
    'happiness 为 0~3 整数（0平静、1轻微开心、2开心、3明显开心）；desktopAction 仅 "none" 或 "hug"。' + appearanceHint,
  ].join('\n');
}

function parseHeadJson(raw: string): Record<string, unknown> | null {
  const clean = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  if (!clean) return null;
  try {
    const parsed = JSON.parse(clean);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

class PacketStreamParser {
  onHead: ((head: unknown) => void) | null;
  state: 'detect' | 'plain' | 'head' | 'body' | 'done';
  buf: string;
  headRaw: string;
  head: Record<string, unknown> | null;
  text: string;
  moodMarkers: Array<{ offset: number; emotion: string }>;
  actionMarkers: Array<{ offset: number; index: number }>;
  headNotified: boolean;
  bodyStarted: boolean;

  constructor({ onHead }: { onHead?: (head: unknown) => void } = {}) {
    this.onHead = typeof onHead === 'function' ? onHead : null;
    this.state = 'detect';
    this.buf = '';
    this.headRaw = '';
    this.head = null;
    this.text = '';
    this.moodMarkers = [];
    this.actionMarkers = [];
    this.headNotified = false;
    this.bodyStarted = false;
  }

  push(chunk: string): string {
    if (typeof chunk !== 'string' || !chunk || this.state === 'done') return '';
    if (this.state === 'plain') {
      this.text += chunk;
      return chunk;
    }
    this.buf += chunk;
    let out = '';

    if (this.state === 'detect') {
      const trimmed = this.buf.replace(/^\s+/, '');
      if (!trimmed) return '';
      if (HEAD_START.startsWith(trimmed)) {
        if (trimmed.length < HEAD_START.length) return '';
        this.state = 'head';
        this.buf = trimmed.slice(HEAD_START.length);
      } else if (trimmed.startsWith(HEAD_START)) {
        this.state = 'head';
        this.buf = trimmed.slice(HEAD_START.length);
      } else {
        this.state = 'plain';
        const plain = this.buf;
        this.buf = '';
        this.text += plain;
        return plain;
      }
    }

    if (this.state === 'head') {
      const idx = this.buf.indexOf(BODY_START);
      if (idx === -1) {
        if (this.buf.length > MAX_HEAD_CHARS) {
          this.state = 'plain';
          const fallback = this.buf;
          this.buf = '';
          this.text += fallback;
          return fallback;
        }
        return '';
      }
      this.headRaw = this.buf.slice(0, idx);
      this.head = parseHeadJson(this.headRaw);
      this.buf = this.buf.slice(idx + BODY_START.length).replace(/^\r?\n/, '');
      this.state = 'body';
      if (!this.headNotified) {
        this.headNotified = true;
        try {
          this.onHead?.(this.head);
        } catch {
          // Keep streaming body even if local head consumer rejects an invalid field.
        }
      }
    }

    if (this.state === 'body') {
      out += this._drainBody(false);
    }
    return out;
  }

  _drainBody(final: boolean): string {
    let out = '';
    while (this.buf.length > 0) {
      const endIdx = this.buf.indexOf(END_MARKER);
      if (endIdx !== -1) {
        out += this._consumeTags(this.buf.slice(0, endIdx), true);
        this.buf = '';
        this.state = 'done';
        return out;
      }
      if (!final) {
        const partialEnd = this._partialMarkerTail(this.buf, END_MARKER);
        const safeLen = this.buf.length - partialEnd;
        const segment = this.buf.slice(0, safeLen);
        const keep = this._partialTagTail(segment);
        const emitLen = segment.length - keep;
        if (emitLen <= 0) break;
        out += this._consumeTags(segment.slice(0, emitLen), false);
        this.buf = this.buf.slice(emitLen);
        break;
      } else {
        out += this._consumeTags(this.buf, true);
        this.buf = '';
        break;
      }
    }
    return out;
  }

  _partialMarkerTail(str: string, marker: string): number {
    const maxCheck = Math.min(str.length, marker.length - 1);
    for (let len = maxCheck; len > 0; len--) {
      if (marker.startsWith(str.slice(str.length - len))) return len;
    }
    return 0;
  }

  _partialTagTail(str: string): number {
    const open = str.lastIndexOf('[');
    if (open === -1) return 0;
    const tail = str.slice(open);
    if (tail.includes(']')) return 0;
    if (tail.length <= 24 && /^\[(?:m|a)?(?::[a-zA-Z0-9_-]*)?$/.test(tail)) return tail.length;
    return 0;
  }

  _consumeTags(segment: string, final: boolean): string {
    let visible = '';
    const pattern = /\[(m|a):([a-zA-Z0-9_-]{1,32})\]/g;
    let last = 0;
    let match;
    while ((match = pattern.exec(segment)) !== null) {
      if (match.index > last) {
        let chunk = segment.slice(last, match.index);
        if (!this.bodyStarted) {
          chunk = chunk.replace(/^[\r\n]+/, '');
          if (chunk) this.bodyStarted = true;
        }
        if (chunk) {
          this.text += chunk;
          visible += chunk;
        }
      }
      if (match[1] === 'm') {
        this.moodMarkers.push({ offset: this.text.length, emotion: match[2] });
      } else if (match[1] === 'a') {
        const idx = Number(match[2]);
        if (Number.isInteger(idx) && idx >= 0 && idx < 16) {
          this.actionMarkers.push({ offset: this.text.length, index: idx });
        }
      }
      last = match.index + match[0].length;
    }
    if (last < segment.length) {
      let rest = segment.slice(last);
      if (!this.bodyStarted) {
        rest = rest.replace(/^[\r\n]+/, '');
        if (rest) this.bodyStarted = true;
      }
      const trimmed = final ? rest.replace(/\s+$/, '') : rest;
      if (trimmed) {
        this.text += trimmed;
        visible += trimmed;
      }
    }
    return visible;
  }

  finish(): { mode: 'packet' | 'plain'; head: Record<string, unknown> | null; text: string; moodMarkers: Array<{ offset: number; emotion: string }>; actionMarkers: Array<{ offset: number; index: number }>; tail: string } {
    let tail = '';
    if (this.state === 'detect' && this.buf) {
      this.state = 'plain';
      tail = this.buf;
      this.buf = '';
      this.text += tail;
    } else if (this.state === 'body' && this.buf) {
      tail = this._drainBody(true);
    } else if (this.state === 'head' && this.buf) {
      this.state = 'plain';
      tail = this.buf;
      this.buf = '';
      this.text += tail;
    }
    const cleanText = this.text.trim();
    const isPacket = this.state !== 'plain' && (this.head !== null || this.moodMarkers.length > 0);
    return {
      mode: isPacket ? 'packet' : 'plain',
      head: this.head,
      text: cleanText,
      moodMarkers: this.moodMarkers,
      actionMarkers: this.actionMarkers,
      tail,
    };
  }
}

function decodePacket(content: unknown, { mood }: { mood?: { table?: () => Array<{ id: string }>; span?: (start: number, end: number, emotion: string) => { start: number; end: number; emotion: string } } } = {}) {
  const parser = new PacketStreamParser();
  parser.push(String(content || ''));
  const result = parser.finish();
  if (result.mode !== 'packet' || !result.text) return null;
  const selectable = new Set((mood?.table?.() || []).map((row) => row.id));
  const defaultMood =
    typeof result.head?.mood === 'string' && (!selectable.size || selectable.has(result.head.mood))
      ? result.head.mood
      : 'neutral';
  const markers = result.moodMarkers
    .filter((m) => !selectable.size || selectable.has(m.emotion))
    .sort((a, b) => a.offset - b.offset);
  const segments = [];
  if (!markers.length) {
    segments.push(mood?.span ? mood.span(0, result.text.length, defaultMood) : { start: 0, end: result.text.length, emotion: defaultMood });
  } else {
    let cursor = 0;
    let currentEmotion = markers[0].offset === 0 ? markers[0].emotion : defaultMood;
    for (const marker of markers) {
      const pos = Math.max(cursor, Math.min(result.text.length, marker.offset));
      if (pos > cursor) {
        segments.push(mood?.span ? mood.span(cursor, pos, currentEmotion) : { start: cursor, end: pos, emotion: currentEmotion });
        cursor = pos;
      }
      currentEmotion = marker.emotion;
    }
    if (cursor < result.text.length) {
      segments.push(mood?.span ? mood.span(cursor, result.text.length, currentEmotion) : { start: cursor, end: result.text.length, emotion: currentEmotion });
    }
  }
  const appearanceOffsets = result.actionMarkers.length
    ? result.actionMarkers.reduce<number[]>((acc, item) => {
        acc[item.index] = Math.min(result.text.length, item.offset);
        return acc;
      }, [])
    : null;
  return {
    text: result.text,
    head: result.head,
    presentation: segments,
    appearanceOffset: appearanceOffsets?.[0] ?? null,
    appearanceOffsets,
    diagnostic: { reason: 'packet-stream', truncated: false },
  };
}

export {
  HEAD_START,
  BODY_START,
  END_MARKER,
  inlineProtocolInstruction,
  PacketStreamParser,
  decodePacket,
};
