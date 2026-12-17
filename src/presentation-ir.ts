export const PRESENTATION_IR_VERSION = 1;

type Point = { x: number; y: number };
type Effect = { faceUntil?: number; activityUntil?: number; suppressFaceUntil?: number; expressionFace?: boolean };
export type PresentationLayer = Point & {
  assetId: string;
  frames?: (string | null)[];
  fps?: number;
  width?: number;
  height?: number;
  centered?: boolean;
  scale?: number;
  rotation?: number;
  opacity: number;
  dynamic: boolean;
  effect?: Effect;
};

type Scene = {
  width: number; height: number; contentTop: number;
  pose: string; outfit: string; substate: string;
  assetRevision: number; allowRestricted: boolean;
  anchors: Record<string, Point>;
};
type Variant<Layer> = {
  layers: Layer[]; blinkLayers: Layer[];
  speakingLayers: Layer[]; speakingBlinkLayers: Layer[];
  mouthLayers: Layer[][]; blinkMouthLayers: Layer[][];
};
type Groups<Layer> = {
  layers: Layer[]; blinkLayers?: Layer[]; gazeLayers?: Layer[][];
  expressions?: Record<string, Variant<Layer>>;
};
export type PresentationIR = Scene & Groups<number> & {
  version: typeof PRESENTATION_IR_VERSION;
  assets: string[];
  pool: PresentationLayer[];
};

type Face = { eyes: string; mouth: string };
type Candidates<Selection extends Face> = {
  idle: Selection; blink: boolean; gaze: boolean;
  emotions: string[];
  select(emotion: string): { resting: Selection; speaking: Selection };
  layers(face: Selection): PresentationLayer[];
  allowed(assetId: string): boolean;
};

function bounded(value: number, limit = 1000000) {
  return Number.isFinite(value) && Math.abs(value) <= limit;
}

export function compilePresentationIR<Selection extends Face>(scene: Scene, source: Candidates<Selection>): PresentationIR {
  const { width, height, pose, outfit, substate, contentTop, assetRevision, allowRestricted } = scene;
  if (![width, height].every(size => Number.isInteger(size) && size >= 1 && size <= 4096) || !bounded(contentTop) ||
      !Number.isSafeInteger(assetRevision) || assetRevision < 0 || Object.keys(scene.anchors).length > 128 || source.emotions.length > 32) {
    throw Error('presentation-invalid-scene');
  }
  const anchors = Object.fromEntries(Object.entries(scene.anchors).map(([name, point]) => {
    if (![point.x, point.y].every(value => value >= 0 && value <= 1)) throw Error('presentation-invalid-anchor');
    return [name, { x: point.x, y: point.y }];
  }));
  const assets = new Set<string>();
  const pool: PresentationLayer[] = [];
  const indices = new Map<string, number>();
  let count = 0;
  function asset(id: string | null) {
    if (!id || !source.allowed(id)) return null;
    if (typeof id !== 'string' || id.length > 512 || /^(?:[a-z]:[/\\]|[a-z]+:\/\/|file:|[/\\])/i.test(id) || id.split(/[/\\]/).includes('..')) {
      throw Error('presentation-invalid-asset');
    }
    assets.add(id);
    return id;
  }
  function group(face: Selection): number[] {
    const layers = source.layers(face);
    count += layers.length;
    if (layers.length > 4096 || count > 65536) throw Error('presentation-too-many-layers');
    const result: number[] = [];
    for (const layer of layers) {
      const { x, y, width, height, centered, scale, rotation, opacity, dynamic, fps, effect } = layer;
      if (![x, y, width ?? 0, height ?? 0, scale ?? 1, rotation ?? 0].every(value => bounded(value)) ||
          !(opacity >= 0 && opacity <= 1) || (layer.frames && (layer.frames.length > 64 || layer.frames.length < 2 ||
            fps === undefined || !Number.isInteger(fps) || fps < 1 || fps > 24))) throw Error('presentation-invalid-layer');
      const frames = layer.frames?.map(asset);
      const assetId = frames ? frames.find(Boolean) : asset(layer.assetId);
      if (!assetId) continue;
      const normalized: PresentationLayer = { assetId, x, y, width, height, centered, scale, rotation, opacity, dynamic };
      if (frames) Object.assign(normalized, { frames, fps });
      if (effect) {
        const { faceUntil, activityUntil, suppressFaceUntil, expressionFace } = effect;
        if (![faceUntil, activityUntil, suppressFaceUntil].every(time => time === undefined || time >= 0 && bounded(time, 1e14))) {
          throw Error('presentation-invalid-effect');
        }
        normalized.effect = { faceUntil, activityUntil, suppressFaceUntil, expressionFace };
      }
      const key = JSON.stringify(normalized);
      let index = indices.get(key);
      if (index === undefined) {
        index = pool.push(normalized) - 1;
        indices.set(key, index);
      }
      result.push(index);
    }
    return result;
  }
  const blink = (face: Selection) => ({ ...face, eyes: 'eyes-blink' });
  const mouths = (face: Selection) => [1, 2].map(index => group({ ...face, mouth: `${face.mouth}-${index}` }));
  const layers = group(source.idle);
  const ir: PresentationIR = { version: PRESENTATION_IR_VERSION, width, height, contentTop, pose, outfit, substate,
    assetRevision, allowRestricted, anchors, pool, assets: [], layers };
  if (source.blink) {
    const blinking = group(blink(source.idle));
    if (blinking.length !== layers.length || blinking.some((value, index) => value !== layers[index])) ir.blinkLayers = blinking;
  }
  if (source.gaze) ir.gazeLayers = ['eyes-look-left', 'eyes-look-right'].map(eyes => group({ ...source.idle, eyes }));
  if (source.emotions.length) {
    ir.expressions = Object.fromEntries([...new Set(source.emotions)].sort().map(emotion => {
      const { resting, speaking } = source.select(emotion);
      return [emotion, { layers: group(resting), blinkLayers: group(blink(resting)),
        speakingLayers: group(speaking), speakingBlinkLayers: group(blink(speaking)),
        mouthLayers: mouths(speaking), blinkMouthLayers: mouths(blink(speaking)) }];
    }));
  }
  ir.assets = [...assets];
  return ir;
}

export function bindPresentationIR<Bound>(ir: PresentationIR, bind: (layer: PresentationLayer) => Bound): Groups<Bound> {
  if (ir.version !== PRESENTATION_IR_VERSION) throw Error('presentation-invalid-ir-version');
  const pool = ir.pool.map(bind);
  const group = (indices: number[]) => indices.map(index => {
    if (!Number.isInteger(index) || index < 0 || index >= pool.length) throw Error('presentation-invalid-layer-index');
    return pool[index];
  });
  const result: Groups<Bound> = { layers: group(ir.layers) };
  if (ir.blinkLayers) result.blinkLayers = group(ir.blinkLayers);
  if (ir.gazeLayers) result.gazeLayers = ir.gazeLayers.map(group);
  if (ir.expressions) result.expressions = Object.fromEntries(Object.entries(ir.expressions).map(([emotion, variant]) => [emotion, {
    layers: group(variant.layers), blinkLayers: group(variant.blinkLayers),
    speakingLayers: group(variant.speakingLayers), speakingBlinkLayers: group(variant.speakingBlinkLayers),
    mouthLayers: variant.mouthLayers.map(group), blinkMouthLayers: variant.blinkMouthLayers.map(group),
  }]));
  return result;
}
