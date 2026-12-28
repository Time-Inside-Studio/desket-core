import { expect, test } from 'bun:test';
import { modelProviders, outputMode } from '../src/model-providers';
import { encodeModelRequest, decodeModelResponse, ModelStream, modelCodec, validateModelSampling } from '../src/model-wire';
import { structuredDialogue } from '../src/structured-dialogue';
import { DialoguePrefix } from '../src/dialogue-stream';

const moods = [{id:'neutral'}];
const messages = [{role:'system',content:'rules'},{role:'user',content:'test'}];
test('chat sampling overrides preserve zero and map only supported wire fields', () => {
  const sampling = {temperature:0, top_p:0.9, top_k:40, frequency_penalty:-0.5, presence_penalty:0};
  const body = {model:'example', messages, temperature:0.8, max_tokens:512, sampling};
  const chat = encodeModelRequest('chat',body,false,'https://example.com/v1');
  expect(chat).toMatchObject(sampling);
  expect(chat.sampling).toBeUndefined();
  expect(encodeModelRequest('chat',body,false,'https://api.openai.com/v1').top_k).toBeUndefined();
  const responses = encodeModelRequest('responses',body,false,'https://api.openai.com/v1');
  expect(responses).toMatchObject({temperature:0,top_p:0.9});
  expect(responses.top_k).toBeUndefined();
  expect(responses.frequency_penalty).toBeUndefined();
  const messagesBody = encodeModelRequest('messages',body,false,'https://example.com/v1');
  expect(messagesBody).toMatchObject({temperature:0,top_p:0.9,top_k:40});
  expect(messagesBody.presence_penalty).toBeUndefined();
  expect(encodeModelRequest('messages',body,false,'https://api.anthropic.com/v1').temperature).toBeUndefined();
  const interactions = encodeModelRequest('interactions',body,false,'https://example.com/v1');
  expect(interactions.generation_config).toEqual({max_output_tokens:512,temperature:0,top_p:0.9});
  expect(encodeModelRequest('interactions',body,false,'https://generativelanguage.googleapis.com/v1').generation_config).toEqual({max_output_tokens:512});
  expect(validateModelSampling(undefined)).toEqual({});
  for (const invalid of [{temperature:NaN},{top_p:1.1},{top_k:0},{top_k:1.5},{presence_penalty:3},{unknown:1}]) {
    expect(()=>validateModelSampling(invalid)).toThrow();
  }
});
test('all editors share the same ordered providers and capability defaults', () => {
  expect(modelProviders.map(row=>row.name)).toEqual(['GLM','DeepSeek','Kimi','GPT','Gemini','Grok','MiniMax','mimo','Claude','custom']);
  expect(modelProviders.map(row=>outputMode(row.protocol,row.baseUrl))).toEqual([
    'object','object','strict','strict','schema','strict','prompt','object','schema','object',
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

test('compact plans consume segments once and fall back on a mismatched count', () => {
  const {decode, format} = structuredDialogue('object', moods, false, []);
  expect(format?.type).toBe('json_object');
  const reply = {
    segments: ['明天', '见', '晚安'].map(text => ({mood:'neutral', action:-1, text})),
    intent:'respond', happiness:1, desktopAction:'none',
    plan:{version:1, continuation:'await-user', beats:[{kind:'message',count:2},{kind:'message',count:1}]},
  };
  expect(decode(JSON.stringify(reply)).plan).toMatchObject({beats:[{text:'明天见'},{text:'晚安'}]});
  reply.plan.beats[1].count = 3;
  expect(decode(JSON.stringify(reply)).plan).toBeUndefined();
});

test('native lookups replay the matching request and result on each protocol', () => {
  const tools = [{type:'function',function:{name:'get_weather', description:'current weather',parameters:{type:'object',properties:{}}}}];
  for (const protocol of ['messages','responses','interactions']) {
    const first = encodeModelRequest(protocol, {messages, tools}, true);
    expect(first.tools[0].name).toBe('get_weather');
    const call = {type:'function_call',name:'get_weather',id:'c',arguments:{}};
    const data = protocol === 'messages' ? {stop_reason:'tool_use',content:[{...call,type:'tool_use',input:{}}]}
      : protocol === 'responses' ? {status:'completed', output:[{...call,call_id:'c',arguments:'{}'}]}
      : {status:'requires_action', steps:[call]};
    const choice = decodeModelResponse(protocol,data).choices[0];
    expect(choice.finish_reason).toBe('tool_calls');
    expect(choice.message.tool_calls[0]).toMatchObject({id:'c', function:{name:'get_weather',arguments:'{}'}});
    const second = encodeModelRequest(protocol, {messages:[...messages, {role:'assistant', ...choice.message},
      {role:'tool',tool_call_id:'c',content:'晴'}]},true);
    expect(second.tools).toBeUndefined();
    if (protocol === 'messages') expect(second.messages.at(-1).content[0]).toMatchObject({tool_use_id:'c',content:'晴'});
    else expect(second.input.at(-1)).toMatchObject({call_id:'c',type:protocol === 'responses'?'function_call_output':'function_result'});
  }
});

test('streamed tool inputs stay separate from dialogue text', () => {
  const decoder = new ModelStream('messages');
  const step = {type:'tool_use', name:'search_memory', id:'one',input:{}};
  const events = [
    {type:'content_block_start',index:0,content_block:step},
    ...['{"query":','"首日"}'].map(partial_json=>({type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json}})),
    {type:'message_delta',delta:{stop_reason:'tool_use'}}, {type:'message_stop'},
  ];
  expect(events.map(event=>decoder.push(event)).join('')).toBe('');
  expect(decoder.result().choices[0].message.tool_calls[0].function.arguments).toBe('{"query":"首日"}');
});
