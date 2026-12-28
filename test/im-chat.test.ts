import { expect, test } from 'bun:test';
import { outgoingMessage, pendingMessage, deliveryWait, groupDelivery, groupRoundPrompt, groupWindow, mergeGroupRecords } from '../src/index';

const participants = [{characterId:'a', name:'甲'}, {characterId:'b', name:'乙'}];
const user = { id:'u', name:'你', speaker:'user', text:'@乙 明天再走吧' };
const record = { topic:'出行', participants, lines:[user] };

test('only the latest accepted user message can be retried, preserving actions and story scope', () => {
  let count = 0;
  const host = { now: () => 10, newId: () => String(++count) };
  const first = outgoingMessage('等等',host,'pocket');
  const second = outgoingMessage({dialogue:'慢点', action:'挥手'},host,'pocket',{storyKey:'dock',storyLabel:'码头'});
  expect(pendingMessage([first,second],first.id)).toBeUndefined();
  expect(pendingMessage([first,second],second.id)).toBeUndefined();
  expect(pendingMessage([first,second],second.id,'dock')?.input.action).toBe('挥手');
  expect(deliveryWait({before:[{pauseMs:120}],typingMs:500})).toBe(620);
});

test('mentions and reply references use actual participants and sent history', () => {
  const prompt = groupRoundPrompt(record,participants.map(speaker=>({speaker})));
  expect(JSON.parse(prompt[1].content).mentioned).toEqual(['b']);
  const plan = groupDelivery(record,{ beats:[{speaker:'b',text:'好',quote:'u',typingMs:300},
    {speaker:'b',text:'明天见'}, {speaker:'a',action:'点头',replyTo:1,mode:'reaction'}] });
  expect(plan.beats.map(row=>row.text)).toEqual(['「你 · @乙 明天再走吧」\n好','明天见','「乙 · 明天见」\n（点头）']);
  expect(plan.beats[0].delayMs).toBe(300);
  expect(plan.beats[2].delayMs).toBeLessThan(plan.beats[1].delayMs);
  expect(groupDelivery(record,'知道啦').beats[0].speaker).toBe('b');
  expect(()=>groupDelivery(record,{beats:[{speaker:'c',text:'hi'}]})).toThrow();
  expect(()=>groupDelivery(record,'{"beats":[')).toThrow();
});

test('silence, bounded initiative and reactivation use the most recent user line', () => {
  const done = {...record, lines:Array(8).fill({speaker:'a',text:'晚安'})};
  expect(groupWindow(done).remaining).toBe(0);
  expect(groupWindow({...done,lines:[...done.lines,user]}).remaining).toBe(8);
  const last = {...done,lines:done.lines.slice(1)};
  const plan = groupDelivery(last,{continue:true,beats:[{speaker:'a',text:'好'},{speaker:'b',text:'嗯'}]});
  expect(plan.beats).toHaveLength(1);
  expect(plan.continue).toBe(false);
  expect(groupDelivery(record, {beats:[],continue:false}).beats).toEqual([]);
  expect(()=>groupDelivery(record, {beats:[],continue:true})).toThrow();
});

test('resumed groups merge concurrent messages without rewriting delivered lines or leaking local fields', () => {
  const base = { ...record, id:'g', status:'completed', started:10, ended:20, candidate:'private',
    participants:participants.map(person=>({...person,version:'1'})), lines:[{...user,time:15,kind:'user'}] };
  const left = {...base,lines:[...base.lines,{...base.lines[0],id:'left',time:21}]};
  const right = {...base,topic:'明天',renamedAt:25,lines:[...base.lines,{...base.lines[0],id:'right',time:21}]};
  const merged = mergeGroupRecords(left,right).record;
  expect(merged).toEqual(mergeGroupRecords(right,left).record);
  expect(merged.lines.map(line=>line.id)).toEqual(['u','left','right']);
  expect(merged.topic).toBe('明天');
  expect(merged).not.toHaveProperty('candidate');
  expect(mergeGroupRecords(merged,left).changed).toBe(false);
  expect(()=>mergeGroupRecords(left,{...base,lines:[{...base.lines[0],text:'改写'}]})).toThrow();
  expect(()=>mergeGroupRecords(left,{...base,status:'active'})).toThrow();
});

test('a delayed follow-up keeps mentions across rapid corrections and remains bounded',()=>{
  const latest = {...record,lines:[user,{...user,id:'u2',text:'改成下周'}]};
  expect(groupWindow(latest).mentioned).toEqual(['b']);
  const plan = groupDelivery(latest,{beats:[{speaker:'b',text:'我去看看'}],continue:true,followUpMs:90000});
  expect(plan.followUpMs).toBe(30000);
  expect(groupWindow({...record,lines:[{...user,text:'「你 · @乙」\n后来呢'}]}).mentioned).toEqual([]);
});


test('local speeds adjust both collection and individual bubbles', async () => {
  const { collectDelay, replyDelay, replySpeed } = await import('../src/im-chat');
  expect(replySpeed('other')).toBe('slow');
  expect(replySpeed('normal')).toBe('slow');
  expect(['fast', 'normal', 'slow'].map(collectDelay)).toEqual([0, 420, 420]);
  expect(['fast', 'normal', 'slow'].map(s => replyDelay(650, s))).toEqual([0, 650, 650]);
  expect(replyDelay(0, 'slow', '你好', true)).toBe(990);
  expect(replyDelay(8000, 'fast', '你好', true)).toBe(0);
  expect(replyDelay(20000, 'slow')).toBeGreaterThanOrEqual(20000);
});

test('only consecutive sends in the same scope can consume a draft once', async () => {
  const { UnsentReply } = await import('../src/im-chat');
  const draft = new UnsentReply();
  const rows = [{ spokenText: '明天见', private: 'not for prompts' }];
  draft.stage('a','old',rows);
  draft.accept('a','old','u1');
  draft.accept('a','u1','u2');
  expect(draft.take('a','u2')).toEqual(['明天见']);
  expect(draft.take('a','u2')).toBeUndefined();
  draft.stage('a','old',rows);
  draft.accept('b','old','u');
  expect(draft.take('b','u')).toBeUndefined();
  draft.stage('a','old',rows);
  draft.accept('a','different','u');
  expect(draft.take('a','u')).toBeUndefined();
});

test('group drafts are separated from history and restricted to participant and text', () => {
  const prompt = groupRoundPrompt(record, participants.map(speaker => ({speaker})), '', [
    {speaker:'a', text:'等我一下', private:'omit'}, {speaker:'other', text:'omit'}]);
  const context = JSON.parse(prompt[1].content);
  expect(context.unsent).toEqual([{speaker:'a',text:'等我一下'}]);
  expect(context.recent).toHaveLength(1);
  expect(JSON.stringify(context)).not.toContain('omit');
});
