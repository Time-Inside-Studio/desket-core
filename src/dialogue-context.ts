import { describe, tokens } from './memory-recall';

export type ContextRow = { role: string; content: string };
// Limits are messages or UTF-16 code units, never provider token estimates.
export const contextLimits = Object.freeze({
  archive: 200,
  recent: 12, // Search default for callers without a visible history size.
  maxRecent: 64,
  messageOverhead: 16, // Character allowance for message framing.
  digestRows: 4,
  digestChars: 120,
  excerpt: 240,
  query: 256,
  normal: 5600,
  enhanced: 10000,
  history: 4200,
  memories: 1200,
  evidence: 1800,
});
// Retrieval hints never gate access to tools.
export function contextIntent(text: string, history: ContextRow[]) {
  const previous = history.slice(-6).filter(row => row.role === 'user').at(-1);
  const short = text.length <= 24 && previous && previous.content !== text;
  return {
    query: short ? text + '\n' + previous.content.slice(-100) : text,
    enhanced: text.length > 100,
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
    this.summary = earlier.filter(row => row.role === 'user')
      .slice(-3)
      .map((r) => r.content.slice(0, 150))
      .join('\n');
  }
  snapshot() {
    const revision = this.revision;
    return {
      valid: () => revision === this.revision,
      summary: this.summary,
      search: (text: string, visible: number = contextLimits.recent) => {
        if (revision !== this.revision) return [];
        const query = features(text.slice(0, contextLimits.query));
        const words = new Set(query.words);
        return this.rows
          .slice(0, Math.max(0, this.rows.length - visible))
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
  earlier: string[] | ((visible: number) => string[]);
  compress?: boolean;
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
  const seen = new Set([...input.summary.split('\n'), ...input.worldbook.split('\n')]);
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
      seen.add(value.replace(/^(玩家|角色)：/, ''));
      selected.push(value);
      remaining -= size;
      max -= size;
    }
    return selected;
  };
  const history: ContextRow[] = [];
  let historyBudget = Math.min(limits.history, Math.floor(remaining * 0.6));
  for (const row of input.history.slice(-limits.maxRecent).reverse()) {
    const size = row.content.length + limits.messageOverhead;
    if (history.length >= 2 && size > historyBudget) break;
    history.unshift(row);
    historyBudget -= size;
    remaining -= size;
  }
  // A clipped window should not start mid-turn.
  if (history.length < input.history.length && history.length > 2 && history[0].role === 'assistant') {
    remaining += history.shift()!.content.length + limits.messageOverhead;
  }
  for (const row of history) seen.add(row.content);
  const memories = take(input.memories, limits.memories);
  const matches = typeof input.earlier === 'function' ? input.earlier(history.length) : input.earlier;
  const earlier = take(matches, limits.excerpt * 4 + 20);
  // Use only the omitted prefix for the extractive summary.
  if (input.compress && history.length < input.history.length) {
    const omitted = input.history.slice(0, input.history.length - history.length);
    const digest = omitted.slice(-limits.digestRows).flatMap(({ role, content }) => {
      if (seen.has(content)) return [];
      const chars = Array.from(content);
      const excerpt = chars.length > limits.digestChars ? chars.slice(0, limits.digestChars).join('') + '…' : content;
      return [(role === 'user' ? '玩家：' : '角色：') + excerpt];
    });
    earlier.push(...take(digest, limits.digestRows * (limits.digestChars + 5)));
  }
  const evidence = take(input.evidence.split('\n'), input.enhanced ? limits.evidence : 600).join('\n');
  return { history, memories, earlier, evidence };
}
