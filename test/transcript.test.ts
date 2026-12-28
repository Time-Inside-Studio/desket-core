import { expect, test } from 'bun:test';
import { createSessionRules, MAX_SESSIONS } from '../src/chat-session';
import { chatFileLimits, restoreChats, TranscriptChanges } from '../src/session-store';

function clock() {
  let id = 0;
  return { newId: () => 'new-' + ++id, now: () => 100 };
}

const row = { id: 'original', role: 'user', time: 10, text: '一行🙂\n第二行' };

test('only the next committed revision acknowledges a complete incremental batch', () => {
  const info = createSessionRules(clock()).initial();
  const records = [{ info, messages: [row], history: [] }];
  const changes = new TranscriptChanges(2);
  changes.merge(info.id, [row]);
  const batch = changes.write(records);
  changes.acknowledge(2);
  expect(changes.write(records)).toEqual(batch);
  expect(() => changes.acknowledge(4)).toThrow();
  expect(changes.write(records).sessions[0]).toMatchObject({ order: [row.id], additions: [row] });
  changes.acknowledge(3);
  expect(changes.write(records).sessions[0]).toEqual({ info, history: [], additions: [] });
  expect(() => changes.acknowledge(2)).toThrow();
  expect(() => new TranscriptChanges(-1)).toThrow();
});

test('portable chats only restore text, time and speaker to fresh isolated sessions', () => {
  const owner = 'example.role';
  const source = { ...row, debug: 'omit', localMemory: true };
  const chat = { title: '便笺', messages: [source], memoryPolicy: 'global' };
  const file = { format: 'desket.chat', version: 1, characterId: owner, sessions: [chat, chat] };
  const result = restoreChats(file, owner, 1, clock());
  expect(result[0].info.memoryPolicy).toBe('isolated');
  expect(result[0].messages[0]).toEqual({ ...row, id: 'new-1' });
  expect(result[0].info.id).not.toBe(result[1].info.id);
  expect(() => restoreChats(file, owner, MAX_SESSIONS - 1, clock())).toThrow();
  expect(() => restoreChats(file, 'other.role', 0, clock())).toThrow();
  expect(() => restoreChats({ ...file, version: 2 }, owner, 0, clock())).toThrow();
  for (const invalid of [{ role: 'system' }, { time: -1 }, { text: ' ' }, { text: 'a'.repeat(chatFileLimits.text + 1) }]) {
    const sessions = [chat, { ...chat, messages: [{ ...row, ...invalid }] }];
    expect(() => restoreChats({ ...file, sessions }, owner, 0, clock())).toThrow();
  }
});
