import test from 'node:test';
import assert from 'node:assert/strict';
import {accessLevel} from '../src/access.js';

const snap=value=>({exists:value!==null,data:()=>value});
const db=(ownerUid,viewer)=>({collection:name=>{
 assert.equal(name,'devices');return {doc:id=>{
  assert.equal(id,'BG-1');return {get:async()=>snap({ownerUid}),collection:sub=>{
   assert.equal(sub,'viewers');return {doc:uid=>({get:async()=>snap(uid==='viewer'?viewer:null)})};
  }};
 }};
}});
test('only owner and owner-bound accepted Viewer grant authorize a buoy',async()=>{
 assert.equal(await accessLevel(db('owner',null),{uid:'owner'},'BG-1'),'OWNER');
 assert.equal(await accessLevel(db('owner',{status:'ACTIVE',invitedBy:'owner'}),{uid:'viewer'},'BG-1'),'VIEWER');
 assert.equal(await accessLevel(db('new-owner',{status:'ACTIVE',invitedBy:'owner'}),{uid:'viewer'},'BG-1'),'NONE');
 assert.equal(await accessLevel(db(null,null),{uid:'admin',role:'ADMIN',allowedDeviceIds:['BG-1']},'BG-1'),'NONE');
});
