import { HEAD_START, BODY_START, END_MARKER } from './dialogue-packet';
import { DialoguePrefix } from './dialogue-stream';
import { outputMode } from './model-providers';
import { continuations, planInstruction, sceneCue } from './dialogue-plan';

type Fields = Record<string, unknown>;
const intents = ['respond', 'share', 'tease', 'care', 'explain', 'ask', 'accept', 'decline', 'defer'];
const actions = ['none', 'hug'];
const changes = ['outfit', 'pose', 'substate'];
const desktopChanges = [...changes, 'wear', 'location', 'surface', 'arousal', 'opening', 'control'];
const object = (properties: Fields, required = Object.keys(properties)) => ({type:'object', properties, required, additionalProperties: false});
const choice = (values: string[]) => ({type: 'string', enum: values});
const invalid = (): never => { throw Error('模型返回的台词或动作格式无效，请重新发送'); };
function fields(value: unknown, allowed: string[], required = allowed): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !allowed.includes(k)) || required.some(k => !Object.hasOwn(value, k))) invalid();
  return value as Fields;
}

export function structuredDialogue(mode: ReturnType<typeof outputMode>, moods: {id:string}[], appearance: boolean,
  marks: string[], single = false, choices: string[] = [], actionsAvailable: readonly string[] = []) {
  const ids = moods.length ? moods.map(row => row.id) : ['neutral'];
  const segment = object({ mood: choice(ids), action: {type:'integer'}, text: {type:'string'} });
  const scene = {
    ...(marks.length ? { sceneMark: choice(['', ...marks]) } : {}),
    ...(actionsAvailable.length ? { sceneAction: choice(['none', ...actionsAvailable]) } : {}),
    ...(choices.length ? { sceneChange: choice(['', ...choices]) } : {}),
  };
  const beat = object({
    kind: choice(['message','action','pause']), text: {type:'string'}, pauseMs: {type:'integer'},
    typingMs: {type:'integer'}, interruptible: {type:'boolean'}, ...scene,
  });
  const plan = object({ version: {type:'integer'}, continuation: choice([...continuations]), beats: {type:'array', items:beat} });
  const targets = single ? changes : desktopChanges;
  const step = object(Object.fromEntries(targets.map(key => [key, {type:'string'}])));
  const properties = {
    intent: choice(intents), happiness: {type:'integer'}, desktopAction: choice(actions),
    ...(appearance ? {appearance: {type:'array',items:step}} : {}),
    ...scene,
    segments: {type:'array', items:segment},
    plan,
  };
  const schema = object(properties);
  const required = ['intent','happiness','desktopAction','segments', ...(appearance ? ['appearance'] : [])];
  const format = mode === 'prompt' ? undefined : mode === 'object' ? {type:'json_object'} : {
    type:'json_schema', json_schema:{name:'desket_dialogue', ...(mode === 'strict' ? {strict:true} : {}), schema},
  };
  const emptyScene = Object.fromEntries(Object.keys(scene).map(key => [key, key === 'sceneAction' ? 'none' : '']));
  const example = {
    intent:'respond', happiness:1, desktopAction:'none', ...(appearance ? {appearance:[]} : {}), ...emptyScene,
    segments:[{mood:ids[0],action:-1,text:'我在。'}],
    plan:{version:1,continuation:'await-user',beats:[{kind:'message',text:'我在。',pauseMs:0,typingMs:0,interruptible:true,...emptyScene}]},
  };
  const instruction = [
    '只输出一个 JSON 对象，按示例顺序填写所有字段。台词分段，text 只写角色说的话，不写控制标记。', JSON.stringify(example),
    'intent 取值 ' + intents.join('/') + '，happiness 为 0 到 3 的整数，desktopAction 只能是 none 或 hug。',
    '每段先填 mood 和 action，action 为 -1 表示无动作，非负数表示在本段开头完成的 appearance 数组下标。表情表：' + JSON.stringify(moods),
    appearance ? '仅接受明确的外观请求时填 intent=accept 并按顺序填写 appearance 数组，最多' + (single ? 1 : 16) + '项，保持时填 []。每项所有字段均为字符串，未变字段填空字符串：' + JSON.stringify(targets) : '',
    planInstruction,
  ].filter(Boolean).join('\n');
  // Decode via the existing internal presentation path. A provider never needs to emit sentinels.
  function decode(text:string) {
    const parser = new DialoguePrefix();
    parser.push(text);
    const row = fields(parser.finish(),Object.keys(properties),required);
    if (!intents.includes(row.intent as string) || !actions.includes(row.desktopAction as string) ||
        ![0,1,2,3].includes(row.happiness as number)) invalid();
    const { segments, plan: rawPlan, ...head } = row;
    const cue = sceneCue(row, {marks, choices, actions: actionsAvailable});
    for (const key of Object.keys(scene)) delete head[key];
    Object.assign(head, cue);
    let count = 0;
    if (appearance) {
      if (!Array.isArray(head.appearance)) return invalid();
      count = head.appearance.length;
      if (count > (single ? 1 : 16) || (count && row.intent !== 'accept')) invalid();
      const metadata = {signal:'neutral', basis:'instruction', timing:'after-action'};
      const steps = head.appearance.map(part => {
        const data = fields(part,targets);
        for (const value of Object.values(data)) if (typeof value !== 'string' || value.length > 200) invalid();
        const active = Object.entries(data).filter(([,value]) => value);
        if (!active.length) invalid();
        return {...metadata,...Object.fromEntries(active)};
      });
      head.appearance = count > 1 ? {...metadata,steps} : steps[0] ?? null;
    }
    let last = -1;
    const body = (segments as unknown[]).map((part,index) => {
      const item = fields(part,segment.required);
      const mood = item.mood as string;
      const action = item.action as number;
      if (!ids.includes(mood) || !/^[a-zA-Z0-9_-]{1,32}$/.test(mood) ||
          !Number.isInteger(action) || action < -1 || action >= count || /<<<DESKET:|\[(?:m|a):/.test(String(item.text))) invalid();
      if (!index) head.mood = mood;
      if (action !== -1) {
        if (action <= last) invalid();
        last = action;
      }
      return '[m:'+mood+']'+(action !== -1 ? '[a:'+action+']' : '')+item.text;
    }).join('');
    if (/<<<DESKET:/.test(JSON.stringify(head))) invalid();
    return {head,plan:rawPlan,content:HEAD_START+JSON.stringify(head)+BODY_START+body+END_MARKER};
  }
  return {format,instruction,decode};
}
