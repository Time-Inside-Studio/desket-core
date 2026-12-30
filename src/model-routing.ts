type Failure = { httpStatus?: number; code?: string };
type Eligibility = {
  signal?: { aborted?: boolean };
  bodyStarted: boolean;
  attempt: number;
  remaining: number;
  allowUncertain?: boolean;
};
type Candidate = { baseUrl: string; provider?: string; key?: string; model: string; maxOutputTokens?: number };
type Routing = {
  failover?: boolean;
  fallback?: Candidate;
  fallbackModel?: string;
  fallbackMaxOutputTokens?: number;
  fallbackVision?: boolean;
  streaming?: boolean;
  fallbackStreaming?: boolean;
  allowUncertain?: boolean;
};
function eligible(error: Failure, { signal, bodyStarted, attempt, remaining, allowUncertain }: Eligibility) {
  if (signal?.aborted || bodyStarted || attempt !== 0 || remaining <= 0) return false;
  return (
    [429, 500, 502, 503, 504].includes(error.httpStatus as number) ||
    error.code === 'connection-refused' ||
    (allowUncertain && ['timeout', 'connection-uncertain'].includes(error.code as string))
  );
}
function candidates(primary: Candidate, routing?: Routing, hasImages?: boolean) {
  const result = [primary],
    fallback = routing?.fallback;
  if (routing?.failover && fallback && routing.fallbackModel && (!hasImages || routing.fallbackVision))
    result.push({ ...fallback, model: routing.fallbackModel, maxOutputTokens: routing.fallbackMaxOutputTokens });
  return result;
}
function attemptOptions(
  body: { model: string; max_tokens?: number },
  candidate: Candidate,
  index: number,
  count: number,
  remaining: number,
  routing?: Routing,
) {
  const outgoing = { ...body, model: candidate.model };
  // A switched provider can answer directly. Lookups must stay on the original route.
  if (index > 0 && 'tools' in outgoing) delete outgoing.tools;
  if (index > 0 && 'reasoningEffort' in outgoing) delete outgoing.reasoningEffort;
  if (candidate.maxOutputTokens !== undefined)
    outgoing.max_tokens = Math.min(body.max_tokens ?? candidate.maxOutputTokens, candidate.maxOutputTokens);
  return {
    body: outgoing,
    timeoutMs:
      index === 0 && count > 1 && routing?.allowUncertain ? Math.max(1, Math.floor(remaining * 0.6)) : remaining,
    streaming: routing?.streaming && (index === 0 || routing.fallbackStreaming === true),
  };
}
export { eligible, candidates, attemptOptions };

type Attempt = {
  attempt: number;
  model: string;
  service: string;
  switched: boolean;
  status: string;
  usageKnown: boolean;
  usage?: unknown;
  reason?: string;
};
type Plan = ReturnType<typeof attemptOptions>;
type Reply = { usage?: { prompt_tokens?: number; completion_tokens?: number } };
export interface RoutingPorts {
  now(): number;
  service(url: string): string;
  wait(ms: number): Promise<void>;
}

export function createModelRouter() {
  const cooldowns = new Map<string, number>();
  return async function route<Result extends Reply>(
    options: {
      primary: Candidate;
      routing?: Routing;
      body: Parameters<typeof attemptOptions>[0];
      hasImages?: boolean;
      timeoutMs: number;
      signal: { aborted: boolean };
      timeout: { aborted: boolean };
      onAttempt?(attempt: Attempt): void;
      onDelta?(text: string): void;
      trace?(attempts: Attempt[], actualModel?: string): void;
      request(candidate: Candidate, plan: Plan, delta: (text: string) => void): Promise<Result>;
    },
    ports: RoutingPorts,
  ) {
    const { signal, routing } = options;
    const deadline = ports.now() + options.timeoutMs;
    const choices = candidates(options.primary, routing, options.hasImages);
    const attempts: Attempt[] = [];
    let bodyStarted = false;
    const timedOut = () => Object.assign(Error('等待回复超时。'), { code: 'timeout' });
    for (const [index, candidate] of choices.entries()) {
      const remaining = deadline - ports.now();
      if (signal.aborted) throw Error('已取消这次对话。');
      if (remaining <= 0) throw timedOut();
      const key = candidate.baseUrl + '\0' + candidate.model;
      if (index && (cooldowns.get(key) ?? 0) > ports.now()) throw Error('备用模型暂时冷却，请稍后再试。');
      const attempt: Attempt = {
        attempt: index + 1,
        model: candidate.model,
        service: ports.service(candidate.baseUrl),
        switched: index > 0,
        status: 'running',
        usageKnown: false,
      };
      attempts.push(attempt);
      options.trace?.(attempts);
      options.onAttempt?.(attempt);
      try {
        const plan = attemptOptions(options.body, candidate, index, choices.length, remaining, routing);
        const result = await options.request(candidate, plan, (delta) => {
          bodyStarted = true;
          options.onDelta?.(delta);
        });
        attempt.status = 'success';
        attempt.usage = result.usage;
        attempt.usageKnown =
          Number.isSafeInteger(result.usage?.prompt_tokens) && Number.isSafeInteger(result.usage?.completion_tokens);
        options.trace?.(attempts, candidate.model);
        return result;
      } catch (caught) {
        const error = (options.timeout.aborted ? timedOut() : caught) as Failure & { retryAfterMs?: number };
        attempt.status = signal.aborted ? 'cancelled' : 'error';
        attempt.reason = error.httpStatus ? String(error.httpStatus) : error.code || 'invalid-response';
        options.trace?.(attempts);
        const left = deadline - ports.now();
        if (
          index + 1 === choices.length ||
          !eligible(error, {
            signal,
            bodyStarted,
            attempt: index,
            remaining: left,
            allowUncertain: routing?.allowUncertain,
          })
        )
          throw error;
        cooldowns.set(key, ports.now() + 10000);
        if (cooldowns.size > 100) cooldowns.delete(cooldowns.keys().next().value!);
        const wait = error.retryAfterMs || 0;
        if (wait >= left) throw error;
        if (wait) await ports.wait(wait);
      }
    }
  };
}
