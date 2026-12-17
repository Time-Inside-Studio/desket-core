export type ContentError = 'refused' | 'truncated' | 'unfinished-wrapper' | 'reasoning-only' | 'missing' | 'empty';
export type InspectedContent = {
  shape: 'string' | 'text-parts' | 'missing';
  chars: number;
  finish: 'stop' | 'length' | 'content_filter' | 'other';
  text: string;
  error: ContentError | null;
};

type DataRecord = Record<string, unknown>;

function record(value: unknown): value is DataRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textPart(value: unknown): value is { type: string; text: string } {
  return record(value) && ['text', 'output_text'].includes(String(value.type)) && typeof value.text === 'string';
}

export function inspect(data: unknown): InspectedContent {
  const choices = record(data) && Array.isArray(data.choices) ? data.choices : [];
  const choice = record(choices[0]) ? choices[0] : undefined;
  const message = choice && record(choice.message) ? choice.message : undefined;
  const content = message?.content;
  const parts = Array.isArray(content) ? content.filter(textPart) : [];
  const isTextParts = Array.isArray(content) && parts.length === content.length;
  const raw = typeof content === 'string' ? content : isTextParts ? parts.map(part => part.text).join('') : '';
  const shape: InspectedContent['shape'] = typeof content === 'string' ? 'string' : isTextParts ? 'text-parts' : 'missing';
  const finishReason = choice?.finish_reason;
  const finish: InspectedContent['finish'] = ['stop', 'length', 'content_filter'].includes(String(finishReason))
    ? finishReason as InspectedContent['finish'] : 'other';
  const result: InspectedContent = { shape, chars: raw.length, finish, text: '', error: null };
  if (finishReason === 'content_filter' || message?.refusal) {
    result.error = 'refused';
    return result;
  }
  const clean = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think\s*>/gi, '').trim();
  if (/<\/?think\b/i.test(clean)) {
    result.error = finish === 'length' ? 'truncated' : 'unfinished-wrapper';
    return result;
  }
  if (!clean) {
    result.error = finish === 'length' ? 'truncated' : raw.trim() ? 'reasoning-only' : shape === 'missing' ? 'missing' : 'empty';
    return result;
  }
  result.text = clean;
  return result;
}

export function diagnostic(result: InspectedContent) {
  const { text: _text, ...metadata } = result;
  return metadata;
}

export function text(data: unknown, label = '模型') {
  const result = inspect(data);
  if (result.error) {
    const message = result.error === 'truncated'
      ? label + '达到输出上限，未返回可用正文；本次未自动重试。'
      : label + '未返回文字正文（空白、思考内容或不兼容格式）；本次未自动重试。';
    throw Object.assign(new Error(message), { code: result.error });
  }
  return result.text;
}
