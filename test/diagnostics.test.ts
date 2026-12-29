import { describe, expect, test } from 'bun:test';
import { createDiagnosticPort, diagnosticError } from '../src/diagnostics';

describe('diagnostic port', () => {
  test('adds scope and preserves safe error causes', () => {
    const events: any[] = [];
    const port = createDiagnosticPort(event => events.push(event), { characterId: 'sample-character' });
    port.child({ traceId: 'trace-1' }).event({ module: 'dialogue', code: 'dialogue.turn.failed', status: 'failed', error: diagnosticError(Object.assign(new Error('failed'), { cause: new Error('cause') })) });
    expect(events[0].scope).toEqual({ characterId: 'sample-character', traceId: 'trace-1' });
    expect(events[0].error.cause.type).toBe('Error');
  });
});
