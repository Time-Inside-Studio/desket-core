import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { create, createDialogue } from '../src/local-dialogue';

function fixture(adapter: string) {
  const lines = [{ text: 'first', sourceIds: ['source'], face: { reaction: 'happy' } }, { text: 'second' }];
  const data: Record<string, unknown> = {
    interactionDialogue: { outfits: { coat: { crown: lines }, casual: { crown: lines } }, actions: { hello: lines }, defaults: { torso: lines }, evidence: { home: ['home'] } },
    layeredDialogue: { outfits: {}, back: {} },
    behavior: { actions: { hello: lines }, touch: { crown: lines }, contexts: { familiar: lines } },
    persona: { fallbackText: 'fallback' }, canonRules: { outfitScene: { coat: 'garden' } },
  };
  const pack = { manifest: { runtime: { adapter } }, read: (key: string) => data[key] };
  const interaction = { labels: { crown: 'head' }, partForPose: () => 'crown', availableParts: () => ['crown'] };
  const canon = { annotateLocal: <Line extends { text: string }>(line: Line) => line };
  const composition = { restricted: () => false, wearing: () => 'full' };
  const state = () => ({ settings: { pose: 'standing', outfit: 'coat' }, dialogueCursor: {} as Record<string, number> });
  return { lines, pack, interaction, canon, composition, state };
}

for (const adapter of ['bunji-v1', 'layered-v1']) test(`${adapter} snapshots, rotates and isolates dialogue data`, () => {
  const sample = fixture(adapter);
  const dialogue = createDialogue(sample);
  sample.lines[0].text = 'changed';
  const state = sample.state();
  expect(dialogue.action(state, 'hello').text).toBe('first');
  expect(dialogue.action(state, 'hello').text).toBe('second');
  const bank = dialogue.partBank(sample.state(), 'head');
  (bank.lines[0] as { text: string }).text = 'changed bank';
  expect(dialogue.part(sample.state(), 'head').text).toBe('first');
  expect(dialogue.sceneFor(sample.state())).toBe(adapter === 'bunji-v1' ? 'home' : 'garden');
});

test('generic service requires an explicit interaction and validates parts', () => {
  const sample = fixture('layered-v1');
  expect(() => create(sample.pack, sample.canon)).toThrow('对白上下文缺少注解或触摸服务');
  const dialogue = create(sample.pack, sample.canon, { interaction: { ...sample.interaction, availableParts: () => [] } });
  expect(() => dialogue.part(sample.state(), 'head')).toThrow('当前角色没有这个触摸部位。');
});

test('local dialogue runs in bare QuickJS without structuredClone', async () => {
  const build = await Bun.build({ entrypoints: [resolve(import.meta.dirname, '../src/local-dialogue.ts')], target: 'browser', format: 'cjs' });
  expect(build.success).toBe(true);
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  const context = engine.newContext();
  try {
    const source = await build.outputs[0].text();
    const result = context.unwrapResult(context.evalCode(`const module = { exports: {} }; const exports = module.exports; ${source}
      const data = { behavior: { actions: { hello: ['hello'] }, touch: {}, contexts: {} }, persona: {}, canonRules: { outfitScene: {} } };
      const dialogue = module.exports.create({ read: key => data[key] }, { annotateLocal: line => line }, { interaction: { partForPose: part => part, availableParts: () => [] } });
      dialogue.action({ settings: { outfit: 'work', pose: 'standing' } }, 'hello').text;`));
    expect(context.dump(result)).toBe('hello');
    result.dispose();
  } finally { context.dispose(); }
});
