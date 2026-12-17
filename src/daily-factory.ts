import { copy } from './snapshot-value';

export interface DailyLine { text: string; emotion?: string; kind?: string; sourceIds?: string[]; [key: string]: unknown }
export interface HomeLine extends DailyLine { id: string; tag: string }
export interface DailyBehavior {
  actions: Record<string, Array<string | { text: string; emotion?: string }>>;
  home: HomeLine[];
  daily?: { evidence?: Record<string, string[]>; actions?: Record<string, string[][]>; cooldowns?: Record<string, number>; bathSteps?: string[] };
}
export interface DailyState {
  settings: { pose?: string; helmet?: boolean; [key: string]: unknown };
  story?: unknown; dialogueCursor?: Record<string, number>; careEnabled?: boolean;
  cleanliness: number; hunger: number; energy: number; sceneLocation?: string;
  activity?: { kind?: string; until: number } | null;
}
export interface DailyContext { settings: DailyState['settings']; story?: unknown; scene?: string }

export function createDaily<Result extends DailyLine>({ behavior, canon }: { behavior: DailyBehavior; canon: { annotateLocal: (line: DailyLine, context: DailyContext) => Result } }) {
  if (!behavior?.actions || !Array.isArray(behavior.home) || typeof canon?.annotateLocal !== 'function') throw new TypeError('日常行为上下文缺少资料或注解服务');
  behavior = copy(behavior);
  const annotate = (line: DailyLine, context: DailyContext) => canon.annotateLocal(copy(line), context);
  const evidence = behavior.daily?.evidence || {};
  const actions = behavior.daily?.actions || Object.fromEntries(Object.entries(behavior.actions).map(([key, lines]) => [key, lines.map(line => typeof line === 'string' ? [line, 'neutral'] : [line.text, line.emotion || 'neutral'])]));
  const cooldowns = { bath: 600000, ...behavior.daily?.cooldowns };
  const bathSteps = behavior.daily?.bathSteps?.length ? behavior.daily.bathSteps : ['准备洗澡。', '正在搓洗。', '冲洗干净。', '洗澡结束。'];
  actions.bath ||= [['洗澡结束，先擦干身体。', 'neutral']];
  function bathLine(state: DailyState, step: number): Result {
    return annotate({ text: bathSteps[step] || bathSteps[0], emotion: 'neutral', kind: 'adaptation', sourceIds: evidence.bath }, { settings: state.settings, story: state.story, scene: 'bath' });
  }
  function reaction(state: DailyState, key: string): Result {
    const lines = actions[key] || actions.bath;
    const index = (state.dialogueCursor?.['daily:' + key] || 0) % lines.length;
    state.dialogueCursor ??= {};
    state.dialogueCursor['daily:' + key] = (index + 1) % lines.length;
    return annotate({ text: lines[index][0], emotion: lines[index][1], kind: 'adaptation', sourceIds: evidence[key] || evidence.bath }, { settings: state.settings, story: state.story });
  }
  const pairs = behavior.home;
  function chooseHome(state: DailyState, previous = '', random = Math.random, now = Date.now()): Result {
    const hour = new Date(now).getHours();
    const tag = state.careEnabled !== false && state.cleanliness < 45 ? 'dirty' : state.careEnabled !== false && state.hunger < 45 ? 'hungry' : state.careEnabled !== false && state.energy < 40 ? 'tired' : state.sceneLocation === 'festival' ? 'festival' : ['sitting', 'back-sitting'].includes(state.settings.pose || '') ? 'sitting' : hour >= 22 || hour < 5 ? 'night' : hour < 10 ? 'morning' : state.activity?.kind === 'work' && state.activity.until > now ? (state.settings.helmet ? 'work' : 'break') : 'home';
    let candidates = pairs.filter(pair => pair.tag === tag && pair.id !== previous);
    if (!candidates.length) candidates = pairs.filter(pair => pair.tag === 'general' && pair.id !== previous);
    if (!candidates.length) candidates = pairs.filter(pair => pair.id !== previous);
    if (!candidates.length) candidates = pairs;
    const result = candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
    return annotate({ ...result, kind: 'adaptation' }, { settings: state.settings, story: state.story });
  }
  return { actions, evidence, cooldowns, reaction, pairs, chooseHome, bathSteps, bathLine };
}
