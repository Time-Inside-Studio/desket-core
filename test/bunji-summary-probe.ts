type ProbeStory = { unlockedGroups?: string[]; drunk?: boolean; relationshipBranch?: string };

type ProbeCanon = {
  VERSION: unknown;
  fallbackText: string;
  normalizeContext(input: Record<string, unknown>): Record<string, unknown>;
  buildContext(context: Record<string, unknown>, limit: number): {
    summary?: string;
    evidence?: string;
    sourceIds?: string[];
    error?: string;
  };
  validateResponse(text: string, context: Record<string, unknown>): { ok: boolean; reason: string; sourceIds?: string[] };
  fallback(
    context: Record<string, unknown>,
    check: { ok: boolean; reason: string; sourceIds?: string[] },
  ): { text: string; sourceIds?: string[]; factIds?: string[]; evidenceKind?: string };
  allowed?(row: Record<string, unknown>, input?: Record<string, unknown>): boolean;
};

type ProbeRequestBody = {
  messages: Array<{ role: string; content: unknown }>;
};

type CreateCanonFn = (input: { pack: { manifest: unknown; read(name: string): unknown } }) => ProbeCanon;

type GenerateDialogueFn = (
  input: {
    config: { model: string };
    text: string;
    history: Array<{ role: string; content: string }>;
    mode: string;
    stats: {
      settings: { outfit: string; pose: string };
      story: ProbeStory;
      careEnabled: boolean;
    };
  },
  ports: {
    now(): number;
    adapter: string;
    persona: { roleInstruction: string; evidenceInstruction: string; responseInstruction: string };
    canon: ProbeCanon;
    mood: { instruction(plan: unknown): string; table(): never[]; structuredInstruction: string };
    touchDialogue: { buildPrompt(input: Record<string, unknown>): string };
    selectCollection(
      collection: unknown,
      personal: unknown,
      text: string,
      spoilers?: boolean,
      timelineOrder?: number | null,
    ): { text: string; entries: Array<{ id: string; included: boolean; reason: string }> };
    request(body: ProbeRequestBody, onDelta: (delta: string) => void): Promise<unknown>;
    decode(text: string, onFullText: (text: string) => void): { text: string; diagnostic?: unknown };
    text: {
      truncate(text: string, limit: number): string;
      MAX_TEXT: number;
      diagnostic(full: string, result: string): unknown;
      warning: string;
    };
    note(detail: Record<string, unknown>): void;
  },
) => Promise<unknown>;

const GATED_MARKERS = [
  'GATED_STYLE_MARK',
  'GATED_CATCHPHRASE_MARK',
  'GATED_PLAYER_MARK',
  'GATED_REL_MARK',
  'GATED_WORLD_MARK',
] as const;

const PUBLIC_MARKERS = ['PUBLIC_IDENTITY_MARK', 'PUBLIC_STYLE_MARK'] as const;
const EMPTY_CATCHPHRASE_HEADING = '口癖（按对象、情绪选用，不机械堆砌）：';

function createSyntheticPack({
  requireGroup,
  quarantinedIds = [],
  groupGates = {},
}: {
  requireGroup: boolean;
  quarantinedIds?: string[];
  groupGates?: Record<string, Record<string, unknown>>;
}) {
  const row1 = {
    id: 'Message_1_1',
    actor: 'sample',
    ja: '仕事',
    zhHans: '看我做一遍。',
    zhHant: '看我做一遍。',
    en: 'Watch me.',
    sourceIds: ['Message_1_1'],
  };
  const row2 = {
    id: 'Message_2_1',
    actor: 'sample',
    ja: '別件',
    zhHans: '这是第二组台词。',
    zhHant: '這是第二組台詞。',
    en: 'Group two line.',
    sourceIds: ['Message_2_1'],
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
  const requiresGroups = requireGroup ? ['Message_2'] : undefined;
  const gatedRule = (extra: Record<string, unknown>) => ({
    ...extra,
    ...(requiresGroups ? { requiresGroups } : {}),
    sourceIds: ['Message_2_1'],
  });
  const profile = {
    identity: { name: '角色', summary: 'PUBLIC_IDENTITY_MARK', sourceIds: ['Message_1_1'] },
    sampleSourceIds: ['Message_1_1'],
    styleRules: [
      { id: 'public-style', text: 'PUBLIC_STYLE_MARK', sourceIds: ['Message_1_1'] },
      gatedRule({ id: 'gated-style', text: 'GATED_STYLE_MARK' }),
    ],
    catchphrases: [gatedRule({ id: 'gated-catchphrase', text: 'GATED_CATCHPHRASE_MARK' })],
    relationships: [gatedRule({ id: 'gated-rel', name: '同伴', attitude: 'GATED_REL_MARK' })],
    worldview: [gatedRule({ id: 'gated-world', topic: '世界观', fact: 'GATED_WORLD_MARK' })],
    playerRelationship: gatedRule({ instruction: 'GATED_PLAYER_MARK' }),
    oocBoundaries: [],
    generationPolicy: { relationshipTimeline: '同居' },
    canonFacts: [fact],
  };
  const documents: Record<string, unknown> = {
    profile,
    dialogue: { lines: [row1, row2] },
    canonContext: { records: {}, quarantinedIds },
    facts: { facts: [fact], evidence: { Message_1_1: row1 } },
    relationship: { groups: [], branch: 'none', instruction: '同居', sceneInstruction: '日常' },
    canonRules: { sceneTerms: {}, outfitScene: {}, gates: {}, groupGates },
    persona: {},
  };
  return {
    row2,
    pack: {
      manifest: { runtime: { adapter: 'bunji-v1' }, identity: { actor: 'sample' }, characterId: 'sample' },
      read: (name: string) => documents[name],
    },
  };
}

function serializeMessages(messages: Array<{ role: string; content: unknown }>) {
  return messages
    .map((row) => (typeof row.content === 'string' ? row.content : JSON.stringify(row.content)))
    .join('\n');
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export async function verifyBunjiSummary(createCanon: CreateCanonFn, generateDialogue: GenerateDialogueFn) {
  const results: Array<{ scenario: string; round: string; hits: Record<string, boolean> }> = [];

  async function runTurn(
    canon: ProbeCanon,
    story: ProbeStory,
    scenario: string,
    round: string,
    expectedVisible: boolean,
  ) {
    let capturedCount = 0;
    let payloadText = '';
    await generateDialogue(
      {
        config: { model: 'test-model' },
        text: '你好',
        history: [],
        mode: 'chat',
        stats: { settings: { outfit: 'work', pose: 'standing' }, story, careEnabled: false },
      },
      {
        now: () => 1000,
        adapter: 'bunji-v1',
        persona: { roleInstruction: '测试角色设定。', evidenceInstruction: '', responseInstruction: '' },
        canon,
        mood: { instruction: () => '', table: () => [], structuredInstruction: '' },
        touchDialogue: { buildPrompt: () => '' },
        selectCollection: () => ({ text: '', entries: [] }),
        async request(body) {
          capturedCount += 1;
          payloadText = serializeMessages(body.messages);
          return { choices: [{ message: { content: '你好。' }, finish_reason: 'stop' }] };
        },
        decode: (text) => ({ text }),
        text: { truncate: (text) => text, MAX_TEXT: 2000, diagnostic: () => ({}), warning: '' },
        note() {},
      },
    );
    assert(capturedCount === 1, `[${scenario}/${round}] expected 1 captured request, got ${capturedCount}`);
    assert(payloadText.length > 0, `[${scenario}/${round}] captured empty messages`);

    const hits: Record<string, boolean> = {};
    for (const marker of [...PUBLIC_MARKERS, ...GATED_MARKERS]) hits[marker] = payloadText.includes(marker);
    hits.catchphraseHeading = payloadText.includes(EMPTY_CATCHPHRASE_HEADING);
    results.push({ scenario, round, hits });

    for (const marker of PUBLIC_MARKERS) {
      assert(hits[marker], `[${scenario}/${round}] missing public marker ${marker}: ${JSON.stringify(hits)}`);
    }
    for (const marker of GATED_MARKERS) {
      assert(
        hits[marker] === expectedVisible,
        `[${scenario}/${round}] expected ${marker}=${expectedVisible}, got ${JSON.stringify(hits)}`,
      );
    }
    if (!expectedVisible) {
      assert(
        !hits.catchphraseHeading,
        `[${scenario}/${round}] unexpected empty catchphrase heading: ${JSON.stringify(hits)}`,
      );
    }
  }

  // Scenario 1: requiresGroups Message_2 -> locked -> unlocked -> locked
  {
    const { pack } = createSyntheticPack({ requireGroup: true });
    const canon = createCanon({ pack });
    const pre = canon.buildContext({ text: '你好', story: { unlockedGroups: [] } }, 3);
    assert(!pre.error, `[group-unlock/preflight] unexpected canon error: ${pre.error}`);
    const normalized = canon.normalizeContext({ story: { unlockedGroups: ['Message_2'] } }) as {
      story: { unlockedGroups: string[] };
    };
    assert(
      normalized.story.unlockedGroups.includes('Message_2'),
      '[group-unlock/preflight] Message_2 was not retained by normalizeContext',
    );

    await runTurn(canon, { unlockedGroups: [] }, 'group-unlock', 'locked-initial', false);
    await runTurn(canon, { unlockedGroups: ['Message_2'] }, 'group-unlock', 'unlocked-control', true);
    await runTurn(canon, { unlockedGroups: [] }, 'group-unlock', 'locked-reverted', false);
  }

  // Scenario 2: unlocked group + quarantined source
  {
    const { pack, row2 } = createSyntheticPack({ requireGroup: true, quarantinedIds: ['Message_2_1'] });
    const canon = createCanon({ pack });
    const pre = canon.buildContext({ text: '你好', story: { unlockedGroups: ['Message_2'] } }, 3);
    assert(!pre.error, `[quarantined-source/preflight] unexpected canon error: ${pre.error}`);
    const normalized = canon.normalizeContext({ story: { unlockedGroups: ['Message_2'] } }) as {
      story: { unlockedGroups: string[] };
    };
    assert(
      normalized.story.unlockedGroups.includes('Message_2'),
      '[quarantined-source/preflight] Message_2 was not retained by normalizeContext',
    );
    if (canon.allowed) {
      assert(
        canon.allowed(row2, { story: { unlockedGroups: ['Message_2'] } }) === false,
        '[quarantined-source/preflight] expected quarantined row allowed() to be false',
      );
    }

    await runTurn(canon, { unlockedGroups: ['Message_2'] }, 'quarantined-source', 'unlocked-quarantined', false);
  }

  // Scenario 3: groupGates.Message_2.drunk = true with empty unlockedGroups -> false -> true -> false
  {
    const { pack, row2 } = createSyntheticPack({
      requireGroup: false,
      groupGates: { Message_2: { drunk: true } },
    });
    const canon = createCanon({ pack });
    const pre = canon.buildContext({ text: '你好', story: { unlockedGroups: [], drunk: false } }, 3);
    assert(!pre.error, `[drunk-gate/preflight] unexpected canon error: ${pre.error}`);
    const normalized = canon.normalizeContext({ story: { unlockedGroups: [], drunk: true } }) as {
      story: { drunk: boolean };
    };
    assert(normalized.story.drunk === true, '[drunk-gate/preflight] drunk=true was not retained by normalizeContext');
    if (canon.allowed) {
      assert(
        canon.allowed(row2, { story: { unlockedGroups: [], drunk: false } }) === false &&
          canon.allowed(row2, { story: { unlockedGroups: [], drunk: true } }) === true,
        '[drunk-gate/preflight] unexpected allowed() drunk gate baseline',
      );
    }

    await runTurn(canon, { unlockedGroups: [], drunk: false }, 'drunk-gate', 'sober-initial', false);
    await runTurn(canon, { unlockedGroups: [], drunk: true }, 'drunk-gate', 'drunk-control', true);
    await runTurn(canon, { unlockedGroups: [], drunk: false }, 'drunk-gate', 'sober-reverted', false);
  }

  return results;
}
