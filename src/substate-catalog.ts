import { otherTarget } from './appearance-actor';
import { copy } from './snapshot-value';

export type SubstateRow = {
  id: string;
  name: string;
  signature: string;
  category: string;
  automatic: boolean;
  traits: Record<string, unknown>;
};
type Layer = { visible?: boolean; follow?: unknown; slot?: string; frames: string[] };
type Project = { states: { layers: Layer[] }[] };
type Settings = { outfit: string; pose: string; shoes?: boolean; adultMode?: boolean };
type Item = {
  id: string;
  name: string;
  restricted?: boolean;
  opening?: string;
  bodyKind?: string;
  wear?: string;
  shoes?: boolean;
};
type Manifest = { composition: { assets: Record<string, { file?: string }> } };
type Source = { source?: string; category?: string };
type CatalogComposition = {
  resolve(manifest: Manifest, settings: Settings): { body: string };
  editKey(outfit: string, pose: string, id?: string): string;
  appearanceOptions(edits: Edits, outfit: string, pose: string): Item[];
  projectRestricted(edits: Edits, project: Project): boolean;
};
type Edits = { entries?: Record<string, Project> };

export const signature = (project: unknown) => JSON.stringify(project || null);

export function createSubstateCatalog(options: {
  name?: string;
  profile: Parameters<typeof actorNames>[1];
  manifest: Manifest;
  assets: (Source & { id: string })[];
  composition: CatalogComposition & {
    clothingNames: Record<string, string>;
    activeSubstate(edits: Edits, settings: Settings): string;
  };
  fileExists(file: string): boolean;
}) {
  const { name, composition, fileExists } = options;
  const manifest = copy(options.manifest);
  const { actors, others } = actorNames(name, options.profile);
  const sources = new Map(copy(options.assets).map((asset) => [asset.id, asset]));
  const normalize = (input: unknown) =>
    actorText(input, actors, (text) => otherTarget(text, { characterName: name, otherNames: others }));
  const rows = (edits: Edits, settings: Settings) => list(manifest, sources, composition, edits, settings);
  type Row = ReturnType<typeof rows>[number];
  const available = (edits: Edits, settings: Settings) => rows(edits, settings).filter((row) => row.available);
  const current = (edits: Edits, settings: Settings) =>
    rows(edits, settings).find((row) => row.id === composition.activeSubstate(edits, settings));
  const check = (row: Row) => preflight(row, manifest, fileExists);
  return {
    signature,
    cleanName,
    list: rows,
    available,
    current,
    named,
    visualRequest,
    preflight: check,
    resolve: (edits: Edits, settings: Settings, wanted: Record<string, unknown>) =>
      resolve(
        available(edits, settings),
        () => current(edits, settings),
        wanted,
        () => composition.activeSubstate(edits, settings),
      ),
    validate: (row: Row, edits: Edits, settings: Settings) =>
      !!row && available(edits, settings).some((item) => item.id === row.id && item.signature === row.signature),
    actions: (input: unknown, candidates: Row[], preferred?: Record<string, unknown>) =>
      actions(normalize(input), candidates, preferred, composition.clothingNames),
    clothingRequest: (input: unknown) => clothingRequest(normalize(input)),
    report: (edits: Edits & { substates?: object }) =>
      report(Object.keys(edits.substates || {}), (settings) => rows(edits, settings), check),
  };
}

export function actorNames(
  name: string | undefined,
  profile: {
    identity?: { name?: string; nameJa?: string; aliases?: string[] };
    relationships?: { name?: string; aliases?: string[] }[];
  } | null,
) {
  const actors = [
    name,
    profile?.identity?.name,
    profile?.identity?.nameJa,
    ...(profile?.identity?.aliases || []),
  ].filter((value): value is string => !!value);
  if (!actors.length) actors.push('示例角色');
  const others = (profile?.relationships || [])
    .flatMap((row) => [row.name, row.name?.replace(/(?:亲方|先生|师傅)$/, ''), ...(row.aliases || [])])
    .filter((value): value is string => !!value && !actors.includes(value));
  return { actors, others };
}

export function actorText(input: unknown, actors: string[], otherTarget: (text: string) => boolean): string {
  let text = String(input || '').normalize('NFKC');
  if (otherTarget(text)) return '';
  for (const name of [...actors].sort((left, right) => right.length - left.length))
    text = text.split(name).join('当前角色');
  return text;
}

export function report<
  Row extends {
    id: string;
    name: string;
    category: string;
    traits: unknown;
    available?: boolean;
    automatic: boolean;
    reason: string;
  },
>(scopes: string[], listRows: (settings: Settings) => Row[], check: (row: Row) => boolean) {
  return scopes.flatMap((scope) => {
    const [pose, outfit] = scope.split(':');
    return listRows({ outfit, pose, adultMode: true, shoes: false }).map((row) => ({
      scope,
      id: row.id,
      name: row.name,
      category: row.category,
      traits: row.traits,
      available: row.available,
      automatic: row.automatic,
      explicit: row.available,
      reason: row.reason,
      filesPresent: check(row),
    }));
  });
}

export function traits(
  manifest: Manifest,
  sources: Map<string, Source>,
  composition: CatalogComposition,
  project: Project | null | undefined,
  settings: Settings,
  item: Item,
) {
  const base = composition.resolve(manifest, settings).body;
  const layers = project?.states?.flatMap((state) =>
    state.layers
      .filter((layer) => layer.visible !== false && (!layer.follow || layer.slot === 'body'))
      .map((layer) => (layer.follow ? { ...layer, frames: [base] } : layer)),
  ) || [{ frames: [base] }];
  const names = layers
    .flatMap((layer) => layer.frames)
    .map((id) => sources.get(id)?.source || manifest.composition.assets[id]?.file || '');
  const text = names.join('\n'),
    organs = names.filter((name) => /性器/.test(name));
  const arousal = organs.length
    ? organs.some((name) => /勃起/.test(name))
      ? 'aroused'
      : 'normal'
    : /勃起/.test(text)
      ? 'aroused'
      : 'normal';
  return {
    opening: ['open', 'closed'].includes(item.opening || '')
      ? item.opening
      : /股间.*张开/.test(text)
        ? 'open'
        : 'closed',
    arousal: ['normal', 'aroused'].includes(item.bodyKind || '') ? item.bodyKind : arousal,
    surface: ['sweaty', 'wet'].includes(item.bodyKind || '')
      ? item.bodyKind
      : /湿身/.test(text)
        ? 'wet'
        : /汗.*(?:全裸|半裸|衬衫)/.test(text)
          ? 'sweaty'
          : 'dry',
    faceSweat: /汗.*脸/.test(text),
    stain: /精液/.test(text) ? 'fluid' : 'none',
    phase: /射精/.test(text) ? 'emission' : /忍耐/.test(text) ? 'restraint' : 'none',
    accessories: ['水', '湿泳装', '钉袋', '泡沫'].filter((name) =>
      names.some((file) => file.includes(name) && !/湿身/.test(file)),
    ),
    exposed: /全裸外露/.test(text),
    wear: item.wear || (settings.outfit === 'hanra' ? 'shirtless' : 'full'),
    shoes:
      typeof item.shoes === 'boolean' ? item.shoes : /身体|股间/.test(text) ? /_鞋\./.test(text) : !!settings.shoes,
    fixed:
      !!project &&
      !project.states.some((state) =>
        state.layers.some((layer) => layer.follow && ['eyes', 'mouth'].includes(layer.slot || '')),
      ),
    known: !layers.some((layer) => layer.frames.some((id) => !sources.has(id) && !manifest.composition.assets[id])),
  };
}

export function group(name: string): string {
  return name.startsWith('脱上衣')
    ? 'shirtless'
    : name.startsWith('材质 ·')
      ? 'material'
      : name.startsWith('配件 ·')
        ? 'accessory'
        : name.startsWith('原图 ·')
          ? 'original'
          : /固定原图/.test(name)
            ? 'fixed'
            : 'body';
}

export function list(
  manifest: Manifest,
  sources: Map<string, Source>,
  composition: CatalogComposition,
  edits: Edits,
  settings: Settings,
) {
  const scope = composition.editKey(settings.outfit, settings.pose),
    items = composition.appearanceOptions(edits, settings.outfit, settings.pose);
  if (edits.entries?.[scope])
    items.push({
      id: 'default',
      name: '工坊默认',
      restricted: composition.projectRestricted(edits, edits.entries[scope]),
    });
  return items.map((item) => {
    const project =
      item.id === 'original' ? null : edits.entries?.[composition.editKey(settings.outfit, settings.pose, item.id)];
    const files = [
      ...new Set(
        project?.states?.flatMap((state) =>
          state.layers.filter((layer) => layer.visible !== false && !layer.follow).flatMap((layer) => layer.frames),
        ) || [],
      ),
    ];
    const complete =
      item.id === 'original' ||
      (!!project?.states?.length &&
        project.states.every(
          (state) =>
            state.layers.some(
              (layer) =>
                layer.visible !== false &&
                (layer.slot === 'body' || layer.frames?.some((id) => sources.get(id)?.category === 'body')),
            ) && state.layers.every((layer) => layer.follow || layer.frames?.length),
        ));
    const missing = files.filter((id) => !manifest.composition.assets[id] && !/^user-[a-f0-9]{32}$/.test(id));
    const details = traits(manifest, sources, composition, project, settings, item);
    if (!project) details.shoes = !!settings.shoes;
    return {
      ...item,
      scope,
      project,
      traits: details,
      signature: signature(project),
      category: group(item.name),
      available: complete && !missing.length && (!item.restricted || settings.adultMode),
      reason: !complete
        ? 'incomplete-project'
        : missing.length
          ? 'missing-asset'
          : item.restricted && !settings.adultMode
            ? 'restricted'
            : 'ok',
      automatic: complete && !missing.length && details.known,
    };
  });
}

export function preflight(
  row: { available?: boolean; project?: Project | null } | null | undefined,
  manifest: Manifest,
  fileExists: (file: string) => boolean,
): boolean {
  if (!row?.available) return false;
  const files =
    row.project?.states?.flatMap((state) => state.layers.flatMap((layer) => (layer.follow ? [] : layer.frames))) || [];
  return files.every((id) => {
    const file = manifest.composition.assets[id]?.file;
    return file ? fileExists(file) : /^user-[a-f0-9]{32}$/.test(id);
  });
}
export const cleanName = (value: unknown): string =>
  String(value).normalize('NFKC').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')');

export function named<Row extends SubstateRow>(
  rows: Row[],
  value: unknown,
  preferred?: Record<string, unknown>,
): Row | null {
  const exact = rows.find((row) => row.id === value);
  if (exact) return exact;
  if (preferred?.wear === 'shirtless' && !String(value).startsWith('脱上衣')) {
    const aliases = rows.filter(
      (row) =>
        row.traits.wear === 'shirtless' &&
        row.traits.shoes === preferred.shoes &&
        cleanName(row.name.replace(/^脱上衣\s*·\s*/, '').replace(/（穿鞋）$/, '')) === cleanName(value),
    );
    if (aliases.length === 1) return aliases[0];
  }
  const matches = rows.filter((row) => cleanName(row.name) === cleanName(value));
  return matches.length && matches.every((row) => row.signature === matches[0].signature)
    ? matches[0]
    : matches.length === 1
      ? matches[0]
      : null;
}

export function resolve<Row extends SubstateRow>(
  rows: Row[],
  current: () => Row | undefined,
  wanted: Record<string, unknown>,
  active: () => string,
): Row | null {
  if (wanted.substate) return named(rows, wanted.substate);
  const target = { ...current()?.traits, ...wanted };
  delete target.substate;
  return (
    rows
      .filter(
        (row) =>
          row.automatic &&
          Object.entries(target).every(
            ([key, value]) =>
              ['fixed', 'known'].includes(key) || JSON.stringify(row.traits[key]) === JSON.stringify(value),
          ),
      )
      .sort(
        (left, right) =>
          Number(right.id === active()) - Number(left.id === active()) ||
          Number(left.category === 'material') - Number(right.category === 'material') ||
          Number(right.id === 'original') - Number(left.id === 'original'),
      )[0] || null
  );
}

export function clothingRequest(text: string): 'remove-pants' | null {
  if (
    /[“”「」『』"]|如果|假如|要是|昨天|之前|回忆|打算|明天|以后|等会|不要|不想|没有|没脱|不脱|不许|别|我的裤|自己的裤|别人/.test(
      text,
    )
  )
    return null;
  return /(?:脱下|脱掉|脱去|脱|褪下|拉下)[^，,。！？?!；;\n]{0,12}(?:裤子(?!拉链)|长裤(?!拉链)|下装)|(?:裤子|长裤|下装)[^，,。！？?!；;\n]{0,8}(?:脱下|脱掉|脱了)/.test(
    text,
  )
    ? 'remove-pants'
    : null;
}

export function visualRequest(input: unknown): boolean {
  return /(?:脱|穿|换|拉下|拉上|切换|恢复).{0,12}(?:上衣|裤子|裤链|服|状态)|(?:上衣|裤子|裤链).{0,8}(?:脱|穿|拉下|拉上)/.test(
    String(input || ''),
  );
}

export function actionClauses(text: string): { text: string; question: boolean }[] {
  const result: { text: string; question: boolean }[] = [],
    quotes: Record<string, string> = { '“': '”', '「': '」', '『': '』', '"': '"' };
  let start = 0,
    quote: string | null = null;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (quotes[character]) {
      quote = quotes[character];
      continue;
    }
    if (/[。！!？?\n；;]/.test(character)) {
      result.push({ text: text.slice(start, index), question: /[？?]/.test(character) });
      start = index + 1;
    }
  }
  result.push({ text: text.slice(start), question: false });
  return result;
}

export function explicitSelection<Row extends SubstateRow & { scope: unknown }>(
  clause: string,
  rows: Row[],
  preferred?: Record<string, unknown>,
) {
  const selected = (row: Row, value: string) => ({
    substate: row.id,
    ...(value !== row.id ? { selectionName: row.name, selectionScope: row.scope } : {}),
  });
  const direct = named(rows, clause, preferred);
  if (direct) return selected(direct, clause);
  const set = clause.match(/^(?:切换(?:到|成|为)?|切回|恢复(?:到|成|为)?|设为|变为)\s*(.+)$/);
  if (!set) return null;
  let value = set[1].trim();
  const closing: Record<string, string> = { '“': '”', '「': '」', '『': '』', '"': '"' };
  if (closing[value[0]]) {
    if (!value.endsWith(closing[value[0]])) return null;
    value = value.slice(1, -1).trim();
  }
  const row = named(rows, value, preferred);
  if (row) return selected(row, value);
  if (/^(正常|正常状态|常态)$/.test(value)) return { reset: true };
  if (/^(默认|默认搭配|工坊默认)$/.test(value)) return { substate: 'default' };
  if (/^(原版|原图|原版状态)$/.test(value)) return { substate: 'original' };
  return { substate: value };
}

type ActionToken = {
  at: number;
  end?: number;
  opening?: string;
  wear?: string;
  outfit?: string;
  surface?: string;
  arousal?: string;
  substate?: string;
  reset?: boolean;
  meaning?: { actor: string; mode: string; operation: string };
};
export function actionTokens<Row extends SubstateRow>(
  clause: string,
  rows: Row[],
  clothingNames: Record<string, string>,
): Omit<ActionToken, 'at' | 'end'>[] {
  const tokens: ActionToken[] = [];
  const requested = (at: number) => /(?:让|叫)(?:当前角色|他|对方)(?:把)?[^，,。；;]*$/.test(clause.slice(0, at));
  for (const match of clause.matchAll(
    /(拉下|拉开|解开|打开|拉上|合上|关上)(?:(?:了|他的|当前角色的|你的|当前角色|他|你|的|一下|轻轻|把|裤子|裤子的)\s*){0,6}(裤链|裤裆拉链|裤子拉链|裤子的拉链|拉链)/g,
  ))
    if (
      !requested(match.index) &&
      !/背包|包包|外套|夹克|上衣/.test(clause.slice(Math.max(0, match.index - 8), match.index + match[0].length))
    )
      tokens.push({ at: match.index, opening: /拉上|合上|关上/.test(match[1]) ? 'closed' : 'open' });
  const actor = '(?:(?:了|他的|当前角色的|你的|当前角色|他|你|的|一下|轻轻|把)\\s*){0,6}';
  for (const match of clause.matchAll(new RegExp('(脱下|脱掉|脱去|穿上|穿回|穿好)' + actor + '上衣', 'g')))
    if (!requested(match.index))
      tokens.push({ at: match.index, wear: match[1].startsWith('脱') ? 'shirtless' : 'full' });
  for (const match of clause.matchAll(
    new RegExp('(脱下|脱掉|脱去|脱|拉下|褪下|穿上|穿回|穿好)' + actor + '(裤子(?!拉链)|长裤(?!拉链)|下装)', 'g'),
  ))
    if (!requested(match.index))
      tokens.push({
        at: match.index,
        meaning: {
          actor: 'character',
          mode: 'action',
          operation: match[1].startsWith('穿') ? 'restore-pants' : 'remove-pants',
        },
      });
  for (const match of clause.matchAll(
    /(?:裤子|长裤|下装)(?:给|也|继续|再|先|都|已经|完全|他|当前角色|的|\s){0,6}(?:脱了|脱掉(?:了)?|脱下(?:了)?)/g,
  ))
    if (!requested(match.index))
      tokens.push({ at: match.index, meaning: { actor: 'character', mode: 'action', operation: 'remove-pants' } });
  for (const [id, name] of Object.entries(clothingNames))
    for (const match of clause.matchAll(new RegExp('(换上|换回|换成|穿上)' + actor + name, 'g')))
      if (!requested(match.index)) tokens.push({ at: match.index, outfit: id });
  for (const match of clause.matchAll(
    /(?:把|将)?(?:当前角色|他|对方)(?:的身体|身上)?(?:淋湿|弄湿|浇湿)(?:了)?|(?:当前角色|他|对方)(?:已经)?(?:浑身湿透|全身湿透)|(?:擦干|擦掉)(?:(?:了|当前角色|他|的|身上|身体|全身)\s*){0,5}(?:水|汗水|汗)/g,
  ))
    if (!requested(match.index)) tokens.push({ at: match.index, surface: /擦/.test(match[0]) ? 'dry' : 'wet' });
  for (const match of clause.matchAll(/(?:当前角色|他|对方)(?:已经|浑身|全身)?(?:出汗了|出了汗|汗流浃背)/g))
    if (!requested(match.index)) tokens.push({ at: match.index, surface: 'sweaty' });
  for (const match of clause.matchAll(
    /(?:让|使|令)(?:当前角色|他|对方)(?:已经|立刻|马上|变得)?(勃起|恢复(?:到)?正常|恢复(?:到)?常态|软下来)(?:了)?/g,
  )) {
    if (
      /(?:想|试图|尝试|要求|请|叫|命令)(?:要)?\s*$/.test(clause.slice(0, match.index)) ||
      /^[吗么]/.test(clause.slice(match.index + match[0].length))
    )
      continue;
    tokens.push({
      at: match.index,
      end: match.index + match[0].length,
      arousal: match[1] === '勃起' ? 'aroused' : 'normal',
    });
  }
  for (const match of clause.matchAll(/(?:当前角色|他|对方)(?:已经)?(?:释放完|射精完|恢复常态|恢复正常)(?:了|毕)?/g))
    if (
      !tokens.some((token) => token.at <= match.index && token.end !== undefined && token.end > match.index) &&
      !/(?:想|试图|尝试|要求|请|叫|命令)\s*$/.test(clause.slice(0, match.index))
    )
      tokens.push({ at: match.index, arousal: 'normal' });
  const set = clause.match(/(?:切换(?:到|成|为)?|切回|恢复(?:到|成|为)?|设为|变为)\s*[「『]?(.+?)\s*[」』]?$/);
  if (
    set &&
    set.index !== undefined &&
    !requested(set.index) &&
    !tokens.some((token) => token.at <= set.index! && token.end !== undefined && token.end > set.index!)
  ) {
    const value = set[1].trim(),
      row = named(rows, value);
    if (row) tokens.push({ at: set.index, substate: row.id });
    else if (/^(正常|正常状态|常态)$/.test(value)) tokens.push({ at: set.index, reset: true });
    else if (/^(默认|默认搭配|工坊默认)$/.test(value)) tokens.push({ at: set.index, substate: 'default' });
    else if (/^(原版|原图|原版状态)$/.test(value)) tokens.push({ at: set.index, substate: 'original' });
  }
  const combined: ActionToken[] = [];
  for (const token of tokens.sort((left, right) => left.at - right.at)) {
    const previous = combined.at(-1);
    if (
      previous &&
      ((previous.opening && !previous.arousal && token.arousal) ||
        (previous.arousal && !previous.opening && token.opening)) &&
      !previous.substate &&
      !previous.reset &&
      !/然后|接着|随后|之后|再/.test(clause.slice(previous.at, token.at))
    )
      Object.assign(previous, token, { at: previous.at });
    else combined.push({ ...token });
  }
  return combined.map(({ at: _at, end: _end, ...value }) => value);
}

export function actions<Row extends SubstateRow & { scope: unknown }>(
  text: string,
  rows: Row[],
  preferred: Record<string, unknown> | undefined,
  clothingNames: Record<string, string>,
) {
  const result: Record<string, unknown>[] = [];
  for (const raw of actionClauses(text)) {
    if (raw.question || /[吗么]\s*[）)]?$/.test(raw.text.trim())) continue;
    let clause = raw.text.trim().replace(/^\*+|\*+$/g, '');
    if (clause.startsWith('(') && clause.endsWith(')')) clause = clause.slice(1, -1).trim();
    const selection = explicitSelection(clause, rows, preferred);
    if (selection) {
      result.push({ ...selection, signal: 'neutral', basis: 'action', timing: 'start', local: true });
      continue;
    }
    if (
      !clause ||
      /[“”「」『』"]|如果|假如|要是|曾经|昨天|之前|回忆|打算|准备|将要|明天|不要|不想|没有|并未|没把|没拉|没脱|没穿|并不|未曾|不拉|不脱|不穿|不能|不许|是否|别|取消|希望|想要|可以|能不能|问/.test(
        clause,
      )
    )
      continue;
    if (/(?:我的|自己的)(?:裤|拉链|上衣|衣服)|(?:别人|对方的朋友)/.test(clause)) continue;
    result.push(
      ...actionTokens(clause, rows, clothingNames).map((value) => ({
        ...value,
        signal: 'neutral',
        basis: 'action',
        timing: 'start',
        local: true,
      })),
    );
  }
  return result.length > 16 ? [{ invalid: 'too-many-actions' }] : result;
}
