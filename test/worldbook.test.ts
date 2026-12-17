import { expect, test } from 'bun:test';
import { empty, select, validate } from '../src/worldbook';

const entry={id:'harbor',title:'  港口 ',content:' 工作地点 ',keywords:[' 港口 ','港口'],enabled:true,always:false,priority:2,timeline:{from:2,until:6,spoiler:true}};

test('validates, normalizes and rebinds personal worldbooks',()=>{
  const book={...empty('role.one'),entries:[entry]};
  expect(validate(book).entries[0]).toEqual({...entry,title:'港口',content:'工作地点',keywords:['港口']});
  expect(()=>validate(book,'role.two')).toThrow('世界书属于其他角色');
  expect(validate(book,'role.two',{rebind:true}).characterId).toBe('role.two');
  expect(()=>validate({...book,entries:[entry,entry]})).toThrow('条目标识无效或重复');
  expect(()=>validate({...book,entries:[{...entry,keywords:[]}]})).toThrow();
});

test('selects in priority order and observes timeline and budget',()=>{
  const book={...empty('role.one'),entries:[entry,{...entry,id:'always',title:'常驻',keywords:[],always:true,priority:10,timeline:undefined}]};
  const selected=select(book,'港口',{timelineOrder:2});
  expect(selected.entries.map(row=>row.reason)).toEqual(['keyword','always']);
  expect(selected.text.indexOf('常驻')).toBeLessThan(selected.text.indexOf('港口'));
  expect(select(book,'港口',{timelineOrder:6}).entries[0].reason).toBe('timeline');
  expect(select(book,'港口',{spoilers:false}).entries[0].reason).toBe('timeline');
  expect(select({...book,budget:200,entries:[{...entry,content:'字'.repeat(500),always:true}]},'').entries[0].reason).toBe('budget');
  expect(select(null)).toEqual({text:'',used:0,budget:0,entries:[]});
});
