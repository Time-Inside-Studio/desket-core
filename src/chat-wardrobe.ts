export type WardrobeSelection = { kind: 'outfit'; outfit: string; name: string } | { kind: 'unknown' | 'multiple' };
type Names = Record<string, string>;
const characterId = 'example-work.bunji';
const aliases: Record<string, string[]> = {
  work: ['工服', '工作衣'],
  casual: ['便服', '休闲服', '休闲装'],
  suit: ['正装', '西服'],
  shirt: ['衬衣'],
  swim: ['泳衣'],
};
const indirect = /明天|以后|下次|昨天|刚才|如果|假如|要是|曾经|等有空|[“”「」『』"‘’]/u;
const cancellation = /^(?:现在)?(?:取消|算了|还是算了|先不换|保持现在|保持原样)/u;
const verb = '换成|换上|换回|换到|换件|换一件|改穿|穿上|穿回|试穿|换';
const command = new RegExp(
  String.raw`^(?:(?:示例角色(?:先生|师傅)?|我希望|我想让|希望|想请|麻烦|拜托|请问|请|能不能|可不可以|可以|愿不愿意|你|现在|先|然后|改为|再|就)\s*)*(?:${verb})\s*@?\s*([^@＠]+)$`,
  'u',
);
const suffix = /\s*(?:可以吗|好不好|好吗|行吗|吧|呀|啊|呢|吗)$/u;
const split = /[，,：:。！？!?；;\n]/u;

function outfits(rules?: { outfitNames?: Names; restrictedOutfits?: string[] }) {
  return Object.fromEntries(
    Object.entries(rules?.outfitNames || {}).filter(([id]) => !rules?.restrictedOutfits?.includes(id)),
  );
}
function mentions(input: unknown, names?: Names | null) {
  if (!names) return false;
  const text = String(input || '').normalize('NFKC');
  return Object.entries(names).some(([id, name]) =>
    [name, ...(aliases[id] || [])].some((label) => text.includes(label)),
  );
}
function interpret(input: unknown, names?: Names | null): WardrobeSelection | null {
  const text = String(input || '')
    .normalize('NFKC')
    .trim();
  if (!text || !names || indirect.test(text)) return null;
  const clauses = text.split(split).map((part) => part.trim());
  if (clauses.some((part) => cancellation.test(part))) return null;
  const changes = clauses.flatMap<WardrobeSelection>((part, index) => {
    const match = part.match(command);
    if (!match) return [];
    const name = match[1].trim().replace(suffix, '').trim();
    const found = Object.entries(names).find(([id, label]) => label === name || aliases[id]?.includes(name));
    if (found) {
      if (
        clauses
          .slice(index + 1)
          .some(
            (next) =>
              /^(?:还是|先)?(?:不要|别|不想|不用|不需要|不许)/u.test(next) && mentions(next, { [found[0]]: found[1] }),
          )
      )
        return [];
      return [{ kind: 'outfit', outfit: found[0], name: found[1] }];
    }
    return part.includes('@') ? [{ kind: 'unknown' }] : [];
  });
  if (changes.length > 1) return { kind: 'multiple' };
  return changes[0] || null;
}
function matchesOption(id: string, name: string, query: string, translated?: string) {
  return [name, ...(aliases[id] || []), ...(translated === undefined ? [] : [translated])].some((label) =>
    label.toLowerCase().includes(query.toLowerCase()),
  );
}
function insertionFor(prefix: string) {
  return new RegExp('(?:' + verb + ')\\s*$', 'u').test(prefix)
    ? ''
    : prefix.trim() && !/[，,。！？!?；;\n]\s*$/u.test(prefix)
      ? '，换上'
      : '换上';
}
export { characterId, outfits, mentions, interpret, matchesOption, insertionFor };
