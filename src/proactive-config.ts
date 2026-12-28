import { isSessionId } from './chat-session';
import { outputLimit } from './generation-limits';

type ProactiveConfig = {
  reality: { enabled: boolean; location: boolean; weather: boolean; important: boolean; care: boolean; city: string };
  messagingEnabled: boolean;
  followupEnabled: boolean;
  checkInEnabled: boolean;
  careEnabled: boolean;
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
  activeSession: {
    id: string | null;
    mode: 'last-used' | 'manual';
    updatedAt: number;
  };
  [key: string]: any;
};

const defaults = (): ProactiveConfig => ({
  reality: { enabled: false, location: false, weather: false, important: false, care: false, city: '' },
  messagingEnabled: false,
  followupEnabled: true,
  checkInEnabled: false,
  careEnabled: false,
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
  for (const key of ['enabled', 'messagingEnabled', 'followupEnabled', 'checkInEnabled', 'careEnabled']) {
    if (key in value && typeof value[key] !== 'boolean') throw Error('主动消息开关无效');
  }
  const legacyEnabled = ['messagingEnabled', 'careEnabled', 'followupEnabled', 'checkInEnabled'].some(key => key in value) ? undefined : value.enabled;
  const out = {
    ...old,
    ...value,
    followupEnabled: value.followupEnabled ?? old.followupEnabled ?? true,
    checkInEnabled: value.checkInEnabled ?? old.checkInEnabled ?? false,
    messagingEnabled: value.messagingEnabled ?? legacyEnabled ?? old.messagingEnabled ?? old.enabled,
    careEnabled: value.careEnabled ?? legacyEnabled ?? old.careEnabled ?? old.enabled,
  };
  if (
    typeof out.messagingEnabled !== 'boolean' ||
    typeof out.careEnabled !== 'boolean' ||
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
  const reality = out.reality ?? defaults().reality;
  if (typeof reality.city !== 'string' || reality.city.length > 64 ||
      ![reality.enabled, reality.location, reality.weather, reality.important, reality.care].every(flag => typeof flag === 'boolean')) {
    throw Error('现实状态设置无效');
  }
  const { enabled, location, weather, important, care, city } = reality;
  out.reality = { enabled, location, weather, important, care, city: city.trim() };
  const normalized = out as Record<string, any>;
  normalized.enabled = out.messagingEnabled && out.careEnabled;
  return Object.fromEntries(Object.keys(defaults()).map((key) => [key, normalized[key]])) as ProactiveConfig;
}

function legacy(qq: Record<string, any> = {}): ProactiveConfig {
  return config({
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
  const activeSession = value.activeSession && typeof value.activeSession === 'object' ? value.activeSession : {};
  return {
    unanswered: 0,
    lastDelivery: 0,
    lastResult: '尚未执行',
    task: null,
    ...value,
    activeSession: {
      id: typeof activeSession.id === 'string' ? activeSession.id : null,
      mode: activeSession.mode === 'manual' ? 'manual' : 'last-used',
      updatedAt: Number.isFinite(activeSession.updatedAt) ? activeSession.updatedAt : 0,
    },
  };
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
  const binding = value.activeSession;
  if (!binding || (binding.id !== null && !isSessionId(binding.id)) ||
      !['last-used', 'manual'].includes(binding.mode) || !Number.isFinite(binding.updatedAt) ||
      (binding.mode === 'manual' && !binding.id)) {
    throw Error('主动消息目标会话无效');
  }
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
  messagingEnabled: { label: '主动消息发送', type: 'boolean' },
  followupEnabled: { label: '对话后主动补充', type: 'boolean' },
  checkInEnabled: { label: '长时间未回复时主动跟进', type: 'boolean' },
  careEnabled: { label: '主动关心', type: 'boolean' },
  channel: { label: '发送渠道', type: 'select', options: { desktop: '仅桌面', qq: '仅已绑定 QQ' } },
  minHours: { label: '最小间隔（小时）', type: 'number', min: 0.5, max: 24, step: 0.5 },
  maxHours: { label: '最大间隔（小时）', type: 'number', min: 0.5, max: 24, step: 0.5 },
  quietStart: { label: '免打扰开始（北京时间）', type: 'number', min: 0, max: 23 },
  quietEnd: { label: '免打扰结束（北京时间）', type: 'number', min: 0, max: 23 },
  maxUnanswered: { label: '连续未回复上限', type: 'number', min: 1, max: 100 },
  maxOutputTokens: { label: '主动关心最高输出 token（独立额度）', type: 'number', min: 1 },
};

export { defaults, config, legacy, state, validateState, schema };
