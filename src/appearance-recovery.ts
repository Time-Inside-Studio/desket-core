import { copy as clone } from './snapshot-value';

type Fields = Record<string, unknown>;
type Changes = {
  current: Fields;
  after: Fields;
  restored: string[];
  preserved: string[];
};
export type RecoveryOptions = {
  identity: () => unknown;
  read: () => Fields;
  write: (fields: Fields, reason: 'temporary' | 'restore') => void;
  validate: (fields: Fields) => boolean;
  merge?: (changes: Changes) => Fields | null | undefined;
};
type RecoveryToken = {
  identity: unknown;
  before: Fields;
  fields: string[];
  versions: Record<string, number>;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// Field ownership is runtime-only; each role supplies its own store and validator.
export class Recovery {
  private readonly identity: RecoveryOptions['identity'];
  private readonly read: RecoveryOptions['read'];
  private readonly write: RecoveryOptions['write'];
  private readonly validate: RecoveryOptions['validate'];
  private readonly merge: RecoveryOptions['merge'];
  private readonly versions: Record<string, number> = {};
  private readonly tokens = new Map<string, RecoveryToken>();

  private readonly nextId: () => string;

  constructor({ identity, read, write, validate, merge }: RecoveryOptions, nextId: () => string) {
    this.nextId = nextId;
    this.identity = identity;
    this.read = read;
    this.write = write;
    this.validate = validate;
    this.merge = merge;
  }
  touch(keys: string[]) {
    for (const key of keys) this.versions[key] = (this.versions[key] || 0) + 1;
  }
  begin(kind: string, patch: Fields) {
    const before = clone(this.read()),
      after = { ...before, ...clone(patch) };
    if (!this.validate(after)) return { ok: false, reason: 'missing-compatible-recipe' };
    const fields = Object.keys(patch).filter((k) => !same(before[k], after[k]));
    const token: RecoveryToken & { id: string; kind: string } = {
      id: this.nextId(),
      identity: this.identity(),
      kind,
      before,
      fields,
      versions: {},
    };
    this.touch(fields);
    for (const field of fields) token.versions[field] = this.versions[field];
    this.write(after, 'temporary');
    this.tokens.set(token.id, token);
    return { ok: true, id: token.id };
  }
  end(id: string) {
    const token = this.tokens.get(id);
    this.tokens.delete(id);
    if (!token || token.identity !== this.identity()) return { ok: false, reason: 'stale-session' };
    const current = clone(this.read());
    let after: Fields | null | undefined = clone(current);
    const restored: string[] = [],
      preserved: string[] = [];
    for (const key of token.fields) {
      if (this.versions[key] !== token.versions[key]) preserved.push(key);
      else {
        after[key] = clone(token.before[key]);
        restored.push(key);
      }
    }
    if (this.merge) after = this.merge({ current, after, restored, preserved });
    if (!after || !this.validate(after))
      return { ok: false, reason: 'missing-compatible-recipe', preserved: token.fields };
    if (restored.length) {
      this.touch(restored);
      this.write(after, 'restore');
    }
    return { ok: true, restored, preserved };
  }
  clear() {
    this.tokens.clear();
  }
  stable(candidate = this.read(), changed: string[] = []) {
    const result = clone(candidate);
    for (const token of [...this.tokens.values()].reverse())
      for (const key of token.fields) {
        if (!changed.includes(key) && this.versions[key] === token.versions[key])
          result[key] = clone(token.before[key]);
      }
    return result;
  }
}
