import {publicMonitoring} from '../monitoring-mode.js';
import {presentDevice} from '../oil-status.js';
const clean=d=>({id:d.id,...d.data()});
const safeDevice=(d,latest)=>{const {keyHash:_,ownerUid:__,...rest}=d;return presentDevice({...rest,...(publicMonitoring()?{publicMonitoring:true}:{})},latest)};
export async function deviceSummary(doc){
 const d=clean(doc);
 // Historic V7 summaries predate latestQualityFlags. Read the existing
 // latest measurement only for those old summaries; never rewrite it.
 let latest;
 if(d.latestMeasurementSchema===7&&d.latestMeasurementId&&(d.latestOilSignal===undefined||
    (!Array.isArray(d.latestQualityFlags)&&d.latestClassification==='INCONCLUSIVE'))){
  const sample=await doc.ref.collection('measurements').doc(d.latestMeasurementId).get();
  if(sample.exists)latest=sample.data();
 }
 return safeDevice(d,latest);
}
