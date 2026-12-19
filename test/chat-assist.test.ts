import { expect, test } from 'bun:test';
import { settings, prepare, decode, prompts } from '../src/chat-assist';

const context = {
  name: '小雨', identity: { summary: '喜欢远足' }, stats: { energy: 70, ai: { key: 'private' } },
  appearance: { pose: 'standing', outfit: 'coat' }, model: 'chat',
  settings: { suggest: { enabled: true }, complete: { enabled: true, model: ' short ' } },
  messages: [{ role: 'user', text: '要去哪里？' }, { role: 'assistant', text: '去爬山吧。' }],
};
const reply = (content: string) => ({ choices: [{ message: { content } }] });

test('per-task prompt supplements are bounded and combine global then character instructions', () => {
  const options = { global: { title: '标题专用', suggest: '短句' }, character: { suggest: '海边话题' } };
  const request = prepare({ ...context, kind: 'suggest', prompts: options });
  expect(request.messages[1].content).toMatch(/短句[\s\S]+海边话题/);
  expect(JSON.stringify(request)).not.toContain('标题专用');
  expect(prepare({ ...context, kind: 'complete', prefix: '你好', prompts: options }).messages).toHaveLength(2);
  expect(() => prompts({ global: { suggest: 'a'.repeat(2001) } })).toThrow();
  expect(() => prompts({ character: { title: 22 } })).toThrow();
});

test('options are opt-in and titles are available on demand', () => {
  expect(Object.values(settings()).every(option => !option.enabled && !option.model)).toBe(true);
  expect(prepare({ ...context, kind: 'title' }).model).toBe('chat');
  expect(() => prepare({ ...context, kind: 'complete', prefix: '好', settings: {} })).toThrow();
  expect(() => settings({ title: { model: 'first\nsecond' } })).toThrow();
  expect(() => prepare({ ...context, kind: 'title', messages: [] })).toThrow();
});

test('composer context is bounded to role, appearance, state and completed local messages', () => {
  const request = prepare({ ...context, kind: 'complete', prefix: '带上', messages: [...context.messages,
    { role: 'user', channel: 'qq', text: 'private' }, { role: 'assistant', incomplete: true, text: 'private' }] });
  expect(request.model).toBe('short');
  expect(JSON.stringify(request)).not.toContain('private');
  expect(JSON.parse(request.messages[1].content)).toMatchObject({ character: { identity: '喜欢远足' },
    state: { pose: 'standing', energy: 70 }, messages: context.messages, prefix: '带上' });
  const starter = prepare({ ...context, kind: 'suggest', messages: [] });
  expect(starter.model).toBe('chat');
  expect(JSON.parse(starter.messages[1].content).messages).toEqual([]);
});

test('output is parsed as data, deduplicated and restricted to the requested field', () => {
  expect(decode('suggest', reply('```json\n{"suggestions":["好","好","嗯","试试",123,"还有"]}\n```')))
    .toEqual({ suggestions: ['好', '嗯', '试试'] });
  expect(decode('complete', reply('{"suffix":"Let us go"}'), 'Let')).toEqual({ suffix: ' us go' });
  expect(decode('complete', reply('{"suffix":" home"}'), 'go')).toEqual({ suffix: ' home' });
  expect(decode('title', reply('<think>思考</think>{"title":"远足计划","archived":true}'))).toEqual({ title: '远足计划' });
  expect(() => decode('title', reply('格式错误'))).toThrow();
});
