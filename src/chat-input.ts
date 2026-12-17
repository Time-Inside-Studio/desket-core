const limit = 2000;
const instruction = '用户输入分为对话和实际行动。对话是说出口的话，请求不等于已经执行；实际行动描述当前发生的行动，不是请示例角色决定是否答应的请求。区分行动造成的外观变化和角色的情绪、同意及身体反应，不能仅因拒绝语气抹掉已经发生的行动，也不能由行动自动推定兴奋。否定、回忆、引用、假设、未来计划仍不是当前事实；没有描述的后续行动不要补写。外观只执行本地批准且有兼容素材的变化。';

function normalize(value: unknown) {
  if (typeof value === 'string') {
    if (!value.trim() || value.length > limit) throw Error('请输入 1–2000 字的消息。');
    return { text: value.trim(), dialogue: value.trim(), action: '', structured: false };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('对话与动作格式无效。');
  const input = value as { dialogue?: unknown; action?: unknown };
  if (typeof input.dialogue !== 'string' || typeof input.action !== 'string') throw Error('对话与动作格式无效。');
  const dialogue = input.dialogue.trim(), action = input.action.trim();
  if (!dialogue && !action) throw Error('请填写对话或实际行动。');
  const text = action ? '【实际行动】\n' + action + (dialogue ? '\n\n【对话】\n' + dialogue : '') : dialogue;
  if (input.dialogue.length > limit || input.action.length > limit || text.length > limit)
    throw Error('对话和动作合计请控制在 2000 字以内（含标记）。');
  return { text, dialogue, action, structured: !!action };
}

export { limit, instruction, normalize };
