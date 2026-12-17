import { createDecoder, locations, signature } from './appearance-input';
import { createTransitions } from './appearance-transition';
import { createCapabilities } from './appearance-capabilities';
import { Recovery } from './appearance-recovery';
import { otherTarget } from './appearance-actor';
import * as wardrobe from './chat-wardrobe';
import { copy as clone } from './snapshot-value';

type Fields = Record<string, any>;
type Settings = Fields & { outfit: string; pose: string; shoes?: boolean };
type Presets = {
  entries: Record<string, NonNullable<Parameters<typeof signature>[0]>>;
  substates: Record<string, Fields[]>;
};
type CapabilityServices = Parameters<typeof createCapabilities>[0];
type TransitionServices = Parameters<typeof createTransitions>[0];
export interface CharacterStateServices {
  pack: CapabilityServices['pack'] & {
    manifest: Fields;
    catalog(): { assets: Fields[] };
    read(key: 'profile'): { identity?: Fields; relationships?: Fields[] };
  };
  state: { validateSettings(input: Fields, previous: Fields): Settings };
  composition: Fields &
    Parameters<typeof createDecoder>[0] &
    CapabilityServices['composition'] &
    TransitionServices['composition'] & {
      restricted(settings: { outfit: string }): boolean;
      substateOptions(edits: Fields, outfit: string, pose: string): Fields[];
    };
  substates: Fields &
    TransitionServices['substates'] &
    CapabilityServices['substates'] & { actions(input: string, rows: Fields[], traits: unknown): Fields[] };
  presets: Presets;
  nextId(): string;
}

// All services are borrowed. The caller owns their lifetimes; this factory
// snapshots package data and presets and never resolves the active character.
export function createCharacterState({
  pack,
  state: S,
  composition: C,
  substates: States,
  presets,
  nextId,
}: CharacterStateServices) {
  if (!pack || typeof pack.read !== 'function' || typeof pack.catalog !== 'function')
    throw new TypeError('角色会话缺少显式角色包');
  for (const [key, service, names] of [
    ['state', S, ['validateSettings']],
    [
      'composition',
      C,
      ['activeSubstate', 'editKey', 'poseSettings', 'restricted', 'separatesWear', 'substateOptions', 'wearing'],
    ],
    [
      'substates',
      States,
      ['actions', 'available', 'clothingRequest', 'current', 'list', 'named', 'preflight', 'resolve', 'validate'],
    ],
  ] as [string, Fields, string[]][])
    if (!service || names.some((name) => typeof service[name] !== 'function'))
      throw new TypeError('角色会话缺少显式服务：' + key);
  if (!C.outfitNames || !C.poseNames || !C.clothingNames || !presets?.entries || !presets?.substates)
    throw new TypeError('角色会话缺少外观规则或预设');
  const manifest = clone(pack.read('appearance')),
    builtins = clone(presets);
  if (!manifest?.composition?.poses) throw new TypeError('角色会话缺少外观清单');
  const profile = pack.manifest?.name ? clone(pack.read('profile')) : null;
  const actorIdentity = pack.manifest?.name
    ? {
        characterName: pack.manifest.name,
        aliases: clone(profile?.identity?.aliases || []),
        otherNames: (profile?.relationships || [])
          .flatMap((r) => [r.name, r.name?.replace(/(?:亲方|先生|师傅)$/, ''), ...(r.aliases || [])])
          .filter((n) => n && n !== pack.manifest.name),
      }
    : {};
  const sources = new Map(clone(pack.catalog().assets).map((a) => [a.id, a]));
  const rules = clone(pack.read('appearanceRules'));
  const transitions = createTransitions({ manifest, rules, composition: C, substates: States });
  const capabilities =
    rules && pack.manifest?.characterId
      ? createCapabilities({ pack, composition: C, substates: States, edits: builtins })
      : null;
  const recoveries = new WeakMap();
  const same = (first: unknown, second: unknown) => JSON.stringify(first) === JSON.stringify(second);
  // Outfit-specific saved accessories remain selected, while Composition hides
  // them outside their declared outfits. Temporary route stages also hide them.
  function projectedStable(
    session: CharacterSession,
    settings: Settings,
    changed: string[] = [],
    edits = session.edits || builtins,
  ) {
    const record = recoveries.get(session);
    if (!record) return clone(settings);
    const stable = record.recovery.stable(settings, changed);
    if (stable.pose !== settings.pose) {
      const ported = C.poseSettings(edits, settings, stable.pose);
      if (!ported) return null;
      stable.outfitSubstates = ported.outfitSubstates;
    }
    return stable;
  }
  function stableLegal(session: CharacterSession, settings: Settings, changed: string[], edits: Fields) {
    const stable = projectedStable(session, settings, changed, edits);
    return !!stable && (!capabilities || capabilities.check(stable, edits).status === 'executable');
  }
  function fields(session: CharacterSession): Fields {
    return { ...clone(session.settings), location: session.location };
  }
  function touch(session: CharacterSession, before: Fields, explicit: string[] = []) {
    const record = recoveries.get(session);
    if (record)
      record.recovery.touch([
        ...new Set([...explicit, ...Object.keys(fields(session)).filter((k) => !same(before[k], fields(session)[k]))]),
      ]);
  }

  const dimensions = ['outfit', 'pose', 'body', 'location'];
  // Only complete, bundled layer recipes with matching source metadata are eligible.
  // A renamed preset alone is never evidence of a body state.
  function recipes() {
    const result: Fields = {};
    for (const [scope, items] of Object.entries(builtins.substates)) {
      const [pose, outfit] = scope.split(':');
      for (const kind of ['aroused', 'sweaty', 'wet']) {
        const candidates = items.filter((s) => (kind === 'aroused' ? s.name === '勃起' : false));
        if (kind === 'aroused')
          candidates.push(...items.filter((s) => /^材质 · (长裤|正装|便服|祭典|泳装|内裤|浴衣)_勃起$/.test(s.name)));
        if (kind === 'sweaty')
          candidates.push(...items.filter((s) => /^材质 · (半裸汗水|全裸汗水|衬衫汗水|脸汗)$/.test(s.name)));
        if (kind === 'wet') candidates.push(...items.filter((s) => s.name === '材质 · 湿身'));
        const shoeVariant = (item: Fields) =>
          (builtins.entries[scope + ':' + item.id] || builtins.entries[scope])?.states?.[0]?.layers.some(
            (l) => !l.follow && l.frames.some((id) => /股间.*_鞋\.png$/.test(sources.get(id)?.source || '')),
          ) || false;
        candidates.sort((a, b) => Number(shoeVariant(a)) - Number(shoeVariant(b)));
        for (const item of candidates) {
          const project = builtins.entries[scope + ':' + item.id] || builtins.entries[scope];
          const layers = project?.states?.[0]?.layers;
          if (
            project?.states?.length !== 1 ||
            !layers?.some((l) => l.slot === 'body' && l.visible !== false) ||
            layers.some((l) => l.frames.length !== 1)
          )
            continue;
          const explicit = layers
            .filter((l) => l.visible !== false && !l.follow)
            .flatMap((l) => l.frames)
            .map((id) => sources.get(id));
          const match = explicit.some(
            (a) =>
              a &&
              a.pose === pose &&
              (a.outfit === outfit ||
                (!a.outfit &&
                  (kind !== 'aroused' || (['work', 'shirt', 'hanra'].includes(outfit) && /长裤/.test(a.source))))) &&
              (kind === 'aroused'
                ? /勃起/.test(a.source) && !/张开|射精/.test(a.source)
                : kind === 'wet'
                  ? /湿身/.test(a.source)
                  : /汗/.test(a.source)),
          );
          if (!match) continue;
          result[scope] ||= {};
          result[scope][kind] = { id: item.id, shoes: shoeVariant(item), signature: signature(project) };
          break;
        }
      }
    }
    for (const [scope, items] of Object.entries(builtins.substates))
      for (const item of items.filter(
        (s) => s.wear === 'shirtless' && s.bodyKind !== 'normal' && s.opening !== 'open',
      )) {
        const project = builtins.entries[scope + ':' + item.id],
          layers = project?.states?.[0]?.layers;
        if (
          !layers ||
          project.states?.length !== 1 ||
          layers.some((l) => l.frames.length !== 1) ||
          !layers.some((l) => l.slot === 'body' && !l.follow)
        )
          continue;
        const key = scope + ':shirtless';
        result[key] ||= {};
        // Preserve each audited footwear variant, rather than choosing one by its label.
        result[key][item.bodyKind + (item.shoes ? ':shoes' : '')] = {
          id: item.id,
          shoes: item.shoes,
          signature: signature(project),
        };
      }
    return result;
  }
  const approved = recipes();
  const decode = createDecoder(C);
  class CharacterSession {
    [key: string]: any;
    readonly id: string;
    readonly surface: string;
    settings: Settings;
    pending: Map<string, Fields>;
    results: Map<string, Fields>;
    revision: number;
    epoch: number;
    constructor(settings: Settings, location: string, pose = settings.pose, surface = 'scene') {
      this.surface = surface;
      this.id = nextId();
      this.settings = clone(C.poseSettings(builtins, settings, pose) || settings);
      delete this.settings.wear;
      const saved = this.settings.outfitSubstates?.[this.settings.outfit];
      const selected = (typeof saved === 'string' ? saved : saved?.[this.settings.pose])
        ? States.current(builtins, this.settings)
        : null;
      this.entered = clone(settings);
      this.location = location;
      this.body = { arousal: selected?.traits.arousal || 'normal', surface: selected?.traits.surface || 'dry' };
      this.universal = !!selected && selected.id !== 'original';
      this.bodyManual = !!selected && selected.id !== 'original';
      this.baselines = clone(settings.outfitSubstates || {});
      this.locks = Object.fromEntries(dimensions.map((k) => [k, false]));
      this.versions = Object.fromEntries(dimensions.map((k) => [k, 0]));
      this.warm = 0;
      this.cool = 0;
      this.pending = new Map();
      this.results = new Map();
      this.revision = 0;
      this.epoch = 0;
      this.poseOwned = false;
      if (!(typeof saved === 'string' ? saved : saved?.[this.settings.pose]))
        this.choose(this.settings, C.activeSubstate(builtins, this.settings));
      if (capabilities) {
        const recovery = new Recovery(
          {
            identity: () => this.id,
            read: () => fields(this),
            validate: (next) =>
              capabilities.check(next as typeof this.settings, this.edits || builtins).status === 'executable',
            merge: ({ current, after, restored, preserved }) => {
              if (restored.includes('pose') && preserved.includes('outfitSubstates')) {
                const ported = C.poseSettings(this.edits || builtins, current as Settings, String(after.pose));
                if (!ported) return null;
                after.outfitSubstates = ported.outfitSubstates;
              }
              return after;
            },
            write: (next) => {
              const { location, ...settings } = next;
              this.settings = settings as Settings;
              this.location = location;
            },
          },
          nextId,
        );
        let token = null;
        if (surface === 'scene' && this.settings.pose !== settings.pose) {
          const patch = { pose: this.settings.pose, outfitSubstates: this.settings.outfitSubstates };
          this.settings = clone(settings);
          token = recovery.begin('scene', patch).id || null;
        }
        recoveries.set(this, { recovery, token });
      }
    }
    view() {
      const row = States.current(this.edits || builtins, this.settings);
      return {
        surface: this.surface,
        id: this.id,
        revision: this.revision,
        epoch: this.epoch,
        settings: clone(this.settings),
        location: this.location,
        body: { ...this.body },
        substate: row ? { id: row.id, name: row.name, traits: row.traits } : null,
        locks: { ...this.locks },
      };
    }
    effective(state: Fields) {
      return {
        ...state,
        settings: {
          ...state.settings,
          ...clone(this.settings),
          wear: C.wearing(this.edits || builtins, this.settings),
        },
        sceneLocation: this.location,
      };
    }
    invalidate() {
      this.pending.clear();
      this.epoch++;
    }
    reject(reason: string, details = {}) {
      this.lastPreparation = { status: 'held', reason, ...details };
      return null;
    }
    baseline(outfit = this.settings.outfit, pose = this.settings.pose) {
      const saved = this.baselines[outfit];
      return (typeof saved === 'string' ? saved : saved?.[pose]) || 'original';
    }
    choose(settings: Fields, id: string) {
      settings.outfitSubstates = {
        ...settings.outfitSubstates,
        [settings.outfit]: { ...settings.outfitSubstates?.[settings.outfit], [settings.pose]: id },
      };
    }
    remapNamedDefaults(renamed: Fields, previousEdits: Fields, edits: Fields) {
      // Naming detaches the old default recipe. Preserve references only when the
      // new named recipe is the same content, never apply a different saved draft.
      const content = (project: Fields) => {
        if (!project) return null;
        const { id: _id, name: _name, ...rest } = project;
        return JSON.stringify(rest);
      };
      let changed = false;
      for (const [scope, id] of Object.entries(renamed)) {
        const [pose, outfit, ...rest] = scope.split(':');
        if (
          rest.length ||
          typeof id !== 'string' ||
          !/^[a-f0-9-]{36}$/.test(id) ||
          !Object.hasOwn(C.poseNames, pose) ||
          !Object.hasOwn(C.outfitNames, outfit) ||
          !manifest.composition.poses[pose]?.bodies[outfit] ||
          !previousEdits?.entries?.[scope]
        )
          continue;
        const project = edits?.entries?.[C.editKey(outfit, pose, id)];
        if (content(project) !== content(previousEdits.entries[scope])) continue;
        const selection = { ...this.settings, outfit, pose, outfitSubstates: { [outfit]: { [pose]: id } } };
        if (C.activeSubstate(edits, selection) !== id) continue;
        for (const key of ['settings', 'baselines']) {
          const map = key === 'settings' ? this.settings.outfitSubstates : this.baselines,
            saved = map?.[outfit],
            selected = typeof saved === 'string' ? saved : saved?.[pose];
          if (selected !== 'default') continue;
          const next = S.validateSettings(
            { outfitSubstates: { [outfit]: { [pose]: id } } },
            { ...this.settings, outfitSubstates: map },
          ).outfitSubstates;
          if (key === 'settings') this.settings = { ...this.settings, outfitSubstates: next };
          else this.baselines = next;
          changed = true;
        }
      }
      if (changed) {
        this.invalidate();
        this.revision++;
      }
      return changed;
    }
    followPose(pose: string, edits = this.edits || builtins) {
      if (!manifest.composition.poses[pose]?.bodies[this.settings.outfit]) return false;
      const next = C.poseSettings(edits, this.settings, pose);
      if (!next) return false;
      if (next === this.settings) return true;
      const baseline = C.poseSettings(edits, { ...this.settings, outfitSubstates: this.baselines }, pose);
      this.settings = next;
      if (baseline) this.baselines = baseline.outfitSubstates;
      this.invalidate();
      this.revision++;
      return true;
    }
    normalFor(wear: string, settings: Fields, edits: Fields) {
      // Recovery uses the canonical normal recipe, never the last manual selection.
      if (wear === 'full' || settings.outfit === 'hanra') return 'original';
      const items = C.substateOptions(edits, settings.outfit, settings.pose).filter(
        (s) => s.wear === wear && s.bodyKind === 'normal' && s.opening !== 'open' && s.shoes === settings.shoes,
      );
      return (
        items.find((s) => {
          const key = C.editKey(settings.outfit, settings.pose, s.id);
          return (
            builtins.entries[key] &&
            (!s.restricted || settings.adultMode) &&
            signature(edits.entries?.[key]) === signature(builtins.entries[key])
          );
        })?.id || null
      );
    }
    target(body: Fields, settings: Settings, edits: Fields, wear = C.wearing(edits, settings), restore = false) {
      if (this.universal) {
        const prior = States.current(edits, this.settings),
          normal = clone(settings);
        const changed =
          settings.outfit !== this.settings.outfit ||
          settings.pose !== this.settings.pose ||
          wear !== C.wearing(edits, this.settings) ||
          body.arousal !== this.body.arousal ||
          body.surface !== this.body.surface;
        if (restore || changed) this.choose(normal, this.normalFor(wear, settings, edits) || 'original');
        const traits =
          settings.outfit !== this.settings.outfit || restore ? States.current(edits, normal)?.traits : prior?.traits;
        const row = States.resolve(edits, normal, {
          ...traits,
          arousal: body.arousal,
          surface: body.surface,
          wear,
          shoes: !!settings.shoes,
        });
        return row?.id || null;
      }
      if (body.arousal === 'normal' && body.surface === 'dry') {
        return this.normalFor(wear, settings, edits);
      }
      // There are no audited combined recipes yet: never discard an existing state.
      if (body.arousal === 'aroused' && body.surface !== 'dry') return null;
      const kind = body.arousal === 'aroused' ? 'aroused' : body.surface;
      const recipe =
        approved[
          C.editKey(settings.outfit, settings.pose) +
            (wear === 'shirtless' && settings.outfit !== 'hanra' ? ':shirtless' : '')
        ]?.[kind + (wear === 'shirtless' && settings.outfit !== 'hanra' && settings.shoes ? ':shoes' : '')];
      if (!recipe) return null;
      if (kind === 'aroused' && recipe.shoes !== settings.shoes) return null;
      const item = C.substateOptions(edits, settings.outfit, settings.pose).find((s) => s.id === recipe.id);
      const project =
        edits.entries?.[C.editKey(settings.outfit, settings.pose, recipe.id)] ||
        edits.entries?.[C.editKey(settings.outfit, settings.pose)];
      return item && (!item.restricted || settings.adultMode) && signature(project) === recipe.signature
        ? recipe.id
        : null;
    }
    context(edits: Fields) {
      const wardrobeOutfits =
        this.surface === 'desktop' && pack.manifest?.characterId === wardrobe.characterId
          ? wardrobe.outfits(rules)
          : undefined;
      if (this.settings.sceneAutoBody === false)
        return {
          ...actorIdentity,
          wardrobeOutfits,
          sessionId: this.id,
          outfit: this.settings.outfit,
          wear: C.wearing(edits, this.settings),
          pose: this.settings.pose,
          location: this.location,
          body: this.body,
          locks: this.locks,
          automatic: false,
          candidates: {},
          wearCandidates: {},
          substateCandidates: [],
        };
      const candidates: Fields = {},
        wearCandidates: Fields = {};
      for (const outfit of Object.keys(C.clothingNames)) {
        if (C.restricted({ outfit }) && !this.settings.adultMode) continue;
        candidates[outfit] = {};
        wearCandidates[outfit] = {};
        for (const pose of Object.keys(C.poseNames))
          if (manifest.composition.poses[pose]?.bodies[outfit]) {
            const settings = { ...this.settings, outfit, pose };
            candidates[outfit][pose] = ['aroused', 'sweaty', 'wet'].filter((kind) =>
              this.target(
                { arousal: kind === 'aroused' ? 'aroused' : 'normal', surface: kind === 'aroused' ? 'dry' : kind },
                settings,
                edits,
              ),
            );
            wearCandidates[outfit][pose] = ['full', 'shirtless'].filter((wear) =>
              this.normalFor(wear, settings, edits),
            );
          }
      }
      const rows = States.available(edits, this.settings),
        selected = States.current(edits, this.settings);
      return {
        ...actorIdentity,
        wardrobeOutfits,
        sessionId: this.id,
        privateEnabled: !!this.settings.adultMode,
        outfit: this.settings.outfit,
        wear: C.wearing(edits, this.settings),
        pose: this.settings.pose,
        location: this.location,
        body: this.body,
        substate: selected ? { id: selected.id, name: selected.name, traits: selected.traits } : null,
        substateCandidates: rows
          .filter((r) => States.preflight(r))
          .map((r) => ({ id: r.id, name: r.name, traits: r.traits, automatic: r.automatic })),
        locks: this.locks,
        automatic: this.settings.sceneAutoBody !== false,
        candidates,
        wearCandidates,
        clothingFamilies: clone(rules?.clothingFamilies || {}),
        accessoryOutfits: clone(rules?.transitions?.accessoryOutfits || {}),
        outfitNames: Object.fromEntries(Object.keys(candidates).map((k) => [k, C.outfitNames[k]])),
        poseNames: C.poseNames,
      };
    }
    stableSettings() {
      return projectedStable(this, this.settings, [], this.edits || builtins) || clone(this.entered);
    }
    capability(edits = this.edits || builtins) {
      return capabilities?.check(this.settings, edits) || null;
    }
    manual(patch: Fields, edits: Fields) {
      if (!capabilities) return this.applyManual(patch, edits);
      if (patch.lock && !dimensions.includes(patch.lock)) return false;
      const before = fields(this);
      // Revoke old loads even when this new request is rejected.
      this.invalidate();
      for (const [key, names] of [
        ['outfit', C.outfitNames],
        ['pose', C.poseNames],
        ['headwear', C.headNames],
        ['waist', C.waistNames],
      ])
        if (patch[key] !== undefined && !Object.hasOwn(names, patch[key])) {
          this.reject('unsupported-target', { recognized: true });
          return false;
        }
      if (patch.outfit && !(patch.adultMode ?? this.settings.adultMode) && C.restricted({ outfit: patch.outfit })) {
        this.reject('restricted', { recognized: true });
        return false;
      }
      const shadow = Object.assign(Object.create(Object.getPrototypeOf(this)), clone({ ...this, edits: undefined }));
      shadow.pending = new Map();
      if (patch.helmet !== undefined && patch.headwear === undefined)
        patch = { ...patch, headwear: patch.helmet ? 'helmet' : 'none' };
      for (const [key, policy] of [
        ['headwear', 'headwearOutfits'],
        ['waist', 'waistOutfits'],
      ] as const)
        if (
          patch[key] &&
          rules?.[policy]?.[patch[key]] &&
          !rules[policy][patch[key]].includes(patch.outfit || this.settings.outfit)
        ) {
          this.reject('unsupported-accessory', { recognized: true });
          return false;
        }
      if (
        patch.outfit &&
        Object.hasOwn(C.outfitNames, patch.outfit) &&
        !manifest.composition.poses[patch.pose || this.settings.pose]?.bodies[patch.outfit]
      ) {
        this.reject('unsupported-pose', { recognized: true });
        return false;
      }
      if (shadow.applyManual(patch, edits) === false) return false;
      if (patch.outfitSubstates && patch.shoes === undefined) {
        const row = States.current(edits, shadow.settings);
        if (row) shadow.settings.shoes = row.traits.shoes;
      }
      const explicitBody = patch.outfitSubstates || patch.resetBody || patch.pause;
      if (!explicitBody && (patch.outfit !== undefined || patch.pose !== undefined || patch.wear !== undefined)) {
        const prior = States.current(edits, this.settings),
          selected = States.current(edits, shadow.settings);
        if (
          prior &&
          selected &&
          ['arousal', 'surface', 'opening', 'stain', 'phase', 'faceSweat'].some(
            (k) => !same(prior.traits[k], selected.traits[k]),
          )
        ) {
          const row = States.resolve(edits, shadow.settings, {
            ...prior.traits,
            wear: patch.wear || selected.traits.wear,
            shoes: !!shadow.settings.shoes,
          });
          if (!row) {
            this.reject('missing-compatible-recipe', { recognized: true });
            return false;
          }
          shadow.choose(shadow.settings, row.id);
          shadow.body = { arousal: row.traits.arousal, surface: row.traits.surface };
        }
      }
      const result = capabilities.check(shadow.settings, edits);
      if (result.status !== 'executable') {
        this.reject(result.reason, { recognized: true });
        return false;
      }
      if (!stableLegal(this, shadow.settings, Object.keys(patch), edits)) {
        this.reject('missing-compatible-recipe', { recognized: true });
        return false;
      }
      Object.assign(this, shadow);
      this.edits = edits;
      const explicit = Object.keys(patch).flatMap((key) =>
        key === 'wear'
          ? ['outfitSubstates', 'outfit']
          : key === 'lock' || key === 'unlock'
            ? patch[key] === 'all'
              ? Object.keys(before)
              : patch[key] === 'body'
                ? ['outfitSubstates']
                : patch[key] === 'outfit'
                  ? ['outfit', 'headwear', 'waist', 'shoes']
                  : [patch[key]]
            : [key],
      );
      touch(this, before, explicit);
      return;
    }
    applyManual(patch: Fields, edits: Fields) {
      this.edits = edits;
      if (patch.unlock) {
        for (const k of dimensions)
          if (patch.unlock === 'all' || patch.unlock === k) {
            this.locks[k] = false;
            this.versions[k]++;
            if (k === 'pose') this.poseOwned = false;
          }
        this.pending.clear();
        this.lastPreparation = null;
        this.revision++;
        return;
      }
      if (patch.lock) {
        if (!dimensions.includes(patch.lock)) return false;
        this.locks[patch.lock] = true;
        this.versions[patch.lock]++;
        if (patch.lock === 'pose') this.poseOwned = true;
        this.invalidate();
        this.lastPreparation = null;
        this.revision++;
        return;
      }
      const before = this.settings,
        previousWear = C.wearing(edits, before);
      let selected = S.validateSettings(patch, before);
      const poseOnly =
        patch.pose !== undefined &&
        selected.outfit === before.outfit &&
        !patch.outfitSubstates &&
        patch.wear === undefined;
      if (poseOnly) {
        const next = C.poseSettings(edits, before, selected.pose);
        if (!next) return false;
        selected = { ...selected, outfitSubstates: next.outfitSubstates };
      }
      const wearChange = ['full', 'shirtless'].includes(patch.wear);
      const normal = wearChange ? this.normalFor(patch.wear, selected, edits) : null,
        target = wearChange ? this.target(this.body, selected, edits, patch.wear) : null;
      if (wearChange && (!normal || !target)) return false;
      if (patch.outfit !== undefined && patch.outfit !== before.outfit) selected.pantsReturn = null;
      this.settings = selected;
      if (patch.location && locations.includes(patch.location)) {
        this.location = patch.location;
        this.versions.location++;
      }
      for (const k of ['outfit', 'pose']) if (patch[k] !== undefined) this.versions[k]++;
      if (patch.pose !== undefined) this.poseOwned = true;
      if (wearChange) {
        this.choose(this.settings, target);
        this.baselines[this.settings.outfit] = {
          ...(typeof this.baselines[this.settings.outfit] === 'object' ? this.baselines[this.settings.outfit] : {}),
          [this.settings.pose]: normal,
        };
        if (patch.outfit === undefined) this.versions.outfit++;
      } else if (patch.outfitSubstates) {
        this.baselines = S.validateSettings(
          { outfitSubstates: patch.outfitSubstates },
          { ...this.entered, outfitSubstates: this.baselines },
        ).outfitSubstates;
        const row = States.current(edits, this.settings);
        this.body = { arousal: row?.traits.arousal || 'normal', surface: row?.traits.surface || 'dry' };
        this.universal = true;
        this.bodyManual = true;
        this.versions.body++;
      } else if (poseOnly) {
        const baseline = C.poseSettings(edits, { ...before, outfitSubstates: this.baselines }, selected.pose);
        if (baseline) this.baselines = baseline.outfitSubstates;
      } else if (patch.outfit !== undefined || patch.pose !== undefined) {
        const wear = this.settings.outfit === before.outfit ? previousWear : C.wearing(edits, this.settings),
          normal = this.normalFor(wear, this.settings, edits);
        const target = this.target(this.body, this.settings, edits, wear);
        if (target) this.choose(this.settings, target);
        else {
          this.body = { arousal: 'normal', surface: 'dry' };
          this.choose(this.settings, normal || this.baseline());
        }
        if (normal)
          this.baselines[this.settings.outfit] = {
            ...(typeof this.baselines[this.settings.outfit] === 'object' ? this.baselines[this.settings.outfit] : {}),
            [this.settings.pose]: normal,
          };
      }
      if (patch.resetBody === true) {
        this.resetBody(edits);
        this.versions.body++;
      }
      if (patch.pause !== undefined) {
        this.locks.body = !!patch.pause;
        this.versions.body++;
        if (patch.pause) this.resetBody(edits);
      }
      this.pending.clear();
      this.lastPreparation = null;
      this.revision++;
    }
    resetBody(edits: Fields = builtins) {
      this.bodyManual = false;
      const normal = this.normalFor(C.wearing(edits, this.settings), this.settings, edits) || 'original';
      this.body = { arousal: 'normal', surface: 'dry' };
      this.warm = 0;
      this.cool = 0;
      this.choose(this.settings, normal);
      this.baselines[this.settings.outfit] = {
        ...(typeof this.baselines[this.settings.outfit] === 'object' ? this.baselines[this.settings.outfit] : {}),
        [this.settings.pose]: normal,
      };
    }
    sync(settings: Fields, edits: Fields) {
      this.edits = edits;
      const fingerprint = () =>
        JSON.stringify([
          this.settings.outfit,
          this.settings.pose,
          this.settings.outfitSubstates,
          this.settings.mode,
          this.settings.adultMode,
          this.settings.sceneAutoBody,
          this.body,
        ]);
      const old = fingerprint();
      const outfit = this.settings.outfit,
        pose = this.settings.pose;
      if (!this.baselines[outfit]?.[pose] && typeof this.baselines[outfit] !== 'string') {
        this.baselines[outfit] = { ...this.baselines[outfit], [pose]: C.activeSubstate(edits, this.settings) };
      }
      const active: Fields = {};
      for (const key of ['outfit', 'pose', 'headwear', 'helmet', 'waist', 'shoes', 'outfitSubstates', 'pantsReturn'])
        active[key] = this.settings[key];
      this.settings = S.validateSettings(
        { ...settings, ...active, adultMode: settings.adultMode, sceneAutoBody: settings.sceneAutoBody },
        this.settings,
      );
      if (
        (!settings.adultMode && this.body.arousal === 'aroused') ||
        (settings.sceneAutoBody === false &&
          !this.bodyManual &&
          (this.body.arousal !== 'normal' || this.body.surface !== 'dry'))
      )
        this.resetBody(edits);
      if (
        (this.body.arousal !== 'normal' || this.body.surface !== 'dry') &&
        !this.target(this.body, this.settings, edits)
      )
        this.resetBody(edits);
      this.choose(this.settings, C.activeSubstate(edits, this.settings));
      if (old !== fingerprint()) {
        this.invalidate();
        this.revision++;
      }
    }
    prepare(id: string, action: Fields, versions: Fields, edits: Fields, epoch = this.epoch): Fields | null {
      if (!action) return this.reject('no-change-requested');
      if (action.basis === 'noncurrent') return this.reject('noncurrent');
      if (epoch !== this.epoch) return this.reject('stale-session');
      if (this.settings.sceneAutoBody === false) return this.reject('automatic-disabled');
      if (this.settings.mode === 'custom') return this.reject('custom-artwork');
      try {
        action = decode(action)!;
      } catch {
        return this.reject('invalid-action');
      }
      if (action.basis === 'noncurrent') return this.reject('noncurrent');
      if (action.meaning?.operation === 'remove-pants') return this.preparePants(id, action, versions, edits, epoch);
      if (action.meaning?.operation === 'restore-pants')
        return this.prepareRestorePants(id, action, versions, edits, epoch);
      if (action.substate || action.opening || (action.arousal && action.basis === 'action'))
        return this.prepareSubstate(id, action, versions, edits, epoch);
      const settings = clone(this.settings),
        body = { ...this.body },
        locks = { ...this.locks };
      let warm = this.warm,
        cool = this.cool;
      const allowed = (key: string) => versions[key] === this.versions[key] && !this.locks[key];
      if (['action', 'instruction'].includes(action.basis)) {
        for (const k of ['outfit', 'pose', 'location'])
          if (action[k] && action[k] !== this[k] && action[k] !== this.settings[k] && !allowed(k))
            return this.reject(this.locks[k] ? 'locked-' + k : 'stale-version');
        if (action.wear && action.wear !== C.wearing(edits, this.settings) && (!allowed('outfit') || !allowed('body')))
          return this.reject(this.locks.outfit ? 'locked-outfit' : this.locks.body ? 'locked-body' : 'stale-version');
      }
      if (action.control && action.basis === 'instruction' && versions.body === this.versions.body) {
        locks.body = action.control === 'pause';
        if (locks.body) {
          body.arousal = 'normal';
          body.surface = 'dry';
          warm = cool = 0;
        }
      }
      const automatic =
        this.settings.sceneAutoBody !== false &&
        (!locks.body || action.control === 'resume') &&
        versions.body === this.versions.body;
      if (automatic) {
        warm = action.signal === 'intimate' ? warm + 1 : 0;
        cool = action.signal === 'cooling' ? cool + 1 : 0;
        if (action.signal === 'explicit' || warm >= 2) body.arousal = 'aroused';
        if (action.signal === 'ended' || cool >= 2) {
          body.arousal = 'normal';
          warm = cool = 0;
        }
        if (action.surface && ['action', 'instruction'].includes(action.basis)) body.surface = action.surface;
        if (action.arousal && action.basis === 'instruction') body.arousal = action.arousal;
      }
      if (['action', 'instruction'].includes(action.basis)) {
        for (const k of ['outfit', 'pose']) if (action[k] && allowed(k)) settings[k] = action[k];
      }
      if ((C.restricted(settings) || action.wear === 'shirtless') && !settings.adultMode)
        return this.reject('restricted');
      if (!manifest.composition.poses[settings.pose]?.bodies[settings.outfit]) return this.reject('unsupported-pose');
      const previousWear = C.wearing(edits, this.settings),
        wear =
          action.wear && ['action', 'instruction'].includes(action.basis) && allowed('outfit') && allowed('body')
            ? action.wear
            : settings.outfit === this.settings.outfit
              ? previousWear
              : settings.outfit === 'hanra'
                ? 'shirtless'
                : 'full';
      const restore = !!action.outfit && ['action', 'instruction'].includes(action.basis) && allowed('outfit');
      const target = this.target(body, settings, edits, wear, restore);
      if (target) this.choose(settings, target);
      else if (
        settings.outfit !== this.settings.outfit ||
        settings.pose !== this.settings.pose ||
        wear !== previousWear
      )
        return this.reject('missing-compatible-recipe');
      else Object.assign(body, this.body);
      const location =
        action.location && ['action', 'instruction'].includes(action.basis) && allowed('location')
          ? action.location
          : this.location;
      const changed =
        JSON.stringify([settings, body, location, locks]) !==
        JSON.stringify([this.settings, this.body, this.location, this.locks]);
      const baselines = clone(this.baselines);
      if (wear !== previousWear || settings.pose !== this.settings.pose || settings.outfit !== this.settings.outfit) {
        const normal = this.normalFor(wear, settings, edits);
        baselines[settings.outfit] = {
          ...(typeof baselines[settings.outfit] === 'object' ? baselines[settings.outfit] : {}),
          [settings.pose]: normal,
        };
      }
      if (capabilities) {
        const result = capabilities.check(settings, edits);
        if (result.status !== 'executable') return this.reject(result.reason, { recognized: true });
      }
      const event = {
        surface: this.surface,
        sessionId: this.id,
        id,
        offset: 0,
        timing: changed ? action.timing || 'start' : 'start',
        changed,
        revision: this.revision,
        epoch: this.epoch,
        settings,
        body,
        location,
        locks,
        warm,
        cool,
        baselines,
        wear,
        universal: !!this.universal,
        poseOwned: this.poseOwned || settings.pose !== this.settings.pose,
        versions: { ...this.versions },
      };
      this.pending.clear();
      this.pending.set(id, event);
      this.lastPreparation = { status: 'approved', reason: 'ok' };
      return clone(event);
    }
    preparePants(id: string, action: Fields, versions: Fields, edits: Fields, epoch = this.epoch): Fields | null {
      if (!['action', 'instruction'].includes(action.basis)) return this.reject('noncurrent');
      if (
        (!C.separatesWear(this.settings.outfit) && this.settings.outfit !== 'hanra') ||
        C.wearing(edits, this.settings) !== 'shirtless'
      )
        return this.reject('unsupported-clothing', { recognized: true, operation: 'remove-pants' });
      if (this.locks.outfit) return this.reject('locked-outfit');
      if (!this.settings.adultMode) return this.reject('restricted');
      if (
        (action.outfit && ![this.settings.outfit, 'underwear'].includes(action.outfit)) ||
        (action.pose && action.pose !== this.settings.pose) ||
        (action.location && action.location !== this.location) ||
        (action.wear && action.wear !== 'full')
      )
        return this.reject('conflicting-traits');
      const settings = { ...this.settings, outfit: 'underwear' },
        body = manifest.composition.poses[settings.pose]?.bodies.underwear;
      if (!body) return this.reject('unsupported-pose');
      if (settings.shoes && !body.shoes) return this.reject('missing-compatible-recipe');
      const prior = States.current(edits, this.settings)?.traits;
      if (!prior) return this.reject('missing-compatible-recipe');
      const row = States.resolve(edits, settings, {
        ...prior,
        opening: 'closed',
        wear: 'full',
        shoes: !!settings.shoes,
      });
      if (!row) return this.reject('missing-compatible-recipe');
      if (
        (action.substate && ![row.id, row.name, '内裤'].includes(action.substate)) ||
        ['arousal', 'surface', 'opening'].some((k) => action[k] !== undefined && action[k] !== row.traits[k])
      )
        return this.reject('conflicting-traits');
      const event = this.prepareSubstate(
        id,
        { ...action, outfit: 'underwear', wear: 'full', substate: row.id },
        versions,
        edits,
        epoch,
      );
      if (event) {
        event.settings.pantsReturn = {
          outfit: this.settings.outfit,
          pose: this.settings.pose,
          substate: States.current(edits, this.settings)?.id,
        };
        this.pending.set(id, clone(event));
      }
      return event;
    }
    prepareRestorePants(
      id: string,
      action: Fields,
      versions: Fields,
      edits: Fields,
      epoch = this.epoch,
    ): Fields | null {
      if (!['action', 'instruction'].includes(action.basis)) return this.reject('noncurrent');
      if (this.settings.outfit !== 'underwear') return this.reject('unsupported-clothing', { recognized: true });
      const source = this.settings.pantsReturn;
      if (!source) return this.reject('pants-source-unknown', { recognized: true });
      if (this.locks.outfit) return this.reject('locked-outfit');
      if (
        (action.outfit && action.outfit !== source.outfit) ||
        (action.pose && action.pose !== this.settings.pose) ||
        (action.location && action.location !== this.location) ||
        (action.wear && action.wear !== 'shirtless')
      )
        return this.reject('conflicting-traits');
      const settings = { ...this.settings, outfit: source.outfit };
      const traits = States.current(edits, this.settings)?.traits;
      const wanted = { ...traits, wear: 'shirtless', opening: 'closed', shoes: !!settings.shoes };
      const original =
        source.pose === settings.pose ? States.available(edits, settings).find((r) => r.id === source.substate) : null;
      const compatible =
        original &&
        Object.entries(wanted).every(
          ([key, value]) =>
            ['fixed', 'known'].includes(key) || JSON.stringify(original.traits[key]) === JSON.stringify(value),
        );
      const row = compatible ? original : States.resolve(edits, settings, wanted);
      if (!row) return this.reject('missing-compatible-recipe');
      if (
        (action.substate && ![row.id, row.name].includes(action.substate)) ||
        ['arousal', 'surface', 'opening'].some((k) => action[k] !== undefined && action[k] !== row.traits[k])
      )
        return this.reject('conflicting-traits');
      const event = this.prepareSubstate(
        id,
        { ...action, outfit: source.outfit, wear: 'shirtless', substate: row.id },
        versions,
        edits,
        epoch,
      );
      if (event) {
        event.settings.pantsReturn = null;
        this.pending.set(id, clone(event));
      }
      return event;
    }
    prepareSubstate(id: string, action: Fields, versions: Fields, edits: Fields, epoch = this.epoch): Fields | null {
      if (epoch !== this.epoch) return this.reject('stale-session');
      if (this.settings.sceneAutoBody === false) return this.reject('automatic-disabled');
      if (this.settings.mode === 'custom') return this.reject('custom-artwork');
      if (!['action', 'instruction'].includes(action.basis)) return this.reject('noncurrent');
      if (Object.keys(this.versions).some((k) => versions[k] !== this.versions[k])) return this.reject('stale-version');
      const locks = clone(this.locks);
      if (action.basis === 'instruction' && action.control) locks.body = action.control === 'pause';
      if (locks.body && action.control !== 'pause') return this.reject('locked-body');
      const settings = clone(this.settings);
      for (const k of ['outfit', 'pose'])
        if (action[k]) {
          if (this.locks[k] && action[k] !== settings[k]) return this.reject('locked-' + k);
          settings[k] = action[k];
        }
      if ((C.restricted(settings) || action.wear === 'shirtless') && !settings.adultMode)
        return this.reject('restricted');
      if (!manifest.composition.poses[settings.pose]?.bodies[settings.outfit]) return this.reject('unsupported-pose');
      const prior = States.current(edits, this.settings)?.traits;
      if (action.outfit && !action.substate)
        this.choose(
          settings,
          this.normalFor(action.wear || (settings.outfit === 'hanra' ? 'shirtless' : 'full'), settings, edits) ||
            'original',
        );
      const row = action.substate
        ? States.named(States.list(edits, settings), action.substate, prior)
        : States.resolve(edits, settings, {
            ...(action.outfit ? States.current(edits, settings)?.traits : prior),
            opening: action.opening || (action.outfit ? 'closed' : prior?.opening) || 'closed',
            arousal: action.control === 'pause' ? 'normal' : action.arousal || this.body.arousal,
            surface: action.surface || this.body.surface,
            wear:
              action.wear ||
              (settings.outfit === this.settings.outfit
                ? C.wearing(edits, this.settings)
                : settings.outfit === 'hanra'
                  ? 'shirtless'
                  : 'full'),
            shoes: !!settings.shoes,
          });
      if (!row) return this.reject(action.substate ? 'unknown-substate' : 'missing-compatible-recipe');
      if (!row.available) return this.reject(row.reason);
      if (!States.preflight(row)) return this.reject('missing-asset');
      if (
        action.substate &&
        ['opening', 'arousal', 'surface', 'wear'].some((k) => action[k] !== undefined && action[k] !== row.traits[k])
      )
        return this.reject('conflicting-traits');
      if (action.control === 'pause' && row.traits.arousal !== 'normal') return this.reject('conflicting-traits');
      if (!action.substate && row.traits.shoes !== !!settings.shoes) return this.reject('missing-compatible-recipe');
      if (
        this.locks.outfit &&
        (settings.outfit !== this.settings.outfit ||
          row.traits.wear !== C.wearing(edits, this.settings) ||
          (action.substate && row.traits.shoes !== !!this.settings.shoes))
      )
        return this.reject('locked-outfit');
      if (action.location && action.location !== this.location && this.locks.location)
        return this.reject('locked-location');
      if (action.substate) settings.shoes = row.traits.shoes;
      this.choose(settings, row.id);
      if (capabilities) {
        const result = capabilities.check(settings, edits);
        if (result.status !== 'executable') return this.reject(result.reason, { recognized: true });
      }
      const body = { arousal: row.traits.arousal, surface: row.traits.surface };
      const location = action.location || this.location;
      const event = {
        surface: this.surface,
        sessionId: this.id,
        id,
        offset: 0,
        timing: action.timing || 'start',
        changed:
          JSON.stringify(settings) !== JSON.stringify(this.settings) ||
          JSON.stringify(body) !== JSON.stringify(this.body) ||
          location !== this.location ||
          JSON.stringify(locks) !== JSON.stringify(this.locks),
        revision: this.revision,
        epoch: this.epoch,
        settings,
        body,
        location,
        locks,
        warm: 0,
        cool: 0,
        baselines: clone(this.baselines),
        wear: row.traits.wear,
        universal: true,
        substate: { id: row.id, name: row.name, traits: row.traits, signature: row.signature },
        poseOwned: this.poseOwned || settings.pose !== this.settings.pose,
        versions: { ...this.versions },
      };
      this.pending.clear();
      this.pending.set(id, event);
      this.lastPreparation = { status: 'approved', reason: 'ok' };
      return clone(event);
    }
    prepareTurn(
      id: string,
      action: Fields | null,
      versions: Fields,
      edits: Fields,
      epoch = this.epoch,
      input = '',
      dialogue = '',
    ) {
      if (otherTarget(input || dialogue, actorIdentity)) {
        this.pending.clear();
        return this.reject('noncurrent');
      }
      const rows = States.available(edits, this.settings),
        local = States.actions(input, rows, States.current(edits, this.settings)?.traits);
      this.lastPreparation = { status: 'held', reason: 'no-change-requested', recognized: local.length > 0 };
      const invalid = local.find((step) => step.invalid);
      if (invalid) {
        this.pending.clear();
        return this.reject(invalid.invalid, { recognized: true });
      }
      if (!local.length && action?.steps?.length > 16) {
        this.pending.clear();
        return this.reject('too-many-actions', { recognized: true });
      }
      // Decode before choosing a source so semantic plans cannot bypass validation.
      if (action)
        try {
          action = decode(action);
        } catch {
          if (!local.length) {
            this.pending.clear();
            return this.reject('invalid-action', { recognized: true });
          }
          action = null;
        }
      if (
        !local.length &&
        States.clothingRequest(input || dialogue) &&
        ![action, ...(action?.steps || [])].some((s) => s?.meaning?.operation === 'remove-pants')
      ) {
        this.pending.clear();
        return this.reject('unsupported-clothing', { recognized: true, operation: 'remove-pants' });
      }
      const unsupported = local.find((s) => s.unsupported);
      if (unsupported) {
        this.pending.clear();
        return this.reject('unsupported-clothing', { recognized: true, operation: unsupported.unsupported });
      }
      if (!local.length && action?.basis === 'noncurrent') {
        this.pending.clear();
        return this.reject('noncurrent');
      }
      const modelSteps: Fields[] = action?.steps?.length ? action.steps : action ? [action] : [];
      const semantic = modelSteps.length > 0 && modelSteps.every((s) => s?.meaning);
      if (semantic && action?.basis === 'noncurrent') {
        this.pending.clear();
        return this.reject('noncurrent');
      }
      let steps = semantic ? modelSteps : local.length ? local : modelSteps;
      // A current, explicit zipper action must not be replaced by a stale model
      // substate. Preserve other semantic steps, and retain actor/time vetoes.
      if (
        semantic &&
        modelSteps.every((s) => s.meaning.actor === 'character' && ['action', 'request'].includes(s.meaning.mode))
      ) {
        steps = modelSteps.map((s) => ({ ...s }));
        let cursor = 0;
        for (const actual of local.filter((s) => s.opening)) {
          let index = steps.findIndex((s, i) => i >= cursor && (s.meaning.operation === 'change' || s.opening));
          if (index < 0) {
            steps.push(actual);
            cursor = steps.length;
            continue;
          }
          const fixed = { ...steps[index], ...actual };
          delete fixed.substate;
          for (const field of ['arousal', 'surface', 'wear', 'outfit', 'pose', 'location', 'control'])
            if (actual[field] === undefined) delete fixed[field];
          steps[index] = fixed;
          cursor = index + 1;
        }
      }
      const recognized = local.length > 0 || steps.some((s) => s && ['action', 'instruction'].includes(s.basis));
      const shadow = Object.assign(Object.create(Object.getPrototypeOf(this)), clone({ ...this, edits: undefined }));
      shadow.pending = new Map();
      const events = [];
      for (let i = 0; i < steps.length; i++) {
        let step = steps[i];
        if (!step) continue;
        if (step.basis === 'noncurrent') {
          if (steps.length === 1) {
            this.pending.clear();
            return this.reject('noncurrent');
          }
          continue;
        }
        if (
          ['remove-upper', 'restore-upper'].includes(step.meaning?.operation) &&
          step.outfit &&
          step.outfit !== shadow.settings.outfit
        ) {
          this.pending.clear();
          return this.reject('conflicting-traits', { recognized: true, step: i });
        }
        if (step.invalid) {
          this.pending.clear();
          return this.reject(step.invalid, { recognized: true, step: i });
        }
        if (step.unsupported) {
          this.pending.clear();
          return this.reject('unsupported-clothing', { recognized: true, operation: step.unsupported, step: i });
        }
        if (step.selectionName) step = { ...step, substate: step.selectionName };
        if (step.reset)
          step = {
            ...step,
            substate: shadow.normalFor(C.wearing(edits, shadow.settings), shadow.settings, edits) || 'original',
          };
        const event = shadow.prepare(id + ':' + i, step, versions, edits, epoch);
        if (!event) {
          this.pending.clear();
          this.lastPreparation = { ...shadow.lastPreparation, recognized, step: i };
          return null;
        }
        if (rules?.transitions && event.settings.outfit !== shadow.settings.outfit && !step.substate) {
          const before = States.current(edits, shadow.settings)?.traits,
            after = States.current(edits, event.settings)?.traits;
          if (
            before &&
            after &&
            ['opening', 'stain', 'phase', 'faceSweat'].some(
              (k) => step[k] === undefined && JSON.stringify(before[k]) !== JSON.stringify(after[k]),
            )
          ) {
            this.pending.clear();
            return this.reject('missing-compatible-recipe', { recognized: true, step: i });
          }
        }
        event.local = !semantic && local.length > 0;
        try {
          event.transition = transitions.route(shadow.settings, event.settings, edits);
        } catch (error) {
          this.pending.clear();
          return this.reject((error as Error).message, { recognized: true, step: i });
        }
        events.push(event);
        shadow.commit(event.id, event.revision);
      }
      this.pending.clear();
      for (const event of events) this.pending.set(event.id, clone(event));
      if (events.length) this.lastPreparation = { status: 'approved', reason: 'ok', recognized, events: events.length };
      return events[0] ? { ...events[0], events } : null;
    }
    prepareManual(id: string, patch: Fields, edits: Fields) {
      this.invalidate();
      if (
        patch.outfit &&
        (!manifest.composition.poses[patch.pose || this.settings.pose]?.bodies[patch.outfit] ||
          (!this.settings.adultMode && C.restricted({ outfit: patch.outfit })))
      )
        return this.reject('unsupported-target', { recognized: true });
      const shadow = Object.assign(Object.create(Object.getPrototypeOf(this)), clone({ ...this, edits: undefined }));
      shadow.pending = new Map();
      if (shadow.manual(patch, edits) === false) return this.reject('missing-compatible-recipe', { recognized: true });
      const selected = States.current(edits, shadow.settings);
      if (!selected?.available) return this.reject('missing-compatible-recipe', { recognized: true });
      const prior = States.current(edits, this.settings);
      if (
        !patch.outfitSubstates &&
        !patch.resetBody &&
        prior &&
        ['arousal', 'surface', 'opening', 'stain', 'phase', 'faceSweat'].some(
          (k) => prior.traits[k] !== selected.traits[k],
        )
      )
        return this.reject('missing-compatible-recipe', { recognized: true });
      if (!patch.outfitSubstates && !patch.resetBody && prior) {
        const config = rules?.transitions;
        const accessories = (prior.traits.accessories || []).filter(
          (name) => !config?.accessoryOutfits?.[name] || config.accessoryOutfits[name].includes(shadow.settings.outfit),
        );
        if (JSON.stringify(accessories) !== JSON.stringify(selected.traits.accessories))
          return this.reject('missing-compatible-recipe', { recognized: true });
      }
      const event: Fields = {
        id,
        surface: this.surface,
        sessionId: this.id,
        epoch: this.epoch,
        revision: this.revision,
        versions: { ...this.versions },
        settings: clone(shadow.settings),
        body: clone(shadow.body),
        location: shadow.location,
        locks: clone(shadow.locks),
        warm: shadow.warm,
        cool: shadow.cool,
        baselines: clone(shadow.baselines),
        poseOwned: shadow.poseOwned,
        universal: shadow.universal,
        wear: C.wearing(edits, shadow.settings),
        changed: true,
        local: true,
        manual: true,
        manualPatch: clone(patch),
        nextVersions: clone(shadow.versions),
        offset: 0,
        timing: 'start',
        substate: { id: selected.id, signature: selected.signature },
      };
      try {
        event.transition = transitions.route(this.settings, event.settings, edits);
      } catch (error) {
        return this.reject((error as Error).message, { recognized: true });
      }
      if (!stableLegal(this, event.settings, Object.keys(patch), edits))
        return this.reject('missing-compatible-recipe', { recognized: true });
      this.pending.set(id, clone(event));
      return event;
    }
    validatePlan(events: Fields[], edits: Fields) {
      const shadow = Object.assign(Object.create(Object.getPrototypeOf(this)), clone({ ...this, edits: undefined }));
      shadow.pending = new Map();
      return events.every((event) => {
        if (!shadow.validateEvent(event, edits)) return false;
        shadow.pending.set(event.id, event);
        return shadow.commit(event.id, event.revision);
      });
    }
    validateEvent(event: Fields, edits: Fields) {
      return (
        !!event &&
        stableLegal(
          this,
          event.settings,
          event.manualPatch
            ? Object.keys(event.manualPatch)
            : Object.keys(event.settings).filter((k) => !same(event.settings[k], this.settings[k])),
          edits,
        ) &&
        (!capabilities || capabilities.check(event.settings, edits).status === 'executable') &&
        event.sessionId === this.id &&
        event.epoch === this.epoch &&
        event.revision === this.revision &&
        event.settings.adultMode === this.settings.adultMode &&
        event.settings.sceneAutoBody === this.settings.sceneAutoBody &&
        Object.keys(this.versions).every((k) => event.versions[k] === this.versions[k]) &&
        (event.substate
          ? States.validate(event.substate, edits, event.settings) &&
            event.substate.id === C.activeSubstate(edits, event.settings)
          : this.target(event.body, event.settings, edits) === C.activeSubstate(edits, event.settings))
      );
    }
    commit(id: string, revision: number) {
      const event = this.pending.get(id);
      this.pending.delete(id);
      if (!event || event.epoch !== this.epoch || event.revision !== revision || this.revision !== revision)
        return false;
      const before = fields(this);
      if (event.manualPatch?.outfitSubstates) this.bodyManual = true;
      else if (!event.manual && !same(event.body, this.body)) this.bodyManual = false;
      Object.assign(this, {
        settings: event.settings,
        body: event.body,
        location: event.location,
        locks: event.locks,
        warm: event.warm,
        cool: event.cool,
        baselines: event.baselines,
        poseOwned: event.poseOwned,
        universal: !!event.universal,
      });
      if (event.nextVersions) this.versions = clone(event.nextVersions);
      this.revision++;
      touch(this, before, event.manualPatch ? Object.keys(event.manualPatch) : []);
      this.results.set(id, { ok: true, epoch: event.epoch, revision: event.revision });
      while (this.results.size > 128) this.results.delete(this.results.keys().next().value!);
      return true;
    }
    result(id: string, revision: number) {
      const result = this.results.get(id);
      return { ok: !!result && result.revision === revision && result.epoch === this.epoch };
    }
    exit() {
      this.invalidate();
      if (!capabilities) {
        const outfit = this.settings.outfit,
          pose = this.entered.pose;
        const normal =
          this.normalFor(
            C.wearing(this.edits || builtins, this.settings),
            { ...this.settings, pose },
            this.edits || builtins,
          ) || 'original';
        return {
          outfit,
          pose,
          mode: 'original',
          pantsReturn: this.settings.pantsReturn || null,
          outfitSubstates: { [outfit]: { [pose]: normal } },
        };
      }
      const record = recoveries.get(this);
      if (record?.token) {
        const result = record.recovery.end(record.token);
        record.token = null;
        if (!result.ok) this.reject(result.reason, { recognized: true });
      }
      const row = States.current(this.edits || builtins, this.settings);
      if (row) this.body = { arousal: row.traits.arousal, surface: row.traits.surface };
      // Scene rendering is temporary; retain the latest complete legal selection,
      // including detail choices. Never normalise its body as an exit side effect.
      return clone(this.settings);
    }
  }
  return {
    CharacterSession,
    SceneSession: CharacterSession,
    decode,
    instruction:
      rules && pack.manifest?.runtime?.adapter !== 'bunji-v1'
        ? instructions
            .replace(
              'work工作服、casual私服、shirt衬衫',
              Object.entries(C.clothingNames)
                .map(([id, name]) => id + ' ' + name)
                .join('、'),
            )
            .replace(
              clothingInstruction,
              '服饰、裤装来源与配件仅以当前角色appearanceContext中的真实候选和traits为准。换衣时保持兼容的鞋款、湿汗、开合和配件，无法组成完整搭配时保持。',
            )
            .replace('只有work/casual/shirt/hanra已经脱上衣', '只有当前角色支持的衣装已经脱上衣')
        : instructions,
    capabilities,
    get outfitNames() {
      return clone(C.outfitNames);
    },
    get poseNames() {
      return clone(C.poseNames);
    },
    get approved() {
      return clone(approved);
    },
    signature,
  };
}
const instruction = `同时进行角色表现分类，每轮必须明确给出appearance对象或null（保持），不能省略外观判断。对象示例：{"signal":"neutral","basis":"present","timing":"start"}。signal仅neutral/affection/intimate/explicit/cooling/ended。普通想念、拥抱、关心是affection，不累计身体反应；intimate为连续明确的当下亲密升温，explicit为强烈明确的当下身体情境，cooling为明确缓和，ended为实际结束。basis仅present/action/instruction/noncurrent，否定、引用、回忆、假设、未来计划必须noncurrent，不执行。可选outfit/wear(full/shirtless)/pose/location/surface(dry/sweaty/wet)/arousal(normal/aroused)/control(pause/resume)。只有action(实际行动)或instruction(明确要求)才换衣、姿态、地点及湿身；仅提到不切换。衣服和身体反应分别判断：脱上衣可以是neutral，不必先有亲密升温。服饰编号含义见appearanceContext.outfitNames；服饰类别与穿着状态分开：work工作服、casual私服、shirt衬衫；脱上衣只设wear=shirtless，保留原outfit、裤装、姿态、地点；穿回上衣设wear=full。只选wearCandidates已支持的组合；不再用hanra表示换服饰，不扩大为全裸，不借脱上衣改换裤装。没有兼容组合则保持。‘可以脱掉上衣吗’是当下请求，不因疑问语气变成假设；‘现在就脱’等省略请求结合最近对话确定对象。依人设决定接受、拒绝或暂缓，不机械拒绝；接受当下换装请求必须给出outfit或wear及basis=instruction、timing=after-action；真正拒绝或暂缓则保持，并让intent一致。已发生的动作按action处理。停止身体反应时control=pause、signal=ended，恢复自动时control=resume。不覆盖locks；只选appearanceContext的可用候选，子状态仅用候选编号或精确名称，不编造编号或图层。timing=start默认，实际行动后变化用after-action。本地控制状态持续与恢复：两轮intimate或一轮explicit进入，ended或两轮cooling恢复；普通话题保持。`;
const substateInstruction =
  '完整子状态由appearanceContext.substateCandidates给出，substate可选其id或精确名称；明确开合用opening=open/closed，不能由开合自动推定身体反应。完整目标优先于单一信号；汗水、湿身、渗湿、配件及事件阶段不能互相替代。普通聊天保持当前子状态，只有明确事实、动作或接受的请求才改变完整搭配。确有多个变化时可给steps数组，每项仍包含signal/basis/timing及目标，最多16项；不要编造后续动作。表情依据本轮事件和台词，不按子状态固定绑定害羞、开心或不悦。';
const clothingInstruction =
  '工作服work与衬衫shirt共用长裤和脱上衣身体；私服casual使用自身便服裤装，西装suit只使用正装裤装。新增的脱上衣、张开正常、张开勃起和穿鞋搭配均在substateCandidates中，只选实际候选。只说张开或拉裤链时保持当前wear、服饰类别、鞋款和地点；拉上裤链只令opening=closed，保留当前身体反应，不穿回上衣。正常与勃起分别用arousal，完整子状态的traits必须一致。先脱上衣再打开裤链等多步动作按steps顺序执行，不用全装候选替代脱上衣候选。明确且可执行的外观请求优先接受，接受必须返回具体wear/opening/substate等目标；重复请求仍按当前意图、规则、锁定及素材校验；不得按重复次数把拒绝或暂缓改为接受。缺图、私人素材关闭或锁定时明确提示原因，不虚构完成。';
const instructions =
  instruction +
  '\n' +
  substateInstruction +
  '\n' +
  clothingInstruction +
  '\n当前没有保留上衣、单独脱下裤子的搭配。只有work/casual/shirt/hanra已经脱上衣(wear=shirtless)时，继续脱裤子可用meaning.operation=remove-pants，由本地匹配同姿态、同鞋款和身体状态的underwear内裤搭配；不得附带改变姿态、地点或身体反应。仍穿上衣、已是内裤、缺少兼容素材时保持。穿回裤子用restore-pants，由本地恢复有来源记录的原裤装并保持脱上衣；来源未知时保持并提示选择衣装。脱裤子不等于拉开裤链，不得改成全裸。完整子状态与显式wear/arousal/surface/opening必须一致；只填写需要改变的字段，换地点与子状态可同时提交。';

export { instructions as instruction, signature };
