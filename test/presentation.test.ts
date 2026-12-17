import { expect, test } from 'bun:test';
import { createDescriptionPublisher, createPresentationStream, isPresentationMessage, type PresentationMessage } from '../src/presentation';

test('one unchanged description produces one message and only new revisions resend expression candidates', () => {
  const delivered: PresentationMessage[] = [];
  const send = createPresentationStream('role-1', message => delivered.push(message));
  const publisher = createDescriptionPublisher();
  const frame = { pose: 'idle', expressionRevision: 1, expressions: { happy: [] } };
  for (let sample = 0; sample < 600; sample++) publisher.submit(frame, {}, send);
  expect(delivered).toHaveLength(1);
  publisher.submit({ ...frame, pose: 'sitting' }, {}, send);
  expect(delivered[1].payload).toEqual({ pose: 'sitting', expressionRevision: 1 });
  const next = { ...frame, expressionRevision: 2 };
  publisher.submit(next, {}, send);
  const transaction = { token: 'tx', sessionId: 'a', epoch: 1, revision: 1, eventId: 'swap' };
  publisher.submit(next, { preview: transaction }, send);
  publisher.submit(next, { activate: transaction }, send);
  publisher.invalidate();
  publisher.submit(next, {}, send);
  expect(delivered.map(message => message.kind)).toEqual(['describe', 'state', 'describe', 'preview', 'activate', 'describe']);
  expect(delivered.at(-1)?.payload).toEqual(next);
});

test('control validation precedes sequencing and preserves transactional playback boundaries', () => {
  const messages: PresentationMessage[] = [];
  const send = createPresentationStream('role-1', message => messages.push(message));
  const transaction = { token: 'swap', eventId: 'wardrobe', sessionId: 'role', epoch: 0, revision: 1 };
  const frame = { pose: 'standing' };
  send({ kind: 'describe', payload: frame });
  for (const invalid of [
    { kind: 'frame', payload: frame },
    { kind: 'activity', payload: { active: 1 } },
    { kind: 'prepare', payload: { transaction } },
    { kind: 'discard', payload: { transaction: { ...transaction, epoch: -1 } } },
    { kind: 'action', payload: { operation: 'start', token: 'wave', durationMs: 10001 } },
    { kind: 'resync', payload: { active: true, action: {} } },
  ]) expect(() => send(invalid)).toThrow('presentation-invalid-command');
  for (const kind of ['prepare', 'preview', 'activate']) send({ kind, payload: { transaction, frame } });
  send({ kind: 'action', payload: { operation: 'start', token: 'wave', durationMs: 400 } });
  send({ kind: 'action', payload: { operation: 'cancel', token: 'wave' } });
  expect(messages.map(message => message.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(messages.every(isPresentationMessage)).toBe(true);
  expect(isPresentationMessage({ ...messages[0], protocolVersion: 2 })).toBe(false);
  expect(isPresentationMessage({ ...messages[0], seq: 0 })).toBe(false);
  expect(() => createPresentationStream('角'.repeat(43), () => {})).toThrow();
});
