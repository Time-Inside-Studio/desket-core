import { expect, test } from 'bun:test';
import { selectTouch, touchGate, waitingTouchValid } from '../src/interaction-runtime';
import { actionClauses, actions, clothingRequest, explicitSelection, list, named, preflight, resolve, visualRequest } from '../src/substate-catalog';

test('touch gating and selection respect overrides and manual lines', () => {
  const gate = { alive: () => true, replyBlocked: () => false, waiting: () => false, generated: false, generating: () => true };
  expect(touchGate(gate)).toBe('wait');
  expect(touchGate({ ...gate, waiting: () => true })).toBe('blocked');
  const local = { part: 'head', id: 'old', canon: { sourceIds: ['old'] }, text: '旧台词' };
  const ports = { available: true, context: () => ({ relationship: 'friend' }), local: () => ({ text: '手动台词', source: 'manual' }), pick: () => { throw Error('unexpected'); } };
  expect(selectTouch(local, null, false, ports)).toEqual({ part: 'head', text: '手动台词', source: 'manual', kind: 'local', sourceIds: [], provenance: '手动编辑的本地台词' });
  expect(selectTouch({ ...local, touchOverride: 'sleep' }, null, false, ports).text).toBe('旧台词');
});

test('visual recognition and named selection preserve ambiguity', () => {
  const row = { id: 'one', name: '脱上衣 · 便服', signature: 'a', scope: 'scope', category: 'body', automatic: true, traits: { wear: 'shirtless', shoes: true } };
  expect(named([row], '便服', { wear: 'shirtless', shoes: true })).toBe(row);
  expect(explicitSelection('切换到「脱上衣 · 便服」', [row])).toMatchObject({ substate: 'one', selectionScope: 'scope' });
  expect(resolve([row], () => undefined, { wear: 'shirtless' }, () => 'one')).toBe(row);
  expect(actionClauses('他说「可以吗？」；脱上衣？')).toEqual([{ text: '他说「可以吗？」', question: false }, { text: '脱上衣', question: true }, { text: '', question: false }]);
  expect(visualRequest('把上衣脱了')).toBe(true);
  expect(clothingRequest('不要脱裤子')).toBeNull();
  expect(clothingRequest('脱下裤子')).toBe('remove-pants');
  expect(actions('脱下上衣，然后脱下裤子', [], undefined, {})).toMatchObject([{ wear: 'shirtless' }, { meaning: { operation: 'remove-pants' } }]);
  expect(actions('明天脱下上衣', [], undefined, {})).toEqual([]);
});

test('catalog marks missing assets and checks installed files', () => {
  const manifest = { composition: { assets: { body: { file: '身体_鞋.png' } } } };
  const project = { states: [{ layers: [{ slot: 'body', frames: ['body'] }] }] };
  const composition = { resolve: () => ({ body: 'body' }), editKey: (_outfit: string, _pose: string, id?: string) => id || 'scope', appearanceOptions: () => [{ id: 'custom', name: '搭配' }], projectRestricted: () => false };
  const [row] = list(manifest, new Map(), composition, { entries: { custom: project } }, { outfit: 'work', pose: 'standing', shoes: false });
  expect(row).toMatchObject({ available: true, automatic: true, traits: { shoes: true, known: true } });
  expect(preflight(row, manifest, () => false)).toBe(false);
  expect(preflight(row, manifest, () => true)).toBe(true);
});

test('waiting touch requires its original context and visible surface', () => {
  const ports = { alive: () => true, quitting: () => false, suspended: () => false, replyBlocked: () => false, sleeping: () => false, focusMode: () => false, clickThrough: () => false, sameLibrary: () => true, sameScene: () => true, sameContext: () => true, visible: () => true };
  expect(waitingTouchValid(ports)).toBe(true);
  expect(waitingTouchValid({ ...ports, sameContext: () => false })).toBe(false);
});
