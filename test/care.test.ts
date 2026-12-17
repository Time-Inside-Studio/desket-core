import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { advance, apply, ready } from '../src/care-policy';
import { Behavior, Orientation, automaticSleep } from '../src/routine-policy';
import { createDaily } from '../src/daily-factory';

test('care advancement, limits, cooldowns and actions preserve their rules', () => {
  const state = { settings: { careMode: 'light' }, lastUpdated: 0, hunger: 40, energy: 50, cleanliness: 50, interactions: {} as Record<string, number> };
  advance(state, 4 * 3600000, true, () => false);
  expect(state).toMatchObject({ hunger: 37, energy: 48.8, cleanliness: 48, lastUpdated: 4 * 3600000 });
  apply(state, 'feed', 100);
  expect(state.hunger).toBe(57);
  expect(ready(state, 'feed', 101, {})).toBe('cooldown');
  state.energy = 14;
  expect(ready(state, 'play', 101, {})).toBe('tired');
  state.hunger = 95;
  expect(ready(state, 'feed', 100000, {})).toBe('full');
});

test('routine phases, orientation and overnight sleep follow injected time and randomness', () => {
  const behavior = new Behavior(() => 0);
  expect(behavior.step(0, { free: true })).toBe('walk');
  expect(behavior.step(5000, { free: true })).toBe('idle');
  expect(behavior.step(5001, { free: true, paused: true })).toBe('paused');
  const orientation = new Orientation(() => 0);
  const options = { free: true, phase: 'sit', available: { 'back-sitting': { bodies: { work: true } } } };
  expect(orientation.choose(0, options)).toBe('back-sitting');
  expect(orientation.choose(1, { ...options, speaking: true })).toBe('sitting');
  expect(orientation.choose(1000, options)).toBe('sitting');
  const state = { settings: { autoSleep: true, sleepStart: 22, sleepEnd: 7 } };
  expect(automaticSleep(state, new Date(2026, 0, 1, 23).getTime())).toBe(true);
  expect(automaticSleep(state, new Date(2026, 0, 1, 7).getTime())).toBe(false);
});

test('daily snapshots pack data and copies returned annotations', () => {
  const behavior = { actions: { feed: ['hello', { text: 'again', emotion: 'happy' }] }, home: [{ id: 'home', tag: 'general', text: 'home', sourceIds: ['home'] }], daily: { evidence: { feed: ['feed'] } } };
  const daily = createDaily({ behavior, canon: { annotateLocal: line => line } });
  const state = { settings: {}, hunger: 80, energy: 80, cleanliness: 80 };
  behavior.daily.evidence.feed.push('changed');
  const first = daily.reaction(state, 'feed');
  expect(first).toMatchObject({ text: 'hello', sourceIds: ['feed'] });
  first.sourceIds?.push('changed');
  expect(daily.reaction(state, 'feed')).toMatchObject({ text: 'again', emotion: 'happy', sourceIds: ['feed'] });
  expect(daily.bathLine(state, 0).text).toBe('准备洗澡。');
  expect(daily.chooseHome(state, '', () => 0, 0).text).toBe('home');
});

test('daily policy works without structuredClone in bare QuickJS', async () => {
  const build = await Bun.build({ entrypoints: [resolve(import.meta.dirname, '../src/daily-factory.ts')], target: 'browser', format: 'cjs' });
  expect(build.success).toBe(true);
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  const context = engine.newContext();
  try {
    const source = await build.outputs[0].text();
    const result = context.unwrapResult(context.evalCode(`const module = { exports: {} }; const exports = module.exports; ${source}
      const daily = module.exports.createDaily({ behavior: { actions: { feed: ['ok'] }, home: [] }, canon: { annotateLocal: line => line } });
      daily.reaction({ settings: {}, hunger: 80, energy: 80, cleanliness: 80 }, 'feed').text;`));
    expect(context.dump(result)).toBe('ok');
    result.dispose();
  } finally { context.dispose(); }
});
