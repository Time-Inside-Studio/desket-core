export type DiagnosticLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
export type DiagnosticStatus = 'started' | 'succeeded' | 'rejected' | 'failed' | 'cancelled' | 'stopped' | 'partial';
export type DiagnosticCategory = 'action' | 'business' | 'state' | 'system' | 'error' | 'performance' | 'recovery';
export type DiagnosticScope = Record<string, string>;
export type DiagnosticEvent = {
  module: string;
  code: string;
  level?: DiagnosticLevel;
  category?: DiagnosticCategory;
  status?: DiagnosticStatus;
  details?: Record<string, unknown>;
  scope?: DiagnosticScope;
  error?: unknown;
};
export interface DiagnosticPort {
  event(event: DiagnosticEvent): unknown;
  trace(event: Omit<DiagnosticEvent, 'level'>): unknown;
  debug(event: Omit<DiagnosticEvent, 'level'>): unknown;
  info(event: Omit<DiagnosticEvent, 'level'>): unknown;
  warn(event: Omit<DiagnosticEvent, 'level'>): unknown;
  error(event: Omit<DiagnosticEvent, 'level'>): unknown;
  fatal(event: Omit<DiagnosticEvent, 'level'>): unknown;
  child(scope: DiagnosticScope): DiagnosticPort;
}
export function createDiagnosticPort(sink: (event: DiagnosticEvent) => unknown, scope: DiagnosticScope = {}): DiagnosticPort {
  const write = (level: DiagnosticLevel, event: Omit<DiagnosticEvent, 'level'>) =>
    sink({ ...event, level, ...(Object.keys(scope).length ? { scope: { ...scope, ...event.scope } } : {}) });
  return {
    event(event) { return sink({ ...event, ...(Object.keys(scope).length ? { scope: { ...scope, ...event.scope } } : {}) }); },
    trace(event) { return write('trace', event); },
    debug(event) { return write('debug', event); },
    info(event) { return write('info', event); },
    warn(event) { return write('warn', event); },
    error(event) { return write('error', event); },
    fatal(event) { return write('fatal', event); },
    child(next) { return createDiagnosticPort(sink, { ...scope, ...next }); },
  };
}

export type RuntimeLogger = DiagnosticPort;
export function diagnosticError(error: unknown): Record<string, unknown> | undefined {
  if (!(error instanceof Error)) return undefined;
  return { type: error.name, ...(error.message ? { message: error.message.slice(0, 160) } : {}), ...(error.cause ? { cause: diagnosticError(error.cause) } : {}) };
}
