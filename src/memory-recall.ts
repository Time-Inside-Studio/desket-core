import type { Memory, MemoryOrigin } from './companion-store';

export type RecallMemory = {
  origin?: MemoryOrigin;
  expiresAt?: number;
  supersedes?: string;
  review?: boolean;
  retired?: boolean;
  id: string;
  text: string;
  topics: string[];
  pinned?: boolean;
  importance: number;
  updated: number;
};

export type RecallAssociation = { common: string[]; constraint: boolean; score: number };

export type RankedMemory<Memory extends RecallMemory = RecallMemory> = {
  m: Memory;
  matches: string[];
  lexical: number;
  association: RecallAssociation;
  score: number;
};

const concepts = {
  study: /学习|复习|读书|考试|考研|备考|上课|作业|课程/,
  work: /上班|工作|职场|面试|加班|同事|入职|求职/,
  music: /听歌|音乐|乐队|演唱会|唱歌|歌单/,
  photography: /摄影|拍照|相机|照片|镜头/,
  travel: /旅行|旅游|出游|出行|度假/,
  social: /称呼|叫我|名字|昵称/,
  emotion: /心情|难过|焦虑|开心|沮丧|安慰/,
  experience: /一起|还记得|第一次|回忆|那次/,
  coffee: /咖啡|拿铁|美式|卡布奇诺|浓缩|摩卡|\bcoffee\b|\blatte\b/,
  peanut: /花生|\bpeanuts?\b/,
  milk: /牛奶|牛乳|奶制品|乳制品|乳糖|\bmilk\b|\bdairy\b/,
  seafood: /海鲜|海产品|虾|蟹|贝类|\bseafood\b/,
  sleep: /睡觉|睡眠|失眠|睡不着|难以入睡|入睡困难|\binsomnia\b/,
  drink: /饮料|饮品|喝点|喝什么|喝些什么|喝点什么|一杯/,
  food: /夜宵|吃点|吃什么|餐|食物|点心|零食/,
};

function describe(value: string) {
  const text = String(value).normalize('NFKC').toLowerCase();
  const topics = Object.entries(concepts)
    .filter(([, expression]) => expression.test(text))
    .map(([id]) => id);
  const other = /他|她|示例角色|朋友|同事|妈妈|爸爸|家人|同学|室友|哥哥|姐姐|弟弟|妹妹/.test(text);
  const qualified = /如果|假如|要是|只在|只有|以前|曾经|过去|现在改|晚上|早上|偶尔|但是|不过(?!敏)|的话/.test(text);
  const negated =
    /不讨厌|不反感|不排斥|不是不|并非不|并不讨厌|并不反感|并不排斥|不过敏|没有.{0,8}过敏|并非.{0,8}过敏|没有戒|没戒/.test(
      text,
    );
  const allergy = !negated && /过敏/.test(text);
  const avoid = !negated && /不(?:能|要|想|喜欢)?(?:再)?(?:喝|吃)|不喜欢|讨厌|不能碰|忌口|戒(?:了|掉)?/.test(text);
  const category: 'allergy' | 'avoid' | 'preference' | 'fact' = allergy
    ? 'allergy'
    : avoid
      ? 'avoid'
      : !negated && /喜欢|爱喝|爱吃/.test(text)
        ? 'preference'
        : 'fact';
  const scope = other ? 'other' : qualified ? 'qualified' : 'self';
  const specific = topics.filter((topic) => ['coffee', 'milk', 'peanut', 'seafood'].includes(topic));
  const constraint = scope === 'self' && (allergy || avoid);
  return {
    topics,
    category,
    scope,
    negated,
    constraint,
    conflictTopics: scope === 'self' && !negated && specific.length === 1 && category !== 'fact' ? specific : [],
  };
}

function association(memory: string, query: string): RecallAssociation {
  const memoryFacts = describe(memory);
  const queryFacts = describe(query);
  const common = memoryFacts.topics.filter((topic) => queryFacts.topics.includes(topic));
  const constraint =
    memoryFacts.constraint &&
    ((queryFacts.topics.includes('drink') && memoryFacts.topics.some((topic) => ['coffee', 'milk'].includes(topic))) ||
      (queryFacts.topics.includes('food') &&
        memoryFacts.topics.some((topic) => ['peanut', 'milk', 'seafood'].includes(topic))));
  return { common, constraint, score: common.length * 3 + (constraint ? 4 : 0) };
}

function items<Entry extends { text: string }>(memories: Entry[]) {
  const rows = memories.map((memory) => ({ memory, facts: describe(memory.text) }));
  const categories = new Map<string, Set<string>>();
  for (const { facts } of rows)
    for (const topic of facts.conflictTopics) {
      const group = categories.get(topic) ?? new Set<string>();
      group.add(facts.category);
      categories.set(topic, group);
    }
  const names = { allergy: '过敏', avoid: '限制', preference: '偏好', fact: '事实' };
  return rows.map(({ memory, facts }) => ({
    ...memory,
    constraint: facts.constraint,
    categoryName:
      facts.scope === 'other'
        ? '他人原文'
        : facts.scope === 'qualified'
          ? '条件／历史原文'
          : facts.negated
            ? '否定／待核对'
            : names[facts.category],
    conflict: facts.conflictTopics.some((topic) => {
      const group = categories.get(topic);
      return group?.has('preference') && (group.has('allergy') || group.has('avoid'));
    }),
  }));
}

export type RecallFacts = { describe: typeof describe; association: typeof association; items: typeof items };

export const limits = Object.freeze({ items: 6, characters: 1200 });

const stopwords = new Set('的了呢啊吗吧着过就都而及与或在是我你他她它们这那有也很把被让给');

export function tokens(text: string, segment?: (input: string) => Iterable<{ segment: string; isWordLike?: boolean }>) {
  const normalized = String(text).normalize('NFKC').toLowerCase(),
    result = new Set<string>();
  function pairs(word: string) {
    for (let index = 0; index < word.length - 1; index++) result.add(word.slice(index, index + 2));
  }
  for (const part of segment?.(normalized) ?? []) {
    const word = part.segment.trim();
    if (!part.isWordLike || !word || stopwords.has(word) || word.length < 2) continue;
    if (/^[a-z0-9]+$/.test(word)) result.add(word);
    else if (/[\u3400-\u9fff]/.test(word)) {
      result.add(word);
      if (word.length >= 3) pairs(word);
    }
  }
  for (const word of normalized.match(/[a-z0-9]{2,}/g) || []) result.add(word);
  for (const word of normalized.match(/[\u3400-\u9fff]{2,}/g) || []) pairs(word);
  return [...result];
}

export function rank<Memory extends RecallMemory>(
  rows: Memory[],
  query: string,
  scores: Map<string, number> | null,
  tokenize: (text: string) => string[],
): RankedMemory<Memory>[] {
  const terms = new Set(tokenize(query));
  return rows
    .map((memory) => {
      const matches = tokenize(memory.text + ' ' + memory.topics.join(' ')).filter((term) => terms.has(term));
      const lexical = scores ? scores.get(memory.id) || 0 : matches.length;
      const memoryAssociation = association(memory.text + ' ' + memory.topics.join(' '), query);
      const score =
        (scores ? (3 * lexical) / (1 + lexical) : lexical) + memoryAssociation.score + 3 * Number(!!memory.pinned);
      return { m: memory, matches, lexical, association: memoryAssociation, score };
    })
    .filter((row) => row.lexical > 0 || row.association.score > 0 || row.m.pinned)
    .sort(
      (left, right) =>
        right.score - left.score ||
        Number(!!right.m.pinned) - Number(!!left.m.pinned) ||
        right.m.importance - left.m.importance ||
        right.m.updated - left.m.updated ||
        left.m.id.localeCompare(right.m.id),
    );
}

export function bound<Memory extends RecallMemory>(ranked: RankedMemory<Memory>[]) {
  const selected: RankedMemory<Memory>[] = [];
  let characters = 0;
  let countLimited = 0;
  let characterLimited = 0;
  for (const row of ranked) {
    if (selected.length >= limits.items) {
      countLimited++;
      continue;
    }
    if (characters + row.m.text.length > limits.characters) {
      characterLimited++;
      continue;
    }
    selected.push(row);
    characters += row.m.text.length;
  }
  return { selected, characters, countLimited, characterLimited };
}

export function legacyRetrieve<Memory extends RecallMemory>(
  data: { memories: Memory[] },
  query: string,
  tokenize: (text: string) => string[],
) {
  return bound(rank(data.memories, query, null, tokenize)).selected.map((row) => row.m);
}

type Reason = { kind: string; label: string; terms?: string[]; concepts?: string[]; paths?: string[][] };
export function explain<Memory extends RecallMemory>(
  rows: Memory[],
  result: ReturnType<typeof bound<Memory>> & { eligible: number; fallback: string | null },
) {
  const annotated = new Map(items(rows).map((memory) => [memory.id, memory]));
  return {
    items: result.selected.map((row) => {
      const reasons: Reason[] = [];
      if (row.lexical > 0) reasons.push({ kind: 'keyword', label: '关键词', terms: row.matches });
      if (row.association.common.length)
        reasons.push({ kind: 'concept', label: '概念关联', concepts: row.association.common });
      if (row.association.constraint) reasons.push({ kind: 'constraint', label: '限制关联' });
      if (row.m.pinned) reasons.push({ kind: 'pinned', label: '置顶' });
      return { ...annotated.get(row.m.id)!, reasons };
    }),
    limits,
    characters: result.characters,
    eligible: result.eligible,
    omitted: { count: result.countLimited, characters: result.characterLimited },
    fallback: result.fallback,
  };
}

type SharedMemory = RecallMemory & {
  key: string;
  revision: string;
  kind?: string;
  timelineOrder?: number;
  scope: { kind: string };
};
type Link = { id: string; key: string; revision: string; subject: string; predicate: string; object: string };

export type MemoryScope = {
  id?: string;
  memoryPolicy?: string;
  timelineId?: string;
  timelineOrder?: number | null;
  createdAt?: number;
};

export function visible<Memory extends RecallMemory>(rows: Memory[], session: MemoryScope = {}, now = Date.now()) {
  if (session.memoryPolicy === 'isolated') return [];
  const candidates = rows.filter(row => {
    if (row.review) return false;
    const origin = row.origin;
    if (!origin || session.memoryPolicy === 'global' || origin.sessionId === session.id) return true;
    if (session.timelineId && session.timelineId !== origin.timelineId) return false;
    if (session.timelineOrder != null && origin.timelineOrder != null) return origin.timelineOrder <= session.timelineOrder;
    return session.createdAt == null || origin.startedAt <= session.createdAt;
  });
  const replaced = new Set(candidates.map(row => row.supersedes).filter(Boolean));
  return candidates.filter(row => !row.retired && !replaced.has(row.id) && (row.expiresAt == null || row.expiresAt > now || row.pinned));
}

export function journalEntries(rows: Memory[], now = Date.now()) {
  const active = new Set(visible(rows, {}, now).map(row => row.id));
  return items(rows).map(row => {
    let group = 'about';
    if (row.review) group = 'review';
    else if (!active.has(row.id)) group = 'history';
    else if (row.kind === 'experience') group = 'together';
    else if (row.kind === 'relationship' || row.kind === 'boundary') group = 'relationship';
    else if (row.expiresAt) group = 'recent';
    return { ...row, group };
  });
}

export function journal(rows: Memory[], query = '', page = 0, now = Date.now(), section = '') {
  const size = 50;
  const terms = query.trim().normalize('NFKC').toLowerCase().split(/\s+/);
  const entries = journalEntries(rows, now).filter(row => {
    if (section && row.group !== section) return false;
    const content = [row.text, ...row.topics, ...row.sources].join(' ').normalize('NFKC').toLowerCase();
    return terms.every(term => content.includes(term));
  }).sort((a,b) => b.created - a.created || b.id.localeCompare(a.id));
  const pages = Math.max(1, Math.ceil(entries.length / size));
  const index = Math.min(pages - 1, Math.max(0, Number.isSafeInteger(page) ? page : 0));
  return { rows: entries.slice(index * size, (index + 1) * size), total: entries.length, pages, page: index };
}

export function timeline<Memory extends SharedMemory>(rows: Memory[], policy: string, order: number | null) {
  return visible(rows, { memoryPolicy: policy, timelineOrder: order }).filter(row =>
    policy !== 'timeline' || order == null || row.timelineOrder == null || row.kind === 'profile' || row.timelineOrder <= order);
}

export function createRecallFusion<Memory extends SharedMemory>(
  rows: Memory[],
  query: string,
  links: Link[],
  lexical: { id: string; reasons: Reason[] }[],
  hash: (text: string) => string,
) {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const ranks = new Map<string, number>(),
    reasons = new Map<string, Reason[]>();
  const annotated = new Map(items(rows.map((row) => ({ ...row, id: row.key }))).map((row) => [row.id, row]));
  function add(keys: string[], reason: Reason) {
    keys.forEach((key, index) => {
      if (!byKey.has(key)) return;
      ranks.set(key, (ranks.get(key) || 0) + 1 / (61 + index));
      reasons.set(key, [...(reasons.get(key) || []), reason]);
    });
  }
  add(
    lexical.map((item) => item.id),
    { kind: 'keyword', label: '关键词／概念' },
  );
  for (const item of lexical) reasons.set(item.id, item.reasons);
  const graph = new Set<string>(),
    visited = new Set<string>();
  let frontier = [query];
  for (let depth = 0; depth < 2 && visited.size < 200 && frontier.length; depth++) {
    const next: string[] = [];
    for (const link of links) {
      const row = byKey.get(link.key);
      if (!row || visited.has(link.id) || link.revision !== hash(row.text)) continue;
      if (!frontier.some((term) => term.includes(link.subject) || term.includes(link.object))) continue;
      visited.add(link.id);
      graph.add(link.key);
      next.push(link.subject, link.object);
      if (visited.size >= 200) break;
    }
    frontier = next;
  }
  add([...graph], { kind: 'graph', label: '关系路径' });
  function finish(current: Memory[]) {
    const revisions = new Map(current.map((row) => [row.key, row.revision]));
    const live = (key: string) => revisions.has(key) && revisions.get(key) === byKey.get(key)?.revision;
    const paths = links
      .filter((link) => visited.has(link.id) && live(link.key))
      .map((link) => [link.subject, link.predicate, link.object]);
    const ordered = [...ranks]
      .filter(([key]) => live(key))
      .sort(
        ([left, leftScore], [right, rightScore]) =>
          Number(!!byKey.get(right)!.pinned) - Number(!!byKey.get(left)!.pinned) ||
          rightScore - leftScore ||
          left.localeCompare(right),
      );
    const selected = [];
    let characters = 0;
    for (const [key] of ordered) {
      const row = byKey.get(key)!;
      if (selected.length >= limits.items || characters + row.text.length > limits.characters) continue;
      characters += row.text.length;
      selected.push({
        ...row,
        ...annotated.get(key),
        id: row.scope.kind === 'private' ? row.id : row.key,
        reasons: reasons.get(key)?.map((reason) => (reason.kind === 'graph' ? { ...reason, paths } : reason)) || [],
      });
    }
    return {
      items: selected,
      snapshot: selected.map((row) => ({ key: row.key, revision: row.revision })),
      limits,
      characters,
      eligible: ordered.length,
      omitted: { count: ordered.length - selected.length, characters: 0 },
    };
  }
  return {
    vectors(scores: { key: string; score: number }[]) {
      add(
        scores
          .filter((hit) => hit.score > 0)
          .slice(0, 24)
          .map((hit) => hit.key),
        { kind: 'vector', label: '向量相似' },
      );
    },
    external(hits: { payload?: { key: string; revision: string } }[]) {
      add(
        hits.flatMap(({ payload }) =>
          payload && byKey.has(payload.key) && byKey.get(payload.key)!.revision === payload.revision
            ? [payload.key]
            : [],
        ),
        { kind: 'external', label: '外部后端' },
      );
    },
    finish,
  };
}

export { describe, association, items };
