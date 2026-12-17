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
interface DialoguePack { manifest: { runtime: { adapter: string } }; read(key: string): unknown }
interface Interaction { labels?: Record<string, unknown>; partForPose(part: string, pose: string): string; availableParts(pose: string): string[] }
interface Canon { annotateLocal(line: LocalLine, context?: { settings: DialogueState['settings']; story?: unknown; scene?: string }): LocalLine }
interface Composition { restricted(settings: DialogueState['settings']): boolean; wearing(edits: unknown, settings: DialogueState['settings']): string }
interface GenericBehavior { actions: LineGroups; touch: LineGroups; contexts: LineGroups }
interface DialogueBank { outfits: Record<string, LineGroups> & { work: Record<string, LineGroups> }; actions: LineGroups; defaults: LineGroups; evidence: Record<string, string[]> }
interface LayeredBank { outfits: Record<string, LineGroups>; back: LineGroups; provenance?: unknown }

export function create(pack: DialoguePack, canon: Canon, { interaction }: { interaction?: Interaction } = {}) {
  const behavior = copy(pack.read('behavior')) as GenericBehavior;
  const persona = copy(pack.read('persona')) as { fallbackText?: string };
  const rules = copy(pack.read('canonRules')) as { outfitScene: Record<string, string> };
  if (typeof canon?.annotateLocal !== 'function' || typeof interaction?.partForPose !== 'function' || typeof interaction?.availableParts !== 'function') throw new TypeError('对白上下文缺少注解或触摸服务');
  const service = interaction;
  function choose(state: DialogueState, key: string, lines: Lines): LocalLine {
    const values = Array.isArray(lines) && lines.length ? lines : [{ text: persona.fallbackText || '我在这里。', emotion: 'neutral' }];
    state.dialogueCursor ||= {};
    const index = (state.dialogueCursor[key] || 0) % values.length;
    state.dialogueCursor[key] = index + 1;
    const raw = values[index], line = copy(typeof raw === 'string' ? { text: raw } : raw);
    return canon.annotateLocal({ ...line, emotion: line.emotion || 'neutral' });
  }
  const sceneFor = (state: DialogueState) => state.sceneLocation || rules.outfitScene[state.settings.outfit] || 'home';
  const action = (state: DialogueState, key: string) => choose(state, 'action:' + key, behavior.actions[key] || behavior.actions.hello);
  function partBank(state: DialogueState, part: string, pose = state.settings.pose) {
    part = service.partForPose(part, pose);
    if (!service.availableParts(pose).includes(part)) throw Error('当前角色没有这个触摸部位。');
    return { lines: behavior.touch[part] || behavior.touch.default, key: 'touch:' + part, evidence: 'home', scene: sceneFor(state), part, outfit: state.settings.outfit, helmet: false, pose };
  }
  const part = (state: DialogueState, region: string, pose?: string) => { const { lines, key, ...context } = partBank(state, region, pose); return { ...choose(state, key, lines), ...context }; };
  const context = (state: DialogueState, key: string, base: Record<string, unknown> = {}) => ({ ...base, ...choose(state, 'context:' + key, behavior.contexts[key] || behavior.actions.hello) });
  return { part, partBank: (...args: Parameters<typeof partBank>) => copy(partBank(...args)), action, context, sceneFor };
}

export function createDialogue({ pack, canon, composition, interaction }: { pack: DialoguePack; canon: Canon; composition: Composition; interaction: Interaction }) {
  if (!pack || !['bunji-v1', 'layered-v1'].includes(pack.manifest?.runtime?.adapter) || typeof canon?.annotateLocal !== 'function' || typeof composition?.restricted !== 'function' || typeof composition?.wearing !== 'function' || typeof interaction?.partForPose !== 'function' || typeof interaction?.availableParts !== 'function' || !interaction.labels) throw new TypeError('对白上下文缺少角色资料或服务');
  if (pack.manifest.runtime.adapter === 'layered-v1') return create(pack, canon, { interaction });
  const bank = copy(pack.read('interactionDialogue')) as DialogueBank;
  const additions = copy(pack.read('layeredDialogue')) as LayeredBank;
  const { labels, partForPose } = interaction;
  function sceneFor(state: DialogueState): string {
    if (state.sceneLocation && ['work', 'break', 'home', 'festival', 'bath'].includes(state.sceneLocation)) return state.sceneLocation;
    const outfit = state.settings.outfit || 'work';
    if (composition.restricted(state.settings) && !state.settings.adultMode) return 'work';
    return outfit === 'work' ? (state.settings.helmet ? 'work' : 'break') : outfit === 'matsuri' ? 'festival' : ['zenra', 'exposed'].includes(outfit) ? 'bath' : 'home';
  }
  function select(state: DialogueState, key: string, input: Lines, evidence: string): LocalLine {
    const lines: Lines = Array.isArray(input) && input.length ? input : [{ text: '……先停一下。', emotion: 'neutral' }];
    const cursor = Number.isSafeInteger(state.dialogueCursor?.[key]) ? state.dialogueCursor![key] : 0;
    state.dialogueCursor ??= {};
    state.dialogueCursor[key] = (cursor + 1) % lines.length;
    const textOf = (line: Line) => typeof line === 'string' ? line : line.text;
    const fresh = lines.findIndex((line, index) => index >= cursor % lines.length && !state.dialogueRecent?.includes(textOf(line)));
    let index = fresh >= 0 ? fresh : cursor % lines.length;
    if (textOf(lines[index]) === state.dialogueRecent?.at(-1) && lines.length > 1) index = (index + 1) % lines.length;
    const raw = lines[index], line = copy(typeof raw === 'string' ? { text: raw } : raw);
    state.dialogueCursor[key] = (index + 1) % lines.length;
    state.dialogueRecent = [...(state.dialogueRecent || []), line.text].slice(-6);
    return canon.annotateLocal({ ...line, kind: line.kind || 'adaptation', sourceIds: line.sourceIds || copy(bank.evidence[evidence] || bank.evidence.home) }, { settings: state.settings, story: state.story, scene: sceneFor(state) });
  }
  function partBank(state: DialogueState, region: string, pose = state.settings.pose) {
    region = partForPose(region, pose);
    if (!Object.hasOwn(labels!, region) || !interaction.availableParts(pose).includes(region)) throw new Error('未知点击部位');
    const scene = sceneFor(state), outfit = state.sceneLocation ? state.settings.outfit : scene === 'work' || scene === 'break' ? 'work' : scene === 'festival' ? 'matsuri' : state.settings.outfit;
    const wear = state.settings.adultMode ? (state.settings.wear || composition.wearing(state.appearanceEdits, state.settings)) : 'full';
    const bankOutfit = wear === 'shirtless' && ['torso', 'chest', 'nipples'].includes(region) ? 'hanra' : outfit;
    const backGroups: Record<string, string> = { ears: 'head', occiput: 'occiput', back: 'back', buttocks: 'buttocks', hand: 'limbs', legs: 'limbs', feet: 'limbs', tail: 'tail' };
    const backGroup = backGroups[region], back = pose?.startsWith('back-') && backGroup;
    const extra = back ? additions.back[backGroup] : additions.outfits[bankOutfit]?.[region] || additions.outfits[bankOutfit]?.general;
    if (extra) {
      const category = back ? 'back' : bankOutfit, group = back ? backGroup : additions.outfits[bankOutfit][region] ? region : 'general';
      const authored = extra.map((raw, index) => { const line = Object.assign({}, raw) as LocalLine; return { ...line, id: `layered-${category}-${group}-${index + 1}`, kind: 'adaptation', sourceIds: line.sourceIds || [], provenance: additions.provenance, face: { reaction: line.emotion, settle: line.emotion } }; });
      return { lines: authored, key: `layered:${category}:${group}`, evidence: 'home', scene, part: region, outfit, helmet: outfit === 'work' && !!state.settings.helmet, pose };
    }
    const group = bankOutfit === 'work' ? bank.outfits.work[state.settings.helmet ? 'helmet' : 'bare'] : bank.outfits[bankOutfit] || bank.outfits.casual;
    const aliases: Record<string, string[]> = { crown: ['crown', 'head'], ears: ['ears'], nose: ['nose'], chin: ['chin'], nipples: ['nipples'] };
    const lines = (aliases[region] || [region]).map(key => group?.[key]).find(value => Array.isArray(value)) || bank.defaults?.[region] || bank.defaults?.torso;
    return { lines, key: `${bankOutfit}:${bankOutfit === 'work' && state.settings.helmet ? 'helmet' : 'bare'}:${region}`, evidence: scene === 'bath' ? 'home' : scene, scene, part: region, outfit, helmet: outfit === 'work' && !!state.settings.helmet };
  }
  function part(state: DialogueState, region: string, pose = state.settings.pose) { const { lines, key, evidence, ...context } = partBank(state, region, pose); return { ...select(state, key, lines, evidence), ...context }; }
  function action(state: DialogueState, key: string) { return select(state, 'action:' + key, bank.actions[key] || bank.actions.hello, sceneFor(state) === 'festival' ? 'festival' : state.settings.outfit === 'work' ? 'work' : 'home'); }
  function context(state: DialogueState, key: string, base: Record<string, unknown> = {}) {
    const texts: Record<string, string[]> = { repeat: ['听见了，等一下。', '手先放好。有话就说。', '别一直戳。'], afterMeal: ['刚吃过。你也吃好了？', '饭吃了就歇会儿。别催。', '够了。晚点再说吃的。'], tired: ['……有点累。让我坐会儿。', '有事就说。……我听着。', '……歇好了再陪你。'], sleep: ['……嗯。让我再歇一会儿。', '……睡醒再说。'], hungry: ['……先把饭吃了。', '饿了。……去看看有什么吃的。'], familiar: ['……来了？旁边有地方，坐。', '有话就说。……我在听。', '……这儿给你留着。'] };
    const result = select(state, 'context:' + key, (texts[key] || texts.repeat).map(text => ({ text, emotion: key === 'repeat' ? 'displeased' : key === 'tired' || key === 'sleep' ? 'tired' : 'concern' })), 'home');
    return { ...base, ...result, id: result.id, provenance: result.provenance, face: { reaction: result.emotion, settle: result.emotion }, sourceIds: result.sourceIds };
  }
  return { part, partBank: (...args: Parameters<typeof partBank>) => copy(partBank(...args)), action, context, sceneFor };
}
