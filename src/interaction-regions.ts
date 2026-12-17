export type InteractionRules = {
  labels?: Record<string, string>;
  regions?: Record<string, Array<[string, Array<[number, number]>]>>;
  fallbackParts?: Record<string, string>;
  backOnly?: string[];
};

export function createInteractionRegions(initialRules?: InteractionRules) {
  const labels: Record<string, string> = {},
    regions: Record<string, Array<[string, Array<[number, number]>]>> = {},
    fallbackParts: Record<string, string> = {};
  const canonicalPart = (part: string) => (part === 'head' ? 'crown' : part);
  const backOnly = new Set<string>();
  let disposed = false;
  function configure(value?: InteractionRules) {
    if (disposed) throw new Error('触摸上下文已释放');
    if (!value) return;
    const next = JSON.parse(JSON.stringify(value));
    for (const [target, source] of [
      [labels, next.labels],
      [regions, next.regions],
      [fallbackParts, next.fallbackParts],
    ]) {
      for (const key of Object.keys(target)) delete target[key];
      Object.assign(target, source);
    }
    backOnly.clear();
    for (const part of next.backOnly || []) backOnly.add(part);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const table of [labels, regions, fallbackParts]) for (const key of Object.keys(table)) delete table[key];
    backOnly.clear();
  }
  configure(initialRules);
  function partForPose(part: string, pose = 'standing') {
    part = canonicalPart(part);
    // Old callers and delayed scene refreshes can still name the previous view's part.
    const aliases: Record<string, string> = pose.startsWith('back-')
      ? { crown: 'occiput', torso: 'back' }
      : { occiput: 'crown', back: 'torso', buttocks: 'legs' };
    return aliases[part] || part;
  }
  function availableParts(pose = 'standing') {
    return [...new Set((regions[pose] || []).map((row) => row[0]).concat(fallbackParts[pose] || []))];
  }
  function hiddenPart(part: string, back: boolean) {
    return backOnly.has(part) ? !back : back && ['crown', 'torso'].includes(part);
  }
  function contains(x: number, y: number, polygon: Array<[number, number]>) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [a, b] = polygon[i],
        [c, d] = polygon[j];
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
    }
    return inside;
  }
  function partAt(
    x: number,
    y: number,
    box: { x: number; y: number; width: number; height: number } | null,
    contentTop = 0,
    mirrored = false,
    pose = contentTop > 0.1 ? 'sitting' : 'standing',
  ) {
    if (disposed || !box || !(box.width > 0) || !(box.height > 0) || contentTop >= 1) return null;
    let u = (x - box.x) / box.width;
    const v = ((y - box.y) / box.height - contentTop) / (1 - contentTop);
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    if (mirrored) u = 1 - u;
    for (const [part, polygon] of regions[pose] || regions.standing || []) if (contains(u, v, polygon)) return part;
    return v >= 0.7 && availableParts(pose).includes('legs') ? 'legs' : fallbackParts[pose] || null;
  }
  return {
    configure,
    dispose,
    partAt,
    labels,
    regions,
    contains,
    canonicalPart,
    partForPose,
    availableParts,
    hiddenPart,
  };
}
