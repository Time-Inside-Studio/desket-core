import { expect, test } from 'bun:test';
import { createCanon } from '../src/canon-factory';
import { createMood } from '../src/mood-plan';
import { moodBody } from '../src/model-routes';
import { generateDialogue, type ModelDialoguePorts } from '../src/model-dialogue';
import { profiles } from '../src/expression';
import { copy } from '../src/snapshot-value';

const boundaries = (text: string) => new Set([0, text.length]);
const defaultState = () => ({ instruction: '' });
const defaultNames = () => ({ outfitNames: {}, poseNames: {} });

function makeMoodDefinitions() {
  return Object.fromEntries(
    Object.keys(profiles).map((key) => [key, [`when ${key}`, `avoid ${key}`, key === 'concern' ? 'trait-concern' : '']]),
  );
}

function makeBehavior() {
  return {
    mood: {
      definitions: makeMoodDefinitions(),
      style: 'DAILY_STYLE',
      policy: 'DAILY_JEV_POLICY',
      planningPolicy: 'DAILY_PLANNING_POLICY',
      humorPolicy: 'DAILY_HUMOR_POLICY',
    },
  };
}

function makeLayeredPack({
  branch = 'none',
  groups = [] as string[],
  curated = false,
  quarantinedIds = [] as string[],
  identitySummary = 'LAYERED_BASE_IDENTITY',
  styleRules = [] as Array<Record<string, unknown>>,
  worldview = [] as Array<Record<string, unknown>>,
  playerRelationship = undefined as Record<string, unknown> | undefined,
  facts = [] as Array<Record<string, unknown>>,
  gates = {} as Record<string, unknown>,
  groupGates = {} as Record<string, unknown>,
} = {}) {
  const row1 = { id: 'Message_1_1', actor: 'sample', zhHans: 'CORPUS_PUBLIC_LINE' };
  const row2 = { id: 'Message_2_1', actor: 'sample', zhHans: 'CORPUS_LOCKED_LINE' };
  const docs: Record<string, unknown> = {
    profile: {
      identity: { name: '海风', subjectIds: ['self'], summary: identitySummary },
      sampleSourceIds: ['Message_1_1'],
      styleRules,
      catchphrases: [{ id: 'catch-1', text: 'UNUSED_CATCHPHRASE' }],
      relationships: [{ id: 'rel-1', name: '同伴', attitude: 'UNUSED_REL_RULE' }],
      worldview,
      ...(playerRelationship ? { playerRelationship } : {}),
    },
    dialogue: { lines: [row1, row2] },
    relationship: {
      groups,
      branch,
      instruction: 'DAILY_REL_INSTRUCTION',
      sceneInstruction: 'DAILY_SCENE_INSTRUCTION',
      interactionInstruction: 'DAILY_INTERACTION_INSTRUCTION',
    },
    canonRules: { outfitScene: {}, sceneTerms: {}, gates, groupGates },
    persona: { roleInstruction: 'LAYERED_ROLE_INSTRUCTION' },
    appearanceRules: { defaults: { outfit: 'coat' } },
    facts: { facts, evidence: {} },
    behavior: makeBehavior(),
    ...(curated ? { canonContext: { quarantinedIds } } : {}),
  };
  return {
    manifest: {
      characterId: 'test.layered',
      identity: { actor: 'sample' },
      runtime: { adapter: 'layered-v1' },
      ...(curated ? { entrypoints: { canonContext: 'canonContext' } } : {}),
    },
    read: (name: string) => docs[name],
  };
}

function makeBunjiPack({
  branch = 'none',
  quarantinedIds = [] as string[],
  identitySummary = 'BUNJI_BASE_IDENTITY',
  styleRules = [] as Array<Record<string, unknown>>,
  worldview = [] as Array<Record<string, unknown>>,
  playerRelationship = undefined as Record<string, unknown> | undefined,
  gates = {} as Record<string, unknown>,
  groupGates = {} as Record<string, unknown>,
  corruptFacts = false,
} = {}) {
  const row1 = {
    id: 'Message_1_1',
    actor: 'sample',
    ja: '仕事',
    zhHans: 'BUNJI_CORPUS_PUBLIC',
    zhHant: 'BUNJI_CORPUS_PUBLIC',
    en: 'Public line.',
    sourceIds: ['Message_1_1'],
  };
  const row2 = {
    id: 'Message_2_1',
    actor: 'sample',
    ja: '二',
    zhHans: 'BUNJI_CORPUS_GROUP2',
    zhHant: 'BUNJI_CORPUS_GROUP2',
    en: 'Group two.',
    sourceIds: ['Message_2_1'],
  };
  const row3 = {
    id: 'Message_3_1',
    actor: 'sample',
    ja: '三',
    zhHans: 'BUNJI_CORPUS_GROUP3',
    zhHant: 'BUNJI_CORPUS_GROUP3',
    en: 'Group three.',
    sourceIds: ['Message_3_1'],
  };
  const row4 = {
    id: 'Message_4_1',
    actor: 'sample',
    ja: '四',
    zhHans: 'BUNJI_CORPUS_GROUP4',
    zhHant: 'BUNJI_CORPUS_GROUP4',
    en: 'Group four.',
    sourceIds: ['Message_4_1'],
  };
  const row5 = {
    id: 'Message_5_1',
    actor: 'other',
    ja: '他',
    zhHans: 'OTHER_ACTOR_LINE',
    zhHant: 'OTHER_ACTOR_LINE',
    en: 'Other actor.',
    sourceIds: ['Message_5_1'],
  };
  const row9 = {
    id: 'Message_9_1',
    actor: 'sample',
    ja: '九',
    zhHans: 'QUARANTINED_LINE',
    zhHant: 'QUARANTINED_LINE',
    en: 'Quarantined.',
    sourceIds: ['Message_9_1'],
  };
  const fact = {
    id: 'bunji-age',
    subject: 'bunji',
    topic: 'age',
    text: '三十岁',
    answer: '三十岁。',
    value: 30,
    precision: 'exact',
    evidenceKind: 'explicit',
    referenceTime: 'now',
    core: true,
    sourceIds: ['Message_1_1'],
  };
  const docs: Record<string, unknown> = {
    profile: {
      identity: { name: '示例工匠', summary: identitySummary, sourceIds: ['Message_1_1'] },
      sampleSourceIds: ['Message_1_1'],
      styleRules,
      catchphrases: [],
      relationships: [],
      worldview,
      ...(playerRelationship !== undefined ? { playerRelationship } : {}),
      oocBoundaries: [],
      generationPolicy: { relationshipTimeline: '同居' },
      canonFacts: corruptFacts ? [{ ...fact, id: 'mismatch' }] : [fact],
    },
    dialogue: { lines: [row1, row2, row3, row4, row5, row9] },
    canonContext: { records: {}, quarantinedIds },
    facts: { facts: [fact], evidence: { Message_1_1: row1 } },
    relationship: {
      groups: [],
      branch,
      instruction: 'BUNJI_DAILY_REL_INSTRUCTION',
      sceneInstruction: 'BUNJI_DAILY_SCENE_INSTRUCTION',
      interactionInstruction: 'BUNJI_DAILY_INTERACTION_INSTRUCTION',
    },
    canonRules: { sceneTerms: {}, outfitScene: {}, gates, groupGates },
    persona: { roleInstruction: 'BUNJI_ROLE_INSTRUCTION' },
    behavior: makeBehavior(),
  };
  return {
    manifest: {
      characterId: 'test.bunji',
      identity: { actor: 'sample' },
      runtime: { adapter: 'bunji-v1' },
    },
    read: (name: string) => docs[name],
  };
}

async function captureRound({
  adapter,
  pack,
  canon,
  mood,
  stats,
  config = {},
  routePrompt,
  spreadAndCopy = false,
}: {
  adapter: string;
  pack: { read(name: string): any };
  canon: any;
  mood: any;
  stats: Record<string, unknown>;
  config?: Record<string, unknown>;
  routePrompt?: string;
  spreadAndCopy?: boolean;
}) {
  let dialoguePrompt = '';
  const ports: ModelDialoguePorts = {
    now: () => 1000,
    adapter,
    persona: {
      roleInstruction: pack.read('persona')?.roleInstruction || '测试角色设定。',
      evidenceInstruction: '',
      responseInstruction: '',
    },
    canon,
    mood,
    touchDialogue: { buildPrompt: () => '' },
    selectCollection: () => ({ text: '', entries: [] }),
    async request(body) {
      dialoguePrompt = body.messages.map((m) => String(m.content)).join('\n');
      return { choices: [{ message: { content: '你好。' }, finish_reason: 'stop' }] };
    },
    decode: (text) => ({ text }),
    text: { truncate: (text) => text, MAX_TEXT: 2000, diagnostic: () => ({}), warning: '' },
    note() {},
  };

  const chatConfig = { model: 'test-model', scene: 'home', ...config };
  await generateDialogue(
    {
      config: chatConfig,
      history: [],
      text: '你好',
      mode: 'chat',
      stats,
    },
    ports,
  );

  const rawMoodCtx = mood.context({
    text: '你好',
    history: [],
    stats,
    config: { scene: 'home', ...config },
  });
  const moodCtx = spreadAndCopy
    ? { ...copy(rawMoodCtx), currentInput: { dialogue: '你好', action: '' } }
    : rawMoodCtx;
  const chatBody = moodBody(
    { provider: 'chat', model: 'test-model', maxOutputTokens: 1024, ...(routePrompt !== undefined ? { prompt: routePrompt } : {}) },
    moodCtx,
    undefined,
    mood,
    undefined,
    defaultState,
    defaultNames,
  );
  const jevBody = moodBody(
    { provider: 'jev', model: 'test-model', maxOutputTokens: 1024, ...(routePrompt !== undefined ? { prompt: routePrompt } : {}) },
    moodCtx,
    undefined,
    mood,
    undefined,
    defaultState,
    defaultNames,
  );

  return {
    dialoguePrompt,
    moodCtx,
    chatSystem: String(chatBody.messages![0].content),
    chatUser: String(chatBody.messages![1].content),
    chatJson: JSON.parse(String(chatBody.messages![1].content)),
    jevRules: String(jevBody.state!.rules),
    jevContext: jevBody.state!.context,
    jevText: JSON.stringify(jevBody.state!.context),
  };
}

test('layered-v1 same-instance unlock and withdraw filters styleRules and game worldview across chat and JEV', async () => {
  const pack = makeLayeredPack({
    styleRules: [
      { id: 'pub-style', text: 'LAYERED_PUBLIC_STYLE' },
      { id: 'locked-style', fact: 'LAYERED_GATED_STYLE', requiresGroups: ['Message_2'] },
      { id: 'inst-style', instruction: 'LAYERED_PUBLIC_INST_STYLE' },
    ],
    worldview: [
      { id: 'game', fact: 'LAYERED_PUBLIC_GAME_WORLD' },
      { id: 'game', instruction: 'LAYERED_GATED_GAME_WORLD', requiresGroups: ['Message_2'] },
      { id: 'other', fact: 'LAYERED_OTHER_WORLDVIEW' },
    ],
    playerRelationship: { instruction: 'LAYERED_UNUSED_PLAYER_REL' },
    facts: [{ id: 'f1', topic: 'bg', text: 'LAYERED_FACT_TEXT', sourceIds: ['Message_1_1'] }],
  });
  const canon = createCanon({ pack, hash: () => 'rev-layered-1' });
  const mood = createMood({ pack, canon, boundaries });

  expect(canon.buildContext({ text: '你好', story: { unlockedGroups: [] } }, 3).planningItems).toBeUndefined();
  expect(
    canon.buildContext({ text: '你好', story: { unlockedGroups: [] }, planningSummary: true }, 3).planningItems,
  ).toEqual(['LAYERED_BASE_IDENTITY', 'LAYERED_PUBLIC_STYLE', 'LAYERED_PUBLIC_INST_STYLE', 'LAYERED_PUBLIC_GAME_WORLD']);

  const locked = await captureRound({
    adapter: 'layered-v1',
    pack,
    canon,
    mood,
    stats: { settings: { outfit: 'coat', pose: 'standing' }, story: { unlockedGroups: [] }, careEnabled: false },
  });

  for (const text of [locked.dialoguePrompt, locked.chatUser, locked.jevText]) {
    expect(text).toContain('LAYERED_BASE_IDENTITY');
    expect(text).toContain('LAYERED_PUBLIC_STYLE');
    expect(text).toContain('LAYERED_PUBLIC_INST_STYLE');
    expect(text).toContain('LAYERED_PUBLIC_GAME_WORLD');
    expect(text).not.toContain('LAYERED_GATED_STYLE');
    expect(text).not.toContain('LAYERED_GATED_GAME_WORLD');
  }
  for (const text of [locked.chatUser, locked.jevText]) {
    expect(text).not.toContain('LAYERED_OTHER_WORLDVIEW');
    expect(text).not.toContain('LAYERED_UNUSED_PLAYER_REL');
    expect(text).not.toContain('LAYERED_FACT_TEXT');
    expect(text).not.toContain('CORPUS_PUBLIC_LINE');
    expect(text).not.toContain('UNUSED_CATCHPHRASE');
    expect(text).not.toContain('UNUSED_REL_RULE');
  }
  expect(locked.chatJson.relationship).toBe('DAILY_REL_INSTRUCTION');
  expect(locked.chatJson.sceneRule).toBe('DAILY_SCENE_INSTRUCTION');
  expect(locked.chatSystem).toContain('DAILY_INTERACTION_INSTRUCTION');
  expect(locked.jevContext.relationship).toBe('DAILY_REL_INSTRUCTION');
  expect(locked.jevContext.sceneRule).toBe('DAILY_SCENE_INSTRUCTION');
  expect(locked.jevRules).toContain('DAILY_INTERACTION_INSTRUCTION');

  const unlocked = await captureRound({
    adapter: 'layered-v1',
    pack,
    canon,
    mood,
    stats: { settings: { outfit: 'coat', pose: 'standing' }, story: { unlockedGroups: ['Message_2'] }, careEnabled: false },
  });
  for (const text of [unlocked.dialoguePrompt, unlocked.chatUser, unlocked.jevText]) {
    expect(text).toContain('LAYERED_GATED_STYLE');
    expect(text).toContain('LAYERED_GATED_GAME_WORLD');
  }

  const withdrawn = await captureRound({
    adapter: 'layered-v1',
    pack,
    canon,
    mood,
    stats: { settings: { outfit: 'coat', pose: 'standing' }, story: { unlockedGroups: [] }, careEnabled: false },
  });
  for (const text of [withdrawn.dialoguePrompt, withdrawn.chatUser, withdrawn.jevText]) {
    expect(text).toContain('LAYERED_PUBLIC_STYLE');
    expect(text).toContain('LAYERED_PUBLIC_GAME_WORLD');
    expect(text).not.toContain('LAYERED_GATED_STYLE');
    expect(text).not.toContain('LAYERED_GATED_GAME_WORLD');
  }
});

test('layered-v1 branch packs, curated quarantine, adultMode and drunk gates enforce permissions', async () => {
  const styleRules = [
    { id: 'branch-style', text: 'BRANCH_VOW_STYLE', requiresBranch: 'vow' },
    { id: 'multi-src-reject', text: 'MULTI_SOURCE_REJECTED', sourceIds: ['Message_1_1', 'Message_9_1'] },
    { id: 'adult-style', text: 'ADULT_ONLY_STYLE', sourceIds: ['Message_10_1'] },
    { id: 'drunk-style', text: 'DRUNK_ONLY_STYLE', sourceIds: ['Message_11_1'] },
  ];
  const worldview = [{ id: 'game', fact: 'BRANCH_VOW_GAME', requiresBranch: 'vow' }];
  const gates = {
    Message_10_1: { adultMode: true },
    Message_11_1: { drunk: true },
  };

  const nonePack = makeLayeredPack({
    branch: 'none',
    curated: true,
    quarantinedIds: ['Message_9_1'],
    styleRules,
    worldview,
    gates,
  });
  const vowPack = makeLayeredPack({
    branch: 'vow',
    curated: true,
    quarantinedIds: ['Message_9_1'],
    styleRules,
    worldview,
    gates,
  });

  const noneCanon = createCanon({ pack: nonePack, hash: () => 'rev-none' });
  const noneMood = createMood({ pack: nonePack, canon: noneCanon, boundaries });
  const vowCanon = createCanon({ pack: vowPack, hash: () => 'rev-vow' });
  const vowMood = createMood({ pack: vowPack, canon: vowCanon, boundaries });

  // Spoofed stats.story.relationshipBranch must not unlock 'vow' on a 'none' pack
  const noneRound = await captureRound({
    adapter: 'layered-v1',
    pack: nonePack,
    canon: noneCanon,
    mood: noneMood,
    stats: {
      settings: { outfit: 'coat', pose: 'standing', adultMode: false },
      story: { unlockedGroups: [], relationshipBranch: 'vow', drunk: false },
      careEnabled: false,
    },
  });
  for (const text of [noneRound.dialoguePrompt, noneRound.chatUser, noneRound.jevText]) {
    expect(text).not.toContain('BRANCH_VOW_STYLE');
    expect(text).not.toContain('BRANCH_VOW_GAME');
    expect(text).not.toContain('MULTI_SOURCE_REJECTED');
    expect(text).not.toContain('ADULT_ONLY_STYLE');
    expect(text).not.toContain('DRUNK_ONLY_STYLE');
  }

  // 'vow' pack unlocks branch rule, but still enforces quarantine, adultMode, drunk
  const vowLockedGates = await captureRound({
    adapter: 'layered-v1',
    pack: vowPack,
    canon: vowCanon,
    mood: vowMood,
    stats: {
      settings: { outfit: 'coat', pose: 'standing', adultMode: false },
      story: { unlockedGroups: [], drunk: false },
      careEnabled: false,
    },
  });
  for (const text of [vowLockedGates.dialoguePrompt, vowLockedGates.chatUser, vowLockedGates.jevText]) {
    expect(text).toContain('BRANCH_VOW_STYLE');
    expect(text).toContain('BRANCH_VOW_GAME');
    expect(text).not.toContain('MULTI_SOURCE_REJECTED');
    expect(text).not.toContain('ADULT_ONLY_STYLE');
    expect(text).not.toContain('DRUNK_ONLY_STYLE');
  }

  // Enabling adultMode + drunk unlocks gated rules, while quarantine remains rejected
  const vowOpenGates = await captureRound({
    adapter: 'layered-v1',
    pack: vowPack,
    canon: vowCanon,
    mood: vowMood,
    stats: {
      settings: { outfit: 'coat', pose: 'standing', adultMode: true },
      story: { unlockedGroups: [], drunk: true },
      careEnabled: false,
    },
  });
  for (const text of [vowOpenGates.dialoguePrompt, vowOpenGates.chatUser, vowOpenGates.jevText]) {
    expect(text).toContain('ADULT_ONLY_STYLE');
    expect(text).toContain('DRUNK_ONLY_STYLE');
    expect(text).not.toContain('MULTI_SOURCE_REJECTED');
  }
});

test('layered-v1 enforces 1500 UTF-16 budget without truncation, allows empty result, and preserves api.rules', () => {
  const longMarker = 'OVERLONG_PREFIX_' + 'x'.repeat(1480);
  const pack = makeLayeredPack({
    identitySummary: 'SHORT_ID',
    styleRules: [
      { id: 'long', text: longMarker },
      { id: 'short', text: 'SHORT_TRAILING_RULE' },
    ],
    worldview: [{ id: 'game', fact: 'SHORT_GAME_WORLD' }],
  });
  const canon = createCanon({ pack, hash: () => 'rev-budget' });
  const mood = createMood({ pack, canon, boundaries });
  const sourceIdsBefore = [...mood.rules.concern.sourceIds];

  const ctx = mood.context({ text: '你好', stats: { careEnabled: false } });
  expect(ctx.canon.length).toBeLessThanOrEqual(1500);
  expect(ctx.canon).toContain('SHORT_ID');
  expect(ctx.canon).not.toContain('OVERLONG_PREFIX_');
  expect(ctx.canon).toContain('SHORT_TRAILING_RULE');
  expect(ctx.canon).toContain('SHORT_GAME_WORLD');
  expect(ctx.relationship).toBe('DAILY_REL_INSTRUCTION');
  expect(mood.rules.concern.sourceIds).toEqual(sourceIdsBefore);

  // Built-in canon returning empty planningItems produces empty string
  const emptyPack = makeLayeredPack({
    identitySummary: '',
    styleRules: [{ id: 'locked', text: 'HIDDEN_STYLE', requiresGroups: ['Message_2'] }],
    worldview: [{ id: 'game', fact: 'HIDDEN_WORLD', requiresGroups: ['Message_2'] }],
  });
  const emptyCanon = createCanon({ pack: emptyPack, hash: () => 'rev-empty' });
  const emptyMood = createMood({ pack: emptyPack, canon: emptyCanon, boundaries });
  expect(emptyMood.context({ text: '你好', stats: { careEnabled: false } }).canon).toBe('');
});

test('external legacy buildContext -> {} keeps only base identity and daily relationship, and canon.error throws', () => {
  const pack = {
    manifest: { characterId: 'test.legacy', identity: { actor: 'sample' } },
    read: (name: string) =>
      ({
        behavior: makeBehavior(),
        relationship: {
          instruction: 'LEGACY_DAILY_REL',
          sceneInstruction: 'LEGACY_DAILY_SCENE',
          interactionInstruction: 'LEGACY_DAILY_INTERACTION',
        },
      })[name],
  };
  const legacyCanon = {
    profile: {
      identity: { summary: 'LEGACY_BASE_IDENTITY' },
      styleRules: [{ id: 's1', text: 'UNSAFE_LEGACY_STYLE' }],
      playerRelationship: { instruction: 'UNSAFE_LEGACY_PLAYER' },
      worldview: [{ id: 'game', fact: 'UNSAFE_LEGACY_GAME' }],
    },
    buildContext: () => ({}),
  };
  const legacyMood = createMood({ pack, canon: legacyCanon, boundaries });
  const ctx = legacyMood.context({ text: '你好', stats: { careEnabled: false } });
  expect(ctx.canon).toBe('LEGACY_BASE_IDENTITY');
  expect(ctx.relationship).toBe('LEGACY_DAILY_REL');
  expect(ctx.sceneRule).toBe('LEGACY_DAILY_SCENE');

  const chatBody = moodBody(
    { provider: 'chat', model: 'm' },
    ctx,
    undefined,
    legacyMood,
    undefined,
    defaultState,
    defaultNames,
  );
  const jevReq = moodBody(
    { provider: 'jev', model: 'm' },
    ctx,
    undefined,
    legacyMood,
    undefined,
    defaultState,
    defaultNames,
  );
  for (const serialized of [JSON.stringify(chatBody), JSON.stringify(jevReq)]) {
    expect(serialized).toContain('LEGACY_BASE_IDENTITY');
    expect(serialized).toContain('LEGACY_DAILY_REL');
    expect(serialized).toContain('LEGACY_DAILY_SCENE');
    expect(serialized).toContain('LEGACY_DAILY_INTERACTION');
    expect(serialized).not.toContain('UNSAFE_LEGACY_STYLE');
    expect(serialized).not.toContain('UNSAFE_LEGACY_PLAYER');
    expect(serialized).not.toContain('UNSAFE_LEGACY_GAME');
  }

  // Error path: external canon returning error
  const errorMood = createMood({
    pack,
    canon: {
      ...legacyCanon,
      buildContext: () => ({ error: 'CANON_BROKEN_ERROR' }),
    },
    boundaries,
  });
  expect(() => errorMood.context({ text: '你好' })).toThrow('CANON_BROKEN_ERROR');

  // Error path: bunji-v1 loadError throws without falling back to profile
  const brokenBunjiPack = makeBunjiPack({ corruptFacts: true, identitySummary: 'SHOULD_NOT_FALLBACK' });
  const brokenCanon = createCanon({ pack: brokenBunjiPack, hash: () => 'rev-broken' });
  const brokenMood = createMood({ pack: brokenBunjiPack, canon: brokenCanon, boundaries });
  expect(() => brokenMood.context({ text: '你好' })).toThrow(/不一致/);
});

test('bunji-v1 filters styleRules, playerRelationship and game worldview via summaryRuleAllowed across chat and JEV', async () => {
  const styleRules = [
    { id: 'pub-shared-gated', text: 'BUNJI_GATED_SHARED_STYLE', requiresGroups: ['Message_2'], sourceIds: ['Message_1_1'] },
    { id: 'cross-actor', text: 'BUNJI_CROSS_ACTOR_PUBLIC', sourceIds: ['Message_5_1'] },
    { id: 'unindexed', text: 'BUNJI_UNINDEXED_PUBLIC', sourceIds: ['Message_99_1'] },
    { id: 'empty-src', text: 'BUNJI_EMPTY_SOURCE_PUBLIC', sourceIds: [] },
    { id: 'bad-src-elem', text: 'BUNJI_BAD_SOURCE_ELEM', sourceIds: [123 as unknown as string] },
    { id: 'multi-reject', text: 'BUNJI_MULTI_REJECT', sourceIds: ['Message_1_1', 'Message_9_1'] },
    { id: 'drunk-style', text: 'BUNJI_DRUNK_STYLE', sourceIds: ['Message_3_1'] },
    { id: 'adult-style', text: 'BUNJI_ADULT_STYLE', sourceIds: ['Message_4_1'] },
    { id: 'branch-field-ignored', text: 'BUNJI_NO_GENERIC_BRANCH_FIELD', requiresBranch: 'vow', sourceIds: [] },
  ];
  const worldview = [
    { id: 'game', topic: 'game', fact: 'BUNJI_GATED_GAME_WORLD', requiresGroups: ['Message_2'], sourceIds: ['Message_2_1'] },
    { id: 'other', topic: 'other', fact: 'BUNJI_OTHER_WORLDVIEW', sourceIds: ['Message_1_1'] },
  ];
  const playerRelationship = {
    instruction: 'BUNJI_BRANCH_PLAYER_TONE',
    requiresGroups: ['Message_2'],
    sourceIds: ['Message_2_1'],
  };
  const gates = {
    Message_2_1: { groups: ['Message_2'], relationshipBranch: 'vow' },
  };
  const groupGates = {
    Message_3: { drunk: true },
    Message_4: { adultMode: true },
  };

  const nonePack = makeBunjiPack({
    branch: 'none',
    quarantinedIds: ['Message_9_1'],
    styleRules,
    worldview,
    playerRelationship,
    gates,
    groupGates,
  });
  const vowPack = makeBunjiPack({
    branch: 'vow',
    quarantinedIds: ['Message_9_1'],
    styleRules,
    worldview,
    playerRelationship,
    gates,
    groupGates,
  });

  const noneCanon = createCanon({ pack: nonePack, hash: () => 'rev-bunji-none' });
  expect(noneCanon.buildContext({}, 3).error).toBe('');
  expect(noneCanon.buildContext({}, 3).planningItems).toBeUndefined();
  expect(
    Array.isArray(noneCanon.buildContext({ planningSummary: true }, 3).planningItems),
  ).toBe(true);
  const noneMood = createMood({ pack: nonePack, canon: noneCanon, boundaries });

  const locked = await captureRound({
    adapter: 'bunji-v1',
    pack: nonePack,
    canon: noneCanon,
    mood: noneMood,
    stats: {
      settings: { outfit: 'work', pose: 'standing', adultMode: false },
      story: { unlockedGroups: [], drunk: false },
      careEnabled: false,
    },
  });

  for (const text of [locked.dialoguePrompt, locked.chatUser, locked.jevText]) {
    expect(text).toContain('BUNJI_BASE_IDENTITY');
    expect(text).toContain('BUNJI_CROSS_ACTOR_PUBLIC');
    expect(text).toContain('BUNJI_UNINDEXED_PUBLIC');
    expect(text).toContain('BUNJI_EMPTY_SOURCE_PUBLIC');
    expect(text).toContain('BUNJI_NO_GENERIC_BRANCH_FIELD');
    expect(text).not.toContain('BUNJI_GATED_SHARED_STYLE');
    expect(text).not.toContain('BUNJI_BAD_SOURCE_ELEM');
    expect(text).not.toContain('BUNJI_MULTI_REJECT');
    expect(text).not.toContain('BUNJI_DRUNK_STYLE');
    expect(text).not.toContain('BUNJI_ADULT_STYLE');
    expect(text).not.toContain('BUNJI_GATED_GAME_WORLD');
    expect(text).not.toContain('BUNJI_BRANCH_PLAYER_TONE');
  }
  for (const text of [locked.chatUser, locked.jevText]) {
    expect(text).not.toContain('BUNJI_OTHER_WORLDVIEW');
  }
  expect(locked.chatJson.relationship).toBe('BUNJI_DAILY_REL_INSTRUCTION');
  expect(locked.chatJson.sceneRule).toBe('BUNJI_DAILY_SCENE_INSTRUCTION');
  expect(locked.chatSystem).toContain('BUNJI_DAILY_INTERACTION_INSTRUCTION');
  expect(locked.jevContext.relationship).toBe('BUNJI_DAILY_REL_INSTRUCTION');
  expect(locked.jevContext.sceneRule).toBe('BUNJI_DAILY_SCENE_INSTRUCTION');
  expect(locked.jevRules).toContain('BUNJI_DAILY_INTERACTION_INSTRUCTION');

  // Unlocking Message_2 on vowPack with drunk+adultMode allows gated style, playerRelationship, and game worldview
  const vowCanon = createCanon({ pack: vowPack, hash: () => 'rev-bunji-vow' });
  expect(vowCanon.buildContext({}, 3).error).toBe('');
  const vowMood = createMood({ pack: vowPack, canon: vowCanon, boundaries });

  const unlocked = await captureRound({
    adapter: 'bunji-v1',
    pack: vowPack,
    canon: vowCanon,
    mood: vowMood,
    stats: {
      settings: { outfit: 'work', pose: 'standing', adultMode: true },
      story: { unlockedGroups: ['Message_2'], drunk: true },
      careEnabled: false,
    },
  });
  for (const text of [unlocked.dialoguePrompt, unlocked.chatUser, unlocked.jevText]) {
    expect(text).toContain('BUNJI_GATED_SHARED_STYLE');
    expect(text).toContain('BUNJI_DRUNK_STYLE');
    expect(text).toContain('BUNJI_ADULT_STYLE');
    expect(text).toContain('BUNJI_GATED_GAME_WORLD');
    expect(text).toContain('BUNJI_BRANCH_PLAYER_TONE');
    expect(text).not.toContain('BUNJI_BAD_SOURCE_ELEM');
    expect(text).not.toContain('BUNJI_MULTI_REJECT');
  }

  // Missing or non-array sourceIds on playerRelationship must fail closed (not throw, not inject)
  const missingSrcPack = makeBunjiPack({
    playerRelationship: { instruction: 'MISSING_SOURCE_PLAYER' },
    styleRules: [
      { id: 'long', text: 'BUNJI_LONG_' + 'x'.repeat(1490), sourceIds: [] },
      { id: 'short', text: 'BUNJI_SHORT_AFTER_LONG', sourceIds: [] },
    ],
  });
  const missingSrcCanon = createCanon({ pack: missingSrcPack, hash: () => 'rev-missing-src' });
  const missingSrcMood = createMood({ pack: missingSrcPack, canon: missingSrcCanon, boundaries });
  const budgetCtx = missingSrcMood.context({ text: '你好', stats: { careEnabled: false } });
  expect(budgetCtx.canon.length).toBeLessThanOrEqual(1500);
  expect(budgetCtx.canon).not.toContain('MISSING_SOURCE_PLAYER');
  expect(budgetCtx.canon).not.toContain('BUNJI_LONG_');
  expect(budgetCtx.canon).toContain('BUNJI_SHORT_AFTER_LONG');

  const nonArraySrcPack = makeBunjiPack({
    playerRelationship: { instruction: 'NON_ARRAY_SOURCE_PLAYER', sourceIds: 'Message_1_1' as unknown as string[] },
  });
  const nonArraySrcCanon = createCanon({ pack: nonArraySrcPack, hash: () => 'rev-non-array-src' });
  const nonArraySrcMood = createMood({ pack: nonArraySrcPack, canon: nonArraySrcCanon, boundaries });
  expect(nonArraySrcMood.context({ text: '你好', stats: { careEnabled: false } }).canon).not.toContain(
    'NON_ARRAY_SOURCE_PLAYER',
  );
});

test('storyContext isolates context from daily canon/relationship and excludes daily interactionInstruction across chat and JEV', async () => {
  const pack = makeLayeredPack({
    identitySummary: 'DAILY_BASE_IDENTITY',
    styleRules: [
      { id: 'pub', text: 'DAILY_PUBLIC_STYLE' },
      { id: 'unlocked', text: 'DAILY_GATED_STYLE', requiresGroups: ['Message_2'] },
    ],
    worldview: [
      { id: 'game', fact: 'DAILY_PUBLIC_GAME_WORLD' },
      { id: 'game', fact: 'DAILY_GATED_GAME_WORLD', requiresGroups: ['Message_2'] },
    ],
    playerRelationship: { instruction: 'DAILY_UNUSED_PLAYER_REL' },
  });
  const baseCanon = createCanon({ pack, hash: () => 'rev-story-layered' });
  let buildContextCalls = 0;
  const spyCanon = {
    ...baseCanon,
    buildContext(input: Record<string, unknown>, limit: number) {
      buildContextCalls++;
      return baseCanon.buildContext(input, limit);
    },
  };
  const mood = createMood({ pack, canon: spyCanon, boundaries });

  const meetStory = {
    character: 'STORY_CHAR_NAME',
    player: 'STORY_PLAYER_NAME',
    base: 'STORY_BASE_DESC',
    relationship: 'STORY_MEET_REL',
    attitude: 'STORY_MEET_ATTITUDE',
    address: 'STORY_MEET_ADDRESS',
    speech: 'STORY_MEET_SPEECH',
    goal: 'STORY_MEET_GOAL',
    voice: {
      personality: 'STORY_VOICE_PERSONALITY',
      habits: 'STORY_VOICE_HABITS',
      rhythm: 'STORY_VOICE_RHYTHM',
      catchphrases: ['STORY_VOICE_CATCHPHRASE_OMIT'],
      examples: [{ cue: 'STORY_EXAMPLE_CUE_OMIT', line: 'STORY_EXAMPLE_LINE_OMIT' }],
      sourceIds: ['STORY_VOICE_SOURCE_OMIT'],
    },
    experiences: ['STORY_MEET_EXP'],
    lore: ['STORY_MEET_LORE'],
  };

  const datingStory = {
    ...meetStory,
    relationship: 'STORY_DATING_REL',
    attitude: 'STORY_DATING_ATTITUDE',
    address: 'STORY_DATING_ADDRESS',
    goal: 'STORY_DATING_GOAL',
    experiences: ['STORY_MEET_EXP', 'STORY_DATING_EXP'],
    lore: ['STORY_DATING_LORE'],
  };

  const statsWithDailyUnlocked = {
    settings: { outfit: 'coat', pose: 'standing' },
    story: { unlockedGroups: ['Message_2'] },
    careEnabled: false,
  };

  // 1) 初见（即使日常组已解锁）
  const meetRound = await captureRound({
    adapter: 'layered-v1',
    pack,
    canon: spyCanon,
    mood,
    stats: statsWithDailyUnlocked,
    config: { storyContext: meetStory, memoryPolicy: 'isolated' },
    routePrompt: 'CUSTOM_ROUTE_PROMPT',
    spreadAndCopy: true,
  });

  // Red light #1: context 必须只含节点资料，不能串入日常人设/日常关系/日常场景规则
  for (const text of [meetRound.dialoguePrompt, meetRound.chatUser, meetRound.jevText]) {
    expect(text).not.toContain('DAILY_BASE_IDENTITY');
    expect(text).not.toContain('DAILY_PUBLIC_STYLE');
    expect(text).not.toContain('DAILY_GATED_STYLE');
    expect(text).not.toContain('DAILY_PUBLIC_GAME_WORLD');
    expect(text).not.toContain('DAILY_GATED_GAME_WORLD');
    expect(text).not.toContain('DAILY_REL_INSTRUCTION');
    expect(text).not.toContain('DAILY_SCENE_INSTRUCTION');
    expect(text).not.toContain('DAILY_INTERACTION_INSTRUCTION');
    expect(text).not.toContain('DAILY_UNUSED_PLAYER_REL');
    expect(text).toContain('STORY_MEET_REL');
    expect(text).toContain('STORY_MEET_ADDRESS');
    expect(text).toContain('STORY_MEET_ATTITUDE');
    expect(text).toContain('STORY_MEET_SPEECH');
    expect(text).toContain('STORY_MEET_GOAL');
    expect(text).toContain('STORY_CHAR_NAME');
    expect(text).toContain('STORY_PLAYER_NAME');
    expect(text).toContain('STORY_BASE_DESC');
    expect(text).toContain('STORY_VOICE_PERSONALITY');
    expect(text).toContain('STORY_VOICE_HABITS');
    expect(text).toContain('STORY_VOICE_RHYTHM');
    expect(text).toContain('STORY_MEET_EXP');
    expect(text).toContain('STORY_MEET_LORE');
  }
  // 节点分支不得调用日常 Canon.buildContext（captureRound 中 generateDialogue 与 mood.context 均应为 0 次）
  expect(buildContextCalls).toBe(0);
  expect(meetRound.chatJson.relationship).toBe('STORY_MEET_REL');
  expect(meetRound.chatJson.sceneRule).toBe('');
  expect(meetRound.jevContext.relationship).toBe('STORY_MEET_REL');
  expect(meetRound.jevContext.sceneRule).toBe('');
  for (const text of [meetRound.chatUser, meetRound.jevText]) {
    expect(text).not.toContain('STORY_VOICE_CATCHPHRASE_OMIT');
    expect(text).not.toContain('STORY_EXAMPLE_CUE_OMIT');
    expect(text).not.toContain('STORY_EXAMPLE_LINE_OMIT');
    expect(text).not.toContain('STORY_VOICE_SOURCE_OMIT');
    expect(text).not.toContain('[object Object]');
    // 内部策略字段严禁落入请求数据
    expect(text).not.toContain('DAILY_PLANNING_POLICY');
    expect(text).not.toContain('DAILY_JEV_POLICY');
    expect(text).not.toContain('优先级：程序确认状态');
  }
  expect(Object.keys(meetRound.chatJson).some((k) => k.toLowerCase().includes('policy'))).toBe(false);
  expect(Object.keys(meetRound.jevContext).some((k) => k.toLowerCase().includes('policy'))).toBe(false);

  // Red light #2: 普通 system 与 JEV state.rules 不得串入 DAILY_INTERACTION_INSTRUCTION，但保留通用优先级、格式规则、表情表与用户提示
  expect(meetRound.chatSystem).not.toContain('DAILY_INTERACTION_INSTRUCTION');
  expect(meetRound.chatSystem).toContain('优先级：程序确认状态');
  expect(meetRound.chatSystem).toContain('DAILY_PLANNING_POLICY');
  expect(meetRound.chatSystem).toContain('expressions选1至3个合法ID');
  expect(meetRound.chatSystem).toContain('when concern');
  expect(meetRound.chatSystem).toContain('happiness=');
  expect(meetRound.chatSystem).toContain('CUSTOM_ROUTE_PROMPT');

  expect(meetRound.jevRules).not.toContain('DAILY_INTERACTION_INSTRUCTION');
  expect(meetRound.jevRules).toContain('优先级：程序确认状态');
  expect(meetRound.jevRules).toContain('DAILY_JEV_POLICY');
  expect(meetRound.jevRules).toContain('DAILY_HUMOR_POLICY');
  expect(meetRound.jevRules).toContain('happiness=');
  expect(meetRound.jevRules).toContain('CUSTOM_ROUTE_PROMPT');

  // 2) 推进到亲近节点
  const datingRound = await captureRound({
    adapter: 'layered-v1',
    pack,
    canon: spyCanon,
    mood,
    stats: statsWithDailyUnlocked,
    config: { storyContext: datingStory, memoryPolicy: 'isolated' },
    spreadAndCopy: true,
  });
  expect(buildContextCalls).toBe(0);
  for (const text of [datingRound.dialoguePrompt, datingRound.chatUser, datingRound.jevText]) {
    expect(text).toContain('STORY_DATING_REL');
    expect(text).toContain('STORY_DATING_ADDRESS');
    expect(text).toContain('STORY_DATING_EXP');
    expect(text).toContain('STORY_DATING_LORE');
    expect(text).not.toContain('STORY_MEET_REL');
    expect(text).not.toContain('STORY_MEET_ADDRESS');
    expect(text).not.toContain('DAILY_REL_INSTRUCTION');
  }
  expect(datingRound.chatSystem).not.toContain('DAILY_INTERACTION_INSTRUCTION');
  expect(datingRound.jevRules).not.toContain('DAILY_INTERACTION_INSTRUCTION');

  // 3) 回到初见节点
  const backToMeetRound = await captureRound({
    adapter: 'layered-v1',
    pack,
    canon: spyCanon,
    mood,
    stats: statsWithDailyUnlocked,
    config: { storyContext: meetStory, memoryPolicy: 'isolated' },
    spreadAndCopy: true,
  });
  expect(buildContextCalls).toBe(0);
  for (const text of [backToMeetRound.dialoguePrompt, backToMeetRound.chatUser, backToMeetRound.jevText]) {
    expect(text).toContain('STORY_MEET_REL');
    expect(text).toContain('STORY_MEET_ADDRESS');
    expect(text).not.toContain('STORY_DATING_REL');
    expect(text).not.toContain('STORY_DATING_ADDRESS');
    expect(text).not.toContain('STORY_DATING_EXP');
    expect(text).not.toContain('STORY_DATING_LORE');
  }

  // 4) 切回日常陪伴
  const dailyRound = await captureRound({
    adapter: 'layered-v1',
    pack,
    canon: spyCanon,
    mood,
    stats: statsWithDailyUnlocked,
  });
  expect(buildContextCalls).toBe(2);
  for (const text of [dailyRound.dialoguePrompt, dailyRound.chatUser, dailyRound.jevText]) {
    expect(text).toContain('DAILY_BASE_IDENTITY');
    expect(text).toContain('DAILY_PUBLIC_STYLE');
    expect(text).toContain('DAILY_GATED_STYLE');
    expect(text).toContain('DAILY_PUBLIC_GAME_WORLD');
    expect(text).toContain('DAILY_GATED_GAME_WORLD');
    expect(text).not.toContain('STORY_MEET_REL');
    expect(text).not.toContain('STORY_DATING_REL');
    expect(text).not.toContain('STORY_MEET_ADDRESS');
    expect(text).not.toContain('STORY_DATING_ADDRESS');
  }
  expect(dailyRound.chatJson.relationship).toBe('DAILY_REL_INSTRUCTION');
  expect(dailyRound.chatJson.sceneRule).toBe('DAILY_SCENE_INSTRUCTION');
  expect(dailyRound.chatSystem).toContain('DAILY_INTERACTION_INSTRUCTION');
  expect(dailyRound.jevContext.relationship).toBe('DAILY_REL_INSTRUCTION');
  expect(dailyRound.jevContext.sceneRule).toBe('DAILY_SCENE_INSTRUCTION');
  expect(dailyRound.jevRules).toContain('DAILY_INTERACTION_INSTRUCTION');
  // 正文 Mood.instruction 保持原样含 interactionInstruction
  expect(mood.instruction()).toContain('DAILY_INTERACTION_INSTRUCTION');
});

test('storyContext policy excludes Relationship.interactionInstruction from both chat system and JEV state.rules', async () => {
  const pack = makeLayeredPack({ identitySummary: 'DAILY_BASE_IDENTITY' });
  const canon = createCanon({ pack, hash: () => 'rev-story-policy' });
  const mood = createMood({ pack, canon, boundaries });

  const round = await captureRound({
    adapter: 'layered-v1',
    pack,
    canon,
    mood,
    stats: { careEnabled: false },
    config: {
      storyContext: { character: '节点角色', player: '节点玩家', base: '节点基础', relationship: '节点关系' },
      memoryPolicy: 'isolated',
    },
    routePrompt: 'CUSTOM_ROUTE_PROMPT',
    spreadAndCopy: true,
  });

  expect({
    chatLeaksInteraction: round.chatSystem.includes('DAILY_INTERACTION_INSTRUCTION'),
    jevLeaksInteraction: round.jevRules.includes('DAILY_INTERACTION_INSTRUCTION'),
  }).toEqual({
    chatLeaksInteraction: false,
    jevLeaksInteraction: false,
  });
  expect(round.chatSystem).toContain('优先级：程序确认状态');
  expect(round.chatSystem).toContain('DAILY_PLANNING_POLICY');
  expect(round.chatSystem).toContain('CUSTOM_ROUTE_PROMPT');
  expect(round.jevRules).toContain('优先级：程序确认状态');
  expect(round.jevRules).toContain('DAILY_JEV_POLICY');
  expect(round.jevRules).toContain('CUSTOM_ROUTE_PROMPT');
});

test('storyContext handles missing relationship/voice, overlong base budget, isolated daily fallback, legacy moodBody, and bunji playerRelationship', async () => {
  const layeredPack = makeLayeredPack({
    identitySummary: 'DAILY_BASE_MARK',
    styleRules: [{ id: 'pub', text: 'DAILY_STYLE_MARK' }],
  });
  const layeredCanon = createCanon({ pack: layeredPack, hash: () => 'rev-edge' });
  let layeredBuildCalls = 0;
  const spyLayeredCanon = {
    ...layeredCanon,
    buildContext(input: Record<string, unknown>, limit: number) {
      layeredBuildCalls++;
      return layeredCanon.buildContext(input, limit);
    },
  };
  const layeredMood = createMood({ pack: layeredPack, canon: spyLayeredCanon, boundaries });

  // 无 relationship、无 voice、空 storyContext 都不触发日常分支
  const emptyStoryCtx = layeredMood.context({
    text: '你好',
    stats: { story: { unlockedGroups: ['Message_2'] }, careEnabled: false },
    config: { scene: 'home', storyContext: {} },
  });
  expect(emptyStoryCtx.relationship).toBe('');
  expect(emptyStoryCtx.sceneRule).toBe('');
  expect(emptyStoryCtx.canon).toBe('');
  const emptyChat = moodBody(
    { provider: 'chat', model: 'test-model' },
    { ...copy(emptyStoryCtx) },
    undefined,
    layeredMood,
    undefined,
    defaultState,
    defaultNames,
  );
  const emptyJev = moodBody(
    { provider: 'jev', model: 'test-model' },
    { ...copy(emptyStoryCtx) },
    undefined,
    layeredMood,
    undefined,
    defaultState,
    defaultNames,
  );
  expect(String(emptyChat.messages![0].content)).not.toContain('DAILY_INTERACTION_INSTRUCTION');
  expect(String(emptyJev.state!.rules)).not.toContain('DAILY_INTERACTION_INSTRUCTION');
  expect(String(emptyChat.messages![1].content)).not.toContain('DAILY_BASE_MARK');
  expect(JSON.stringify(emptyJev.state!.context)).not.toContain('DAILY_BASE_MARK');
  expect(layeredBuildCalls).toBe(0);

  // 长 base + 数组按条跳过超长项保短项
  const longBaseCtx = layeredMood.context({
    text: '你好',
    stats: { careEnabled: false },
    config: {
      storyContext: {
        address: 'SHORT_ADDR',
        attitude: 'SHORT_ATT',
        speech: 'SHORT_SPEECH',
        goal: 'SHORT_GOAL',
        character: 'SHORT_CHAR',
        player: 'SHORT_PLAYER',
        base: 'LONG_STORY_BASE_' + 'b'.repeat(1500),
        voice: {
          personality: 'SHORT_VOICE_PERS',
          habits: 'SHORT_VOICE_HABIT',
          rhythm: 'SHORT_VOICE_RHYTHM',
          examples: [{ cue: 'OMIT_CUE', line: 'OMIT_LINE' }],
        },
        experiences: ['LONG_EXP_' + 'e'.repeat(1500), 'SHORT_EXP_AFTER_LONG'],
        lore: ['LONG_LORE_' + 'l'.repeat(1500), 'SHORT_LORE_AFTER_LONG'],
      },
    },
  });
  expect(layeredBuildCalls).toBe(0);
  expect(longBaseCtx.canon.length).toBeLessThanOrEqual(1500);
  expect(longBaseCtx.canon).not.toContain('LONG_STORY_BASE_');
  expect(longBaseCtx.canon).not.toContain('LONG_EXP_');
  expect(longBaseCtx.canon).not.toContain('LONG_LORE_');
  expect(longBaseCtx.canon).not.toContain('OMIT_CUE');
  expect(longBaseCtx.canon).toContain('SHORT_ADDR');
  expect(longBaseCtx.canon).toContain('SHORT_ATT');
  expect(longBaseCtx.canon).toContain('SHORT_SPEECH');
  expect(longBaseCtx.canon).toContain('SHORT_GOAL');
  expect(longBaseCtx.canon).toContain('SHORT_CHAR');
  expect(longBaseCtx.canon).toContain('SHORT_PLAYER');
  expect(longBaseCtx.canon).toContain('SHORT_VOICE_PERS');
  expect(longBaseCtx.canon).toContain('SHORT_VOICE_HABIT');
  expect(longBaseCtx.canon).toContain('SHORT_VOICE_RHYTHM');
  expect(longBaseCtx.canon).toContain('SHORT_EXP_AFTER_LONG');
  expect(longBaseCtx.canon).toContain('SHORT_LORE_AFTER_LONG');

  // 无 storyContext 且仅 memoryPolicy: 'isolated'（含 stats.story）仍走 01 日常分支
  const isolatedDailyCtx = layeredMood.context({
    text: '你好',
    stats: { story: { unlockedGroups: [] }, careEnabled: false },
    config: { scene: 'home', memoryPolicy: 'isolated' },
  });
  expect(layeredBuildCalls).toBe(1);
  expect(isolatedDailyCtx.canon).toContain('DAILY_BASE_MARK');
  expect(isolatedDailyCtx.canon).toContain('DAILY_STYLE_MARK');
  expect(isolatedDailyCtx.relationship).toBe('DAILY_REL_INSTRUCTION');
  expect(isolatedDailyCtx.sceneRule).toBe('DAILY_SCENE_INSTRUCTION');

  // 无内部字段的旧 moodBody 调用保持可用
  const legacyChat = moodBody(
    { provider: 'chat', model: 'test-model' },
    { text: '你好', canon: 'LEGACY_CALL' },
    undefined,
    layeredMood,
    undefined,
    defaultState,
    defaultNames,
  );
  expect(String(legacyChat.messages![0].content)).toContain('DAILY_INTERACTION_INSTRUCTION');
  expect(String(legacyChat.messages![1].content)).toContain('LEGACY_CALL');

  // bunji-v1 日常三种关系指令及 playerRelationship 独立标记在剧情屏蔽、回日常恢复
  const bunjiPack = makeBunjiPack({
    playerRelationship: { instruction: 'BUNJI_DAILY_PLAYER_REL_MARK', sourceIds: [] },
  });
  const bunjiCanon = createCanon({ pack: bunjiPack, hash: () => 'rev-bunji-story' });
  const bunjiMood = createMood({ pack: bunjiPack, canon: bunjiCanon, boundaries });

  const bunjiStoryRound = await captureRound({
    adapter: 'bunji-v1',
    pack: bunjiPack,
    canon: bunjiCanon,
    mood: bunjiMood,
    stats: { careEnabled: false },
    config: {
      storyContext: { character: '节点角色', player: '节点玩家', base: '节点基础', relationship: '节点关系' },
      memoryPolicy: 'isolated',
    },
    spreadAndCopy: true,
  });
  for (const text of [
    bunjiStoryRound.dialoguePrompt,
    bunjiStoryRound.chatSystem,
    bunjiStoryRound.chatUser,
    bunjiStoryRound.jevRules,
    bunjiStoryRound.jevText,
  ]) {
    expect(text).not.toContain('BUNJI_DAILY_REL_INSTRUCTION');
    expect(text).not.toContain('BUNJI_DAILY_SCENE_INSTRUCTION');
    expect(text).not.toContain('BUNJI_DAILY_INTERACTION_INSTRUCTION');
    expect(text).not.toContain('BUNJI_DAILY_PLAYER_REL_MARK');
  }

  const bunjiDailyRound = await captureRound({
    adapter: 'bunji-v1',
    pack: bunjiPack,
    canon: bunjiCanon,
    mood: bunjiMood,
    stats: { careEnabled: false },
  });
  for (const text of [bunjiDailyRound.dialoguePrompt, bunjiDailyRound.chatUser, bunjiDailyRound.jevText]) {
    expect(text).toContain('BUNJI_DAILY_PLAYER_REL_MARK');
  }
  expect(bunjiDailyRound.chatJson.relationship).toBe('BUNJI_DAILY_REL_INSTRUCTION');
  expect(bunjiDailyRound.chatJson.sceneRule).toBe('BUNJI_DAILY_SCENE_INSTRUCTION');
  expect(bunjiDailyRound.chatSystem).toContain('BUNJI_DAILY_INTERACTION_INSTRUCTION');
  expect(bunjiDailyRound.jevContext.relationship).toBe('BUNJI_DAILY_REL_INSTRUCTION');
  expect(bunjiDailyRound.jevContext.sceneRule).toBe('BUNJI_DAILY_SCENE_INSTRUCTION');
  expect(bunjiDailyRound.jevRules).toContain('BUNJI_DAILY_INTERACTION_INSTRUCTION');
});
