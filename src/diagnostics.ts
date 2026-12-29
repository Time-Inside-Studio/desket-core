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
  child(scope: DiagnosticScope): DiagnosticPort;
}
export function createDiagnosticPort(sink: (event: DiagnosticEvent) => unknown, scope: DiagnosticScope = {}): DiagnosticPort {
  return {
    event(event) { return sink({ ...event, ...(Object.keys(scope).length ? { scope: { ...scope, ...event.scope } } : {}) }); },
    child(next) { return createDiagnosticPort(sink, { ...scope, ...next }); },
  };
}
export function diagnosticError(error: unknown): Record<string, unknown> | undefined {
  if (!(error instanceof Error)) return undefined;
  return { type: error.name, ...(error.message ? { message: error.message.slice(0, 160) } : {}), ...(error.cause ? { cause: diagnosticError(error.cause) } : {}) };
}
