import test from 'node:test';
import assert from 'node:assert/strict';
import {opticalMeasurement,storeOptical} from '../src/optical.js';
import {presentReading,presentDevice,readingOrder} from '../src/oil-status.js';
import {changeSubscription} from '../src/subscriptions.js';
import {accessLevel,accessibleDeviceAccess} from '../src/access.js';

function memory(){
 const rows=new Map([['devices/BG-1',{status:'ACTIVE'}]]);
 const snap=(path)=>({id:path.split('/').at(-1),exists:rows.has(path),data:()=>rows.get(path)});
 const col=path=>({doc:id=>ref(path+'/'+id),get:async()=>({docs:[...rows.keys()].filter(k=>k.startsWith(path+'/')&&k.split('/').length===path.split('/').length+1).map(snap)})});
 const ref=path=>({path,get:async()=>snap(path),collection:name=>col(path+'/'+name)});
 const db={collection:col,runTransaction:async fn=>fn({get:r=>r.get(),create:(r,v)=>{assert(!rows.has(r.path));rows.set(r.path,v)},delete:r=>rows.delete(r.path),update:(r,v)=>rows.set(r.path,{...rows.get(r.path),...v})})};
 return {db,rows};
}
const record={schemaVersion:7,measurementId:'sample-1',measuredAt:null,bootId:'boot-1',uptimeTicksMs:60000,sensor:'AS7341',excitationMode:'CONTINUOUS_UV',opticalProfile:{gainCode:9,atime:119,astep:599},uvOn:{f1:400,f2:60,f3:20,f4:30,f5:20,f6:40,f7:45,f8:28},repeatCount:5,classification:'INCONCLUSIVE',qualityFlags:['MODEL_NOT_VALIDATED']};
test('V7 schema accepts actual firmware payload, rejects mismatched or saturated sensor data',()=>{
 assert(opticalMeasurement.safeParse(record).success);
 assert(!opticalMeasurement.safeParse({...record,sensor:'AS7343'}).success);
 assert(!opticalMeasurement.safeParse({...record,uvOn:{...record.uvOn,f8:65535}}).success);
});
test('idempotent ingest: no duplicate event or false oil claim',async()=>{
 const {db,rows}=memory();
 const input={...record,classification:'PETROLEUM_OIL'};
 assert.equal((await storeOptical(db,'BG-1',input)).duplicate,false);
 assert.equal((await storeOptical(db,'BG-1',input)).duplicate,true);
 assert.equal(rows.get('devices/BG-1/measurements/sample-1').classification,'OIL_CHECK_UNVERIFIED');
 assert.equal(rows.get('devices/BG-1/measurements/sample-1').measuredAt,null);
 assert.equal([...rows.keys()].filter(k=>k.startsWith('notificationOutbox/')).length,1);
 await assert.rejects(storeOptical(db,'BG-1',{...input,uptimeTicksMs:61000}),{code:'MEASUREMENT_CONFLICT'});
});
test('two independent subscriptions; remove only one user; retain device and measurement',async()=>{
 const {db,rows}=memory();
 const old=process.env.BLUEGUARD_PUBLIC_MONITORING;process.env.BLUEGUARD_PUBLIC_MONITORING='true';
 try{
  await changeSubscription(db,'A','BG-1',true);await changeSubscription(db,'B','BG-1',true);
  await changeSubscription(db,'A','BG-1',true);
  assert.equal(await accessLevel(db,{uid:'A'},'BG-1'),'VIEWER');
  assert.equal(await accessLevel(db,{uid:'B'},'BG-1'),'VIEWER');
  assert.deepEqual(await accessibleDeviceAccess(db,{uid:'A'}),[{id:'BG-1',access:'VIEWER'}]);
  await storeOptical(db,'BG-1',record);
  await changeSubscription(db,'A','BG-1',false);await changeSubscription(db,'A','BG-1',false);
  assert.equal(await accessLevel(db,{uid:'A'},'BG-1'),'NONE');
  assert.equal(await accessLevel(db,{uid:'B'},'BG-1'),'VIEWER');
  assert(rows.has('devices/BG-1/measurements/sample-1'));
  await assert.rejects(changeSubscription(db,'A','missing',true),{code:'DEVICE_NOT_AVAILABLE'});
 }finally{if(old===undefined)delete process.env.BLUEGUARD_PUBLIC_MONITORING;else process.env.BLUEGUARD_PUBLIC_MONITORING=old}
});

test('pilot statuses reflect actual rejected quality, not a binary oil claim',async()=>{
 const {db,rows}=memory();
 const input={...record,classification:'OIL_CHECK_RETEST',qualityFlags:['MODEL_NOT_VALIDATED','LOW_MODEL_CONFIDENCE'],oilSignal:'OIL_LIKE_SIGNAL'};
 assert(opticalMeasurement.safeParse(input).success);
 await storeOptical(db,'BG-1',input);
 const stored=rows.get('devices/BG-1/measurements/sample-1');
 assert.equal(stored.classification,'OIL_CHECK_RETEST');
 assert.equal(stored.oilSignal,'OIL_LIKE_SIGNAL');
 assert.equal(rows.get('devices/BG-1').latestClassification,'OIL_CHECK_RETEST');
 assert.equal((await storeOptical(db,'BG-1',input)).duplicate,true);
 assert.equal([...rows.keys()].filter(k=>k.startsWith('notificationOutbox/')).length,1);
});
test('historical V7 reads translate old classifications without modifying stored data or guessing oil',()=>{
 const old={...record,reportedClassification:'INCONCLUSIVE',qualityFlags:['SPECTRUM_OUTSIDE_TRAINING_RANGE']};
 const view=presentReading(old);
 assert.equal(view.classification,'OIL_CHECK_RETEST');
 assert.equal(view.oilCheckLabel,'Oil check: retest needed');
 assert.equal(view.reportedClassification,'OIL_CHECK_RETEST');
 assert.equal(old.classification,'INCONCLUSIVE');
 assert.equal(view.oilSignal,undefined);
 assert.equal(presentReading({...record,classification:'NORMAL'}).classification,'OIL_CHECK_UNVERIFIED');
 assert.equal(presentDevice({latestMeasurementSchema:7,latestClassification:'INCONCLUSIVE'}).latestClassification,'OIL_CHECK_UNVERIFIED');
 assert.equal(presentDevice({latestMeasurementSchema:7,latestClassification:'INCONCLUSIVE'},old).latestClassification,'OIL_CHECK_RETEST');
 assert.equal(readingOrder('measuredAt','receivedAt'),'measuredAt');
 assert.equal(readingOrder(undefined,'receivedAt'),'receivedAt');
 assert.equal(readingOrder('bad','receivedAt'),null);
});
