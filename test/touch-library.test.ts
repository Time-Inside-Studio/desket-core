import { expect, test } from 'bun:test';
import { createTouchLibraryCore } from '../src/touch-library';

function fixture(adapter = 'layered-v1') {
  const labels = { head: '头部', 'edge-sit': '坐下' };
  return createTouchLibraryCore({
    manifest: { runtime: { adapter }, identity: { actor: '测试角色' } },
    relationship: { id: 'partner', label: '伴侣', instruction: '保持亲密关系', sceneInstruction: '尊重已确认前情。' },
    art: { poses: { standing: { bodies: { work: {} } } } },
    defaultPresets: { entries: {}, substates: {} },
    partLabels: { head: labels.head },
    edge: { labels: { 'edge-sit': labels['edge-sit'] }, isEdge: (part: string) => part.startsWith('edge-') },
    composition: {
      outfitNames: { work: '工装' },
      poseNames: { standing: '站立' },
      restricted: () => false,
      wearing: () => '工装',
      activeSubstate: () => 'original',
    },
    canon: {
      VERSION: 1,
      companionStory: (story: unknown) => story || {},
      fingerprint: () => 'canon-v1',
      validateResponse: () => ({ ok: true, reason: 'consistent', sourceIds: ['evidence-1'] }),
    },
    dialogue: { partBank: () => ({ lines: ['默认回应'] }) },
    interaction: { availableParts: () => ['head'], canonicalPart: (part: string) => part, labels },
    substates: {
      current: () => ({ traits: { known: true, surface: 'dry' } }),
      list: () => [{ id: 'original', traits: { known: true, surface: 'dry' } }],
    },
    hash: (value) => value,
  });
}

test('touch library builds scoped prompts and parses candidate batches', () => {
  const core = fixture();
  const context = {
    pose: 'standing',
    outfit: 'work',
    appearance: { wear: '工装', traits: {} },
    relationshipLabel: '伴侣',
    relationshipInstruction: '保持亲密关系',
  };
  expect(core.batchPrompt(context, [{ part: 'head', count: 1 }])).toContain('为测试角色生成当天');
  const rows = core.parseBatch(
    JSON.stringify({
      parts: [
        {
          part: 'head',
          lines: [
            { text: '  你好  ', category: 'normal', suitable: true },
            { text: '你好', category: 'special', suitable: true },
            { text: '越权', category: 'normal', suitable: true },
          ],
        },
      ],
    }),
    [{ part: 'head', count: 2 }],
    context,
    ['fallback-evidence'],
  );
  expect(rows).toHaveLength(2);
  expect(rows.map((row) => row.text)).toEqual(['你好', '越权']);
  expect(rows[0]).toMatchObject({
    text: '你好',
    textId: '你好',
    canon: { status: 'candidate', sourceIds: ['evidence-1'] },
  });
});

test('touch library validates settings and creates bounded generation plans', () => {
  const core = fixture();
  const combo = core.catalog.find((item: any) => item.id === 'standing:work:helmet');
  const settings = core.validateSettings({ enabled: true, combos: [{ id: combo.id, counts: { head: 8 } }] });
  expect(settings.combos[0].counts.head).toBe(8);
  const plan = core.makePlan(
    { data: { settings } },
    {
      stats: { settings: { outfit: 'work', pose: 'standing', helmet: true, adultMode: false } },
      config: { scene: 'work' },
    },
    '2026-12-17',
  );
  expect(plan.jobs.map((job: any) => job.targets.reduce((sum: number, target: any) => sum + target.count, 0))).toEqual([
    6, 2,
  ]);
  expect(() => core.validateSettings({ enabled: true, combos: [{ id: combo.id, counts: { head: 11 } }] })).toThrow();
});

test('touch library selection updates rotation and one-time state', () => {
  const core = fixture();
  const data = { last: {}, specialIds: [], usedSpecial: [] };
  const local = core.chooseLocal(
    data,
    { pose: 'standing', outfit: 'work', helmet: false },
    'head',
    ['A', 'B'],
    () => 0,
  );
  expect(local?.text).toBe('A');
  expect(
    core.chooseLocal(local!.next, { pose: 'standing', outfit: 'work', helmet: false }, 'head', ['A', 'B'], () => 0)
      ?.text,
  ).toBe('B');
  const candidate = core.chooseCandidate(
    data,
    { key: 'context' },
    'head',
    [{ id: 'special', textId: 's1', category: 'special' }],
    () => 0,
  );
  expect(candidate?.line.category).toBe('special');
  expect(candidate?.next.usedSpecial).toEqual(['s1']);
});

test('touch library batchPrompt scopes legacy helmet and worksite hints to bunji-v1', () => {
  const baseContext = {
    pose: 'standing',
    outfit: 'robe',
    scene: 'tower',
    helmet: true,
    appearance: { wear: '长袍', traits: {} },
    relationshipLabel: '伙伴',
    relationshipInstruction: '保持友好',
  };
  const generic = fixture('layered-v1');
  const genericNormal = generic.batchPrompt(baseContext, [{ part: 'head', count: 1 }]);
  const genericEdge = generic.batchPrompt({ ...baseContext, scope: 'edge' }, [{ part: 'edge-sit', count: 1 }]);
  expect(genericNormal).not.toContain('安全帽');
  expect(genericNormal).not.toContain('工地');
  expect(genericEdge).not.toContain('安全帽');
  expect(genericEdge).not.toContain('工地');

  const legacy = fixture('bunji-v1');
  const legacyNormal = legacy.batchPrompt(baseContext, [{ part: 'head', count: 1 }]);
  const legacyEdge = legacy.batchPrompt({ ...baseContext, scope: 'edge' }, [{ part: 'edge-sit', count: 1 }]);
  expect(legacyNormal).toContain('安全帽：');
  expect(legacyEdge).toContain('安全帽');
  expect(legacyEdge).toContain('工地');
});
