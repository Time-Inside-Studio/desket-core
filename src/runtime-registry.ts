import { isWireName } from './wire';

export type RuntimeBinding = {
  pack: { characterId: string; packageVersion: string; schemaVersion?: number };
  profile: { characterId: string; profileId: string; schemaVersion?: number };
  instance: { characterId: string; packageVersion: string; profileId: string; instanceId: string; worldId?: string; schemaVersion?: number };
  writable?: boolean;
};

export type RuntimeContext = { readonly [Key in keyof Required<RuntimeBinding>]: Readonly<Required<RuntimeBinding>[Key]> };

export function createRuntimeRegistry() {
  const instances = new Set<string>();
  const writers = new Set<string>();
  function acquire({ pack, profile, instance, writable = true }: RuntimeBinding) {
    if (!isWireName(pack?.characterId) || !isWireName(pack?.packageVersion) || !isWireName(profile?.profileId) ||
        !isWireName(instance?.instanceId) || typeof writable !== 'boolean' || pack.characterId !== profile.characterId ||
        instance.characterId !== pack.characterId || instance.packageVersion !== pack.packageVersion || instance.profileId !== profile.profileId) {
      return { status: 'rejected', reasonCode: 'identity-mismatch' } as const;
    }
    const { instanceId, profileId } = instance;
    if (instances.has(instanceId)) return { status: 'rejected', reasonCode: 'instance-active' } as const;
    if (writable && writers.has(profileId)) return { status: 'rejected', reasonCode: 'profile-busy' } as const;
    const context: RuntimeContext = Object.freeze({ pack: Object.freeze({ ...pack }), profile: Object.freeze({ ...profile }),
      instance: Object.freeze({ ...instance }), writable });
    instances.add(instanceId);
    if (writable) writers.add(profileId);
    let active = true;
    return Object.freeze({
      status: 'accepted' as const, context, canWrite: () => writable && active, isActive: () => active,
      release() {
        if (!active) return false;
        active = false;
        instances.delete(instanceId);
        if (writable) writers.delete(profileId);
        return true;
      },
    });
  }
  return Object.freeze({ acquire });
}

export type RuntimeRegistry = ReturnType<typeof createRuntimeRegistry>;
