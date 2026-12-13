import test from 'node:test';
import assert from 'node:assert/strict';
import {readingView,buoyView,connectivity} from '../src/presenters/consumer.js';
import {readingOptions,encodeCursor,decodeCursor,compareRows} from '../src/services/consumer-monitoring.js';
import app from '../src/app.js';

test('consumer V7 summaries never turn raw or reported labels into confirmed oil or clean water',()=>{
 const base={id:'r1',schemaVersion:7,classification:'NORMAL',qualityFlags:['LOW_MODEL_CONFIDENCE'],uvOn:{f1:42},payloadDigest:'private'};
 const output=readingView(base,'b1','Buoy');
 assert.equal(output.result,'OIL_CHECK_RETEST');
 assert.equal(output.oilSignal,null);
 assert.equal(output.measuredAt,null);
 assert.equal(output.experimental,true);
 assert.equal(output.reason,'Model confidence too low');
 assert.equal('uvOn' in output,false);
 assert.equal('payloadDigest' in output,false);
 assert.equal(readingView({...base,qualityFlags:[],oilSignal:'OIL_LIKE_SIGNAL'},'b1').result,'OIL_CHECK_UNVERIFIED');
 assert.equal(base.classification,'NORMAL');
 assert.equal(buoyView({id:'b1',keyHash:'secret',ownerUid:'owner'},'VIEWER').latestReading.result,'AWAITING_READING');
});
test('strict options and cursor scope; deterministic time, buoy and ID tie breaking',()=>{
 const opts=readingOptions({order:'measuredAt',limit:'2'});
 const rows=[{time:null,buoyId:'b1',id:'r9'},{time:'2026-12-12T00:00:00Z',buoyId:'b1',id:'r1'},{time:'2026-12-12T00:00:00Z',buoyId:'b2',id:'r1'}].sort(compareRows);
 assert.deepEqual(rows.map(r=>r.buoyId+':'+r.id),['b2:r1','b1:r1','b1:r9']);
 const token=encodeCursor('scope',rows[0]);
 assert.equal(decodeCursor(token,'scope',['b1','b2'],opts).buoyId,'b2');
 assert.throws(()=>decodeCursor(token,'other',['b1','b2'],opts),{code:'INVALID_CURSOR'});
 assert.throws(()=>readingOptions({limit:'51'}),{code:'INVALID_LIMIT'});
 assert.throws(()=>readingOptions({from:'2026-02-30T00:00:00Z'}),{code:'INVALID_DATE'});
 assert.throws(()=>readingOptions({result:'INCONCLUSIVE'}),{code:'INVALID_RESULT'});
 assert.equal(readingOptions({from:'2026-12-12T00:00:00Z'}).from,'2026-12-12T00:00:00');
});
test('all V2 consumer reads reject unauthenticated requests',async()=>{
 const server=app.listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 try{
  const base='http://127.0.0.1:'+server.address().port;
  for(const path of ['/dashboard','/buoys','/buoys/b1','/readings','/buoys/b1/readings/r1','/buoys/b1/readings/r1/technical','/alerts','/alerts/a1']){
   const res=await fetch(base+'/api/v2'+path);
   assert.equal(res.status,401,path);
  }
 }finally{await new Promise(r=>server.close(r))}
});

test('connectivity is independent from oil result',()=>{
 const t=Date.parse('2026-12-12T12:00:00Z');
 assert.equal(connectivity({status:'DISABLED',lastSeenAt:new Date(t).toISOString()},t),'DISABLED');
 assert.equal(connectivity({status:'ACTIVE'},t),'NEVER_SEEN');
 assert.equal(connectivity({status:'ACTIVE',lastSeenAt:new Date(t-1000).toISOString()},t),'ONLINE');
 assert.equal(connectivity({status:'ACTIVE',lastSeenAt:'2000-01-01T00:00:00Z'},t),'OFFLINE');
});

test('binary pilot display preserves guarded status and missing signals',()=>{
 const base={id:'r',schemaVersion:7,classification:'OIL_CHECK_RETEST',qualityFlags:['LOW_MODEL_CONFIDENCE']};
 for(const [oilSignal,label] of [['OIL_LIKE_SIGNAL','OIL'],['NO_OIL_LIKE_SIGNAL','NO OIL']]){
 const row=readingView({...base,oilSignal},'b');assert.equal(row.resultLabel,label);assert.equal(row.result,'OIL_CHECK_RETEST');assert.equal(row.experimental,true);
 const buoy=buoyView({id:'b',latestMeasurementSchema:7,latestClassification:'OIL_CHECK_RETEST',latestOilSignal:oilSignal},'OWNER');assert.equal(buoy.latestReading.resultLabel,label);assert.equal(buoy.latestReading.result,'OIL_CHECK_RETEST');
 }assert.equal(readingView(base,'b').oilSignal,null);
});
