import { outputLimit } from './generation-limits';

type ProactiveConfig = {
  enabled: boolean;
  channel: 'desktop' | 'qq';
  minHours: number;
  maxHours: number;
  quietStart: number;
  quietEnd: number;
  maxUnanswered: number;
  maxOutputTokens: number;
};

type ProactiveState = {
  unanswered: number;
  lastDelivery: number;
  lastResult: string;
  task: Record<string, any> | null;
  [key: string]: any;
};

const defaults = (): ProactiveConfig => ({
  enabled: false,
  channel: 'desktop',
  minHours: 2,
  maxHours: 6,
  quietStart: 23,
  quietEnd: 8,
  maxUnanswered: 2,
  maxOutputTokens: 300,
});

function config(value: Record<string, any> = {}, old: ProactiveConfig = defaults()): ProactiveConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('主动关心设置格式无效');
  const out = { ...old, ...value };
  if (
    typeof out.enabled !== 'boolean' ||
    !['desktop', 'qq'].includes(out.channel) ||
    ![out.minHours, out.maxHours].every(Number.isFinite) ||
    out.minHours < 0.5 ||
    out.maxHours > 24 ||
    out.maxHours < out.minHours ||
    ![out.quietStart, out.quietEnd].every((number) => Number.isInteger(number) && number >= 0 && number <= 23) ||
    !Number.isInteger(out.maxUnanswered) ||
    out.maxUnanswered < 1 ||
    out.maxUnanswered > 100
  ) {
    throw Error('主动关心开关、渠道、间隔或未回复上限无效');
  }
  outputLimit(out.maxOutputTokens);
  const normalized = out as Record<string, any>;
  return Object.fromEntries(Object.keys(defaults()).map((key) => [key, normalized[key]])) as ProactiveConfig;
}

function legacy(qq: Record<string, any> = {}): ProactiveConfig {
  return config({
    ...defaults(),
    enabled: qq.proactive === true,
    channel: qq.proactive ? 'qq' : 'desktop',
    ...Object.fromEntries(
      ['minHours', 'maxHours', 'quietStart', 'quietEnd']
        .filter((key) => qq[key] !== undefined)
        .map((key) => [key, qq[key]]),
    ),
  });
}

function state(value: Record<string, any> = {}): ProactiveState {
  return { unanswered: 0, lastDelivery: 0, lastResult: '尚未执行', task: null, ...value };
}

function validateState(value: ProactiveState): void {
  if (
    !Number.isSafeInteger(value.unanswered) ||
    value.unanswered < 0 ||
    !Number.isFinite(value.lastDelivery) ||
    typeof value.lastResult !== 'string' ||
    value.lastResult.length > 240
  ) {
    throw Error('主动关心执行状态无效');
  }
  const task = value.task;
  if (
    task !== null &&
    (!task ||
      typeof task.id !== 'string' ||
      !['desktop', 'qq'].includes(task.channel) ||
      !['generating', 'sending', 'queued', 'done', 'skipped', 'failed', 'expired', 'uncertain'].includes(task.status) ||
      !Number.isFinite(task.created) ||
      !Number.isFinite(task.expires) ||
      (task.text !== undefined && (typeof task.text !== 'string' || task.text.length > 40000)))
  ) {
    throw Error('主动关心任务无效');
  }
}

const schema = {
  enabled: { label: '允许 AI 主动关心（会调用聊天模型）', type: 'boolean' },
  channel: { label: '发送渠道', type: 'select', options: { desktop: '仅桌面', qq: '仅已绑定 QQ' } },
  minHours: { label: '最小间隔（小时）', type: 'number', min: 0.5, max: 24, step: 0.5 },
  maxHours: { label: '最大间隔（小时）', type: 'number', min: 0.5, max: 24, step: 0.5 },
  quietStart: { label: '免打扰开始（北京时间）', type: 'number', min: 0, max: 23 },
  quietEnd: { label: '免打扰结束（北京时间）', type: 'number', min: 0, max: 23 },
  maxUnanswered: { label: '连续未回复上限', type: 'number', min: 1, max: 100 },
  maxOutputTokens: { label: '主动关心最高输出 token（独立额度）', type: 'number', min: 1 },
};

export { defaults, config, legacy, state, validateState, schema };
