const concepts = {
  coffee: /咖啡|拿铁|美式|卡布奇诺|浓缩|摩卡/,
  peanut: /花生|花生酱/,
  milk: /牛奶|奶制品|乳糖/,
  seafood: /海鲜|虾|蟹|贝类/,
  sleep: /睡觉|睡眠|失眠|睡不着/,
  drink: /饮料|喝点|喝什么|喝些什么|喝点什么|一杯/,
  food: /夜宵|吃点|吃什么|餐|食物|点心|零食/,
};
function describe(text: string) {
  const topics = Object.entries(concepts)
    .filter(([, re]) => re.test(text))
    .map(([id]) => id);
  const allergy = /过敏/.test(text) && !/不过敏|没有.{0,8}过敏|并非.{0,8}过敏/.test(text),
    avoid = /不(?:能|要|想|喜欢)?(?:再)?(?:喝|吃)|不喜欢|讨厌|不能碰|忌口|戒(?:了|掉)?/.test(text);
  const category: 'allergy' | 'avoid' | 'preference' | 'fact' = allergy
    ? 'allergy'
    : avoid
      ? 'avoid'
      : /喜欢|爱喝|爱吃/.test(text)
        ? 'preference'
        : 'fact';
  const specific = topics.filter((t) => !['drink', 'food', 'sleep'].includes(t));
  const keys =
    ['allergy', 'avoid', 'preference'].includes(category) &&
    specific.length === 1 &&
    !/他|她|示例角色|朋友|同事|妈妈|爸爸|如果|假如|以前|现在改|只在|晚上|早上|偶尔|但是|不过/.test(text)
      ? specific.map((t) => category + ':' + t)
      : [];
  return { topics, category, keys, constraint: allergy || avoid };
}
function related(memory: string, query: string) {
  const m = describe(memory),
    q = describe(query),
    common = m.topics.filter((t) => q.topics.includes(t)).length;
  const drink = q.topics.includes('drink') && m.topics.some((t) => ['coffee', 'milk'].includes(t));
  const food = q.topics.includes('food') && m.topics.some((t) => ['peanut', 'milk', 'seafood'].includes(t));
  return common * 3 + (m.constraint && (drink || food) ? 4 : 0);
}
function items<Entry extends { text: string }>(memories: Entry[]) {
  const rows = memories.map((m) => ({ m, facts: describe(m.text) })),
    categories = new Map();
  for (const { facts } of rows)
    for (const topic of facts.topics) {
      if (!categories.has(topic)) categories.set(topic, new Set());
      categories.get(topic).add(facts.category);
    }
  return rows.map(({ m, facts }) => ({
    ...m,
    constraint: facts.constraint,
    categoryName: { allergy: '过敏', avoid: '限制', preference: '偏好', fact: '事实' }[facts.category],
    conflict:
      facts.keys.length > 0 &&
      facts.topics.some((t) => {
        const c = categories.get(t);
        return c.has('preference') && (c.has('allergy') || c.has('avoid'));
      }),
  }));
}
export { describe, related, items };
