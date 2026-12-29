import { expect, test } from 'bun:test';
import { createFacts } from '../src/generic-facts';
import { create as createGenericCanon } from '../src/generic-canon';
import { createCanon } from '../src/canon-factory';

test('generic facts require unambiguous sourced self evidence', () => {
  const fact = { id: 'age', subject: 'self', topic: 'age', value: 30, precision: 'exact', evidenceKind: 'explicit', sourceIds: ['source'] };
  const data = { facts: [fact], evidence: { source: { zhHans: '三十岁' } } };
  const create = () => createFacts({ data, profile: { identity: { name: '阿澄', subjectIds: ['self'] } }, manifest: {}, allowed: () => true });
  const context = { latestText: '你今年几岁？' };
  expect(create().validate('我二十七岁。', context).reason).toBe('fact-contradiction');
  expect(create().answer(context, { factIds: ['age'] })?.text).toBe('30岁。');
  expect(create().validate('我以前二十七岁。', context).ok).toBe(true);
  data.facts.push({ ...fact, id: 'conflicting-age', value: 31 });
  expect(create().validate('我二十七岁。', context).ok).toBe(true);
});

test('layered canon applies source gates and injected fingerprinting', () => {
  const documents: Record<string, unknown> = {
    profile: { identity: { name: '阿澄', subjectIds: ['self'] }, sampleSourceIds: [], styleRules: [], catchphrases: [], relationships: [], worldview: [] },
    dialogue: { lines: [{ id: 'Message_1_1', actor: 'sample', zhHans: '已确认的对话。' }] },
    relationship: { groups: [], branch: 'none' },
    canonRules: { outfitScene: {}, sceneTerms: {}, gates: {}, groupGates: {} },
    persona: {},
    appearanceRules: { defaults: { outfit: 'base' } },
    facts: { facts: [], evidence: {} },
    canonContext: { quarantinedIds: [] },
  };
  const manifest = { identity: { actor: 'sample' }, runtime: { adapter: 'layered-v1' }, entrypoints: { canonContext: 'context' } };
  let hashed = '';
  const api = createGenericCanon({ manifest, read: (key) => documents[key] }, { hash: (value) => (hashed = value, 'fingerprint') });
  expect(api.retrieve()).toHaveLength(0);
  expect(api.retrieve({ story: { unlockedGroups: ['Message_1'] } })).toHaveLength(1);
  expect(api.fingerprint()).toBe('fingerprint');
  expect(hashed).toContain('sample');
  const factory = createCanon({ pack: { manifest, read: (key: string) => documents[key] }, hash: () => 'factory-revision' });
  const result = factory.retrieve({ story: { unlockedGroups: ['Message_1'] } });
  result[0].zhHans = '外部修改';
  expect(factory.retrieve({ story: { unlockedGroups: ['Message_1'] } })[0].zhHans).toBe('已确认的对话。');
  expect(factory.fingerprint()).toBe('factory-revision');
});
