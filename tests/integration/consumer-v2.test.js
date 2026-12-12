import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import app from '../../src/app.js';
import {firebase} from '../../src/firebase.js';
import {storeOptical} from '../../src/optical.js';
if(!process.env.FIRESTORE_EMULATOR_HOST||!process.env.FIREBASE_AUTH_EMULATOR_HOST||
 !process.env.FIREBASE_PROJECT_ID?.startsWith('demo-'))throw Error('Disposable emulators required');
process.env.BLUEGUARD_PUBLIC_MONITORING='true';
const {auth,db}=firebase();
async function human(){
 const email='consumer_'+randomUUID()+'@example.test',password='Strong-Test-Password-123!';
 const user=await auth.createUser({email,password,emailVerified:true});
 await db.collection('users').doc(user.uid).set({email,role:'VIEWER',status:'ACTIVE'});
 const r=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
 assert.equal(r.status,200);return {uid:user.uid,token:(await r.json()).idToken};
}
test('public monitoring V2 scoped dashboard, chronological pages, filters, historical translation and revocation',async()=>{
 const [user,outsider]=await Promise.all([human(),human()]);
 const prefix='v2_'+randomUUID().slice(0,12),ids=[prefix+'_a',prefix+'_b',prefix+'_x'];
 const ref=id=>db.collection('devices').doc(id);
 for(const id of ids)await ref(id).set({status:'ACTIVE',name:id});
 for(const id of ids.slice(0,2))await db.collection('users').doc(user.uid).collection('monitoredDevices').doc(id).set({deviceId:id});
 const receivedAt='2026-12-12T12:00:00.000Z',measuredAt='2026-12-12T10:00:00Z';
 const sample={schemaVersion:7,measurementId:'r1',measuredAt,bootId:'boot1',uptimeTicksMs:123,sensor:'AS7341',excitationMode:'CONTINUOUS_UV',
 opticalProfile:{gainCode:9,atime:119,astep:599},uvOn:{f1:400,f2:60,f3:20,f4:30,f5:20,f6:40,f7:45,f8:28},repeatCount:5,
 classification:'OIL_CHECK_RETEST',qualityFlags:['LOW_MODEL_CONFIDENCE'],oilSignal:'OIL_LIKE_SIGNAL'};
 for(const id of ids)await storeOptical(db,id,sample,receivedAt);
 await ref(ids[0]).collection('measurements').doc('r0').set({...sample,measurementId:'r0',classification:'INCONCLUSIVE',measuredAt:null,receivedAt,qualityFlags:['MODEL_NOT_VALIDATED']});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const base='http://127.0.0.1:'+server.address().port;
 const call=async(path,who=user)=>{
  const r=await fetch(base+'/api/v2'+path,{headers:{authorization:'Bearer '+who.token}});
  return {status:r.status,body:await r.json()};
 };
 try{
  const dash=await call('/dashboard');assert.equal(dash.status,200);assert.equal(dash.body.buoyCount,2);assert.equal(dash.body.recentReadings.length,3);
  assert.equal(dash.body.openAlertCount,0);assert.equal(dash.body.readingOrder,'measuredAt');assert.equal(dash.body.recentReadings.at(-1).measuredAt,null);
  assert.deepEqual((await call('/buoys',outsider)).body.items,[]);
  const first=await call('/readings?order=measuredAt&limit=1');assert.equal(first.status,200);assert.equal(first.body.items[0].buoyId,ids[1]);
  const second=await call('/readings?order=measuredAt&limit=1&cursor='+first.body.nextCursor);
  assert.equal(second.status,200);assert.equal(second.body.items[0].buoyId,ids[0]);assert.equal(second.body.items[0].id,'r1');
  const third=await call('/readings?order=measuredAt&limit=1&cursor='+second.body.nextCursor);
  assert.equal(third.status,200);assert.equal(third.body.items[0].id,'r0');assert.equal(third.body.items[0].measuredAt,null);assert.equal(third.body.nextCursor,null);
  const filtered=await call('/readings?buoyId='+ids[0]+'&order=measuredAt&from=2026-12-12T10:00:00Z&to=2026-12-12T10:00:01Z&result=OIL_CHECK_RETEST');
  assert.equal(filtered.status,200);assert.equal(filtered.body.items.length,1);assert.equal(filtered.body.items[0].id,'r1');
  const sparse=await call('/readings?order=measuredAt&limit=1&result=OIL_CHECK_UNVERIFIED');
  assert.equal(sparse.status,200);assert.equal(sparse.body.items.length,0);assert.ok(sparse.body.nextCursor);
  const raw=await call('/buoys/'+ids[0]+'/readings/r1/technical');assert.equal(raw.status,200);assert.equal(raw.body.technical.uvOn.f1,400);assert.equal('payloadDigest' in raw.body.technical,false);
  assert.equal((await call('/buoys/'+ids[2]+'/readings/r1/technical')).status,403);
  assert.equal((await call('/readings?buoyId='+ids[2])).status,403);
  assert.equal((await call('/readings?order=measuredAt&result=OIL_CHECK_RETEST&cursor='+first.body.nextCursor)).status,400);
  await db.collection('users').doc(user.uid).collection('monitoredDevices').doc(ids[1]).delete();
  assert.equal((await call('/readings?order=measuredAt&cursor='+first.body.nextCursor)).status,400);
  assert.equal((await call('/buoys/'+ids[1])).status,403);
 }finally{await new Promise(r=>server.close(r))}
});
