import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';

test('the portable entry runs in a bare QuickJS context with a native playback sink', async () => {
  const build = await Bun.build({ entrypoints: [resolve(import.meta.dirname, '../src/embedded.ts')], target: 'browser', format: 'iife' });
  expect(build.success).toBe(true);
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  const context = engine.newContext();
  try {
    const source = await build.outputs[0].text();
    expect(source).not.toMatch(/\b(?:import|require)\s*\(/);
    const result = context.unwrapResult(context.evalCode(`${source}
      const { createSessionRules, createPresentationStream, parseRpcPacket } = DesketCore;
      const session = createSessionRules({ now: () => 23, newId: () => 'abc' }).create(1);
      const messages = [];
      const send = createPresentationStream(session.id, message => messages.push(message));
      send({ kind: 'activity', payload: { active: true } });
      const ir = DesketCore.compilePresentationIR({ width: 2, height: 2, contentTop: 0, anchors: {},
        pose: 'idle', outfit: 'coat', substate: 'original', allowRestricted: false, assetRevision: 0 }, {
        idle: { eyes: 'open', mouth: 'smile' }, emotions: [], blink: false, gaze: false, allowed: () => true,
        layers: () => [{ assetId: 'coat', x: 0, y: 0, opacity: 1, dynamic: false }],
      });
      send({ kind: 'describe', payload: ir });
      send({ kind: 'plan', payload: DesketCore.compilePresentationPlan(2, { sleeping: false, energy: 100 }) });
      const url = 'https://raw.githubusercontent.com/example/repo/main/registry.json';
      const sources = DesketCore.githubDistribution.sources(url);
      [session.updatedAt, parseRpcPacket({id: 1, result: true}).result, messages[0].generation,
       messages.length, messages[1].payload.assets[0], messages[2].payload.baseSeq,
       typeof DesketCore.evaluateFrame, typeof process, typeof Bun,
       sources[0] === url && sources[1] === DesketCore.githubDistribution.proxyPrefixes[0] + url];
    `, 'desket-core.js', { type: 'global' }));
    try {
      expect(context.dump(result)).toEqual([23, true, 'abc', 3, 'coat', 2, 'undefined', 'undefined', 'undefined', true]);
    } finally {
      result.dispose();
    }
    const startup = context.unwrapResult(context.evalCode(`
      const steps = [];
      let timers = 0;
      const core = DesketCore.createCoreRuntime({
        registry: DesketCore.createRuntimeRegistry(),
        binding: {
          pack: { characterId: 'role', packageVersion: '1' },
          profile: { characterId: 'role', profileId: 'profile' },
          instance: { characterId: 'role', packageVersion: '1', profileId: 'profile', instanceId: 'instance' },
        },
        platform: {
          now: () => 23, newId: () => 'message', monotonicMs: () => 5,
          schedule() { timers++; return () => { timers--; }; },
        },
        create(scope) {
          scope.own(() => steps.push('release'));
          return {
            start() { scope.platform.schedule(100, () => steps.push('timer')); steps.push('start'); },
            activity(paused, now) { steps.push(paused ? 'pause' : now); },
            save({commit}) { commit(() => steps.push('save')); },
          };
        },
      });
      core.ready.then(async () => {
        await core.activity('background', true);
        await core.activity('background', false);
        steps.push((await core.close()).phase);
      });
    `));
    startup.dispose();
    context.unwrapResult(context.runtime.executePendingJobs());
    const finished = context.unwrapResult(context.evalCode('[steps, timers, core.view().writable, typeof AbortController, typeof setTimeout]'));
    try {
      expect(context.dump(finished)).toEqual([['start', 'pause', 23, 'save', 'release', 'stopped'], 0, false, 'undefined', 'undefined']);
    } finally {
      finished.dispose();
    }
    const dialogue = context.unwrapResult(context.evalCode(`
      const services = {
        canon: { companionStory: () => ({}), annotateLocal: line => line },
        daily: { cooldowns: {} },
        dialogue: { action: (state, key) => ({ text: key }) },
      };
      const roles = DesketCore.createRoleState({
        characterId: 'example.role', adapter: 'layered-v1', persona: { defaultPersona: '测试' },
        now: () => 1000, service: key => services[key], expressions: {},
        art: { poses: { standing: { bodies: { coat: true } } } },
        appearance: { defaults: { outfit: 'coat', pose: 'standing' }, outfitNames: { coat: '外套' },
          poseNames: { standing: '站立' }, headNames: {}, waistNames: {}, restricted: () => false },
      });
      const state = roles.startSession(roles.normalize({ hunger: 50, settings: { autoSleep: false } }));
      const action = roles.interact(state, 'feed');
      const transcript = [], drafts = [];
      const store = { active: () => ({ id: 'default' }), append: (id, rows) => transcript.push(...rows) };
      const question = DesketCore.admitDialogue('早上好', { name: '角色' });
      let complete, sessionIndex = 0;
      const mood = { instruction: () => '', table: () => [{ id: 'happy' }], structuredInstruction: 'JSON',
        span: (start, end, emotion) => ({ start, end, emotion }) };
      const decoder = DesketCore.createDialogueDecoder({ boundaries: () => new Set([0,1,2]), maxText: 2000,
        diagnostic: () => ({}), validateDialogue() {} });
      DesketCore.runDialogue(question.input, { channel: 'pocket' }, {
        now: () => 1000, newId: () => 'message-' + sessionIndex++, signal: DesketCore.createRuntimeCancellation().signal,
        current: () => true, sessions: () => store, history: () => state.history,
        pending(draft) { if (draft?.draft) drafts.push(draft.draft); },
        config: () => ({ model: 'example', frontendRouting: { streaming: true } }),
        generate: request => DesketCore.generateDialogue({ config: request.config, text: request.input.text,
          stats: state, structured: true, onDelta: request.onDelta, onResult: request.onResult }, {
          now: () => 1000, mood, adapter: 'layered-v1', note() {},
          persona: { roleInstruction: '角色', evidenceInstruction: '', responseInstruction: '' },
          canon: { normalizeContext: input => input, buildContext: () => ({ summary: '', evidence: '' }),
            validateResponse: () => ({ ok: true, reason: 'ok' }) },
          async request(body, delta) {
            if (!body.messages.some(row => row.role === 'user' && row.content === '早上好')) throw Error('prompt');
            const content = JSON.stringify({ segments: [{ text: '你好', emotion: 'happy' }] });
            delta(content);
            return { choices: [{ message: { content }, finish_reason: 'stop' }] };
          },
          decode: (content, onFullText) => decoder(content, { mood, onFullText }),
        }),
        validatePresentation() {}, publish(user, assistant, history) { state.history = history; },
      }).then(result => { complete = result; });
    `));
    dialogue.dispose();
    context.unwrapResult(context.runtime.executePendingJobs());
    const turn = context.unwrapResult(context.evalCode(`[
      state.hunger, action.animation, complete?.ok, drafts, transcript.map(row => row.text),
      transcript[1]?.presentation[0].emotion, state.history.map(row => row.content), typeof structuredClone
    ]`));
    try {
      expect(context.dump(turn)).toEqual([70, 'eat', true, ['你好'], ['早上好', '你好'], 'happy', ['早上好', '你好'], 'undefined']);
    } finally {
      turn.dispose();
    }
    const decision = context.unwrapResult(context.evalCode(`
      const documents = {
        profile: {identity:{name:'阿澄',summary:'工匠'},styleRules:[],worldview:[]},
        dialogue: {lines:[]}, relationship:{groups:[],branch:'none',instruction:'日常',interactionInstruction:''},
        canonRules: {sceneTerms:{},outfitScene:{},gates:{},groupGates:{}}, facts:{facts:[]},
        behavior: {actions:{hello:['早安']},contexts:{},touch:{}}, persona:{}, appearanceRules:{defaults:{outfit:'work',pose:'standing'}},
        interactionRules:{labels:{crown:'头顶'},fallbackParts:{standing:'crown'}},
      };
      const dialogueRole = DesketCore.createRoleDialogue({
        manifest:{identity:{actor:'sample'},runtime:{adapter:'layered-v1'}},
        platform:{readResource:key=>documents[key]}, hash:()=> 'revision',
        boundaries:text=>new Set(Array.from({length:text.length+1},(_,index)=>index)),
      });
      const data = DesketCore.companionStore.defaults();
      data.routes.presentation.enabled=true;
      const ports = {hash:text=>text,randomId:()=> 'memory',byteLength:text=>text.length};
      DesketCore.companionStore.putMemory(data,{text:'我喜欢咖啡'},ports,23);
      DesketCore.companionStore.putMemory(data,{text:'我爱喝拿铁'},ports,24);
      const proactive = DesketCore.proactive.createProactiveRuntime({createId:()=> 'owner',clock:()=>25,
        createController:DesketCore.createRuntimeCancellation,combineSignals:first=>first});
      const owner = {store:{data},mood:dialogueRole.mood,stopped:false,presentationEpoch:0,
        proactiveService:()=>proactive,appearanceRequests:new DesketCore.AppearanceRequests(),
        expressionLabels:()=>({}),logger:{note(){}},job:(_,run)=>run(DesketCore.createRuntimeCancellation().signal)};
      const service = DesketCore.createDialogueTurn({now:()=>25,combine:first=>first,
        plan:async()=>({expressions:['neutral'],intent:'accept',interest:'topic',engagement:'normal'})});
      owner.planTurn=service.planTurn;
      let decisionResult;
      service.generateScopedTurn.call(owner,{text:'换上工作服',appearanceContext:{automatic:true,wardrobeOutfits:{work:'工作服'}},
        prepareAppearance:action=>action && ({id:'change',settings:{outfit:action.outfit,pose:'standing'},timing:action.timing}),
        preflightAppearance:async()=>true},async()=>({text:'换好了。',appearanceOffset:2}))
        .then(result=>{decisionResult=[result.text,result.appearanceEvent?.settings.outfit,result.appearanceEvent?.offset,
          data.memories.length,data.memories[0].mentions,proactive.status(owner).reason,
          DesketCore.importantEvents.parse('2026-12-17T08:00')===Date.UTC(2026,11,17),
          dialogueRole.dialogue.action({settings:{}},'hello').text,dialogueRole.composition.appearance({}).outfit,
          dialogueRole.interaction.partAt(5,5,{x:0,y:0,width:10,height:10})];},error=>{decisionResult=String(error);});
    `));
    decision.dispose();
    context.unwrapResult(context.runtime.executePendingJobs());
    const decisionResult = context.unwrapResult(context.evalCode('decisionResult'));
    try {
      expect(context.dump(decisionResult)).toEqual(['换好了。', 'work', 2, 2, 0, '自动关心未开启', true, '早安', 'work', 'crown']);
    } finally {
      decisionResult.dispose();
    }
    const appearance = context.unwrapResult(context.evalCode(`
      (() => {
        const appearanceRules = {
          defaults: {pose:'standing',outfit:'base'},poseNames:{standing:'站立'},
          outfitNames:{base:'常服',work:'工作服'},headNames:{none:'无'},waistNames:{none:'无'},
        };
        const art = { poses: { standing: { bodies: {base:{default:'base'},work:{default:'work'}} } },
          assets: {base:{file:'base.png'},work:{file:'work.png'}} };
        const resources = { appearanceRules, appearance:{composition:art}, profile:documents.profile };
        const composition = DesketCore.createAppearanceSelection(appearanceRules);
        const state = DesketCore.createRoleSettings({appearance:composition,art,expressions:DesketCore.expression.names,adapter:'layered-v1'});
        const presets = {entries:{},substates:{}};
        const assets = Object.keys(art.assets).map(id=>({id,source:art.assets[id].file,category:'body'}));
        const available = new Set(['base.png','work.png']);
        const pack = {
          manifest:{name:'阿澄',characterId:'test.sample',runtime:{adapter:'layered-v1'}},
          read:key=>resources[key],catalog:()=>({assets}),
          file:name=>{if(!available.has(name))throw Error('missing');return name;},
        };
        const substates = DesketCore.createSubstateCatalog({manifest:resources.appearance,profile:resources.profile,
          assets,composition,fileExists:file=>available.has(file)});
        const service = DesketCore.createCharacterState({pack,state,composition,substates,presets,nextId:()=> 'session'});
        const session = new service.CharacterSession(state.defaultSettings(),'home');
        const first = session.prepareManual('old',{outfit:'work'},presets);
        const event = session.prepareManual('new',{outfit:'work'},presets);
        const stale = session.commit(first.id,first.revision);
        available.delete('work.png');
        const missing = session.validatePlan([event],presets);
        available.add('work.png');
        const ready = session.validatePlan([event],presets);
        const before = session.settings.outfit;
        const committed = session.commit(event.id,event.revision);
        const duplicate = session.commit(event.id,event.revision);
        composition.dispose();
        return [stale,missing,ready,before,committed,session.settings.outfit,duplicate,session.revision];
      })()
    `));
    try {
      expect(context.dump(appearance)).toEqual([false,false,true,'base',true,'work',false,1]);
    } finally {
      appearance.dispose();
    }
  } finally {
    context.dispose();
  }
});
