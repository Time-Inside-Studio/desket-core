import { describe, expect, test } from 'bun:test';
import { DialoguePrefix, StreamDialogueFilter } from '../src/dialogue-stream';
import { limit, normalize } from '../src/chat-input';

describe('DialoguePrefix', () => {
  test('streams escaped text across chunks and validates the completed object', () => {
    const prefix = new DialoguePrefix();
    expect(prefix.push('{"segments":[{"text":"你好\\uD83D')).toBe('你好');
    expect(prefix.push('\\uDE00\\n世界"}]}')).toBe('😀\n世界');
    expect(prefix.finish()).toEqual({ segments: [{ text: '你好😀\n世界' }] });
    expect(() => prefix.push(' ')).toThrow('stream-closed');
  });

  test('rejects duplicate keys, invalid segments and excessive byte counts', () => {
    const duplicate = new DialoguePrefix();
    expect(() => duplicate.push('{"segments":[],"segments":[]}')).toThrow();
    for (const raw of ['{"segments":[]}', '{"segments":[{"text":" "}]}', '{"segments":[{}]}']) {
      const prefix = new DialoguePrefix();
      prefix.push(raw);
      expect(() => prefix.finish()).toThrow();
    }
    const limited = new DialoguePrefix({ maxBytes: 3 });
    expect(() => limited.push('"😀"')).toThrow();
  });
});

describe('StreamDialogueFilter', () => {
  test('handles plain text and fenced structured output', () => {
    const plain = new StreamDialogueFilter();
    expect(plain.push('  hello')).toBe('  hello');
    expect(plain.push(' world')).toBe(' world');
    const fenced = new StreamDialogueFilter();
    expect(fenced.push('```json\n{"segments":[{"text":"hello')).toBe('hello');
    expect(fenced.push(' world"}]}')).toBe(' world');
    expect(fenced.push('```')).toBe('');
  });

  test('falls back before output and stops after output on malformed JSON', () => {
    const fallback = new StreamDialogueFilter();
    expect(fallback.push('{"invalid":,')).toBe('{"invalid":,');
    expect(fallback.push(' next')).toBe(' next');
    const stopped = new StreamDialogueFilter();
    expect(stopped.push('{"segments":[{"text":"hello')).toBe('hello');
    expect(stopped.push('"},,')).toBe('');
    expect(stopped.push('later')).toBe('');
  });
});

test('chat input preserves dialogue and action validation', () => {
  expect(normalize('  hello  ')).toEqual({ text: 'hello', dialogue: 'hello', action: '', structured: false });
  expect(normalize({ dialogue: 'hello', action: 'wave' })).toEqual({ text: '【实际行动】\nwave\n\n【对话】\nhello', dialogue: 'hello', action: 'wave', structured: true });
  expect(() => normalize({ dialogue: '', action: '' })).toThrow();
  expect(() => normalize('a'.repeat(limit + 1))).toThrow();
});
