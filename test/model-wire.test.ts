import { expect, test } from 'bun:test';
import { modelProviders, outputMode } from '../src/model-providers';
import { encodeModelRequest, decodeModelResponse, ModelStream, modelCodec } from '../src/model-wire';
import { structuredDialogue } from '../src/structured-dialogue';
import { DialoguePrefix } from '../src/dialogue-stream';

const moods = [{id:'neutral'}];
const messages = [{role:'system',content:'rules'},{role:'user',content:'test'}];
test('all editors share the same ordered providers and capability defaults', () => {
  expect(modelProviders.map(row=>row.name)).toEqual(['GLM','DeepSeek','Kimi','GPT','Gemini','Grok','MiniMax','mimo','Claude','custom']);
  expect(modelProviders.map(row=>outputMode(row.protocol,row.baseUrl))).toEqual([
    'object','packet','strict','strict','schema','strict','prompt','object','schema','packet',
  ]);
  const deepseek = modelProviders[1];
  expect(deepseek.protocol).toBe('chat');
  const chat = {messages, model:'demo', stream:true};
  expect(encodeModelRequest(deepseek.protocol,chat,true,deepseek.baseUrl)).toEqual(chat);
  const native = modelProviders.filter(row=>row.protocol !== 'chat');
  for (const {protocol,baseUrl} of [...native, {...deepseek,protocol:'responses'}]) {
    const mode = outputMode(protocol,baseUrl);
    const {format} = structuredDialogue(mode,moods,false,[]);
    const body = encodeModelRequest(protocol,{messages,model:'demo',response_format:format},true,baseUrl);
    expect(body.stream).toBe(true);
    expect(body.tools).toBeUndefined();
    if (protocol === 'messages') expect(body.output_config.format.schema.properties.segments.type).toBe('array');
    else if (protocol === 'interactions') {
      expect(body.response_format.mime_type).toBe('application/json');
      expect(body.input[0].type).toBe('user_input');
    } else if (mode === 'prompt') expect(body.text).toBeUndefined();
    else if (mode === 'object') expect(body.text.format.type).toBe('json_object');
    else {
      expect(body.text.format.type).toBe('json_schema');
      expect(body.text.format.strict).toBe(mode === 'strict' ? true : undefined);
    }
  }
});

test('provider completion is mandatory even for complete-looking text', () => {
  for (const kind of ['responses','interactions','messages']) {
    const codec = modelCodec(kind);
    expect(codec('finish',{})).toEqual({invalid:true});
    expect(codec('event',{type:'error',error:{message:'private'}})).toEqual({invalid:true});
  }
  const stream = new ModelStream('responses');
  stream.push({type:'response.output_text.delta',delta:'test'});
  expect(()=>stream.result()).toThrow();
  stream.push({type:'response.incomplete',response:{incomplete_details:{reason:'max_output_tokens'}}});
  expect(stream.result().choices[0].finish_reason).toBe('length');
  expect(()=>new ModelStream('responses').push({type:'response.refusal.delta',delta:'no'})).toThrow();
  const claude = new ModelStream('messages');
  claude.push({type:'message_delta',delta:{stop_reason:'end_turn'}});
  expect(()=>claude.result()).toThrow();
  claude.push({type:'message_stop'});
  expect(claude.result().choices[0].finish_reason).toBe('stop');
});

test('nonstreaming native envelopes expose only final public text', () => {
  const content = [{type:'text',text:'ok'}];
  const gemini = decodeModelResponse('interactions',{status:'completed',steps:[
    {type:'thought',content:[{type:'text',text:'private'}]},{type:'model_output',content},
  ]});
  const claude = decodeModelResponse('messages',{stop_reason:'end_turn',content:[{type:'thinking',thinking:'private'},...content]});
  expect(gemini.choices).toEqual(claude.choices);
  expect(claude.choices[0]).toEqual({finish_reason:'stop',message:{content:'ok'}});
});

test('incremental JSON exposes only text and rejects malformed or unapproved actions', () => {
  const {decode} = structuredDialogue('strict',moods,true,[],true);
  const segment = {action:0,mood:'neutral',text:'你说“好”\n😀'};
  const row = {intent:'accept',happiness:1,desktopAction:'none',appearance:[{outfit:'suit',pose:'',substate:''}],segments:[segment]};
  const raw = JSON.stringify(row).replace('😀','\\ud83d\\ude00');
  const parser = new DialoguePrefix();
  expect([...raw].map(c=>parser.push(c)).join('')).toBe(segment.text);
  expect(decode(raw).head.appearance).toMatchObject({outfit:'suit',basis:'instruction'});
  for (const patch of [{intent:'decline'},{appearance:[]},{appearance:[{outfit:'suit'}]},
    {segments:[segment,segment]},{segments:[{...segment,text:'[a:1]'}]},{unknown:true}]) {
    expect(()=>decode(JSON.stringify({...row,...patch}))).toThrow();
  }
  expect(()=>decode(raw.slice(0,-1))).toThrow();
});
