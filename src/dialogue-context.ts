import { describe, tokens } from './memory-recall';

export type ContextRow = { role: string; content: string };
// Limits are messages or UTF-16 code units, never provider token estimates.
export const contextLimits = Object.freeze({
  archive: 200,
  recent: 12,
  excerpt: 240,
  query: 256,
  normal: 5600,
  enhanced: 10000,
  history: 4200,
  memories: 1200,
  evidence: 1800,
});
const recall = /之前|上次|那次|记得|回忆|以前|约好|说过|聊天记录|记忆|往事|remember|last time/i;
const lore = /原作|设定|背景资料|世界书|剧情|身世|来历|lore|backstory/i;
const lookup = /查一查|查一下|查查|查找|搜索|检索|翻翻|翻查|仔细回忆|帮我查|look up|search/i;

export function contextIntent(text: string, history: ContextRow[]) {
  const continuation =
    /那个|那里|那边|那件|那他|那她|刚才|接着|接下来|继续|后来呢|然后呢|还是去|what about|continue/i.test(text);
  const subject = continuation
    ? history
        .slice(-6)
        .filter((row) => row.role === 'user')
        .slice(-2)
        .map((row) => row.content.slice(-100))
        .reverse()
        .join('\n')
    : '';
  const query = subject ? text + '\n' + subject : text;
  return {
    query,
    recall: recall.test(query),
    lore: lore.test(query),
    deep:
      lookup.test(text) &&
      !/(不用|不要|禁止|别|无需).{0,6}(查|搜索|检索|翻|回忆)/.test(text) &&
      (recall.test(text) || lore.test(text)),
    enhanced: continuation || recall.test(text) || lore.test(text) || text.length > 100,
  };
}
const features = (content: string) => ({ words: tokens(content), topics: describe(content).topics });
type Indexed = ReturnType<typeof features> & ContextRow;

// Compare actual rows so edits and sync with unchanged counts invalidate derived data.
export class ConversationIndex {
  private rows: Indexed[] = [];
  private key = '';
  private revision = 0;
  private summary = '';
  clear() {
    this.revision++;
    this.rows = [];
    this.summary = '';
    this.key = '';
  }
  update(key: string, history: ContextRow[]) {
    if (this.key !== key) this.clear();
    this.key = key;
    const next = history.slice(-contextLimits.archive).filter((r) => r.role === 'user' || r.role === 'assistant');
    if (
      next.length === this.rows.length &&
      next.every((r, i) => r.role === this.rows[i].role && r.content === this.rows[i].content)
    )
      return;
    this.revision++;
    const existing = new Map(this.rows.map((r) => [r.role + '\n' + r.content, r]));
    this.rows = next.map(
      ({ role, content }) =>
        existing.get(role + '\n' + content) ?? { role, content, ...features(content.slice(0, 2000)) },
    );
    const earlier = this.rows.slice(0, -contextLimits.recent);
    const highlights = earlier.filter(
      (r) => r.role === 'user' && /约好|打算|决定|计划|喜欢|不想|下次|以后/.test(r.content),
    );
    this.summary = highlights
      .slice(-3)
      .map((r) => r.content.slice(0, 150))
      .join('\n');
  }
  snapshot() {
    const revision = this.revision;
    return {
      valid: () => revision === this.revision,
      summary: this.summary,
      search: (text: string) => {
        if (revision !== this.revision) return [];
        const query = features(text.slice(0, contextLimits.query));
        const words = new Set(query.words);
        return this.rows
          .slice(0, -contextLimits.recent)
          .reverse()
          .map((row) => {
            const lexical = row.words.filter((term) => words.has(term)).length;
            const concepts = row.topics.filter(
              (topic) => topic !== 'experience' && query.topics.includes(topic),
            ).length;
            return { row, score: lexical * 2 + concepts * 3 };
          })
          .filter((hit) => hit.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 4)
          .map(
            ({ row }) => (row.role === 'user' ? '玩家' : '角色') + '：' + row.content.slice(0, contextLimits.excerpt),
          );
      },
    };
  }
}
export type ConversationSnapshot = ReturnType<ConversationIndex['snapshot']>;

export function selectContext(input: {
  enhanced: boolean;
  history: ContextRow[];
  memories: string[];
  earlier: string[];
  evidence: string;
  worldbook: string;
  summary: string;
}) {
  const limits = contextLimits;
  // Worldbook selection and explicit summaries take priority. Do not split entries.
  let remaining = Math.max(
    0,
    (input.enhanced ? limits.enhanced : limits.normal) - input.worldbook.length - input.summary.length,
  );
  const seen = new Set(input.summary.split('\n'));
  const take = (values: string[], max: number) => {
    const selected: string[] = [];
    for (const value of values) {
      const size = value.length + 1;
      if (
        !value.trim() ||
        seen.has(value) ||
        seen.has(value.replace(/^(玩家|角色)：/, '')) ||
        size > Math.min(remaining, max)
      )
        continue;
      seen.add(value);
      selected.push(value);
      remaining -= size;
      max -= size;
    }
    return selected;
  };
  const history: ContextRow[] = [];
  let historyBudget = Math.min(limits.history, Math.floor(remaining * 0.6));
  for (const row of input.history.slice(-limits.recent).reverse()) {
    if (history.length >= 2 && row.content.length > historyBudget) break;
    history.unshift(row);
    seen.add(row.content);
    historyBudget -= row.content.length;
    remaining -= row.content.length;
  }
  // A clipped window should not start mid-turn.
  if (history.length < input.history.length && history.length > 2 && history[0].role === 'assistant') {
    remaining += history.shift()!.content.length;
  }
  const memories = take(input.memories, limits.memories);
  const earlier = take(input.earlier, limits.excerpt * 4 + 20);
  const evidence = take(input.evidence.split('\n'), input.enhanced ? limits.evidence : 600).join('\n');
  return { history, memories, earlier, evidence };
}
