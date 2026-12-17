// Borrow the selected appearance services; their owner controls disposal.
type Fields = Record<string, unknown>;
type View = { settings: Fields; location: string; locks?: Fields };
type FeedbackServices = {
  composition: {
    wearing(edits: unknown, settings: Fields): string;
    activeSubstate(edits: unknown, settings: Fields): string;
    seated(pose: unknown): boolean;
  };
  substates: { current(edits: unknown, settings: Fields): { traits: Fields } | null };
};
export function createAppearanceDialogue({ composition: C, substates: States }: FeedbackServices) {
  if (
    !C ||
    [C.wearing, C.activeSubstate, C.seated].some((method) => typeof method !== 'function') ||
    !States ||
    typeof States.current !== 'function'
  )
    throw new TypeError('手动外观回应缺少显式角色服务');

  // Describe only committed changes. This path never asks a model to change appearance.
  function reply(before: View, after: View, patch: Fields, edits: unknown) {
    const a = before.settings,
      b = after.settings,
      lines = [];
    if (a.outfit !== b.outfit) lines.push('换好了。你看这样行不行？');
    else if (C.wearing(edits, a) !== C.wearing(edits, b))
      lines.push(C.wearing(edits, b) === 'shirtless' ? '上衣脱了。这样凉快些。' : '衣服穿好了。别担心。');
    const row = States.current(edits, b),
      t = row?.traits;
    if (C.activeSubstate(edits, a) !== C.activeSubstate(edits, b) || patch.resetBody || patch.pause === true) {
      if (
        t?.arousal === 'normal' &&
        t.surface === 'dry' &&
        t.opening === 'closed' &&
        !t.faceSweat &&
        t.stain === 'none' &&
        t.phase === 'none'
      )
        lines.push('好了，恢复平常的样子了。');
      else if (t?.arousal === 'aroused') lines.push('……有反应了。别一直盯着看。');
      else if (t?.surface === 'wet') lines.push('身上湿了。拿条毛巾给我吧。');
      else if (t?.surface === 'sweaty' || t?.faceSweat) lines.push('有点出汗了。让我歇一会儿。');
      else lines.push('嗯，换成这样了。');
    }
    if (a.pose !== b.pose)
      lines.push(
        C.seated(b.pose)
          ? '那就坐一会儿。你也歇歇。'
          : C.seated(a.pose)
            ? '站起来了。要我过去？'
            : '转过来了。这样看得清？',
      );
    if (before.location !== after.location)
      lines.push(
        (
          {
            work: '到工地了。待在我看得见的地方。',
            break: '在这儿歇会儿吧。',
            home: '到家了。放松点。',
            festival: '到祭典了。跟紧我。',
            bath: '到浴室了。小心脚下。',
          } as Record<string, string>
        )[after.location] || '到这边来了。',
      );
    if (a.headwear !== b.headwear || a.helmet !== b.helmet)
      lines.push(
        b.headwear === 'helmet' ? '安全帽戴好了。' : b.headwear === 'none' ? '头上的摘掉了。' : '头饰戴好了。',
      );
    if (a.shoes !== b.shoes) lines.push(b.shoes ? '鞋穿好了。' : '鞋脱好了。');
    if (a.waist !== b.waist) lines.push(b.waist === 'none' ? '腰上的东西卸下了。' : '腰上的东西装好了。');
    if (['expression', 'expressionEyes', 'expressionMouth', 'expressionBlush'].some((k) => a[k] !== b[k]))
      lines.push('……看我的脸做什么。想笑就笑吧。');
    if (!lines.length && JSON.stringify(before.locks) !== JSON.stringify(after.locks))
      lines.push(Object.values(after.locks || {}).some(Boolean) ? '嗯，先保持这样。' : '好了，放松下来了。');
    if (!lines.length) return null;
    return { text: lines.join(''), source: 'appearance-manual', kind: 'local', emotion: 'neutral' };
  }
  return { reply };
}
