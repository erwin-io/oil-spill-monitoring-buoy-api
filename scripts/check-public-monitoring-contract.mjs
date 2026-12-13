/** Cross-repository contract: actual firmware output -> API ingest -> mobile presenter.
 * Synthetic desktop model predictions, in-memory Firestore, no cloud or hardware.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {storeOptical,opticalMeasurement} from '../src/optical.js';
import {presentReading} from '../src/oil-status.js';
import {readingView} from '../src/presenters/consumer.js';

const app=resolve(process.argv[2]);
const ts=createRequire(resolve(app,'package.json'))('typescript');
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(resolve(app,'src/app/core/reading-display.ts'),'utf8'),
 {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
const fixtures=JSON.parse(readFileSync(process.argv[3],'utf8'));
const expected={
 'rejected-oil':['OIL_CHECK_RETEST','OIL_LIKE_SIGNAL'],
 'rejected-water':['OIL_CHECK_RETEST','NO_OIL_LIKE_SIGNAL'],
 'unverified-oil':['OIL_CHECK_UNVERIFIED','OIL_LIKE_SIGNAL'],
 'unverified-water':['OIL_CHECK_UNVERIFIED','NO_OIL_LIKE_SIGNAL'],
 'invalid-input':['OIL_CHECK_RETEST',null]
};
assert.equal(fixtures.length,Object.keys(expected).length);
assert.deepEqual(new Set(fixtures.map(x=>x.name)),new Set(Object.keys(expected)));
const rows=new Map([['devices/ci-buoy',{status:'ACTIVE'}]]);
const ref=path=>({path,get:async()=>({exists:rows.has(path),data:()=>rows.get(path)}),
 collection:name=>({doc:id=>ref(path+'/'+name+'/'+id)})});
const db={collection:name=>({doc:id=>ref(name+'/'+id)}),runTransaction:async fn=>fn({
 get:r=>r.get(),create:(r,v)=>{assert(!rows.has(r.path));rows.set(r.path,v)},
 update:(r,v)=>rows.set(r.path,{...rows.get(r.path),...v})
})};
for(const {name,payload,label} of fixtures){
 const [result,signal]=expected[name];
 assert(opticalMeasurement.safeParse(payload).success,name);
 assert.equal(payload.classification,result,name);
 assert.equal(payload.oilSignal??null,signal,name);
 assert.equal((await storeOptical(db,'ci-buoy',payload)).duplicate,false);
 assert.equal((await storeOptical(db,'ci-buoy',payload)).duplicate,true);
 const stored=rows.get('devices/ci-buoy/measurements/'+payload.measurementId);
 const v1=presentReading(stored),v2=readingView({...stored,id:payload.measurementId},'ci-buoy');
 assert.equal(v1.classification,result,name);
 assert.equal(v2.result,result,name);
 const binary=signal==='OIL_LIKE_SIGNAL'?'OIL':signal==='NO_OIL_LIKE_SIGNAL'?'NO OIL':null;
 assert.equal(v2.resultLabel,binary??label,name);
 assert.equal(rows.get('devices/ci-buoy').latestOilSignal,signal,name);
 const display=exports.oilPresentation(v1.classification,7,v1.qualityFlags,v1.oilSignal);
 assert.equal(display.label,binary??'No prediction',name);
 assert.equal(display.quality,result==='OIL_CHECK_RETEST'?'Experimental — low reliability':'Experimental — not validated',name);
 assert.equal(v2.oilSignal,signal,name);
 assert.equal(v2.measuredAt,null,name);
 assert.equal(exports.readingStatus(v1.classification,7,v1.qualityFlags),label,name);
 assert.equal(exports.oilSignalLabel(v1.oilSignal),binary,name);
 console.log('PASS '+name);
}
assert.equal([...rows.keys()].filter(k=>k.startsWith('alerts/')).length,0);
assert.equal([...rows.keys()].filter(k=>k.startsWith('notificationOutbox/')).length,fixtures.length);
console.log('PASS cross-repository V7 contract, no false oil alerts, idempotent retries');
