function resolve(saved: {ai?: {persona?: unknown}; personaSource?: {characterId?: unknown; value?: unknown}}, characterId: string, persona: {defaultPersona: string; legacyPersona?: string; previousDefaultPersonas?: string[]}){
  const current=persona.defaultPersona.slice(0,3000),value=typeof saved.ai?.persona==='string'?saved.ai.persona.slice(0,3000):null;
  const source=saved.personaSource,tracked=source?.characterId===characterId&&typeof source.value==='string';
  const same=(first: string,second: string)=>first.trim()===second.trim();
  const known=[current,persona.legacyPersona,...(persona.previousDefaultPersonas||[])];
  const follows=value===null||(tracked?same(value,source.value as string):known.some(text=>typeof text==='string'&&same(value,text)));
  return {value:follows?current:value,source:{characterId,value:current}};
}
export { resolve };
