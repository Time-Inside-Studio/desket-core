import { decodePacket } from './dialogue-packet';

type RecordValue = Record<string, unknown>;
type Mood = {
  table(): Array<{ id: string }>;
  span(start: number, end: number, emotion: string): { start: number; end: number; emotion: string };
};
type Packet = {
  text: string;
  presentation: unknown;
  appearanceOffset?: number | null;
  appearanceOffsets?: number[] | null;
  sceneMark?: string;
  sceneAction?: string;
  sceneChange?: string;
  plan?: unknown;
  diagnostic: RecordValue;
};
export type DialogueDecodeDependencies = {
  boundaries(text: string): Set<number>;
  maxText: number;
  diagnostic(full: string, text: string): RecordValue;
  validateDialogue(value: unknown): void;
};
export type DialogueDecodeOptions = { onFullText?: (text: string) => void; mood: Mood };

function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validDialogue(value: unknown): value is { segments: Array<{ text: string; emotion?: unknown }>; plan?: unknown; sceneAction?: unknown; sceneChange?: unknown; appearanceSegment?: unknown; appearanceSegments?: unknown; sceneMark?: unknown } {
  return record(value) && Array.isArray(value.segments) && value.segments.length >= 1 && value.segments.length <= 100 && value.segments.every(segment =>
    record(segment) && typeof segment.text === 'string');
}

function cutPoint(text: string, boundaries: Set<number>, maximum: number) {
  let end = 0;
  for (const boundary of boundaries) if (boundary <= maximum && boundary > end) end = boundary;
  return end;
}

function textDiagnostic(dependencies: DialogueDecodeDependencies, full: string, text: string) {
  return dependencies.diagnostic(full, text);
}

export function createDialogueDecoder(dependencies: DialogueDecodeDependencies) {
  return function decode(content: string, { onFullText = () => {}, mood }: DialogueDecodeOptions) {
    const packet = decodePacket(content, { mood }) as Packet | null;
    if (packet) {
      onFullText(packet.text);
      const end = cutPoint(packet.text, dependencies.boundaries(packet.text), dependencies.maxText);
      const text = packet.text.slice(0, end);
      return { ...packet, text, diagnostic: { ...packet.diagnostic, ...textDiagnostic(dependencies, packet.text, text) } };
    }
    const clean = content.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    if (!/^[{[]/.test(clean)) {
      if (/```|"segments"\s*:/.test(clean)) throw new Error('台词结构不完整，已使用本地回应。');
      onFullText(clean);
      const end = cutPoint(clean, dependencies.boundaries(clean), dependencies.maxText);
      const text = clean.slice(0, end);
      return { text, presentation: null, diagnostic: { reason: 'legacy-text', ...textDiagnostic(dependencies, clean, text) } };
    }
    let value: unknown;
    try {
      value = JSON.parse(clean) as unknown;
    } catch {
      throw new Error('台词结构不完整，已使用本地回应；本次未自动重试。');
    }
    dependencies.validateDialogue(value);
    if (!validDialogue(value)) throw new Error('台词片段结构无效，已使用本地回应。');
    if (value.segments.some(segment => !segment.text.trim())) throw new Error('台词片段结构无效，已使用本地回应。');
    const full = value.segments.map(segment => segment.text).join('');
    onFullText(full);
    const boundarySet = dependencies.boundaries(full);
    const end = cutPoint(full, boundarySet, dependencies.maxText);
    const text = full.slice(0, end);
    if (!text.trim()) throw new Error('台词片段没有正文。');
    let cursor = 0;
    let valid = true;
    const selectable = new Set(mood.table().map(row => row.id));
    const presentation = value.segments.flatMap(segment => {
      const start = cursor;
      cursor += segment.text.length;
      if (start >= end) return [];
      if (typeof segment.emotion !== 'string' || !selectable.has(segment.emotion) || !boundarySet.has(cursor)) {
        valid = false;
        return [];
      }
      return [mood.span(start, Math.min(cursor, end), segment.emotion)];
    });
    let appearanceOffset: number | null = null;
    if (Number.isInteger(value.appearanceSegment) && (value.appearanceSegment as number) >= 0 && (value.appearanceSegment as number) < value.segments.length) {
      const offset = value.segments.slice(0, value.appearanceSegment as number).reduce((total, segment) => total + segment.text.length, 0);
      if (offset < end && boundarySet.has(offset)) appearanceOffset = offset;
    }
    const appearanceOffsets = Array.isArray(value.appearanceSegments) && value.appearanceSegments.length <= 16
      ? value.appearanceSegments.map(index => {
        if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= value.segments.length) return null;
        const offset = value.segments.slice(0, index as number).reduce((total, segment) => total + segment.text.length, 0);
        return offset < end && boundarySet.has(offset) ? offset : null;
      })
      : null;
    return {
      text,
      presentation: valid ? presentation : null,
      ...(typeof value.sceneAction === 'string' ? { sceneAction: value.sceneAction } : {}),
      ...(typeof value.sceneChange === 'string' ? { sceneChange: value.sceneChange } : {}),
      ...(value.plan ? { plan: value.plan } : {}),
      appearanceOffset,
      appearanceOffsets,
      ...(typeof value.sceneMark === 'string' ? { sceneMark: value.sceneMark } : {}),
      diagnostic: { reason: valid ? 'structured' : 'invalid-expression', ...textDiagnostic(dependencies, full, text) },
    };
  };
}
