import { copy } from './snapshot-value';
import * as Worldbook from './worldbook';
import * as Rules from './collection-worldbook';
import type { Base, BaseEntry, Entry, Override, Workspace } from './collection-worldbook';

const GROUP = 'example-work',
  FORMAT = 'pet-collection-worldbook',
  EXPORT = 'pet-collection-worldbook-backup',
  VERSION = 1,
  MAX_BYTES = 1024 * 1024;
type ModelBase = Base & { version: string; name?: string };
type ModelWorkspace = Workspace & { format: string; version: number; groupId: string; baseVersion: string };
type Ports = { hash: (value: unknown) => string; byteLength: (value: string) => number; randomUUID: () => string };
const object = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const norm = (value: unknown) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLowerCase();
function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}
function text(value: unknown, max: number, label: string): string {
  requireThat(
    typeof value === 'string' && value.trim() && value.length <= max && !value.includes('\0'),
    label + '无效或过长',
  );
  return value.trim();
}
function entry(value: unknown): Entry {
  requireThat(object(value), '条目格式无效');
  const id = text(value.id, 80, '条目标识');
  requireThat(/^[a-zA-Z0-9_-]+$/.test(id), '条目标识无效');
  requireThat(
    ['core', 'keyword'].includes(value.tier) &&
      typeof value.spoiler === 'boolean' &&
      Number.isInteger(value.priority) &&
      Math.abs(value.priority) <= 100,
    '条目层级、剧透或优先级无效',
  );
  requireThat(Array.isArray(value.keywords) && value.keywords.length <= 32, '每条最多32个关键词');
  const keywords = [...new Set<string>(value.keywords.map((word: unknown) => text(word, 80, '关键词')))];
  requireThat(value.tier === 'core' || keywords.length, '触发条目需要关键词');
  return {
    id,
    title: text(value.title, 100, '标题'),
    content: text(value.content, 6000, '内容'),
    scope: text(value.scope, 500, '范围'),
    tier: value.tier,
    keywords,
    spoiler: value.spoiler,
    priority: value.priority,
  };
}

function createModel({ hash, byteLength, randomUUID }: Ports) {
  function baseFrom(data: any): ModelBase {
    requireThat(data.groupId === GROUP && data.format === 'pet-series-canon-worldbook-pilot', '试点来源身份无效');
    const entries: BaseEntry[] = data.records
      .filter((record: any) => record.worldbook)
      .map((record: any) => {
        const clean = entry({
          id: record.id,
          title: record.title,
          content: record.text,
          scope: record.scope,
          tier: record.worldbook.tier,
          keywords: record.worldbook.keywords,
          spoiler: !!record.spoiler,
          priority: record.priority || 0,
        });
        const meta = {
          ...clean,
          eligibility: record.worldbook.eligibility,
          sourceIds: record.sources.map((source: any) => source.id),
          sourceCount: record.sources.length,
        };
        return { ...meta, baseHash: hash(meta) };
      });
    return { groupId: GROUP, version: hash(entries), entries };
  }
  function empty(base: ModelBase): ModelWorkspace {
    return {
      format: FORMAT,
      version: VERSION,
      groupId: base.groupId,
      baseVersion: base.version,
      displayName: base.name || '示例作品',
      enabled: true,
      spoilers: false,
      overrides: [],
      additions: [],
    };
  }
  function validate(value: unknown, groupId = GROUP): ModelWorkspace {
    requireThat(
      object(value) && value.format === FORMAT && value.version === VERSION && value.groupId === groupId,
      '集合身份或资料版本不匹配',
    );
    requireThat(
      typeof value.baseVersion === 'string' &&
        /^[a-f0-9]{64}$/.test(value.baseVersion) &&
        typeof value.enabled === 'boolean',
      '基础版本或启用开关无效',
    );
    requireThat(
      Array.isArray(value.overrides) &&
        Array.isArray(value.additions) &&
        value.overrides.length + value.additions.length <= 200,
      '资料数量无效，最多200条本地修改／新增',
    );
    const ids = new Set<string>();
    const unique = (id: string) => {
      requireThat(!ids.has(id), '条目标识重复');
      ids.add(id);
    };
    const overrides: Override[] = value.overrides.map((override: unknown) => {
      requireThat(
        object(override) &&
          typeof override.disabled === 'boolean' &&
          typeof override.spoiler === 'boolean' &&
          /^[a-f0-9]{64}$/.test(override.baseHash),
        '覆盖格式无效',
      );
      const id = text(override.id, 80, '覆盖标识');
      requireThat(/^[a-zA-Z0-9_-]+$/.test(id), '覆盖标识无效');
      unique(id);
      const replacement = override.replacement === null ? null : entry(override.replacement);
      requireThat(!replacement || replacement.id === id, '覆盖标识不匹配');
      return {
        id,
        baseHash: override.baseHash,
        title: text(override.title, 100, '原标题'),
        spoiler: override.spoiler,
        disabled: override.disabled,
        replacement,
      };
    });
    const additions = value.additions.map((addition: unknown) => {
      const clean = entry(addition);
      requireThat(
        object(addition) && clean.id.startsWith('local-') && typeof addition.disabled === 'boolean',
        '个人增补标识或开关无效',
      );
      unique(clean.id);
      return { ...clean, disabled: addition.disabled };
    });
    requireThat(typeof value.spoilers === 'boolean', '剧透开关无效');
    const result = {
      format: FORMAT,
      version: VERSION,
      groupId,
      baseVersion: value.baseVersion,
      displayName: text(value.displayName, 60, '集合名称'),
      enabled: value.enabled,
      spoilers: value.spoilers,
      overrides,
      additions,
    };
    requireThat(byteLength(JSON.stringify(result)) <= MAX_BYTES, '资料超过1 MB');
    return result;
  }
  const effective = (base: ModelBase, workspace: unknown) => Rules.effective(base, workspace, validate);
  function publicView(base: ModelBase, workspace: unknown, { spoilers = false, query = '' } = {}) {
    const work = validate(workspace, base.groupId),
      search = norm(query).trim();
    const rows = effective(base, work)
      .filter((item) => spoilers || !item.spoiler)
      .filter((item) => !search || norm(item.title + ' ' + item.content + ' ' + item.scope).includes(search));
    return {
      workspace: { ...work, overrides: undefined, additions: undefined },
      baseVersion: base.version,
      baseChanged: work.baseVersion !== base.version,
      rows: rows.map(({ sourceIds: _sourceIds, ...item }) => item),
      hidden: effective(base, work).filter((item) => !spoilers && item.spoiler).length,
      eligible: base.entries.filter((item) => item.eligibility === 'reviewed').length,
      pending: base.entries.filter((item) => item.eligibility !== 'reviewed').length,
    };
  }
  function mutate(base: ModelBase, value: unknown, action: string, input: Record<string, unknown> = {}) {
    return Rules.mutate(base, value, action, input, { validate, entry });
  }
  function preview(
    base: ModelBase,
    value: unknown,
    {
      characterId,
      text: input = '',
      budget = 2400,
      spoilers = false,
      personalBook = null,
      timelineOrder = null,
      member = true,
    }: {
      characterId?: string;
      text?: string;
      budget?: number;
      spoilers?: boolean;
      personalBook?: unknown;
      timelineOrder?: number | null;
      member?: boolean;
    } = {},
    revision = 'new',
  ) {
    requireThat(Number.isInteger(budget) && budget >= 200 && budget <= 6000, '本轮额度须为200至6000字');
    const work = validate(value, base.groupId),
      personal = personalBook ? Worldbook.validate(personalBook, characterId) : Worldbook.empty(characterId as string);
    requireThat(typeof input === 'string' && input.length <= 12000, '本轮输入过长');
    const query = norm(input);
    const rows: any[] = effective(base, work)
      .filter((item) => spoilers || !item.spoiler)
      .map((item) => {
        const matched = item.keywords.filter((word) => query.includes(norm(word)));
        return {
          ...item,
          matched,
          included: false,
          reason: !member
            ? 'other-group'
            : !work.enabled
              ? 'book-disabled'
              : item.conflict
                ? 'conflict'
                : item.eligibility !== 'reviewed'
                  ? 'pending-review'
                  : item.disabled
                    ? 'disabled'
                    : item.tier === 'core'
                      ? 'always'
                      : matched.length
                        ? 'keyword'
                        : 'unmatched',
        };
      });
    for (const item of personal.entries) {
      const matched = item.keywords.filter((word) => query.includes(norm(word)));
      rows.push({
        ...item,
        id: 'personal:' + item.id,
        scope: '仅当前角色',
        tier: 'personal',
        origin: 'user-edited',
        sourceCount: 0,
        matched,
        included: false,
        reason: !personal.enabled
          ? 'personal-disabled'
          : !item.enabled
            ? 'disabled'
            : Worldbook.outsideTimeline(item.timeline, timelineOrder, spoilers)
              ? 'timeline'
              : item.always
                ? 'always'
                : matched.length
                  ? 'keyword'
                  : 'unmatched',
      });
    }
    const { text: output, warnings } = Rules.selectRows(rows, budget);
    const result = {
      snapshotId: randomUUID(),
      revision,
      baseVersion: base.version,
      characterId,
      groupId: member ? base.groupId : null,
      groupName: work.displayName,
      text: output,
      used: output.length,
      budget,
      warnings,
      rows: rows.map(({ content: _content, sourceIds: _sourceIds, baseHash: _baseHash, ...item }) => item),
      simulation: false,
    };
    function freeze(value: any): any {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
      }
      return value;
    }
    return freeze(result);
  }
  function exportWorkspace(value: unknown, groupId = GROUP) {
    const workspace = validate(value, groupId);
    return { format: EXPORT, version: VERSION, groupId, workspace, sha256: hash(workspace) };
  }
  function importWorkspace(raw: string, groupId = GROUP) {
    requireThat(typeof raw === 'string' && byteLength(raw) <= MAX_BYTES, '导入文件超过1 MB');
    let value: any;
    try {
      value = JSON.parse(raw);
    } catch {
      throw Error('导入不是有效JSON，原资料未修改');
    }
    requireThat(
      value.format === EXPORT && value.version === VERSION && value.groupId === groupId,
      '导入格式、版本或集合身份不匹配',
    );
    const work = validate(value.workspace, groupId);
    requireThat(hash(work) === value.sha256, '导入校验不符，原资料未修改');
    return work;
  }
  function packageBase(groupId: string, name: string, document: any = {}) {
    if (typeof groupId !== 'string' || !/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/.test(groupId) || groupId === 'ungrouped')
      throw Error('集合身份无效');
    if (
      !document ||
      typeof document !== 'object' ||
      Array.isArray(document) ||
      (document.collectionId !== undefined && document.collectionId !== groupId)
    )
      throw Error('集合世界书身份无效');
    const input = document.entries ?? [],
      sources = document.sources ?? {};
    if (
      !Array.isArray(input) ||
      input.length > 200 ||
      !sources ||
      typeof sources !== 'object' ||
      Array.isArray(sources) ||
      Object.keys(sources).length > 2000
    )
      throw Error('集合世界书资料数量无效');
    for (const [id, source] of Object.entries(sources))
      if (
        !/^[a-zA-Z0-9_-]{1,80}$/.test(id) ||
        !object(source) ||
        typeof source.title !== 'string' ||
        !source.title.trim() ||
        source.title.length > 160 ||
        typeof source.text !== 'string' ||
        !source.text.trim() ||
        source.text.length > 6000
      )
        throw Error('集合世界书来源无效');
    const ids = new Set<string>(),
      displayName =
        String(name || groupId)
          .trim()
          .slice(0, 60) || groupId;
    const entries = input.map((raw: any) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('集合世界书条目无效');
      const keywords = raw.keywords ?? [],
        clean = entry({
          id: raw.id,
          title: raw.title,
          content: raw.content,
          scope: raw.scope || displayName,
          tier: raw.tier || (keywords.length ? 'keyword' : 'core'),
          keywords,
          spoiler: raw.spoiler ?? false,
          priority: raw.priority ?? 0,
        });
      if (clean.id.startsWith('local-') || ids.has(clean.id)) throw Error('集合世界书条目标识重复或占用本地命名空间');
      ids.add(clean.id);
      const sourceIds = raw.sourceIds ?? [];
      if (
        !Array.isArray(sourceIds) ||
        sourceIds.length > 100 ||
        new Set(sourceIds).size !== sourceIds.length ||
        sourceIds.some((id) => typeof id !== 'string' || !Object.hasOwn(sources, id))
      )
        throw Error('集合世界书条目来源无效');
      if (raw.eligibility !== undefined && !['reviewed', 'pending-corroboration'].includes(raw.eligibility))
        throw Error('集合世界书条目状态无效');
      const meta = {
        ...clean,
        eligibility: raw.eligibility || 'reviewed',
        sourceIds,
        sourceCount: sourceIds.length,
        origin: 'package',
      };
      return { ...meta, baseHash: hash(meta) };
    });
    return {
      base: { groupId, name: displayName, version: hash({ entries, sources }), entries },
      sources: copy(sources),
    };
  }
  function select(
    snapshot: {
      base: ModelBase;
      workspace: ModelWorkspace;
      member: boolean;
      revision: string;
      warning?: string;
    } | null,
    personalBook: Worldbook.Worldbook | null,
    text: string,
    spoilers?: boolean,
    timelineOrder: number | null = null,
  ) {
    if (!snapshot) return Worldbook.select(personalBook, text, {timelineOrder,spoilers});
    const personal = personalBook || Worldbook.empty('unknown');
    const result = preview(
      snapshot.base,
      snapshot.workspace,
      {
        characterId: personal.characterId,
        personalBook: personal,
        timelineOrder,
        text,
        budget: personal.budget,
        member: snapshot.member,
        spoilers: spoilers ?? snapshot.workspace.spoilers,
      },
      snapshot.revision,
    );
    return {
      ...result,
      entries: result.rows,
      warnings: [...result.warnings, ...(snapshot.warning ? [snapshot.warning] : [])],
    };
  }
  return {
    GROUP,
    FORMAT,
    EXPORT,
    VERSION,
    MAX_BYTES,
    hash,
    clone: copy,
    entry,
    baseFrom,
    empty,
    validate,
    effective,
    publicView,
    mutate,
    preview,
    select,
    exportWorkspace,
    importWorkspace,
    packageBase,
  };
}
export { createModel };
