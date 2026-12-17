import { otherTarget } from './appearance-actor';
import type { AppearanceMeaning } from './appearance-meaning';
import { interpret, type WardrobeSelection } from './chat-wardrobe';

type RequestedTraits = Partial<
  Record<'outfit' | 'pose' | 'wear' | 'opening' | 'arousal' | 'surface' | 'substate', string>
>;
type AppearancePlan = { appearance?: RequestedTraits & { meaning?: AppearanceMeaning; steps?: unknown[] } };
type Substate = { id: string; name?: string; automatic?: boolean; traits: Record<string, unknown> };
type AppearanceContext = {
  characterName?: unknown;
  otherNames?: unknown[];
  automatic?: boolean;
  privateEnabled?: boolean;
  wardrobeOutfits?: Record<string, string>;
  outfitNames?: Record<string, string>;
  outfit?: string;
  pose?: string;
  wear?: string;
  sessionId?: string;
  locks?: { body?: boolean; outfit?: boolean; pose?: boolean };
  candidates?: Record<string, Record<string, unknown>>;
  substate?: Pick<Substate, 'traits'>;
  substateCandidates?: Substate[];
};
type RequestOptions = {
  text?: unknown;
  currentInput?: { dialogue?: unknown; action?: unknown };
  appearanceContext?: AppearanceContext;
};
type PendingRequest = { key: string; fingerprint: string; text: string; sessionId?: string };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function wardrobeRequest(options: RequestOptions): WardrobeSelection | null {
  const context = options.appearanceContext,
    text = options.currentInput?.dialogue || options.text;
  if (!context?.wardrobeOutfits || options.currentInput?.action || otherTarget(text, context)) return null;
  return interpret(text, context.wardrobeOutfits);
}
export function wardrobeAction(outfit: string) {
  return {
    outfit,
    wear: 'full',
    signal: 'neutral',
    basis: 'instruction',
    timing: 'after-action',
    meaning: { actor: 'character', mode: 'request', operation: 'change' },
  };
}
export function request(input: unknown, context?: AppearanceContext, plan?: AppearancePlan) {
  const text = String(input || '')
    .normalize('NFKC')
    .trim();
  if (
    !text ||
    !context ||
    context.automatic === false ||
    (plan?.appearance?.meaning && plan.appearance.meaning.actor !== 'character') ||
    otherTarget(text, context) ||
    /不要|不想|不需要|不用|不许|别|取消|算了|保持现在|明天|以后|昨天|如果|假如|回忆|自己的|我的(?:上衣|外套|衣服|裤)|别人|[“”「」『』"]/.test(
      text,
    )
  )
    return null;
  let wanted: RequestedTraits = {},
    operation = 'change',
    reply = '好，按你说的来。';
  if (/(?:脱|拿掉).{0,8}(?:上衣|外套|衣服)|(?:上衣|上面那件).{0,8}(?:脱|拿掉)/.test(text)) {
    wanted.wear = 'shirtless';
    operation = 'remove-upper';
    reply = '好，把上衣脱下来。';
  } else if (/(?:穿回|穿上|披回|披上).{0,8}(?:上衣|外套|衣服)/.test(text)) {
    wanted.wear = 'full';
    operation = 'restore-upper';
    reply = '好，把上衣穿回去。';
  } else if (/(?:拉上|合上|关上).{0,8}(?:裤链|拉链)/.test(text)) {
    wanted.opening = 'closed';
    reply = '好，把裤链拉上。';
  } else if (/(?:拉下|拉开|打开|解开).{0,8}(?:裤链|拉链)/.test(text)) {
    wanted.opening = 'open';
    reply = '好，把裤链拉开。';
  } else if (/勃起/.test(text)) {
    wanted.arousal = 'aroused';
  } else if (/恢复常态|恢复正常|软下来/.test(text)) {
    wanted.arousal = 'normal';
  } else {
    const named = context.substateCandidates?.find(
      (row) => text === row.name || text === '请切换到' + row.name || text === '切换到' + row.name,
    );
    const semantic = plan?.appearance;
    if (named) wanted.substate = named.id;
    else if (semantic?.meaning?.actor === 'character' && semantic.meaning.mode === 'request' && !semantic.steps) {
      for (const key of ['outfit', 'pose', 'wear', 'opening', 'arousal', 'surface', 'substate'] as const)
        if (semantic[key] !== undefined) wanted[key] = semantic[key];
      operation = semantic.meaning.operation;
    }
    if (!Object.keys(wanted).length) {
      for (const [id, name] of Object.entries(context.outfitNames || {}))
        if (text.includes(name) && /换|穿/.test(text)) {
          wanted = { outfit: id, wear: 'full' };
          reply = '好，换上' + name + '。';
          break;
        }
      if (!Object.keys(wanted).length && /坐下来|坐下吧/.test(text)) wanted.pose = 'sitting';
      if (!Object.keys(wanted).length && /站起来|站起吧/.test(text)) wanted.pose = 'standing';
    }
  }
  if (!Object.keys(wanted).length) return null;
  if ((wanted.outfit && wanted.outfit !== context.outfit) || (wanted.pose && wanted.pose !== context.pose)) {
    const outfit = wanted.outfit || context.outfit,
      pose = wanted.pose || context.pose;
    if (
      !outfit ||
      !pose ||
      !context.candidates?.[outfit]?.[pose] ||
      context.locks?.body ||
      (context.locks?.outfit && outfit !== context.outfit) ||
      (context.locks?.pose && pose !== context.pose)
    )
      return null;
    return {
      key: JSON.stringify(wanted),
      reply,
      action: {
        ...wanted,
        signal: 'neutral',
        basis: 'instruction',
        timing: 'after-action',
        meaning: { actor: 'character', mode: 'request', operation },
      },
      fingerprint: JSON.stringify([context.sessionId, context.outfit, context.pose, context.wear, context.locks]),
    };
  }
  const current = context.substate?.traits;
  const rows = context.substateCandidates || [];
  const target = rows.find(
    (row) =>
      row.automatic &&
      (wanted.substate
        ? row.id === wanted.substate
        : Object.entries({ ...current, ...wanted }).every(
            ([key, value]) => ['fixed', 'known'].includes(key) || same(row.traits[key], value),
          )),
  );
  // Keep a clear upper-clothing request recognizable while private assets are
  // disabled. CharacterSession still rejects it, reports why and never commits.
  if (
    !target &&
    wanted.wear === 'shirtless' &&
    context.privateEnabled === false &&
    !context.locks?.body &&
    !context.locks?.outfit
  ) {
    return {
      key: JSON.stringify(wanted),
      reply,
      action: {
        wear: 'shirtless',
        signal: 'neutral',
        basis: 'instruction',
        timing: 'after-action',
        meaning: { actor: 'character', mode: 'request', operation },
      },
      fingerprint: JSON.stringify([context.sessionId, context.outfit, context.pose, context.wear, context.locks]),
    };
  }
  if (!target || same(target.traits, current)) return null;
  const changed = (key: string) => !same(current?.[key], target.traits[key]);
  if (context.locks?.body || (context.locks?.outfit && changed('wear'))) return null;
  const key = JSON.stringify(wanted);
  return {
    key,
    reply,
    action: {
      signal: 'neutral',
      basis: 'instruction',
      timing: 'after-action',
      substate: target.id,
      meaning: { actor: 'character', mode: 'request', operation },
    },
    fingerprint: JSON.stringify([context.sessionId, context.outfit, context.pose, context.wear, context.locks]),
  };
}
// Request history belongs to the active role session.
export class AppearanceRequests {
  private pending: PendingRequest | null = null;
  clear() {
    this.pending = null;
  }
  prepare(options: RequestOptions, plan?: AppearancePlan) {
    if (!options.appearanceContext || options.currentInput?.action) {
      this.clear();
      return null;
    }
    const text = options.currentInput?.dialogue || options.text;
    let target = request(text, options.appearanceContext, plan);
    const followup = String(text || '')
      .normalize('NFKC')
      .replace(/[，,。.!！?？\s]+$/g, '');
    const pending = this.pending;
    const currentSession = pending && pending.sessionId === options.appearanceContext.sessionId;
    if (
      !target &&
      currentSession &&
      /^(?:请)?(?:现在就脱|现在就换|就按刚才说的做|还是想让你这样做|快点(?:脱|换)?|(?:可是)?你还是没(?:脱|换)(?:欸|呢|啊)?)$/.test(
        followup,
      )
    )
      target = request(pending.text, options.appearanceContext, plan);
    if (!target) {
      this.clear();
      return null;
    }
    if (this.pending?.key !== target.key || this.pending?.fingerprint !== target.fingerprint)
      this.pending = {
        key: target.key,
        fingerprint: target.fingerprint,
        text: currentSession && !request(text, options.appearanceContext, plan) ? pending.text : String(text || ''),
        sessionId: options.appearanceContext.sessionId,
      };
    return target;
  }
  observe(decision: unknown, _plan: unknown, event: unknown, outcome?: { recognized?: boolean; reason?: string }) {
    if (!decision || !this.pending) return;
    if (event) {
      this.clear();
      return;
    }
    if (outcome?.recognized && outcome.reason !== 'restricted') this.clear();
  }
}
