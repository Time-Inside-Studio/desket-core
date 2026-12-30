import { expect, test } from 'bun:test';
import { createRoleSettings } from '../src/role-settings';

const appearance={defaults:{outfit:'work',pose:'standing',headwear:'helmet',waist:'none'},outfitNames:{work:'work',casual:'casual',restricted:'restricted'},poseNames:{standing:'standing',sitting:'sitting'},headNames:{helmet:'helmet',none:'none'},waistNames:{none:'none'},restricted:(settings: {outfit: string})=>settings.outfit==='restricted'};
const art={poses:{standing:{bodies:{work:{},casual:{},restricted:{}},expressionEyes:{closed:{}},expressionMouths:{smile:{}}},sitting:{bodies:{casual:{}}}}};
const expressions={happy:'happy'};

test('defaults to horizontal edge peeking while preserving saved upward settings',()=>{
  const service=createRoleSettings({appearance,art,expressions,adapter:'layered-v1'});
  expect(service.defaultSettings().edgePeekMode).toBe('horizontal');
  expect(service.validateSettings({edgePeekMode:'upward'}).edgePeekMode).toBe('upward');
  expect(service.validateSettings({edgePeekMode:'invalid'}).edgePeekMode).toBe('horizontal');
});

test('validates settings, preserves valid substates and resets incompatible values',()=>{
  const service=createRoleSettings({appearance,art,expressions,adapter:'layered-v1'});
  const current=service.defaultSettings();
  const result=service.validateSettings({height:900,walking:true,helmet:false,outfit:'casual',pose:'sitting',outfitSubstates:{casual:{standing:'default',sitting:'original'}},expression:'happy',expressionEyes:'closed',adultAuto:true},current);
  expect(result.height).toBe(600);
  expect(result.behaviorMode).toBe('free');
  expect(result.headwear).toBe('none');
  expect(result.outfitSubstates).toEqual({casual:{standing:'default',sitting:'original'}});
  expect(result.expressionEyes).toBe('closed');
  expect(result.adultAuto).toBe(false);
  expect(current.outfitSubstates).toEqual({});
  expect(service.validateSettings({outfit:'restricted'}).outfit).toBe('work');
});

test('session reset follows adapter and explicit reset policy',()=>{
  const resetService=createRoleSettings({appearance,art,expressions,reset:true});
  const settings=resetService.validateSettings({outfit:'casual',pose:'sitting',expression:'happy'});
  const state={settings};
  expect(resetService.startSession(state)).toBe(state);
  expect(state.settings.outfit).toBe('work');
  expect(state.settings.expression).toBe('auto');
  expect(state.settings.outfitSubstates.casual).toEqual({standing:'original',sitting:'original'});
  const keepService=createRoleSettings({appearance,art,expressions,reset:false});
  const kept={settings};
  expect(keepService.startSession(kept).settings).toBe(settings);
  const legacy = { settings: { ...settings, adultAuto: true } };
  expect(keepService.startSession(legacy).settings).toEqual({ ...settings, adultAuto: false });
});
