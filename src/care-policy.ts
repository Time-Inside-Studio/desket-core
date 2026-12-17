const HOUR = 3600000;
const clamp = (value: number, low = 0, high = 100) => Math.min(high, Math.max(low, Number(value) || 0));

export interface CareState {
  settings: { careMode?: string };
  lastUpdated: number;
  sleepOverride?: { until: number } | null;
  hunger: number;
  energy: number;
  cleanliness: number;
  interactions: Record<string, number>;
}

export function advance<State extends CareState>(state: State, now: number, offline: boolean, sleeping: (state: State, now: number) => boolean): State {
  const light = state.settings.careMode !== 'standard';
  let cursor = Math.max(state.lastUpdated, now - (offline && light ? 2 : 72) * HOUR);
  while (cursor < now) {
    const boundary = new Date(cursor);
    boundary.setMinutes(60, 0, 0);
    const end = Math.min(now, boundary.getTime(), state.sleepOverride && state.sleepOverride.until > cursor ? state.sleepOverride.until : Infinity);
    const hours = (end - cursor) / HOUR;
    state.hunger = clamp(state.hunger - hours * (light ? 1.5 : 3), light ? Math.min(state.hunger, 35) : 0);
    state.energy = clamp(state.energy + hours * (sleeping(state, cursor) ? 12 : light ? -0.6 : -1.2), light ? Math.min(state.energy, 30) : 0);
    state.cleanliness = clamp((state.cleanliness ?? 85) - hours * (light ? 1 : 2), light ? Math.min(state.cleanliness ?? 85, 40) : 0);
    cursor = end;
  }
  state.lastUpdated = now;
  return state;
}

export function ready(state: CareState, action: string, now: number, cooldowns: Record<string, number>): string {
  const defaults: Record<string, number> = { feed: 60000, pet: 10000, play: 60000 };
  const cooldown = cooldowns[action] ?? (defaults[action] || 0);
  if (Number.isFinite(state.interactions[action]) && now - state.interactions[action] < cooldown) return 'cooldown';
  if (action === 'play' && state.energy < 15) return 'tired';
  if (action === 'feed' && state.hunger > 94) return 'full';
  return '';
}

export function apply(state: CareState, action: string, now: number): void {
  state.interactions[action] = now;
  if (action === 'wine') state.energy = clamp(state.energy - 2);
  if (action === 'drink') state.energy = clamp(state.energy + 2);
  if (action === 'massage') state.energy = clamp(state.energy + 4);
  if (action === 'groom' || action === 'bath') state.cleanliness = clamp(state.cleanliness + (action === 'groom' ? 8 : 35));
  if (action === 'feed') state.hunger = clamp(state.hunger + 20);
  if (action === 'play') { state.energy = clamp(state.energy - 6); state.hunger = clamp(state.hunger - 3); }
}
