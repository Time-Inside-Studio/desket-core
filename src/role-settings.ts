import { copy } from './snapshot-value';

type RoleSettings = {
  height: number; cursorScale: number; outfit: string; pose: string; mode: string;
  outfitSubstates: Record<string, Record<string, string>>; expression: string;
  expressionEyes: string; expressionMouth: string; expressionBlush: boolean;
  helmet: boolean; headwear: string; waist: string; shoes: boolean; adultMode: boolean;
  adultAuto: boolean; alwaysOnTop: boolean; walking: boolean; autoSleep: boolean;
  sleepStart: number; sleepEnd: number; lockPosition: boolean; lockSize: boolean;
  focusMode: boolean; clickThrough: boolean; toolbarAutoHide: boolean; startPanel: boolean;
  sceneSound: boolean; voiceSound: boolean; voiceVolume: number; behaviorMode: string;
  careMode: string; displayId: string; activityArea: string; edgePeekMode: string;
  performanceMode: string; proactive: boolean; sceneAutoBody: boolean;
  pantsReturn?: {outfit: string; substate: string; pose: string} | null;
  [key: string]: unknown;
};

type Appearance = {
  defaults: {outfit: string; pose: string; headwear?: string; waist?: string};
  outfitNames: Record<string, unknown>; poseNames: Record<string, unknown>;
  headNames: Record<string, unknown>; waistNames: Record<string, unknown>;
  restricted: (settings: RoleSettings) => boolean;
};
type Art = {poses: Record<string, {bodies: Record<string, unknown>; expressionEyes?: object; expressionMouths?: object}>};

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function createRoleSettings({appearance,art,expressions,reset}: {appearance: Appearance; art: Art; expressions: Record<string, unknown>; reset?: boolean}) {
  const clamp=(value: unknown,low: number,high: number)=>Math.min(high,Math.max(low,Number(value)||0));
  function defaultSettings(): RoleSettings {return { height: 390, cursorScale:100, outfit: appearance.defaults.outfit, pose: appearance.defaults.pose, mode: 'original', outfitSubstates:{},expression:'auto',expressionEyes:'',expressionMouth:'',expressionBlush:false,
    helmet: appearance.defaults.headwear==='helmet', headwear:appearance.defaults.headwear||'none', waist:appearance.defaults.waist||'none', shoes:false, adultMode: false, adultAuto: false, alwaysOnTop: true, walking: false, autoSleep: true, sleepStart: 0, sleepEnd: 7,
    lockPosition:false,lockSize:false,focusMode:false,clickThrough:false,toolbarAutoHide:true,startPanel:false,sceneSound:false,voiceSound:true,voiceVolume:45,
    behaviorMode:'fixed',careMode:'light',displayId:'auto',activityArea:'screen',edgePeekMode:'horizontal',performanceMode:'balanced',proactive:true,sceneAutoBody:true };}
  function validateSettings(patch: unknown, current: RoleSettings = defaultSettings()): RoleSettings {
    const settings=copy(current); settings.mode='original'; settings.adultAuto=false;
    if(!patch||typeof patch!=='object')return settings;
    const input=fields(patch);
    const validSubstate=(id: unknown): id is string=>id==='default'||id==='original'||typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
    settings.outfitSubstates={};
    for(const outfit of Object.keys(appearance.outfitNames)){
      const choices: Record<string,string>={};
      for(const map of [current.outfitSubstates,input.outfitSubstates]){
        const value=fields(map)[outfit];
        for(const pose of Object.keys(appearance.poseNames)){
          if(!art.poses[pose]?.bodies[outfit])continue;
          const id=typeof value==='string'?value:fields(value)[pose];
          if(validSubstate(id))choices[pose]=id;
        }
      }
      if(Object.keys(choices).length)settings.outfitSubstates[outfit]=choices;
    }
    if(Number.isFinite(input.height))settings.height=Math.round(clamp(input.height,220,600));
    if(Number.isFinite(input.cursorScale))settings.cursorScale=Math.round(clamp(input.cursorScale,50,200));
    if(input.edgePeekMode==='horizontal'||input.edgePeekMode==='upward')settings.edgePeekMode=input.edgePeekMode;
    if(typeof input.performanceMode==='string'&&['economy','balanced','smooth'].includes(input.performanceMode))settings.performanceMode=input.performanceMode;
    for(const key of ['helmet','adultMode','alwaysOnTop','walking','autoSleep','lockPosition','lockSize','focusMode','clickThrough','toolbarAutoHide','startPanel','proactive','sceneSound','sceneAutoBody','voiceSound'])if(typeof input[key]==='boolean')settings[key]=input[key];
    if(Number.isFinite(input.voiceVolume))settings.voiceVolume=Math.round(clamp(input.voiceVolume,0,100));
    for(const [key,values] of Object.entries({behaviorMode:['fixed','free'],careMode:['light','standard'],activityArea:['screen','bottom','nearby']}))if(typeof input[key]==='string'&&values.includes(input[key]))settings[key]=input[key];
    if(typeof input.displayId==='string'&&/^(auto|-?\d+)$/.test(input.displayId))settings.displayId=input.displayId;
    if(typeof input.walking==='boolean')settings.behaviorMode=input.walking?'free':'fixed';
    if(input.behaviorMode)settings.walking=settings.behaviorMode==='free';
    for(const key of ['sleepStart','sleepEnd'])if(Number.isFinite(input[key]))settings[key]=Math.floor(clamp(input[key],0,23));
    for(const [key,values] of Object.entries({outfit:Object.keys(appearance.outfitNames),pose:Object.keys(appearance.poseNames),headwear:Object.keys(appearance.headNames),waist:Object.keys(appearance.waistNames)}))if(typeof input[key]==='string'&&values.includes(input[key]))settings[key]=input[key];
    if(typeof input.shoes==='boolean')settings.shoes=input.shoes;
    if(typeof input.expression==='string'&&['auto','custom',...Object.keys(expressions)].includes(input.expression))settings.expression=input.expression;
    for(const [key,map] of [['expressionEyes','expressionEyes'],['expressionMouth','expressionMouths']] as const) {
      const value = input[key];
      if(typeof value==='string'&&(value===''||Object.values(art.poses).some(pose=>Object.hasOwn(pose[map]||{},value))))settings[key]=value;
    }
    if(Object.hasOwn(input,'pantsReturn')) {
      const { outfit, substate, pose } = fields(input.pantsReturn);
      settings.pantsReturn = typeof outfit === 'string' && Object.hasOwn(appearance.outfitNames, outfit) && typeof substate === 'string' && typeof pose === 'string'
        ? { outfit, substate: substate.slice(0, 160), pose } : null;
    }
    if(typeof input.expressionBlush==='boolean')settings.expressionBlush=input.expressionBlush;
    if(!Object.hasOwn(input,'headwear')&&typeof input.helmet==='boolean')settings.headwear=input.helmet?'helmet':'none';
    if(!appearance.outfitNames[settings.outfit])settings.outfit=appearance.defaults.outfit;if(!appearance.poseNames[settings.pose]||!art.poses[settings.pose]?.bodies[settings.outfit])settings.pose=appearance.defaults.pose;
    settings.helmet=settings.headwear==='helmet';
    if(settings.adultMode!==true){settings.adultMode=false;if(appearance.restricted(settings))settings.outfit=appearance.defaults.outfit;}
    if(!art.poses[settings.pose]?.bodies[settings.outfit])settings.pose=Object.keys(art.poses).find(pose=>art.poses[pose].bodies[settings.outfit])||appearance.defaults.pose;
    if(!['auto','custom',...Object.keys(expressions)].includes(settings.expression))settings.expression='auto';
    for(const [key,map] of [['expressionEyes','expressionEyes'],['expressionMouth','expressionMouths']] as const)if(settings[key]&&!Object.values(art.poses).some(pose=>Object.hasOwn(pose[map]||{},settings[key])))settings[key]='';
    return settings;
  }
  function startSession<State extends {settings: RoleSettings}>(state: State): State {
    if(reset===true){
      const outfitSubstates=Object.fromEntries(Object.keys(appearance.outfitNames).map(outfit=>[outfit,Object.fromEntries(Object.entries(art.poses).filter(([,info])=>info.bodies[outfit]).map(([pose])=>[pose,'original']))]));
      state.settings=validateSettings({outfit:appearance.defaults.outfit,mode:'original',outfitSubstates,expression:'auto'},state.settings);
    } else if (state.settings.adultAuto) {
      state.settings = { ...state.settings, adultAuto: false };
    }
    return state;
  }
  return {defaultSettings,validateSettings,startSession};
}

export { createRoleSettings };
export type { RoleSettings };
