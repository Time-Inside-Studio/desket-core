import { expect, test } from 'bun:test';
import { ConversationIndex, contextIntent, selectContext } from '../src/dialogue-context';
import { requestWithSearch, type ChatBody } from '../src/dialogue-tools';
import { create } from '../src/generic-canon';
import { matchingPlan } from '../src/dialogue-plan';

test('a packet check-in field preserves the requested interval only for a matching reviewed reply', () => {
  const reply = '你先休息。';
  const plan = { version: 1, continuation: 'await-user', checkIn: 'check-in-1h', beats: [{ kind: 'message', text: reply }] };
  expect(matchingPlan(plan, reply, {})?.continuation).toBe('check-in-1h');
  expect(matchingPlan({ ...plan, continuation: 'end' }, reply, {})?.continuation).toBe('end');
  expect(matchingPlan({ ...plan, checkIn: 'tomorrow' }, reply, {})?.continuation).toBe('await-user');
  expect(matchingPlan(plan, '已改写', {})).toBeUndefined();
});

test('packet markers copied into a plan preserve only the reviewed visible text and valid beats', () => {
  const plan = (...texts: string[]) => ({ version: 1, continuation: 'continue', beats: texts.map(text => ({ kind: 'message', text })) });
  const reply = '路上小心。带伞。';
  const cleaned = matchingPlan(plan('[m:neutral]路上小心。', '[a:0]带伞。'), reply, {});
  expect(cleaned?.continuation).toBe('continue');
  expect(cleaned?.beats.map(beat => beat.text)).toEqual(['路上小心。', '带伞。']);
  expect(matchingPlan(plan('[m:neutral]', reply), reply, {})).toBeUndefined();
  expect(matchingPlan(plan('[m:neutral]改写。'), reply, {})).toBeUndefined();
  expect(matchingPlan(plan('[extra]' + reply), reply, {})).toBeUndefined();
  expect(matchingPlan(plan('[m:neutral]'), '[m:neutral]', {})?.beats[0].text).toBe('[m:neutral]');
});

const user = (content: string) => ({ role: 'user', content });
const history = Array.from({ length: 12 }, (_, i) => user('最近' + i));
test('topic continuation, local semantic history and extractive summaries respect scope and edits', () => {
  const index = new ConversationIndex();
  index.update('first', [user('约好去海边旅游'), ...history]);
  const snapshot = index.snapshot();
  expect(snapshot.summary).toBe('约好去海边旅游');
  expect(snapshot.search('旅行')).toEqual(['玩家：约好去海边旅游']);
  expect(snapshot.search('咖啡')).toEqual([]);
  expect(contextIntent('还是去那里吧', [user('去海边旅游')]).query).toContain('海边');
  expect(contextIntent('早安', []).query).toBe('早安');
  index.update('first', [user('下次要复习'), ...history]);
  expect(snapshot.valid()).toBe(false);
  expect(snapshot.search('旅行')).toEqual([]);
  index.update('second', history);
  expect(index.snapshot().summary).toBe('');
  expect(index.snapshot().search('考试')).toEqual([]);
});

test('context spends the optional budget on whole entries and retains the latest turn', () => {
  const input = {
    enhanced: false,
    history,
    memories: ['热茶', '热茶', '最近11'],
    earlier: ['热茶'],
    summary: '',
    worldbook: '',
    evidence: 'x'.repeat(601) + '\n事实',
  };
  expect(selectContext(input)).toMatchObject({ memories: ['热茶'], earlier: [], evidence: '事实' });
  expect(selectContext({ ...input, worldbook: 'x'.repeat(6000) })).toEqual({
    history: history.slice(-2),
    memories: [],
    earlier: [],
    evidence: '',
  });
});

test('chat does not pad unrelated evidence, or index a locked source as a voice example', () => {
  const lines = Array.from({ length: 10 }, (_, i) => ({ id: 'row_' + i, actor: 'sample', zhHans: '山顶积雪' + i }));
  const docs: any = {
    profile: { sampleSourceIds: ['row_0'] },
    dialogue: { lines },
    relationship: { groups: [], branch: 'none' },
    canonRules: { outfitScene: {}, gates: { row_0: { groups: ['locked'] } } },
    persona: { roleInstruction: '示例职责' },
    appearanceRules: { defaults: { outfit: 'base' } },
    facts: { facts: [] },
  };
  const canon = create({ manifest: { identity: { actor: 'sample' } }, read: (key) => docs[key] }, { hash: () => '' });
  expect(canon.buildContext({ text: '开饭啦', relevantOnly: true })).toMatchObject({
    voice: '',
    sourceIds: [],
    evidence: '',
  });
  const result = canon.buildContext({ text: '山顶', relevantOnly: true });
  expect(result.sourceIds).toHaveLength(8);
  expect(result.sourceIds).not.toContain('row_0');
});

const body: ChatBody = { model: 'example', temperature: 0.8, max_tokens: 512, messages: [user('查找之前的约定')] };
const call = { id: 'one', type: 'function', function: { name: 'search_memory', arguments: '{"query":"约定"}' } };
const reply = (calls: unknown[]) => ({ choices: [{ message: { tool_calls: calls } }] });

test('bounded tool requests reject spoofed scope, duplicate IDs and unregistered capabilities as a batch', async () => {
  for (const calls of [
    [call, call],
    [{ ...call, function: { ...call.function, arguments: '{"query":"约定","session":"other"}' } }],
    [{ ...call, function: { ...call.function, name: 'availability' } }],
    [{ ...call, function: { ...call.function, arguments: '{' } }],
  ]) {
    let reads = 0;
    const sent: ChatBody[] = [];
    await requestWithSearch(
      body,
      {
        search_memory: () => {
          reads++;
          return [];
        },
      },
      {
        valid: () => true,
        note() {},
        async request(input) {
          sent.push(input);
          return reply(calls);
        },
      },
      () => {},
    );
    expect(reads).toBe(0);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(body);
  }
});

test('a stale local scope cancels the second request, a non-tool service gets a single plain fallback', async () => {
  let valid = true,
    count = 0;
  await expect(
    requestWithSearch(
      body,
      {
        search_memory: () => {
          valid = false;
          return ['私密'];
        },
      },
      {
        valid: () => valid,
        note() {},
        async request() {
          count++;
          return reply([call]);
        },
      },
      () => {},
    ),
  ).rejects.toThrow('取消');
  expect(count).toBe(1);
  count = 0;
  await requestWithSearch(
    body,
    { search_memory: () => [] },
    {
      valid: () => true,
      note() {},
      async request(input) {
        count++;
        if (input.tools) throw Object.assign(Error(), { httpStatus: 400 });
        return {};
      },
    },
    () => {},
  );
  expect(count).toBe(2);
});

test('deep query accepts a direct answer with one request, and no candidate is executed', async () => {
  const data = { choices: [{ message: { content: '好呀' } }] };
  let count = 0,
    reads = 0;
  const result = await requestWithSearch(
    body,
    {
      search_memory: () => {
        reads++;
        return [];
      },
    },
    {
      valid: () => true,
      note() {},
      async request(input) {
        count++;
        expect(input.tools).toHaveLength(1);
        return data;
      },
    },
    () => {},
  );
  expect(result).toBe(data);
  expect(count).toBe(1);
  expect(reads).toBe(0);
});

test('multiple tools share a bounded result and private model data stays in the same turn', async () => {
  const sent: ChatBody[] = [];
  const calls = [call, { ...call, id: 'two', function: { ...call.function, name: 'search_conversation' } }];
  await requestWithSearch(
    body,
    { search_memory: () => ['a'.repeat(2100), '约定一'], search_conversation: () => ['约定二'] },
    {
      valid: () => true,
      note() {},
      async request(input) {
        sent.push(input);
        return reply(calls);
      },
    },
    () => {},
  );
  expect(sent).toHaveLength(2);
  const tail = sent[1].messages.slice(-2);
  expect(tail.map((item) => item.tool_call_id)).toEqual(['one', 'two']);
  expect(tail[0].content).toContain('约定一');
  expect(tail[1].content).toContain('约定二');
  expect(tail.map((row) => row.content).join('').length).toBeLessThanOrEqual(1800);
  expect(body.messages).toHaveLength(1);
});

test('generic fact lookup keeps gated facts out of both the stable profile and dynamic evidence', () => {
  const docs: any = {
    profile: { identity: { summary: '角色身份' } },
    dialogue: { lines: [] },
    relationship: { groups: [], branch: 'none' },
    canonRules: { outfitScene: {}, gates: {} },
    persona: { roleInstruction: '职责' },
    appearanceRules: { defaults: { outfit: 'base' } },
    facts: { facts: [{ text: '灯塔位于海边' }, { text: '灯塔背后的秘密', requiresGroups: ['locked'] }] },
  };
  const canon = create({ manifest: { identity: { actor: 'sample' } }, read: (key) => docs[key] }, { hash: () => '' });
  const chat = (text: string) => canon.buildContext({ text, relevantOnly: true });
  expect(chat('早安').summary).toBe(chat('灯塔').summary);
  expect(chat('灯塔').summary).not.toContain('灯塔');
  expect(chat('灯塔').evidence).toBe('事实：灯塔位于海边');
  expect(chat('早安').evidence).toBe('');
});

test('short exchanges expand, long ones shrink and only omitted messages are compressed', () => {
  const select = (history: {role: string; content: string}[]) => selectContext({
    enhanced: false, history, memories: [], earlier: [], evidence: '', worldbook: '', summary: '', compress: true,
  });
  const short = Array.from({length: 80}, (_, index) => user('消息' + index));
  const window = select(short);
  expect(window.history).toEqual(short.slice(-64));
  expect(window.earlier).toEqual(['玩家：消息12', '玩家：消息13', '玩家：消息14', '玩家：消息15']);
  const long = select(short.map(row => user(row.content + '长'.repeat(500))));
  expect(long.history.length).toBeLessThan(12);
  expect(long.earlier.every(line => line.endsWith('…'))).toBe(true);
  expect(select(short.slice(0, 25)).earlier).toEqual([]);
});
