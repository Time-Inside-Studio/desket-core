import { expect, test } from 'bun:test';
import { BODY_START, END_MARKER, HEAD_START } from '../src/dialogue-packet';
import { createDialogueDecoder } from '../src/dialogue-result';

const mood = {
  table: () => [{ id: 'neutral' }, { id: 'happy' }],
  span: (start: number, end: number, emotion: string) => ({ start, end, emotion }),
};

const decode = createDialogueDecoder({
  boundaries(text) {
    const result = [0];
    let offset = 0;
    for (const character of text) {
      offset += character.length;
      result.push(offset);
    }
    return new Set(result);
  },
  maxText: 6,
  diagnostic: (full, text) => ({ generatedChars: full.length, returnedChars: text.length, truncated: full.length > text.length }),
  validateDialogue(value) {
    if (!value || typeof value !== 'object' || !Array.isArray((value as { segments?: unknown }).segments)) {
      throw new Error('dialogue-invalid');
    }
  },
});

test('decodes legacy text and reports grapheme-safe truncation diagnostics', () => {
  const fullTexts: string[] = [];
  const result = decode('  你好，朋友。再见  ', { mood, onFullText: text => fullTexts.push(text) });
  expect(result.text).toBe('你好，朋友。');
  expect(result.presentation).toBeNull();
  expect(result.diagnostic).toMatchObject({ reason: 'legacy-text', generatedChars: 8, returnedChars: 6, truncated: true });
  expect(fullTexts).toEqual(['你好，朋友。再见']);

  const longer = decode('123456789', { mood });
  expect(longer.text).toBe('123456');
  expect(longer.diagnostic).toMatchObject({ truncated: true, generatedChars: 9, returnedChars: 6 });
});

test('decodes structured segments, presentation spans, appearance offsets, and scene marks', () => {
  const fullTexts: string[] = [];
  const result = decode(JSON.stringify({
    segments: [{ text: 'Hi ', emotion: 'neutral' }, { text: 'there', emotion: 'happy' }],
    appearanceSegment: 1,
    appearanceSegments: [0, 1],
    sceneMark: 'arrival',
  }), { mood, onFullText: text => fullTexts.push(text) });
  expect(result).toMatchObject({
    text: 'Hi the',
    presentation: [{ start: 0, end: 3, emotion: 'neutral' }, { start: 3, end: 6, emotion: 'happy' }],
    appearanceOffset: 3,
    appearanceOffsets: [0, 3],
    sceneMark: 'arrival',
    diagnostic: { reason: 'structured', generatedChars: 8, returnedChars: 6, truncated: true },
  });
  expect(fullTexts).toEqual(['Hi there']);
});

test('decodes inline packets and preserves packet diagnostics while applying text limits', () => {
  const fullTexts: string[] = [];
  const packet = `${HEAD_START}{"mood":"happy"}${BODY_START}[m:happy]Hello ${END_MARKER}`;
  const result = decode(packet, { mood, onFullText: text => fullTexts.push(text) });
  expect(result.text).toBe('Hello');
  expect(result.presentation).toEqual([{ start: 0, end: 5, emotion: 'happy' }]);
  expect(result.diagnostic).toMatchObject({ reason: 'packet-stream', generatedChars: 5, returnedChars: 5, truncated: false });
  expect(fullTexts).toEqual(['Hello']);
});

test('rejects unfinished structured replies and blank dialogue segments', () => {
  expect(() => decode('```json\n{"segments":[', { mood })).toThrow('台词结构不完整');
  expect(() => decode(JSON.stringify({ segments: [{ text: '   ', emotion: 'neutral' }] }), { mood })).toThrow('台词片段结构无效');
  expect(decode(JSON.stringify({ segments: [{ text: 'text', emotion: 'unknown' }] }), { mood })).toMatchObject({
    text: 'text', presentation: null, diagnostic: { reason: 'invalid-expression' },
  });
  expect(decode(JSON.stringify({ segments: [{ text: 'text' }] }), { mood })).toMatchObject({
    text: 'text', presentation: null, diagnostic: { reason: 'invalid-expression' },
  });
});
