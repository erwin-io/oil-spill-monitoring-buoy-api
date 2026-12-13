import {createHash} from 'node:crypto';
import {z} from 'zod';
import {deviceId,validate} from './schemas.js';
import {firebase} from './firebase.js';
import {httpError} from './domain.js';
import {pilotOilStatus} from './oil-status.js';

const channel=z.number().finite().min(0).lt(65535);
export const opticalMeasurement=z.object({
 schemaVersion:z.literal(7), measurementId:deviceId,
 measuredAt:z.string().datetime({offset:true}).nullable(),
 bootId:deviceId, uptimeTicksMs:z.number().int().nonnegative().max(2147483647),
 sensor:z.literal('AS7341'),excitationMode:z.literal('CONTINUOUS_UV'),
 opticalProfile:z.object({gainCode:z.literal(9),atime:z.literal(119),astep:z.literal(599)}).strict(),
 uvOn:z.object({f1:channel,f2:channel,f3:channel,f4:channel,f5:channel,f6:channel,f7:channel,f8:channel}).strict(),
 repeatCount:z.literal(5),
 classification:z.enum(['NORMAL','PETROLEUM_OIL','INTERFERENCE','INCONCLUSIVE','OIL_CHECK_RETEST','OIL_CHECK_UNVERIFIED']),
 qualityFlags:z.array(z.string().min(1).max(80)).max(20),
 oilSignal:z.enum(['OIL_LIKE_SIGNAL','NO_OIL_LIKE_SIGNAL']).optional()
}).strict();
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// V7 pilot has no independently validated detection model. Do not generate
// confirmed oil alerts or invent confidence, dark subtraction, or timestamps.
export async function storeOptical(db,id,input,receivedAt=new Date().toISOString()){
 const m=validate(opticalMeasurement,input);
 if(m.measuredAt!==null){
  const t=Date.parse(m.measuredAt),now=Date.parse(receivedAt);
  if(t>now+600000||t<now-365*86400000)throw httpError('TIMESTAMP_OUT_OF_RANGE',422);
 }
 const device=db.collection('devices').doc(id);
 const sample=device.collection('measurements').doc(m.measurementId);
 const payloadDigest=hash(m);
 const classification=pilotOilStatus(m.qualityFlags,m.classification);
 const job=db.collection('notificationOutbox').doc('optical_'+hash([id,m.measurementId]));
 let duplicate=false,acceptedAt=receivedAt;
 await db.runTransaction(async tx=>{
  const [prior,target]=await Promise.all([tx.get(sample),tx.get(device)]);
  if(!target.exists||target.data().status!=='ACTIVE')throw httpError('DEVICE_DISABLED',403);
  if(prior.exists){
   if(prior.data().payloadDigest!==payloadDigest)throw httpError('MEASUREMENT_CONFLICT',409);
   duplicate=true;acceptedAt=prior.data().receivedAt;return;
  }
  // Reset closure variables on transaction retries.
  duplicate=false;acceptedAt=receivedAt;
  tx.create(sample,{...m,reportedClassification:m.classification,classification,
   deviceId:id,receivedAt,payloadDigest,source:'RAW_SEAWATER'});
  const previous=target.data();
  const previousTime=Date.parse(previous.lastMeasurementAt??'');
  const nextTime=Date.parse(m.measuredAt??'');
  // Unknown acquisition times cannot displace a known-time latest record.
  const latest=!previous.latestMeasurementId||(!Number.isFinite(previousTime))||
   (Number.isFinite(nextTime)&&nextTime>=previousTime);
  tx.update(device,{lastSeenAt:receivedAt,...(latest?{
   lastMeasurementAt:m.measuredAt,latestMeasurementId:m.measurementId,
   latestClassification:classification,latestQualityFlags:m.qualityFlags,confidence:null,totalFluorescence:null,
   latestMeasurementSchema:7,latestOilSignal:m.oilSignal??null
  }:{})});
  tx.create(job,{type:'measurement.created',deviceId:id,payload:{deviceId:id,measurementId:m.measurementId},
   status:'PENDING',attempts:0,nextAttemptAt:receivedAt,createdAt:receivedAt,leaseUntil:null});
 });
 return {accepted:true,duplicate,deviceId:id,measurementId:m.measurementId,receivedAt:acceptedAt};
}
export async function ingestOptical(req,res){
 const result=await storeOptical(firebase().db,req.deviceId,req.body);
 res.status(result.duplicate?200:201).json(result);
}
