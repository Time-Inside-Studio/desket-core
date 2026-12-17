import type { RuntimeSignal } from './platform-adapter';
import type { createCharacterState } from './character-state';

type Fields = Record<string, any>;
type Session = InstanceType<ReturnType<typeof createCharacterState>['CharacterSession']>;
type AppearancePorts = {
  active(): boolean;
  edits(): Fields;
  currentPose(): string;
  settings: Fields;
  pendingId(): string;
  identity(): { characterName?: string; otherNames?: string[] };
  preflight(events: Fields[], signal: RuntimeSignal): Promise<boolean>;
  deliverable(delivery: unknown): boolean;
};

export function createAppearanceTurn(session: Session, ports: AppearancePorts) {
  const { edits } = ports;
  if (
    session.surface === 'desktop' &&
    !session.poseOwned &&
    session.body.arousal === 'normal' &&
    session.body.surface === 'dry'
  ) {
    session.followPose(ports.currentPose(), edits());
  }
  session.sync(ports.settings, edits());
  const versions = { ...session.versions },
    epoch = session.epoch;
  return {
    prepare(input: { action?: string; dialogue?: string } | null, text: string) {
      return {
        appearanceContext: { ...session.context(edits()), ...ports.identity() },
        prepareAppearance: (action: Fields | null) =>
          ports.active()
            ? session.prepareTurn(
                ports.pendingId(),
                action,
                versions,
                edits(),
                epoch,
                input?.action,
                input?.dialogue || text,
              )
            : null,
        getAppearanceDiagnostic: () =>
          ports.active()
            ? session.lastPreparation
            : { status: 'held', reason: 'stale-session', recognized: !!input?.action },
        preflightAppearance: ports.preflight,
        discardAppearance: () => session.pending.clear(),
        confirmAppearanceRequest(events: Fields[]) {
          for (const event of events) {
            const stored = session.pending.get(event.id);
            if (stored) stored.local = event.local = true;
          }
        },
      };
    },
    publish(assistant: Fields, appearance: Fields | null, delivery: unknown) {
      if (session.lastPreparation?.status === 'held' && session.lastPreparation.recognized) {
        assistant.appearanceFailure = { sessionId: session.id, revision: session.revision };
      }
      if (ports.active() && appearance && ports.deliverable(delivery)) {
        const events = appearance.events || [appearance];
        if (session.validatePlan(events, edits())) {
          for (const event of events) {
            const stored = session.pending.get(event.id);
            if (stored) {
              stored.offset = event.offset;
              stored.replyId = assistant.id;
            }
            event.replyId = assistant.id;
          }
          appearance.replyId = assistant.id;
          assistant.appearanceEvent = appearance;
          assistant.appearanceEvents = events;
        }
      }
      if (!assistant.appearanceEvent) session.pending.clear();
    },
  };
}
