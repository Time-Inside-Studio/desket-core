export type Point = [number, number];
export type Matrix = [number, number, number, number, number, number];
export type Labels = { name: string; description?: string; localized?: Record<string, Partial<LabelsText>> };
type LabelsText = Pick<Labels, 'name' | 'description'>;
export type Asset = { file: string; width: number; height: number; restricted?: boolean };
export type Attachment = { asset: string; x: number; y: number; width?: number; height?: number; pivot?: Point };
type SlotValues = {
  attachment: string | null;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  order: number;
};
export type SlotPatch = Partial<SlotValues> & { attachments?: Record<string, Attachment | null> };
type SlotPatches = Record<string, SlotPatch | null>;
type TouchRegion = { id: string; points: Point[] };
export type Pose = Labels & {
  width: number;
  height: number;
  defaultOutfit: string;
  order: string[];
  slots: SlotPatches;
  anchors: { feet: Point; speech: Point } & Record<string, Point>;
  touchRegions?: TouchRegion[];
  touchFallback?: string;
};
type Outfit = Labels & { restricted?: boolean; poses: Record<string, SlotPatches> };
type Variant = Labels & {
  restricted?: boolean;
  outfits?: string[];
  poses: Record<string, SlotPatches>;
};
type VariantGroup = Labels & { id: string; default: string | null; options: Record<string, Variant> };
type Preset = Labels & { outfit: string; variants: Record<string, string | null> };
export type Track = {
  target: { slot: string; property: keyof SlotValues } | { anchor: string; property: 'x' | 'y' };
  interpolation?: 'step' | 'linear';
  keys: { time: number; value: number | string | boolean | null }[];
};
export type Clip = Labels & { duration: number; playback: 'loop' | 'once' | 'hold'; fps?: number; tracks: Track[] };
type SignalBindings = Record<string, string>;
export type Appearance = {
  version: 1;
  defaultPose: string;
  assets: Record<string, Asset>;
  slots: Record<string, Labels & { defaultAttachment: string; attachments: string[] }>;
  poses: Record<string, Pose>;
  outfits: Record<string, Outfit>;
  variantGroups?: VariantGroup[];
  presets?: Record<string, Preset>;
  clips?: Record<string, Clip>;
  motionBindings?: {
    default?: SignalBindings;
    poses?: Record<string, { default?: SignalBindings; outfits?: Record<string, SignalBindings> }>;
  };
};
type Selection = {
  pose?: string;
  outfit?: string;
  preset?: string;
  variants?: Record<string, string | null>;
  allowRestricted?: boolean;
};
type Slot = SlotValues & { attachments: Record<string, Attachment> };
export type ResolvedAppearance = {
  model: Appearance;
  pose: string;
  outfit: string;
  variants: Record<string, string | null>;
  allowRestricted: boolean;
  slots: Record<string, Slot>;
};
type Motion = { signal: string; elapsed: number };
export type FrameInput = {
  elapsed?: number;
  base?: Motion;
  expression?: Motion;
  blink?: Motion;
  mouth?: Motion & { signal: 'talk' | 'eat' };
  action?: { clip: string; elapsed: number };
};
export type Layer = { slot: string; asset: string; matrix: Matrix; opacity: number };
export type Frame = {
  pose: string;
  outfit: string;
  width: number;
  height: number;
  layers: Layer[];
  anchors: Record<string, Point>;
  touchRegions: TouchRegion[];
  touchFallback?: string;
};

const defaults: SlotValues = { attachment: null, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, visible: true, order: 0 };
const mouthCycle = [0, 1, 0, 2, 0, 0, 1, 0];
function get<T>(table: Record<string, T> | undefined, key: string | undefined): T | undefined {
  return table && key !== undefined && Object.hasOwn(table, key) ? table[key] : undefined;
}

export function resolveAppearance(model: Appearance, selection: Selection = {}): ResolvedAppearance {
  const { allowRestricted = false } = selection;
  const pose = selection.pose !== undefined && get(model.poses, selection.pose) ? selection.pose : model.defaultPose;
  const layout = model.poses[pose];
  const preset = get(model.presets, selection.preset);
  const requestedOutfit = selection.outfit ?? preset?.outfit;
  const wardrobe = get(model.outfits, requestedOutfit);
  const outfit = requestedOutfit !== undefined && wardrobe && get(wardrobe.poses, pose) && (allowRestricted || !wardrobe.restricted)
    ? requestedOutfit
    : layout.defaultOutfit;
  const slots: Record<string, Slot> = Object.create(null);
  for (const [order, id] of layout.order.entries()) {
    slots[id] = { ...defaults, order, attachment: model.slots[id].defaultAttachment, attachments: Object.create(null) };
  }

  function apply(patches: SlotPatches) {
    for (const [id, patch] of Object.entries(patches)) {
      const slot = slots[id];
      if (patch === null) {
        slot.visible = false;
        continue;
      }
      const { attachments, ...values } = patch;
      Object.assign(slot, values);
      for (const [name, attachment] of Object.entries(attachments ?? {})) {
        if (attachment === null) delete slot.attachments[name];
        else slot.attachments[name] = attachment;
      }
    }
  }

  apply(layout.slots);
  apply(model.outfits[outfit].poses[pose]);
  const variants: ResolvedAppearance['variants'] = Object.create(null);
  for (const group of model.variantGroups ?? []) {
    function eligible(key: string | null | undefined): key is string {
      const option = key == null ? undefined : get(group.options, key);
      return !!(option && get(option.poses, pose) && (allowRestricted || !option.restricted) &&
        (!option.outfits || option.outfits.includes(outfit)));
    }
    const override = get(selection.variants, group.id);
    const desired = override === undefined ? get(preset?.variants, group.id) : override;
    const variant = desired === null ? null : eligible(desired) ? desired : eligible(group.default) ? group.default : null;
    variants[group.id] = variant;
    if (variant !== null) apply(group.options[variant].poses[pose]);
  }
  return { model, pose, outfit, variants, allowRestricted, slots };
}

function elapsedTime(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function sampleTrack(track: Track, time: number) {
  const { keys, interpolation } = track;
  if (time < keys[0].time) return undefined;
  let min = 0;
  let max = keys.length;
  while (min + 1 < max) {
    const mid = (min + max) >>> 1;
    if (keys[mid].time <= time) min = mid;
    else max = mid;
  }
  const start = keys[min];
  const end = keys[max];
  if (interpolation !== 'linear' || !end) return start.value;
  const progress = (time - start.time) / (end.time - start.time);
  return Number(start.value) + (Number(end.value) - Number(start.value)) * progress;
}

export function evaluateFrame(resolved: ResolvedAppearance, input: FrameInput = {}): Frame {
  const { model, pose, outfit, allowRestricted } = resolved;
  const layout = model.poses[pose];
  const anchors: Record<string, Point> = Object.fromEntries(
    Object.entries(layout.anchors).map(([name, [x, y]]) => [name, [x, y]]),
  );
  const values: Record<string, SlotValues> = Object.create(null);
  function setAttachment(id: string, name: string | null) {
    if (values[id] && (name === null || get(resolved.slots[id].attachments, name))) values[id].attachment = name;
  }
  function applyClip(id: string | undefined, elapsed: number) {
    const clip = get(model.clips, id);
    if (!clip) return false;
    const time = elapsedTime(elapsed);
    if (clip.playback === 'once' && time >= clip.duration) return false;
    const position = clip.playback === 'loop' ? time % clip.duration : Math.min(time, clip.duration);
    for (const track of clip.tracks) {
      const { target } = track;
      const value = sampleTrack(track, position);
      if (value === undefined) continue;
      if ('anchor' in target) {
        const anchor = get(anchors, target.anchor);
        if (anchor) anchor[target.property === 'x' ? 0 : 1] = value as number;
      } else if (target.property === 'attachment') {
        setAttachment(target.slot, value as string | null);
      } else if (values[target.slot]) {
        Object.assign(values[target.slot], { [target.property]: value });
      }
    }
    return true;
  }
  function applyMotion(motion: Motion) {
    const specific = get(model.motionBindings?.poses, pose);
    const id = get(get(specific?.outfits, outfit), motion.signal) ??
      get(specific?.default, motion.signal) ?? get(model.motionBindings?.default, motion.signal);
    return applyClip(id, motion.elapsed);
  }

  for (const id of layout.order) values[id] = { ...resolved.slots[id] };
  const elapsed = elapsedTime(input.elapsed);
  const base = input.base ?? { signal: 'idle', elapsed };
  const sleeping = base.signal === 'sleep';
  const authoredBase = applyMotion(base);
  if (input.expression) applyMotion(input.expression);
  if (sleeping) {
    if (!authoredBase) setAttachment('eyes', 'asleep');
  } else {
    const blink = input.blink;
    if (blink) {
      if (!applyMotion(blink)) setAttachment('eyes', 'blink');
    } else if (elapsed % 5100 >= 4950) {
      if (!applyMotion({ signal: 'blink', elapsed: elapsed % 5100 - 4950 })) setAttachment('eyes', 'blink');
    }
    if (input.mouth && !applyMotion(input.mouth)) {
      const frame = mouthCycle[Math.floor(elapsedTime(input.mouth.elapsed) / 115) % mouthCycle.length];
      setAttachment('mouth', input.mouth.signal + '-' + frame);
    }
  }
  if (input.action) applyClip(input.action.clip, input.action.elapsed);

  const breathing = authoredBase ? 1 : 1 + Math.sin(elapsed / (sleeping ? 900 : 1300)) * 0.0025;
  const anchorOffset = anchors.feet[1] * (1 - breathing);
  const rootPoint = ([x, y]: Point): Point => [x, y * breathing + anchorOffset];
  const layers: Layer[] = [];
  const sorted = layout.order.slice().sort((a, b) => values[a].order - values[b].order);
  for (const id of sorted) {
    const slot = values[id];
    if (!slot.visible || slot.opacity === 0 || slot.attachment === null || slot.scaleX === 0 || slot.scaleY === 0) continue;
    const attachments = resolved.slots[id].attachments;
    const visibleAttachment = (name: string) => {
      const binding = get(attachments, name);
      return binding && (allowRestricted || !model.assets[binding.asset].restricted) ? binding : undefined;
    };
    const binding = visibleAttachment(slot.attachment) ?? visibleAttachment(model.slots[id].defaultAttachment);
    if (!binding) continue;
    const asset = model.assets[binding.asset];
    const [pivotX, pivotY] = binding.pivot ?? [asset.width / 2, asset.height / 2];
    const fitX = (binding.width ?? asset.width) / asset.width;
    const fitY = (binding.height ?? asset.height) / asset.height;
    const x = binding.x + pivotX * fitX + slot.x;
    const y = binding.y + pivotY * fitY + slot.y;
    const radians = slot.rotation * Math.PI / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const scaleX = fitX * slot.scaleX;
    const scaleY = fitY * slot.scaleY;
    const a = cos * scaleX;
    const b = sin * scaleX;
    const c = sin === 0 ? 0 : -sin * scaleY;
    const d = cos * scaleY;
    layers.push({
      slot: id,
      asset: binding.asset,
      matrix: [a, b * breathing, c, d * breathing, x - a * pivotX - c * pivotY,
        (y - b * pivotX - d * pivotY) * breathing + anchorOffset],
      opacity: slot.opacity,
    });
  }

  return {
    pose, outfit, width: layout.width, height: layout.height, layers,
    anchors: Object.fromEntries(Object.entries(anchors).map(([id, point]) => [id, rootPoint(point)])),
    touchRegions: (layout.touchRegions ?? []).map(region => ({ id: region.id, points: region.points.map(rootPoint) })),
    touchFallback: layout.touchFallback,
  };
}

export type FrameAPI = { resolveAppearance: typeof resolveAppearance; evaluateFrame: typeof evaluateFrame };

export function samplePlayerFace(input: { playerMs: number; speechMs: number; idleMs: number; speaking: boolean; sleeping: boolean }) {
  const { playerMs, speechMs, idleMs, speaking, sleeping } = input;
  const cycle = [0, 1, 0, 2, 0, 0, 1, 0];
  const step = Math.floor(Math.max(0, speechMs - 130) / 115);
  const turn = Math.floor(idleMs / 12000);
  return {
    mouth: speaking && !sleeping ? cycle[step % cycle.length] : 0,
    blink: !sleeping && playerMs % 5100 >= 4950,
    gaze: !sleeping && !speaking && turn > 0 && idleMs % 12000 < 600 ? (turn % 2 ? 'left' : 'right') : 'center',
  };
}

export function projectPlayerAnchor(point: Point, box: { x: number; y: number; width: number; height: number }, mirror: boolean): Point {
  return [box.x + box.width * (mirror ? 1 - point[0] : point[0]), box.y + box.height * point[1]];
}
