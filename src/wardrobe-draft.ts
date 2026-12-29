import { copy } from './snapshot-value';

type Patch = Record<string, unknown> & {
  outfitSubstates?: Record<string, Record<string, unknown>>;
  pose?: string;
  behaviorMode?: string;
};
type Draft = {
  patch: Patch;
  previewPose: string;
  fixPose: boolean;
  tab: string;
  dirty: boolean;
  patchDirty: boolean;
  revision: number;
};
type Pending = { id: number; patch: Patch; status: 'waiting' | 'needs-review'; draftRevision: number; error?: unknown };
type Outcome = { error?: unknown; [key: string]: unknown };
type View = { draft: Draft | null; pending: Pending | null; applying: { id: number } | null; outcome: Outcome | null };
const fields = new Set([
  'outfit',
  'wear',
  'outfitSubstates',
  'headwear',
  'helmet',
  'waist',
  'shoes',
  'expression',
  'expressionEyes',
  'expressionMouth',
  'expressionBlush',
  'mode',
]);

export function createWardrobeDraft({
  current,
  blocked,
  apply,
  onChange = () => {},
}: {
  current(): { pose: string; [key: string]: unknown };
  blocked(): unknown;
  apply(patch: Patch): Promise<Outcome | null | undefined> | Outcome | null | undefined;
  onChange?(view: View): void;
}) {
  let draft: Draft | null = null,
    pending: Pending | null = null,
    applying: Pending | null = null,
    outcome: Outcome | null = null,
    disposed = false,
    serial = 0;
  const changed = () => onChange(view());
  function view(): View {
    return {
      draft: draft ? copy(draft) : null,
      pending: pending ? copy(pending) : null,
      applying: applying ? { id: applying.id } : null,
      outcome: outcome ? copy(outcome) : null,
    };
  }
  function open(tab = 'outfit') {
    if (disposed) throw Error('角色已停止');
    if (!draft) {
      const settings = current();
      draft = {
        patch: {},
        previewPose: settings.pose,
        fixPose: false,
        tab,
        dirty: false,
        patchDirty: false,
        revision: 0,
      };
    } else draft.tab = tab;
    changed();
    return view();
  }
  function edit(patch: Patch, preview?: { pose: string; fixed: boolean }) {
    if (!draft || disposed) throw Error('衣柜尚未打开');
    if (
      !patch ||
      typeof patch !== 'object' ||
      Array.isArray(patch) ||
      Object.keys(patch).some((key) => !fields.has(key))
    )
      throw Error('搭配选项无效');
    if (preview && (typeof preview.pose !== 'string' || !preview.pose)) throw Error('预览姿态无效');
    const next = copy(patch),
      previous = draft.patch.outfitSubstates;
    if (next.outfitSubstates && previous)
      next.outfitSubstates = Object.fromEntries(
        [...new Set([...Object.keys(previous), ...Object.keys(next.outfitSubstates)])].map((outfit) => [
          outfit,
          { ...previous[outfit], ...next.outfitSubstates![outfit] },
        ]),
      );
    draft.patch = { ...draft.patch, ...next };
    if (preview) {
      draft.previewPose = preview.pose;
      draft.fixPose = preview.fixed;
    }
    draft.patchDirty = true;
    draft.dirty = true;
    draft.revision++;
    changed();
    return view();
  }
  function pose(value: string, fixPose = draft?.fixPose) {
    if (!draft || disposed || typeof value !== 'string' || !value) throw Error('预览姿态无效');
    const fixing = !!fixPose;
    draft.dirty = draft.patchDirty || fixing;
    draft.previewPose = value;
    draft.fixPose = fixing;
    draft.revision++;
    changed();
    return view();
  }
  function candidate() {
    if (!draft) return null;
    return { ...copy(current()), ...copy(draft.patch), pose: draft.previewPose };
  }
  function confirm({ replace = false } = {}) {
    if (!draft || disposed) throw Error('衣柜尚未打开');
    if (pending && !replace) return { status: 'replace-required' };
    const patch = copy(draft.patch);
    if (draft.fixPose) {
      patch.pose = draft.previewPose;
      patch.behaviorMode = 'fixed';
    }
    if (!Object.keys(patch).length) return { status: 'unchanged' };
    pending = { id: ++serial, patch, status: 'waiting', draftRevision: draft.revision };
    outcome = null;
    draft.patchDirty = false;
    draft.dirty = false;
    changed();
    void check();
    return { status: 'accepted', id: serial };
  }
  async function check() {
    if (disposed || applying || !pending || pending.status !== 'waiting') return;
    const reason = blocked();
    if (reason) return;
    const entry = pending;
    pending = null;
    applying = entry;
    changed();
    if (disposed || serial !== entry.id) {
      applying = null;
      return;
    }
    let result: Outcome | null | undefined;
    try {
      result = await apply(copy(entry.patch));
    } catch (error) {
      result = { error: (error as { message?: unknown }).message || '搭配应用失败' };
    }
    if (disposed) return;
    applying = null;
    outcome = result || { ok: true };
    if (result?.error && entry.id === serial && !pending)
      pending = { ...entry, status: 'needs-review', error: result.error };
    else if (!result?.error && draft?.revision === entry.draftRevision) {
      draft.patch = {};
      draft.fixPose = false;
      draft.patchDirty = false;
      draft.dirty = false;
    }
    changed();
    if (pending?.status === 'waiting') void check();
    return result;
  }
  function cancelPending() {
    if (!pending) return false;
    pending = null;
    serial++;
    changed();
    return true;
  }
  function reportOutcome(value: Outcome) {
    outcome = copy(value);
    changed();
  }
  function close() {
    draft = null;
    changed();
  }
  function dispose() {
    disposed = true;
    draft = null;
    pending = null;
    serial++;
  }
  return { open, edit, pose, candidate, confirm, check, cancelPending, reportOutcome, close, dispose, view };
}
