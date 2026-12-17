// Routes are deterministic package rules. Intermediate views never mutate a save.
import type { AppearanceManifest, AppearanceRules, OutfitSettings, SubstateServices } from './appearance-rules';
import { copy as clone } from './snapshot-value';

type TransitionOptions = {
  manifest: AppearanceManifest;
  rules?: AppearanceRules;
  composition: {
    wearing: (edits: unknown, settings: OutfitSettings) => string;
    restricted: (layer: { outfit: string; wear: string }) => boolean;
    poseSettings: (edits: unknown, settings: OutfitSettings, pose: string) => OutfitSettings | null;
  };
  substates: Pick<SubstateServices, 'current' | 'available' | 'preflight'>;
};
type TransitionStage =
  { cover: true; settings?: never; substate?: never } | { cover?: never; settings: OutfitSettings; substate: string };

export function createTransitions({ manifest, rules, composition: C, substates: States }: TransitionOptions) {
  const config = rules?.transitions;
  function route(from: OutfitSettings, to: OutfitSettings, edits: unknown) {
    if (!config || from.mode === 'custom' || to.mode === 'custom' || from.outfit === to.outfit) return null;
    const kind = (id: string) => config.categories[id],
      under = (id: string) => ['ordinary', 'trousers', 'underwear'].includes(kind(id));
    const items: { outfit: string; wear: string }[] = [],
      push = (outfit: string, wear = 'full') => {
        if (items.at(-1)?.outfit !== outfit || items.at(-1)?.wear !== wear) items.push({ outfit, wear });
      };
    const a = C.wearing(edits, from),
      b = C.wearing(edits, to),
      pa = rules.clothingFamilies?.[from.outfit]?.trousers,
      pb = rules.clothingFamilies?.[to.outfit]?.trousers;
    const same = pa && pa === pb && kind(from.outfit) !== 'underwear' && kind(to.outfit) !== 'underwear';
    if (same) {
      if (a !== 'shirtless' && b !== 'shirtless') push(from.outfit, 'shirtless');
    } else {
      if (from.outfit === 'exposed') push('zenra');
      if (under(from.outfit) && kind(from.outfit) !== 'underwear') push('underwear');
      if (!under(from.outfit) || !under(to.outfit)) push('zenra');
      if (under(to.outfit) && kind(to.outfit) !== 'underwear') push('underwear');
    }
    // Omit already-completed layers and duplicate final layers.
    const raw = items.filter(
      (s, i) => !(i === 0 && s.outfit === from.outfit && s.wear === a) && !(s.outfit === to.outfit && s.wear === b),
    );
    if (!manifest.composition.poses[to.pose]?.bodies[to.outfit]) throw Error('unsupported-pose');
    if (!manifest.composition.poses[from.pose]?.bodies[to.outfit])
      return { version: 1, holdMs: config.holdMs, stages: [{ cover: true }], poseFallback: true };
    const prior = States.current(edits, from)?.traits;
    const stages: TransitionStage[] = [];
    for (const s of raw) {
      if (!manifest.composition.poses[from.pose]?.bodies[s.outfit]) throw Error('missing-compatible-recipe');
      if (!to.adultMode && (C.restricted(s) || s.wear === 'shirtless')) {
        if (!stages.at(-1)?.cover) stages.push({ cover: true });
        continue;
      }
      let settings = { ...clone(to), outfit: s.outfit, pose: from.pose, mode: 'original' };
      const pose = manifest.composition.poses[from.pose];
      if (
        !settings.headwear ||
        !pose.headwear?.[settings.headwear] ||
        (rules.headwearOutfits?.[settings.headwear] && !rules.headwearOutfits[settings.headwear].includes(s.outfit))
      ) {
        settings.headwear = 'none';
        settings.helmet = false;
      }
      if (
        settings.waist &&
        rules.waistOutfits?.[settings.waist] &&
        !rules.waistOutfits[settings.waist].includes(s.outfit)
      )
        settings.waist = 'none';
      const accessories = (prior?.accessories || []).filter(
        (name) => !config.accessoryOutfits?.[name] || config.accessoryOutfits[name].includes(s.outfit),
      );
      const desired = {
        arousal: prior?.arousal || 'normal',
        surface: prior?.surface || 'dry',
        opening: prior?.opening || 'closed',
        stain: prior?.stain || 'none',
        phase: prior?.phase || 'none',
        faceSweat: !!prior?.faceSweat,
        shoes: !!from.shoes,
        wear: s.wear,
        accessories,
      };
      const rows = States.available(edits, settings);
      const row = rows.find(
        (r) =>
          r.automatic && Object.entries(desired).every(([k, v]) => JSON.stringify(r.traits[k]) === JSON.stringify(v)),
      );
      if (!row) throw Error('missing-compatible-recipe');
      settings = {
        ...settings,
        outfitSubstates: {
          ...settings.outfitSubstates,
          [s.outfit]: { ...(settings.outfitSubstates?.[s.outfit] as Record<string, string>), [from.pose]: row.id },
        },
      };
      if (!States.preflight(row)) throw Error('missing-asset');
      stages.push({ settings, substate: row.id });
    }
    if (from.pose !== to.pose) {
      const settings = C.poseSettings(edits, to, from.pose),
        row = settings && States.current(edits, settings);
      if (!settings || !row?.available || !States.preflight(row))
        return { version: 1, holdMs: config.holdMs, stages: [{ cover: true }], poseFallback: true };
      stages.push({ settings, substate: row.id });
    }
    return stages.length ? { version: 1, holdMs: config.holdMs, stages } : null;
  }
  return { route };
}
