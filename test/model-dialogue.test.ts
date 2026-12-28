import { expect, test } from 'bun:test';
import { generateDialogue, type ModelDialogueInput, type ModelDialoguePorts } from '../src/model-dialogue';

async function captureSystemPrompt(adapter: string, input: Partial<ModelDialogueInput> = {}) {
  let systemText = '';
  const ports: ModelDialoguePorts = {
    now: () => 1000,
    adapter,
    persona: { roleInstruction: '测试角色设定。', evidenceInstruction: '', responseInstruction: '' },
    canon: {
      VERSION: 2,
      fallbackText: '未知',
      normalizeContext: (c) => ({ ...c, scene: 'tower', outfit: 'robe', pose: 'standing', story: {}, adultMode: false }),
      buildContext: () => ({ summary: '', evidence: '无', sourceIds: [] }),
      validateResponse: () => ({ ok: true, reason: 'ok' }),
      fallback: () => ({ text: '未知' }),
    },
    mood: { instruction: () => '', table: () => [], structuredInstruction: '' },
    touchDialogue: { buildPrompt: () => '' },
    selectCollection: () => ({ text: '', entries: [] }),
    async request(body) {
      systemText = body.messages
        .filter((row) => row.role === 'system')
        .map((row) => String(row.content))
        .join('\n');
      return { choices: [{ message: { content: '你好。' }, finish_reason: 'stop' }] };
    },
    decode: (text) => ({ text }),
    text: { truncate: (text) => text, MAX_TEXT: 2000, diagnostic: () => ({}), warning: '' },
    note() {},
  };
  await generateDialogue(
    {
      config: { model: 'test-model', scene: 'tower', ...input.config },
      text: input.text ?? '你好',
      mode: input.mode ?? 'chat',
      stats: input.stats ?? { settings: { outfit: 'robe', pose: 'standing' }, careEnabled: false },
    },
    ports,
  );
  return systemText;
}

test('layered-v1 chat prompt omits legacy bunji state hints', async () => {
  const prompt = await captureSystemPrompt('layered-v1');
  expect(prompt).toContain('当前场景：tower；服装：robe；姿态：standing。');
  expect(prompt).toContain('穿着特定服饰或身处某地点，不能单独证明刚刚发生过对应活动');
  for (const term of ['安全帽', '工作服', '祭典', '工地']) {
    expect(prompt).not.toContain(term);
  }
});

test('layered-v1 edge touch-library prompt omits legacy bunji state hints', async () => {
  const prompt = await captureSystemPrompt('layered-v1', {
    mode: 'touch-library',
    config: { model: 'test-model', libraryScope: 'edge' },
  });
  expect(prompt).toContain('不涉及具体服饰或场所');
  for (const term of ['安全帽', '工地', '浴室']) {
    expect(prompt).not.toContain(term);
  }
});

test('bunji-v1 chat prompt keeps legacy state hints', async () => {
  const prompt = await captureSystemPrompt('bunji-v1', {
    stats: { settings: { outfit: 'work', pose: 'standing', helmet: true }, careEnabled: false },
  });
  expect(prompt).toContain('安全帽：戴着');
  expect(prompt).toContain('工作服');
  expect(prompt).toContain('祭典');
});

test('bunji-v1 edge touch-library prompt keeps legacy state hints', async () => {
  const prompt = await captureSystemPrompt('bunji-v1', {
    mode: 'touch-library',
    config: { model: 'test-model', libraryScope: 'edge' },
  });
  expect(prompt).toContain('安全帽');
  expect(prompt).toContain('工地');
});
