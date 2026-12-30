// Public service roots, without a model or credential. Order is shared by all editors.
export const modelProviders = [
  { name: 'GLM', baseUrl: 'https://open.bigmodel.cn/api/v1', protocol: 'responses' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', protocol: 'chat' },
  { name: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', protocol: 'responses' },
  { name: 'GPT', baseUrl: 'https://api.openai.com/v1', protocol: 'responses' },
  { name: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', protocol: 'interactions' },
  { name: 'Grok', baseUrl: 'https://api.x.ai/v1', protocol: 'responses' },
  { name: 'MiniMax', baseUrl: 'https://api.minimax.cn/v1', protocol: 'responses' },
  { name: 'mimo', baseUrl: 'https://api.xiaomimimo.com/v1', protocol: 'responses' },
  { name: 'Claude', baseUrl: 'https://api.anthropic.com/v1', protocol: 'messages' },
  { name: 'custom', baseUrl: '', protocol: 'chat' },
];
export const modelProtocols = {
  chat: 'Chat Completions', responses: 'OpenAI Responses', messages: 'Claude Messages', interactions: 'Gemini Interactions',
};
const effortLevels = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const;
export type ReasoningEffort = 'none' | typeof effortLevels[number] | 'max';
export function reasoningLevels(protocol: unknown): readonly ReasoningEffort[] {
  if (protocol === 'responses') return ['none', ...effortLevels, 'max'];
  return protocol === 'interactions' ? effortLevels : [];
}
export function outputMode(provider: unknown, base: unknown) {
  if (provider === 'messages' || provider === 'interactions') return 'schema';
  const host = /^https:\/\/([^/:?#]+)/i.exec(String(base))?.[1].toLowerCase();
  if (provider !== 'responses') return host === 'api.openai.com' ? 'strict' : 'object';
  if (['api.minimax.cn', 'api.minimax.io', 'api-us.minimax.io', 'api.minimaxi.com'].includes(host || '')) return 'prompt';
  if (['open.bigmodel.cn', 'api.z.ai', 'api.xiaomimimo.com'].includes(host || '')) return 'object';
  return host === 'api.deepseek.com' ? 'schema' : 'strict';
}
