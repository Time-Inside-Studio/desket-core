import { expect, test } from 'bun:test';
import { BODY_START, END_MARKER, HEAD_START, PacketStreamParser, finalizePacket, inlineProtocolInstruction, inspectPacketFormat, packetViolationMessage } from '../src/dialogue-packet';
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

test('inlineProtocolInstruction states hard anchors and a complete 1-shot example', () => {
  const prompt = inlineProtocolInstruction({ moodTable: [{ id: 'amused', when: '开心' }] });
  expect(prompt).toContain(`第一个字符必须是 ${HEAD_START}`);
  expect(prompt).toContain(`最后一个字符必须是 ${END_MARKER}`);
  expect(prompt).toContain('完整示例');
  expect(prompt).toContain('[m:amused]');
});

test('only an explicit stop can close an otherwise complete dialogue-only packet', () => {
  const head = { mood: 'neutral', intent: 'respond', happiness: 1, desktopAction: 'none', appearance: null };
  const start = (fields = {}) => HEAD_START + JSON.stringify({ ...head, ...fields }) + BODY_START;
  const text = start() + '[m:neutral]我在。';
  expect(finalizePacket(text, 'stop')).toMatchObject({
    content: text + END_MARKER, recoveredEnd: true, format: { violation: 'missing_end_marker' },
  });
  for (const finish of ['length', 'content_filter', 'other', '']) {
    expect(finalizePacket(text, finish)).toMatchObject({ content: text, recoveredEnd: false });
  }
  for (const content of [
    '我在。', text + END_MARKER, text + END_MARKER + '。', text + BODY_START, text + HEAD_START,
    start() + '[m:neutral]', text + '[m:neu', text + '[a:0]', text + '```', HEAD_START + '{' + BODY_START + '正文',
    start({ appearance: { outfit: 'suit' } }) + '好了。', start({ desktopAction: 'hug' }) + '好。',
    start({ sceneMark: 'window' }) + '好。', start({ intent: 'accept' }) + '好。',
  ]) expect(finalizePacket(content, 'stop')).toMatchObject({ content, recoveredEnd: false });
  for (let length = 1; length < END_MARKER.length; length++) {
    const partial = text + END_MARKER.slice(0, length);
    expect(finalizePacket(partial, 'stop').recoveredEnd).toBe(false);
    const parser = new PacketStreamParser();
    const streamed = [...partial].map(char => parser.push(char)).join('');
    expect(streamed + parser.finish().tail).toBe('我在。');
  }
});

test('inspectPacketFormat strictly classifies packet framing violations', () => {
  expect(inspectPacketFormat(`${HEAD_START}\n{"mood":"happy"}\n${BODY_START}\n你好${END_MARKER}`)).toMatchObject({
    hasMarker: true, valid: true, violation: null,
  });
  expect(inspectPacketFormat('普通纯文本回复')).toMatchObject({
    hasMarker: false, valid: true, violation: null,
  });
  expect(inspectPacketFormat(`\`\`\`\n${HEAD_START}\n{"mood":"happy"}\n${BODY_START}\n你好${END_MARKER}\n\`\`\``)).toMatchObject({
    valid: false, wrappedInFence: true, violation: 'wrapped_in_fence',
  });
  expect(inspectPacketFormat(`好的\n${HEAD_START}\n{"mood":"happy"}\n${BODY_START}\n你好${END_MARKER}`)).toMatchObject({
    valid: false, startsWithHead: false, violation: 'missing_head_start',
  });
  expect(inspectPacketFormat(`${HEAD_START}\n{"mood":"happy"}\n你好${END_MARKER}`)).toMatchObject({
    valid: false, hasBodyStart: false, violation: 'missing_body_start',
  });
  expect(inspectPacketFormat(`${HEAD_START}\n{"mood":"happy"}\n${BODY_START}\n你好`)).toMatchObject({
    valid: false, hasEndMarker: false, violation: 'missing_end_marker',
  });
  expect(inspectPacketFormat(`${HEAD_START}\n{"mood":"happy"}\n${BODY_START}\n你好${END_MARKER}。`)).toMatchObject({
    valid: false, hasEndMarker: true, endsWithEnd: false, violation: 'trailing_after_end',
  });
  expect(packetViolationMessage('missing_end_marker')).toContain('中断');
  expect(packetViolationMessage('wrapped_in_fence')).toContain('代码块');
});
