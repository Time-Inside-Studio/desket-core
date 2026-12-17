import { copy } from './snapshot-value';
type TouchServices = {
  pack: { manifest: { name?: string; identity: { actor: string } }; read(key: 'relationship'): Record<string, string> };
  interaction: { canonicalPart(part: string): string; labels: Record<string, string> };
};
export function createTouchDialogue({ pack, interaction }: TouchServices) {
  if (
    !pack ||
    typeof pack.read !== 'function' ||
    !interaction ||
    typeof interaction.canonicalPart !== 'function' ||
    !interaction.labels
  )
    throw new TypeError('触摸提示缺少显式角色服务');
  const Relationship = copy(pack.read('relationship')),
    labels = copy(interaction.labels);
  const name = pack.manifest.name || pack.manifest.identity.actor,
    canonicalPart = (part: string) => interaction.canonicalPart(part);
  function canonicalTouch(part: string) {
    const canonical = canonicalPart(part);
    if (!Object.hasOwn(labels, canonical)) throw new Error('未知点击部位');
    return canonical;
  }

  function buildPrompt({
    part,
    pose,
    outfit,
    helmet,
    count,
    scene,
    fallback,
  }: {
    part: string;
    pose?: string;
    outfit?: string;
    helmet?: boolean;
    count?: number;
    scene?: string;
    fallback?: string;
  }) {
    const canonical = canonicalTouch(part),
      label = labels[canonical];
    return `[触摸互动]\n部位：${label}（${canonical}）\n关系：${Relationship.label}\n关系语气要求：${Relationship.instruction}\n${Relationship.sceneInstruction}\n姿态：${pose || 'standing'}；衣装：${outfit || 'work'}；安全帽：${helmet ? '戴着' : '未戴'}\n本次连续触摸次数：${Math.max(1, Number(count) || 1)}（次数不代表许可、剧情解锁或必须让步，也不单凭次数升级成认真制止）\n场景：${scene || '桌面陪伴'}\n本地回退回应：${String(fallback || '').slice(0, 240)}\n请输出${name}当前一轮完整回应，可以有简短的两层意思或态度转折，不因第一句的反问、抱怨或推辞而截掉后半句。也可直接答应、关心或表达在意，不强制每次先拒绝再妥协。只输出角色台词，不要标签、心理旁白、分析、JSON或额外解释；只校验是否符合原作人设、关系、剧情和世界观。`;
  }

  function normalizeResponse(content: unknown, maxLength = 2000) {
    if (typeof content !== 'string' || !content.trim()) throw new Error('接口没有返回有效的触摸回应。');
    return content.trim().slice(0, Math.max(1, Math.min(2000, Number(maxLength) || 2000)));
  }

  return {
    get labels() {
      return { ...labels };
    },
    canonicalTouch,
    buildPrompt,
    normalizeResponse,
  };
}
