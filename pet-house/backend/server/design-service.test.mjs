import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createDesignService} from './design-service.mjs';
import {migrateDesigns} from './migrate-designs.mjs';
import {createEstateStore} from '../../source-connected/estate-state.mjs';
const sourceRoot=fileURLToPath(new URL('../../source-connected/',import.meta.url));
async function service({full=false,collide=false,extendedCodes=false}={}){const estate=createEstateStore({storageAdapter:null,storageKey:'test-code'}).exportArchive().archive.estate,events=[],inserts=[];const connection={beginTransaction:async()=>events.push('begin'),commit:async()=>events.push('commit'),rollback:async()=>events.push('rollback'),release:()=>events.push('release'),execute:async(sql,values)=>{if(sql.startsWith('SELECT account_key'))return [[{account_key:'test-code'}]];if(sql.includes('WHERE owner_key'))return [[]];if(sql.startsWith('SELECT design_code FROM social_room_designs'))return [full?Array.from({length:10000},(_,i)=>({design_code:String(i).padStart(4,'0')})):[]];if(sql.startsWith('INSERT')){inserts.push(values);if(collide&&values[0]==='0000')throw Object.assign(new Error('collision'),{code:'ER_DUP_ENTRY'});return [{affectedRows:1}];}throw new Error(sql);}};const result=await createDesignService({getConnection:async()=>connection},{repository:{load:async()=>({entries:{}})},validate:()=>({archive:{estate}}),sourceRoot,extendedCodes,chooseCode:()=> '0000'});return {result,events,inserts};}
test('four digit capacity is bounded and never overwrites another room',async()=>{const {result,events,inserts}=await service({full:true});await assert.rejects(result.publish({accountKey:'test-code'},'room-1'),error=>error.code==='DESIGN_CODES_FULL'&&error.status===409);assert.deepEqual(events,['begin','rollback','release']);assert.equal(inserts.length,0);});
test('concurrent code collision retries the next free code without updating another owner',async()=>{const {result,events,inserts}=await service({collide:true});const published=await result.publish({accountKey:'test-code'},'room-1');assert.equal(published.code,'0001');assert.deepEqual(inserts.map(item=>item[0]),['0000','0001']);assert.deepEqual(events,['begin','commit','release']);});
test('an exhausted four digit pool falls back to a long share reference on an upgraded schema',async()=>{
 const {result,inserts}=await service({full:true,extendedCodes:true});
 const published=await result.publish({accountKey:'test-code'},'room-1');
 assert.match(published.code,/^s[0-9a-f]{24}$/);
 assert.equal(inserts.length,1);
});
test('design schema upgrade requires an explicit administrator config before connecting',async()=>{let connected=false;await assert.rejects(migrateDesigns({env:{},connect:async()=>{connected=true;}}),/PET_ROOM_MYSQL_ADMIN_CONFIG/);assert.equal(connected,false);});
