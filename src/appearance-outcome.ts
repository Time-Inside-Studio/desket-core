export type AppearanceOutcome = { status?: string; recognized?: boolean; reason?: string };

const messages: Record<string, string> = {
  'unsupported-accessory': '所选配件与目标衣装或姿态不兼容，画面保持原样。',
  'unsupported-shoes': '当前搭配没有所选鞋款的素材，画面保持原样。',
  'unknown-or-restricted-substate': '指定搭配未声明或需要开启私人素材，画面保持原样。',
  'pants-source-unknown': '没有记录原先的裤装，请在“外观与锁定”的衣服选项中选择工作服或私服，画面暂时保持原样。',
  'too-many-actions': '这次外观动作超过 16 步，尚未执行，请分开发送。',
  'unsupported-clothing':
    '当前搭配没有单独脱下或穿回裤子的兼容素材，画面保持原样；已脱上衣时继续脱裤子可切换到兼容的内裤搭配。',
  'locked-body': '身体状态已锁定，画面保持原样；在外观中取消“锁定身体”后可随聊天变化。',
  'locked-outfit': '衣服已锁定，画面保持原样；在外观中取消“锁定衣服”后可随聊天换装。',
  'locked-pose': '姿态已锁定，画面保持原样；在外观中取消“锁定姿态”后可随聊天变化。',
  'locked-location': '地点已锁定，场景保持原样；在外观中取消“锁定地点”后可随聊天变化。',
  'automatic-disabled': '自动外观变化已关闭，画面保持原样。',
  'custom-artwork': '当前使用自定义外观，未切换原作子状态。',
  'missing-compatible-recipe': '当前衣服、姿态和身体状态没有兼容搭配，画面保持原样。',
  'unsupported-pose': '目标衣装没有当前姿态的素材，画面保持原样。',
  'unknown-substate': '没有找到指定的子状态，画面保持原样。',
  restricted: '目标搭配需要启用私人素材，画面保持原样。',
  'conflicting-traits': '本次外观指令互相冲突，画面保持原样。',
  'asset-load-failed': '目标搭配未能完整加载，画面保持原样。',
  'missing-asset': '目标搭配缺少素材文件，画面保持原样。',
  'missing-asset-project': '目标搭配不完整，画面保持原样。',
  'incomplete-project': '目标搭配不完整，画面保持原样。',
  'unknown-wardrobe': '没有找到这件衣装，画面保持原样。',
  'multiple-wardrobe': '一次只处理一项换衣请求，请分开发送。',
  'wardrobe-unconfirmed': '这次没有确认换装，画面保持原样。',
  'planner-failed': '本次外观判断未完成，画面保持原样；没有自动重试。',
};
export function notice(outcome?: AppearanceOutcome | null) {
  if (!outcome || outcome.status !== 'held' || !outcome.recognized) return '';
  return '[外观提示] ' + (messages[outcome.reason ?? ''] || '本次外观变化未执行，画面保持原样。');
}
// A failed, recognized action cannot be published as if its visual change succeeded.
export function failureReply(outcome?: AppearanceOutcome | null) {
  if (!outcome?.recognized || outcome.status !== 'held') return null;
  return outcome.reason === 'unsupported-clothing'
    ? '衣服先保持这样，这一步还没完成。'
    : '先保持现在这样，这一步还没完成。';
}
