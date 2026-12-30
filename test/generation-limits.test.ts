import { expect, test } from 'bun:test';
import { outputBudget, outputLimit, planningLimit, planningTimeout } from '../src/generation-limits';
import { resolve } from '../src/persona-defaults';

test('generation limits validate safe token counts and timeout bounds', () => {
  expect(outputLimit()).toBe(20000);
  expect(planningLimit()).toBe(10000);
  expect(planningTimeout()).toBe(12000);
  expect(outputLimit(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => outputLimit(value)).toThrow();
  for (const value of [999, 600001, 1000.5]) expect(() => planningTimeout(value)).toThrow();
  expect(planningTimeout(1000)).toBe(1000);
  expect(planningTimeout(600000)).toBe(600000);
});

test('output budget accounts for prompt complexity, history, model and explicit limits', () => {
  expect(outputBudget({text:'你好'})).toEqual({tokens:512,reason:'short',limit:20000});
  expect(outputBudget({text:'为什么会这样？'}).tokens).toBe(1024);
  expect(outputBudget({text:'继续',history:[{role:'user',content:'请逐步推导'}]}).tokens).toBe(20000);
  expect(outputBudget({config:{allowSkip:true},history:[{role:'user',content:'为什么？'}]}).tokens).toBe(1024);
  expect(outputBudget({config:{model:'deepseek-v4-pro',maxOutputTokens:1024}})).toEqual({tokens:1024,reason:'model-reserve',limit:1024});
  expect(outputBudget({mode:'touch'}).tokens).toBe(160);
  expect(outputBudget({mode:'touch-library',maxTokens:2048,config:{maxOutputTokens:512}})).toEqual({tokens:2048,reason:'explicit',limit:2048});
  expect(outputBudget({maxTokens:0.2}).tokens).toBe(1);
});

test('persona defaults update tracked values and preserve custom values', () => {
  const persona={defaultPersona:'new default',legacyPersona:'legacy default',previousDefaultPersonas:['old default']};
  const source={characterId:'test.role',value:'old default'};
  expect(resolve({ai:{persona:' old default '},personaSource:source},'test.role',persona)).toEqual({value:'new default',source:{characterId:'test.role',value:'new default'}});
  expect(resolve({ai:{persona:'legacy default'},personaSource:source},'test.role',persona).value).toBe('legacy default');
  expect(resolve({ai:{persona:'legacy default'}},'test.role',persona).value).toBe('new default');
  expect(resolve({ai:{persona:''},personaSource:source},'test.role',persona).value).toBe('');
  expect(resolve({},'test.role',persona).value).toBe('new default');
});

test('Interactions reserves the configured chat budget for thinking and text, preserving explicit limits', () => {
  const config = {provider:'interactions', maxOutputTokens:8192};
  expect(outputBudget({config, text:'你好'})).toEqual({tokens:8192, reason:'model-reserve', limit:8192});
  expect(outputBudget({config, text:'为什么？'}).tokens).toBe(8192);
  expect(outputBudget({config, maxTokens:128}).tokens).toBe(128);
  expect(outputBudget({config:{...config,maxOutputTokens:256}}).tokens).toBe(256);
});

test('Responses short chat reserves the configured ceiling while respecting per-request caps', () => {
  const config = { provider: 'responses', model: 'example', maxOutputTokens: 4096 };
  expect(outputBudget({ config, text: 'hi' }).tokens).toBe(4096);
  expect(outputBudget({ config, text: 'why?', maxTokens: 192 }).tokens).toBe(192);
  expect(outputBudget({ config, text: 'hi', maxTokens: 9000 }).tokens).toBe(4096);
  expect(outputBudget({ config: {...config,provider:'chat'}, text: 'hi' }).tokens).toBe(512);
});
