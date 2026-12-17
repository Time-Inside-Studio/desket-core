export type ActorIdentity = { characterName?: unknown; otherNames?: unknown[] };

// A local ownership veto for explicit named targets, independent of model intent.
export function otherTarget(text: unknown, identity: ActorIdentity = {}): boolean {
  const value = String(text || '').normalize('NFKC');
  const current = typeof identity.characterName === 'string' ? identity.characterName.normalize('NFKC') : '';
  const ownRanges: Array<{ start: number; end: number }> = [];
  if (current) {
    for (let start = value.indexOf(current); start !== -1; start = value.indexOf(current, start + 1)) {
      ownRanges.push({ start, end: start + current.length });
    }
  }
  return (identity.otherNames || []).some((name) => {
    if (typeof name !== 'string') return false;
    const other = name.normalize('NFKC');
    if (!other || other === current) return false;
    for (let start = value.indexOf(other); start !== -1; start = value.indexOf(other, start + 1)) {
      if (!ownRanges.some((range) => range.start <= start && range.end >= start + other.length)) return true;
    }
    return false;
  });
}
