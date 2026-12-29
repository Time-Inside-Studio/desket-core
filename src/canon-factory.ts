import { copy } from './snapshot-value';
import { create as createGenericCanon } from './generic-canon';

function publicCanon(api: any): any {
  const data = Object.fromEntries(
    Object.entries(api).filter(([key, value]) => key !== 'Facts' && typeof value !== 'function'),
  );
  const result: any = copy(data);
  for (const [key, value] of Object.entries(api))
    if (typeof value === 'function') result[key] = (...args: any[]) => copy(value(...args));
  if (api.Facts) result.Facts = publicCanon(api.Facts);
  return result;
}

function createCanon({ pack, hash }: { pack: any; hash: (value: string) => string }) {
  if (!pack || typeof pack.read !== 'function' || pack.manifest?.runtime?.adapter !== 'layered-v1')
    throw new TypeError('原作上下文缺少角色包');
  const cache = new Map();
  const Pack = {
    manifest: copy(pack.manifest),
    read(name: string) {
      if (!cache.has(name)) cache.set(name, copy(pack.read(name)));
      return cache.get(name);
    },
  };
  return publicCanon(createGenericCanon(Pack, { hash }));
}

export { createCanon };
