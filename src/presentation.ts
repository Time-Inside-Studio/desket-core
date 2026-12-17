import { isWireName } from './wire';
import { compilePresentationPlan, isPresentationPlan, type PresentationPlan } from './presentation-plan';
export * from './presentation-ir';
export * from './presentation-plan';
export { createDescriptionPublisher } from './descriptions';

export const PRESENTATION_PROTOCOL_VERSION = 1;

export type AppearanceTransaction = {
  sessionId: string;
  epoch: number;
  revision: number;
  eventId: string;
  token: string;
};

export type StageAction =
  | { operation: 'start'; token: string; durationMs: number }
  | { operation: 'cancel'; token: string };

export type PresentationReceipts = {
  action: { token: string };
  preparation: { token: string; ok: boolean; message: string };
  presentation: { token: string; ok: boolean; message: string };
};

export function isPresentationReceipt<Kind extends keyof PresentationReceipts>(kind: Kind, value: unknown): value is PresentationReceipts[Kind] {
  return record(value) && isWireName(value.token) && !value.token.includes('\0') && (kind === 'action' ||
    (kind === 'preparation' || kind === 'presentation') && typeof value.ok === 'boolean' &&
    typeof value.message === 'string' && value.message.length <= 4096);
}

type Description = Record<string, unknown>;
export type PresentationCommand<Frame extends object = Description> =
  | { kind: 'describe' | 'state'; payload: Frame }
  | { kind: 'plan'; payload: PresentationPlan }
  | { kind: 'activity'; payload: { active: boolean } }
  | { kind: 'action'; payload: StageAction }
  | { kind: 'resync'; payload: { active: boolean; frame?: Frame | null; action?: StageAction | null } }
  | { kind: 'prepare' | 'preview' | 'activate'; payload: { transaction: AppearanceTransaction; frame: Frame } }
  | { kind: 'discard'; payload: { transaction: AppearanceTransaction } };

export type PresentationMessage<Frame extends object = Description> = PresentationCommand<Frame> & {
  protocolVersion: typeof PRESENTATION_PROTOCOL_VERSION;
  generation: string;
  seq: number;
};

function record(value: unknown): value is Description {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function transaction(value: unknown): value is AppearanceTransaction {
  return record(value) && isWireName(value.token) && isWireName(value.sessionId) && isWireName(value.eventId)
    && isCounter(value.epoch) && isCounter(value.revision);
}

function action(value: unknown): value is StageAction {
  return record(value) && isWireName(value.token) && (value.operation === 'cancel' ||
    (value.operation === 'start' && typeof value.durationMs === 'number' && value.durationMs > 0 && value.durationMs <= 10000));
}

export function isPresentationCommand(value: unknown): value is PresentationCommand {
  if (!record(value) || !record(value.payload)) return false;
  const { kind, payload } = value;
  switch (kind) {
    case 'describe':
    case 'state':
      return true;
    case 'plan':
      return isPresentationPlan(payload);
    case 'activity':
      return typeof payload.active === 'boolean';
    case 'action':
      return action(payload);
    case 'resync':
      return typeof payload.active === 'boolean' && (payload.frame == null || record(payload.frame)) &&
        (payload.action == null || action(payload.action));
    case 'prepare':
    case 'preview':
    case 'activate':
      return transaction(payload.transaction) && record(payload.frame);
    case 'discard':
      return transaction(payload.transaction);
    default:
      return false;
  }
}

export function isPresentationMessage(value: unknown): value is PresentationMessage {
  return record(value) && value.protocolVersion === PRESENTATION_PROTOCOL_VERSION && isWireName(value.generation)
    && isCounter(value.seq) && value.seq > 0 && isPresentationCommand(value);
}

export function createPresentationStream(generation: string, publish: (message: PresentationMessage) => void, options: { plans?: boolean } = {}) {
  if (!isWireName(generation)) throw new Error('presentation-invalid-generation');
  let sequence = 0;
  let base: { seq: number; key: string; cues?: string } | undefined;
  return (command: unknown) => {
    if (!isPresentationCommand(command)) throw new Error('presentation-invalid-command');
    const { kind, payload } = command;
    let output = command;
    const seq = sequence + 1;
    if (options.plans && (kind === 'describe' || kind === 'state' || kind === 'resync')) {
      const frame = kind === 'resync' ? payload.frame : payload;
      if (frame && record(frame.nativeAnimation)) {
        const { nativeAnimation, mirror, tracks, expressions: _candidates, ...scene } = frame;
        const key = JSON.stringify(scene);
        const reuse = kind === 'state' && base?.key === key ? base : undefined;
        const plan = compilePresentationPlan(reuse?.seq ?? seq, nativeAnimation as PresentationPlan['animation'],
          mirror as boolean, tracks as PresentationPlan['tracks']);
        const expression = plan.animation.expression;
        const cues = expression?.segments.length ? JSON.stringify([expression.id, expression.version, expression.segments]) : undefined;
        if (reuse && cues === reuse.cues) {
          if (expression && cues) {
            plan.baseSegments = true;
            plan.animation = { ...plan.animation, expression: { ...expression, segments: [] } };
          }
          output = { kind: 'plan', payload: plan };
        } else base = { seq, key, cues };
      } else base = undefined;
    } else if (kind === 'preview' || kind === 'activate' || kind === 'discard') base = undefined;
    sequence = seq;
    publish({ protocolVersion: PRESENTATION_PROTOCOL_VERSION, generation, seq, ...output });
  };
}
