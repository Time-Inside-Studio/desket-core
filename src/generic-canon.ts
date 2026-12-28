import { tokens as terms } from './memory-recall';
import { createFacts } from './generic-facts';
import { copy } from './snapshot-value';
type Row = { id: string; actor: string; zhHans?: string; ja?: string; text?: string; sourceIds?: string[] };
type Gate = { adultMode?: boolean; drunk?: boolean; relationshipBranch?: string; groups?: string[] };
type Rule = {
  sourceIds?: string[];
  requiresGroups?: string[];
  requiresBranch?: string;
  voiceSample?: boolean;
  text?: string;
  fact?: string;
  instruction?: string;
};
type Story = { unlockedGroups?: unknown; drunk?: boolean };
type Appearance = { outfit?: string; pose?: string; adultMode?: boolean };
type CanonInput = Appearance & {
  relevantOnly?: boolean;
  planningSummary?: boolean;
  settings?: Appearance;
  scene?: string;
  story?: Story;
  text?: unknown;
};
function create(pack: { manifest: any; read: (name: string) => any }, { hash }: { hash: (value: string) => string }) {
  const manifest = copy(pack.manifest),
    cache = new Map();
  const read = (name: string) => {
    if (!cache.has(name)) cache.set(name, copy(pack.read(name)));
    return cache.get(name);
  };
  const raw = read('profile'),
    profile = {
      styleRules: [],
      sampleSourceIds: [],
      catchphrases: [],
      relationships: [],
      worldview: [],
      oocBoundaries: [],
      ...raw,
    };
  const corpus: { lines: Row[] } = read('dialogue'),
    rows = corpus.lines.filter((row) => row.actor === manifest.identity.actor),
    byId = new Map(corpus.lines.map((r) => [r.id, r]));
  const relationship = read('relationship'),
    rules = read('canonRules'),
    persona = read('persona'),
    VERSION = 2;
  const defaultOutfit = read('appearanceRules').defaults.outfit,
    facts: { facts: Rule[]; evidence?: Record<string, unknown> } = read('facts');
  const curated = !!manifest.entrypoints?.canonContext,
    contextData = curated ? read('canonContext') : { quarantinedIds: [] };
  if (!Array.isArray(contextData?.quarantinedIds)) throw new TypeError('原作上下文隔离资料无效');
  const quarantined = new Set(contextData.quarantinedIds),
    publicIds = new Set(profile.sampleSourceIds),
    gatedIds = new Set();
  for (const rule of [...profile.styleRules, ...profile.catchphrases, ...profile.relationships, ...profile.worldview])
    for (const id of rule.sourceIds || []) {
      if (rule.requiresGroups?.length || rule.requiresBranch) gatedIds.add(id);
      else publicIds.add(id);
    }
  for (const id of gatedIds) publicIds.delete(id);
  for (const fact of facts.facts || [])
    if (!fact.requiresGroups?.length && !fact.requiresBranch && fact.voiceSample !== false)
      for (const id of fact.sourceIds || []) publicIds.add(id);
  for (const id of Object.keys(rules.gates || {})) publicIds.delete(id);
  const fallbackText = persona.fallbackText || '这件事我还不了解。';
  const tokens = (value: unknown) => [
    ...new Set(
      String(value || '')
        .normalize('NFKC')
        .toLowerCase()
        .match(/[a-z0-9]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || [],
    ),
  ];
  const clean = (value: unknown) =>
    String(value || '')
      .replace(/\\[a-z]+\[[^\]]*\]/gi, '')
      .trim();
  const quotes = new Map<string, Row[]>();
  for (const row of rows)
    for (const value of [row.zhHans, row.ja, row.text])
      if (typeof value === 'string' && clean(value)) {
        const text = clean(value),
          items = quotes.get(text) || [];
        if (!items.includes(row)) items.push(row);
        quotes.set(text, items);
      }
  const normalizeStory = (input?: Story) => ({
    unlockedGroups: [
      ...new Set<string>([
        ...(relationship.groups || []),
        ...(Array.isArray(input?.unlockedGroups)
          ? input.unlockedGroups.filter((g: unknown): g is string => typeof g === 'string')
          : []),
      ]),
    ].slice(0, 80),
    relationshipBranch: relationship.branch,
    drunk: input?.drunk === true,
  });
  function normalizeContext(input: CanonInput = {}) {
    const settings = input.settings || {};
    return {
      ...input,
      story: normalizeStory(input.story),
      scene: input.scene || rules.outfitScene[settings.outfit as string] || 'home',
      outfit: input.outfit || settings.outfit || defaultOutfit,
      pose: input.pose || settings.pose || 'standing',
      adultMode: input.adultMode === true || settings.adultMode === true,
    };
  }
  type Context = ReturnType<typeof normalizeContext>;
  function gateAllowed(gate: Gate | undefined, c: Context) {
    return (
      !gate ||
      ((!gate.adultMode || c.adultMode) &&
        (!gate.drunk || c.story.drunk) &&
        (!gate.relationshipBranch || gate.relationshipBranch === c.story.relationshipBranch) &&
        (!gate.groups ||
          (Array.isArray(gate.groups) && gate.groups.every((group) => c.story.unlockedGroups.includes(group)))))
    );
  }
  function sourceAllowed(id: string, c: Context) {
    const group = typeof id === 'string' ? id.replace(/_\d+$/, '') : '';
    return (
      typeof id === 'string' &&
      !quarantined.has(id) &&
      gateAllowed(rules.gates?.[id], c) &&
      gateAllowed(rules.groupGates?.[group], c)
    );
  }
  function factAllowed(fact: Rule, c: Context) {
    return (
      (!fact.requiresBranch || fact.requiresBranch === c.story.relationshipBranch) &&
      (!fact.requiresGroups ||
        (Array.isArray(fact.requiresGroups) &&
          fact.requiresGroups.every((group) => c.story.unlockedGroups.includes(group)))) &&
      (fact.sourceIds === undefined ||
        (Array.isArray(fact.sourceIds) && fact.sourceIds.every((id) => sourceAllowed(id, c))))
    );
  }
  function allowed(row: Row, input: CanonInput = {}) {
    const c = normalizeContext(input),
      group = typeof row?.id === 'string' ? row.id.replace(/_\d+$/, '') : '';
    return (
      !!row &&
      row.actor === manifest.identity.actor &&
      sourceAllowed(row.id, c) &&
      (!curated || publicIds.has(row.id) || c.story.unlockedGroups.includes(group))
    );
  }
  function retrieve(input = {}, limit = 8) {
    const c = normalizeContext(input),
      query = tokens(c.text),
      scored = rows
        .filter((r) => allowed(r, c))
        .map((row) => ({ row, score: tokens(row.zhHans || row.text).filter((t) => query.includes(t)).length }));
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.min(10, Math.max(0, limit)))
      .map((v) => v.row);
  }
  const ruleText = (rule: Rule) => rule.text || rule.fact || rule.instruction;
  function planningItems(context: Context) {
    return [
      profile.identity?.summary,
      ...(profile.styleRules as Rule[]).filter((rule) => factAllowed(rule, context)).map(ruleText),
      ...(profile.worldview as Array<Rule & { id?: string }>)
        .filter((rule) => rule?.id === 'game' && factAllowed(rule, context))
        .map(ruleText),
    ].filter((line): line is string => typeof line === 'string' && line.length > 0);
  }
  function profileSummary(input: CanonInput = {}) {
    const context = normalizeContext(input),
      profileRules = [...profile.styleRules, ...profile.worldview]
        .filter((rule) => factAllowed(rule, context))
        .map(ruleText),
      lines = [];
    let used = 0;
    for (const line of [
      persona.roleInstruction,
      profile.identity?.summary,
      relationship.instruction,
      ...profileRules,
      ...(input.relevantOnly ? [] : facts.facts || [])
        .filter((fact) => factAllowed(fact, context))
        .map((fact) => fact.text),
    ])
      if (typeof line === 'string' && line && used + line.length + 1 <= 7000) {
        lines.push(line);
        used += line.length + 1;
      }
    return lines.join('\n');
  }
  // Index once per pack. Recheck visibility for each query and story state.
  function index<T>(items: T[], content: (item: T) => string) {
    const postings = new Map<string, T[]>();
    for (const item of items)
      for (const term of terms(content(item))) {
        const list = postings.get(term) || [];
        list.push(item);
        postings.set(term, list);
      }
    return (text: string, permitted: (item: T) => boolean) => {
      const scores = new Map<T, number>();
      for (const term of terms(text))
        for (const item of postings.get(term) || []) {
          scores.set(item, (scores.get(item) || 0) + 1);
        }
      return [...scores]
        .filter(([item]) => permitted(item))
        .sort((a, b) => b[1] - a[1])
        .map(([item]) => item);
    };
  }
  const searchLines = index(rows, (row) => row.zhHans || row.text || '');
  const searchFacts = index(facts.facts || [], (fact) => fact.text || '');
  function evidence(input: CanonInput = {}, limit = 8, maxChars = 2800) {
    const c = normalizeContext(input);
    const ranked = input.relevantOnly
      ? searchLines(String(c.text || ''), (row) => allowed(row, c))
      : retrieve(input, limit);
    const samples: Row[] = [];
    const lines: string[] = [];
    for (const row of ranked) {
      if (samples.length >= limit) break;
      const line = '[' + row.id + '] ' + clean(row.zhHans || row.text);
      if (line.length + 1 > maxChars) continue;
      samples.push(row);
      lines.push(line);
      maxChars -= line.length + 1;
    }
    return { samples, text: lines.join('\n') };
  }
  function buildContext(input: CanonInput = {}, limit = 8) {
    const c = normalizeContext(input);
    const exact = input.relevantOnly ? (Facts.query(c).facts as Rule[]) : [];
    const relevant = input.relevantOnly ? searchFacts(String(c.text || ''), (fact) => factAllowed(fact, c)) : [];
    const factSamples = [...new Set([...exact, ...relevant])]
      .filter((fact) => fact.text && factAllowed(fact, c))
      .slice(0, Math.min(3, limit));
    const found = evidence(input, limit - factSamples.length);
    const voice = (profile.sampleSourceIds as string[])
      .map((id) => byId.get(id))
      .filter((row): row is Row => !!row && allowed(row, c))
      .slice(0, 2)
      .map((row) => clean(row.zhHans || row.text).slice(0, 100))
      .filter(Boolean);
    return {
      summary: profileSummary(input),
      voice: voice.length ? '语感示例（仅参考口吻，不作为本轮事实）：' + JSON.stringify(voice) : '',
      evidence: [...factSamples.map((fact) => '事实：' + fact.text), found.text].filter(Boolean).join('\n'),
      samples: found.samples,
      factSamples,
      sourceIds: [...new Set([...factSamples.flatMap((f) => f.sourceIds || []), ...found.samples.map((r) => r.id)])],
      story: normalizeStory(input.story),
      error: '',
      ...(input.planningSummary ? { planningItems: planningItems(c) } : {}),
    };
  }
  const Facts = createFacts({
    data: facts,
    profile,
    manifest,
    allowed: (fact, input) => factAllowed(fact as Rule, normalizeContext(input as CanonInput)),
  });
  function validateResponse(text: string, input: CanonInput = {}) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' };
    const context = normalizeContext(input),
      check = Facts.validate(text, context);
    if (!check.ok) return check;
    const exact = quotes.get(clean(text)) || [];
    const eligible = exact.find((row) => allowed(row, context));
    if (eligible) return { ok: true, reason: 'verified-quote', sourceIds: eligible.sourceIds || [eligible.id] };
    if (exact.length && clean(text).replace(/[\p{P}\p{Z}]/gu, '').length >= 6)
      return { ok: false, reason: 'locked-source', sourceIds: exact[0].sourceIds || [exact[0].id] };
    return check;
  }
  function fallback(input = {}, violation = {}) {
    const context = normalizeContext(input),
      answer = Facts.answer(context, violation);
    return answer && validateResponse(answer.text, context).ok
      ? answer
      : { text: fallbackText, kind: 'adaptation', sourceIds: [], factIds: [], evidenceKind: 'no-direct-source' };
  }
  function annotateLocal(line: { text?: string; kind?: string; sourceIds?: string[] }) {
    return !line || typeof line.text !== 'string'
      ? line
      : {
          ...line,
          kind: line.kind || 'adaptation',
          sourceIds: line.sourceIds || [],
          canon: {
            version: VERSION,
            status: 'local-adaptation',
            evidenceKind: 'pack-authored',
            sourceIds: line.sourceIds || [],
          },
        };
  }
  const revision = hash(
    JSON.stringify([VERSION, manifest, profile, persona, rules, relationship, facts, contextData, corpus]),
  );
  return {
    VERSION,
    profile,
    corpus,
    rows,
    byId,
    tokens,
    normalizeStory,
    companionStory: normalizeStory,
    normalizeContext,
    allowed,
    retrieve,
    evidence,
    profileSummary,
    buildContext,
    validateResponse,
    annotateLocal,
    fallbackText,
    fallback,
    Facts,
    fingerprint: () => revision,
    sceneTerms: rules.sceneTerms,
  };
}
export { create };
