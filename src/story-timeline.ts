type Source = { id: string; locator: string };
type Entity = { id: string; name: string };
type StoryEvent = { id: string; text: string; sourceIds: string[]; knowledge: { entityId: string; knownFrom: string }[] };
type StoryNode = Entity & { parentId: string | null; routeId: string; order: number; eventIds: string[] };
type Visibility = { fromNode?: string; untilNode?: string; routes?: string[]; requiresEvents?: string[]; knownBy: string[] };
type Entry = { id: string; text: string; visibility: Visibility; sourceIds: string[]; keywords?: string[] };
export type StoryTimeline = {
  format: 'desket-story-timeline'; version: 1; collectionId: string; timelineId: string;
  defaultNodeId: string; playerId: string; entities: Entity[]; routes: Entity[];
  nodes: StoryNode[]; events: StoryEvent[]; entries: Entry[]; sources: Source[];
};
const fields = ['relationship', 'attitude', 'address', 'speech', 'goal'] as const;
type Traits = Partial<Record<typeof fields[number], string>>;
type StoryVoice = {
  personality: string;
  habits: string;
  rhythm: string;
  catchphrases: string[];
  examples: { cue: string; line: string }[];
  sourceIds: string[];
};
export type StoryStates = {
  format: 'desket-story-states'; version: 1; collectionId: string; timelineId: string;
  characterId: string; entityId: string; playerId: string; base: string; sourceIds: string[];
  routeIds?: string[];
  voice?: StoryVoice;
  states: { nodeId: string; changes: Traits; sourceIds: string[] }[];
};

function check(valid: unknown, field: string): asserts valid {
  if (!valid) throw Error('Invalid story ' + field);
}
function id(value: string) {
  check(typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,160}$/.test(value), 'id');
  return value;
}
function text(value: string, field: string, max = 1000) {
  check(typeof value === 'string' && value.trim() && value.length <= max, field);
}
function index<T extends { id: string }>(rows: T[], field: string) {
  check(Array.isArray(rows) && rows.length <= 10000, field);
  const result = new Map<string, T>();
  for (const row of rows) {
    check(row && !result.has(id(row.id)), field + ' duplicate');
    result.set(row.id, row);
  }
  return result;
}
function refs(values: string[], table: Map<string, unknown>, field: string, empty = false) {
  check(Array.isArray(values) && (empty || values.length) && new Set(values).size === values.length, field);
  for (const value of values) check(table.has(value), field + ' ' + value);
}

export function validateStates(card: StoryStates, characterId: string) {
  check(card?.format === 'desket-story-states' && card.version === 1 && id(card.characterId) === characterId, 'character');
  for (const value of [card.collectionId, card.timelineId, card.entityId, card.playerId]) id(value);
  text(card.base, 'base', 3000);
  if (card.routeIds !== undefined) {
    check(Array.isArray(card.routeIds) && card.routeIds.length <= 10000, 'routeIds');
    card.routeIds.forEach(id);
  }
  if (card.voice !== undefined) {
    const voice = card.voice;
    check(voice && typeof voice === 'object', 'voice');
    for (const field of ['personality', 'habits', 'rhythm'] as const) text(voice[field], 'voice.' + field, 500);
    check(Array.isArray(voice.catchphrases) && voice.catchphrases.length <= 8, 'voice.catchphrases');
    for (const phrase of voice.catchphrases) text(phrase, 'voice.catchphrase', 120);
    check(Array.isArray(voice.examples) && voice.examples.length >= 1 && voice.examples.length <= 6, 'voice.examples');
    for (const example of voice.examples) {
      text(example?.cue, 'voice.cue', 80);
      text(example?.line, 'voice.line', 160);
    }
  }
  check(Array.isArray(card.states) && card.states.length <= 10000, 'states');
  const seen = new Set<string>();
  for (const state of card.states) {
    check(!seen.has(id(state.nodeId)), 'duplicate state');
    seen.add(state.nodeId);
    check(state.changes && Object.keys(state.changes).length, 'changes');
    for (const [key, value] of Object.entries(state.changes)) {
      check(fields.some(field => field === key), 'field ' + key);
      text(value, key, 500);
    }
  }
  for (const row of [card, ...card.states, ...(card.voice ? [card.voice] : [])]) {
    check(Array.isArray(row.sourceIds) && row.sourceIds.length, 'sources');
    row.sourceIds.forEach(id);
  }
}

export function compileTimeline(data: StoryTimeline) {
  check(data?.format === 'desket-story-timeline' && data.version === 1, 'timeline');
  id(data.collectionId);
  id(data.timelineId);
  const nodes = index(data.nodes, 'nodes');
  const routes = index(data.routes, 'routes');
  const entities = index(data.entities, 'entities');
  const events = index(data.events, 'events');
  const sources = index(data.sources, 'sources');
  index(data.entries, 'entries');
  check(entities.has(data.playerId) && nodes.has(data.defaultNodeId), 'defaults');
  for (const item of [...data.routes, ...data.entities, ...data.nodes]) text(item.name, 'name', 120);
  for (const source of data.sources) text(source.locator, 'locator');
  const parent = new Map<string, string | null>();
  const occurs = new Map<string, string>();
  const roots = data.nodes.filter(node => node.parentId === null);
  check(roots.length === 1, 'root');
  for (const node of data.nodes) {
    check(routes.has(node.routeId) && Number.isSafeInteger(node.order), 'route/order');
    check(node.parentId === null || nodes.has(node.parentId), 'parent');
    parent.set(node.id, node.parentId);
    refs(node.eventIds, events, 'event', true);
    for (const event of node.eventIds) {
      check(!occurs.has(event), 'repeated event ' + event);
      occurs.set(event, node.id);
    }
  }
  function pathTo(nodeId: string) {
    check(nodes.has(nodeId), 'node ' + nodeId);
    const path = new Set<string>();
    for (let key: string | null = nodeId; key !== null; key = parent.get(key)!) {
      check(path.size < 512 && !path.has(key), 'cycle or depth');
      path.add(key);
    }
    return path;
  }
  for (const node of data.nodes) pathTo(node.id);
  for (const event of data.events) {
    text(event.text, 'event');
    refs(event.sourceIds, sources, 'source');
    const origin = occurs.get(event.id);
    check(origin && Array.isArray(event.knowledge) && event.knowledge.length, 'event knowledge');
    for (const item of event.knowledge) {
      check(entities.has(item.entityId) && pathTo(item.knownFrom).has(origin), 'knownFrom ' + event.id);
    }
  }
  for (const entry of data.entries) {
    text(entry.text, 'entry');
    refs(entry.sourceIds, sources, 'source');
    const rule = entry.visibility;
    check(rule && Object.keys(rule).every(key => ['fromNode','untilNode','routes','requiresEvents','knownBy'].includes(key)), 'visibility');
    refs(rule.knownBy, entities, 'knownBy');
    if (rule.routes !== undefined) refs(rule.routes, routes, 'routes');
    if (rule.requiresEvents !== undefined) refs(rule.requiresEvents, events, 'requiresEvents');
    const from = rule.fromNode === undefined ? roots[0].id : rule.fromNode;
    check(nodes.has(from), 'fromNode');
    if (rule.untilNode !== undefined) check(rule.untilNode !== from && pathTo(rule.untilNode).has(from), 'untilNode');
    if (entry.keywords !== undefined) {
      check(Array.isArray(entry.keywords) && entry.keywords.length, 'keywords');
      for (const word of entry.keywords) text(word, 'keyword', 100);
    }
  }
  function bind(card: StoryStates, characterId: string) {
    validateStates(card, characterId);
    check(card.collectionId === data.collectionId && card.timelineId === data.timelineId &&
      card.playerId === data.playerId && entities.has(card.entityId) && card.entityId !== card.playerId, 'identity');
    refs(card.sourceIds, sources, 'base source');
    if (card.routeIds) refs(card.routeIds, routes, 'character route', true);
    if (card.voice) refs(card.voice.sourceIds, sources, 'voice source');
    const voice = card.voice && {
      personality: card.voice.personality, habits: card.voice.habits, rhythm: card.voice.rhythm,
      catchphrases: card.voice.catchphrases, examples: card.voice.examples.map(({ cue, line }) => ({ cue, line })),
    };
    const changes = new Map<string, Traits>();
    for (const state of card.states) {
      check(nodes.has(state.nodeId), 'state node ' + state.nodeId);
      refs(state.sourceIds, sources, 'state source');
      changes.set(state.nodeId, state.changes);
    }
    check(changes.get(roots[0].id)?.relationship, 'initial relationship');
    const ownRoutes = new Set(card.routeIds);
    const related = new Set(changes.keys());
    for (const node of data.nodes) {
      if (ownRoutes.has(node.routeId)) for (const step of pathTo(node.id)) related.add(step);
    }
    // A bystander can learn about another route later than the participants.
    const highlights = new Map<string, string>();
    for (const event of data.events) {
      for (const { entityId, knownFrom } of event.knowledge) {
        if (entityId !== card.entityId) continue;
        related.add(knownFrom);
        if (!highlights.has(knownFrom)) highlights.set(knownFrom, event.text);
      }
    }
    const choices = [...data.nodes].sort((a,b) => a.order - b.order).map(node => {
      const route = routes.get(node.routeId)!.name;
      return {
        id: node.id, label: route + ' · ' + node.name, name: node.name, route,
        related: related.has(node.id), highlight: highlights.get(node.id),
        key: [data.collectionId, data.timelineId, card.entityId, card.playerId, node.id].join('/'),
      };
    });
    function resolve(nodeId = data.defaultNodeId, query = '') {
      const path = pathTo(nodeId);
      const node = nodes.get(nodeId)!;
      const traits: Traits = {};
      const known = new Map<string,string>();
      for (const step of [...path].reverse()) {
        Object.assign(traits, changes.get(step));
        for (const eventId of nodes.get(step)!.eventIds) {
          const event = events.get(eventId)!;
          if (event.knowledge.some(item => item.entityId === card.entityId && path.has(item.knownFrom))) {
            known.set(eventId, event.text);
          }
        }
      }
      const entries = data.entries.filter(({ visibility: rule, keywords }) =>
        rule.knownBy.includes(card.entityId) && (!rule.fromNode || path.has(rule.fromNode)) &&
        (!rule.untilNode || !path.has(rule.untilNode)) && (!rule.routes || rule.routes.includes(node.routeId)) &&
        (!rule.requiresEvents || rule.requiresEvents.every(event => known.has(event))) &&
        (!keywords || keywords.some(word => query.toLowerCase().includes(word.toLowerCase()))));
      const context = {
        character: entities.get(card.entityId)!.name, player: entities.get(card.playerId)!.name, base: card.base,
        ...(voice ? { voice } : {}),
        ...traits, experiences: [...known.values()].slice(-20), lore: entries.slice(0, 20).map(entry => entry.text),
      };
      return { context, eventIds: [...known.keys()], entryIds: entries.map(entry => entry.id) };
    }
    return { choices, resolve };
  }
  return { bind };
}
