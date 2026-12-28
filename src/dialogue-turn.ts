import { copy as clone } from './snapshot-value';
import * as AppearanceOutcome from './appearance-outcome';
import { wardrobeRequest, wardrobeAction } from './appearance-requests';
import { mentions } from './chat-wardrobe';
import { reconcile } from './appearance-meaning';
import type { RuntimeSignal } from './platform-adapter';
import type { createMood } from './mood-plan';

type Fields = Record<string, any>;
type Signal = RuntimeSignal;
type Job = (signal: Signal) => Promise<any>;
export interface TurnPorts {
  now(): number;
  combine(first: Signal, second: Signal): Signal;
  decode(value: unknown): Fields;
  visualRequest(text: string): boolean;
  warning: string;
  plan(
    config: Fields,
    context: Fields,
    signal: Signal,
    labels: Fields,
    receive: (response: unknown) => void,
  ): Promise<Fields | null>;
  presentation(config: Fields, text: string, context: string, signal: Signal, labels: Fields): Promise<unknown>;
  prepareRoute(input: Fields, route: Fields, key: string): { config: Fields; key: string };
}
export interface TurnOwner extends Fields {
  presentationEpoch: number;
  stopped: boolean;
  mood: ReturnType<typeof createMood>;
  job(role: string, run: Job): Promise<any>;
  planTurn(options: Fields, signal: Signal): Promise<Fields | null>;
}
export function createDialogueTurn(ports: TurnPorts) {
  async function planTurn(this: TurnOwner, options: Fields, signal?: Signal) {
    const config = { ...this.store.data.routes.presentation };
    const previous = this.lastMood && ports.now() - this.lastMood.time < 30 * 60000 ? this.lastMood.plan : null;
    let response: unknown = null;
    const finish = (plan: any, reason: string, error?: unknown) => {
      const result = this.mood.reconcile(plan, { ...options, previous }, reason);
      const diagnostic = {
        ...result.diagnostic,
        response,
        ...(error ? { error: String((error as Error).message || '规划失败').slice(0, 100) } : {}),
      };
      this.logger.note('mood-validation', diagnostic);
      options.onMoodDiagnostic?.(diagnostic);
      return result.plan && reason === 'model' && options.appearanceContext
        ? { ...result.plan, appearance: plan?.appearance || null }
        : result.plan;
    };
    if (!config.enabled) return finish(null, 'disabled');
    const version = this.presentationEpoch;
    try {
      const result = await this.job('presentation', (jobSignal) =>
        ports.plan(
          config,
          {
            ...this.mood.context({ ...options, previous }),
            ...(options.currentInput ? { currentInput: options.currentInput } : {}),
            ...(options.appearanceContext ? { appearanceContext: options.appearanceContext } : {}),
          },
          signal ? ports.combine(signal, jobSignal) : jobSignal,
          this.expressionLabels(),
          (value) => {
            response = value;
          },
        ),
      );
      if (signal?.aborted) throw new Error('已取消');
      return version === this.presentationEpoch && !this.stopped
        ? finish(result, result ? 'model' : 'planner-busy')
        : null;
    } catch (error) {
      if (signal?.aborted || this.stopped) throw error;
      return version === this.presentationEpoch ? finish(null, 'planner-failed', error) : null;
    }
  }

  async function generateScopedTurn(this: TurnOwner, options: Fields, generate: (request: Fields) => Promise<any>) {
    const result = await this.job('dialogue', async (jobSignal) => {
      const signal = options.signal ? ports.combine(options.signal, jobSignal) : jobSignal;
      const version = this.presentationEpoch;
      const diagnostics: { current: Fields | null } = { current: null };
      options.onStage?.('判断表现');
      const wardrobe = wardrobeRequest(options);
      const appearanceContext = options.appearanceContext?.automatic === false ? undefined : options.appearanceContext;
      const inlineMode = options.config?.inlinePresentation === true && !this.store.data.routes.presentation.enabled;
      let plan: any = inlineMode
        ? null
        : await this.planTurn(
            {
              ...options,
              appearanceContext:
                wardrobe && appearanceContext
                  ? { ...appearanceContext, explicitWardrobeRequest: wardrobe }
                  : appearanceContext,
              onMoodDiagnostic: (value: Fields) => {
                diagnostics.current = value;
              },
            },
            signal,
          );
      let diagnostic = diagnostics.current;
      if (signal.aborted) throw new Error('已取消');
      const requestDecision = this.appearanceRequests.prepare(wardrobe ? {} : options, plan);
      const eager = requestDecision && diagnostic?.reason === 'model' && plan?.intent === 'accept' && !plan.appearance;
      if (eager) plan = { ...plan, intent: 'accept', appearance: clone(requestDecision.action) };
      const acceptedWardrobe =
        wardrobe?.kind === 'outfit' && diagnostic?.reason === 'model' && plan?.intent === 'accept';
      const bodyLocked = acceptedWardrobe && options.appearanceContext.locks?.body;
      if (wardrobe && plan)
        plan = {
          ...plan,
          appearance:
            wardrobe.kind === 'outfit' && acceptedWardrobe && !bodyLocked ? wardrobeAction(wardrobe.outfit) : null,
        };
      else if (
        !options.currentInput?.action &&
        [plan?.appearance, ...(plan?.appearance?.steps || [])].some((step) => step?.outfit) &&
        mentions(options.currentInput?.dialogue || options.text, appearanceContext?.wardrobeOutfits)
      )
        plan = { ...plan, appearance: null };
      let appearanceEvent = (await options.prepareAppearance?.(plan?.appearance)) || null;
      let appearanceOutcome = options.appearanceContext
        ? {
            status: appearanceEvent ? 'approved' : 'held',
            reason: appearanceEvent ? 'ok' : 'no-change-requested',
            ...options.getAppearanceDiagnostic?.(),
          }
        : null;
      if (wardrobe && appearanceOutcome?.reason === 'no-change-requested') {
        const reason =
          wardrobe.kind === 'unknown'
            ? 'unknown-wardrobe'
            : wardrobe.kind === 'multiple'
              ? 'multiple-wardrobe'
              : options.appearanceContext.automatic === false
                ? 'automatic-disabled'
                : bodyLocked
                  ? 'locked-body'
                  : diagnostic?.reason === 'model' && ['decline', 'defer'].includes(plan?.intent)
                    ? null
                    : 'wardrobe-unconfirmed';
        if (reason) appearanceOutcome = { status: 'held', reason, recognized: true };
      }
      if (appearanceOutcome?.reason === 'no-change-requested' && options.appearanceContext.automatic === false)
        appearanceOutcome = {
          ...appearanceOutcome,
          reason: 'automatic-disabled',
          recognized: ports.visualRequest(options.text),
        };
      if (appearanceEvent) options.onStage?.('准备画面');
      if (
        appearanceEvent &&
        options.preflightAppearance &&
        !(await options.preflightAppearance(appearanceEvent.events || [appearanceEvent], signal))
      ) {
        options.discardAppearance?.();
        appearanceEvent = null;
        appearanceOutcome = { ...appearanceOutcome, status: 'held', reason: 'asset-load-failed', recognized: true };
      }
      if (appearanceOutcome?.reason === 'no-change-requested' && diagnostic?.reason === 'planner-failed')
        appearanceOutcome = {
          ...appearanceOutcome,
          reason: 'planner-failed',
          recognized: ports.visualRequest(options.currentInput?.action || options.text),
        };
      if (options.appearanceContext)
        this.logger.note('appearance-validation', {
          ...appearanceOutcome,
          requested: plan?.appearance || null,
          ...(appearanceEvent
            ? {
                id: appearanceEvent.id,
                surface: appearanceEvent.surface,
                target: {
                  outfit: appearanceEvent.settings.outfit,
                  pose: appearanceEvent.settings.pose,
                  body: appearanceEvent.body,
                },
                events: (appearanceEvent.events || [appearanceEvent]).map((event: Fields) => ({
                  id: event.id,
                  local: !!event.local,
                  changed: event.changed,
                  substate: event.substate?.name || null,
                  opening: event.substate?.traits.opening || null,
                })),
              }
            : {}),
        });
      const describe = (event: Fields) => ({
        eventId: event.id,
        outfit: event.settings.outfit,
        wear: event.wear,
        pose: event.settings.pose,
        location: event.location,
        body: event.body,
        substate: event.substate
          ? { id: event.substate.id, name: event.substate.name, traits: event.substate.traits }
          : null,
        timing: event.timing,
        changed: event.changed,
      });
      const appearancePlan = appearanceEvent
        ? { ...describe(appearanceEvent), events: (appearanceEvent.events || [appearanceEvent]).map(describe) }
        : options.appearanceContext
          ? {
              outfit: options.appearanceContext.outfit,
              wear: options.appearanceContext.wear,
              pose: options.appearanceContext.pose,
              location: options.appearanceContext.location,
              body: options.appearanceContext.body,
              substate: options.appearanceContext.substate,
              timing: 'start',
              changed: false,
              outcome: appearanceOutcome,
            }
          : null;
      const fallback = AppearanceOutcome.failureReply(appearanceOutcome);
      options.onStage?.('生成台词');
      let inlineHead: Fields | null = null,
        inlineAppearanceTask: Promise<boolean> | null = null;
      const onHead = (head: Fields) => {
        inlineHead = head;
        if (inlineMode && head?.appearance && options.prepareAppearance) {
          try {
            const decoded = ports.decode(head.appearance);
            const reconciled = reconcile(decoded, head.intent || 'respond');
            const evt = options.prepareAppearance(reconciled);
            if (evt) {
              appearanceEvent = evt;
              if (options.preflightAppearance)
                inlineAppearanceTask = Promise.resolve(options.preflightAppearance(evt.events || [evt], signal)).catch(
                  () => false,
                );
            }
          } catch {}
        }
      };
      const generated = fallback
        ? { text: fallback }
        : await generate({
            signal,
            turnPlan: plan,
            appearancePlan,
            inlinePresentation: inlineMode,
            inlineAppearanceContext: inlineMode ? appearanceContext : null,
            onHead,
          });
      if (inlineAppearanceTask) {
        const ok = await inlineAppearanceTask;
        if (!ok) {
          options.discardAppearance?.();
          appearanceEvent = null;
          appearanceOutcome = { status: 'held', reason: 'asset-load-failed', recognized: true };
        }
      }
      if (inlineMode && (inlineHead || generated?.head)) {
        const h = inlineHead || generated.head;
        try {
          plan = this.mood.validate({
            expressions: [h.mood || 'neutral'],
            intent: h.intent || 'respond',
            interest: h.interest || 'topic',
            engagement: h.engagement || 'normal',
            happiness: Number.isInteger(h.happiness) ? h.happiness : 0,
            desktopAction: h.desktopAction === 'hug' ? 'hug' : 'none',
          });
          diagnostic = { reason: 'inline-packet', finalPlan: plan };
        } catch {}
      }
      const text = fallback || (typeof generated === 'string' ? generated : generated.text);
      if (signal.aborted) throw new Error('已取消');
      // Nothing is published here: the caller commits text and faces in one payload.
      if (version !== this.presentationEpoch) throw new Error('已取消过期对话');
      const complete = this.mood.complete(
        text,
        plan,
        diagnostic,
        options,
        !fallback && typeof generated === 'object' ? generated : null,
      );
      this.appearanceRequests.observe(requestDecision, plan, appearanceEvent, appearanceOutcome);
      this.logger.note('turn-ready', {
        ...complete.diagnostic,
        segments: complete.presentation?.map((s) => ({ emotion: s.emotion, start: s.start, end: s.end })),
      });
      if (appearanceEvent && complete.text === text) {
        let previous = 0;
        for (const [i, event] of (appearanceEvent.events || [appearanceEvent]).entries()) {
          const offset = generated?.appearanceOffsets?.[i] ?? (i === 0 ? generated?.appearanceOffset : null);
          event.offset =
            event.timing === 'after-action' || i > 0
              ? Math.max(previous, Number.isInteger(offset) ? offset : 0)
              : previous;
          previous = event.offset;
        }
        if (appearanceEvent.events) appearanceEvent.offset = appearanceEvent.events[0].offset;
      }
      const head = generated?.head ?? generated;
      const approved = !fallback && complete.text === text && !generated?.diagnostic?.truncated;
      return {
        ...complete,
        ...(generated?.usage ? { usage: generated.usage } : {}),
        appearanceEvent: complete.text === text ? appearanceEvent : null,
        ...(approved ? {
          dialoguePlan: head?.plan,
          sceneMark: head?.sceneMark,
          sceneAction: head?.sceneAction,
          sceneChange: head?.sceneChange,
        } : {}),
        appearanceOutcome,
        appearanceNotice: AppearanceOutcome.notice(appearanceOutcome),
        textNotice: !fallback && generated?.diagnostic?.truncated ? ports.warning : '',
      };
    });
    if (!result) throw new Error('聊天正在进行，请稍候');
    return result;
  }

  async function analyze(this: TurnOwner, line: Fields, context = '', ownedSignal?: Signal) {
    const config = this.store.data.routes.presentation;
    if (!config.enabled || !line.text) return;
    this.cancel('presentation');
    // Serialize cancellation completion before admitting the replacement analysis.
    const previous = this.presentationTask,
      version = this.presentationEpoch;
    this.presentationTask = (async () => {
      await previous?.catch(() => {});
      if (this.stopped || version !== this.presentationEpoch) return;
      const items = await this.job('presentation', (signal) =>
        ports.presentation(
          config,
          line.text,
          context,
          ownedSignal ? ports.combine(ownedSignal, signal) : signal,
          this.expressionLabels(),
        ),
      );
      if (items && version === this.presentationEpoch)
        this.onPresentation({ id: line.id, segments: items, revision: 1 });
    })();
    return this.presentationTask.catch(() => {});
  }
  async function command(c: TurnOwner, command: string, input: Fields, ownedSignal?: Signal) {
    if (command === 'route:save') {
      const role = input.role;
      if (role !== 'presentation') throw new Error('模型分区无效');
      const oldKey = c.secrets.get(role),
        prepared = ports.prepareRoute(input, c.store.data.routes[role], oldKey);
      c.cancel(role);
      c.secrets.set(role, prepared.key);
      try {
        c.change((draft: Fields) => (draft.routes[role] = prepared.config));
      } catch (error) {
        c.secrets.set(role, oldKey);
        throw error;
      }
      return c.view();
    }
    if (command === 'route:cancel') {
      c.cancel(input.role);
      return c.view();
    }
    if (command === 'route:models') {
      const role = input.role;
      if (role !== 'presentation') throw new Error('模型分区无效');
      if (c.jobs.has(role)) throw new Error('该分区正在请求，请先取消');
      // Discovery must work before a model is selected or the route is enabled.
      const { config, key } = ports.prepareRoute(
        { ...input, enabled: false },
        c.store.data.routes[role],
        c.secrets.get(role),
      );
      if (!config.baseUrl) throw new Error('请填写接口地址');
      if (role === 'memory' && config.provider === 'jev') throw new Error('记忆整理需要文本生成模型');
      return c.job(role, (signal) =>
        c.moodRoutes.listModels(config, key, ownedSignal ? ports.combine(ownedSignal, signal) : signal),
      );
    }
    if (command === 'route:test') {
      const role = input.role;
      if (role !== 'presentation') throw new Error('模型分区无效');
      if (c.jobs.has(role)) throw new Error('该分区正在请求，请先取消');
      const { config, key } = ports.prepareRoute(
        { ...input, enabled: true },
        c.store.data.routes[role],
        c.secrets.get(role),
      );
      const start = ports.now();
      await c.job(role, (signal) =>
        c.moodRoutes.planMood(
          config,
          key,
          c.mood.context({ text: '我今天终于把工作做好了。' }),
          ownedSignal ? ports.combine(ownedSignal, signal) : signal,
          c.expressionLabels(),
        ),
      );
      return { latencyMs: ports.now() - start };
    }
    throw Error('未知表现模型操作');
  }
  return { planTurn, generateScopedTurn, analyze, command };
}
