export function copy<Value>(value: Value, seen = new Map<object, unknown>()): Value {
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value) as Value;
  if (value instanceof Date) return new Date(value.getTime()) as Value;
  if (value instanceof RegExp) return new RegExp(value.source, value.flags) as Value;
  if (value instanceof Map) {
    const result = new Map();
    seen.set(value, result);
    for (const [key, item] of value) result.set(copy(key, seen), copy(item, seen));
    return result as Value;
  }
  if (value instanceof Set) {
    const result = new Set();
    seen.set(value, result);
    for (const item of value) result.add(copy(item, seen));
    return result as Value;
  }
  const result = Array.isArray(value) ? value.slice() : {};
  seen.set(value, result);
  for (const [key, item] of Object.entries(value)) {
    Object.defineProperty(result, key, { value: copy(item, seen), writable: true, enumerable: true, configurable: true });
  }
  return result as Value;
}
