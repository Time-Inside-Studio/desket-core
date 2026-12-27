const HEAD_START = '<<<DESKET:HEAD>>>';
const BODY_START = '<<<DESKET:BODY>>>';
const END_MARKER = '<<<DESKET:END>>>';
const MAX_HEAD_CHARS = 4096;

export function packetTagPattern() {
  return /\[(m|a):([a-zA-Z0-9_-]{1,32})\]/g;
}

type InstructionOptions = {
  separateAppearance?: boolean;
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

export function inlineAppearanceHint(appearanceContext: InstructionOptions['appearanceContext']) {
  return appearanceContext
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
}

export const packetReminder = [
  '历史消息只保留了台词。本轮必须输出完整数据包，即使只回复一个字也要另起一行写完最后的结束标记。',
  HEAD_START,
  '单行 HEAD JSON',
  BODY_START,
  '角色台词',
  END_MARKER,
].join('\n');

function inlineProtocolInstruction({ moodTable = [], appearanceContext = null, separateAppearance = false }: InstructionOptions = {}) {
  const moodList = moodTable.map((row) => ({ id: row.id, when: row.when, ...(row.avoid ? { avoid: row.avoid } : {}) }));
  const sampleMood = moodTable[0]?.id || 'neutral';
  const headSchema = appearanceContext
    ? '{"mood":"neutral","intent":"respond","happiness":0,"desktopAction":"none","appearance":null}'
    : '{"mood":"neutral","intent":"respond","happiness":0,"desktopAction":"none"}';
  const sampleHead = appearanceContext
    ? JSON.stringify({ mood: sampleMood, intent: 'respond', happiness: 1, desktopAction: 'none', appearance: null })
    : JSON.stringify({ mood: sampleMood, intent: 'respond', happiness: 1, desktopAction: 'none' });
  const appearanceHint = separateAppearance ? '' : inlineAppearanceHint(appearanceContext);
  return [
    '流式数据包输出格式（必须严格遵守，缺一不可）：',
    `${HEAD_START}`,
    headSchema,
    `${BODY_START}`,
    '[m:表情ID]角色台词正文……（若中途情绪明显转折，可在新句前插入 [m:新表情ID]；若有外观动作完成时机，可插入 [a:0]）',
    `${END_MARKER}`,
    '硬性格式要求：',
    `1. 回复的第一个字符必须是 ${HEAD_START}，最后一个字符必须是 ${END_MARKER}，输出完 ${END_MARKER} 后立即结束。`,
    `2. ${HEAD_START} 之前与 ${END_MARKER} 之后禁止出现任何解释、前言、空行、标点或 Markdown 代码块（如 \`\`\`）。`,
    `3. 绝对不可省略 ${HEAD_START}、${BODY_START} 或 ${END_MARKER}，三段标记必须完整闭合。`,
    '4. HEAD 必须是单行合法 JSON；mood 与 [m:...] 只能从以下可选表情 ID 中选取：' + JSON.stringify(moodList),
    '5. happiness 为 0~3 整数（0平静、1轻微开心、2开心、3明显开心）；desktopAction 仅 "none" 或 "hug"。' + appearanceHint,
    '完整示例（仅示范结构，不要照抄台词）：',
    `${HEAD_START}`,
    sampleHead,
    `${BODY_START}`,
    `[m:${sampleMood}]知道了，这就过去。`,
    `${END_MARKER}`,
  ].join('\n');
}

type PacketFormatViolation =
  | 'wrapped_in_fence'
  | 'missing_head_start'
  | 'missing_body_start'
  | 'missing_end_marker'
  | 'trailing_after_end';

type PacketFormatCheck = {
  hasMarker: boolean;
  startsWithHead: boolean;
  hasBodyStart: boolean;
  hasEndMarker: boolean;
  endsWithEnd: boolean;
  wrappedInFence: boolean;
  valid: boolean;
  violation: PacketFormatViolation | null;
};

function inspectPacketFormat(content: unknown): PacketFormatCheck {
  const text = String(content ?? '').trim();
  const hasMarker = text.includes('<<<DESKET:');
  const startsWithHead = text.startsWith(HEAD_START);
  const hasBodyStart = text.includes(BODY_START);
  const hasEndMarker = text.includes(END_MARKER);
  const endsWithEnd = text.endsWith(END_MARKER);
  const wrappedInFence = hasMarker && (/^```[\s\S]*<<<DESKET:/.test(text) || /<<<DESKET:[\s\S]*```$/.test(text));
  if (!hasMarker) {
    return {
      hasMarker: false,
      startsWithHead: false,
      hasBodyStart: false,
      hasEndMarker: false,
      endsWithEnd: false,
      wrappedInFence: false,
      valid: true,
      violation: null,
    };
  }
  const violation: PacketFormatViolation | null = wrappedInFence
    ? 'wrapped_in_fence'
    : !startsWithHead
      ? 'missing_head_start'
      : !hasBodyStart
        ? 'missing_body_start'
        : !hasEndMarker
          ? 'missing_end_marker'
          : !endsWithEnd
            ? 'trailing_after_end'
            : null;
  return {
    hasMarker,
    startsWithHead,
    hasBodyStart,
    hasEndMarker,
    endsWithEnd,
    wrappedInFence,
    valid: violation === null,
    violation,
  };
}

// Keep standalone decoding strict. Only the request boundary has the provider's finish reason.
export function finalizePacket(text: string, finish: string) {
  const format = inspectPacketFormat(text);
  const unchanged = { content: text, format, recoveredEnd: false };
  if (finish !== 'stop' || format.violation !== 'missing_end_marker') return unchanged;

  const bodyAt = text.indexOf(BODY_START);
  const raw = text.slice(HEAD_START.length, bodyAt).trim();
  if (raw.length > MAX_HEAD_CHARS || !raw.startsWith('{') || !raw.endsWith('}') || /[\r\n]|<<<|>>>/.test(raw)) return unchanged;
  const head = parseHeadJson(raw);
  if (!head || typeof head.mood !== 'string' || !head.mood.trim()) return unchanged;
  // Never infer completion of an action, a scene transition or an extension we don't know.
  if (Object.keys(head).some(key => !['mood', 'intent', 'happiness', 'desktopAction', 'appearance'].includes(key)) ||
      (head.intent !== undefined && head.intent !== 'respond') || head.appearance != null ||
      (head.desktopAction !== undefined && head.desktopAction !== 'none') ||
      (head.happiness !== undefined && (typeof head.happiness !== 'number' || ![0, 1, 2, 3].includes(head.happiness)))) return unchanged;

  const body = text.slice(bodyAt + BODY_START.length).replace(/\[m:[a-zA-Z0-9_-]{1,32}\]/g, '').trim();
  if (!body || /<<<|>>>|DESKET:|<+$|```|\[(?:a|m):|\[(?:a|m)?$/i.test(body)) return unchanged;
  return { content: text + END_MARKER, format, recoveredEnd: true };
}

function packetViolationMessage(violation: PacketFormatViolation | null): string {
  switch (violation) {
    case 'wrapped_in_fence':
      return '模型回复包含多余代码块标记，未按协议格式输出，请重新发送';
    case 'missing_head_start':
    case 'missing_body_start':
      return '模型回复格式不规范，缺少协议头或正文标记，请重新发送';
    case 'trailing_after_end':
      return '模型回复在结束标记后包含多余内容，请重新发送';
    case 'missing_end_marker':
    default:
      return '模型回复中断，未完整输出结束标记，请重新发送';
  }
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
        // A split end marker still buffered at EOF must never reach the visible draft.
        const end = this.buf.length - this._partialMarkerTail(this.buf, END_MARKER);
        out += this._consumeTags(this.buf.slice(0, end), true);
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
    const pattern = packetTagPattern();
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
  inspectPacketFormat,
  packetViolationMessage,
  PacketStreamParser,
  decodePacket,
  type PacketFormatCheck,
  type PacketFormatViolation,
};
