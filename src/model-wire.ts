import { outputMode, reasoningLevels } from './model-providers';

type Json = Record<string, any>;
export const samplingLimits = {
  temperature: [0, 2], top_p: [0, 1], top_k: [1, Number.MAX_SAFE_INTEGER],
  frequency_penalty: [-2, 2], presence_penalty: [-2, 2],
} as const;
export type ModelSampling = Partial<Record<keyof typeof samplingLimits, number>>;

export function validateModelSampling(value: unknown): ModelSampling {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('模型采样参数无效');
  const result: ModelSampling = {};
  for (const [name, number] of Object.entries(value)) {
    if (!Object.hasOwn(samplingLimits, name)) throw Error('模型采样参数无效');
    const key = name as keyof ModelSampling;
    const [min, max] = samplingLimits[key];
    if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max || (key === 'top_k' && !Number.isSafeInteger(number))) throw Error(name + ' 参数无效');
    result[key] = number;
  }
  return result;
}
function failure(): never {
  throw Object.assign(Error('模型回复中断或格式无效，请重新发送'), {code:'stream-error'});
}
function parts(content: unknown, protocol:string, assistant:boolean) {
  const values = Array.isArray(content) ? content : [{type:'text',text:content}];
  return values.map(part => {
    if (part.type === 'text' && typeof part.text === 'string') return {
      type:protocol === 'responses' ? assistant ? 'output_text' : 'input_text' : 'text', text:part.text,
    };
    const url = part.image_url?.url;
    const image = typeof url === 'string' && /^data:(image\/(?:jpeg|png|gif|webp));base64,(.+)$/.exec(url);
    if (part.type !== 'image_url' || !image) return failure();
    if (protocol === 'responses') return {type:'input_image',image_url:url,...(part.image_url.detail ? {detail:part.image_url.detail} : {})};
    if (protocol === 'messages') return {type:'image',source:{type:'base64',media_type:image[1],data:image[2]}};
    return {type:'image',mime_type:image[1],data:image[2]};
  });
}

function nativeTools(protocol: string, tools: Json[]) {
  return tools.map(({ function: fn }) => {
    if (protocol === 'messages') return { name: fn.name, description: fn.description, input_schema: fn.parameters };
    return { type: 'function', ...fn };
  });
}

// Replay the original provider's function items only within this stateless turn.
function appendToolResults(protocol: string, input: Json[], assistant: Json, results: Json[]) {
  const steps = assistant.nativeSteps;
  if (!Array.isArray(steps) || results.length !== assistant.tool_calls.length) failure();
  if (protocol === 'messages') {
    input.push({ role: 'assistant', content: steps });
    input.push({ role: 'user', content: results.map(row => ({
      type: 'tool_result', tool_use_id: row.tool_call_id, content: row.content,
    })) });
    return;
  }
  input.push(...steps);
  results.forEach((row, index) => {
    const call = assistant.tool_calls[index];
    if (row.tool_call_id !== call.id) failure();
    input.push(protocol === 'responses'
      ? { type: 'function_call_output', call_id: call.id, output: row.content }
      : { type: 'function_result', name: call.function.name, call_id: call.id, result: [{ type: 'text', text: row.content }] });
  });
}

/** No host, URL or credential is ever selected by the model. */
export function encodeModelRequest(protocol:string, body:Json, stream:boolean, base=''): Json {
  const { sampling: rawSampling, reasoningEffort, ...requestBody } = body;
  const effort = reasoningLevels(protocol).includes(reasoningEffort) ? reasoningEffort : undefined;
  const sampling = validateModelSampling(rawSampling);
  const host = /^https:\/\/([^/:?#]+)/i.exec(base)?.[1].toLowerCase();
  if (protocol === 'chat') {
    const { top_k, ...standard } = sampling;
    return {...requestBody, ...standard, ...(top_k !== undefined && host !== 'api.openai.com' ? {top_k} : {})};
  }
  if (!['responses','messages','interactions'].includes(protocol)) return failure();
  const instructions:string[] = [];
  const input:Json[] = [];
  let assistantCall: Json | undefined;
  const results: Json[] = [];
  for (const row of body.messages) {
    if (row.role === 'assistant' && row.tool_calls) {
      assistantCall = row;
      continue;
    }
    if (row.role === 'tool') {
      if (!assistantCall) failure();
      results.push(row);
      continue;
    }
    if (row.role === 'system' || row.role === 'developer') {
      instructions.push(Array.isArray(row.content) ? row.content.map((p:Json)=>p.text).join('\n') : String(row.content));
      continue;
    }
    if (row.role !== 'assistant' && row.role !== 'user') return failure();
    const assistant = row.role === 'assistant';
    const content = parts(row.content,protocol,assistant);
    input.push(protocol === 'messages' ? {role:row.role,content} : protocol === 'interactions' ?
      {type:assistant?'model_output':'user_input',content} : {type:'message',role:row.role,content});
  }
  const system = instructions.join('\n\n');
  const request:Json = {model:body.model,stream};
  if (assistantCall) appendToolResults(protocol, input, assistantCall, results);
  if (body.tools) {
    request.tools = nativeTools(protocol, body.tools);
    if (protocol === 'responses' && host === 'api.openai.com') request.include = ['reasoning.encrypted_content'];
  }
  const format = body.response_format;
  const schema = format?.json_schema?.schema;
  if (protocol === 'messages') {
    request.messages = input;
    if (system) request.system = system;
    request.max_tokens = body.max_tokens ?? 2048;
    for (const key of ['temperature', 'top_p', 'top_k'] as const) {
      if (sampling[key] !== undefined && host !== 'api.anthropic.com') request[key] = sampling[key];
    }
    if (schema) request.output_config = {format:{type:'json_schema',schema}};
    return request;
  }
  request.input = input;
  request.store = false;
  if (protocol === 'interactions') {
    if (system) request.system_instruction = system;
    if (body.max_tokens) request.generation_config = {max_output_tokens:body.max_tokens};
    if (effort) (request.generation_config ??= {}).thinking_level = effort;
    for (const key of ['temperature', 'top_p'] as const) {
      if (sampling[key] !== undefined && host !== 'generativelanguage.googleapis.com') (request.generation_config ??= {})[key] = sampling[key];
    }
    if (schema) request.response_format = {type:'text',mime_type:'application/json',schema};
    return request;
  }
  if (system) request.instructions = system;
  if (effort) request.reasoning = { effort };
  if (body.max_tokens) request.max_output_tokens = body.max_tokens;
  const mode = outputMode(protocol,base);
  if (!effort && Number.isFinite(body.temperature) && !/^https:\/\/(?:api\.openai\.com|api\.moonshot\.(cn|ai))\//i.test(base)) request.temperature = body.temperature;
  for (const key of ['temperature', 'top_p'] as const) {
    if (sampling[key] !== undefined) request[key] = sampling[key];
  }
  if (schema && mode !== 'prompt' && mode !== 'object') {
    const {name,strict} = format.json_schema;
    request.text = {format:{type:'json_schema',name,schema,...(mode==='strict' && strict ? {strict:true} : {})}};
  } else if (format && mode !== 'prompt') request.text = {format:{type:'json_object'}};
  return request;
}

function textParts(parts:unknown, type:string) {
  if (typeof parts === 'string') return parts;
  if (!Array.isArray(parts)) return '';
  if (parts.some(p=>p.type==='refusal')) failure();
  return parts.filter(p=>p.type===type && typeof p.text==='string').map(p=>p.text).join('');
}
function outputText(protocol:string,data:Json):string {
  if (protocol==='messages') return textParts(data.content,'text');
  if (protocol==='interactions') return (data.steps || []).filter((s:Json)=>s.type==='model_output').map((s:Json)=>textParts(s.content,'text')).join('');
  return data.output_text || (data.output || []).filter((s:Json)=>s.type==='message').map((s:Json)=>textParts(s.content,'output_text')).join('');
}
function finish(protocol:string,data:Json) {
  if (protocol === 'interactions' && data.status === 'requires_action') return 'tool_calls';
  if (protocol==='messages') {
    if (data.stop_reason === 'tool_use') return 'tool_calls';
    if (data.stop_reason==='end_turn' || data.stop_reason==='stop_sequence') return 'stop';
    if (data.stop_reason==='refusal') return 'content_filter';
    return data.stop_reason==='max_tokens'?'length':null;
  }
  if (data.status==='completed') return 'stop';
  const reason=data.incomplete_details?.reason;
  // Gemini can exhaust max_output_tokens in thought alone, with no incomplete_details.
  if (protocol === 'interactions' && data.status === 'incomplete' && !reason) return 'length';
  return reason==='max_output_tokens'?'length':reason==='content_filter'?'content_filter':null;
}
function envelope(text:string,reason:string|null,raw?:Json) {
  const value:Json={choices:[{finish_reason:reason,message:{content:text}}]};
  if (raw) {
    const cached = raw.input_tokens_details?.cached_tokens ?? raw.cache_read_input_tokens ?? raw.total_cached_tokens;
    const input = raw.input_tokens ?? raw.prompt_tokens ?? raw.total_input_tokens;
    const prompt = input == null ? undefined : input + (raw.cache_read_input_tokens ?? 0) + (raw.cache_creation_input_tokens ?? 0);
    const reasoning = raw.output_tokens_details?.reasoning_tokens ?? raw.total_thought_tokens;
    const completion = raw.output_tokens ?? raw.completion_tokens ?? raw.total_output_tokens;
    value.usage = {prompt_tokens:prompt,completion_tokens:completion,total_tokens:raw.total_tokens ??
      (Number.isFinite(prompt) && Number.isFinite(completion) ? prompt+completion : undefined),
      ...(Number.isSafeInteger(cached)?{prompt_tokens_details:{cached_tokens:cached}}:{}),
      ...(Number.isSafeInteger(reasoning)?{completion_tokens_details:{reasoning_tokens:reasoning}}:{})};
  }
  return value;
}
function withTools(protocol: string, response: Json, steps?: Json[]) {
  const kind = protocol === 'messages' ? 'tool_use' : 'function_call';
  const calls = steps?.filter(step => step.type === kind);
  const choice = response.choices[0];
  if (!calls?.length) {
    if (choice.finish_reason === 'tool_calls') failure();
    return response;
  }
  if (!['stop', 'tool_calls'].includes(choice.finish_reason)) failure();
  choice.finish_reason = 'tool_calls';
  choice.message.nativeSteps = steps;
  choice.message.tool_calls = calls.map(call => {
    const args = protocol === 'messages' ? call.input : call.arguments;
    return {
      type: 'function', id: protocol === 'responses' ? call.call_id : call.id,
      function: { name: call.name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
    };
  });
  return response;
}

export function decodeModelResponse(protocol:string,data:Json) {
  if (!data || data.error || data.status==='failed') return failure();
  const steps = protocol === 'messages' ? data.content : protocol === 'responses' ? data.output : data.steps;
  return withTools(protocol, envelope(outputText(protocol,data),finish(protocol,data),data.usage), Array.isArray(steps) ? steps : undefined);
}

/** One decoder per HTTP request. Step IDs keep reasoning and function arguments out of drafts. */
export class ModelStream {
  private content='';
  private usage?:Json;
  private reason:string|null=null;
  private complete=false;
  private readonly steps = new Map<number,string>();
  private readonly functions = new Map<number, { item: Json; args: string }>();
  private replay?: Json[];
  constructor(private protocol:string) {}
  push(event:Json):string {
    const type=event.event_type ?? event.type;
    if (event.error || ['error','response.failed','interaction.failed','interaction.cancelled','response.refusal.delta','response.refusal.done'].includes(type)) failure();
    if (this.complete) return '';
    let delta='';
    if (this.protocol==='responses') {
      if (type==='response.output_text.delta') delta=event.delta;
      if (type==='response.output_text.done' && !this.content) delta=event.text;
      if (type==='response.completed'||type==='response.incomplete') {
        const data=event.response ?? {};
        this.complete=true;
        this.reason=finish(this.protocol,{status:type.slice(9),...data});
        this.replay = data.output;
        if (type==='response.incomplete' && this.reason==='stop') failure();
        this.usage=data.usage;
        const text=outputText(this.protocol,data);
        if (text && this.content && text!==this.content) failure();
        if (!this.content) delta=text;
      }
    } else if (this.protocol==='messages') {
      if (type === 'content_block_start' && event.content_block?.type === 'tool_use') {
        this.functions.set(event.index, { item: event.content_block, args: '' });
      }
      if (type === 'content_block_delta' && event.delta?.type === 'input_json_delta') {
        const call = this.functions.get(event.index);
        if (!call) failure();
        call.args += event.delta.partial_json;
      }
      if (type==='message_start') this.usage=event.message?.usage;
      if (type==='content_block_start' && event.content_block?.type==='text') delta=event.content_block.text || '';
      if (type==='content_block_delta' && event.delta?.type==='text_delta') delta=event.delta.text;
      if (type==='message_delta') {
        this.usage={...this.usage,...event.usage};
        if (event.delta?.stop_reason) this.reason=finish(this.protocol,event.delta);
      }
      if (type==='message_stop') this.complete=true;
    } else {
      const index=event.index ?? event.step_index ?? 0;
      if (type==='step.start') {
        this.steps.set(index,event.step?.type);
        // Gemini can include the first text part in step.start before any deltas.
        if (event.step?.type === 'model_output') delta = textParts(event.step.content, 'text');
        if (event.step?.type === 'function_call') this.functions.set(index, { item: event.step, args: '' });
      }
      const call = this.functions.get(index);
      if (call && type === 'step.delta') {
        if (typeof event.delta?.arguments_delta === 'string') call.args += event.delta.arguments_delta;
        if (event.delta?.type === 'arguments' && typeof event.delta.arguments === 'string') call.args += event.delta.arguments;
      }
      if (call && type === 'step.stop' && event.step) call.item = event.step;
      if (type==='step.stop') this.steps.delete(index);
      if (type==='step.delta' && this.steps.get(index)==='model_output' && event.delta?.type==='text') delta=event.delta.text;
      if (type==='interaction.completed') {
        const data=event.interaction ?? event;
        this.complete=true;
        this.reason=finish(this.protocol,{status:'completed',...data});
        this.replay = data.steps;
        this.usage=data.usage;
        if (!this.content) delta=outputText(this.protocol,data);
      }
    }
    if (typeof delta!=='string' || this.content.length+delta.length>256000) failure();
    this.content+=delta;
    return delta;
  }
  result() {
    if (!this.complete || !this.reason) failure();
    const replay = this.replay?.length ? this.replay : Array.from(this.functions.values(), ({item, args}) => {
      if (!args) return item;
      const field = this.protocol === 'messages' ? 'input' : 'arguments';
      return { ...item, [field]: JSON.parse(args) };
    });
    return withTools(this.protocol, envelope(this.content,this.reason,this.usage), replay);
  }
}

// Only JSON data crosses the native bridge. No user data is evaluated as code.
export function modelCodec(protocol:string) {
  const parser=new ModelStream(protocol);
  return (method:string,input:Json):Json => {
    try {
      switch(method) {
        case 'encode': return encodeModelRequest(protocol,input.body,input.body.stream===true,input.baseUrl);
        case 'decode': return decodeModelResponse(protocol,input);
        case 'event': return {delta:parser.push(input)};
        case 'finish': return parser.result();
      }
    } catch { /* Keep provider error payloads local. */ }
    return {invalid:true};
  };
}
