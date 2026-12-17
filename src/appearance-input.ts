import { normalize } from './appearance-meaning';

type LayerProject = {
  restricted?: boolean;
  states?: Array<{
    layers: Array<{
      slot: string;
      follow?: boolean;
      visible?: boolean;
      frames: string[];
      x?: number;
      y?: number;
      scale?: number;
      rotation?: number;
      opacity?: number;
    }>;
  }>;
};
type AppearanceNames = { outfitNames: Record<string, string>; poseNames: Record<string, string> };

export const locations = ['work', 'break', 'home', 'festival', 'bath'];
const signals = ['neutral', 'affection', 'intimate', 'explicit', 'cooling', 'ended'];

export function signature(project?: LayerProject | null) {
  return JSON.stringify({
    restricted: !!project?.restricted,
    layers: project?.states?.[0]?.layers.map((l) => ({
      slot: l.slot,
      follow: !!l.follow,
      visible: l.visible !== false,
      frames: l.frames,
      x: l.x || 0,
      y: l.y || 0,
      scale: l.scale ?? 1,
      rotation: l.rotation || 0,
      opacity: l.opacity ?? 1,
    })),
  });
}

export function createDecoder(names: AppearanceNames) {
  function decode(input: unknown): Record<string, unknown> | null {
    if (input === undefined || input === null) return null;
    const value = normalize(input as Parameters<typeof normalize>[0]) as Record<string, unknown>;
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !signals.includes(value.signal as string) ||
      !['present', 'action', 'instruction', 'noncurrent'].includes(value.basis as string)
    )
      throw Error('invalid-appearance-signal');
    for (const [key, values] of Object.entries({
      outfit: Object.keys(names.outfitNames),
      wear: ['full', 'shirtless'],
      pose: Object.keys(names.poseNames),
      location: locations,
      surface: ['dry', 'sweaty', 'wet'],
      arousal: ['normal', 'aroused'],
      control: ['pause', 'resume'],
      timing: ['start', 'after-action'],
    })) {
      if (value[key] !== undefined && !values.includes(value[key] as string)) throw Error('invalid-appearance-' + key);
    }
    if (value.opening !== undefined && !['open', 'closed'].includes(value.opening as string))
      throw Error('invalid-opening');
    if (
      value.substate !== undefined &&
      (typeof value.substate !== 'string' || !value.substate.trim() || value.substate.length > 200)
    )
      throw Error('invalid-substate');
    if (
      value.steps !== undefined &&
      (!Array.isArray(value.steps) || value.steps.length > 16 || value.steps.some((s) => s?.steps !== undefined))
    )
      throw Error('invalid-appearance-steps');
    const result = Object.fromEntries(
      Object.entries(value).filter(([k]) =>
        [
          'signal',
          'basis',
          'outfit',
          'wear',
          'pose',
          'location',
          'surface',
          'arousal',
          'control',
          'timing',
          'opening',
          'substate',
          'meaning',
        ].includes(k),
      ),
    );
    if (Array.isArray(value.steps)) result.steps = value.steps.map(decode);
    return result;
  }
  return decode;
}
