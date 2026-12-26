export type DialogueBeatKind = 'message' | 'action' | 'pause';
export type DialogueContinuation = 'await-user' | 'continue' | 'end';

export type DialogueBeat = {
  kind: DialogueBeatKind;
  text?: string;
  pauseMs?: number;
  typingMs?: number;
  interruptible?: boolean;
  sceneMark?: string;
  sceneAction?: 'none' | typeof sceneActions[number];
  sceneChange?: string;
};

export type DialoguePlan = {
  version: 1;
  beats: DialogueBeat[];
  continuation: DialogueContinuation;
};

export const sceneActions = ['approach', 'retreat', 'leanIn', 'peek', 'kiss'] as const;
export type SceneCapabilities = { marks?: string[]; choices?: string[]; actions?: readonly string[] };
export const planInstruction = '自然回复通常用一条消息。需要追问、补充或演出时可用 plan，最多4个节拍。示例 ' +
  '{"version":1,"continuation":"await-user","beats":[{"kind":"message","text":"等一下。"},{"kind":"message","text":"我也去！","pauseMs":600}]}。' +
  '按顺序拼接所有节拍台词必须与完整正文逐字相同。message 写台词，action 可单独演出，pause 只停顿。pauseMs 为前置等待 0–8000 毫秒，typingMs 为输入等待 0–12000 毫秒，默认均为0，interruptible 默认 true。通常 await-user，确有话题稍后补充时用 continue，结束时用 end。';

function duration(value: unknown, max: number) {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) throw Error('对话节拍时间无效');
  return value;
}

export function sceneCue(value: Record<string, unknown>, options: SceneCapabilities): Partial<DialogueBeat> {
  const cue: Partial<DialogueBeat> = {};
  if (typeof value.sceneMark === 'string' && options.marks?.includes(value.sceneMark)) cue.sceneMark = value.sceneMark;
  if (typeof value.sceneChange === 'string' && options.choices?.includes(value.sceneChange)) return { sceneChange: value.sceneChange };
  const action = sceneActions.find(id => id === value.sceneAction && options.actions?.includes(id));
  if (action) cue.sceneAction = action;
  return cue;
}

export function decodeDialoguePlan(value: unknown, options: SceneCapabilities = {}): DialoguePlan {
  const row = value as Record<string, unknown>;
  if (!row || row.version !== 1 || !Array.isArray(row.beats) || !row.beats.length || row.beats.length > 4)
    throw Error('对话节拍计划格式无效');
  const continuation = row.continuation;
  if (continuation !== 'await-user' && continuation !== 'continue' && continuation !== 'end') throw Error('对话后续状态无效');
  const beats = row.beats.map((item): DialogueBeat => {
    if (!item || typeof item !== 'object' || !['message','action','pause'].includes(item.kind)) throw Error('对话节拍类型无效');
    const text = item.text ?? '';
    if (typeof text !== 'string' || text.length > 12000 || ((item.kind === 'message' || text) && !text.trim())) throw Error('对话节拍正文无效');
    const pauseMs = duration(item.pauseMs, 8000);
    const typingMs = duration(item.typingMs, 12000);
    if (item.interruptible !== undefined && typeof item.interruptible !== 'boolean') throw Error('对话打断设置无效');
    const cue = sceneCue(item, options);
    if (item.sceneMark && !cue.sceneMark || item.sceneChange && !cue.sceneChange || item.sceneAction && item.sceneAction !== 'none' && !cue.sceneAction)
      throw Error('当前场景无法执行该动作');
    if (item.kind === 'pause' && (text || Object.keys(cue).length)) throw Error('等待节拍内容无效');
    if (item.kind === 'action' && !text.trim() && !Object.keys(cue).length) throw Error('对话动作节拍为空');
    return { kind: item.kind, ...cue, ...(text ? { text } : {}), pauseMs, typingMs, interruptible: item.interruptible !== false };
  });
  if (beats.some(beat => beat.sceneChange) && (beats.filter(beat => beat.sceneChange).length > 1 || beats.some(beat => beat.sceneMark || beat.sceneAction)))
    throw Error('换景需要单独执行');
  if (!beats.some(beat => beat.text?.trim())) throw Error('对话计划缺少台词');
  return { version: 1, beats, continuation };
}

// Only use boundaries inside the reviewed reply. Truncation and local rewrites keep one complete message.
export function matchingPlan(value: unknown, text: string, options: SceneCapabilities) {
  if (!value) return;
  try {
    const plan = decodeDialoguePlan(value, options);
    if (plan.beats.map(beat => beat.text || '').join('') === text) return plan;
  } catch { /* The validated dialogue is still playable on its own. */ }
}
