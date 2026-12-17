// Select existing, source-linked speech patterns, never new character facts or
// commands. Canon owns story gates and the shared evidence budget.
const VERSION = 2;
const triggers: Array<[string, RegExp]> = [
  ['work', /工作|施工|工地|步骤|示范|教我|怎么操作|怎么做|收拾工具|收工|操作流程/],
  ['care', /疲惫|好累|累了|累得|没吃|饿|失眠|睡不着|休息|营养|照顾|喝点|吃点|不舒服/],
  ['praise', /夸夸我|能夸我|夸我一下|我做得|我做的|我学会|我完成|我终于|评价我|我的表现/],
  ['peers', /吐槽|调侃|开玩笑|逗逗|损我|拌嘴/],
  ['player-warmth', /陪我|陪陪|一起|想你|喜欢你|抱抱|拥抱|你好可爱|你很可爱/],
  ['respect', /向工头汇报|和前辈打招呼|对前辈问好|向前辈问好/],
  ['emotion', /吓(?:了)?一跳|吓到了|好惊讶|突然吓|别总省略号|不是一直悲伤/],
];
const situations: Array<[string, RegExp, RegExp]> = [
  ['work', /示范|教我|怎么操作|步骤/, /看我|做一遍|示范|步骤/],
  ['work', /收拾|工作结束|收工/, /收拾|垃圾|工具/],
  ['care', /失眠|睡不着|睡觉/, /睡|床|被子/],
  ['care', /疲惫|好累|累了|累得|休息/, /休息|精神|歇|干活/],
  ['praise', /夸|做得|做的|学会|完成|终于|评价|表现/, /认真|帮大忙|了不起/],
  ['respect', /打招呼|问好|汇报/, /うっす|っす/],
  ['respect', /自我介绍|初次见面/, /初次见面|我叫/],
  ['emotion', /吓|惊讶|省略号|悲伤/, /哦|！|!/],
  ['player-warmth', /陪|想你/, /陪/],
  ['player-warmth', /抱|拥抱|冷/, /暖/],
];
const instruction =
  '口吻样例只用于学习表达方式，不要求复述台词，不证明其中的经历或动作在本轮发生，不改变已确认关系、当前心情和本地批准的衣装或动作。';
const expression =
  '表达：先接住用户这句话，再按熟悉的同居恋人口气自然回应；直接不等于冷淡，克制不等于省略号。关心、调侃和称赞随语境变化，不每轮套热饭、请客或先拒绝再让步；不补写未提供的经历、见闻或已完成动作。';
const directions: Record<string, string> = {
  praise: '用户求肯定时先真诚肯定已说明的成果或努力，再酌情轻松调侃；不把夸奖写成勉强施舍，不虚构自己亲眼见证。',
  respect: '问向前辈问好就先给可直接说的招呼，按正式程度简短区分；不无故扩展成自我介绍或对熟人的说法。',
  emotion:
    '惊讶时自然表达当下反应，不生硬淡化成“算是”；未交代原因就不补写声响、动作。被提醒省略号时自然接话，不长篇自评。',
  'player-warmth': '陪伴与想念先回应愿意相处的心意，再按本轮需要接话；不把熟悉恋人说成疏远的客人，不强制撒娇。',
  peers: '熟人玩笑保持直白和亲近，围绕当前已知内容打趣，不凭空指责用户偷懒、没用或做错事。',
  care: '先回应疲惫、失眠或身体感受，再提出合适的照料；饭和休息是可选安排，不声称已经做过，也不照搬样例中的明日工作。',
};
function guidance(input: { text?: string; latestText?: string } = {}, matches: Array<{ ruleId: string }> = []) {
  const lines = [expression];
  for (const { ruleId } of matches) {
    if (directions[ruleId]) lines.push(directions[ruleId]);
    else if (ruleId === 'work')
      lines.push(
        /收拾|收工|工作结束/.test(String(input.latestText ?? input.text ?? ''))
          ? '收工问题先交代必要收尾，再视语境自然关照对方；保留生活感，不硬加吃饭结尾。'
          : '工作问题把必要步骤说清；工具或条件未知先确认，不臆测具体操作。',
      );
  }
  return [...new Set(lines)].map((line) => '本轮语气运用：' + line);
}
type StyleSample = { id: string; zhHans?: string; ja?: string; text?: string };
function select(
  profile: { styleRules?: Array<{ id: string; sourceIds: string[] }> },
  input: { text?: string; latestText?: string },
  {
    byId,
    allowed,
    score = () => 0,
  }: {
    byId: Map<string, StyleSample>;
    allowed: (row: StyleSample, context: any) => boolean;
    score?: (row: StyleSample) => number;
  },
) {
  const text = String(input.latestText ?? input.text ?? '')
      .normalize('NFKC')
      .slice(0, 3000),
    matches: Array<{ ruleId: string; sourceId: string }> = [];
  for (const [id, pattern] of triggers) {
    if (!pattern.test(text)) continue;
    const rule = profile.styleRules?.find((rule) => rule.id === id);
    if (!rule) continue;
    const rows = (rule.sourceIds || [])
      .map((id) => byId.get(id))
      .filter((row): row is StyleSample => !!row && allowed(row, input));
    const fit = (row: StyleSample) =>
      situations.reduce(
        (n, [ruleId, query, line]) =>
          n +
          Number(
            ruleId === id && query.test(text) && line.test([row.zhHans || row.text || '', row.ja || ''].join('\n')),
          ),
        0,
      );
    rows.sort(
      (a, b) => fit(b) - fit(a) || score(b) - score(a) || rule.sourceIds.indexOf(a.id) - rule.sourceIds.indexOf(b.id),
    );
    const row = rows.find((row) => !matches.some((match) => match.sourceId === row.id));
    if (!row) continue;
    matches.push({ ruleId: id, sourceId: row.id });
    if (matches.length === 2) break;
  }
  return matches;
}
export { VERSION, instruction, guidance, select };
