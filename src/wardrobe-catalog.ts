type Settings = {
  outfit: string;
  pose: string;
  adultMode?: boolean;
  shoes?: boolean;
  headwear?: string;
  waist?: string;
  expression?: string;
  expressionEyes?: string;
  expressionMouth?: string;
  expressionBlush?: boolean;
  [key: string]: unknown;
};
type Pose = {
  bodies: Record<string, { shoes?: unknown }>;
  headwear?: Record<string, unknown>;
  waist?: Record<string, unknown>;
  back?: boolean;
  expressionEyes?: Record<string, unknown>;
  expressionMouths?: Record<string, unknown>;
};
type Card = {
  id: string;
  label: string;
  patch: Record<string, unknown>;
  enabled: boolean | undefined;
  selected: boolean;
  applied: boolean;
  previewPose?: string;
};
type CatalogOptions = {
  composition: {
    defaults: { pose: string };
    clothingOptions(settings: Settings): [string, string][];
    restricted(settings: { outfit: string }): boolean;
    appearanceOptions(
      edits: unknown,
      outfit: string,
      pose: string,
    ): { id: string; name: string; restricted?: boolean }[];
    activeSubstate(edits: unknown, settings: Settings): string;
    headNames: Record<string, string>;
    waistNames?: Record<string, string>;
    poseNames: Record<string, string>;
  };
  appearance: { composition: { poses: Record<string, Pose> } };
  rules?: { headwearOutfits?: Record<string, string[]>; waistOutfits?: Record<string, string[]> };
  expression: { names: Record<string, string> };
  labels?: Record<string, Record<string, string>>;
  text(key: string): string;
};

export function createWardrobeCatalog({
  composition,
  appearance,
  rules,
  expression,
  labels = { presets: {}, eyes: {}, mouths: {} },
  text,
}: CatalogOptions) {
  const poses = appearance.composition.poses;
  const title = (kind: string, id: string, fallback?: string) => labels[kind]?.[id] || fallback || id;
  function build(tab: string, settings: Settings, applied: Settings, previewPose: string, edits: unknown): Card[] {
    const cards: Card[] = [],
      pose = poses[previewPose] ? previewPose : composition.defaults.pose;
    const add = (id: string, label: string, patch: Record<string, unknown>, options: Partial<Card> = {}) =>
      cards.push({ id, label, patch, enabled: true, selected: false, applied: false, ...options });
    if (tab === 'outfit') {
      for (const [outfit, name] of composition.clothingOptions(settings)) {
        const available = Object.keys(poses).filter((value) => !!poses[value]?.bodies[outfit]);
        const target = available.includes(pose) ? pose : available[0];
        add(
          'outfit:' + outfit,
          title('outfits', outfit, name),
          { outfit, mode: 'original' },
          {
            previewPose: target,
            enabled: !!target && (!composition.restricted({ outfit }) || settings.adultMode),
            selected: settings.outfit === outfit,
            applied: applied.outfit === outfit,
          },
        );
      }
      if (poses[pose]?.bodies[settings.outfit])
        for (const option of composition.appearanceOptions(edits, settings.outfit, pose)) {
          const active = composition.activeSubstate(edits, { ...settings, pose }),
            appliedActive = composition.activeSubstate(edits, { ...applied, pose });
          add(
            'substate:' + option.id,
            option.name,
            { outfitSubstates: { [settings.outfit]: { [pose]: option.id } } },
            {
              enabled: !option.restricted || settings.adultMode,
              selected: active === option.id,
              applied: applied.outfit === settings.outfit && appliedActive === option.id,
            },
          );
        }
      if (poses[pose]?.bodies[settings.outfit]?.shoes) {
        add('shoes:on', text('shoesOn'), { shoes: true }, { selected: !!settings.shoes, applied: !!applied.shoes });
        add('shoes:off', text('shoesOff'), { shoes: false }, { selected: !settings.shoes, applied: !applied.shoes });
      }
    } else if (tab === 'headwear') {
      const info: Partial<Pose> = poses[pose] || {};
      for (const [headwear, name] of Object.entries(composition.headNames)) {
        const supported =
          headwear === 'none' ||
          (!!info.headwear?.[headwear] &&
            (!rules?.headwearOutfits?.[headwear] || rules.headwearOutfits[headwear].includes(settings.outfit)));
        add(
          'headwear:' + headwear,
          title('headwear', headwear, name),
          { headwear, helmet: headwear === 'helmet' },
          { enabled: supported, selected: settings.headwear === headwear, applied: applied.headwear === headwear },
        );
      }
      for (const [waist, name] of Object.entries(composition.waistNames || {})) {
        const supported =
          waist === 'none' ||
          (!!info.waist?.[waist] &&
            (!rules?.waistOutfits?.[waist] || rules.waistOutfits[waist].includes(settings.outfit)));
        add(
          'waist:' + waist,
          `${text('waist')} · ${title('waist', waist, name)}`,
          { waist },
          { enabled: supported, selected: settings.waist === waist, applied: applied.waist === waist },
        );
      }
    } else if (tab === 'pose') {
      for (const [value, name] of Object.entries(composition.poseNames))
        add(
          'pose:' + value,
          title('poses', value, name),
          {},
          {
            previewPose: value,
            enabled: !!poses[value]?.bodies[settings.outfit],
            selected: pose === value,
            applied: applied.pose === value,
          },
        );
    } else if (tab === 'expression') {
      const info: Partial<Pose> = poses[pose] || {},
        front = !info.back;
      if (!front) {
        const first = Object.keys(poses).find((value) => !poses[value].back && poses[value].bodies[settings.outfit]);
        if (first) add('front', text('front'), {}, { previewPose: first });
      }
      add(
        'expression:auto',
        text('auto'),
        { expression: 'auto' },
        { enabled: front, selected: settings.expression === 'auto', applied: applied.expression === 'auto' },
      );
      for (const [value, name] of Object.entries(expression.names))
        add(
          'expression:' + value,
          labels.presets?.[value] || name,
          { expression: value },
          { enabled: front, selected: settings.expression === value, applied: applied.expression === value },
        );
      for (const value of Object.keys(info.expressionEyes || {}))
        add(
          'eyes:' + value,
          `${text('eyes')} · ${labels.eyes?.[value] || value}`,
          { expression: 'custom', expressionEyes: value },
          {
            enabled: front,
            selected: settings.expression === 'custom' && settings.expressionEyes === value,
            applied: applied.expression === 'custom' && applied.expressionEyes === value,
          },
        );
      for (const value of Object.keys(info.expressionMouths || {}))
        add(
          'mouth:' + value,
          `${text('mouth')} · ${labels.mouths?.[value] || value}`,
          { expression: 'custom', expressionMouth: value },
          {
            enabled: front,
            selected: settings.expression === 'custom' && settings.expressionMouth === value,
            applied: applied.expression === 'custom' && applied.expressionMouth === value,
          },
        );
      add(
        'blush',
        text('blush'),
        { expression: 'custom', expressionBlush: !settings.expressionBlush },
        {
          enabled: front,
          selected: settings.expression === 'custom' && !!settings.expressionBlush,
          applied: applied.expression === 'custom' && !!applied.expressionBlush,
        },
      );
    }
    return cards.slice(0, 256);
  }
  return { build };
}
