export type Profile = { eyes: string; mouth: string; blush?: boolean; blushVariant?: string };
export const profiles: Record<string, Profile> = {
  neutral: { eyes: 'neutral', mouth: 'neutral' },
  amused: { eyes: 'happy', mouth: 'happy' },
  puzzled: { eyes: 'puzzled', mouth: 'neutral' },
  surprised: { eyes: 'surprised', mouth: 'surprised' },
  shy: { eyes: 'shy', mouth: 'neutral', blush: true },
  displeased: { eyes: 'stern', mouth: 'stern' },
  tired: { eyes: 'tired', mouth: 'sad' },
  concern: { eyes: 'sad', mouth: 'neutral' },
  sleep: { eyes: 'sleep', mouth: 'neutral' },
  wry: { eyes: 'wry', mouth: 'neutral' },
  awkward: { eyes: 'awkward', mouth: 'surprised' },
  comic: { eyes: 'comic', mouth: 'happy' },
  comicCry: { eyes: 'comicCry', mouth: 'sad' },
  angry: { eyes: 'angry', mouth: 'stern' },
  crying: { eyes: 'crying', mouth: 'sad' },
  lookingUp: { eyes: 'up', mouth: 'neutral' },
  lookingDown: { eyes: 'down', mouth: 'neutral' },
  lookingLeft: { eyes: 'look-left', mouth: 'neutral' },
  lookingRight: { eyes: 'look-right', mouth: 'neutral' },
  staring: { eyes: 'staring', mouth: 'neutral' },
  relieved: { eyes: 'relieved', mouth: 'relieved' },
  breathless: { eyes: 'tired', mouth: 'breathless' },
  flushed: { eyes: 'shy', mouth: 'neutral', blush: true, blushVariant: '脸红' },
};
export const names: Record<string, string> = {
  neutral: '平静',
  amused: '开心微笑',
  puzzled: '疑惑',
  surprised: '惊讶',
  shy: '害羞',
  displeased: '不悦',
  tired: '疲惫',
  concern: '关心',
  wry: '苦笑',
  awkward: '为难',
  comic: '搞笑笑脸',
  comicCry: '玩笑式委屈',
  angry: '生气',
  crying: '难过落泪',
  lookingUp: '抬眼思考',
  lookingDown: '低头思索',
  lookingLeft: '看向左侧',
  lookingRight: '看向右侧',
  staring: '瞪视',
  relieved: '释然',
  breathless: '气喘',
  flushed: '脸红',
  sleep: '闭眼休息',
};
export const ruleVersion = '2026-11-12.1';
export const localRules: [string, string, RegExp][] = [
  ['boundary', 'displeased', /别(?:再)?(?:碰|敲|拉|摸|拍|闹|乱)|手(?:拿|放|松)开|停手|不准|不要再|放开|够了|到此为止/],
  [
    'care',
    'concern',
    /小心|别烫|别饿|你也吃|赶紧吃|站累|坐着|(?:地上|地板|路上|脚下).{0,3}滑|伤(?:到|着|在|口|势)|哪[儿里].{0,3}(?:疼|痛)|还有哪.{0,4}(?:疼|痛)|处理.{0,4}(?:伤|疼)|(?:疼|痛).{0,6}(?:处理|看看)|确认.{0,4}安全|你.{0,5}(?:安全|受伤)|别怕|不用慌/,
  ],
  ['awkward', 'awkward', /不知怎么说|有点尴尬|为难|这可难办|伤脑筋/],
  ['flushed', 'flushed', /(?:我(?:的)?脸|脸都|脸有点|脸也).{0,3}红了/],
  [
    'shy',
    'shy',
    /不是不高兴|并不讨厌|(?:别|不要)这么夸我|(?:怪|有点|真让人|让我)(?:挺)?不好意思|(?:我|被你夸得).{0,3}(?:害羞|不好意思)|^\s*不好意思(?:啊|呢|的|了|$)/,
  ],
  ['surprise', 'surprised', /吓(?:了我|了)?一跳|让我(?:吃惊|惊讶)|我(?:很|真|有点)?(?:吃惊|惊讶)|怎么突然/],
  ['self-tired', 'tired', /(?:我|真|有点|确实).{0,3}(?:累|困)|歇一下|歇会/],
  ['happy', 'amused', /谢了|好吃|不错|我也想你|我也喜欢你|能陪你|挺高兴|真高兴/],
  ['question', 'puzzled', /怎么了|干啥|有事[吗么]|什么|哪[儿里]|手(?:往|放)哪|干嘛|(?:没|不)(?:听懂|明白|理解)/],
];
function questionEvidence(clause: string) {
  const text = clause.replace(
    /(?:想|要|爱).{0,4}(什么|哪[儿里])就.{0,4}\1|(?:我)?(?:还|又)?能(?:跑|去|躲|逃)(?:到)?哪[儿里](?:去)?|有(?:什么|啥)(?:好|可)(?:笑|怕|担心|客气|谢|感谢|害羞|道歉)(?:的)?|(?:有)?什么大不了(?:的)?|(?:这|那)?算什么|(?:不管|无论)(?:是|的)?(?:什么|哪[儿里])|(?:什么|哪[儿里])(?:都|也)/g,
    '',
  );
  return /怎么了|干啥|干嘛|有事[吗么]|手(?:往|放)哪|(?:没|不)(?:听懂|明白|理解)|(?:是|说|指|叫|要|做|想|吃|喝|找|弄|看|玩|问|送|买|带|用|缺|发生了|有)什么|(?:去|在|到|从|往|放)哪[儿里]|^(?:什么|哪[儿里])/.test(
    text.trim(),
  );
}
export function evidence(text: string) {
  const clean = String(text || '').replace(/[“「『"‘].*?[”」』"’]/g, '');
  const subject = clean.replace(/(?:被你|你)(?:夸得|让我)/g, '我');
  for (const [id, emotion, pattern] of localRules) {
    for (const clause of clean.split(/[。！？!?；;，,\n]/)) {
      if (!pattern.test(clause)) continue;
      if (id === 'question' && !questionEvidence(clause)) continue;
      if (
        ['shy', 'flushed'].includes(emotion) &&
        /(?:你|他|她|它|朋友|小猫|小狗|宠物).{0,5}(?:害羞|不好意思|脸.{0,3}红)|(?:没有|并不|不会|没|不)(?:觉得|会|是|再)?(?:害羞|不好意思|脸红)|对不起|抱歉|迟到|借过|打扰|来晚|没听清|弄错/.test(
          subject,
        )
      )
        continue;
      return { rule: id, emotion };
    }
  }
  return null;
}
export function infer(text: string) {
  return evidence(text)?.emotion || 'neutral';
}
export const tails = ['calm', 'happy', 'concern', 'low', 'still'],
  sweats = ['none', 'face', 'activity'];
export type Span = { start: number; end: number; emotion: string; sweat: string; tail: string };
export type Boundaries = (text: string) => ReadonlySet<number>;
export function segments(text: string): Span[] {
  let offset = 0;
  return (String(text || '').match(/[^。！？!?\n]+[。！？!?\n]*|[。！？!?\n]+/g) || []).map((value) => {
    const start = offset;
    offset += value.length;
    const emotion = infer(value);
    return {
      start,
      end: offset,
      emotion,
      sweat: emotion === 'awkward' ? 'face' : 'none',
      tail:
        emotion === 'amused'
          ? 'happy'
          : emotion === 'concern'
            ? 'concern'
            : ['tired', 'displeased', 'comicCry'].includes(emotion)
              ? 'low'
              : 'calm',
    };
  });
}
export function validate(text: string, items: unknown, boundaries: Boundaries): Span[] {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('Invalid presentation segments');
  let cursor = 0;
  const allowed = boundaries(text);
  const checked = items.map((item) => {
    if (
      !item ||
      item.start !== cursor ||
      !Number.isInteger(item.end) ||
      item.end <= cursor ||
      item.end > text.length ||
      !allowed.has(item.start) ||
      !allowed.has(item.end) ||
      !Object.hasOwn(profiles, item.emotion) ||
      !sweats.includes(item.sweat) ||
      !tails.includes(item.tail)
    )
      throw new Error('Invalid presentation label or span');
    cursor = item.end;
    const { start, end, emotion, sweat, tail } = item;
    return { start, end, emotion, sweat, tail };
  });
  if (cursor !== text.length) throw new Error('Incomplete presentation');
  return checked;
}
