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
