import { isWireName } from './wire';

export const PRESENTATION_PLAN_VERSION = 1;

export type MotionTrack = {
  id: string; revision: number;
  priority: 'base' | 'expression' | 'action' | 'presentation';
  property: 'x' | 'y' | 'scale' | 'breath' | 'squashX' | 'squashY';
  mode: 'loop' | 'once' | 'hold'; interpolation: 'step' | 'linear';
  durationMs: number; elapsedMs: number;
  keyframes: { timeMs: number; value: number }[];
};

type Segment = { start: number; end: number; emotion: string; sweat: 'none' | 'face' | 'activity' };
type Phase = 'prepare' | 'play' | 'pause' | 'resume' | 'complete' | 'end' | 'close';
type Progress = { version: number; seq: number; elapsed: number; offset: number; speaking: boolean; ended: boolean };
export type ExpressionTrack = Progress & {
  id: string; phase: Phase; active: boolean; dialogue: boolean; silent: boolean;
  policy: boolean; minimumMs: number; priority: string; enter: string; settle: string; segments: Segment[];
};
export type PresentationAnimation = {
  sleeping: boolean; energy: number; expression?: ExpressionTrack;
  walking?: boolean; speed?: number; faceActive?: boolean;
  speechAnimation?: string; worldAction?: string;
  silentToken?: string; silentHoldMs?: number; silentVisible?: boolean;
};
export type PresentationPlan = {
  version: typeof PRESENTATION_PLAN_VERSION;
  baseSeq: number;
  baseSegments?: true;
  mirror: boolean;
  animation: PresentationAnimation;
  tracks: MotionTrack[];
};

function counter(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function time(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= 86400000;
}

function validExpression(track: ExpressionTrack) {
  return isWireName(track.id) && counter(track.version) && track.version > 0 && Number.isSafeInteger(track.seq) && track.seq >= -1 &&
    counter(track.offset) && time(track.elapsed) && time(track.minimumMs) && isWireName(track.enter) && isWireName(track.settle) &&
    ['prepare', 'play', 'pause', 'resume', 'complete', 'end', 'close'].includes(track.phase) &&
    [track.speaking, track.ended, track.active, track.dialogue, track.silent, track.policy].every(value => typeof value === 'boolean') &&
    Array.isArray(track.segments) && track.segments.length <= 2048 && track.segments.every((segment, index, segments) =>
      segment && segment.start === (index ? segments[index - 1].end : 0) && counter(segment.end) && segment.end > segment.start &&
      isWireName(segment.emotion) && ['none', 'face', 'activity'].includes(segment.sweat));
}

function validTrack(track: MotionTrack) {
  return track && isWireName(track.id) && counter(track.revision) && ['base', 'expression', 'action', 'presentation'].includes(track.priority) &&
    ['x', 'y', 'scale', 'breath', 'squashX', 'squashY'].includes(track.property) && ['loop', 'once', 'hold'].includes(track.mode) &&
    ['linear', 'step'].includes(track.interpolation) && time(track.durationMs) && track.durationMs > 0 && time(track.elapsedMs) &&
    Array.isArray(track.keyframes) && track.keyframes.length > 0 && track.keyframes.length <= 256 &&
    track.keyframes.every((key, index, keys) => key && time(key.timeMs) && key.timeMs <= track.durationMs &&
      (!index || key.timeMs > keys[index - 1].timeMs) && Number.isFinite(key.value) && Math.abs(key.value) <= 100000);
}

export function isPresentationPlan(value: unknown): value is PresentationPlan {
  if (!value || typeof value !== 'object') return false;
  const { version, baseSeq, baseSegments, mirror, animation, tracks } = value as PresentationPlan;
  return version === PRESENTATION_PLAN_VERSION && counter(baseSeq) && baseSeq > 0 && typeof mirror === 'boolean' &&
    !!animation && typeof animation.sleeping === 'boolean' && Number.isFinite(animation.energy) && Math.abs(animation.energy) <= 1000000 &&
    (animation.expression === undefined || !!animation.expression && validExpression(animation.expression)) &&
    (baseSegments === undefined || baseSegments === true && animation.expression?.segments.length === 0) &&
    Array.isArray(tracks) && tracks.length <= 256 && tracks.every(validTrack) && new Set(tracks.map(track => track.id)).size === tracks.length;
}

export function compilePresentationPlan(baseSeq: number, animation: PresentationAnimation, mirror = false, tracks: MotionTrack[] = []): PresentationPlan {
  const plan = { version: PRESENTATION_PLAN_VERSION, baseSeq, animation, mirror, tracks } as const;
  if (!isPresentationPlan(plan)) throw Error('presentation-invalid-plan');
  return plan;
}

type Dialogue = {
  external: Progress; lineId: string; held?: boolean; until: number; dialogue?: boolean; silent?: boolean;
  policy?: { minimumMs: number }; expressionPriority?: string; enter: string; settle: string; presentation?: Segment[];
};

export function expressionTrack(player: Dialogue, phase: Phase): ExpressionTrack {
  const progress = player.external;
  const minimumMs = player.policy?.minimumMs ?? 0;
  return { ...progress, id: player.lineId, phase, active: !!player.held || progress.elapsed < player.until,
    dialogue: !!player.dialogue, silent: !!player.silent, policy: !!player.policy,
    minimumMs: Number.isFinite(minimumMs) ? Math.max(0, minimumMs) : 0,
    priority: player.expressionPriority || '', enter: player.enter, settle: player.settle, segments: player.presentation || [] };
}

export function createExpressionPlanner() {
  let previous: string | undefined;
  let segmentKey: string | undefined;
  let started = 0;
  let pace: { emotion: string; at: number } | undefined;
  let line: string | undefined;
  return (track: ExpressionTrack) => {
    const { id, version, elapsed, phase, offset, speaking, active, ended, policy, dialogue, minimumMs, priority } = track;
    const identity = JSON.stringify([id, version]);
    if (line !== identity) {
      line = identity;
      pace = undefined;
      segmentKey = undefined;
    }
    const position = Math.max(0, offset - 1);
    const cue = active ? track.segments.find(segment => position >= segment.start && position < segment.end) : undefined;
    const next = cue && `${cue.start}:${cue.sweat}`;
    if (next !== segmentKey) {
      segmentKey = next;
      started = elapsed;
    }
    const candidate = cue?.emotion ?? (elapsed < 500 ? track.enter : track.settle);
    const urgent = priority === 'boundary' && ['displeased', 'angry'].includes(candidate) || priority === 'harm' && candidate === 'concern';
    if (active && policy && dialogue && (!pace || pace.emotion !== candidate && (urgent || elapsed - pace.at >= minimumMs))) {
      pace = { emotion: candidate, at: elapsed };
    }
    const key = JSON.stringify([identity, phase, active, ended, speaking, dialogue, track.silent, candidate, pace?.emotion,
      segmentKey, cue?.sweat === 'face' && elapsed - started < 3000]);
    if (key === previous) return false;
    previous = key;
    return true;
  };
}
