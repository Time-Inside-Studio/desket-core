import { careCheckpoint } from './portable-profile';
import * as care from './care-policy';
import { DEFAULT_CHAT_TOKENS, outputLimit } from './generation-limits';
import { modelPrompts } from './model-prompts';
import { resolve as resolvePersona } from './persona-defaults';
import { createRoleInteractions, type RoleInteractionServices, type RoleInteractionState, type RoleInteractionResult, type RoleCarePolicy } from './role-interactions';
import { createRoleSettings, type RoleSettings } from './role-settings';

export interface RoleSnapshot extends RoleInteractionState {
  careAnchor?: ReturnType<typeof careCheckpoint>;
  version: number;
  onboarded: boolean;
  settings: RoleSettings;
  story: unknown;
  character: { address: string; relationship: string; catchphrase: string; notes: string };
  ai: { baseUrl: string; model: string; prompt: string; notes: string; persona: string; maxOutputTokens: number;
    sampling?: import('./model-wire').ModelSampling;
    reasoningEffort?: import('./model-providers').ReasoningEffort;
    vision: string; visionVerified: boolean; visionTarget: string };
  personaSource: { characterId: string; value: string };
  dialogueCursor: Record<string, number>;
  dialogueRecent: string[];
  events: { id: string; text: string; time: number }[];
  bounds: { x: number; y: number } | null;
  history: { role: string; content: string }[];
}

type Services = RoleInteractionServices<RoleSnapshot> & {
  canon: {
    companionStory(input?: unknown): unknown;
    annotateLocal(line: RoleInteractionResult, context: { settings: RoleSettings; story: unknown }): RoleInteractionResult;
  };
};
export type RoleStateOptions = Parameters<typeof createRoleSettings>[0] & {
  characterId: string;
  persona: Parameters<typeof resolvePersona>[2];
  service<Key extends keyof Services>(key: Key): Services[Key];
  carePolicy?: RoleCarePolicy<RoleSnapshot>;
  sleepPolicy?(state: RoleSnapshot, now: number): boolean;
  now(): number;
};

export function clamp(value: unknown, lower: number, upper: number) {
  return Math.min(upper, Math.max(lower, Number(value) || 0));
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}
function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }

export function createRoleState(options: RoleStateOptions) {
  const { characterId, persona, service, now: clock } = options;
  const settings = createRoleSettings(options);
  const interactions = createRoleInteractions<RoleSnapshot>({ ...options, carePolicy: options.carePolicy ?? { ...care, enabled: true } });
  function defaults(now = clock()): RoleSnapshot {
    return {
      version: 4, onboarded: false, lastUpdated: now, hunger: 76, energy: 84, cleanliness: 85,
      interactions: {}, dialogueCursor: {}, sleepOverride: null, bounds: null, settings: settings.defaultSettings(),
      dialogueRecent: [], recentTouch: null, events: [], character: { address: '', relationship: '', catchphrase: '', notes: '' },
      story: service('canon').companionStory(),
      ai: { baseUrl: '', model: '', prompt: '', notes: '', persona: persona.defaultPersona, maxOutputTokens: DEFAULT_CHAT_TOKENS,
        vision: 'unknown', visionVerified: false, visionTarget: '' },
      personaSource: { characterId, value: persona.defaultPersona }, history: [],
    };
  }

  function normalize(value: unknown, now = clock()) {
    const state = defaults(now), saved = record(value);
    state.onboarded = typeof saved.onboarded === 'boolean' ? saved.onboarded : !!saved.version;
    for (const key of ['hunger', 'energy', 'cleanliness'] as const) {
      if (finite(saved[key])) state[key] = clamp(saved[key], 0, 100);
    }
    if (finite(saved.lastUpdated)) state.lastUpdated = Math.min(now, saved.lastUpdated);
    if (saved.careAnchor) {
      try { state.careAnchor = careCheckpoint(record(saved.careAnchor)); } catch { /* keep the local simulation */ }
    }
    const timestamps = record(saved.interactions);
    for (const key of ['feed', 'pet', 'play', ...Object.keys(service('daily').cooldowns)]) {
      if (finite(timestamps[key])) state.interactions[key] = Math.min(now, timestamps[key]);
    }
    const override = record(saved.sleepOverride);
    if (typeof override.value === 'boolean' && finite(override.until) && override.until > now) {
      state.sleepOverride = { value: override.value, until: override.until };
    }
    state.settings = settings.validateSettings(saved.settings, state.settings);
    if (Array.isArray(saved.dialogueRecent)) state.dialogueRecent = saved.dialogueRecent.filter(line => typeof line === 'string').slice(-6);
    const touch = record(saved.recentTouch);
    if (typeof touch.part === 'string' && finite(touch.time)) {
      state.recentTouch = { part: touch.part, time: touch.time, count: clamp(touch.count, 0, 20) };
    }
    if (Array.isArray(saved.events)) {
      state.events = saved.events.filter(event => typeof event?.id === 'string' && typeof event.text === 'string' && finite(event.time))
        .slice(-30).map(event => ({ id: event.id.slice(0, 60), text: event.text.slice(0, 300), time: event.time }));
    }
    for (const [key, count] of Object.entries(record(saved.dialogueCursor)).slice(0, 200)) {
      if (/^[a-z:]+$/.test(key) && typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) state.dialogueCursor[key] = count % 1000;
    }
    const character = record(saved.character);
    for (const key of Object.keys(state.character) as (keyof RoleSnapshot['character'])[]) {
      if (typeof character[key] === 'string') state.character[key] = character[key].slice(0, 600);
    }
    state.story = service('canon').companionStory(saved.story);
    const bounds = record(saved.bounds);
    if (finite(bounds.x) && finite(bounds.y)) state.bounds = { x: Math.round(bounds.x), y: Math.round(bounds.y) };
    const ai = record(saved.ai);
    for (const key of ['baseUrl', 'model', 'notes', 'vision', 'visionTarget'] as const) {
      if (typeof ai[key] === 'string') state.ai[key] = ai[key].slice(0, key === 'notes' ? 1200 : 500);
    }
    try { state.ai.prompt = modelPrompts.validate(ai.prompt ?? ''); } catch { state.ai.prompt = ''; }
    const selected = resolvePersona({ ai, personaSource: record(saved.personaSource) }, characterId, persona);
    state.ai.persona = selected.value;
    state.personaSource = selected.source;
    if (typeof ai.maxOutputTokens === 'number') {
      try { state.ai.maxOutputTokens = outputLimit(ai.maxOutputTokens); } catch { state.ai.maxOutputTokens = DEFAULT_CHAT_TOKENS; }
    }
    if (!['unknown', 'supported', 'unsupported'].includes(state.ai.vision)) state.ai.vision = 'unknown';
    state.ai.visionVerified = state.ai.vision === 'supported' && ai.visionVerified === true && /^[a-f0-9]{64}$/.test(state.ai.visionTarget);
    if (Array.isArray(saved.history)) {
      state.history = saved.history.filter(row => ['user', 'assistant'].includes(row?.role) && typeof row.content === 'string')
        .slice(-12).map(row => ({ role: row.role, content: row.content.slice(0, row.role === 'assistant' ? 40000 : 2000) }));
    }
    return state;
  }

  function checked<Args extends unknown[]>(action: (state: RoleSnapshot, ...args: Args) => RoleInteractionResult, trackCare = false) {
    return (state: RoleSnapshot, ...args: Args) => {
      const previousSleep = state.sleepOverride;
      const key = String(args[0]);
      const previousAction = state.interactions[key];
      const line = action(state, ...args);
      if (trackCare && (state.interactions[key] !== previousAction ||
          (previousSleep !== state.sleepOverride && ['rest', 'schedule', 'sitChat'].includes(key)))) {
        state.careAnchor = careCheckpoint(state);
      }
      return service('canon').annotateLocal(line, { settings: state.settings, story: state.story });
    };
  }
  return { ...settings, defaults, normalize, ...interactions, interact: checked(interactions.interact, true), partInteract: checked(interactions.partInteract) };
}

export function effective(state: { sceneLocation?: unknown; activity?: { until?: number } | null; [key: string]: unknown },
  session: { effective(state: object): Record<string, unknown>; location?: unknown } | null, now = Date.now()) {
  const stats = session ? session.effective(state) : { ...state };
  const scene = session?.location || state.sceneLocation || 'home';
  const activity = state.activity?.until !== undefined && state.activity.until > now ? state.activity : null;
  return { stats: { ...stats, sceneLocation: scene, activity }, scene, activity };
}
