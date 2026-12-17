import { expect, test } from 'bun:test';
import {
  bindPresentationIR, compilePresentationIR, compilePresentationPlan, createExpressionPlanner, createPresentationStream,
  expressionTrack, isPresentationPlan, type MotionTrack, type PresentationLayer, type PresentationMessage,
} from '../src/presentation';

const scene = { pose: 'idle', outfit: 'coat', substate: 'original', assetRevision: 2, allowRestricted: false,
  width: 120, height: 220, contentTop: 6, anchors: { speech: { x: 0.2, y: 0.1 } } };
const idle = { eyes: 'open', mouth: 'smile' };
const layer = (assetId: string): PresentationLayer => ({ assetId, x: 0, y: 0, opacity: 1, dynamic: true });
const source = {
  idle, blink: true, gaze: true, emotions: ['amused'],
  allowed: (id: string) => id !== 'blocked',
  select: () => ({ resting: idle, speaking: idle }),
  layers: (face: typeof idle) => [layer('coat'), layer(face.eyes), layer(face.mouth), layer('blocked'),
    { ...layer('blocked'), frames: ['blocked', 'ribbon', null], fps: 8, centered: true, rotation: 10 }],
};

test('scene IR shares layers across face combinations and preserves transparent sequence slots', () => {
  const ir = compilePresentationIR(scene, source);
  expect(ir).toEqual(compilePresentationIR(scene, source));
  expect(ir.pool).toHaveLength(9);
  expect(ir.assets).toHaveLength(9);
  expect(JSON.stringify(ir)).not.toContain('blocked');
  expect(ir.pool[ir.layers[3]].frames).toEqual([null, 'ribbon', null]);
  const bindings: string[] = [];
  const native = bindPresentationIR(JSON.parse(JSON.stringify(ir)), layer => {
    bindings.push(layer.assetId);
    return `local/${layer.assetId}`;
  });
  expect(bindings).toHaveLength(9);
  expect(native.expressions?.amused.blinkMouthLayers[1]).toEqual(['local/coat', 'local/eyes-blink', 'local/smile-2', 'local/ribbon']);
  expect(native.gazeLayers?.[1][1]).toBe('local/eyes-look-right');
  expect(JSON.stringify(ir)).not.toContain('local/');
});

test('scene compilation bounds geometry, sequence rates, asset references and candidate counts', () => {
  for (const invalid of [layer('../outside'), layer('C:\\art.png'), { ...layer('body'), opacity: NaN },
    { ...layer('body'), frames: ['body', null], fps: 25 }]) {
    expect(() => compilePresentationIR(scene, { ...source, layers: () => [invalid] })).toThrow();
  }
  expect(() => compilePresentationIR({ ...scene, width: 4097 }, source)).toThrow();
  expect(() => compilePresentationIR(scene, { ...source, emotions: Array(33).fill('neutral') })).toThrow();
  const ir = compilePresentationIR(scene, source);
  expect(() => bindPresentationIR({ ...ir, layers: [-1] }, layer => layer)).toThrow();
});

const animation = { sleeping: false, energy: 100 };
const nod: MotionTrack = { id: 'nod', revision: 1, property: 'y', priority: 'action', mode: 'hold', interpolation: 'linear',
  durationMs: 200, elapsedMs: 0, keyframes: [{ timeMs: 0, value: 0 }, { timeMs: 200, value: 8 }] };

test('scene changes, transaction boundaries and resync determine the next plan base', () => {
  const messages: PresentationMessage[] = [];
  const send = createPresentationStream('role', message => messages.push(message), { plans: true });
  const frame = { ...scene, nativeAnimation: animation, mirror: false, expressionRevision: 0 };
  send({ kind: 'describe', payload: frame });
  send({ kind: 'state', payload: { ...frame, mirror: true, tracks: [nod] } });
  expect(messages[1].payload).toEqual(compilePresentationPlan(1, animation, true, [nod]));
  send({ kind: 'state', payload: { ...frame, assetRevision: 3 } });
  const transaction = { token: 'tx', sessionId: 'role', eventId: 'wear', epoch: 1, revision: 2 };
  send({ kind: 'preview', payload: { transaction, frame } });
  send({ kind: 'state', payload: { ...frame, assetRevision: 3 } });
  send({ kind: 'resync', payload: { frame, active: true } });
  send({ kind: 'state', payload: frame });
  expect(messages.map(message => message.kind)).toEqual(['describe', 'plan', 'state', 'preview', 'state', 'resync', 'plan']);
  expect(messages.at(-1)?.payload).toEqual(compilePresentationPlan(6, animation));
});

test('invalid track definitions and malformed plans are rejected before sequencing', () => {
  const plan = compilePresentationPlan(1, animation, true, [nod]);
  const messages: PresentationMessage[] = [];
  const send = createPresentationStream('role', message => messages.push(message));
  for (const invalid of [{ baseSeq: 0 }, { version: 2 }, { animation: null }, { tracks: [null] }, { tracks: [nod, nod] },
    { tracks: [{ ...nod, keyframes: [...nod.keyframes].reverse() }] }, { tracks: [{ ...nod, durationMs: 100 }] }]) {
    expect(isPresentationPlan({ ...plan, ...invalid })).toBe(false);
    expect(() => send({ kind: 'plan', payload: { ...plan, ...invalid } })).toThrow();
  }
  send({ kind: 'describe', payload: scene });
  expect(messages[0].seq).toBe(1);
});

test('effective dialogue time publishes policy, segment, speaking and sweat boundaries only', () => {
  const changed = createExpressionPlanner();
  const external = { version: 1, seq: 0, elapsed: 0, offset: 1, speaking: true, ended: false };
  const player = { lineId: 'line', external, dialogue: true, held: true, until: -Infinity, policy: { minimumMs: 800 },
    enter: 'neutral', settle: 'neutral', presentation: [
      { start: 0, end: 2, emotion: 'amused', sweat: 'none' as const },
      { start: 2, end: 4, emotion: 'awkward', sweat: 'face' as const },
    ] };
  const events: number[] = [];
  for (let step = 0; step < 600; step++) {
    Object.assign(external, { seq: step, elapsed: step * 10, offset: step < 20 ? 2 : 3 });
    if (changed(expressionTrack(player, 'play'))) events.push(external.elapsed);
  }
  expect(events).toEqual([0, 200, 800, 3200]);
  expect(changed(expressionTrack(player, 'pause'))).toBe(true);
  expect(changed(expressionTrack(player, 'resume'))).toBe(true);
  external.ended = true;
  expect(changed(expressionTrack(player, 'close'))).toBe(true);
  expect(isPresentationPlan({ ...compilePresentationPlan(1, animation), animation: { ...animation,
    expression: { ...expressionTrack(player, 'play'), segments: [{ start: 1, end: 2 }] } } })).toBe(false);
});
