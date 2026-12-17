export function isWireName(value: unknown): value is string {
  if (typeof value !== 'string' || !value.length || value.length > 128) return false;
  if (value.length <= 42) return true;
  let bytes = 0;
  for (const character of value) {
    const code = character.charCodeAt(0);
    bytes += character.length === 2 ? 4 : code < 128 ? 1 : code < 2048 ? 2 : 3;
  }
  return bytes <= 128;
}
