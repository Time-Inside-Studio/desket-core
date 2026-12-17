type TouchLine = {
  text: string;
  id?: string;
  source?: string;
  canon?: { sourceIds?: unknown };
  librarySource?: string;
  category?: string;
  skip?: boolean;
};
type TouchResult = {
  part: string;
  touchOverride?: unknown;
  id?: unknown;
  face?: unknown;
  emotion?: unknown;
  expression?: unknown;
  canon?: unknown;
  [key: string]: unknown;
};
type TouchContext = { relationship?: unknown };

export function touchGate(ports: {
  alive(): boolean;
  replyBlocked(): boolean;
  waiting(): boolean;
  generated: boolean;
  generating(): boolean;
}): 'disabled' | 'blocked' | 'wait' | 'ready' {
  if (!ports.alive()) return 'disabled';
  if (ports.replyBlocked() || (ports.waiting() && !ports.generated)) return 'blocked';
  if (!ports.generated && ports.generating()) return 'wait';
  return 'ready';
}

export function waitingTouchValid(ports: {
  alive(): boolean;
  quitting(): boolean;
  suspended(): boolean;
  replyBlocked(): boolean;
  sleeping(): boolean;
  focusMode(): boolean;
  clickThrough(): boolean;
  sameLibrary(): boolean;
  sameScene(): boolean;
  sameContext(): boolean;
  visible(): boolean;
}): boolean {
  return (
    ports.alive() &&
    !ports.quitting() &&
    !ports.suspended() &&
    !ports.replyBlocked() &&
    !ports.sleeping() &&
    !ports.focusMode() &&
    !ports.clickThrough() &&
    ports.sameLibrary() &&
    ports.sameScene() &&
    ports.sameContext() &&
    ports.visible()
  );
}

export function waitingTouchChoice(touchOverride: unknown, bathing: boolean): 'override' | 'pick' {
  return touchOverride || bathing ? 'override' : 'pick';
}

export function selectTouch<Result extends TouchResult, Context extends TouchContext>(
  local: Result,
  generated: TouchLine | null,
  bathing: boolean,
  ports: {
    available: boolean;
    context(): Context;
    local(context: Context, part: string): TouchLine | null;
    pick(context: Context, part: string): TouchLine | null;
  },
): Result {
  if (local.touchOverride || bathing || generated?.skip || !(generated || ports.available)) return local;
  const context = ports.context(),
    manual = generated ? null : ports.local(context, local.part),
    line = generated || (manual ? null : ports.pick(context, local.part));
  if (manual) {
    const result = {
      ...local,
      text: manual.text,
      source: manual.source,
      kind: 'local',
      sourceIds: [],
      provenance: '手动编辑的本地台词',
    };
    delete result.id;
    delete result.canon;
    return result;
  }
  if (line) {
    const result = {
      ...local,
      text: line.text,
      source: 'touch-api',
      kind: 'generated',
      sourceIds: line.canon?.sourceIds || [],
      canon: line.canon,
      provenance:
        (line.librarySource === 'candidate' ? '当日模型候选' : '长期本地语库') +
        ' · ' +
        (line.category === 'special' ? '特别台词（仅一次）' : '日常随机台词'),
      relationship: context.relationship,
      libraryCategory: line.category,
      libraryId: line.id,
    };
    delete result.id;
    delete result.face;
    delete result.emotion;
    delete result.expression;
    return result;
  }
  return local;
}

export function unavailableReason(message: string | undefined): string {
  const reasons: Record<string, string> = {
    请先显示桌宠: 'pet-hidden',
    请先回到桌面: 'scene-active',
    专注模式中: 'focus-mode',
    点击穿透已开启: 'click-through',
    正在拖动: 'dragging',
    正在切换外观: 'appearance-changing',
    正在互动: 'interaction-busy',
    本地互动插件已停用: 'plugin-disabled',
    请先开启角色短语音并调高音量: 'voice-disabled',
    等角色回应完再试: 'voice-cooldown',
  };
  return (message && reasons[message]) || (message?.endsWith('正在休息') ? 'sleeping' : 'conditions-unavailable');
}
