import type { AppearanceTransaction, PresentationCommand } from './presentation';

type Description = { expressionRevision: number; expressions?: unknown; [key: string]: unknown };
type Transition = { preview?: AppearanceTransaction; activate?: AppearanceTransaction };

export function createDescriptionPublisher() {
  let lastKey: string | undefined;
  let sentRevision: number | undefined;

  function invalidate() {
    lastKey = undefined;
    sentRevision = undefined;
  }

  function submit(frame: Description, transition: Transition, publish: (command: PresentationCommand) => void) {
    const { expressions: _candidates, ...delta } = frame;
    const { preview, activate } = transition;
    const key = JSON.stringify([delta, preview?.token ?? '', activate?.token ?? '']);
    if (key === lastKey) return;
    if (activate) publish({ kind: 'activate', payload: { transaction: activate, frame } });
    else if (preview) publish({ kind: 'preview', payload: { transaction: preview, frame } });
    else if (sentRevision === frame.expressionRevision) publish({ kind: 'state', payload: delta });
    else publish({ kind: 'describe', payload: frame });
    sentRevision = frame.expressionRevision;
    lastKey = key;
  }

  return { submit, invalidate };
}
