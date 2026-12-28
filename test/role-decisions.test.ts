import { expect, test } from 'bun:test';
import { createAppearanceSelection, createInteractionRegions, memoryRecall, memoryRuntime, modelRouting } from '../src';

test('pose changes require a unique compatible and visible substate', () => {
  const rules = { defaults: { outfit: 'base', pose: 'standing' }, outfitNames: { base: '常服' } };
  const selection = createAppearanceSelection(rules);
  const settings = { ...rules.defaults, outfitSubstates: { base: { standing: 'first' } } };
  const edits = {
    substates: {
      'standing:base': [{ id: 'first', name: '雨衣' }],
      'sitting:base': [{ id: 'second', name: '雨衣' }],
    },
    entries: { 'sitting:base:second': { states: [{ layers: [{ frames: ['rain'] }] }] } },
    assetPrivacy: { rain: true },
  };
  expect(selection.poseSettings(edits, settings, 'sitting')).toBeNull();
  edits.assetPrivacy.rain = false;
  const changed = selection.poseSettings(edits, settings, 'sitting')!;
  expect(selection.activeSubstate(edits, changed)).toBe('second');
  expect(Object.keys(selection.appearancePatch(settings, changed))).toEqual(['pose', 'outfitSubstates']);
  edits.substates['sitting:base'].push({ id: 'third', name: '雨衣' });
  expect(selection.poseSettings(edits, settings, 'sitting')).toBeNull();
  expect(settings.outfitSubstates.base).toEqual({ standing: 'first' });
});

test('touch hit testing respects cropping, mirroring, fallback and context release', () => {
  const regions = createInteractionRegions({
    regions: {
      standing: [
        [
          'crown',
          [
            [0, 0],
            [0.5, 0],
            [0.5, 1],
            [0, 1],
          ],
        ],
      ],
    },
    fallbackParts: { standing: 'torso' },
  });
  const box = { x: 10, y: 10, width: 100, height: 100 };
  expect(regions.partAt(20, 12, box, 0.05)).toBeNull();
  expect(regions.partAt(20, 25, box)).toBe('crown');
  expect(regions.partAt(20, 25, box, 0, true)).toBe('torso');
  expect(regions.partForPose('head', 'back-sitting')).toBe('occiput');
  regions.dispose();
  expect(regions.partAt(20, 25, box)).toBeNull();
});

test('extraction copies a ready batch and honors explicit source identity', () => {
  const data = {
    pending: Array.from({ length: 7 }, (_, index) => ({ id: String(index), time: index, text: '消息' })),
    memoryPaused: false,
  };
  expect(memoryRuntime.extractionDue(data)).toBe(true);
  const rows = memoryRuntime.extractionRows(
    data,
    undefined,
    undefined,
    () => '',
    () => 42,
  );
  data.pending[0].text = '修改';
  expect(rows).toHaveLength(6);
  expect(rows[0].text).toBe('消息');
  data.memoryPaused = true;
  expect(memoryRuntime.extractionDue(data)).toBe(false);
  expect(
    memoryRuntime.extractionRows(
      data,
      '手动',
      'source',
      () => '',
      () => 42,
    ),
  ).toEqual([{ id: 'source', time: 42, text: '手动' }]);
});

test('strict extraction selects earliest group by sessionId and timelineId without reordering or merging timelineOrder', () => {
  const originA1 = { sessionId: 'sA', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const originB1 = { sessionId: 'sB', timelineId: 't1', timelineOrder: 2, startedAt: 20 };
  const originA2 = { sessionId: 'sA', timelineId: 't2', timelineOrder: 1, startedAt: 30 };
  const data = {
    pending: [
      { id: 'a1', time: 300, text: 'A1', origin: originA1 },
      { id: 'b1', time: 100, text: 'B1', origin: originB1 },
      { id: 'a2', time: 100, text: 'A2', origin: originA1 },
      { id: 'c1', time: 50, text: 'C1', origin: originA2 },
      { id: 'b2', time: 110, text: 'B2', origin: originB1 },
      { id: 'a3', time: 200, text: 'A3', origin: originA1 },
      { id: 'b3', time: 120, text: 'B3', origin: originB1 },
    ],
    memoryPaused: false,
  };
  expect(memoryRuntime.extractionDue(data)).toBe(true);
  const first = memoryRuntime.extractionRows(data, undefined, undefined, () => '', () => 42, true);
  expect(first.map((row) => row.id)).toEqual(['a1', 'a2', 'a3']);
  data.pending = data.pending.filter((row) => !first.some((s) => s.id === row.id));
  const second = memoryRuntime.extractionRows(data, undefined, undefined, () => '', () => 42, true);
  expect(second.map((row) => row.id)).toEqual(['b1', 'b2', 'b3']);
  data.pending = data.pending.filter((row) => !second.some((s) => s.id === row.id));
  const third = memoryRuntime.extractionRows(data, undefined, undefined, () => '', () => 42, true);
  expect(third.map((row) => row.id)).toEqual(['c1']);

  const capped = {
    pending: [
      ...Array.from({ length: 7 }, (_, i) => ({ id: 'a' + i, time: 1000 - i, text: 'A' + i, origin: originA1 })),
      { id: 'b0', time: 1, text: 'B0', origin: originB1 },
    ],
    memoryPaused: false,
  };
  expect(
    memoryRuntime.extractionRows(capped, undefined, undefined, () => '', () => 42, true).map((row) => row.id),
  ).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5']);
  expect(memoryRuntime.extractionRows(capped, '手动', 'exp', () => '', () => 42, true)).toEqual([
    { id: 'exp', time: 42, text: '手动' },
  ]);
});

test('strict extraction isolates legacy rows without origin as single items', () => {
  const origin = { sessionId: 'sA', timelineId: 't1', timelineOrder: 1, startedAt: 10 };
  const data = {
    pending: [
      { id: 'legacy1', time: 1, text: '无来源1' },
      { id: 'legacy2', time: 2, text: '无来源2' },
      { id: 'a1', time: 3, text: '有来源', origin },
    ],
    memoryPaused: false,
  };
  const first = memoryRuntime.extractionRows(data, undefined, undefined, () => '', () => 42, true);
  expect(first).toEqual([{ id: 'legacy1', time: 1, text: '无来源1' }]);
  expect(first[0].origin).toBeUndefined();

  const partialOrigin = {
    pending: [
      { id: 'bad1', time: 1, text: '缺会话', origin: { sessionId: '', timelineId: 't1', timelineOrder: null, startedAt: 1 } },
      { id: 'bad2', time: 2, text: '缺会话2', origin: { sessionId: '', timelineId: 't1', timelineOrder: null, startedAt: 1 } },
    ],
    memoryPaused: false,
  };
  expect(
    memoryRuntime.extractionRows(partialOrigin, undefined, undefined, () => '', () => 42, true).map((row) => row.id),
  ).toEqual(['bad1']);
});

test('fusion filters timeline and rechecks revisions after asynchronous retrieval', () => {
  const rows = ['coffee', 'milk', 'later'].map((id, index) => ({
    id,
    key: 'role:' + id,
    revision: 'v1',
    text: id,
    topics: [],
    timelineOrder: index,
    importance: 1,
    updated: 0,
    scope: { kind: 'private' },
  }));
  const eligible = memoryRecall.timeline(rows, 'timeline', 1);
  expect(eligible).toHaveLength(2);
  const links = eligible.map((row) => ({
    ...row,
    revision: row.text,
    subject: row.text,
    predicate: '搭配',
    object: 'milk',
  }));
  const fusion = memoryRecall.createRecallFusion(eligible, 'coffee', links, [], (text) => text);
  fusion.external([{ payload: { key: rows[0].key, revision: 'v0' } }, { payload: rows[2] }]);
  fusion.vectors([{ key: rows[0].key, score: 1 }]);
  const result = fusion.finish([rows[0], { ...rows[1], revision: 'v2' }, rows[2]]);
  expect(result.snapshot).toEqual([{ key: 'role:coffee', revision: 'v1' }]);
  expect(result.items[0].id).toBe('coffee');
  expect(result.items[0].reasons.map((reason) => reason.kind)).toEqual(['graph', 'vector']);
  expect(result.items[0].reasons[0].paths).toEqual([['coffee', '搭配', 'milk']]);
});

test('model switching respects the retry delay, cooldown, and first visible delta', async () => {
  const route = modelRouting.createModelRouter();
  const primary = { baseUrl: 'primary', model: 'first' },
    fallback = { baseUrl: 'backup', model: 'second' };
  let clock = 0;
  const ports = {
    now: () => clock,
    service: (url: string) => url,
    wait: async (delay: number) => {
      clock += delay;
    },
  };
  const attempted: string[] = [];
  const attempt = (reverse: boolean, started = false) => {
    const [first, second] = reverse ? [fallback, primary] : [primary, fallback];
    return route(
      {
        primary: first,
        body: { model: first.model },
        timeoutMs: 1000,
        signal: { aborted: false },
        timeout: { aborted: false },
        routing: { failover: true, fallback: second, fallbackModel: second.model },
        async request(candidate, plan, delta) {
          attempted.push(candidate.model);
          if (candidate.model === first.model) {
            if (started) delta('开头');
            throw Object.assign(Error('busy'), { httpStatus: 503, retryAfterMs: 10 });
          }
          return { usage: { prompt_tokens: 1, completion_tokens: 2 }, timeout: plan.timeoutMs };
        },
      },
      ports,
    );
  };
  expect(await attempt(false)).toMatchObject({ timeout: 990 });
  await expect(attempt(true)).rejects.toThrow('冷却');
  clock += 10001;
  expect(await attempt(true)).toMatchObject({ timeout: 990 });
  await expect(attempt(false, true)).rejects.toThrow('busy');
  expect(attempted).toEqual(['first', 'second', 'second', 'second', 'first', 'first']);
});
