import { copy } from './snapshot-value';

export interface LocalLine { text: string; emotion?: string; kind?: string; sourceIds?: string[]; [key: string]: unknown }
type Line = string | LocalLine;
type Lines = Line[];
type LineGroups = Record<string, Lines>;
interface DialogueState {
  settings: { outfit: string; pose: string; helmet?: boolean; adultMode?: boolean; wear?: string; [key: string]: unknown };
  dialogueCursor?: Record<string, number>; dialogueRecent?: string[]; sceneLocation?: string;
  story?: unknown; appearanceEdits?: unknown;
}
interface DialoguePack { manifest: { runtime: { adapter: string }; entrypoints?: Record<string, unknown> }; read(key: string): unknown }
interface LayeredDialogue { outfits?: Record<string, LineGroups>; back?: LineGroups; provenance?: string }
interface Interaction { labels?: Record<string, unknown>; partForPose(part: string, pose: string): string; availableParts(pose: string): string[] }
interface Canon { annotateLocal(line: LocalLine, context?: { settings: DialogueState['settings']; story?: unknown; scene?: string }): LocalLine }
interface Composition { restricted(settings: DialogueState['settings']): boolean; wearing(edits: unknown, settings: DialogueState['settings']): string }
interface GenericBehavior { actions: LineGroups; touch: LineGroups; contexts: LineGroups }

export function create(pack: DialoguePack, canon: Canon, { interaction }: { interaction?: Interaction } = {}) {
  const behavior = copy(pack.read('behavior')) as GenericBehavior;
  const layered = pack.manifest?.entrypoints?.layeredDialogue
    ? copy(pack.read('layeredDialogue')) as LayeredDialogue
    : undefined;
  const persona = copy(pack.read('persona')) as { fallbackText?: string };
  const rules = copy(pack.read('canonRules')) as { outfitScene: Record<string, string> };
  if (typeof canon?.annotateLocal !== 'function' || typeof interaction?.partForPose !== 'function' || typeof interaction?.availableParts !== 'function') throw new TypeError('对白上下文缺少注解或触摸服务');
  const service = interaction;
  function choose(state: DialogueState, key: string, lines: Lines): LocalLine {
    const values = Array.isArray(lines) && lines.length ? lines : [{ text: persona.fallbackText || '我在这里。', emotion: 'neutral' }];
    state.dialogueCursor ||= {};
    const cursor = state.dialogueCursor[key];
    const start = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor % values.length : 0;
    const recent = state.dialogueRecent || [];
    let index = start;
    let oldest = recent.length;
    for (let offset = 0; offset < values.length; offset++) {
      const candidate = (start + offset) % values.length;
      const value = values[candidate];
      const lastUsed = recent.lastIndexOf(typeof value === 'string' ? value : value.text);
      if (lastUsed < oldest) {
        index = candidate;
        oldest = lastUsed;
      }
      if (lastUsed === -1) break;
    }
    state.dialogueCursor[key] = (index + 1) % values.length;
    const raw = values[index], line = copy(typeof raw === 'string' ? { text: raw } : raw);
    state.dialogueRecent = [...recent, line.text].slice(-6);
    return canon.annotateLocal({ ...line, emotion: line.emotion || 'neutral' });
  }
  const sceneFor = (state: DialogueState) => state.sceneLocation || rules.outfitScene[state.settings.outfit] || 'home';
  const action = (state: DialogueState, key: string) => choose(state, 'action:' + key, behavior.actions[key] || behavior.actions.hello);
  function partBank(state: DialogueState, part: string, pose = state.settings.pose) {
    part = service.partForPose(part, pose);
    if (!service.availableParts(pose).includes(part)) throw Error('当前角色没有这个触摸部位。');
    const outfit = state.settings.outfit;
    const back = pose.startsWith('back-');
    const group = back ? layered?.back : layered?.outfits?.[outfit];
    const authored = group?.[part] ?? group?.general;
    const context = { evidence: 'home', scene: sceneFor(state), part, outfit, helmet: false, pose };
    if (Array.isArray(authored) && authored.length) {
      const lines = authored.map(value => ({ provenance: layered?.provenance, ...(typeof value === 'string' ? { text: value } : value) }));
      return { ...context, lines, key: 'layered:' + (back ? 'back' : outfit) + ':' + part };
    }
    return { ...context, lines: behavior.touch[part] || behavior.touch.default, key: 'touch:' + part };
  }
  const part = (state: DialogueState, region: string, pose?: string) => { const { lines, key, ...context } = partBank(state, region, pose); return { ...choose(state, key, lines), ...context }; };
  const context = (state: DialogueState, key: string, base: Record<string, unknown> = {}) => ({ ...base, ...choose(state, 'context:' + key, behavior.contexts[key] || behavior.actions.hello) });
  return { part, partBank: (...args: Parameters<typeof partBank>) => copy(partBank(...args)), action, context, sceneFor };
}

export function createDialogue({ pack, canon, composition, interaction }: { pack: DialoguePack; canon: Canon; composition: Composition; interaction: Interaction }) {
  if (!pack || pack.manifest?.runtime?.adapter !== 'layered-v1' || typeof canon?.annotateLocal !== 'function' || typeof composition?.restricted !== 'function' || typeof composition?.wearing !== 'function' || typeof interaction?.partForPose !== 'function' || typeof interaction?.availableParts !== 'function' || !interaction.labels)
    throw new TypeError('对白上下文缺少角色资料或服务');
  return create(pack, canon, { interaction });
}
