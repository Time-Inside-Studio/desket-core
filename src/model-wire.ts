import { outputMode } from './model-providers';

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

/** No host, URL or credential is ever selected by the model. */
export function encodeModelRequest(protocol:string, body:Json, stream:boolean, base=''): Json {
  const { sampling: rawSampling, ...requestBody } = body;
  const sampling = validateModelSampling(rawSampling);
  const host = /^https:\/\/([^/:?#]+)/i.exec(base)?.[1].toLowerCase();
  if (protocol === 'chat') {
    const { top_k, ...standard } = sampling;
    return {...requestBody, ...standard, ...(top_k !== undefined && host !== 'api.openai.com' ? {top_k} : {})};
  }
  if (!['responses','messages','interactions'].includes(protocol) || body.tools) return failure();
  const instructions:string[] = [];
  const input:Json[] = [];
  for (const row of body.messages) {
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
    for (const key of ['temperature', 'top_p'] as const) {
      if (sampling[key] !== undefined && host !== 'generativelanguage.googleapis.com') (request.generation_config ??= {})[key] = sampling[key];
    }
    if (schema) request.response_format = {type:'text',mime_type:'application/json',schema};
    return request;
  }
  if (system) request.instructions = system;
  if (body.max_tokens) request.max_output_tokens = body.max_tokens;
  const mode = outputMode(protocol,base);
  if (Number.isFinite(body.temperature) && !/^https:\/\/(?:api\.openai\.com|api\.moonshot\.(cn|ai))\//i.test(base)) request.temperature = body.temperature;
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
  if (protocol==='messages') {
    if (data.stop_reason==='end_turn' || data.stop_reason==='stop_sequence') return 'stop';
    if (data.stop_reason==='refusal') return 'content_filter';
    return data.stop_reason==='max_tokens'?'length':null;
  }
  if (data.status==='completed') return 'stop';
  const reason=data.incomplete_details?.reason;
  return reason==='max_output_tokens'?'length':reason==='content_filter'?'content_filter':null;
}
function envelope(text:string,reason:string|null,raw?:Json) {
  const value:Json={choices:[{finish_reason:reason,message:{content:text}}]};
  if (raw) {
    const cached = raw.input_tokens_details?.cached_tokens ?? raw.cache_read_input_tokens ?? raw.total_cached_tokens;
    const input = raw.input_tokens ?? raw.prompt_tokens ?? raw.total_input_tokens;
    const prompt = input == null ? undefined : input + (raw.cache_read_input_tokens ?? 0) + (raw.cache_creation_input_tokens ?? 0);
    const completion = raw.output_tokens ?? raw.completion_tokens ?? raw.total_output_tokens;
    value.usage = {prompt_tokens:prompt,completion_tokens:completion,total_tokens:raw.total_tokens ??
      (Number.isFinite(prompt) && Number.isFinite(completion) ? prompt+completion : undefined),
      ...(Number.isSafeInteger(cached)?{prompt_tokens_details:{cached_tokens:cached}}:{}),
      ...(raw.output_tokens_details?.reasoning_tokens != null?{completion_tokens_details:{reasoning_tokens:raw.output_tokens_details.reasoning_tokens}}:{})};
  }
  return value;
}
export function decodeModelResponse(protocol:string,data:Json) {
  if (!data || data.error || data.status==='failed') return failure();
  return envelope(outputText(protocol,data),finish(protocol,data),data.usage);
}

/** One decoder per HTTP request. Step IDs keep reasoning and function arguments out of drafts. */
export class ModelStream {
  private content='';
  private usage?:Json;
  private reason:string|null=null;
  private complete=false;
  private readonly steps = new Map<number,string>();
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
        if (type==='response.incomplete' && this.reason==='stop') failure();
        this.usage=data.usage;
        const text=outputText(this.protocol,data);
        if (text && this.content && text!==this.content) failure();
        if (!this.content) delta=text;
      }
    } else if (this.protocol==='messages') {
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
      if (type==='step.start') this.steps.set(index,event.step?.type);
      if (type==='step.stop') this.steps.delete(index);
      if (type==='step.delta' && this.steps.get(index)==='model_output' && event.delta?.type==='text') delta=event.delta.text;
      if (type==='interaction.completed') {
        const data=event.interaction ?? event;
        this.complete=true;
        this.reason=finish(this.protocol,{status:'completed',...data});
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
    return envelope(this.content,this.reason,this.usage);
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
