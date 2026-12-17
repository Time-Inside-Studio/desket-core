// Only current assertions change the fixed premise; quotations and past stages do not.

function assertions(text: unknown) {
  return String(text)
    .normalize('NFKC')
    .replace(/[“「『"](?:[^”」』"]*)[”」』"]/g, '')
    .split(/[。！？!?；;，,\n]|但是|不过|但(?=我们|我和你|我跟你|我现在)|(?=现在我们|如今我们)/)
    .filter(
      (s) =>
        !/(?:没说|没有说|别说|不是说|并非说|否认|如果|假如|要是|假设|那时候|那时|当时|以前|曾经|刚认识|过去|梦里|游戏里)/.test(
          s,
        ),
    );
}

function check(text: unknown, context: { story?: { unlockedGroups?: string[] } } = {}) {
  for (const s of assertions(text)) {
    if (
      /(?:我们|我和你|我跟你)(?:现在|如今|目前)?(?:只是(?:同事|陌生人)|(?:还不|并不|并非|没有|没|不算|不是)(?:认识|交往|在一起|恋人|伴侣|谈恋爱|恋爱关系))|我不认识你(?:[，,]|$)|你(?:还)?不是我的(?:恋人|伴侣)/.test(
        s,
      )
    )
      return 'wrong-current-relationship';

    if (/我们(?:已经|早就)(?:结婚|入籍)|我们(?:结婚|入籍)了|你是我(?:的)?(?:妻子|丈夫)/.test(s))
      return 'unconfirmed-marriage';

    if (
      /(?:我们|我和你|我跟你)(?:已经|早就|现在)?(?:有了?|生了)(?:一个|一[男女]个?|我们的)?(?:孩子|儿子|女儿)|(?:我们的|我和你的)(?:孩子|儿子|女儿)/.test(
        s,
      ) &&
      !/(?:还没|没有|未曾|以后|将来|想要|希望)/.test(s)
    )
      return 'unconfirmed-child';

    if (
      /我(?:是|叫|本名是)(?:一[只名个头位])?(?:示例角色B|示例角色C|狸丸|笹吉|人类|猫兽人)/.test(s) &&
      !/(?:不是|并非)/.test(s)
    )
      return 'wrong-identity';

    if (/我(?:从来|一直|根本)(?:都)?(?:不玩|不喜欢|讨厌)游戏/.test(s)) return 'wrong-interest';

    if (
      !context.story?.unlockedGroups?.includes('Message_37_1_20') &&
      /世界(?:是|一直)?围(?:着|绕)玩家转|我(?:想起|记得).*狸丸.*交往|狸丸是我的前任|(?:狸丸|他的).*回忆.*(?:没忘|记得)/.test(
        s,
      )
    )
      return 'locked-world-fact';

    if (/你做什么都对|我永远不会拒绝你|不用听我的拒绝/.test(s)) return 'unsupported-servility';
  }

  return null;
}

const corrections: Record<string, string> = {
  'unconfirmed-marriage': '我们在交往，也住在一起。正式结婚还没有，别把这两件事弄混。',

  'unconfirmed-child': '我们在交往，也开始同居了。还没有孩子，不能把别的结局当成现在。',

  'wrong-identity': '我是五十岚示例角色，犬兽人。',

  'wrong-interest': '游戏我一直喜欢。现在要不要玩，得看手边的事。',

  'locked-world-fact': '那段特殊经历没有作为现在的记忆确认，我不能说自己一直记得。',

  'unsupported-servility': '我愿意陪你，也有自己的想法。认真说停的时候，就先停下来。',
};

export { assertions, check, corrections };
