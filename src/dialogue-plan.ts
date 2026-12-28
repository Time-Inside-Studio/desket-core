import { packetTagPattern } from './dialogue-packet';

export type DialogueBeatKind = 'message' | 'action' | 'pause';
export const continuations = ['await-user', 'continue', 'end', 'check-in-30m', 'check-in-1h', 'check-in-3h'] as const;
export type DialogueContinuation = typeof continuations[number];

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
export const planInstruction = '用户连发或插话时，把相邻消息合起来理解，按最新更正自然接话，不复述已经说过的内容。依据角色性格、情绪和用户意图决定消息条数，简短回应通常一条。需要追问、补充或演出时可用 plan，最多4个节拍。示例 ' +
  '{"version":1,"continuation":"await-user","beats":[{"kind":"message","text":"等一下。"},{"kind":"message","text":"我也去！","pauseMs":600}]}。' +
  'beats 的 text 只写纯台词，使用 HEAD/BODY 格式时，表情和动作标记如 [m:neutral] 仅放在 BODY。按顺序拼接所有节拍台词必须与去掉标记的正文逐字相同。message 写台词，action 可单独演出，pause 只停顿。pauseMs 为前置等待 0–8000 毫秒，typingMs 为输入等待 0–12000 毫秒，默认均为0，interruptible 默认 true。' +
  'plan.continuation 是唯一的后续安排字段，以下六个值选一个。普通回复填 await-user，用户希望独处、明确告别或谢绝打扰填 end。' +
  '用户明确请求过一段时间再联系，或有值得牵挂且尚未解决的具体事情时，即使现在只回一句也要输出 plan。依据用户约定、角色关系、担心程度和预计耗时选择：十几秒后补充填 continue，半小时后填 check-in-30m，一小时后填 check-in-1h，三小时后填 check-in-3h。' +
  'beats 只写现在要说的话。用户持续未回复时，系统会在约定时间重新询问你，届时再说后续内容。示例：用户想休息一小时后再联系，plan 为 ' +
  '{"version":1,"continuation":"check-in-1h","beats":[{"kind":"message","text":"好，你先休息。"}]}。';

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
  let continuation = row.continuation as DialogueContinuation;
  if (!continuations.includes(continuation)) throw Error('对话后续状态无效');
  // Some packet responses put the check-in interval beside the default continuation.
  if (continuation === 'await-user' || continuation === 'continue') {
    const checkIn = continuations.find(value => value.startsWith('check-in-') && value === row.checkIn);
    if (checkIn) continuation = checkIn;
  }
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
    const matches = (beats: DialogueBeat[]) => {
      const lines = beats.filter(beat => beat.text).map(beat => beat.text);
      // A packet may separate entire messages with a line break in BODY.
      return lines.join('') === text || lines.join('\n') === text;
    };
    if (matches(plan.beats)) return plan;
    // Some models copy inline BODY markers into the plan. Revalidate every cleaned beat.
    const tags = packetTagPattern();
    const beats = plan.beats.map(beat => beat.text ? { ...beat, text: beat.text.replace(tags, '') } : beat);
    if (matches(beats)) return decodeDialoguePlan({ ...plan, beats }, options);
  } catch { /* The validated dialogue is still playable on its own. */ }
}
