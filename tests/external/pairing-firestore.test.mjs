/** Optional real Firestore transaction test. Use a dedicated test project only. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {firebase} from '../../src/firebase.js';
import {firestoreStore} from '../../src/pairing-v3.js';
import {createPairing,qrDigest} from '../../src/pairing-v3-core.js';

const project=process.env.BG_TEST_FIREBASE_PROJECT_ID;
if(!project||!/(^demo-|test|staging)/i.test(project)||project!==process.env.FIREBASE_PROJECT_ID||
 process.env.FIRESTORE_EMULATOR_HOST||process.env.BG_EXTERNAL_FIRESTORE_ACK!=='DEDICATED_TEST_PROJECT')
 throw new Error('Require an explicitly acknowledged dedicated Firebase test project; no emulator or production project');

test('real Firestore transactions serialize one candidate and one owner',async()=>{
 const {db}=firebase();
 const id='bg_it_'+randomBytes(12).toString('hex');
 const uid1='bg_it_'+randomBytes(12).toString('hex');
 const uid2='bg_it_'+randomBytes(12).toString('hex');
 const secret=randomBytes(32).toString('base64url');
 const refs=[db.collection('devices').doc(id),db.collection('deviceCredentials').doc(id),
  db.collection('devicePairV3').doc(id),db.collection('users').doc(uid1),db.collection('users').doc(uid2)];
 const random=()=>randomBytes(32).toString('base64url');
 const pairing=createPairing({store:firestoreStore(db),clock:{now:Date.now},random});
 try{
  await db.runTransaction(async tx=>{
   if((await tx.get(refs[0])).exists)throw new Error('Unexpected test ID collision');
   tx.create(refs[0],{status:'ACTIVE',ownerUid:null});
   tx.create(refs[1],{enabled:true,qrHash:qrDigest(secret)});
   tx.create(refs[3],{status:'ACTIVE',role:'VIEWER'});
   tx.create(refs[4],{status:'ACTIVE',role:'VIEWER'});
  });
  await pairing.reset(id);
  const settled=await Promise.allSettled([pairing.request(id,uid1,secret),pairing.request(id,uid2,secret)]);
  assert.equal(settled.filter(r=>r.status==='fulfilled').length,1);
  const chosen=settled[0].status==='fulfilled'?uid1:uid2;
  const challenge=await pairing.challenge(id);
  const confirmed=await pairing.confirm(id,challenge);
  assert.equal(confirmed.ownerUid,chosen);
  assert.equal((await refs[0].get()).data().ownerUid,chosen);
  await assert.rejects(pairing.confirm(id,challenge));
  await assert.rejects(pairing.reset(id));
  await assert.rejects(pairing.release(id,chosen===uid1?uid2:uid1));
  await pairing.release(id,chosen);
  assert.equal((await refs[0].get()).data().ownerUid,null);
  await pairing.reset(id);
 }finally{
  // Only the randomly generated documents created by this test are removed.
  await Promise.all(refs.map(ref=>ref.delete()));
 }
});
