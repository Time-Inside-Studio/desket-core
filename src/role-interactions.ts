import { automaticSleep } from './routine-policy';

const HOUR = 3600000;

export interface RoleInteractionState {
  lastUpdated: number;
  hunger: number;
  energy: number;
  cleanliness: number;
  interactions: Record<string, number>;
  sleepOverride: { value: boolean; until: number } | null;
  settings: { pose: string; outfit: string; careMode: string; autoSleep: boolean; sleepStart: number; sleepEnd: number };
  character: { address: string };
  recentTouch: { part: string; time: number; count: number } | null;
}

export interface RoleInteractionResult {
  text: string;
  part?: string;
  scene?: unknown;
  outfit?: unknown;
  helmet?: unknown;
  [key: string]: unknown;
}

export interface RoleInteractionServices<State extends RoleInteractionState> {
  dialogue: {
    action(state: State, key: string): RoleInteractionResult;
    context(state: State, key: string, result?: RoleInteractionResult): RoleInteractionResult;
    part(state: State, part: string, pose: string): RoleInteractionResult & { part: string };
  };
  daily: {
    cooldowns: Record<string, number>;
    reaction(state: State, action: string): RoleInteractionResult;
  };
}

export interface RoleCarePolicy<State extends RoleInteractionState> {
  enabled: boolean;
  advance(state: State, now: number, offline: boolean, sleeping: (state: State, now: number) => boolean): unknown;
  ready(state: State, action: string, now: number, cooldowns: Record<string, number>): string;
  apply(state: State, action: string, now: number): unknown;
}

export interface RoleInteractionOptions<State extends RoleInteractionState> {
  service<Key extends keyof RoleInteractionServices<State>>(key: Key): RoleInteractionServices<State>[Key];
  carePolicy: RoleCarePolicy<State>;
  art: { poses: Record<string, { bodies: Record<string, unknown> }> };
  appearance: { outfitNames: Record<string, unknown> };
  sleepPolicy?: (state: State, now: number) => boolean;
  now?: () => number;
}

export function createRoleInteractions<State extends RoleInteractionState>({ service, carePolicy, art, appearance, sleepPolicy, now: clock = Date.now }: RoleInteractionOptions<State>) {
  function sleeping(state: State, now = clock()): boolean {
    if (state.sleepOverride && state.sleepOverride.until > now) return state.sleepOverride.value;
    return sleepPolicy ? sleepPolicy(state, now) : automaticSleep(state, now);
  }

  function advance(state: State, now = clock(), offline = false): State {
    carePolicy.advance(state, now, offline, sleeping);
    if (state.sleepOverride && state.sleepOverride.until <= now) state.sleepOverride = null;
    return state;
  }

  function interact(state: State, action: string, now = clock()): RoleInteractionResult {
    advance(state, now);
    if (Object.hasOwn(service('daily').cooldowns, action)) {
      if (sleeping(state, now)) return { ...service('dialogue').action(state, 'sleep'), expression: 'sleep', applied: false };
      const ready = carePolicy.enabled && !carePolicy.ready(state, action, now, service('daily').cooldowns);
      const result = { ...service('daily').reaction(state, action), applied: ready, carePaused: !carePolicy.enabled };
      if (!carePolicy.enabled) return result;
      if (!ready) return { ...result, text: action === 'bath' ? '刚洗过。先把毛吹干，再忙别的。' : '刚才已经弄过了，歇一会儿再来。', emotion: 'neutral' };
      carePolicy.apply(state, action, now);
      return result;
    }
    if (action === 'sitChat') {
      if (!art.poses.sitting?.bodies[state.settings.outfit]) return { ...service('dialogue').action(state, 'hello'), applied: false };
      state.settings.pose = 'sitting';
      state.sleepOverride = { value: false, until: now + 2 * HOUR };
      return { ...service('dialogue').context(state, 'familiar'), animation: 'talk' };
    }
    if (action === 'festival') {
      if (!appearance.outfitNames.matsuri) return { ...service('dialogue').action(state, 'hello'), applied: false };
      state.settings.outfit = 'matsuri';
      return { ...service('dialogue').action(state, 'festival'), expression: 'happy', outfit: 'matsuri' };
    }
    if (action === 'rest') {
      state.sleepOverride = { value: !sleeping(state, now), until: now + 2 * HOUR };
      return { ...service('dialogue').action(state, state.sleepOverride.value ? 'rest' : 'wake'), expression: state.sleepOverride.value ? 'sleep' : 'neutral', outfit: state.settings.outfit };
    }
    if (action === 'schedule') { state.sleepOverride = null; return { ...service('dialogue').action(state, 'schedule'), expression: 'neutral' }; }
    if (!['feed', 'pet', 'play', 'hello'].includes(action)) throw new Error('未知互动');
    if (action === 'hello') {
      const result = sleeping(state, now) ? service('dialogue').action(state, 'sleep') : carePolicy.enabled && state.hunger < (state.settings.careMode === 'light' ? 45 : 25) ? service('dialogue').action(state, 'hungry') : service('dialogue').context(state, 'familiar');
      if (!sleeping(state, now) && state.character.address.trim()) result.text = state.character.address.trim().slice(0, 24) + '，' + result.text.replace(/^……/, '');
      return { ...result, expression: sleeping(state, now) ? 'sleep' : 'neutral' };
    }
    if (sleeping(state, now)) return { ...service('dialogue').action(state, 'sleep'), expression: 'sleep' };
    if (!carePolicy.enabled) return { ...service('dialogue').action(state, action), applied: false, carePaused: true, expression: action === 'pet' ? 'shy' : 'happy' };
    const blocked = carePolicy.ready(state, action, now, {});
    if (blocked) return { ...service('dialogue').action(state, blocked), applied: false, expression: blocked === 'tired' ? 'sad' : blocked === 'full' ? 'happy' : 'neutral' };
    carePolicy.apply(state, action, now);
    return { ...service('dialogue').action(state, action), expression: action === 'pet' ? 'shy' : 'happy', animation: action === 'feed' ? 'eat' : action === 'play' ? 'bounce' : null, ...(action === 'play' ? { effects: { activitySweat: true } } : {}) };
  }

  function partInteract(state: State, part: string, now = clock(), pose = state.settings.pose): RoleInteractionResult {
    advance(state, now);
    const result = service('dialogue').part(state, part, pose);
    part = result.part;
    const touch = state.recentTouch;
    const same = (touch?.part === 'head' || touch?.part === 'crown' ? 'crown' : touch?.part) === part && touch !== null && now - touch.time < 6000;
    state.recentTouch = { part, time: now, count: same && touch ? touch.count + 1 : 1 };
    const override = (key: string) => ({ ...service('dialogue').context(state, key, result), touchOverride: key, part, scene: result.scene, outfit: result.outfit, helmet: result.helmet });
    if (state.recentTouch.count >= 3) return override('repeat');
    if (sleeping(state, now)) return override('sleep');
    if (carePolicy.enabled && state.interactions.feed && now - state.interactions.feed < 5 * 60000 && ['abdomen', 'chest'].includes(part)) return override('afterMeal');
    if (carePolicy.enabled && state.energy < (state.settings.careMode === 'light' ? 40 : 20)) return override('tired');
    if (carePolicy.enabled && state.hunger < (state.settings.careMode === 'light' ? 45 : 25) && ['abdomen', 'chest'].includes(part)) return override('hungry');
    return result;
  }

  return { sleeping, advance, interact, partInteract };
}
