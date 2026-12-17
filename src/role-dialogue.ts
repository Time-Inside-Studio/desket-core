import { createCanon } from './canon-factory';
import { createMood, type MoodServices } from './mood-plan';
import { createDialogue } from './local-dialogue';
import { createTouchDialogue } from './touch-dialogue';
import { createAppearanceSelection } from './appearance-selection';
import { createInteractionRegions } from './interaction-regions';
import { characterResources, type CharacterResource, type RuntimePlatform } from './platform-adapter';

type LocalOptions = Parameters<typeof createDialogue>[0];
type TouchOptions = Parameters<typeof createTouchDialogue>[0];
export interface RoleDialogueOptions {
  manifest: LocalOptions['pack']['manifest'] & TouchOptions['pack']['manifest'] & Record<string, unknown>;
  platform: Pick<RuntimePlatform, 'readResource'>;
  hash(value: string): string;
  legacyStyle?(): boolean;
  boundaries: MoodServices['boundaries'];
  composition?: LocalOptions['composition'];
  interaction?: LocalOptions['interaction'] & TouchOptions['interaction'];
}

export function createRoleDialogue({
  manifest,
  platform,
  hash,
  legacyStyle,
  boundaries,
  composition: suppliedComposition,
  interaction: suppliedInteraction,
}: RoleDialogueOptions) {
  const pack = {
    manifest,
    read(name: string): Record<string, any> {
      if (!characterResources.includes(name as CharacterResource)) throw Error('invalid-character-resource');
      return platform.readResource(name as CharacterResource) as Record<string, any>;
    },
  };
  const composition =
    suppliedComposition ??
    createAppearanceSelection(pack.read('appearanceRules') as Parameters<typeof createAppearanceSelection>[0]);
  const interaction = suppliedInteraction ?? createInteractionRegions(pack.read('interactionRules'));
  const canon = createCanon({ pack, hash, legacyStyle });
  const mood = createMood({ pack, canon, boundaries });
  const touchDialogue = createTouchDialogue({ pack, interaction });
  const dialogue = createDialogue({ pack, canon, composition, interaction });
  return { canon, mood, dialogue, touchDialogue, composition, interaction };
}
