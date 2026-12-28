import { expect, test } from 'bun:test';
import { createFacts } from '../src/generic-facts';
import { createValidator } from '../src/canon-worldview';
import { createFacts as createCharacterFacts } from '../src/canon-facts';
import { create as createGenericCanon } from '../src/generic-canon';
import { createCanon } from '../src/canon-factory';
import { generateDialogue, type ModelDialoguePorts } from '../src/model-dialogue';
import { verifyBunjiSummary } from './bunji-summary-probe';

test('generic facts require unambiguous sourced self evidence',()=>{
  const fact={id:'age',subject:'self',topic:'age',value:30,precision:'exact',evidenceKind:'explicit',sourceIds:['source']};
  const data={facts:[fact],evidence:{source:{zhHans:'三十岁'}}};
  const create=()=>createFacts({data,profile:{identity:{name:'阿澄',subjectIds:['self']}},manifest:{},allowed:()=>true});
  const context={latestText:'你今年几岁？'};
  expect(create().validate('我二十七岁。',context).reason).toBe('fact-contradiction');
  expect(create().answer(context,{factIds:['age']})?.text).toBe('30岁。');
  expect(create().validate('我以前二十七岁。',context).ok).toBe(true);
  data.facts.push({...fact,id:'conflicting-age',value:31});
  expect(create().validate('我二十七岁。',context).ok).toBe(true);
});

test('worldview checks preserve attribution and story gates',()=>{
  const validate=createValidator(new Map([
    ['world-consciousness-model',{sourceIds:['source-a']}],
    ['world-player-interference',{sourceIds:['source-b']}],
  ]));
  expect(validate('兽心就是性欲。')).toEqual({ok:false,reason:'worldview-contradiction',factIds:['world-consciousness-model'],sourceIds:['source-a']});
  expect(validate('有人说兽心就是性欲。').ok).toBe(true);
  expect(validate('我已经记起狸丸。').reason).toBe('locked-world-fact');
  expect(validate('我已经记起狸丸。',{story:{unlockedGroups:['Message_37_1_20']}}).ok).toBe(true);
});

test('character facts enforce source gates and correct direct answers',()=>{
  const facts=createCharacterFacts({facts:[{id:'bunji-age',subject:'bunji',topic:'age',value:30,answer:'三十岁。',sourceIds:['age-source'],precision:'exact',requiresGroups:['route']}]});
  expect(facts.query({text:'你几岁？'}).facts).toHaveLength(0);
  const context={text:'你几岁？',story:{unlockedGroups:['route']}};
  expect(facts.answer(context)?.text).toBe('三十岁。');
  expect(facts.validate('我今年二十七岁。',context)).toEqual({ok:false,reason:'fact-contradiction',factIds:['bunji-age'],sourceIds:['age-source']});
});

test('generic canon applies source gates and injected fingerprinting',()=>{
  const documents: Record<string,unknown>={
    profile:{identity:{name:'阿澄',subjectIds:['self']},sampleSourceIds:[],styleRules:[],catchphrases:[],relationships:[],worldview:[]},
    dialogue:{lines:[{id:'Message_1_1',actor:'sample',zhHans:'已确认的对话。'}]},
    relationship:{groups:[],branch:'none'},canonRules:{outfitScene:{},sceneTerms:{},gates:{},groupGates:{}},
    persona:{},appearanceRules:{defaults:{outfit:'base'}},facts:{facts:[],evidence:{}},canonContext:{quarantinedIds:[]},
  };
  const manifest={identity:{actor:'sample'},runtime:{adapter:'layered-v1'},entrypoints:{canonContext:'context'}};
  let hashed='';
  const api=createGenericCanon({manifest,read:key=>documents[key]}, {hash:value=>(hashed=value,'fingerprint')});
  expect(api.retrieve()).toHaveLength(0);
  expect(api.retrieve({story:{unlockedGroups:['Message_1']}})).toHaveLength(1);
  expect(api.fingerprint()).toBe('fingerprint');
  expect(hashed).toContain('sample');
  const factory=createCanon({pack:{manifest,read:(key: string)=>documents[key]},hash:()=> 'factory-revision'});
  const result=factory.retrieve({story:{unlockedGroups:['Message_1']}});
  result[0].zhHans='外部修改';
  expect(factory.retrieve({story:{unlockedGroups:['Message_1']}})[0].zhHans).toBe('已确认的对话。');
  expect(factory.fingerprint()).toBe('factory-revision');
});

test('character factory snapshots evidence and preserves the runtime style switch',()=>{
  const row={id:'Message_1_1',actor:'sample',ja:'仕事',zhHans:'看我做一遍。',zhHant:'看我做一遍。',en:'Watch me.',sourceIds:['Message_1_1']};
  const fact={id:'bunji-age',subject:'bunji',topic:'age',text:'三十岁',answer:'三十岁。',value:30,precision:'exact',evidenceKind:'explicit',referenceTime:'now',core:true,sourceIds:[row.id]};
  const profile={identity:{name:'角色',summary:'工匠',sourceIds:[row.id]},sampleSourceIds:[row.id],styleRules:[{id:'work',text:'直接',sourceIds:[row.id]}],catchphrases:[],relationships:[],worldview:[],oocBoundaries:[],generationPolicy:{relationshipTimeline:'同居'},canonFacts:[fact]};
  const documents: Record<string,any>={profile,dialogue:{lines:[row]},canonContext:{records:{},quarantinedIds:[]},facts:{facts:[fact],evidence:{[row.id]:row}},relationship:{groups:[],branch:'none',instruction:'同居',sceneInstruction:'日常'},canonRules:{sceneTerms:{},outfitScene:{},gates:{},groupGates:{}},persona:{}};
  let legacy=false;
  const api=createCanon({pack:{manifest:{runtime:{adapter:'bunji-v1'},identity:{actor:'sample'},characterId:'sample'},read:(name: string)=>documents[name]},hash:()=> 'revision',legacyStyle:()=>legacy});
  expect(api.fingerprint()).toBe('revision');
  expect(api.validateResponse('我今年二十七岁。').reason).toBe('fact-contradiction');
  expect(api.evidence({text:'工作怎么做'}).style).toHaveLength(1);
  legacy=true;
  expect(api.evidence({text:'工作怎么做'}).style).toHaveLength(0);
  documents.dialogue.lines[0].zhHans='被修改';
  const first=api.retrieve({text:'工作'});
  first[0].zhHans='外部修改';
  expect(api.retrieve({text:'工作'})[0].zhHans).toBe('看我做一遍。');
});

test('bunji-v1 summary probe verifies request-level filtering across unlock, quarantine, and drunk gates', async () => {
  const results = await verifyBunjiSummary(
    ({ pack }) => createCanon({ pack, hash: () => 'probe-revision' }),
    generateDialogue,
  );
  expect(results).toHaveLength(7);
});

test('bunji-v1 summary filtering checks rule and source gates without treating references as dialogue rows', () => {
  const row1 = { id: 'Message_1_1', actor: 'sample', ja: '仕事', zhHans: '看我做一遍。', zhHant: '看我做一遍。', en: 'Watch me.', sourceIds: ['Message_1_1'] };
  const row2 = { id: 'Message_2_1', actor: 'sample', ja: '二', zhHans: '第二组台词。', zhHant: '第二組台詞。', en: 'Group two.', sourceIds: ['Message_2_1'] };
  const row3 = { id: 'Message_3_1', actor: 'sample', ja: '三', zhHans: '第三组台词。', zhHant: '第三組台詞。', en: 'Group three.', sourceIds: ['Message_3_1'] };
  const row4 = { id: 'Message_4_1', actor: 'sample', ja: '四', zhHans: '第四组台词。', zhHant: '第四組台詞。', en: 'Group four.', sourceIds: ['Message_4_1'] };
  const otherRow = { id: 'Message_5_1', actor: 'other', ja: '他', zhHans: '别人的台词。', zhHant: '別人的台詞。', en: 'Other actor.', sourceIds: ['Message_5_1'] };
  const quarantinedRow = { id: 'Message_9_1', actor: 'sample', ja: '九', zhHans: '隔离台词。', zhHant: '隔離台詞。', en: 'Quarantined.', sourceIds: ['Message_9_1'] };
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
  const makePack = (branch: string) => {
    const profile = {
      identity: { name: '角色', summary: 'PUBLIC_IDENTITY', sourceIds: ['Message_1_1'] },
      sampleSourceIds: ['Message_1_1'],
      styleRules: [
        { id: 'shared-public-source-gated', text: 'SHARED_SOURCE_GATED_STYLE', requiresGroups: ['Message_2'], sourceIds: ['Message_1_1'] },
        { id: 'multi-group', text: 'MULTI_GROUP_STYLE', requiresGroups: ['Message_2', 'Message_3'], sourceIds: ['Message_2_1', 'Message_3_1'] },
        { id: 'gate-branch', text: 'GATE_BRANCH_STYLE', sourceIds: ['Message_4_1'] },
        { id: 'multi-source-partial-reject', text: 'MULTI_SOURCE_PARTIAL_REJECT', sourceIds: ['Message_1_1', 'Message_9_1'] },
        { id: 'cross-actor-ref', text: 'CROSS_ACTOR_PUBLIC_STYLE', sourceIds: ['Message_5_1'] },
        { id: 'unindexed-ref', text: 'UNINDEXED_PUBLIC_STYLE', sourceIds: ['Message_99_1'] },
        { id: 'empty-sources', text: 'EMPTY_SOURCE_PUBLIC_STYLE', sourceIds: [] },
      ],
      catchphrases: [{ id: 'gated-catch', text: 'GATED_CATCH', requiresGroups: ['Message_2'], sourceIds: ['Message_2_1'] }],
      relationships: [
        { id: 'pub-rel-1', name: '对象A', attitude: 'PUBLIC_REL_ONE', sourceIds: ['Message_1_1'] },
        { id: 'pub-rel-2', name: '对象B', attitude: 'PUBLIC_REL_TWO', sourceIds: ['Message_1_1'] },
        { id: 'gated-rel-slice2', name: '对象C', attitude: 'GATED_REL_SLICE2', sourceIds: ['Message_4_1'] },
      ],
      worldview: [
        { id: 'gated-world-cond', topic: '世界观', fact: 'GATED_COND_QUARANTINED', requiresGroups: ['Message_2'], sourceIds: ['Message_9_1'] },
        { id: 'gated-world-top', topic: '命中词', fact: 'GATED_TOP_QUARANTINED', sourceIds: ['Message_9_1'] },
      ],
      playerRelationship: { instruction: 'EXCLUSIVE_PLAYER_TONE', requiresGroups: ['Message_3'], sourceIds: ['Message_3_1'] },
      oocBoundaries: [],
      generationPolicy: { relationshipTimeline: '同居' },
      canonFacts: [fact],
    };
    const docs: Record<string, any> = {
      profile,
      dialogue: { lines: [row1, row2, row3, row4, otherRow, quarantinedRow] },
      canonContext: { records: {}, quarantinedIds: ['Message_9_1'] },
      facts: { facts: [fact], evidence: { Message_1_1: row1 } },
      relationship: { groups: [], branch, instruction: '同居', sceneInstruction: '日常' },
      canonRules: {
        sceneTerms: {},
        outfitScene: {},
        gates: { Message_4_1: { groups: [], relationshipBranch: 'vow' } },
        groupGates: {},
      },
      persona: {},
    };
    return {
      manifest: { runtime: { adapter: 'bunji-v1' }, identity: { actor: 'sample' }, characterId: 'sample' },
      read: (name: string) => docs[name],
    };
  };

  const api = createCanon({ pack: makePack('none'), hash: () => 'rev-none' });

  // Locked state: profileSummary === buildContext.summary, exclusive player sourceId not brought in
  const lockedInput = { text: '命中词', story: { unlockedGroups: [] } };
  const lockedSummary = api.profileSummary(lockedInput);
  const lockedCtx = api.buildContext(lockedInput, 3);
  expect(lockedCtx.summary).toBe(lockedSummary);
  expect(lockedCtx.sourceIds).not.toContain('Message_3_1');
  expect(lockedCtx.sourceIds).toContain('Message_1_1');

  for (const hidden of [
    'SHARED_SOURCE_GATED_STYLE',
    'MULTI_GROUP_STYLE',
    'GATE_BRANCH_STYLE',
    'MULTI_SOURCE_PARTIAL_REJECT',
    'GATED_CATCH',
    'GATED_REL_SLICE2',
    'GATED_COND_QUARANTINED',
    'GATED_TOP_QUARANTINED',
    'EXCLUSIVE_PLAYER_TONE',
  ]) {
    expect(lockedSummary).not.toContain(hidden);
  }
  for (const visible of [
    'CROSS_ACTOR_PUBLIC_STYLE',
    'UNINDEXED_PUBLIC_STYLE',
    'EMPTY_SOURCE_PUBLIC_STYLE',
    'PUBLIC_REL_ONE',
    'PUBLIC_REL_TWO',
  ]) {
    expect(lockedSummary).toContain(visible);
  }
  expect(lockedSummary.indexOf('PUBLIC_REL_ONE')).toBeLessThan(lockedSummary.indexOf('PUBLIC_REL_TWO'));

  // Dialogue allowed() still rejects different actor and non-public locked rows
  expect(api.allowed(otherRow, { story: { unlockedGroups: ['Message_5'] } })).toBe(false);
  expect(api.allowed(row2, { story: { unlockedGroups: [] } })).toBe(false);

  // Partial unlock: Message_2 only -> multi-group still excluded, quarantined still excluded, shared-source Message_2 rule visible
  const partialSummary = api.profileSummary({ text: '命中词', story: { unlockedGroups: ['Message_2'] } });
  expect(partialSummary).toContain('SHARED_SOURCE_GATED_STYLE');
  expect(partialSummary).toContain('GATED_CATCH');
  expect(partialSummary).not.toContain('MULTI_GROUP_STYLE');
  expect(partialSummary).not.toContain('GATED_COND_QUARANTINED');

  // Full unlock Message_2 + Message_3: multi-group and exclusive playerRelationship visible and Message_3_1 added to sourceIds
  const fullCtx = api.buildContext({ text: '你好', story: { unlockedGroups: ['Message_2', 'Message_3'] } }, 3);
  expect(fullCtx.summary).toContain('MULTI_GROUP_STYLE');
  expect(fullCtx.summary).toContain('EXCLUSIVE_PLAYER_TONE');
  expect(fullCtx.sourceIds).toContain('Message_3_1');
  expect(fullCtx.summary).not.toContain('GATE_BRANCH_STYLE');

  // Matching gate relationshipBranch ('vow') allows Message_4_1 references in both styleRules and facts.slice(2)
  const vowApi = createCanon({ pack: makePack('vow'), hash: () => 'rev-vow' });
  const vowSummary = vowApi.profileSummary({ text: '你好', story: { unlockedGroups: [] } });
  expect(vowSummary).toContain('GATE_BRANCH_STYLE');
  expect(vowSummary).toContain('GATED_REL_SLICE2');
});

test('bunji-v1 long locked rules do not evict subsequent public short rules from the 3200-char budget', () => {
  const row1 = { id: 'Message_1_1', actor: 'sample', ja: '仕事', zhHans: '看我做一遍。', zhHant: '看我做一遍。', en: 'Watch me.', sourceIds: ['Message_1_1'] };
  const row2 = { id: 'Message_2_1', actor: 'sample', ja: '二', zhHans: '第二组台词。', zhHant: '第二組台詞。', en: 'Group two.', sourceIds: ['Message_2_1'] };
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
  const longText = 'x'.repeat(2730);
  const docs: Record<string, any> = {
    profile: {
      identity: { name: '角色', summary: '公开身份', sourceIds: ['Message_1_1'] },
      sampleSourceIds: ['Message_1_1'],
      styleRules: [
        { id: 'long-locked-style', text: longText, requiresGroups: ['Message_2'], sourceIds: ['Message_2_1'] },
        { id: 'short-public-style', text: 'PUBLIC_SHORT_STYLE', sourceIds: ['Message_1_1'] },
      ],
      catchphrases: [],
      relationships: [
        { id: 'long-locked-rel', name: '长锁定关系', attitude: longText, sourceIds: ['Message_2_1'] },
        { id: 'short-public-rel', name: '公开短关系', attitude: 'PUBLIC_SHORT_REL', sourceIds: ['Message_1_1'] },
      ],
      worldview: [],
      oocBoundaries: [],
      generationPolicy: { relationshipTimeline: '同居' },
      canonFacts: [fact],
    },
    dialogue: { lines: [row1, row2] },
    canonContext: { records: {}, quarantinedIds: ['Message_2_1'] },
    facts: { facts: [fact], evidence: { Message_1_1: row1 } },
    relationship: { groups: [], branch: 'none', instruction: '同居', sceneInstruction: '日常' },
    canonRules: { sceneTerms: {}, outfitScene: {}, gates: {}, groupGates: {} },
    persona: {},
  };
  const api = createCanon({
    pack: {
      manifest: { runtime: { adapter: 'bunji-v1' }, identity: { actor: 'sample' }, characterId: 'sample' },
      read: (name: string) => docs[name],
    },
    hash: () => 'rev-budget',
  });
  const summary = api.profileSummary({ text: '你好', story: { unlockedGroups: [] } });
  expect(summary).not.toContain(longText);
  expect(summary).toContain('PUBLIC_SHORT_STYLE');
  expect(summary).toContain('PUBLIC_SHORT_REL');
});

test('bunji-v1 preserves loadError fallback and storyContext bypasses daily summary', async () => {
  const row1 = { id: 'Message_1_1', actor: 'sample', ja: '仕事', zhHans: '看我做一遍。', zhHant: '看我做一遍。', en: 'Watch me.', sourceIds: ['Message_1_1'] };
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
  const docs: Record<string, any> = {
    profile: {
      identity: { name: '角色', summary: 'DAILY_SUMMARY_ONLY_MARK', sourceIds: ['Message_1_1'] },
      sampleSourceIds: ['Message_1_1'],
      styleRules: [],
      catchphrases: [],
      relationships: [],
      worldview: [],
      oocBoundaries: [],
      generationPolicy: { relationshipTimeline: '同居' },
      canonFacts: [fact],
    },
    dialogue: { lines: [row1] },
    canonContext: { records: {}, quarantinedIds: [] },
    facts: { facts: [fact], evidence: { Message_1_1: row1 } },
    relationship: { groups: [], branch: 'none', instruction: '同居', sceneInstruction: '日常' },
    canonRules: { sceneTerms: {}, outfitScene: {}, gates: {}, groupGates: {} },
    persona: {},
  };

  // Corrupt canonFacts triggers loadError fallback path
  const brokenDocs = {
    ...docs,
    profile: { ...docs.profile, canonFacts: [{ ...fact, id: 'other-id' }] },
  };
  const brokenCanon = createCanon({
    pack: {
      manifest: { runtime: { adapter: 'bunji-v1' }, identity: { actor: 'sample' }, characterId: 'sample' },
      read: (name: string) => brokenDocs[name],
    },
    hash: () => 'rev-broken',
  });
  expect(brokenCanon.buildContext({}, 3).error).toContain('不一致');

  let requestCalled = 0;
  const makePorts = (canon: any, capture?: (messages: Array<{ role: string; content: unknown }>) => void): ModelDialoguePorts => ({
    now: () => 1000,
    adapter: 'bunji-v1',
    persona: { roleInstruction: '测试角色设定。', evidenceInstruction: '', responseInstruction: '' },
    canon,
    mood: { instruction: () => '', table: () => [], structuredInstruction: '' },
    touchDialogue: { buildPrompt: () => '' },
    selectCollection: () => ({ text: '', entries: [] }),
    async request(body) {
      requestCalled += 1;
      capture?.(body.messages);
      return { choices: [{ message: { content: '你好。' }, finish_reason: 'stop' }] };
    },
    decode: (text) => ({ text }),
    text: { truncate: (text) => text, MAX_TEXT: 2000, diagnostic: () => ({}), warning: '' },
    note() {},
  });

  const fallbackReply = await generateDialogue(
    { config: { model: 'test-model' }, text: '你好', mode: 'chat', stats: { careEnabled: false } },
    makePorts(brokenCanon),
  );
  expect(fallbackReply).toBe(brokenCanon.fallbackText);
  expect(requestCalled).toBe(0);

  // storyContext skips daily summary
  const validCanon = createCanon({
    pack: {
      manifest: { runtime: { adapter: 'bunji-v1' }, identity: { actor: 'sample' }, characterId: 'sample' },
      read: (name: string) => docs[name],
    },
    hash: () => 'rev-valid',
  });
  let storyPayload = '';
  await generateDialogue(
    {
      config: { model: 'test-model', storyContext: { character: '剧情节点角色', goal: 'STORY_CONTEXT_MARK' } },
      text: '你好',
      mode: 'chat',
      stats: { careEnabled: false },
    },
    makePorts(validCanon, (messages) => {
      storyPayload = messages.map((m) => String(m.content)).join('\n');
    }),
  );
  expect(storyPayload).toContain('STORY_CONTEXT_MARK');
  expect(storyPayload).not.toContain('DAILY_SUMMARY_ONLY_MARK');
});
