import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { createModel } from '../src/collection-worldbook-model';

const model=createModel({hash:value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex'),byteLength:value=>Buffer.byteLength(value),randomUUID:()=> 'receipt'});
const document={collectionId:'sample.series',sources:{source:{title:'来源',text:'出处'}},entries:[{id:'place',title:'港口',content:'靠海的港口',keywords:['港口'],sourceIds:['source']},{id:'secret',title:'秘密',content:'剧透内容',spoiler:true,sourceIds:[]}]};

test('validates package evidence and isolates its sources',()=>{
 const {base,sources}=model.packageBase('sample.series','样例作品',document);
 expect(base.entries[0].eligibility).toBe('reviewed');
 expect(base.entries[0].sourceCount).toBe(1);
 sources.source.title='修改';
 expect(document.sources.source.title).toBe('来源');
 expect(()=>model.packageBase('sample.series','样例作品',{...document,entries:[{...document.entries[0],sourceIds:['missing']}]})).toThrow('条目来源无效');
 expect(()=>model.packageBase('sample.series','样例作品',{...document,entries:[{...document.entries[0],id:'local-taken'}]})).toThrow('本地命名空间');
});

test('exports and imports checked workspaces and creates immutable previews',()=>{
 const {base}=model.packageBase('sample.series','样例作品',document),work=model.empty(base);
 const backup=model.exportWorkspace(work,base.groupId);
 expect(model.importWorkspace(JSON.stringify(backup),base.groupId)).toEqual(work);
 expect(()=>model.importWorkspace(JSON.stringify({...backup,sha256:'bad'}),base.groupId)).toThrow('导入校验不符');
 const view=model.publicView(base,work);
 expect(view.rows.map(row=>row.id)).toEqual(['place']);
 expect(view.hidden).toBe(1);
 expect(view.rows[0]).not.toHaveProperty('sourceIds');
 const receipt=model.preview(base,work,{characterId:'role',text:'港口'});
 expect(receipt.snapshotId).toBe('receipt');
 expect(receipt.text).toContain('靠海的港口');
 expect(Object.isFrozen(receipt.rows[0])).toBe(true);
 expect(receipt.rows[0]).not.toHaveProperty('content');
 expect(model.preview(base,work,{characterId:'role',text:'港口',member:false}).rows[0].reason).toBe('other-group');
});

test('rejects duplicate edits and enforces the injected byte limit',()=>{
 const {base}=model.packageBase('sample.series','样例作品',document),work=model.empty(base);
 const changed=model.mutate(base,work,'toggle',{id:'place',disabled:true});
 expect(model.effective(base,changed).find(row=>row.id==='place')?.disabled).toBe(true);
 expect(()=>model.validate({...changed,overrides:[...changed.overrides,...changed.overrides]},base.groupId)).toThrow('条目标识重复');
 const limited=createModel({hash:model.hash,byteLength:()=>model.MAX_BYTES+1,randomUUID:()=> 'receipt'});
 expect(()=>limited.validate(work,base.groupId)).toThrow('超过1 MB');
});

test('collection queries keep personal entries inside the same timeline and spoiler limits',()=>{
 const {base}=model.packageBase('sample.series','样例作品',document);
 const snapshot={base,workspace:model.empty(base),member:true,revision:'1'};
 const entry={id:'place',title:'约定',content:'灯塔相见',keywords:['灯塔'],always:false,enabled:true,priority:0,timeline:{from:2,until:4}};
 const personal={format:'character-worldbook',version:1,enabled:true,budget:2400,characterId:'sample',entries:[entry]};
 for(const order of [1,4]) expect(model.select(snapshot,personal,'灯塔',false,order).text).not.toContain('灯塔相见');
 expect(model.select(snapshot,personal,'灯塔',false,2).text).toContain('灯塔相见');
});
