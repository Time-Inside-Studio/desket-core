import { contextIntent } from './dialogue-context';
import { normalize } from './chat-input';
import { matchingPlan, sceneCue, type DialogueBeat, type SceneCapabilities } from './dialogue-plan';
import type { SessionHost, SessionRecord } from './chat-session';
import type { RuntimeSignal, SessionPort, StoredMessage } from './platform-adapter';
import type { DiagnosticPort } from './diagnostics';
import { diagnosticError } from './diagnostics';

type Fields = Record<string, unknown>;
type History = { role: string; content: string }[];
type Input = ReturnType<typeof normalize>;
type Attempt = { switched?: boolean; model: string };
type Canon = { status: string; sourceIds?: string[] } & Fields;
type Pending = Omit<StoredMessage, 'role'> & {
  channel: string; dialogue?: string; action?: string; draft?: string; draftBroadcast?: number;
  modelAttempt?: Attempt; phase?: string; phaseStarted?: number;
};
type Delivery = DialogueBeat & { before?: DialogueBeat[]; after?: DialogueBeat[] };
type Assistant = StoredMessage & { channel: string; spokenText: string; presentation: unknown; delivery?: Delivery };
type ReplyEvent = { appearance: unknown; diagnostic?: Fields; canon?: Canon; followup: boolean; continuation?: import('./dialogue-plan').DialogueContinuation; sceneMark?: { scene: string; name: string } };
type Config = Fields & { model?: string; baseUrl?: string; memories?: unknown };
type Prepared = { text: string; images: unknown[]; notice: string; localOnly: boolean };
type Generated = {
  text: string; plan?: unknown; presentation?: unknown; diagnostic?: Fields; appearanceEvent?: unknown;
  sceneMark?: string; appearanceNotice?: string; textNotice?: string;
  dialoguePlan?: unknown; sceneAction?: string; sceneChange?: string;
  usage?: StoredMessage['usage'];
};

function messages(beats: DialogueBeat[]) {
  const parts: Delivery[] = [];
  let before: DialogueBeat[] = [];
  for (const beat of beats) {
    if (!beat.text) { before.push(beat); continue; }
    parts.push({ ...beat, ...(before.length ? { before } : {}) });
    before = [];
  }
  if (before.length) parts[parts.length - 1].after = before;
  return parts;
}

function slicePresentation(presentation: unknown, start: number, end: number) {
  if (!Array.isArray(presentation)) return null;
  return presentation.filter(segment => segment.end > start && segment.start < end).map(segment => ({
    ...segment, start: Math.max(0, segment.start - start), end: Math.min(end, segment.end) - start,
  }));
}

export interface DialogueRequest {
  config: Config;
  history: History;
  input: Input;
  prepared: Prepared;
  signal: RuntimeSignal;
  onStage(phase: string): void;
  onDelta(delta: string): void;
  onAttempt(attempt: Attempt): void;
  onResult(result: Canon): void;
}

export interface DialoguePorts extends SessionHost {
  signal: RuntimeSignal;
  diagnostics?: DiagnosticPort;
  current(): boolean;
  sessions(): Pick<SessionPort, 'active' | 'append'>;
  history(): History;
  pending(value: Pending | null): void;
  config(input: Input): Config;
  localMemory?(user: StoredMessage, session: SessionRecord): { message: string; commit(): void } | undefined;
  archive?(session: SessionRecord): import('./dialogue-context').ConversationSnapshot | undefined;
  prepareMemories?(text: string, signal: RuntimeSignal, session?: SessionRecord): Promise<unknown>;
  prepareMedia?(text: string, config: Config, signal: RuntimeSignal): Promise<Prepared>;
  validateModel?(config: Config): void;
  generate(request: DialogueRequest): Promise<Generated>;
  validatePresentation(text: string, presentation: unknown): void;
  localPresentation(text: string, input: string, history: History): unknown;
  publish(user: StoredMessage, assistant: Assistant, history: History | null, event: ReplyEvent): void;
  beforeFirst?(delivery: Delivery, assistants: Assistant[]): Promise<boolean>;
  publishBatch?(user: StoredMessage, assistants: Assistant[], history: History | null, event: ReplyEvent): void;
  remember?(user: StoredMessage, assistant: Assistant, plan: unknown, extract: boolean, session?: SessionRecord): void;
  memoryFailed?(): void;
  interrupted?(user: StoredMessage, assistant: StoredMessage): void;
  fallback?(canon: Canon): void;
  discard?(): void;
}

export interface DialogueOptions {
  channel: string;
  id?: string;
  time?: number;
  accepted?: import('./im-chat').AcceptedMessage;
  externalShared?: boolean;
  hasMedia?: boolean;
  scene?: SceneCapabilities & { key?: string };
  canonVersion?: unknown;
  story?: { storyKey: string; storyLabel: string };
}

export function dialogueConfig(context: {
  ai: Config; character: Fields; profile: unknown; scene: unknown; memories: unknown;
  session?: Pick<SessionRecord, 'timelineOrder' | 'memoryPolicy' | 'summary'> | null;
  connection?: { provider?: string; timeoutMs?: number };
  books?: { personal?: unknown; collection?: unknown } | null;
}, extra: Fields = {}) {
  const { ai, character, session, connection, books } = context;
  return {
    ...ai, provider: connection?.provider || ai.provider || 'chat', timelineOrder: session?.timelineOrder ?? null,
    memoryPolicy: session?.memoryPolicy || 'timeline', sessionSummary: session?.summary || '', timeoutMs: connection?.timeoutMs ?? 25000,
    ...character, notes: [ai.notes, character.notes].filter(Boolean).join('\n'), characterProfile: context.profile,
    scene: context.scene, memories: context.memories, worldbook: books?.personal, collectionWorldbook: books?.collection, ...extra,
  };
}

export function backgroundContext(text: string, history: History, proactive = false, maxOutputTokens?: number) {
  const query = proactive ? history.filter(row => row.role === 'user').at(-1)?.content || text : text;
  return { query, history: proactive ? history.slice(-12) : [],
    extra: { allowSkip: proactive, ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }) } };
}

export function admitDialogue(value: unknown, state: {
  exclusive: boolean; name: string; clearing: boolean; busy: boolean; external: boolean;
}): { input: Input } | { error: string } {
  if (state.exclusive) return { error: '等' + state.name + '把这句说完，再继续互动。' };
  if (state.clearing) return { error: '正在清理聊天记录，请稍后再发送。' };
  let input: Input;
  try { input = normalize(value); } catch (error) { return { error: (error as Error).message }; }
  if (state.external && input.structured) return { error: 'QQ 消息不支持本地动作输入。' };
  if (state.busy) return { error: '正在等他回复，请稍候。' };
  return { input };
}

export async function runDialogue(input: Input, options: DialogueOptions, ports: DialoguePorts) {
  const { signal } = ports;
  const { text } = input;
  const { channel, externalShared, scene } = options;
  const cancelled = () => signal.aborted || !ports.current();
  const cancellation = { error: '已取消这次对话。' };
  const diagnostics = ports.diagnostics;
  const note = (event: Parameters<DiagnosticPort['event']>[0]) => { try { diagnostics?.event(event); } catch {} };
  if (cancelled()) {
    note({ module: 'dialogue', code: 'dialogue.turn.cancelled', category: 'recovery', status: 'cancelled', details: { reason: 'stale-before-start' } });
    return cancellation;
  }
  note({ module: 'dialogue', code: 'dialogue.turn.started', category: 'action', level: 'info', status: 'started', details: { channel, externalShared: !!externalShared, hasMedia: !!options.hasMedia } });
  const store = externalShared ? null : ports.sessions();
  const session = store?.active();
  const turnId = options.accepted?.turnId || ports.newId();
  if (options.accepted && (options.accepted.role !== 'user' || options.accepted.text !== text || externalShared)) return cancellation;
  const user = options.accepted ?? { id: options.id || ports.newId(), turnId, sequence: 0, time: options.time || ports.now(), channel, text, role: 'user', ...options.story,
    ...(input.structured ? { dialogue: input.dialogue, action: input.action } : {}) };
  const { role: _role, ...pending }: Pending & { role: string } = user;
  let streaming = true;
  let committed = false;
  const cancel = () => { ports.discard?.(); return cancellation; };
  const active = () => streaming && !cancelled();
  try {
    ports.pending(pending);
    const contextStarted = ports.now();
    const config = ports.config(input);
    note({ module: 'dialogue', code: 'dialogue.context.started', category: 'business', level: 'debug', status: 'started', details: { hasSession: !!session, memoryPolicy: session?.memoryPolicy || 'none' } });
    config.contextStarted = contextStarted;
    const localMemory = session && !options.story && !options.hasMedia && !input.structured && session.memoryPolicy !== 'isolated'
      ? ports.localMemory?.(user, session) : undefined;
    const history = externalShared ? [] : ports.history();
    const query = contextIntent(text,history).query;
    if (localMemory || externalShared) Object.assign(config, { memories: [], notes: '', sessionSummary: '', timelineOrder: null, worldbook: null, collectionWorldbook: null });
    const canRecall = !localMemory && !externalShared && !options.story && session?.memoryPolicy !== 'isolated';
    if (!canRecall) config.memories = [];
    const [memoryRows, prepared, archive] = await Promise.all([
      canRecall && ports.prepareMemories ? ports.prepareMemories(query,signal,session) : config.memories,
      ports.prepareMedia ? ports.prepareMedia(text,config,signal) : { text, images: [], notice: '', localOnly: false },
      canRecall && session ? ports.archive?.(session) : undefined,
    ]);
    if (cancelled() || (store && store.active().id !== session?.id)) return cancel();
    config.memories = memoryRows;
    if (archive) config.archive = archive;
    note({ module: 'dialogue', code: 'dialogue.context.ready', category: 'business', level: 'debug', status: 'succeeded', details: { memoryCount: Array.isArray(memoryRows) ? memoryRows.length : 0, localMemory: !!localMemory, localOnly: !!prepared.localOnly } });
    let { notice, localOnly } = prepared;
    if (localMemory) {
      localOnly = true;
      Object.assign(user, { localMemory: true });
    }
    const hasImages = prepared.images.length > 0;
    const response: { canon?: Canon } = {};
    let turn: Generated | undefined = localMemory ? { text: localMemory.message } : undefined;
    if (!localOnly) {
      ports.validateModel?.(config);
      if (!config.model?.trim()) throw Error('请先填写模型名称。');
      try {
        turn = await ports.generate({
          input, signal, config, prepared, history,
          onStage(phase) {
            if (!active()) return;
            pending.phase = phase;
            pending.phaseStarted = ports.now();
            ports.pending(pending);
          },
          onDelta(delta) {
            if (!active()) return;
            const draft = (pending.draft || '') + delta;
            if (draft.length > 16000) throw Error('回复正文过长。');
            pending.draft = draft;
            const now = ports.now();
            if (now - (pending.draftBroadcast || 0) > 50) {
              pending.draftBroadcast = now;
              ports.pending(pending);
            }
          },
          onAttempt(attempt) {
            if (!active()) return;
            pending.modelAttempt = attempt;
            pending.phase = (attempt.switched ? '已切换至备用模型：' : '正在生成：') + attempt.model;
            ports.pending(pending);
          },
          onResult(result) { if (active()) response.canon = result; },
        });
        notice = [notice, turn.appearanceNotice, turn.textNotice].filter(Boolean).join('\n');
      } catch (error) {
        if (!hasImages || cancelled()) throw error;
        localOnly = true;
        notice = '[图片处理提示] 本次图片识别请求未完成（' + (error as Error).message + '）。未自动重试，也未将模型判为不支持图片；请稍后重发，或单独发送文字。';
      }
    }
    streaming = false;
    if (cancelled() || (store && store.active().id !== session?.id)) return cancel();
    const memories = config.memories as { _validate?(): boolean } | undefined;
    if (memories?._validate && !memories._validate()) throw Error('记忆或共享授权已改变，旧回复已取消。');
    const { canon } = response;
    const fallback = canon?.status === 'fallback';
    const content = turn ? turn.text + (notice ? '\n\n' + notice : '') : notice || '[图片处理提示] 本次图片未能识别，请用文字补充。';
    const spokenText = turn?.text || content;
    const userContext = (text + (hasImages ? '\n[本轮图片不保留在历史中，后续不能假装重新看到图片]' : '')).slice(0, 2000);
    const approved = turn && !fallback && !localOnly && !options.story ? turn : undefined;
    const cue = approved && scene ? sceneCue(approved, scene) : {};
    const plan = approved && ports.publishBatch && !turn?.appearanceEvent
      ? matchingPlan(approved.dialoguePlan, spokenText, scene || {}) : undefined;
    const parts: Delivery[] = plan ? messages(plan.beats) : [{ kind: 'message', text: spokenText }];
    if (!plan?.beats.some(beat => beat.sceneChange || beat.sceneMark || beat.sceneAction)) {
      Object.assign(parts[0], cue);
    } else if (cue.sceneMark && !plan.beats.some(beat => beat.sceneMark || beat.sceneChange)) {
      // The packet can specify the starting position in HEAD and the motion in a beat.
      parts[0].sceneMark = cue.sceneMark;
    }
    const next = localOnly || externalShared ? history : [...history, { role: 'user', content: userContext },
      { role: 'assistant', content: parts.length > 1 ? parts[0].text! : content }].slice(-12);
    let offset = 0;
    const assistants = parts.map((part, index) => {
      const line = part.text!;
      let presentation: unknown = fallback ? null : turn?.presentation ?? null;
      if (parts.length > 1) {
        const start = spokenText.indexOf(line, offset);
        offset = start + line.length;
        presentation = slicePresentation(presentation, start, offset);
      }
      try { ports.validatePresentation(line, presentation); }
      catch { presentation = ports.localPresentation(line, text, next); }
      return {
        id: ports.newId(), turnId, sequence: index + 1, time: ports.now(), role: 'assistant', channel, presentation,
        text: line + (turn && notice && index === parts.length - 1 ? '\n\n' + notice : ''), spokenText: line,
        ...(index === 0 && turn?.usage ? { usage: turn.usage } : {}),
        ...(plan || Object.keys(cue).length ? { delivery: part } : {}), ...options.story,
        ...(localMemory ? { localMemory: true } : {}),
      };
    });
    if ((plan || (options.accepted && !localOnly && !fallback)) && ports.beforeFirst) {
      if (!await ports.beforeFirst(parts[0], assistants) || cancelled() || store?.active().id !== session?.id) return cancel();
      assistants[0].time = ports.now();
    }
    const assistant = assistants[0];
    if (store && session) {
      try {
        const context = localOnly || options.story ? [null, null] : [userContext, assistant.text];
        store.append(session.id, options.accepted ? [assistant] : [user, assistant],
          { contextTexts: options.accepted ? context.slice(1) : context });
      }
      catch (error) { throw Error('聊天记录写入失败，请检查磁盘空间和资料目录权限。', { cause: error }); }
      committed = true;
      localMemory?.commit();
      note({ module: 'dialogue', code: 'dialogue.persist.succeeded', category: 'state', level: 'debug', status: 'succeeded', details: { session: !!session, assistantCount: assistants.length } });
    }
    const event = {
      canon, appearance: fallback ? null : turn?.appearanceEvent, followup: plan?.continuation === 'continue', continuation: plan?.continuation,
      diagnostic: fallback && turn?.diagnostic ? { ...turn.diagnostic, finalPlan: null, fallback: true, reason: 'dialogue-fallback' } : turn?.diagnostic,
      ...(scene?.key && cue.sceneMark ? { sceneMark: { scene: scene.key, name: cue.sceneMark } } : {}),
    };
    if (ports.publishBatch) ports.publishBatch(user, assistants, store && !options.story ? next : null, event);
    else ports.publish(user, assistant, store && !options.story ? next : null, event);
    if (!options.story && !localOnly && !externalShared && session?.memoryPolicy !== 'isolated') {
      try { ports.remember?.(user, assistant, fallback ? null : turn?.plan, !options.hasMedia && !fallback, session); }
      catch { ports.memoryFailed?.(); }
    }
    note({ module: 'dialogue', code: 'dialogue.turn.succeeded', category: 'action', level: 'info', status: 'succeeded', details: { committed, localOnly: !!localOnly, assistantCount: assistants.length } });
    return { ok: true, canon, text: content, spokenText, id: assistant.id, notice, localOnly,
      ...(channel === 'qq' && parts.length > 1 ? { replies: assistants.map(row => row.spokenText) } : {}) };
  } catch (error) {
    ports.discard?.();
    if (cancelled()) {
      note({ module: 'dialogue', code: 'dialogue.turn.cancelled', category: 'recovery', level: 'info', status: 'cancelled', details: { reason: 'signal-or-session-changed' } });
      return cancellation;
    }
    if (committed) return { error: '对话已保存，展示时发生错误。', committed: true };
    if (pending.draft && !options.accepted) ports.interrupted?.(user, { id: ports.newId(), role: 'assistant', text: '[回复中断，未保存为成功对话]\n' + pending.draft,
      incomplete: true, time: ports.now(), channel });
    const canon = { version: options.canonVersion, status: 'fallback', reason: 'provider-error', sourceIds: [], kind: 'adaptation' };
    ports.fallback?.(canon);
    note({ module: 'dialogue', code: 'dialogue.turn.failed', category: 'error', level: 'error', status: 'failed', details: { committed, fallback: true }, error: diagnosticError(error) });
    return { error: (error as Error)?.message || '暂时无法回复。', fallback: true, canon };
  } finally {
    streaming = false;
    ports.pending(null);
  }
}
