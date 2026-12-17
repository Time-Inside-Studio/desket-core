type Labels = Record<string, string>;
type Rules = {
  defaults: { outfit: string; pose: string };
  restrictedOutfits?: string[];
  clothingFamilies?: Record<string, { shirtlessBody?: unknown }>;
  headwearOutfits?: Record<string, string[]>;
  waistOutfits?: Record<string, string[]>;
  poseNames?: Labels;
  outfitNames?: Labels;
  headNames?: Labels;
  waistNames?: Labels;
};
type Settings = {
  outfit: string;
  pose: string;
  adultMode?: boolean;
  shoes?: boolean;
  headwear?: string;
  helmet?: boolean;
  waist?: string;
  expression?: string;
  expressionEyes?: string;
  expressionMouth?: string;
  expressionBlush?: boolean;
  outfitSubstates?: Record<string, string | Labels>;
};
type Project = {
  restricted?: boolean;
  states: { layers: { frames: string[]; visible?: boolean; follow?: unknown }[] }[];
};
type Option = {
  id: string;
  name: string;
  wear?: string;
  bodyKind?: string;
  opening?: string;
  shoes?: boolean;
  restricted?: boolean;
};
type Edits =
  | { entries?: Record<string, Project>; substates?: Record<string, Option[]>; assetPrivacy?: Record<string, boolean> }
  | null
  | undefined;
type Pose = {
  bodies: Record<string, { default: string; shoes?: string; parts?: string[] }>;
  headwear?: Labels;
  waist?: Labels;
};
type Manifest = { composition: { poses: Record<string, Pose>; assets: Record<string, { restricted?: boolean }> } };

function freeze<Value>(value: Value): Value {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export function createAppearanceSelection(initialRules?: Rules, invalidate?: () => void) {
  const poseNames: Labels = {},
    outfitNames: Labels = {},
    headNames: Labels = {},
    waistNames: Labels = {},
    clothingNames: Labels = {};
  let rules: Partial<Rules> = { restrictedOutfits: [] },
    defaults = { outfit: 'work', pose: 'standing' },
    disposed = false;
  function replace(target: Labels, source?: Labels) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, source);
  }
  function configure(value?: Rules) {
    if (disposed) throw new Error('外观上下文已释放');
    if (!value) return;
    const next: Rules = freeze(JSON.parse(JSON.stringify(value)));
    if (JSON.stringify(next) === JSON.stringify(rules)) return;
    invalidate?.();
    rules = next;
    defaults = next.defaults;
    replace(poseNames, next.poseNames);
    replace(outfitNames, next.outfitNames);
    replace(headNames, next.headNames);
    replace(waistNames, next.waistNames);
    replace(clothingNames, Object.fromEntries(Object.entries(outfitNames).filter(([id]) => id !== 'hanra')));
  }
  configure(initialRules);
  function dispose() {
    if (disposed) return;
    disposed = true;
    invalidate?.();
    for (const table of [poseNames, outfitNames, headNames, waistNames, clothingNames]) replace(table);
    rules = { restrictedOutfits: [] };
    defaults = {} as Rules['defaults'];
  }
  const restricted = (settings: Pick<Settings, 'outfit'>) => (rules.restrictedOutfits || []).includes(settings?.outfit);
  const separatesWear = (outfit: string) =>
    outfit !== 'hanra' && (!!rules.clothingFamilies?.[outfit]?.shirtlessBody || ['work', 'casual'].includes(outfit));
  const clothingOptions = (settings?: Partial<Settings>) =>
    Object.entries({ ...clothingNames, ...(settings?.outfit === 'hanra' ? { hanra: '半裸（旧分类）' } : {}) });
  const front = (pose: string) => (pose === 'back-standing' ? 'standing' : pose === 'back-sitting' ? 'sitting' : pose);
  const seated = (pose: string) => front(pose) === 'sitting';
  function appearancePatch(current: Record<string, unknown>, selected: Record<string, unknown>) {
    const keys = [
      'pose',
      'outfit',
      'headwear',
      'waist',
      'shoes',
      'outfitSubstates',
      'mode',
      'expression',
      'expressionEyes',
      'expressionMouth',
      'expressionBlush',
    ];
    return Object.fromEntries(
      keys
        .filter((key) => JSON.stringify(selected[key]) !== JSON.stringify(current[key]))
        .map((key) => [key, selected[key]]),
    );
  }
  function appearance(settings: Partial<Settings>) {
    return {
      pose: settings.pose || defaults.pose,
      outfit: settings.outfit || defaults.outfit,
      headwear: settings.headwear ?? (settings.helmet ? 'helmet' : 'none'),
      waist: settings.waist || 'none',
      shoes: settings.shoes === true,
      adultMode: settings.adultMode === true,
      expression: settings.expression || 'auto',
      expressionEyes: settings.expressionEyes || '',
      expressionMouth: settings.expressionMouth || '',
      expressionBlush: settings.expressionBlush === true,
    };
  }
  function resolve(manifest: Manifest, settings: Settings, pose = settings.pose) {
    const library = manifest.composition;
    if (!library) throw new Error('缺少分层素材清单');
    const selected = appearance(settings);
    if (restricted(selected) && !selected.adultMode) selected.outfit = defaults.outfit;
    pose = library.poses[pose] ? pose : defaults.pose;
    if (!library.poses[pose].bodies[selected.outfit] && library.poses[front(pose)]) pose = front(pose);
    const info = library.poses[pose];
    if (!info.bodies[selected.outfit]) selected.outfit = defaults.outfit;
    const body = info.bodies[selected.outfit];
    const accessory = (slot: 'waist' | 'headwear') => {
      const key = selected[slot],
        outfits = rules[`${slot}Outfits`]?.[key];
      return key !== 'none' && (!outfits || outfits.includes(selected.outfit)) ? info[slot]?.[key] : null;
    };
    const extras = [...(body.parts || []), accessory('waist'), accessory('headwear')];
    const visible = (id?: string | null): id is string =>
      !!id && (selected.adultMode || !library.assets[id]?.restricted);
    const base = selected.shoes && visible(body.shoes) ? body.shoes : body.default;
    const ids = [base, ...extras.filter(visible)];
    return { pose, info, settings: selected, ids, body: ids[0] };
  }
  function editKey(outfit: string, pose: string, substateId = 'default') {
    return pose + ':' + outfit + (substateId === 'default' ? '' : ':' + substateId);
  }
  function projectRestricted(edits: Edits, project?: Project) {
    return (
      !!project &&
      (project.restricted ||
        project.states.some((state) =>
          state.layers.some((layer) => layer.frames.some((id) => edits?.assetPrivacy?.[id])),
        ))
    );
  }
  function substateOptions(edits: Edits, outfit: string, pose = 'standing') {
    const entries = edits?.entries || {},
      items = edits?.substates?.[editKey(outfit, pose)] || [];
    return [{ id: 'default', name: '默认' }, ...items].map((item: Option) => ({
      ...item,
      restricted:
        restricted({ outfit }) ||
        projectRestricted(edits, entries[editKey(outfit, pose, item.id)] || entries[editKey(outfit, pose)]),
    }));
  }
  function appearanceOptions(edits: Edits, outfit: string, pose = 'standing'): Option[] {
    return [
      {
        id: 'original',
        name: separatesWear(outfit) ? '全装（原版）' : '平时（原版）',
        restricted: restricted({ outfit }),
      },
      ...substateOptions(edits, outfit, pose).filter((item) => item.id !== 'default'),
    ];
  }
  function wearing(edits: Edits, settings: Settings) {
    if (settings.outfit === 'hanra') return 'shirtless';
    const id = activeSubstate(edits, settings);
    return substateOptions(edits, settings.outfit, settings.pose).find((item) => item.id === id)?.wear || 'full';
  }
  function wearOptions(edits: Edits, settings: Settings) {
    const items = appearanceOptions(edits, settings.outfit, settings.pose).filter(
      (item) => item.wear === 'shirtless' && item.bodyKind === 'normal',
    );
    return [
      { id: 'full', name: '正常', restricted: restricted(settings) },
      ...(items.length
        ? [{ id: 'shirtless', name: '脱上衣', restricted: items.every((item) => item.restricted) }]
        : []),
    ];
  }
  function bodyOptions(edits: Edits, settings: Settings) {
    const wear = wearing(edits, settings),
      active = activeSubstate(edits, settings);
    const names: Labels = { normal: '常态', aroused: '勃起', sweaty: '出汗', wet: '湿身' };
    return appearanceOptions(edits, settings.outfit, settings.pose)
      .filter(
        (item) => (item.wear || 'full') === wear && (!item.wear || item.shoes === settings.shoes || item.id === active),
      )
      .map((item) => ({
        ...item,
        name: item.wear
          ? item.opening === 'open'
            ? '张开（' + (item.bodyKind === 'aroused' ? '勃起' : '正常') + '）'
            : names[item.bodyKind || ''] || item.name
          : item.id === 'original' && separatesWear(settings.outfit)
            ? '常态'
            : item.name,
      }));
  }
  function activeSubstate(
    edits: Edits,
    settings: Settings,
    outfit = settings.outfit,
    pose = settings.pose || defaults.pose,
  ) {
    const saved = settings.outfitSubstates?.[outfit],
      id = (typeof saved === 'string' ? saved : saved?.[pose]) || 'default';
    const options = appearanceOptions(edits, outfit, pose),
      allowed = (item: Option) => !item.restricted || settings.adultMode;
    if (edits?.entries?.[editKey(outfit, pose)]) options.push(substateOptions(edits, outfit, pose)[0]);
    return options.some((item) => item.id === id && allowed(item))
      ? id
      : options.some((item) => item.id === 'default' && allowed(item))
        ? 'default'
        : 'original';
  }
  function resolveEdit(edits: Edits, settings: Settings, outfit: string, pose: string) {
    const entries = edits?.entries || {},
      id = activeSubstate(edits, settings, outfit, pose);
    if (id === 'original') return null;
    const project = entries[editKey(outfit, pose, id)] || entries[editKey(outfit, pose)];
    return project && (!projectRestricted(edits, project) || settings.adultMode) ? project : null;
  }
  function poseSettings(edits: Edits, settings: Settings, pose: string) {
    if (pose === settings.pose) return settings;
    const outfit = settings.outfit,
      id = activeSubstate(edits, settings);
    const source = appearanceOptions(edits, outfit, settings.pose).find((item) => item.id === id);
    let target;
    if (id === 'original') target = 'original';
    else if (id === 'default') {
      const project = resolveEdit(edits, settings, outfit, settings.pose);
      if (
        !project ||
        project.states.every((state) => state.layers.every((layer) => layer.visible === false || layer.follow))
      )
        target = 'original';
    } else if (source) {
      const matches = appearanceOptions(edits, outfit, pose).filter(
        (item) =>
          item.name === source.name &&
          item.wear === source.wear &&
          item.bodyKind === source.bodyKind &&
          item.shoes === source.shoes &&
          (item.opening || 'closed') === (source.opening || 'closed') &&
          (!item.restricted || settings.adultMode),
      );
      if (matches.length === 1) target = matches[0].id;
    }
    if (!target) return null;
    const saved = settings.outfitSubstates?.[outfit];
    return {
      ...settings,
      pose,
      outfitSubstates: {
        ...settings.outfitSubstates,
        [outfit]: {
          ...(typeof saved === 'object' ? saved : {}),
          [pose]: target,
        },
      },
    };
  }
  return {
    configure,
    dispose,
    get defaults() {
      return defaults;
    },
    poseNames,
    outfitNames,
    clothingNames,
    clothingOptions,
    wearing,
    wearOptions,
    bodyOptions,
    headNames,
    waistNames,
    restricted,
    separatesWear,
    front,
    seated,
    appearancePatch,
    appearance,
    resolve,
    editKey,
    projectRestricted,
    substateOptions,
    appearanceOptions,
    activeSubstate,
    resolveEdit,
    poseSettings,
  };
}
