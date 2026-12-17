import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';

test('the portable entry runs in a bare QuickJS context with a native playback sink', async () => {
  const build = await Bun.build({ entrypoints: [resolve(import.meta.dirname, '../src/embedded.ts')], target: 'browser', format: 'iife' });
  expect(build.success).toBe(true);
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  const context = engine.newContext();
  try {
    const source = await build.outputs[0].text();
    const result = context.unwrapResult(context.evalCode(`${source}
      const { createSessionRules, createPresentationStream, parseRpcPacket } = DesketCore;
      const session = createSessionRules({ now: () => 23, newId: () => 'abc' }).create(1);
      const messages = [];
      const send = createPresentationStream(session.id, message => messages.push(message));
      send({ kind: 'activity', payload: { active: true } });
      const ir = DesketCore.compilePresentationIR({ width: 2, height: 2, contentTop: 0, anchors: {},
        pose: 'idle', outfit: 'coat', substate: 'original', allowRestricted: false, assetRevision: 0 }, {
        idle: { eyes: 'open', mouth: 'smile' }, emotions: [], blink: false, gaze: false, allowed: () => true,
        layers: () => [{ assetId: 'coat', x: 0, y: 0, opacity: 1, dynamic: false }],
      });
      send({ kind: 'describe', payload: ir });
      send({ kind: 'plan', payload: DesketCore.compilePresentationPlan(2, { sleeping: false, energy: 100 }) });
      [session.updatedAt, parseRpcPacket({id: 1, result: true}).result, messages[0].generation,
       messages.length, messages[1].payload.assets[0], messages[2].payload.baseSeq,
       typeof DesketCore.evaluateFrame, typeof process, typeof Bun];
    `, 'desket-core.js', { type: 'global' }));
    try {
      expect(context.dump(result)).toEqual([23, true, 'abc', 3, 'coat', 2, 'undefined', 'undefined', 'undefined']);
    } finally {
      result.dispose();
    }
  } finally {
    context.dispose();
  }
});
