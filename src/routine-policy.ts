export class Behavior {
  phase = 'idle';
  until = 0;
  phaseId = 0;
  constructor(private random: () => number = Math.random) {}
  reset(now = 0): void { this.phase = 'idle'; this.until = now + 12000; this.phaseId++; }
  step(now: number, { free = false, paused = false, tired = false }: { free?: boolean; paused?: boolean; tired?: boolean } = {}): string {
    if (!free) { this.reset(now); return 'fixed'; }
    if (paused) { this.until = Math.max(this.until, now + 4000); return 'paused'; }
    if (now >= this.until) {
      const roll = this.random();
      this.phase = tired ? 'sit' : this.phase === 'walk' ? 'idle' : roll < 0.58 ? 'walk' : roll < 0.82 ? 'sit' : 'idle';
      this.phaseId++;
      this.until = now + (this.phase === 'walk' ? 4500 + this.random() * 5500 : 16000 + this.random() * 18000);
    }
    return this.phase;
  }
}

export interface OrientationOptions {
  free?: boolean; phase?: string; phaseId?: number; pose?: string; outfit?: string;
  sleeping?: boolean; walking?: boolean; speaking?: boolean;
  available?: Record<string, { bodies: Record<string, unknown> }>;
}

export class Orientation {
  phaseKey: string | null = null;
  back = false;
  frontUntil = 0;
  constructor(private random: () => number = Math.random) {}
  attend(now: number, duration = 0): void { this.frontUntil = Math.max(this.frontUntil, now + duration + 2000); }
  choose(now: number, { free = false, phase = 'idle', phaseId = 0, pose = 'standing', outfit = 'work', sleeping = false, walking = false, speaking = false, available }: OrientationOptions = {}): string {
    if (sleeping) return 'sitting';
    if (!free) { this.phaseKey = null; return pose; }
    const base = phase === 'sit' ? 'sitting' : 'standing', key = phase + ':' + phaseId;
    if (key !== this.phaseKey) { this.phaseKey = key; this.back = ['idle', 'sit'].includes(phase) && this.random() < 0.25; }
    if (speaking) this.attend(now);
    const back = 'back-' + base;
    return this.back && !walking && !speaking && now >= this.frontUntil && available?.[back]?.bodies[outfit] ? back : base;
  }
}

export function automaticSleep(state: { settings: { autoSleep?: boolean; sleepStart: number; sleepEnd: number } }, now: number): boolean {
  if (!state.settings.autoSleep) return false;
  const hour = new Date(now).getHours(), { sleepStart, sleepEnd } = state.settings;
  return sleepStart < sleepEnd ? hour >= sleepStart && hour < sleepEnd : sleepStart > sleepEnd ? hour >= sleepStart || hour < sleepEnd : false;
}
