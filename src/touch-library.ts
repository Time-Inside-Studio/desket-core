import { copy } from './snapshot-value';
import type { RuntimeCancellation } from './platform-adapter';

type Row = Record<string, any>;
type TouchLibraryOptions = {
  manifest: Row;
  relationship: Row;
  art: Row;
  defaultPresets: Row;
  partLabels: Row;
  edge: Row;
  composition: Row;
  canon: Row;
  dialogue: Row;
  interaction: Row;
  substates: Row;
  hash: (value: string) => string;
  createCancellation?: () => RuntimeCancellation;
};

function createTouchLibraryCore(options: TouchLibraryOptions) {
  const {
    manifest,
    relationship,
    art,
    defaultPresets,
    partLabels,
    edge,
    composition,
    canon,
    dialogue,
    interaction,
    substates,
    hash,
  } = options;
  const labels = { ...partLabels, ...edge.labels };
  const targetsFor = (pose: string) => interaction.availableParts(pose);
  const edgeId = 'screen-edges';
  const edgeGroup = {
    id: edgeId,
    scope: 'edge',
    pose: 'standing',
    outfit: 'work',
    helmet: false,
    scene: 'desktop',
    restricted: false,
    parts: Object.keys(edge.labels),
    label: '屏幕边缘互动 · 所有衣装通用',
  };
  const edgeContext = (context: Row) => ({
    ...context,
    scope: 'edge',
    pose: edgeGroup.pose,
    outfit: edgeGroup.outfit,
    helmet: false,
    scene: edgeGroup.scene,
    key: hash(JSON.stringify(['screen-edges', context.profile])),
    parts: [...edgeGroup.parts],
  });
  const defaultCount = (part: string) => (edge.isEdge(part) ? 0 : 3);
  const textId = (text: string) => hash(text.normalize('NFC').replace(/\s+/g, ' ').trim());
  const dayOf = (now = Date.now()) => {
    const date = new Date(now);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const scenes: Row = { work: '工地', break: '工地休息处', home: '家中', festival: '祭典', bath: '浴室' };
  const dailyLimit = 200;
  const promptRevision = manifest.runtime.adapter === 'bunji-v1' ? 8 : 9;
  const catalog = Object.entries(art.poses)
    .flatMap(([pose, info]: [string, any]) =>
      Object.keys(info.bodies)
        .filter((outfit) => Object.hasOwn(composition.outfitNames, outfit))
        .flatMap((outfit) =>
          (outfit === 'work' ? [true, false] : [false]).map((helmet) => {
            const scene =
              outfit === 'work'
                ? helmet
                  ? 'work'
                  : 'break'
                : outfit === 'matsuri'
                  ? 'festival'
                  : ['zenra', 'exposed'].includes(outfit)
                    ? 'bath'
                    : 'home';
            return {
              id: `${pose}:${outfit}:${helmet ? 'helmet' : 'bare'}`,
              pose,
              outfit,
              helmet,
              scene,
              restricted: composition.restricted({ outfit }),
              parts: targetsFor(pose),
              label: `${scenes[scene]} / ${composition.outfitNames[outfit]}${outfit === 'work' ? (helmet ? '·安全帽' : '·摘帽') : ''} / ${composition.poseNames[pose]}`,
            };
          }),
        ),
    )
    .concat(edgeGroup);
  const byId = new Map(catalog.map((combo: any) => [combo.id, combo]));

  function defaultSettings(comboId = catalog[0].id) {
    const combo: any = byId.get(comboId) || catalog[0];
    return {
      enabled: false,
      combos: [
        { id: combo.id, counts: Object.fromEntries(combo.parts.map((part: string) => [part, defaultCount(part)])) },
      ],
    };
  }

  function empty(comboId?: string): Row {
    return {
      version: 2,
      promptRevision,
      needsReview: false,
      revision: 0,
      settings: defaultSettings(comboId),
      day: '',
      plan: null,
      drafts: [],
      retained: [],
      usedSpecial: [],
      specialIds: [],
      last: {},
    };
  }

  function contextFor(state: Row, pose: string, config: Row, scene: string) {
    const settings = { ...state.settings, pose };
    const edits = state.appearanceEdits || defaultPresets;
    const row = substates.current(edits, settings);
    const original = substates.list(edits, settings).find((item: any) => item.id === 'original');
    const ordinary = !!row?.traits.known && JSON.stringify(row.traits) === JSON.stringify(original?.traits);
    const appearance = {
      wear: settings.wear || composition.wearing(edits, settings),
      substate: ordinary ? 'original' : composition.activeSubstate(edits, settings),
      traits: row?.traits || null,
    };
    const context = {
      appearance,
      relationship: relationship.id,
      pose,
      outfit: state.settings.outfit,
      helmet: state.settings.outfit === 'work' && !!state.settings.helmet,
      scene,
      story: canon.companionStory(state.story),
      adultMode: !!state.settings.adultMode,
    };
    const profile = hash(
      JSON.stringify({
        prompt: config.prompt,
        persona: config.persona,
        notes: config.notes,
        address: config.address,
        relationship: config.relationship,
        catchphrase: config.catchphrase,
        characterProfile: config.characterProfile,
        styleSamples: config.styleSamples,
        canonVersion: canon.fingerprint(),
        story: context.story,
        adultMode: context.adultMode,
        promptVersion: promptRevision,
      }),
    );
    return {
      ...context,
      profile,
      key: hash(JSON.stringify([profile, context])),
      parts: targetsFor(pose),
      relationshipLabel: relationship.label,
      relationshipInstruction: relationship.instruction,
    };
  }

  function validateSettings(input: Row) {
    if (
      !input ||
      typeof input.enabled !== 'boolean' ||
      !Array.isArray(input.combos) ||
      input.combos.length > catalog.length
    )
      throw new Error('每日台词设置格式无效。');
    const seen = new Set<string>();
    const legacyEdges: Row = {};
    let total = 0;
    const combos = input.combos.map((row: any) => {
      const combo: any = byId.get(row?.id);
      if (!combo || seen.has(row.id) || !row.counts || typeof row.counts !== 'object')
        throw new Error('生成组合无效或重复。');
      seen.add(row.id);
      const counts: Row = {};
      for (const part of combo.parts) {
        const count = row.counts[part] ?? 0;
        if (!Number.isInteger(count) || count < 0 || count > 10) throw new Error('每部位每日条数须为 0–10 的整数。');
        counts[part] = count;
        total += count;
      }
      if (combo.id !== edgeId)
        for (const part of edgeGroup.parts) {
          const count = row.counts[part] ?? 0;
          if (!Number.isInteger(count) || count < 0 || count > 10)
            throw new Error('边缘事件每日条数须为 0–10 的整数。');
          legacyEdges[part] = Math.max(legacyEdges[part] || 0, count);
        }
      return { id: row.id, counts };
    });
    if (Object.values(legacyEdges).some((count: any) => count > 0)) {
      let group: any = combos.find((row: any) => row.id === edgeId);
      if (!group) {
        group = { id: edgeId, counts: Object.fromEntries(edgeGroup.parts.map((part: string) => [part, 0])) };
        combos.push(group);
      }
      for (const part of edgeGroup.parts) {
        const count = Math.max(group.counts[part], legacyEdges[part] || 0);
        total += count - group.counts[part];
        group.counts[part] = count;
      }
    }
    if (total > dailyLimit) throw new Error(`每天最多生成 ${dailyLimit} 条候选，请减少组合或条数。`);
    return { enabled: input.enabled, combos };
  }

  function loadData(input: Row, defaultCombo?: string) {
    let data = input;
    if (data?.version === 1 && data.contexts && Array.isArray(data.usedSpecial) && Array.isArray(data.specialIds)) {
      const migrated = empty(defaultCombo);
      const day = dayOf();
      migrated.usedSpecial = data.usedSpecial;
      migrated.specialIds = data.specialIds;
      for (const [key, entry] of Object.entries(data.contexts) as [string, Row][])
        for (const [part, lines] of Object.entries(entry.parts || {}) as [string, any[]][])
          for (const line of lines) {
            if (typeof line?.text !== 'string' || !line.text.trim() || !['normal', 'special'].includes(line.category))
              continue;
            const context = { ...entry.context, key, profile: 'legacy' };
            const text = line.text.slice(0, 2000);
            const id = textId(text);
            migrated.drafts.push({
              id: hash(JSON.stringify([day, key, part, id])),
              day,
              context,
              comboId: `${context.pose}:${context.outfit}:${context.helmet ? 'helmet' : 'bare'}`,
              part,
              text,
              textId: id,
              category: line.category,
              suitable: true,
            });
          }
      migrated.needsReview = true;
      data = migrated;
    }
    if (
      data?.version !== 2 ||
      !Array.isArray(data.drafts) ||
      !Array.isArray(data.retained) ||
      !Array.isArray(data.usedSpecial) ||
      !Array.isArray(data.specialIds) ||
      !data.last ||
      typeof data.last !== 'object' ||
      typeof data.day !== 'string' ||
      (data.day !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(data.day)) ||
      [...data.usedSpecial, ...data.specialIds].some((id: unknown) => typeof id !== 'string')
    )
      throw new Error('invalid library');
    data.settings = validateSettings(data.settings);
    data.localOverrides ??= {};
    for (const [comboId, parts] of Object.entries(data.localOverrides) as [string, Row][]) {
      const combo: any = byId.get(comboId);
      if (!combo || !parts || typeof parts !== 'object') throw new Error('invalid local bank');
      for (const [part, lines] of Object.entries(parts) as [string, unknown[]][])
        if (
          !(combo.parts.includes(part) || (combo.id !== edgeId && edge.isEdge(part))) ||
          !Array.isArray(lines) ||
          (!lines.length && combo.id !== edgeId) ||
          lines.length > 30 ||
          lines.some((text) => typeof text !== 'string' || !text.trim() || text.length > 500)
        )
          throw new Error('invalid local lines');
    }
    if (data.promptRevision !== promptRevision) data.needsReview = true;
    for (const row of [...data.drafts, ...data.retained])
      if (
        typeof row?.text !== 'string' ||
        !row.text.trim() ||
        row.text.length > 2000 ||
        row.textId !== textId(row.text) ||
        typeof row.id !== 'string' ||
        !row.context?.key ||
        !Object.hasOwn(labels, row.part) ||
        !['normal', 'special'].includes(row.category)
      )
        throw new Error('invalid row');
    if (data.plan) {
      if (
        !Array.isArray(data.plan.jobs) ||
        data.plan.jobs.length > 200 ||
        data.plan.day !== data.day ||
        typeof data.plan.profile !== 'string'
      )
        throw new Error('invalid plan');
      const ids = new Set<string>();
      for (const job of data.plan.jobs) {
        const combo: any = byId.get(job.comboId);
        if (
          !combo ||
          typeof job.id !== 'string' ||
          ids.has(job.id) ||
          !['pending', 'running', 'done', 'failed', 'interrupted'].includes(job.status) ||
          job.context?.profile !== data.plan.profile ||
          job.context?.pose !== combo.pose ||
          job.context?.outfit !== combo.outfit ||
          job.context?.helmet !== combo.helmet ||
          (combo.id === edgeId ? job.context?.scene !== 'desktop' : !Object.hasOwn(scenes, job.context?.scene)) ||
          !Array.isArray(job.targets) ||
          !job.targets.length ||
          job.targets.some(
            (target: Row) =>
              !(combo.parts.includes(target?.part) || (combo.id !== edgeId && edge.isEdge(target?.part))) ||
              !Number.isInteger(target.count) ||
              target.count < 1,
          ) ||
          job.targets.reduce((total: number, target: Row) => total + target.count, 0) > 6
        )
          throw new Error('invalid job');
        ids.add(job.id);
      }
      for (const job of data.plan.jobs)
        if (job.status === 'running') {
          job.status = 'interrupted';
          data.plan.paused = true;
        }
      if (
        data.plan.jobs.some(
          (job: Row) =>
            job.comboId !== edgeId &&
            job.status !== 'done' &&
            job.targets.some((target: Row) => edge.isEdge(target.part)),
        )
      ) {
        data.plan.edgeScopeLegacy = true;
        data.plan.paused = true;
        data.plan.error = '边缘互动已独立分类，今日旧边缘计划保留并暂停；明日按独立参数生成，不重跑收费批次。';
      }
    }
    return data;
  }

  function batchPrompt(context: Row, targets: Row[]) {
    const legacyBunji = manifest.runtime.adapter === 'bunji-v1';
    const sceneDescription =
      context.scope === 'edge'
        ? legacyBunji
          ? '场景：桌面屏幕边缘互动。与衣装、安全帽、正背朝向无关；只按各事件描述坐下、起立或受压，不提及衣物或工地等服装关联场景。'
          : '场景：桌面屏幕边缘互动。与衣装、正背朝向无关；只按各事件描述坐下、起立或受压，不提及具体衣物或服装关联场景。'
        : legacyBunji
          ? `姿态：${context.pose}；衣装：${context.outfit}；穿着：${context.appearance?.wear}；子状态特征：${JSON.stringify(context.appearance?.traits)}；安全帽：${context.helmet ? '戴着' : '未戴'}；场景：${context.scene}`
          : `姿态：${context.pose}；衣装：${context.outfit}；穿着：${context.appearance?.wear}；子状态特征：${JSON.stringify(context.appearance?.traits)}；场景：${context.scene}`;
    const premise = legacyBunji
      ? '为示例角色桌宠生成当天可直接用于互动的候选台词，玩家喜欢后可手动加入长期本地语库。此任务不是正在发生的对话。按已交往、同居中的固定前情生成。'
      : `为${manifest.identity.actor}生成当天可直接用于互动的候选台词，玩家喜欢后可手动加入长期本地语库。此任务不是正在发生的对话。只按角色包声明的关系前情生成。`;
    return `${premise}\n关系：${context.relationshipLabel}；${context.relationshipInstruction}\n${relationship.sceneInstruction}\n${sceneDescription}\n生成清单：${JSON.stringify(targets.map((row) => ({ ...row, label: labels[row.part] })))}\nedge- 开头是屏幕边缘事件，不是身体部位；edge-sit 是底边下压后刚坐下；edge-lift 是被向上提起后刚站起；edge-bottom 是已经坐下又继续下压，不能重复说刚坐下；edge-top 是头顶受挤，edge-left 和 edge-right 分别是左右侧受挤。不要编造受伤或额外剧情。\n每项严格按count给出不同的一轮回应，每条尽量不超过60字，可含简短态度转折，不只留下拒绝的前半句。也允许自然答应、具体关心和主动亲近，不套每次先拒绝再妥协的模板。只写符合角色、部位或事件、关系、剧情、世界观和衣装的回应，不虚构当前未发生的即时事件。自行建议分类category=normal（日常轮换）或special（值得只说一次的特别台词）；suitable只表示角色、关系、剧情和场景是否一致，不作道德或敏感词审查。\n只输出合法JSON，不要围栏或解释：{"parts":[{"part":"部位或事件ID","lines":[{"text":"台词原文","category":"normal或special","suitable":true}]}]}。`;
  }

  function parseBatch(content: string, targets: Row[], context: Row = {}, evidenceIds: string[] = []) {
    const data = JSON.parse(content);
    const allowed = new Map(targets.map((target) => [target.part, target.count]));
    const result: Row[] = [];
    if (!Array.isArray(data?.parts)) throw new Error('候选台词返回格式无效。');
    const seenParts = new Set<string>();
    for (const row of data.parts) {
      if (!allowed.has(row?.part) || seenParts.has(row.part) || !Array.isArray(row.lines)) continue;
      seenParts.add(row.part);
      const seen = new Set<string>();
      let count = 0;
      for (const line of row.lines.slice(0, 20)) {
        if (
          typeof line?.text !== 'string' ||
          !line.text.trim() ||
          !['normal', 'special'].includes(line.category) ||
          typeof line.suitable !== 'boolean'
        )
          continue;
        const text = line.text.trim().slice(0, 2000);
        const id = textId(text);
        if (seen.has(id)) continue;
        seen.add(id);
        const check = canon.validateResponse(text, context);
        result.push({
          part: row.part,
          text,
          textId: id,
          category: line.category,
          suitable: line.suitable,
          canon: {
            version: canon.VERSION,
            status: check.ok ? 'candidate' : 'ooc',
            reason: check.reason,
            evidenceKind: check.reason === 'verified-quote' ? 'verified-quote' : 'retrieved-style-reference',
            sourceIds: check.sourceIds || evidenceIds,
          },
        });
        if (++count >= allowed.get(row.part)!) break;
      }
    }
    return result;
  }

  function makePlan(library: Row, options: Row, day: string) {
    const { stats, config } = options;
    const jobs: Row[] = [];
    for (const selected of library.data.settings.combos) {
      const combo: any = byId.get(selected.id);
      if (combo.restricted && !stats.settings.adultMode) continue;
      const settings = {
        ...stats.settings,
        outfit: combo.outfit,
        pose: combo.pose,
        helmet: combo.helmet,
        outfitSubstates: { [combo.outfit]: { [combo.pose]: 'original' } },
      };
      delete (settings as Row).wear;
      const state = { ...stats, settings };
      const scene = options.context?.scene || config.scene || stats.sceneLocation || 'home';
      const base = contextFor(state, combo.pose, config, scene);
      const context = combo.id === edgeId ? edgeContext(base) : base;
      let targets: Row[] = [];
      let size = 0;
      const flush = () => {
        if (size)
          jobs.push({ id: String(jobs.length), comboId: combo.id, context, targets, status: 'pending', imported: 0 });
        targets = [];
        size = 0;
      };
      for (const part of combo.parts) {
        let count = selected.counts[part] || 0;
        while (count) {
          const take = Math.min(count, 6 - size);
          targets.push({ part, count: take });
          size += take;
          count -= take;
          if (size === 6) flush();
        }
      }
      flush();
    }
    return {
      day,
      relationship: relationship.id,
      profile: contextFor(stats, stats.settings.pose, config, '').profile,
      paused: false,
      error: '',
      jobs,
    };
  }

  function interruptPlan(data: Row) {
    const next = copy(data);
    if (!next.plan) return next;
    for (const job of next.plan.jobs) if (job.status === 'running') job.status = 'interrupted';
    next.plan.paused = true;
    next.plan.error = '生成已暂停，可手动继续；已完成批次不会重复请求。';
    return next;
  }

  function upgradePrompt(data: Row) {
    const next = copy(data);
    next.promptRevision = promptRevision;
    next.needsReview = false;
    return next;
  }

  function pauseForProfileChange(data: Row) {
    const next = copy(data);
    next.plan.paused = true;
    next.plan.error = '角色设定已改变，今日计划暂停；新设定将在明日生成时使用。';
    return next;
  }

  function retryPlan(data: Row) {
    const next = copy(data);
    for (const job of next.plan.jobs)
      if (['failed', 'interrupted'].includes(job.status)) {
        job.status = 'pending';
        delete job.error;
      }
    next.plan.paused = false;
    next.plan.error = '';
    return next;
  }

  function startJob(data: Row, jobId: string) {
    const next = copy(data);
    const job = next.plan.jobs.find((item: Row) => item.id === jobId);
    if (job) job.status = 'running';
    return next;
  }

  function completeJob(data: Row, jobId: string, activeDay: string, rows: Row[]) {
    const next = copy(data);
    const job = next.plan.jobs.find((item: Row) => item.id === jobId);
    if (!job) return next;
    let imported = 0;
    for (const row of rows) {
      const id = hash(JSON.stringify([activeDay, job.context.key, row.part, row.textId]));
      if (
        next.drafts.some((item: Row) => item.id === id) ||
        next.retained.some(
          (item: Row) => item.context.key === job.context.key && item.part === row.part && item.textId === row.textId,
        )
      )
        continue;
      next.drafts.push({ ...row, id, day: activeDay, context: job.context, comboId: job.comboId });
      imported++;
    }
    Object.assign(job, { status: 'done', imported, returned: rows.length });
    return next;
  }

  function failPlan(data: Row, message: string) {
    const next = copy(data);
    next.plan.paused = true;
    next.plan.error = message;
    const job = next.plan.jobs.find((item: Row) => item.status === 'running');
    if (job) {
      job.status = 'failed';
      job.error = message;
    }
    return next;
  }

  function chooseLocal(data: Row, context: Row, part: string, lines: string[], random: () => number) {
    if (!lines?.length) return null;
    const comboId = edge.isEdge(part)
      ? edgeId
      : `${context.pose}:${context.outfit}:${context.helmet ? 'helmet' : 'bare'}`;
    const slot = `local:${comboId}:${part}`;
    const last = data.last[slot];
    const fresh = lines.filter((line) => textId(line) !== last);
    const pool = fresh.length ? fresh : lines;
    const text = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
    const next = copy(data);
    next.last[slot] = textId(text);
    return { next, text, source: 'local-edited' };
  }

  function chooseCandidate(data: Row, context: Row, part: string, lines: Row[], random: () => number) {
    const once = (row: Row) => row.category === 'special' || data.specialIds.includes(row.textId);
    const special = lines.filter((row) => once(row) && !data.usedSpecial.includes(row.textId));
    const normal = lines.filter((row) => !once(row));
    let pool = special.length && (!normal.length || random() < 0.15) ? special : normal;
    const slot = `${edge.isEdge(part) ? edgeContext(context).key : context.key}:${part}`;
    const last = data.last[slot];
    if (pool.length > 1) pool = pool.filter((row) => row.textId !== last);
    if (!pool.length) return null;
    const line = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
    const next = copy(data);
    const isOnce = once(line);
    next.last[slot] = line.textId;
    if (isOnce) {
      next.specialIds = [...new Set([...next.specialIds, line.textId])];
      next.usedSpecial = [...new Set([...next.usedSpecial, line.textId])];
    }
    return { next, line: copy({ ...line, category: isOnce ? 'special' : 'normal' }) };
  }

  function rolloverData(data: Row, day: string) {
    if (data.needsReview || day <= data.day) return null;
    const next = copy(data);
    next.day = day;
    next.plan = null;
    next.drafts = next.drafts.filter((row: Row) => row.day >= day);
    return next;
  }

  function updateSettings(data: Row, input: Row) {
    const next = copy(data);
    next.settings = validateSettings(input);
    return next;
  }

  function edgeLocal(data: Row, part: string) {
    const global = data.localOverrides?.[edgeId]?.[part];
    if (global !== undefined) return [...global];
    return [
      ...new Set(
        Object.entries(data.localOverrides || {})
          .filter(([id]) => id !== edgeId)
          .flatMap(([, parts]: [string, any]) => parts[part] || []),
      ),
    ];
  }

  function localBank(data: Row, comboId: string, part: string, stats: Row) {
    const combo: any = byId.get(comboId);
    if (!combo || !combo.parts.includes(part)) throw new Error('请选择可用的组合与部位／事件。');
    const defaults = edge.isEdge(part)
      ? [edge.local[part]]
      : dialogue
          .partBank(
            {
              ...stats,
              settings: {
                ...stats.settings,
                outfit: combo.outfit,
                pose: combo.pose,
                helmet: combo.helmet,
                wear: undefined,
                outfitSubstates: { [combo.outfit]: { [combo.pose]: 'original' } },
              },
            },
            part,
            combo.pose,
          )
          .lines.map((line: any) => (typeof line === 'string' ? line : line.text));
    const custom = edge.isEdge(part) ? edgeLocal(data, part) : data.localOverrides?.[comboId]?.[part];
    return copy({ lines: custom?.length ? custom : defaults, defaults, custom: !!custom?.length });
  }

  function saveLocalData(data: Row, input: Row) {
    const { comboId, part, lines, reset = false } = input;
    const combo: any = byId.get(comboId);
    if (!combo || !combo.parts.includes(part)) throw new Error('请选择可用的组合与部位／事件。');
    if (
      !reset &&
      (!Array.isArray(lines) ||
        !lines.length ||
        lines.length > 30 ||
        lines.some((text: unknown) => typeof text !== 'string' || !text.trim() || text.length > 500))
    )
      throw new Error('每项填写 1–30 条台词，每条不超过 500 字。');
    const next = copy(data);
    next.localOverrides ??= {};
    next.localOverrides[comboId] ??= {};
    if (reset) {
      if (comboId === edgeId) next.localOverrides[comboId][part] = [];
      else delete next.localOverrides[comboId][part];
    } else next.localOverrides[comboId][part] = lines.map((text: string) => text.trim());
    return next;
  }

  function editData(data: Row, input: Row, now = Date.now()) {
    let { id, view, text, category } = input;
    if (
      !['drafts', 'retained'].includes(view) ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 2000 ||
      !['normal', 'special'].includes(category)
    )
      throw new Error('台词编辑内容无效。');
    const next = copy(data);
    const row = next[view].find((item: Row) => item.id === id);
    if (!row) throw new Error('台词已变更，请刷新后重试。');
    text = text.trim();
    const idText = textId(text);
    if (
      next[view].some(
        (other: Row) =>
          other.id !== id &&
          other.context.key === row.context.key &&
          other.part === row.part &&
          other.textId === idText,
      )
    )
      throw new Error('该组合已有相同台词。');
    const used = next.usedSpecial.includes(row.textId);
    const once =
      category === 'special' || used || next.specialIds.includes(row.textId) || next.specialIds.includes(idText);
    const check = canon.validateResponse(text, row.context);
    Object.assign(row, {
      text,
      textId: idText,
      category: once ? 'special' : 'normal',
      suitable: true,
      editedAt: now,
      canon: { version: canon.VERSION, status: check.ok ? 'candidate' : 'ooc', reason: check.reason, sourceIds: [] },
    });
    if (once) next.specialIds = [...new Set([...next.specialIds, idText])];
    if (used) next.usedSpecial = [...new Set([...next.usedSpecial, idText])];
    return next;
  }

  function reviewData(data: Row, ids: string[], action: string, now = Date.now()) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 100 ||
      ids.some((id) => typeof id !== 'string') ||
      !['normal', 'special', 'discard', 'delete'].includes(action)
    )
      throw new Error('台词操作无效。');
    const selected = new Set(ids);
    const next = copy(data);
    if (action === 'delete') next.retained = next.retained.filter((row: Row) => !selected.has(row.id));
    else {
      for (const row of next.drafts.filter((item: Row) => selected.has(item.id)))
        if (action !== 'discard') {
          const category = action === 'special' || next.specialIds.includes(row.textId) ? 'special' : 'normal';
          const prior = next.retained.find(
            (item: Row) => item.context.key === row.context.key && item.part === row.part && item.textId === row.textId,
          );
          if (prior) {
            if (category === 'special') prior.category = 'special';
          } else next.retained.push({ ...row, category, retainedAt: now });
          if (category === 'special' && !next.specialIds.includes(row.textId)) next.specialIds.push(row.textId);
        }
      next.drafts = next.drafts.filter((row: Row) => !selected.has(row.id));
    }
    return next;
  }

  function playable(data: Row, context: Row, now: number) {
    if (data.needsReview) return [];
    const seen = new Set<string>();
    const currentDay = dayOf(now);
    return copy(
      [
        ...data.retained.map((row: Row) => ({ ...row, librarySource: 'retained' })),
        ...data.drafts
          .filter((row: Row) => row.day === currentDay)
          .map((row: Row) => ({ ...row, librarySource: 'candidate' })),
      ].filter((row: Row) => {
        const relevant = edge.isEdge(row.part)
          ? row.context.profile === context.profile
          : !!row.context.appearance && row.context.key === context.key;
        if (
          !relevant ||
          row.canon?.status === 'ooc' ||
          !canon.validateResponse(row.text, edge.isEdge(row.part) ? edgeContext(context) : context).ok
        )
          return false;
        const key = row.part + ':' + row.textId;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    );
  }

  function summary(data: Row, context: Row, lines: Row[], error: string) {
    const plan = data.plan;
    return {
      revision: data.revision,
      day: data.day,
      drafts: data.drafts.length,
      retained: data.retained.length,
      readyParts: new Set(lines.filter((row) => !data.usedSpecial.includes(row.textId)).map((row) => row.part)).size,
      totalParts: context.parts.length + edgeGroup.parts.length,
      normal: lines.filter((row) => row.category !== 'special' && !data.specialIds.includes(row.textId)).length,
      special: lines.filter(
        (row) =>
          (row.category === 'special' || data.specialIds.includes(row.textId)) &&
          !data.usedSpecial.includes(row.textId),
      ).length,
      completed: plan?.jobs.filter((job: Row) => job.status === 'done').length || 0,
      jobs: plan?.jobs.length || 0,
      failed: plan?.jobs.filter((job: Row) => ['failed', 'interrupted'].includes(job.status)).length || 0,
      planned: !!plan,
      paused: !!plan?.paused || !!data.needsReview,
      enabled: data.settings.enabled,
      relationship: relationship.id,
      error:
        error ||
        (data.needsReview
          ? '关系规则已更新，旧候选保留但不再使用；请手动点击生成以确认继续，不会自动重跑收费任务。'
          : plan?.error) ||
        '',
    };
  }

  function list(data: Row, input: Row = {}) {
    const { view = 'drafts', comboId = '', part = '', category = '', page = 0 } = input;
    const source = (view === 'retained' ? data.retained : data.drafts).map((row: Row) => ({
      ...row,
      comboId: edge.isEdge(row.part) ? edgeId : row.comboId,
      category: data.specialIds.includes(row.textId) ? 'special' : row.category,
    }));
    const rows = source.filter(
      (row: Row) =>
        (!comboId || row.comboId === comboId) &&
        (!part || row.part === part) &&
        (!category || row.category === category),
    );
    const index = Math.max(0, Math.floor(Number(page) || 0));
    const start = index * 30;
    const displayCatalog = catalog.map((combo: any) =>
      combo.scope === 'edge'
        ? combo
        : {
            ...combo,
            display: {
              scene: scenes[combo.scene],
              outfit: composition.outfitNames[combo.outfit],
              pose: composition.poseNames[combo.pose],
              localized: Object.fromEntries(
                Object.entries(manifest.presentation?.localized || {}).map(([language, value]: [string, any]) => [
                  language,
                  { outfit: value.labels?.outfits?.[combo.outfit], pose: value.labels?.poses?.[combo.pose] },
                ]),
              ),
            },
          },
    );
    return copy({
      settings: data.settings,
      catalog: displayCatalog,
      labels,
      defaults: Object.fromEntries(Object.keys(labels).map((id) => [id, defaultCount(id)])),
      revision: data.revision,
      total: rows.length,
      page: index,
      rows: rows
        .slice(start, start + 30)
        .map((row: Row) => ({
          ...row,
          librarySource: view === 'retained' ? 'retained' : 'candidate',
          consumed: data.usedSpecial.includes(row.textId),
        })),
    });
  }

  type Active = { controller: RuntimeCancellation; epoch: number; day: string; promise?: Promise<void> };
  type Library = {
    data: Row;
    blocked: boolean;
    clock: () => number;
    commit(data: Row): void;
    save(data: Row): boolean;
    rollover(day: string): boolean;
  };
  class LibraryGenerator {
    readonly library: Library;
    readonly reply: (request: Row) => Promise<string>;
    readonly onChange: () => void;
    readonly clock: () => number;
    current: Active | null = null;
    epoch = 0;
    error = '';
    constructor(library: Library, reply: (request: Row) => Promise<string>, onChange = () => {}, clock = Date.now) {
      this.clock = clock;
      library.clock = clock;
      this.library = library;
      this.reply = reply;
      this.onChange = onChange;
    }
    rollover(now = this.clock()) {
      if (this.library.data.needsReview || dayOf(now) <= this.library.data.day) return false;
      this.cancel();
      const changed = this.library.rollover(dayOf(now));
      this.error = '';
      this.onChange();
      return changed;
    }
    cancel() {
      this.epoch++;
      const active = this.current;
      this.current = null;
      active?.controller.abort();
      if (active && this.library.data.plan) {
        this.library.save(interruptPlan(this.library.data));
        this.onChange();
      }
    }
    async run(input: Row, now = this.clock(), { retryFailed = false } = {}) {
      const library = this.library,
        day = dayOf(now);
      const allowed = () =>
        !library.blocked &&
        day >= library.data.day &&
        library.data.settings.enabled &&
        input.config.baseUrl?.trim() &&
        input.config.model?.trim();
      try {
        if (library.data.needsReview) {
          if (!retryFailed || !allowed()) return;
          library.commit(upgradePrompt(library.data));
          this.onChange();
        }
        this.rollover(now);
      } catch (error) {
        this.error = (error as Error).message;
        return;
      }
      if (this.current) return this.current.promise;
      if (!allowed() || library.data.plan?.edgeScopeLegacy) return;
      const profile = contextFor(input.stats, input.stats.settings.pose, input.config, '').profile;
      if (library.data.plan && library.data.plan.profile !== profile) {
        if (library.data.plan.paused && library.data.plan.error?.startsWith('角色设定已改变')) return;
        library.save(pauseForProfileChange(library.data));
        this.onChange();
        return;
      }
      if (!library.data.plan) {
        const next = copy(library.data);
        next.plan = makePlan(library, input, day);
        try {
          library.commit(next);
          this.onChange();
        } catch (error) {
          this.error = (error as Error).message;
          return;
        }
      }
      if (library.data.plan.paused && !retryFailed) return;
      if (retryFailed) library.commit(retryPlan(library.data));
      if (!library.data.plan.jobs.some((job: Row) => job.status === 'pending')) return;
      if (!options.createCancellation) throw Error('缺少台词库取消端口');
      const active: Active = { controller: options.createCancellation(), epoch: ++this.epoch, day };
      this.current = active;
      this.error = '';
      active.promise = this.process(active, input).finally(() => {
        if (this.current === active) {
          this.current = null;
          this.onChange();
        }
      });
      return active.promise;
    }
    private async process(active: Active, input: Row) {
      const library = this.library;
      const valid = () =>
        this.current === active &&
        active.epoch === this.epoch &&
        library.data.day === active.day &&
        !active.controller.signal.aborted;
      try {
        while (valid()) {
          const job = library.data.plan.jobs.find((row: Row) => row.status === 'pending');
          if (!job) break;
          const combo = byId.get(job.comboId) as Row;
          if (combo.restricted && !input.stats.settings.adultMode)
            throw new Error('成人素材已关闭，今日相关组合暂停。');
          library.commit(startJob(library.data, job.id));
          this.onChange();
          const stats = {
            ...input.stats,
            settings: {
              ...input.stats.settings,
              outfit: combo.outfit,
              pose: combo.pose,
              helmet: combo.helmet,
              wear: job.context.appearance?.wear,
              outfitSubstates: { [combo.outfit]: { [combo.pose]: job.context.appearance?.substate || 'original' } },
            },
          };
          let sourceIds: string[] = [];
          const content = await this.reply({
            config: {
              ...input.config,
              scene: job.context.scene,
              libraryScope: combo.scope,
              retrievalQuery: job.targets.map((target: Row) => labels[target.part]).join(' '),
            },
            key: input.key,
            history: [],
            stats,
            mode: 'touch-library',
            text: batchPrompt(job.context, job.targets),
            maxTokens: 2048,
            signal: active.controller.signal,
            onResult: (result: Row) => {
              sourceIds = result?.sourceIds || [];
            },
          });
          if (!valid()) return;
          if (dayOf(this.clock()) > active.day) {
            this.rollover();
            return;
          }
          const rows = parseBatch(content, job.targets, job.context, sourceIds);
          if (!rows.length) throw new Error('本批次未返回有效候选，已暂停，避免反复消耗接口费用。');
          library.commit(completeJob(library.data, job.id, active.day, rows));
          this.onChange();
        }
      } catch (error) {
        if (!valid()) return;
        this.error = (error as Error).message || '候选生成失败。';
        library.save(failPlan(library.data, this.error));
        this.onChange();
      }
    }
  }

  function pickLocal(data: Row, context: Row, part: string, random: () => number) {
    const isEdge = edge.isEdge(part);
    const comboId = isEdge ? edgeId : `${context.pose}:${context.outfit}:${context.helmet ? 'helmet' : 'bare'}`;
    const lines = isEdge ? edgeLocal(data, part) : data.localOverrides?.[comboId]?.[interaction.canonicalPart(part)];
    if (!lines?.length || (!isEdge && context.appearance?.substate !== 'original')) return null;
    return chooseLocal(data, context, part, lines, random);
  }

  function pick(data: Row, context: Row, part: string, random: () => number, excludeIds: string[], now: number) {
    const canonical = interaction.canonicalPart(part),
      excluded = new Set(excludeIds);
    const lines = playable(data, context, now).filter((row: Row) => row.part === canonical && !excluded.has(row.id));
    return chooseCandidate(data, context, canonical, lines, random);
  }

  class TouchLibrarySession {
    data: Row;
    clock = () => Date.now();
    error = '';
    blocked = false;
    readonly persist?: (next: Row) => void;
    constructor(defaultCombo?: string, persist?: (next: Row) => void) {
      this.data = empty(defaultCombo);
      this.persist = persist;
    }
    restore(read: (backup: boolean) => Row | undefined) {
      for (const backup of [false, true]) {
        try {
          const input = read(backup);
          if (input === undefined) continue;
          this.data = loadData(input, this.data.settings.combos[0]?.id);
          this.error = '';
          return;
        } catch {
          this.error = '台词库读取失败，已尝试备份。';
        }
      }
      if (this.error) {
        this.blocked = true;
        this.error = '台词库与备份无法读取，暂用本地台词，避免重复触发特别台词。';
      }
    }
    save(next: Row) {
      if (this.blocked) return false;
      try {
        next.revision = (this.data.revision || 0) + 1;
        this.persist?.(next);
        this.data = next;
        this.error = '';
        return true;
      } catch {
        this.blocked = true;
        this.error = '台词库保存失败，已暂停库读写以避免特别台词重复。请检查磁盘后重启；本地台词仍可使用。';
        return false;
      }
    }
    commit(next: Row) {
      if (!this.save(next)) throw new Error(this.error);
    }
    rollover(day: string) {
      const next = rolloverData(this.data, day);
      if (!next) return false;
      this.commit(next);
      return true;
    }
    settings(input: Row) {
      const next = updateSettings(this.data, input);
      this.commit(next);
      return copy(next.settings);
    }
    edgeLocal(part: string) {
      return edgeLocal(this.data, part);
    }
    localBank(comboId: string, part: string, stats: Row) {
      return localBank(this.data, comboId, part, stats);
    }
    saveLocal(input: Row = {}) {
      this.commit(saveLocalData(this.data, input));
    }
    pickLocal(context: Row, part: string, random = Math.random) {
      const selected = !this.blocked && pickLocal(this.data, context, part, random);
      return selected && this.save(selected.next) ? { text: selected.text, source: selected.source } : null;
    }
    edit(input: Row = {}) {
      this.commit(editData(this.data, input, this.clock()));
    }
    review(ids: string[], action: string) {
      this.commit(reviewData(this.data, ids, action, this.clock()));
    }
    playable(context: Row) {
      return playable(this.data, context, this.clock());
    }
    pick(context: Row, part: string, random = Math.random, { excludeIds = [] }: { excludeIds?: string[] } = {}) {
      const selected = !this.blocked && pick(this.data, context, part, random, excludeIds, this.clock());
      return selected && this.save(selected.next) ? selected.line : null;
    }
    summary(context: Row) {
      return summary(this.data, context, this.playable(context), this.error);
    }
    list(input: Row = {}) {
      return list(this.data, input);
    }
  }
  return {
    TouchLibrarySession,
    LibraryGenerator,
    pickLocal,
    pick,
    labels,
    targetsFor,
    edgeId,
    edgeGroup,
    edgeContext,
    defaultCount,
    textId,
    dayOf,
    scenes,
    dailyLimit,
    promptRevision,
    catalog,
    byId,
    defaultSettings,
    empty,
    contextFor,
    validateSettings,
    loadData,
    batchPrompt,
    parseBatch,
    makePlan,
    interruptPlan,
    upgradePrompt,
    pauseForProfileChange,
    retryPlan,
    startJob,
    completeJob,
    failPlan,
    chooseLocal,
    chooseCandidate,
    rolloverData,
    updateSettings,
    edgeLocal,
    localBank,
    saveLocalData,
    editData,
    reviewData,
    playable,
    summary,
    list,
  };
}

export { createTouchLibraryCore };
