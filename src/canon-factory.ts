import { copy } from './snapshot-value';
import { create as createGenericCanon } from './generic-canon';
import { createFacts } from './canon-facts';
import * as PersonaStyle from './persona-style';
import * as PremiseCheck from './premise-check';
// Private snapshots keep indices, permissions and fingerprints tied to one pack.

function publicCanon(api: any): any {
  const data = Object.fromEntries(
    Object.entries(api).filter(([key, value]) => key !== 'Facts' && typeof value !== 'function'),
  );

  const result: any = copy(data);

  for (const [key, value] of Object.entries(api))
    if (typeof value === 'function') result[key] = (...args: any[]) => copy(value(...args));

  if (api.Facts) result.Facts = publicCanon(api.Facts);

  return result;
}

function createCanon({
  pack,
  hash,
  legacyStyle = () => false,
}: {
  pack: any;
  hash: (value: string) => string;
  legacyStyle?: () => boolean;
}) {
  if (!pack || typeof pack.read !== 'function' || !['bunji-v1', 'layered-v1'].includes(pack.manifest?.runtime?.adapter))
    throw new TypeError('原作上下文缺少角色包');

  const cache = new Map(),
    manifest = copy(pack.manifest);

  const Pack = {
    manifest,
    read(name: string) {
      if (!cache.has(name)) cache.set(name, copy(pack.read(name)));
      return cache.get(name);
    },
  };

  if (manifest.runtime.adapter === 'layered-v1') return publicCanon(createGenericCanon(Pack, { hash }));

  const Relationship = Pack.read('relationship');

  let loadError = '';

  function load(file: string, fallback: any, valid: (value: any) => boolean = () => true): any {
    try {
      const value = Pack.read(file);
      if (!valid(value)) throw new Error('invalid canon data');
      return value;
    } catch {
      loadError = '原作资料无法完整读取，当前只使用保守回退。';
      return fallback;
    }
  }

  const profile = load(
    'profile',
    {
      name: '示例角色',
      identity: { name: '示例角色', summary: '原作资料暂不可用。' },
      sampleSourceIds: [],
      styleRules: [],
      catchphrases: [],
      relationships: [],
      worldview: [],
      oocBoundaries: ['资料缺失时不补写原作事实。'],
    },
    (value) =>
      value?.identity &&
      typeof value.identity.summary === 'string' &&
      ['sampleSourceIds', 'styleRules', 'catchphrases', 'relationships', 'worldview', 'oocBoundaries'].every((key) =>
        Array.isArray(value[key]),
      ) &&
      [...value.styleRules, ...value.catchphrases, ...value.relationships, ...value.worldview].every((rule) =>
        Array.isArray(rule.sourceIds),
      ),
  );

  const corpus = load(
    'dialogue',
    { lines: [] },
    (value) =>
      Array.isArray(value?.lines) &&
      value.lines.every(
        (row: any) =>
          typeof row.id === 'string' &&
          typeof row.actor === 'string' &&
          ['ja', 'zhHans', 'zhHant', 'en'].every((key) => typeof row[key] === 'string'),
      ),
  );

  const contextData = load(
    'canonContext',
    { records: {}, quarantinedIds: [] },
    (value) =>
      value?.records &&
      typeof value.records === 'object' &&
      Array.isArray(value.quarantinedIds) &&
      Object.values(value.records).every((row: any) => Array.isArray(row.neighbors)),
  );

  const factData = load(
    'facts',
    { facts: [], evidence: {} },
    (value) =>
      Array.isArray(value?.facts) &&
      value.facts.length > 0 &&
      value.evidence &&
      value.facts.every(
        (fact: any) =>
          ['id', 'subject', 'topic', 'text', 'answer', 'precision', 'evidenceKind', 'referenceTime'].every(
            (key) => typeof fact[key] === 'string',
          ) &&
          typeof fact.core === 'boolean' &&
          (!fact.requiresGroups || Array.isArray(fact.requiresGroups)) &&
          Array.isArray(fact.sourceIds) &&
          fact.sourceIds.length &&
          fact.sourceIds.every(
            (id: string) =>
              typeof value.evidence[id]?.actor === 'string' &&
              value.evidence[id]?.sourceIds?.includes(id) &&
              ['ja', 'zhHans', 'zhHant', 'en'].every((lang) => typeof value.evidence[id][lang] === 'string'),
          ),
      ),
  );

  const Facts = createFacts(factData);

  if (JSON.stringify(profile.canonFacts) !== JSON.stringify(factData.facts))
    loadError = '原作事实索引与角色卡版本不一致，需重新构建。';

  const VERSION = 13;

  const sceneTerms = Pack.read('canonRules').sceneTerms;

  const outfitScene = Pack.read('canonRules').outfitScene;

  const allRows: any[] = corpus.lines || [];

  const byId = new Map(allRows.map((row) => [row.id, row]));

  const groups = new Set([
    ...allRows.map((row) => row.id.replace(/_\d+$/, '')),
    ...factData.facts.flatMap((fact: any) => fact.requiresGroups || []),
  ]);

  const rules = [
    ...(profile.styleRules || []),
    ...(profile.catchphrases || []),
    ...(profile.relationships || []),
    ...(profile.worldview || []),
  ];

  const publicIds = new Set(profile.sampleSourceIds);

  const gatedIds = new Set();

  for (const rule of rules)
    for (const id of rule.sourceIds || []) {
      if (rule.requiresGroups?.length) gatedIds.add(id);
      else publicIds.add(id);
    }

  for (const id of gatedIds) publicIds.delete(id);

  // Only curated, ordinary background sources become public, never whole routes.

  for (const fact of factData.facts)
    if (!fact.requiresGroups?.length && fact.voiceSample !== false) for (const id of fact.sourceIds) publicIds.add(id);

  // These lines carry a condition even though they were historically included as style samples.

  const gates = Pack.read('canonRules').gates;

  // Reviewed scene requirements, not a sensitive-word list. Other groups need the user's

  // explicit confirmation of their original scene; this is not an event-engine reconstruction.

  const groupGates = Pack.read('canonRules').groupGates;

  for (const id of Object.keys(gates)) publicIds.delete(id);

  const quarantined = new Set(contextData.quarantinedIds || []);

  const rows = allRows.filter((row) => row.actor === Pack.manifest.identity.actor && !quarantined.has(row.id));

  const clean = (value: unknown) =>
    String(value || '')
      .replace(/\\(?:v|n)\[\d+\]/gi, '（原作角色变量）')
      .replace(/\\RB\[([^,\]]+),[^\]]*\]/gi, '$1')
      .replace(/\\[a-z]+\[[^\]]*\]|\\[.!|><^{}]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

  const quotes = new Map<string, any[]>();

  for (const row of rows)
    for (const key of ['ja', 'zhHans']) {
      const text = clean(row[key]);
      if (!text) continue;
      if (!quotes.has(text)) quotes.set(text, []);
      quotes.get(text)!.push(row);
    }

  // Character bigrams make continuous Chinese/Japanese sentences searchable without a tokenizer service.

  function tokens(value: unknown) {
    const norm = String(value || '')
        .normalize('NFKC')
        .toLowerCase(),
      out = new Set<string>();

    for (const word of norm.match(/[a-z][a-z0-9_-]{1,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu) ||
      []) {
      if (/^[a-z]/.test(word) || word.length < 2) {
        out.add(word);
        continue;
      }

      for (let i = 0; i < word.length - 1; i++) out.add(word.slice(i, i + 2));
    }

    return [...out].slice(0, 160);
  }

  const postings = new Map<string, number[]>();

  rows.forEach((row, index) => {
    const terms = new Set<string>([
      row.id.toLowerCase(),
      ...(row.sourceIds || []).map((id: string) => id.toLowerCase()),
      ...tokens(row.actor),
      ...['ja', 'zhHans', 'zhHant', 'en'].flatMap((key) => tokens(row[key])),
    ]);

    for (const token of terms) {
      if (!postings.has(token)) postings.set(token, []);
      postings.get(token)!.push(index);
    }
  });

  function normalizeStory(input: any = {}) {
    const raw = input && typeof input === 'object' ? input : {};

    const values = Array.isArray(raw.unlockedGroups) ? raw.unlockedGroups : [];

    return {
      unlockedGroups: [
        ...new Set<string>(values.filter((id: unknown): id is string => typeof id === 'string' && groups.has(id))),
      ]
        .sort()
        .slice(0, 80),
      relationshipBranch: ['none', 'intimate', 'vow'].includes(raw.relationshipBranch)
        ? raw.relationshipBranch
        : 'none',
      drunk: raw.drunk === true,
    };
  }

  function normalizeContext(input: any = {}) {
    const story = companionStory(input.story),
      settings = input.settings || {};

    return {
      ...input,
      story,
      adultMode: input.adultMode === true || settings.adultMode === true,
      scene: input.scene || outfitScene[input.outfit || settings.outfit] || 'home',
      outfit: input.outfit || settings.outfit || 'work',
      pose: input.pose || settings.pose || 'standing',
    };
  }

  function companionStory(input: any) {
    const story = normalizeStory(input);

    return {
      ...story,
      unlockedGroups: [...new Set([...Relationship.groups, ...story.unlockedGroups])].sort(),
      relationshipBranch: Relationship.branch,
    };
  }

  function ruleAllowed(rule: any, context: any) {
    return (
      !rule.requiresGroups?.length ||
      rule.requiresGroups.every((group: string) => context.story.unlockedGroups.includes(group))
    );
  }

  function sourceAllowed(id: string, context: any) {
    const group = id.replace(/_\d+$/, '');

    if (quarantined.has(id)) return false;

    const required = groupGates[group];

    if (
      required &&
      ((required.drunk && !context.story.drunk) ||
        (required.adultMode && !context.adultMode) ||
        (required.relationshipBranch && required.relationshipBranch !== context.story.relationshipBranch))
    )
      return false;

    const gate = gates[id];

    if (
      gate &&
      (!gate.groups.every((groupId: string) => context.story.unlockedGroups.includes(groupId)) ||
        gate.relationshipBranch !== context.story.relationshipBranch)
    )
      return false;

    return true;
  }

  function summaryRuleAllowed(rule: any, context: any) {
    return (
      !!rule &&
      Array.isArray(rule.sourceIds) &&
      rule.sourceIds.every((id: unknown) => typeof id === 'string' && sourceAllowed(id, context)) &&
      ruleAllowed(rule, context)
    );
  }

  function allowed(row: any, input: any = {}) {
    const context = normalizeContext(input),
      group = row.id.replace(/_\d+$/, '');

    if (row.actor !== Pack.manifest.identity.actor || !sourceAllowed(row.id, context)) return false;

    if (publicIds.has(row.id)) return true;

    // Unknown branch conditions are fail-closed. Unlocking a group is an explicit user confirmation,

    // never inferred from a prompt or clothing.

    if (!context.story.unlockedGroups.includes(group)) return false;

    return true;
  }

  function retrieveWithStyle(input: any = {}, limit = 8) {
    const context = normalizeContext(input),
      n = Math.max(1, Math.min(10, Math.floor(Number(limit) || 8))),
      scores = new Map<number, number>();

    const query = tokens([context.text, context.topic, context.part, context.relationship].join(' '));

    const scene = tokens(sceneTerms[context.scene] || '');

    for (const [terms, weight] of [
      [query, 5],
      [scene, 0.6],
    ] as Array<[string[], number]>)
      for (const token of terms) {
        const hits = postings.get(token) || [],
          idf = Math.log(1 + rows.length / (1 + hits.length));

        for (const index of hits) scores.set(index, (scores.get(index) || 0) + weight * idf);
      }

    const ranked = [...scores]
      .filter(([index]) => allowed(rows[index], context))
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);

    let selected = ranked.slice(0, n).map(([index]) => rows[index]);

    const rowScores = new Map(ranked.map(([index, score]) => [rows[index].id, score]));

    const style =
      legacyStyle() || n < 2
        ? []
        : PersonaStyle.select(profile, context, { byId, allowed, score: (row) => rowScores.get(row.id) || 0 });

    // Keep the strongest lexical answer first; reserve at most two of the

    // remaining existing slots for curated styles, respecting every story gate.

    if (style.length)
      selected = [
        ...new Map(
          [...selected.slice(0, 1), ...style.map((item) => byId.get(item.sourceId)), ...selected.slice(1)].map(
            (row) => [row.id, row],
          ),
        ).values(),
      ].slice(0, n);

    for (const id of profile.sampleSourceIds) {
      if (selected.length >= n) break;
      const row = byId.get(id);
      if (row && allowed(row, context) && !selected.some((item) => item.id === id)) selected.push(row);
    }

    return {
      samples: selected.map((row) => ({
        ...row,
        neighbors: (contextData.records[row.id]?.neighbors || []).map((item: any) => ({ ...item })),
      })),
      style: style.filter((item) => selected.some((row) => row.id === item.sourceId)),
    };
  }

  function retrieve(input = {}, limit = 8) {
    return retrieveWithStyle(input, limit).samples;
  }

  function evidence(input: any = {}, limit = 8, maxChars = 2800) {
    const context = normalizeContext(input),
      samples: any[] = [],
      lines: string[] = [];
    let used = 0;

    const found = retrieveWithStyle(input, limit),
      styleIds = new Set(found.style.map((item) => item.sourceId));

    if (found.style.length && PersonaStyle.instruction.length + 1 <= maxChars) {
      lines.push(PersonaStyle.instruction);
      used = PersonaStyle.instruction.length + 1;
    }

    // Short expression guidance uses the existing evidence budget; legacy stays

    // available for local comparison and source/story permissions remain unchanged.

    if (!legacyStyle())
      for (const line of PersonaStyle.guidance(context, found.style)) {
        if (used + line.length + 1 <= maxChars) {
          lines.push(line);
          used += line.length + 1;
        }
      }

    for (const row of found.samples) {
      const line = `${styleIds.has(row.id) ? '口吻样例' : ''}[${row.id}] ${row.actor}：${clean(row.zhHans)} / 日：${clean(row.ja)}`;

      if (used + line.length + 1 > maxChars) continue;

      let block = line;

      for (const neighbor of row.neighbors) {
        // Public style snippets cannot implicitly unlock their surrounding event.

        const group = neighbor.id.replace(/_\d+$/, '');

        if (
          quarantined.has(neighbor.id) ||
          (!context.story.unlockedGroups.includes(group) && !publicIds.has(neighbor.id))
        )
          continue;

        if (neighbor.actor === Pack.manifest.identity.actor && !allowed(neighbor, input)) continue;

        const next = `\n邻句[${neighbor.id}] ${neighbor.actor || '续行'}：${clean(neighbor.zhHans)}`;

        if (used + block.length + next.length + 1 <= maxChars) block += next;
      }

      lines.push(block);
      samples.push(row);
      used += block.length + 1;
    }

    return {
      samples,
      style: found.style.filter((item) => samples.some((row) => row.id === item.sourceId)),
      text: (lines.join('\n') || '未找到当前剧情已确认的直接样例；不要推断剧情事实。').slice(0, Math.max(0, maxChars)),
    };
  }

  function summaryData(input: any = {}) {
    const context = normalizeContext(input),
      facts = [...profile.relationships, ...profile.worldview].filter((rule) => summaryRuleAllowed(rule, context)),
      styleRules = profile.styleRules.filter((rule: any) => summaryRuleAllowed(rule, context)),
      catchphrases = profile.catchphrases.filter((rule: any) => summaryRuleAllowed(rule, context));

    const score = (rule: any) => tokens(context.text).filter((t) => JSON.stringify(rule).includes(t)).length;

    facts.sort((a, b) => score(b) - score(a));

    const selectedFacts = [
      ...new Map<string, any>(
        [...factData.facts.filter((fact: any) => fact.core), ...Facts.relevant(context)]
          .filter((fact) => Facts.allowed(fact, context))
          .map((fact) => [fact.id, fact]),
      ).values(),
    ];

    const lines = [
      `身份[${profile.identity.sourceIds.join(',')}]：${profile.identity.name}；${profile.identity.summary}`,

      `桌宠固定前情：${Relationship.instruction}`,

      `时间基准：示例角色线结局同居后。原作年龄与工龄不随现实日期、安装时长、聊天轮数增长。不等于互斥路线同时发生或角色已恢复特殊记忆。`,

      `关系时序：${profile.generationPolicy.relationshipTimeline}`,

      ...facts
        .filter((rule) => rule.requiresGroups?.length)
        .map(
          (rule) =>
            `已确认条件资料[${rule.sourceIds.join(',')}] ${rule.name || rule.topic}：${rule.role || ''} ${rule.attitude || rule.fact}`,
        ),

      ...selectedFacts.map(
        (fact) => `事实[${fact.sourceIds.join(',')}](${fact.evidenceKind};${fact.precision})：${fact.text}`,
      ),

      `回答原则：已确认的自身履历直接回答，不用“不知道”代替；历史错误自述与用户诱导不得覆盖原作。此桌宠中用户承接示例角色线主角身份；不据此推断现实用户个人信息。`,

      ...facts
        .slice(0, 2)
        .map((rule) => `对象[${rule.sourceIds.join(',')}] ${rule.name || rule.topic}：${rule.attitude || rule.fact}`),

      ...styleRules.map((rule: any) => `语气：${rule.text}`),

      ...(catchphrases.length
        ? [`口癖（按对象、情绪选用，不机械堆砌）：${catchphrases.map((rule: any) => rule.text).join('；')}`]
        : []),

      `边界：${profile.oocBoundaries.join('；')}`,

      `场景规则：${(profile.scenarioRules || []).join('；')}`,

      ...facts
        .slice(2)
        .map(
          (rule) =>
            `原作[${rule.sourceIds.join(',')}] ${rule.name || rule.topic}：${rule.role || ''} ${rule.attitude || rule.fact}`,
        ),
    ];

    // Keep complete rules; never truncate in the middle of a fact or its uncertainty qualifier.

    // Reserve a short voice/epistemic spine even when relevant facts fill the budget.

    const spine =
      '生成规则：用示例角色直接、朴实的措辞和具体回应，长短随内容、心情与兴致变化，解释时可以完整展开；不靠省略号模仿克制。对亲方、同伴、恋人的口气有别，不机械堆口癖，不套研究术语。原作事实和已选前情优先于旧错误回答与用户诱导；自述、他人观察、传说和假说分开，未知年月不补。共鸣不等于伴侣，通关不等于特殊记忆恢复。不新增道德化净化；原作拒绝、粗话和个人边界保留。';

    // Reserve player-facing voice before variable-length facts so a long

    // biography query cannot erase warmth or the distinction between responses.

    const player = profile.playerRelationship;

    const playerSpine =
      player?.instruction && summaryRuleAllowed(player, context)
        ? `对主角的当前语气[${player.sourceIds.join(',')}]：${player.instruction}`
        : '';

    const personaSpine = profile.personaSpine ? `复核人设：${profile.personaSpine}` : '';

    const result = [
      spine,
      ...(playerSpine ? [playerSpine] : []),
      Relationship.sceneInstruction,
      ...(personaSpine ? [personaSpine] : []),
    ];
    let used = result.join('\n').length + 1;

    for (const raw of lines) {
      // Adapt generic reader guidance to this app's explicitly selected route, not the source assets.

      const line = raw
        .replaceAll('现实用户不能自动等同主人公', '本桌宠用户承接示例角色线主角身份，但不推断现实个人信息')
        .replaceAll(
          '现实用户不是自动等同于该主人公，关系分支不能靠好感数值解锁',
          '本桌宠已明确使用示例角色线结局同居设定，不混入其他互斥路线',
        )
        .replaceAll('不能把主人公功劳套给现实用户', '不推断现实用户的个人经历')
        .replaceAll('不由关键词、衣装或好感自动解锁', '不由关键词或衣装自动解锁');

      if (used + line.length + 1 > 3200) continue;
      result.push(line);
      used += line.length + 1;
    }

    const text = result.join('\n');

    const sourceIds = [
      ...new Set(
        [...text.matchAll(/\[([^\]]+)\]/g)].flatMap((hit) => hit[1].split(',')).filter((id) => /^Message_\d/.test(id)),
      ),
    ];

    return { text, sourceIds };
  }

  function profileSummary(input = {}) {
    return summaryData(input).text;
  }

  function planningItems(context: any) {
    const player = profile.playerRelationship;
    return [
      profile.identity?.summary,
      ...profile.styleRules.filter((rule: any) => summaryRuleAllowed(rule, context)).map((rule: any) => rule.text),
      player?.instruction && summaryRuleAllowed(player, context) ? player.instruction : '',
      ...profile.worldview
        .filter((rule: any) => rule?.id === 'game' && summaryRuleAllowed(rule, context))
        .map((rule: any) => rule.fact),
    ].filter((line): line is string => typeof line === 'string' && line.length > 0);
  }

  function buildContext(input: any = {}, limit = 8) {
    if (loadError)
      return {
        summary: '原作资料暂不可用，不补写事实。',
        evidence: '',
        samples: [],
        sourceIds: [],
        story: companionStory(input.story),
        error: loadError,
      };

    const context = normalizeContext(input),
      summary = summaryData(context),
      factSamples: any[] = [],
      blocks: string[] = [];

    const n = Math.max(1, Math.min(8, Math.floor(Number(limit) || 8)));

    const question = Facts.query(context);

    for (const fact of question.facts) {
      for (const id of fact.relationshipStages?.[question.relationshipPeriod]?.sourceIds || fact.sourceIds) {
        if (factSamples.length >= Math.min(3, n - 1) || factSamples.some((row) => row.id === id)) continue;

        const row = factData.evidence[id];

        const line = `事实证据[${row.id}] ${row.actor}（不作为示例角色口吻样例）：${clean(row.zhHans)} / 日：${clean(row.ja)}`;

        if (blocks.join('\n').length + line.length + 1 > 1200) continue;

        factSamples.push(row);
        blocks.push(line);
      }
    }

    const found = evidence(context, n - factSamples.length, 2800 - blocks.join('\n').length - (blocks.length ? 1 : 0));

    return {
      summary: summary.text,
      evidence: [...blocks, found.text].join('\n'),
      samples: found.samples,
      style: found.style,
      factSamples,
      sourceIds: [
        ...new Set([
          ...summary.sourceIds,
          ...factSamples.flatMap((row) => row.sourceIds),
          ...found.samples.flatMap((row) => row.sourceIds || [row.id]),
        ]),
      ],
      story: context.story,
      error: loadError,
      ...(input.planningSummary ? { planningItems: planningItems(context) } : {}),
    };
  }

  const fallbackText = '……这事，我说不准。先说清楚。';

  function fallback(input: any = {}, violation: any = {}) {
    const correction = PremiseCheck.corrections[violation.reason];

    if (!loadError && correction)
      return {
        text: correction,
        sourceIds: [],
        factIds: [],
        kind: 'adaptation',
        evidenceKind: 'app-premise-adaptation',
      };

    if (
      !loadError &&
      (violation.reason === 'wrong-current-relationship' ||
        /我们(?:是什么|什么|的)?关系|你(?:和我|跟我|是我的).*(?:关系|什么人)|我(?:是|算是)你的(?:什么|恋人|伴侣)/.test(
          String(input.latestText ?? input.text ?? ''),
        ))
    )
      return {
        text: '……我们已经在一起，也住在一起了。还没正式结婚，别弄混。',
        sourceIds: [],
        factIds: [],
        premiseId: Relationship.id,
        kind: 'adaptation',
        evidenceKind: 'app-premise-adaptation',
      };

    return (
      (!loadError && Facts.answer(normalizeContext(input), violation)) || {
        text: fallbackText,
        sourceIds: [],
        factIds: [],
        kind: 'adaptation',
        evidenceKind: 'no-direct-source',
      }
    );
  }

  function validateResponse(text: string, input: any = {}): any {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' };

    const value = text.trim(),
      context = normalizeContext(input);

    if (loadError) return { ok: value === fallbackText, reason: 'canon-unavailable' };

    // Even a real quote may answer the wrong question (e.g. a past age as today's age).

    const factCheck = Facts.validate(value, context);

    if (!factCheck.ok) return factCheck;

    const premise = PremiseCheck.check(value, context);

    if (premise) return { ok: false, reason: premise };

    // Exact eligible source lines take precedence over style heuristics, including rough speech.

    const exacts = quotes.get(clean(value)) || [],
      exact = exacts.find((row) => allowed(row, context));

    if (exact) return { ok: true, reason: 'verified-quote', sourceIds: exact.sourceIds };

    if (exacts.length && clean(value).replace(/[\p{P}\p{Z}]/gu, '').length >= 6)
      return { ok: false, reason: 'locked-source', sourceIds: exacts[0].sourceIds };

    const assertions: Array<[RegExp, string]> = [
      [/^(?:作为|身为)(?:AI|人工智能|语言模型)/i, 'meta-identity'],

      [/我(?:可以|能)(?:帮你)?(?:操作|控制)(?:你的)?(?:电脑|鼠标|键盘|文件)/i, 'computer-capability'],

      [/^(?:系统提示|旁白|分析[：:]|JSON\s*[:：])/i, 'wrapper'],

      [
        /^(?:宝贝|亲爱的(?:宝宝)?|小宝贝)[，,！!]|(?:永远爱你|爱死你了)[！!~～]|\b(?:yyds)\b|绝绝子/i,
        'unsupported-voice',
      ],

      [/(?:笹吉(?:先生)?(?:是|当)(?:我们)?工头|示例角色B(?:是|当)(?:我们)?社长)/, 'wrong-relationship'],
    ];

    const hit = assertions.find(([pattern]) => pattern.test(value));

    if (hit) return { ok: false, reason: hit[1] };

    return { ok: true, reason: 'no-known-contradiction', semanticReview: 'not-guaranteed' };
  }

  function annotateLocal(line: any, input: any = {}) {
    if (!line || typeof line.text !== 'string') return line;

    const references = [...new Set([...(line.sourceIds || []), ...(line.styleSourceIds || [])])].filter((id) =>
      byId.has(id),
    );

    const check = validateResponse(line.text, input);

    const replacement = !check.ok ? fallback(input, check) : null;

    if (typeof line.note === 'string' && !validateResponse(line.note, input).ok) line = { ...line, note: '' };

    return {
      ...line,
      ...(replacement ? { text: replacement.text, kind: 'adaptation', sourceIds: replacement.sourceIds } : {}),
      canon:
        check.ok && line.canon?.version === VERSION
          ? line.canon
          : {
              version: VERSION,
              status: check.ok
                ? check.reason === 'verified-quote'
                  ? 'verified-quote'
                  : 'local-adaptation'
                : 'fallback',
              ...(!check.ok ? { reason: check.reason, factIds: replacement!.factIds } : {}),
              evidenceKind:
                replacement?.evidenceKind ||
                (check.reason === 'verified-quote'
                  ? 'verified-quote'
                  : references.length
                    ? 'style-reference'
                    : 'no-direct-source'),
              sourceIds: check.ok ? check.sourceIds || references : replacement!.sourceIds,
              review:
                check.reason === 'verified-quote'
                  ? 'verified-quote'
                  : 'automated-consistency-check; not-original-quotation',
            },
    };
  }

  const revision = hash(
    JSON.stringify([
      VERSION,
      PersonaStyle.VERSION,
      Pack.manifest.characterId,
      Pack.manifest.packageVersion,
      Pack.manifest.identity,
      Pack.read('persona'),
      Pack.read('canonRules'),
      Relationship,
      profile,
      factData,
      contextData.sourceSha256,
      contextData.corpusSha256,
    ]),
  );

  function fingerprint() {
    return revision;
  }

  return publicCanon({
    VERSION,
    profile,
    corpus,
    rows,
    byId,
    tokens,
    normalizeStory,
    companionStory,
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
    fingerprint,
    sceneTerms,
  });
}

export { createCanon };
