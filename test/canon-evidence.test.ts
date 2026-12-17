import { expect, test } from 'bun:test';
import { createFacts } from '../src/generic-facts';
import { createValidator } from '../src/canon-worldview';
import { createFacts as createCharacterFacts } from '../src/canon-facts';
import { create as createGenericCanon } from '../src/generic-canon';
import { createCanon } from '../src/canon-factory';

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
