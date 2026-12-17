export const actors = ['character', 'user', 'other', 'unclear'];
export const modes = ['action', 'request', 'noncurrent', 'unclear'];
export const operations = ['change', 'remove-upper', 'restore-upper', 'remove-pants', 'restore-pants', 'none'];
export type AppearanceMeaning = {
  actor: string;
  mode: string;
  operation: string;
};

type Appearance = {
  meaning?: AppearanceMeaning;
  basis?: string;
  wear?: string;
  steps?: Appearance[];
};
export function normalize(value: Appearance) {
  const meaning = value.meaning;
  if (meaning === undefined) return value;
  if (
    !meaning ||
    typeof meaning !== 'object' ||
    Array.isArray(meaning) ||
    !actors.includes(meaning.actor) ||
    !modes.includes(meaning.mode) ||
    !operations.includes(meaning.operation)
  )
    throw Error('invalid-appearance-meaning');
  const result = { ...value, meaning: { actor: meaning.actor, mode: meaning.mode, operation: meaning.operation } };
  const active =
    meaning.actor === 'character' && ['action', 'request'].includes(meaning.mode) && meaning.operation !== 'none';
  result.basis = active ? (meaning.mode === 'action' ? 'action' : 'instruction') : 'noncurrent';
  if (active && ['remove-upper', 'restore-upper'].includes(meaning.operation)) {
    const wear = meaning.operation === 'remove-upper' ? 'shirtless' : 'full';
    if (result.wear !== undefined && result.wear !== wear) throw Error('conflicting-appearance-meaning');
    result.wear = wear;
  }
  return result;
}
export function reconcile(value: Appearance, intent: string): Appearance {
  if (!value || !['decline', 'defer'].includes(intent)) return value;
  if (value.meaning?.mode === 'request')
    return { ...value, basis: 'noncurrent', meaning: { ...value.meaning, mode: 'noncurrent' } };
  return value.steps ? { ...value, steps: value.steps.map((step) => reconcile(step, intent)) } : value;
}
export const instruction =
  '自然说法先理解再映射：单步appearance及steps每项附meaning:{"actor":"character","mode":"request","operation":"remove-upper"}。actor仅character(当前角色/指向当前角色的他或你)、user(玩家自己)、other、unclear；mode仅action(本轮已做或正在做)、request(本轮明确请求且你接受)、noncurrent(否定/引用/回忆/假设/未来)、unclear。operation仅remove-upper/restore-upper/remove-pants/restore-pants/change(其他可用子状态变化)/none。拒绝或暂缓的请求保持null，不输出已接受动作。例：“把外套脱了吧”“上面那件先拿掉”→remove-upper、wear=shirtless，保留服饰类别和裤装；“给他披回去”在最近明确指上衣时→restore-upper；“拉链帮我合好”明确指当前角色裤链时→change、opening=closed；“明天再脱”“别脱”“我把自己的衣服脱了”保持。省略说法只在最近对话有唯一对象时解析，否则unclear并保持，不能从历史重放旧动作。裤子脱除/穿回必须标记remove-pants/restore-pants；穿回裤子由本地恢复已记录的原裤装，保持脱上衣状态，来源未知时请玩家在外观中选择衣装。已经脱上衣时，继续脱裤子用remove-pants，由本地匹配内裤搭配；不填写其他衣装或自行改变姿态、地点和身体反应。仍穿上衣或无兼容素材时保持。多个当下动作按顺序放steps，各步独立填写meaning和目标；否定仅约束对应动作。只改明确涉及的属性，身体反应、湿汗、开合、配件与事件阶段分别匹配当前完整候选，不因一个属性变化丢弃其余属性。保持时无需meaning，不输出解释。';
