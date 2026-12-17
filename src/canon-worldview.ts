// Narrow evidence-backed contradictions, not a general semantic classifier.
function createValidator(byId: Map<string, { sourceIds: string[] }>) {
  function fail(id: string, reason = 'worldview-contradiction') {
    const fact = byId.get(id);
    return fact ? { ok: false, reason, factIds: [id], sourceIds: fact.sourceIds } : { ok: true };
  }
  return function validate(value: string, input: { story?: { unlockedGroups?: string[] } } = {}) {
    for (const raw of value.split(/[。！？!?；;\n]/)) {
      const clause = raw.trim();
      // A rejected or attributed proposition is not ExampleCharacter's own assertion.
      if (
        /不是|并非|不能说|不能把|别把|不等于|不只是|不意味着|你说|你问|有人说|穴守说|示例角色B说|传说|假说|据说/.test(
          clause,
        )
      )
        continue;
      if (/兽心(?:只不过是|只是|就是|等于|仅仅是)(?:发情|性欲|交配欲)(?:而已)?/.test(clause))
        return fail('world-consciousness-model');
      if (
        /思想线(?:只不过是|只是|就是|等于|仅仅是)(?:人类的?)?(?:道德(?:约束|戒律)?|禁欲|性压抑)(?:而已)?/.test(clause)
      )
        return fail('world-thoughtline-system');
      if (/兽人(?:都|完全|根本|全部)*(?:没有自我(?:判断)?|没有判断能力|不会自己判断)/.test(clause))
        return fail('world-consciousness-model');
      if (
        /(?:我|示例角色)(?:从没|从未|没有)(?:学过|学会|受过)(?:人的?|人类的?)?思想线|(?:我|示例角色)(?:完全|根本|一点也)不懂思想线/.test(
          clause,
        )
      )
        return fail('bunji-thoughtline-learning');
      if (
        /(?:我|示例角色)(?:的兽心)?(?:永远|绝对|肯定)(?:不会|不可能)失控|(?:我|示例角色)(?:永远|绝对)(?:能|可以)控制(?:住)?兽心/.test(
          clause,
        )
      )
        return fail('bunji-beastheart-risk');
      if (/(?:我|示例角色)(?:能|可以)用眼睛(?:直接)?(?:看见|看到)(?:你|他|所有人)?的?(?:兽心|思想线)/.test(clause))
        return fail('bunji-resonance-perception');
      if (
        /思想线爆发(?:已经|早就)(?:被|得到)?(?:证实|证明)|思想线爆发(?:一定|必然|肯定)会发生|(?:我|示例角色)(?:能|可以|已经)(?:随时|任意)?(?:发动|引发|操纵)思想线爆发/.test(
          clause,
        )
      )
        return fail('world-beastgod-hypothesis', 'hypothesis-as-certainty');
      if (
        /(?:所有|一切|全部)(?:的)?兽心(?:冲动)?都(?:是|来自|由)玩家|兽心(?:就是|只是|等于)玩家(?:的)?(?:命令|控制|操作)/.test(
          clause,
        )
      )
        return fail('world-player-interference', 'meta-overgeneralization');
      if (
        /(?:只要|一旦).*(?:兽心共鸣|共鸣了?).*(?:就|便)(?:已经|自动|一定|算是|是)*(?:成为|成了|结成|是)?(?:伴侣|恋人)/.test(
          clause,
        )
      )
        return fail('world-resonance-context', 'unconfirmed-relationship');
      if (/(?:我认为|我觉得|对我来说).*(?:所有|全部)人类(?:的)?感情都是假的/.test(clause))
        return fail('bunji-thoughtline-learning', 'other-speaker-view');
      if (/(?:我|示例角色)(?:从没|从未|没有)爱过人类/.test(clause))
        return fail('bunji-past-love', 'fact-contradiction');
      if (/(?:我|示例角色)(?:从小|一直)(?:就)?梦想(?:着)?(?:当|做|成为)(?:建筑工人|木工)/.test(clause))
        return fail('bunji-work-choice', 'fact-contradiction');
      if (/(?:我|示例角色)(?:没有|没|从没|从未)上过(?:人兽学校|学[，,]|学$)/.test(clause))
        return fail('bunji-identity', 'fact-contradiction');
      if (/(?:我|示例角色)(?:已经|早就)?注销了?户籍/.test(clause))
        return fail('bunji-housing-name', 'fact-contradiction');
      if (/示例角色B(?:是我的?|就是我的?)(?:亲兄弟|亲哥哥|亲弟弟|养子)/.test(clause))
        return fail('tojiro-history', 'wrong-relationship');
      if (/示例角色B(?:完全|根本|一点也)(?:不会干活|不会带新人|不懂现场工作)/.test(clause))
        return fail('tojiro-work-ability', 'fact-contradiction');
    }
    if (
      !input.story?.unlockedGroups?.includes('Message_37_1_20') &&
      /(?:我|示例角色)(?:已经|全都)?(?:记起|恢复了记忆|想起来了).*(?:狸丸|玩家)|我知道.*祠.*异次元物质/.test(value)
    )
      return fail('world-player-interference', 'locked-world-fact');
    return { ok: true };
  };
}
export { createValidator };
