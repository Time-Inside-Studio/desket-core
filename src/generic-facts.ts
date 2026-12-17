type CanonFact = {
  id?: unknown;
  subject?: unknown;
  topic?: unknown;
  text?: unknown;
  answer?: unknown;
  value?: unknown;
  precision?: unknown;
  evidenceKind?: unknown;
  sourceIds?: unknown;
};

type FactContext = { latestText?: unknown; text?: unknown } & Record<string, unknown>;
type FactDocument = { facts?: CanonFact[]; evidence?: Record<string, unknown> };
type FactProfile = { identity?: { name?: unknown; aliases?: unknown; subjectIds?: unknown } };
type FactManifest = { name?: unknown; identity?: { actor?: unknown } };
type CheckedFact = { fact: CanonFact; id: string; topic: string; value: number; sourceIds: string[] };

const numberPattern = '[0-9零〇一二两三四五六七八九十百]+';
const topics: Record<string, { question: RegExp; unit: string }> = {
  age: { question: /^(?:几岁|多大|年龄(?:是多少|多大|呢)?)$/, unit: '岁' },
  tenure: { question: /^(?:工龄(?:是多少|多久|几年|呢)?|工作(?:了)?(?:多久|几年))$/, unit: '年' },
  entry: { question: /^(?:几岁(?:入行|开始工作)|入行(?:时)?(?:几岁|年龄))$/, unit: '岁' },
  mastery: { question: /^(?:出师|独当一面)(?:花了|用了)?(?:多久|几年)$/, unit: '年' },
};

function chineseNumber(value: string): number | null {
  if (/^\d+$/.test(value)) return Number(value);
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
  if (/^[零〇一二两三四五六七八九]+$/.test(value))
    return Number([...value].map((character) => digits[character]).join(''));
  if (!/^[零〇一二两三四五六七八九十百]+$/.test(value)) return null;
  let total = 0,
    current = 0,
    previousUnit = 1000;
  for (const character of value) {
    if (character === '十' || character === '百') {
      const unit = character === '十' ? 10 : 100;
      if (unit >= previousUnit) return null;
      total += (current || 1) * unit;
      current = 0;
      previousUnit = unit;
    } else current = digits[character];
  }
  return total + current;
}

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : [];

function createFacts({
  data,
  profile,
  manifest,
  allowed,
}: {
  data: FactDocument;
  profile: FactProfile;
  manifest: FactManifest;
  allowed: (fact: CanonFact, context: FactContext) => boolean;
}) {
  const identity = profile.identity || {};
  const subjects = new Set(strings(identity.subjectIds));
  const names = [
    ...new Set(
      [identity.name, manifest.name, manifest.identity?.actor, ...strings(identity.aliases)]
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.normalize('NFKC').trim()),
    ),
  ].sort((left, right) => right.length - left.length);
  const subjectPattern = ['我', ...names.map(escapePattern)].join('|');
  const selfPrefix = new RegExp(
    '^(?:' + names.map(escapePattern).join('|') + ')\\s*[,，:：]?\\s*(' + numberPattern + ')\\s*岁',
  );

  function checked(context: FactContext): CheckedFact[] {
    const candidates: CheckedFact[] = [];
    if (!subjects.size) return candidates;
    for (const fact of data.facts || []) {
      if (
        typeof fact.id !== 'string' ||
        !fact.id ||
        typeof fact.subject !== 'string' ||
        !subjects.has(fact.subject) ||
        typeof fact.topic !== 'string' ||
        !Object.hasOwn(topics, fact.topic) ||
        fact.precision !== 'exact' ||
        fact.evidenceKind !== 'explicit' ||
        !allowed(fact, context)
      )
        continue;
      const sourceIds = strings(fact.sourceIds);
      if (
        !sourceIds.length ||
        sourceIds.length !== (fact.sourceIds as unknown[]).length ||
        sourceIds.some((id) => {
          const evidence = data.evidence && Object.hasOwn(data.evidence, id) ? data.evidence[id] : null;
          return (
            !evidence ||
            typeof evidence !== 'object' ||
            !['zhHans', 'zhHant', 'ja', 'en'].some(
              (language) =>
                typeof (evidence as Record<string, unknown>)[language] === 'string' &&
                (evidence as Record<string, string>)[language].trim(),
            )
          );
        })
      )
        continue;
      let value = fact.value;
      if (value === undefined && fact.topic === 'age' && names.length && typeof fact.text === 'string') {
        const match = fact.text.normalize('NFKC').match(selfPrefix);
        if (match) value = chineseNumber(match[1]);
      }
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 999) continue;
      candidates.push({ fact, id: fact.id, topic: fact.topic, value, sourceIds });
    }
    return candidates.filter((candidate) =>
      candidates.every((other) => other.topic !== candidate.topic || other.value === candidate.value),
    );
  }

  function query(input: FactContext = {}) {
    const text = String(input.latestText ?? input.text ?? '')
      .normalize('NFKC')
      .trim();
    const prefix = new RegExp(
      '^(?:请问|想问|问一下)?(?:' + ['你', ...names.map(escapePattern)].join('|') + ')(?:的|今年|现在|目前)?',
    );
    const question = text.replace(prefix, '').replace(/[？?。！!\s]+$/g, '');
    const addressed = question !== text.replace(/[？?。！!\s]+$/g, '');
    const matched = addressed ? Object.keys(topics).filter((topic) => topics[topic].question.test(question)) : [];
    const selected = matched.length === 1 ? checked(input).filter((fact) => fact.topic === matched[0]) : [];
    return { facts: selected.map((item) => item.fact), topics: matched, text };
  }

  function validate(text: string, input: FactContext = {}) {
    const value = String(text).normalize('NFKC');
    const known = checked(input);
    const question = query(input);
    const fail = (fact: CheckedFact) => ({
      ok: false,
      reason: 'fact-contradiction',
      factIds: [fact.id],
      sourceIds: fact.sourceIds,
    });
    const clauses = value.split(/[，,。！？!?；;\n]/);
    for (const raw of clauses) {
      const clause = raw.trim();
      if (
        !clause ||
        /[“”「」『』"']|如果|假如|要是|假设|过去|以前|当年|那时|曾经|不是|并非|没说|你说|你问/.test(clause)
      )
        continue;
      const patterns: Array<[string, RegExp]> = [
        [
          'age',
          new RegExp(
            '^(?:' +
              subjectPattern +
              ')(?:今年|现在|目前|已经|是|年龄是|年纪是|的年龄是|的年纪是)*\\s*(' +
              numberPattern +
              ')\\s*岁(?:了)?$',
          ),
        ],
        [
          'tenure',
          new RegExp(
            '^(?:' +
              subjectPattern +
              ')(?:(?:的)?工龄(?:是|有)?|(?:已经|现在)?(?:工作|从业|干)(?:了)?)\\s*(' +
              numberPattern +
              ')\\s*年(?:了)?$',
          ),
        ],
        [
          'entry',
          new RegExp(
            '^(?:' +
              subjectPattern +
              ')(?:是|从|在)?\\s*(' +
              numberPattern +
              ')\\s*岁(?:就|才|时)?(?:入行|入职|开始工作)(?:了)?$',
          ),
        ],
        [
          'mastery',
          new RegExp(
            '^(?:' + subjectPattern + ')(?:花了|用了)\\s*(' + numberPattern + ')\\s*年(?:才)?(?:出师|独当一面)(?:了)?$',
          ),
        ],
      ];
      for (const [topic, pattern] of patterns) {
        const match = clause.match(pattern),
          actual = match && chineseNumber(match[1]);
        const fact = known.find((item) => item.topic === topic);
        if (fact && actual !== null && actual !== undefined && actual !== fact.value) return fail(fact);
      }
    }
    if (question.topics.length === 1) {
      const topic = question.topics[0],
        fact = known.find((item) => item.topic === topic);
      const bare = value
        .trim()
        .match(new RegExp('^(?:今年|现在)?\\s*(' + numberPattern + ')\\s*' + topics[topic].unit + '[。！!…\\s]*$'));
      const actual = bare && chineseNumber(bare[1]);
      if (fact && actual !== null && actual !== undefined && actual !== fact.value) return fail(fact);
    }
    return { ok: true, reason: 'no-known-contradiction', semanticReview: 'not-guaranteed' };
  }

  function answer(input: FactContext = {}, violation: { factIds?: unknown } = {}) {
    const ids = strings(violation.factIds),
      matches = checked(input).filter((item) => ids.includes(item.id));
    if (matches.length !== 1) return null;
    const item = matches[0];
    const generated: Record<string, string> = {
      age: item.value + '岁。',
      tenure: '工龄' + item.value + '年。',
      entry: item.value + '岁入行。',
      mastery: '出师花了' + item.value + '年。',
    };
    const text = item.fact.answer === undefined ? generated[item.topic] : item.fact.answer;
    if (typeof text !== 'string' || !text.trim() || !validate(text, input).ok) return null;
    return { text, sourceIds: item.sourceIds, factIds: [item.id], kind: 'adaptation', evidenceKind: 'fact-adaptation' };
  }

  return { query, validate, answer, allowed };
}

export { createFacts };
