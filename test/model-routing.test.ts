import { expect, test } from 'bun:test';
import { eligible, candidates, attemptOptions } from '../src/model-routing';
import { prepareConfig, jsonContent, moodContent, moodBody, jevMood } from '../src/model-routes';

test('routing applies vision, retry and streaming limits', () => {
  const primary = { baseUrl: 'primary', model: 'first', maxOutputTokens: 100 };
  const routing = {
    failover: true,
    fallback: { baseUrl: 'backup', model: 'unused' },
    fallbackModel: 'second',
    fallbackMaxOutputTokens: 50,
    allowUncertain: true,
    streaming: true,
  };
  expect(candidates(primary, routing, true)).toHaveLength(1);
  const choices = candidates(primary, routing, false);
  const reasoningBody = { model: 'first', max_tokens: 80, reasoningEffort: 'high' };
  expect(attemptOptions(reasoningBody, choices[0], 0, 2, 10000, routing).body).toEqual(reasoningBody);
  expect(attemptOptions(reasoningBody, choices[1], 1, 2, 4000, routing).body).not.toHaveProperty('reasoningEffort');
  expect(choices.map((row) => row.model)).toEqual(['first', 'second']);
  expect(attemptOptions({ model: 'first', max_tokens: 80 }, choices[0], 0, 2, 10000, routing)).toEqual({
    body: { model: 'first', max_tokens: 80 },
    timeoutMs: 6000,
    streaming: true,
  });
  expect(attemptOptions({ model: 'first', max_tokens: 80 }, choices[1], 1, 2, 4000, routing)).toEqual({
    body: { model: 'second', max_tokens: 50 },
    timeoutMs: 4000,
    streaming: false,
  });
  expect(eligible({ code: 'timeout' }, { bodyStarted: false, attempt: 0, remaining: 100, allowUncertain: true })).toBe(
    true,
  );
  expect(eligible({ httpStatus: 503 }, { bodyStarted: true, attempt: 0, remaining: 100 })).toBe(false);
});

test('structured parsing rejects ambiguous output and keeps diagnostic details', () => {
  const response = (text: string, finish = 'stop') => ({
    choices: [{ message: { content: text }, finish_reason: finish }],
  });
  expect(jsonContent(response('```json\n{"ok":true}\n```'))).toEqual({ ok: true });
  const diagnostics: any[] = [];
  const mood = { validate: (value: any) => value };
  const decode = () => ({ decode: (value: unknown) => value });
  expect(
    moodContent(
      response('前言 {"intent":"respond"} 结尾'),
      (value) => diagnostics.push(value),
      false,
      mood,
      decode,
      (value) => value,
    ),
  ).toEqual({ intent: 'respond' });
  expect(diagnostics[0].format).toBe('wrapped-json');
  expect(() =>
    moodContent(
      response('{} {}'),
      () => {},
      false,
      mood,
      decode,
      (value) => value,
    ),
  ).toThrow('多个结果');
});

test('planning builds prompts and validates choice confidence', () => {
  const mood = {
    table: () => [{ id: 'neutral', name: '平静', when: '', avoid: '', dependencies: [] }],
    policy: '规则',
    planningPolicy: '规则',
    intents: { respond: '回应' },
    interests: { topic: '话题' },
    engagements: { normal: '正常' },
    validate: (value: any) => value,
  };
  expect(prepareConfig({ provider: 'chat', role: 'presentation', model: ' example ' }).model).toBe('example');
  const body = moodBody(
    { provider: 'jev', model: 'model' },
    {},
    undefined,
    mood,
    undefined,
    () => ({}),
    () => ({}),
  );
  const answer = (choice: string, confidence = 0.9) => ({ type: 'choice', choice, confidence });
  const data = {
    answers: {
      phases: answer('single'),
      start: answer('neutral'),
      intent: answer('respond'),
      interest: answer('topic'),
      engagement: answer('normal'),
    },
  };
  expect(
    jevMood(
      data,
      body,
      {},
      mood,
      () => ({ decode: (value) => value }),
      (value) => value,
    ).expressions,
  ).toEqual(['neutral']);
  data.answers.start.confidence = 0.4;
  expect(() =>
    jevMood(
      data,
      body,
      {},
      mood,
      () => ({ decode: (value) => value }),
      (value) => value,
    ),
  ).toThrow('置信度不足');
});
