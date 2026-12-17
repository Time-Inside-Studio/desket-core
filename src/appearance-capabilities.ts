// Explicit package capabilities; legacy renderer fallbacks never prove support.
import type { AppearanceManifest, AppearanceRules, OutfitSettings, SubstateServices } from './appearance-rules';
import { copy as clone } from './snapshot-value';
import { profiles } from './expression';

type AppearancePack = {
  manifest?: { characterId?: string; presentation?: { avatar?: string } };
  read(key: 'appearance'): AppearanceManifest;
  read(key: 'appearanceRules'): AppearanceRules;
  file: (relative: string) => unknown;
};

type CapabilityOptions = {
  pack: AppearancePack;
  composition: {
    restricted: (settings: OutfitSettings) => boolean;
    activeSubstate: (edits: unknown, settings: OutfitSettings) => string;
    faceIds?: (recipe: unknown, options: object) => string[];
    resolve?: (manifest: AppearanceManifest, settings: OutfitSettings) => unknown;
  };
  substates: Pick<SubstateServices, 'current' | 'list' | 'preflight'>;
  edits: unknown;
};

export function createCapabilities({ pack, composition: C, substates: states, edits }: CapabilityOptions) {
  const manifest = clone(pack.read('appearance')),
    rules = clone(pack.read('appearanceRules')),
    identity = clone(pack.manifest);
  function file(relative?: string) {
    if (!relative) return false;
    try {
      pack.file(relative);
      return true;
    } catch {
      return false;
    }
  }
  function check(settings: OutfitSettings, currentEdits = edits) {
    const edits = currentEdits;
    if (settings.mode === 'custom') return { status: 'executable', reason: 'custom-artwork' };
    const pose = manifest.composition.poses[settings.pose],
      body = pose?.bodies?.[settings.outfit];
    if (!body) return { status: 'unsupported', reason: 'unsupported-pose' };
    if (!settings.adultMode && C.restricted(settings)) return { status: 'unsupported', reason: 'restricted' };
    const saved = settings.outfitSubstates?.[settings.outfit],
      selected = typeof saved === 'string' ? saved : saved?.[settings.pose];
    if (selected && selected !== C.activeSubstate(edits, settings))
      return { status: 'unsupported', reason: 'unknown-or-restricted-substate' };
    // resolve() has intentional legacy fallbacks. Reject before calling it.
    const row = states.current(edits, settings);
    if (!row?.available)
      return {
        status: row?.reason === 'restricted' ? 'unsupported' : 'broken',
        reason: row?.reason || 'unknown-substate',
      };
    if (!!settings.shoes !== row.traits.shoes || (settings.shoes && row.id === 'original' && !body.shoes))
      return { status: 'unsupported', reason: 'unsupported-shoes' };
    const ids = [(settings.shoes && body.shoes) || body.default];
    if (!pose.back && pose.runtimeEyes && pose.runtimeMouths && C.faceIds && C.resolve)
      ids.push(...C.faceIds(C.resolve(manifest, settings), {}).filter(Boolean));
    for (const [slot, key, policy] of [
      ['headwear', 'headwear', 'headwearOutfits'],
      ['waist', 'waist', 'waistOutfits'],
    ] as const) {
      const id = settings[key];
      if (!id || id === 'none') continue;
      // A saved outfit-specific accessory may remain inactive outside its outfit.
      if (rules?.[policy]?.[id] && !rules[policy][id].includes(settings.outfit)) continue;
      if (!pose[slot]?.[id]) return { status: 'unsupported', reason: 'unsupported-accessory' };
      ids.push(pose[slot][id]);
    }
    if (!states.preflight(row) || ids.some((id) => !file(manifest.composition.assets[id]?.file)))
      return { status: 'broken', reason: 'missing-asset' };
    if (!settings.adultMode && ids.some((id) => manifest.composition.assets[id]?.restricted))
      return { status: 'unsupported', reason: 'restricted' };
    return { status: 'executable', reason: 'ok', substate: row.id, traits: clone(row.traits) };
  }
  function pair(pose: string, outfit: string, currentEdits = edits) {
    const edits = currentEdits;
    if (!manifest.composition.poses[pose]?.bodies[outfit])
      return { pose, outfit, status: 'unsupported', reason: 'unsupported-pose', wear: [], substates: [] };
    const settings = {
      ...rules.defaults,
      pose,
      outfit,
      adultMode: true,
      shoes: false,
      headwear: 'none',
      waist: 'none',
      outfitSubstates: { [outfit]: { [pose]: 'original' } },
    };
    const rows = states.list(edits, settings),
      result = check(settings, edits);
    return {
      pose,
      outfit,
      ...result,
      restricted: rules.restrictedOutfits?.includes(outfit),
      wear: [
        ...new Set(rows.filter((r) => r.available && r.automatic && states.preflight(r)).map((r) => r.traits.wear)),
      ],
      trousers: rules.clothingFamilies?.[outfit]?.trousers || null,
      substates: rows.map((r) => {
        const complete = r.available && states.preflight(r);
        return {
          id: r.id,
          name: r.name,
          traits: clone(r.traits),
          restricted: !!r.restricted,
          status: complete ? 'executable' : r.reason === 'restricted' ? 'unsupported' : 'broken',
          reason: complete ? 'ok' : r.reason === 'ok' ? 'missing-asset' : r.reason,
        };
      }),
    };
  }
  function bath() {
    const avatar = identity?.presentation?.avatar,
      head = manifest.bath?.head;
    const body = manifest.composition.poses.sitting?.bodies['bath-safe'];
    return {
      mode: head && file(head) && body && file(manifest.composition.assets[body.default]?.file) ? 'body' : 'portrait',
      head: file(head) ? head : avatar,
      avatarAvailable: file(avatar),
      audio: Object.fromEntries(Object.entries(manifest.bath?.audio || {}).filter(([, value]) => file(value))),
    };
  }
  function view(settings: OutfitSettings, currentEdits = edits) {
    const edits = currentEdits;
    const p = manifest.composition.poses[settings.pose];
    return {
      characterId: identity?.characterId,
      poses: clone(rules.poseNames),
      outfits: clone(rules.outfitNames),
      pairs: Object.keys(rules.outfitNames).map((outfit) => pair(settings.pose, outfit, edits)),
      current: check(settings, edits),
      headwear: clone(rules.headNames),
      waist: clone(rules.waistNames),
      expressions: {
        visible: !p?.back,
        reason: p?.back
          ? 'back-without-face'
          : !Object.keys(p?.runtimeEyes || {}).length || !Object.keys(p?.runtimeMouths || {}).length
            ? 'missing-expression-assets'
            : 'ok',
        ids: Object.keys(profiles).filter((id) => {
          const profile = profiles[id];
          return !p?.back && p?.runtimeEyes?.[profile.eyes] && p?.runtimeMouths?.[profile.mouth];
        }),
      },
      sceneBackgrounds: Object.fromEntries(
        ['work', 'break', 'home', 'festival', 'bath'].map((id) => [
          id,
          manifest.scenes?.[id]
            ? {
                status: file(manifest.scenes[id].file) ? 'executable' : 'broken',
                reason: file(manifest.scenes[id].file) ? 'ok' : 'missing-asset',
              }
            : { status: 'unsupported', reason: 'not-declared' },
        ]),
      ),
      transitions: rules.transitions
        ? { status: 'declared', holdMs: rules.transitions.holdMs }
        : { status: 'unsupported', reason: 'not-declared' },
      bath: bath(),
    };
  }
  return { check, pair, view, bath, file };
}
