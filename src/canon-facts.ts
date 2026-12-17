import { createValidator } from './canon-worldview';
// Deterministic checks cover explicit claims only, not arbitrary semantic OOC.
const names: Record<string, string> = {
  bunji: '示例角色',
  tojiro: '示例角色B',
  kumade: '示例角色C',
  sasakichi: '笹吉',
  president: '社长',
  tanumaru: '狸丸',
  player: '主人公',
};
const worldviewTopics = new Set([
  'beastheart',
  'thoughtline',
  'resonance',
  'beastgod',
  'festival',
  'survival',
  'partner-canon',
  'metacanon',
]);
const topicPatterns = {
  fear: /雷|怕黑|害怕|恐惧/,
  'work-confidence': /晨会|朝礼|带班|接班|紧张|自信|鼓励/,
  food: /食物|吃肉|肉干|蔬菜|吃菜|吃鱼|鲑鱼|甜食|冰淇淋|馒头|寿喜烧/,
  cooking: /厨艺|做饭|做菜|蛋卷|粥|烤肉|病人餐/,
  ability: /游泳|读风|鹞鹰|嗅觉|鼻子|电脑权限/,
  'health-custom': /民俗|治愈|精液|传统疗法|医学/,
  'boundary-history': /强吻|越界|道歉|接吻.*拒绝|拒绝.*接吻/,
  'player-style': /嘴硬|心软|让步|妥协|亲近|冷淡|撒娇|对我|陪我|先拒绝|工作服|安全帽|普通接触/,
  'adult-venue-history': /风俗|風俗|性服务店|性服務店|成人服务店/,
  metacanon: /玩家.*(?:干涉|控制|兽心)|(?:恢复记忆|狸丸的秘密|后设|隐藏设定|U\.N\.K\.O)/i,
  'partner-canon': /(?:兽心|思想线).*(?:伴侣|结对|告白)|(?:伴侣|结对|告白).*(?:兽心|思想线)/,
  survival: /(?:兽心|思想线).*(?:子代|后代|生孩子|生出|存续|灭绝)|(?:子代|后代|存续|灭绝).*(?:兽心|思想线)/,
  festival: /兽神祭|祭典|供品|暗业|洞窟.*(?:结局|真相|人肉)/,
  beastgod: /兽神|思想线(?:爆发|破坏)|破坏思想线|思想線バースト/,
  resonance:
    /共鸣|共感|共情|兽味|(?:感知|看见|看到|形状|读心).*(?:兽心|思想线)|(?:兽心|思想线).*(?:形状|读心|看见|看到)/,
  beastheart: /兽心|獣心/,
  thoughtline: /思想线|思想線/,
  care: /照顾|关心|累|疲劳|休息|吃饭|牛丼|营养|被褥/,
  work: /模板|手艺|教徒弟|传承|退休|工资|薪水|建筑理想/,
  entry: /几岁.*(?:开始|入行|入职)|(?:多大|什么年纪).*(?:开始|入行)|(?:入行|入职|开始干).*(?:几岁|年龄|年纪)|入行年龄/,
  mastery: /出师|独当一面|成为工匠|成了工匠/,
  duration:
    /(?:认识|相识|交情|相处|交往|一起|共事|跟随|跟着).*(?:多久|多长|几年|多少年|什么时候)|(?:多久|几年).*(?:认识|共事)|相识时间/,
  comparison: /差几岁|差多少岁|谁.*(?:大|老|早|资历)|(?:年龄|工龄|资历).*(?:差|比较)|比.*(?:年长|年轻|早入行|资历)/,
  tenure: /工龄|工作.*(?:多久|几年|多少年)|(?:干|做|从业).*(?:多久|几年|多少年)|入行.*(?:多久|几年|多少年)/,
  age: /几岁|多少岁|年龄|年纪|多大|二十多|三十多|(?:今年|现在).*岁|岁对[吧吗]/,
  blood: /血型/,
  preference: /喜欢|爱好|游戏|习惯/,
  identity:
    /身份|血统|养育|出身|身世|本名|全名|姓|家庭|父母|人兽|学校|兄弟|归处|归属|津贴|户籍|初恋|前女友|爱过|失恋|为什么.*(?:干|工作)/,
  relationship: /关系|相处|亲方|师傅|代写|识字|不合|合不来|讨厌|印象|怎么看|看法|搭档|交情/,
};
function mentions(text: unknown) {
  return Object.entries(names)
    .flatMap(([id, name]) =>
      [...String(text).matchAll(new RegExp(id === 'kumade' ? '示例角色C|亲方|师傅' : name, 'g'))].map((hit) => ({
        id,
        index: hit.index,
      })),
    )
    .sort((a, b) => a.index - b.index);
}
function topicsFor(text: string) {
  const topics = Object.entries(topicPatterns)
    .filter(([, pattern]) => pattern.test(text))
    .map(([id]) => id);
  if (topics.includes('entry')) return topics.filter((id) => id !== 'age' && id !== 'tenure');
  if (topics.includes('mastery')) return topics.filter((id) => id !== 'tenure');
  return topics;
}
const digits: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
function number(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  if (value.includes('十')) {
    const [a, b] = value.split('十');
    return (a ? digits[a] : 1) * 10 + (b ? digits[b] : 0);
  }
  return digits[value];
}
function chinese(value: number) {
  const chars = '零一二三四五六七八九';
  return value < 10
    ? chars[value]
    : (value < 20 ? '十' : chars[Math.floor(value / 10)] + '十') + (value % 10 ? chars[value % 10] : '');
}
const num = '[0-9零〇一二两三四五六七八九十]+';
type StoryContext = { story?: { relationshipBranch?: string; unlockedGroups?: string[] } };
type FactQuery = StoryContext & {
  text?: string;
  latestText?: string;
  recentMessages?: Array<{ role?: string; text?: string; content?: string }>;
};
type Fact = {
  id: string;
  subject: string;
  topic: string;
  value: number | string;
  answer: string;
  sourceIds: string[];
  precision: string;
  keywords?: string[];
  fallbackSafe?: boolean;
  requiresGroups?: string[];
  requiresBranch?: string;
  relationshipStages?: Record<string, { answer?: string; sourceIds?: string[] }>;
};

function createFacts(data: { facts?: Fact[] }) {
  const facts = data.facts || [],
    byId = new Map<string, Fact>(facts.map((fact) => [fact.id, fact]));
  const worldviewCheck = createValidator(byId);
  function allowed(fact: Fact, input: StoryContext = {}) {
    return (
      (!fact.requiresBranch || fact.requiresBranch === input.story?.relationshipBranch) &&
      (!fact.requiresGroups?.length ||
        fact.requiresGroups.every((group) => input.story?.unlockedGroups?.includes(group)))
    );
  }
  function query(input: FactQuery = {}) {
    const text = String(input.latestText ?? input.text ?? '')
      .normalize('NFKC')
      .slice(-3000);
    const history = Array.isArray(input.recentMessages) ? input.recentMessages.slice(-4) : [];
    const current = mentions(text);
    let subject = current.at(-1)?.id || 'bunji';
    const periodFollowup =
      /^(?:那)?(?:以前|前期|早期|最初|当时|那时|后来|后期|现在|最后|结尾|结局)(?:呢|怎么样)?[？?。！!\s]*$/.test(text);
    if (!current.length && (/那他|他呢|他的|他们|那位/.test(text) || periodFollowup)) {
      for (const message of [...history].reverse()) {
        const hit = mentions(message.content).at(-1);
        if (hit) {
          subject = hit.id;
          break;
        }
      }
    }
    let topics = topicsFor(text);
    if (
      (!topics.length || (topics.length === 1 && topics[0] === 'relationship' && /^那?(?:亲方|师傅)呢/.test(text))) &&
      (/呢|多久|几年|去过|去過|那种(?:店|地方)|那家店|你听谁说/.test(text) || periodFollowup)
    ) {
      for (const message of [...history].reverse()) {
        if (message.role !== 'user') continue;
        topics = topicsFor(String(message.content));
        if (topics.length) break;
      }
    }
    if (/^(?:那)?(?:你|示例角色)(?:呢|自己呢)[？?。！!\s]*$/.test(text)) subject = 'bunji';
    if (/(?:认识|相识|共事|一起|跟随|跟着|相处)/.test(text) && subject !== 'bunji' && !topics.includes('duration'))
      topics.push('relationship');
    if (subject === 'tojiro' && !topics.length && (current.length || periodFollowup)) topics.push('relationship');
    if (/差几岁|你们.*(?:差|谁)|谁.*(?:年长|年轻|早入行)/.test(text) && subject === 'bunji') subject = 'tojiro';
    if (topics.includes('duration')) topics = topics.filter((topic) => topic !== 'tenure');
    if (/游戏/.test(text)) topics = topics.filter((topic) => topic !== 'tenure');
    const selected = facts.filter(
      (fact) =>
        allowed(fact, input) && (fact.subject === subject || fact.subject === 'world') && topics.includes(fact.topic),
    );
    const score = (fact: Fact) =>
      (fact.keywords || []).reduce((sum, word) => sum + (text.includes(word) ? word.length : 0), 0);
    const ordered = selected.sort((a, b) => topics.indexOf(a.topic) - topics.indexOf(b.topic) || score(b) - score(a));
    // Historical questions recall the early attitude; the app's current premise is post-route.
    const relationshipPeriod =
      /前期|早期|最初|刚认识|以前|当时|那时/.test(text) && !/现在|如今|后来|后期|结尾|结局|最后|至今/.test(text)
        ? 'early'
        : 'late';
    return { subject, topics, facts: ordered.slice(0, 6), text, relationshipPeriod };
  }
  function relevant(input: FactQuery = {}) {
    const q = query(input),
      selected = [...q.facts];
    for (const fact of facts) {
      if (fact.subject !== q.subject || !allowed(fact, input) || selected.includes(fact)) continue;
      if (['duration', 'relationship'].includes(fact.topic)) selected.push(fact);
    }
    return selected.slice(0, 7);
  }
  function answer(input: FactQuery = {}, violation: { factIds?: string[] } = {}) {
    const q = query(input);
    const direct = q.facts.filter(
      (fact) =>
        ['age', 'tenure', 'entry', 'mastery', 'blood', 'duration', 'comparison'].includes(fact.topic) ||
        (fact.topic === 'preference' && /多久|几年|多少年/.test(q.text)),
    );
    // Branch summaries are context, not invitations to invent a bond or memory.
    const conceptual = q.facts.filter((fact) => worldviewTopics.has(fact.topic) && !fact.requiresGroups?.length);
    const other = q.facts.filter((fact) => fact.fallbackSafe === true);
    const correction = (violation.factIds || [])
      .map((id) => byId.get(id))
      .filter((fact): fact is Fact => !!fact && allowed(fact, input) && !fact.requiresGroups?.length);
    if (!direct.length && !conceptual.length && !other.length && !correction.length) return null;
    const selected = direct.length
      ? direct.slice(0, 4)
      : (conceptual.length ? conceptual : other.length ? other : correction).slice(0, 1);
    const staged = selected.map((fact) => ({ fact, stage: fact.relationshipStages?.[q.relationshipPeriod] }));
    const text = staged.map(({ fact, stage }) => stage?.answer || fact.answer).join('');
    return {
      text,
      sourceIds: [...new Set(staged.flatMap(({ fact, stage }) => stage?.sourceIds || fact.sourceIds))],
      factIds: selected.map((fact) => fact.id),
      kind: 'adaptation',
      evidenceKind: 'fact-adaptation',
    };
  }
  function validate(text: string, input: FactQuery = {}) {
    const value = String(text).normalize('NFKC'),
      q = query(input);
    const fail = (fact: Fact | undefined, reason = 'fact-contradiction') => ({
      ok: false,
      reason,
      factIds: [fact!.id],
      sourceIds: fact!.sourceIds,
    });
    const venueHistory = byId.get('bunji-adult-venue-history');
    const venueQuestion = q.subject === 'bunji' && q.topics.includes('adult-venue-history');
    if (venueHistory) {
      for (const clause of value.replace(/“[^”]*”|「[^」]*」|『[^』]*』/g, '').split(/[。！？!?；;\n]/)) {
        if (/你说|你问|你以为|你觉得|不是没|并非没|不等于没|不能说.*没|别说.*没/.test(clause)) continue;
        const denial =
          '(?:以前|之前|从来|从|根本|其实|真的|可|也|还|就|都|并|压根|压根儿|过去|一直|一向)*(?:没|没有|未曾|不曾|从未)(?:去过|进过|进去过|踏进过)';
        const explicit = new RegExp('(?:我|示例角色)' + denial).test(clause);
        const qualified =
          /没去过(?:你说的|你提的|那一家|那家|这家|这一家)|没去过[^，,]{0,12}(?:医院|学校|那家|这家)|(?:我|示例角色)没(?:带|和|跟)|(?:你|他|示例角色B|雪之丞)(?:以前|之前|从来|也|都)*没去过/.test(
            clause,
          );
        if (
          !qualified &&
          ((explicit && (venueQuestion || topicPatterns['adult-venue-history'].test(clause))) ||
            (venueQuestion && new RegExp('^[，,….\\s]*' + denial).test(clause)))
        )
          return fail(venueHistory);
        if (
          venueQuestion &&
          /没那回事|没有这回事|哪有这回事|别把外头听的往我身上安|(?:只是|不过是|都是)(?:传闻|谣言)|(?:我|示例角色).*(?:只是|只不过)(?:听说|听别人说)/.test(
            clause,
          )
        )
          return fail(venueHistory);
      }
    }
    // Only explicit persistent estrangement, not rough speech or a past recollection.
    if (q.subject === 'tojiro' && q.topics.includes('relationship') && q.relationshipPeriod === 'late') {
      for (const clause of value.split(/[。！？!?；;\n]/)) {
        if (/以前|当年|那时|曾经|说过|你说|你问|不是|并非|别说|不能说|不等于/.test(clause)) continue;
        if (
          /(?:我|我们).*(?:从来|始终|一直)(?:都)?(?:只有厌恶|只有讨厌|毫无默契|没有默契|不曾合拍)|(?:现在|如今|到最后|至今).*(?:只是|仅仅|只不过)(?:为了?|怕|顾及).*亲方.*(?:才|而).*(?:共事|一起干|搭理|理他|忍着)/.test(
            clause,
          )
        )
          return fail(byId.get('tojiro-attitude'), 'relationship-regression');
      }
    }
    const self = '(?:我|示例角色)',
      person = '(?:我|示例角色|示例角色B|示例角色C(?:亲方)?|笹吉(?:先生)?)';
    const subjectOf = (label: string) =>
      label === '我' ? 'bunji' : Object.keys(names).find((id) => label.startsWith(names[id]));
    for (const clause of value.split(/[，,。！？!?；;\n]/)) {
      if (/^(?:你说|你问|听你说|不是|并非)/.test(clause.trim())) continue;
      if (
        /(?:我|示例角色)(?:今年|现在|已经|才|都|快|刚|是|大概|大约|只有)*(?:十[几来多]|二十[来多]|四十[来多])岁/.test(
          clause,
        ) &&
        !/(?:岁时|岁那年|岁开始|以前|那时|当年|回忆)/.test(clause)
      )
        return fail(byId.get('bunji-age'));
      // Ages stated as recollections (18岁时/开始) are not current-age claims.
      for (const hit of clause.matchAll(
        new RegExp(
          `(${person})(?:今年|现在|已经|才|都|快|刚|是|也|大概|大约|只有|年纪|年龄|年龄是|年纪是|的年龄是|的年纪是|有)*(${num})(多|来)?岁`,
          'g',
        ),
      )) {
        const tail = clause.slice(hit.index + hit[0].length);
        if (
          /^(?:时|那年|的时候|开始|起|入行|入职|就开始|那会)/.test(tail) ||
          /那年|当年|以前|那时|回忆/.test(clause.slice(0, hit.index))
        )
          continue;
        const fact = byId.get(subjectOf(hit[1]) + '-age'),
          n = number(hit[2]);
        if (
          fact &&
          Number.isFinite(n) &&
          (hit[3] ? !((fact.value as number) >= n && (fact.value as number) < n + 10) : n !== fact.value)
        )
          return fail(fact);
      }
      for (const [topic, pattern] of [
        ['entry', `(${person})(?:是|从|在)?(${num})岁(?:就|才|时)?(?:开始(?:干|工作|做|在工地)|入行|入职)`],
        [
          'tenure',
          `(${person})(?:的|已经|现在|这行|在这行|在工地|今年|才|只)*(?:工龄|工作了?|干了?|从业了?|入行)(?:是|有|已经|大概|大约|才|只有)*(${num})年`,
        ],
        ['mastery', `(${self})(?:当年|以前)?(?:独当一面|出师)(?:一共)?(?:花了|用了|用|花)(${num})年`],
      ]) {
        for (const hit of clause.matchAll(new RegExp(pattern, 'g'))) {
          if (/不是|并非|没到|不止/.test(clause.slice(0, hit.index + hit[1].length + 3))) continue;
          if (
            topic === 'tenure' &&
            (/当年|以前|那时|那时候|刚入行时/.test(clause.slice(0, hit.index)) ||
              /^(?:时|的时候|那年)/.test(clause.slice(hit.index + hit[0].length)))
          )
            continue;
          const fact = byId.get(subjectOf(hit[1]) + '-' + topic);
          if (fact && number(hit[2]) !== fact.value) return fail(fact);
        }
      }
      const mastery = clause.match(new RegExp(`(?:花了|用了)(${num})年(?:才)?(?:出师|独当一面)`));
      if (mastery && /我|示例角色/.test(clause) && number(mastery[1]) !== 8) return fail(byId.get('bunji-mastery'));
      if (
        /(?:我|示例角色).*(?:刚|才|只)(?:入行|开始干|干这行|工作)(?:没多久|几年|不久)|(?:我|示例角色).*(?:才|只)(?:干|工作)了几年/.test(
          clause,
        )
      )
        return fail(byId.get('bunji-tenure'));
      if (
        /示例角色B比我(?:更)?(?:年轻|小)|我比示例角色B(?:更)?(?:年长|大)|示例角色B.*(?:资历比我老|比我(?:更)?早入行|工龄比我长)|我.*比示例角色B(?:更)?晚入行/.test(
          clause,
        )
      )
        return fail(byId.get('tojiro-seniority'));
      const ageGap = clause.match(new RegExp(`示例角色B比我(?:大|年长)(${num})岁`));
      const tenureGap = clause.match(new RegExp(`我(?:的工龄)?比示例角色B(?:早|多|长)(${num})年`));
      // The script itself also says "two years earlier" in a separate scene.
      // Keep that evidence instead of inventing a reason or rejecting a real line.
      if (
        (ageGap && number(ageGap[1]) !== 1) ||
        (tenureGap && ![2, 3].includes(number(tenureGap[1]))) ||
        new RegExp(`示例角色B比我早(?:${num}年)?入行`).test(clause)
      )
        return fail(byId.get('tojiro-seniority'));
      if (
        /(?:认识|相识|共事|相处|交往|一起干|一起工作).{0,8}(?:\d+|[一二两三四五六七八九十]+)年/.test(clause) &&
        (/示例角色B/.test(value) || (q.subject === 'tojiro' && q.topics.includes('duration')))
      )
        return fail(byId.get('tojiro-history'), 'unconfirmed-duration');
      if (
        /(?:认识|相识|跟随|跟着).{0,8}(?:\d+|[一二两三四五六七八九十]+)年/.test(clause) &&
        (/示例角色C|亲方/.test(value) || (q.subject === 'kumade' && q.topics.includes('duration'))) &&
        !/大概|大约|左右|约|十多年|十几年/.test(clause)
      )
        return fail(byId.get('kumade-history'), 'unconfirmed-duration');
    }
    // A bare number can answer an unambiguous fact question without a subject.
    const direct = q.facts.filter((fact) => ['age', 'tenure', 'entry', 'mastery'].includes(fact.topic));
    if (direct.length === 1) {
      const match = value.match(new RegExp(`^[…\\s。]*(?:今年|现在|大概|大约)?(${num})(?:岁|年)[。！!…\\s]*$`));
      if (match && number(match[1]) !== direct[0].value) return fail(direct[0]);
    }
    const known = q.facts.filter(
      (fact) => fact.precision === 'exact' && ['age', 'tenure', 'entry', 'mastery', 'blood'].includes(fact.topic),
    );
    const answered =
      known.length &&
      known.every((fact) =>
        new RegExp(
          typeof fact.value === 'number' ? `(?:${fact.value}|${chinese(fact.value)})(?:岁|年)` : fact.value,
          'i',
        ).test(value),
      );
    if (known.length && !answered && /不知道|不记得|记不清|说不准|不清楚|年龄不详|工龄不详|忘了/.test(value))
      return { ok: false, reason: 'known-fact-unknown', factIds: known.map((fact) => fact.id) };
    const concepts = q.facts.filter((fact) => worldviewTopics.has(fact.topic) && !fact.requiresGroups?.length);
    if (
      concepts.length &&
      /^[嗯….\s]*(?:这事|这个|我)?(?:也|还|完全|不太|现在)?[，,\s]*(?:不知道|不懂|不清楚|说不准)[。….\s]*$/.test(value)
    )
      return { ok: false, reason: 'known-concept-unknown', factIds: concepts.slice(0, 2).map((fact) => fact.id) };
    return worldviewCheck(value, input);
  }
  return { query, relevant, answer, validate, allowed, byId };
}
export { createFacts, number };
